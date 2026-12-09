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
    & ./rule-lab/build-preview.ps1 -Go $Go -Modules ./rule-lab/node_modules
    & $Go build -tags production -trimpath -buildvcs=false -ldflags '-H=windowsgui -s -w' -o $exe .
    if ($LASTEXITCODE -ne 0) { throw 'Go build failed' }
    $licenses = Join-Path $dist 'licenses'
    New-Item -ItemType Directory -Force $licenses | Out-Null
    $files = @($exe, 'README.md','API.md','api.ps1','openapi.json','LICENSE',
        'rule-lab/generated/Go-LICENSE.txt','rule-lab/generated/Lucide-LICENSE.txt')
    $modules = & $Go list -tags production -deps -f '{{if .Module}}{{if not .Module.Main}}{{.Module.Path}}{{end}}{{end}}' . | Sort-Object -Unique
    if ($LASTEXITCODE -ne 0) { throw 'Cannot list module licences' }
    foreach ($module in $modules) {
        if (!$module) { continue }
        $dir = & $Go list -m -f '{{.Dir}}' $module
        if ($LASTEXITCODE -ne 0) { throw "Missing dependency $module" }
        $license = Join-Path $licenses (($module -replace '/','-') + '-LICENSE.txt')
        Copy-Item -LiteralPath (Join-Path $dir 'LICENSE') -Destination $license -Force
        $files += $license
    }
    $archive = Join-Path $dist 'AshBillProxy-windows-amd64.zip'
    # Never recurse through a work directory or include a user's profile.
    Compress-Archive -LiteralPath $files -DestinationPath $archive -Force
    Write-Output $archive
} finally {
    Pop-Location
}
