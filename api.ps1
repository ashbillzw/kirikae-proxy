[CmdletBinding()]
param(
    [string]$Path = 'status',
    [ValidateSet('GET','POST','PUT','PATCH')][string]$Method = 'GET',
    [string]$Json,
    [uint64]$Revision,
    [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA 'AshBillProxy')
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Net.Http
$bytes = [IO.File]::ReadAllBytes((Join-Path $ProfileDir 'api.bin'))
$plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
$session = [Text.Encoding]::UTF8.GetString($plain) | ConvertFrom-Json
if ($session.origin -notmatch '^http://127\.0\.0\.1:[0-9]+$' -or $Path -notmatch '^[a-zA-Z0-9./_-]+(\?[^#\s]*)?$' -or $Path.Contains('..')) {throw 'Invalid local API path'}
$handler = [Net.Http.HttpClientHandler]::new()
$handler.UseProxy=$false
$handler.AllowAutoRedirect=$false
$http = [Net.Http.HttpClient]::new($handler)
try {
    $req = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method),"$($session.origin)/api/v1/$Path")
    $req.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$session.token)
    if ($Revision) { $null=$req.Headers.TryAddWithoutValidation('If-Match',[string]$Revision) }
    if ($Method -ne 'GET') {
        if (!$Json) {$Json='{}'}
        $req.Content=[Net.Http.StringContent]::new($Json,[Text.Encoding]::UTF8,'application/json')
    }
    $res=$http.SendAsync($req).GetAwaiter().GetResult()
    $result=$res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    if (!$res.IsSuccessStatusCode) {throw "HTTP $([int]$res.StatusCode) $result"}
    if ($result) {$result | ConvertFrom-Json}
} finally {
    $http.Dispose()
}
