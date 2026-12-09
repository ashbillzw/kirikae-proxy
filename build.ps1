[CmdletBinding()]
param([string]$Go = 'go.exe')
$ErrorActionPreference = 'Stop'
$env:GOOS = 'windows'
$env:GOARCH = 'amd64'
$env:CGO_ENABLED = '0'
$env:GOPROXY = 'off'
$env:GOWORK = 'off'
$env:GOTOOLCHAIN = 'local'
$env:GOFLAGS = ''
Push-Location -LiteralPath $PSScriptRoot
try {
    $dist = Join-Path $PSScriptRoot 'dist'
    New-Item -ItemType Directory -Path $dist -Force | Out-Null
    $exe = Join-Path $dist 'AshBillProxy.exe'
    & $Go build -trimpath -buildvcs=false -ldflags '-H=windowsgui -s -w' -o $exe .
    if ($LASTEXITCODE -ne 0) { throw 'Go build failed' }
    $readme = Join-Path $PSScriptRoot 'README.md'
    $archive = Join-Path $dist 'AshBillProxy-windows-amd64.zip'
    # Never recurse through a work directory or include a user's profile.
    Compress-Archive -LiteralPath @($exe, $readme) -DestinationPath $archive -Force
    Write-Output $archive
} finally {
    Pop-Location
}
