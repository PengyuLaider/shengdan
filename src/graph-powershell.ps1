# Invoke the Microsoft Graph SDK under its own delegated session.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$sent = $false
. (Join-Path $PSScriptRoot 'graph-account.ps1')

function Reply($data) {
    [Console]::WriteLine('SHENGDAN_GRAPH ' + (ConvertTo-Json -InputObject $data -Depth 6 -Compress))
}
function Fail([string]$reason) {
    Reply @{ error = $reason; definitive = -not $sent }
    exit 1
}
try {
    $inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json -AsHashtable
    try { Import-Module Microsoft.Graph.Authentication -MinimumVersion 2.42.0 -ErrorAction Stop }
    catch { Fail 'module_missing' }
    $operation = $inputData.operation
    $method = if ($inputData.method) { $inputData.method } else { 'device' }
    if ($method -notin @('windows', 'device')) { Fail 'bad_request' }
    if ($operation -notin @('connect', 'inspect', 'request')) { Fail 'bad_request' }
    if ($operation -eq 'inspect') { [Console]::WriteLine('SHENGDAN_HOST ' + [Environment]::ProcessPath) }
    $login = @{TenantId = 'consumers'; Scopes = @('Tasks.ReadWrite'); ContextScope = 'CurrentUser'; NoWelcome = $true}
    if ($method -eq 'windows') {
        if (-not $IsWindows -or (Get-MgGraphOption).DisableLoginByWAM) { Fail 'broker_unavailable' }
        if ($operation -ne 'connect') {
            $record = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.mg/mg.authrecord.json'
            if (-not [IO.File]::Exists($record)) {
                if ($operation -eq 'inspect') { Reply @{ owner = $null; executable = [Environment]::ProcessPath }; exit }
                Fail 'login_required'
            }
            $login.WarningAction = 'Stop'
        }
    } else {
        $login.UseDeviceCode = $true
    }
    Connect-MgGraph @login
    $owner = Get-ShengdanGraphOwner (Get-MgContext) $method
    if (-not $owner) { Fail 'different_session' }
    if ($inputData.owner -and $owner -ne $inputData.owner) { Fail 'account_changed' }
    if ($operation -in @('inspect', 'connect')) {
        Reply @{ owner = $owner; executable = [Environment]::ProcessPath }
        exit
    }
    if (-not $owner) { Fail 'login_required' }
    if ($owner -ne $inputData.owner) { Fail 'account_changed' }
    $url = [uri]$inputData.url
    if ($url.Scheme -ne 'https' -or $url.Host -ne 'graph.microsoft.com' -or $url.Port -ne 443 -or
        $url.UserInfo -or $url.Fragment -or $url.AbsolutePath -cnotmatch '^/v1\.0/me/todo/lists(?:/|$)') { Fail 'bad_request' }
    $parameters = @{ Method = 'GET'; Uri = $url; OutputType = 'HttpResponseMessage'; SkipHttpErrorCheck = $true }
    if ($inputData.Contains('body')) {
        $parameters.Method = 'POST'
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = $inputData.body
        # The task journal reconciles a lost response before any write is retried.
        Set-MgRequestContext -MaxRetry 0 | Out-Null
    }
    $sent = $true
    $response = Invoke-MgGraphRequest @parameters
    try {
        $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        Reply @{ status = [int]$response.StatusCode; content = $content; retryAfter = [string]$response.Headers.RetryAfter }
    } finally { $response.Dispose() }
} catch {
    if ($_.Exception -is [Management.Automation.ActionPreferenceStopException] -and $method -eq 'windows') { Fail 'login_required' }
    if ($operation -eq 'connect') {
        if ($_.Exception.Message -match 'timed.out|expired|超时|过期') { Fail 'login_timeout' }
        Fail 'login_failed'
    }
    Fail 'unavailable'
}
