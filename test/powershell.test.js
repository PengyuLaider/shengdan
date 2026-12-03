import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { makeService } from "../src/service.js";
import { Store } from "../src/store.js";
import { deviceChallenge } from "../src/graph-powershell.js";

test("a personal broker account with empty tenant and scopes has the same owner as its device-code session", async (t) => {
  const source = [
    ". ./src/graph-account.ps1",
    "$ctx = [pscustomobject]@{AuthType='Delegated'; ContextScope='CurrentUser'; HomeAccountId='test.9188040d-6c67-4c5b-b112-36a304b66dad'; ClientId='local-test'; WamEnabled=$true; TokenCredentialType='InteractiveBrowser'; TenantId=$null; Scopes=@()}",
    "$native = Get-ShengdanGraphOwner $ctx 'windows'",
    "$ctx.TokenCredentialType='DeviceCode'",
    "$ctx.Scopes=@('Tasks.ReadWrite')",
    "$device = Get-ShengdanGraphOwner $ctx 'device'",
    "$ctx.Scopes=@('User.Read')",
    "$wrongScope = Get-ShengdanGraphOwner $ctx 'device'",
    "$ctx.Scopes=@('Tasks.ReadWrite')",
    "$ctx.TenantId='another-tenant'",
    "$guest = Get-ShengdanGraphOwner $ctx 'device'",
    "[pscustomobject]@{accepted=([string]$native -match '^[a-f0-9]{64}$'); same=($native -eq $device); otherScopeRejected=(-not $wrongScope); guestRejected=(-not $guest)} | ConvertTo-Json -Compress",
  ].join("\n");
  try {
    const { stdout } = await promisify(execFile)(
      "pwsh",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", source],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        windowsHide: true,
      },
    );
    assert.deepEqual(JSON.parse(stdout), {
      accepted: true,
      same: true,
      otherScopeRejected: true,
      guestRejected: true,
    });
  } catch (error) {
    if (error.code === "ENOENT") return t.skip("PowerShell 7 is not installed");
    throw error;
  }
});

test("a Windows login stays pending until Graph returns the default list", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const { promise: verified, resolve: finishRead } = Promise.withResolvers();
  const runPowerShell = async (executable, input) => {
    assert.equal(input.method, "windows");
    if (input.operation === "inspect") return { executable, owner: null };
    if (input.operation === "connect")
      return { executable, owner: "native-owner" };
    return verified;
  };
  const app = makeService({ store, env: {}, runPowerShell });
  await app.identity.usePowerShell("pwsh", "windows");
  const info = await app.identity.beginLogin();
  assert.equal(info.method, "windows");
  assert.equal(app.status().loginPending, true);
  assert.equal(app.status().loginPhase, "verifying");
  assert.equal(app.status().connected, false);
  finishRead({
    status: 200,
    content: JSON.stringify({
      value: [{ id: "default-id", wellknownListName: "defaultList" }],
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.status().connected, true);
  assert.equal(app.status().loginPending, false);
});

test("the local provider verifies the default list before connecting and reuses the binding for voice and notifications", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const saved = [];
  let owner = null;
  let available = false;
  const runPowerShell = async (executable, input) => {
    if (input.operation === "inspect" || input.operation === "connect")
      return { executable, owner };
    assert.equal(input.owner, owner);
    if (input.body) {
      saved.push([input.url, JSON.parse(input.body)]);
      return {
        status: 201,
        content: JSON.stringify({ id: "task-" + saved.length }),
      };
    }
    assert.equal(input.url, "https://graph.microsoft.com/v1.0/me/todo/lists");
    return {
      status: 200,
      content: JSON.stringify({
        value: available
          ? [
              {
                id: "default-id",
                displayName: "任务",
                wellknownListName: "defaultList",
              },
            ]
          : [],
      }),
    };
  };
  const make = () => makeService({ store, env: {}, runPowerShell });
  const app = make();
  assert.equal(await app.identity.usePowerShell(), false);
  assert.equal(app.status().connected, false);
  owner = "test-personal-account";
  await assert.rejects(app.identity.beginLogin(), /默认任务清单/);
  assert.equal(app.status().connected, false);
  available = true;
  assert.deepEqual(await app.identity.beginLogin(), { connected: true });
  const resumed = make();
  assert.equal(resumed.status().connected, true);
  assert.ok((await resumed.lists()).some((list) => list.default));
  const input = { text: "请提交预算", captureId: "notice-42" };
  assert.equal((await resumed.incoming(input)).sync, "synced");
  assert.equal((await resumed.incoming(input)).saved.existing, 1);
  assert.equal(
    (await resumed.submit({ text: "提醒我买牛奶", captureId: "voice-42" }))
      .sync,
    "synced",
  );
  assert.equal(saved.length, 2);
  assert.equal(
    saved[0][0],
    "https://graph.microsoft.com/v1.0/me/todo/lists/default-id/tasks",
  );
  assert.match(saved[0][1].title, /提交预算/);
  assert.match(saved[1][1].title, /牛奶/);
  owner = "other-personal-account";
  await assert.rejects(resumed.identity.usePowerShell(), /登出原账户/);
  assert.equal(resumed.identity.owner(), "test-personal-account");
  resumed.identity.logout();
  assert.equal(resumed.status().connected, false);
  assert.equal(resumed.status().powerShell, true);
});

test("only official verification links from device login output are displayed", () => {
  const instructions =
    "To sign in, use a web browser to open the page https://www.microsoft.com/link and enter the code Z7MS9AS3 to authenticate.";
  const challenge = deviceChallenge(instructions);
  assert.equal(challenge.url, "https://www.microsoft.com/link");
  assert.equal(challenge.code, "Z7MS9AS3");
  assert.ok(challenge.expiresAt > Date.now());
  assert.equal(
    deviceChallenge(instructions.replace("www.microsoft.com", "example.com")),
    undefined,
  );
  assert.equal(
    deviceChallenge(instructions.replace("/link ", "/link.example ")),
    undefined,
  );
});
