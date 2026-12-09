param(
    [string]$Go = 'go.exe',
    [string]$Modules = (Join-Path $PSScriptRoot 'node_modules')
)
$ErrorActionPreference = 'Stop'
$Modules = (Resolve-Path -LiteralPath $Modules).Path
$Go = (Get-Command $Go -CommandType Application).Source
$cache = Join-Path $PSScriptRoot 'generated'
$wasm = Join-Path $cache 'matcher.wasm'
$keys = 'GOPROXY','GOSUMDB','GOWORK','GOTOOLCHAIN','CGO_ENABLED','GOOS','GOARCH','GOFLAGS'
$saved = @{}
foreach ($key in $keys) { $saved[$key] = [Environment]::GetEnvironmentVariable($key) }

Push-Location -LiteralPath $PSScriptRoot
try {
    $env:GOPROXY = 'off'
    $env:GOSUMDB = 'off'
    $env:GOWORK = 'off'
    $env:GOTOOLCHAIN = 'local'
    $env:CGO_ENABLED = '0'
    $env:GOFLAGS = ''
    $goRoot = & $Go env GOROOT
    if ($LASTEXITCODE) { throw 'Go environment unavailable' }

    & $Go test .
    if ($LASTEXITCODE) { throw 'Matcher tests failed' }

    $env:GOOS = 'js'
    $env:GOARCH = 'wasm'
    [IO.Directory]::CreateDirectory($cache) | Out-Null
    & $Go build -buildvcs=false -trimpath -ldflags '-s -w' -o $wasm ./cmd/preview
    if ($LASTEXITCODE) { throw 'WebAssembly build failed' }

    & node ./bundle.cjs $goRoot $wasm $Modules
    if ($LASTEXITCODE) { throw 'Preview bundle failed' }
    Write-Output (Join-Path $PSScriptRoot 'index.html')
} finally {
    Pop-Location
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
}
