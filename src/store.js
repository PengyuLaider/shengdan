import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export const hash = (value) => createHash("sha256").update(value).digest("hex");
export function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export class Store {
  constructor(
    folder = process.env.SHENGDAN_HOME || join(homedir(), ".shengdan"),
  ) {
    if (folder !== ":memory:")
      mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file =
      folder === ":memory:" ? folder : join(folder, "shengdan.sqlite");
    this.db = new DatabaseSync(file);
    if (folder !== ":memory:" && process.platform !== "win32")
      chmodSync(file, 0o600);
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, digest TEXT NOT NULL, owner TEXT, until_ms INTEGER);
      CREATE TABLE IF NOT EXISTS actions (batch TEXT, position INTEGER, state TEXT NOT NULL, PRIMARY KEY(batch, position));
      CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, digest TEXT NOT NULL, draft TEXT NOT NULL);`);
  }
  get(key) {
    return this.db.prepare("SELECT value FROM settings WHERE key=?").get(key)
      ?.value;
  }
  set(key, value) {
    if (value == null)
      this.db.prepare("DELETE FROM settings WHERE key=?").run(key);
    else
      this.db
        .prepare("INSERT OR REPLACE INTO settings VALUES (?,?)")
        .run(key, value);
  }
  lock(id, digest) {
    const owner = randomUUID();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT * FROM batches WHERE id=?").get(id);
      if (row && row.digest !== digest)
        throw problem(
          "这个来源编号已用于另一份清单。重试时请使用原草稿。",
          409,
        );
      if (row && row.until_ms > Date.now())
        throw problem("同一份清单正在保存，请稍后重试。", 409);
      this.db
        .prepare("INSERT OR REPLACE INTO batches VALUES (?,?,?,?)")
        .run(id, digest, owner, Date.now() + 90_000);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    const renew = this.db.prepare(
      "UPDATE batches SET until_ms=? WHERE id=? AND owner=?",
    );
    const touch = () => {
      if (!renew.run(Date.now() + 90_000, id, owner).changes)
        throw problem("另一进程正在恢复此次写入，请稍后重试。", 409);
    };
    const timer = setInterval(() => {
      try {
        touch();
      } catch {
        /* The next write checks ownership again. */
      }
    }, 25_000);
    timer.unref();
    return {
      touch,
      release: () => {
        clearInterval(timer);
        this.db
          .prepare(
            "UPDATE batches SET owner=NULL,until_ms=0 WHERE id=? AND owner=?",
          )
          .run(id, owner);
      },
    };
  }
  state(batch, pos) {
    const row = this.db
      .prepare("SELECT state FROM actions WHERE batch=? AND position=?")
      .get(batch, pos);
    return row
      ? JSON.parse(row.state)
      : { id: null, pending: null, steps: 0, done: false };
  }
  record(batch, pos, state) {
    this.db
      .prepare("INSERT OR REPLACE INTO actions VALUES (?,?,?)")
      .run(batch, pos, JSON.stringify(state));
  }
  inboxDraft(id, digest) {
    const row = this.db
      .prepare("SELECT digest,draft FROM inbox WHERE id=?")
      .get(id);
    if (!row) return null;
    if (row.digest !== digest)
      throw problem("此通知编号对应的原文发生了变化，请使用新修订编号。", 409);
    return JSON.parse(row.draft);
  }
  keepDraft(id, digest, draft) {
    this.db
      .prepare("INSERT OR IGNORE INTO inbox VALUES (?,?,?)")
      .run(id, digest, JSON.stringify(draft));
    return this.inboxDraft(id, digest);
  }
  close() {
    this.db.close();
  }
}
