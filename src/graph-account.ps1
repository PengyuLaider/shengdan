# Called after Connect-MgGraph requested Tasks.ReadWrite from the consumers authority.
function Get-ShengdanGraphOwner($context, [string]$method) {
    if (-not $context -or $context.AuthType -ne 'Delegated' -or $context.ContextScope -ne 'CurrentUser') { return }
    $consumerTenant = '9188040d-6c67-4c5b-b112-36a304b66dad'
    $homeId = [string]$context.HomeAccountId
    $personalHome = $homeId.EndsWith('.' + $consumerTenant, [StringComparison]::OrdinalIgnoreCase)
    if ($context.TenantId) {
        if ($context.TenantId -notin @('consumers', $consumerTenant)) { return }
    } elseif (-not $personalHome) { return }

    # Consumer tokens can be opaque to the SDK. A personal home account and an actual
    # successful To Do lists request verify the binding when the SDK returns no claims.
    $scopes = @($context.Scopes | Where-Object { $_ })
    if ($scopes.Count -and -not ($scopes -match '^(https://graph\.microsoft\.com/)?Tasks\.ReadWrite$')) { return }
    if (-not $scopes.Count -and -not $personalHome) { return }
    if ($method -eq 'windows') {
        if (-not $context.WamEnabled -or $context.TokenCredentialType -ne 'InteractiveBrowser') { return }
    } elseif ($context.TokenCredentialType -ne 'DeviceCode') { return }

    $id = if ($homeId) { $homeId } else { [string]$context.Account }
    if (-not $id -or -not $context.ClientId) { return }
    $identity = 'graph-powershell/consumers/' + $context.ClientId + '/' + $id.ToLowerInvariant()
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($identity))).ToLowerInvariant()
}
