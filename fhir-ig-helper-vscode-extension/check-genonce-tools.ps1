param(
    [switch] $Install,
    [switch] $RunGenonce,
    [string] $JekyllPath = 'jekyll',
    [string] $SettingsPath
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version 2
$dataHome = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME 'AppData\Local' }
$installRoot = Join-Path $dataHome 'medcom-fhir-ig-helper'
$managedJekyll = Join-Path $installRoot 'preview\bin\jekyll.cmd'

function Update-ToolPath {
    # VS Code can retain the environment from before a tool was installed.
    $paths = @((Join-Path $installRoot 'bin'), (Join-Path $installRoot 'node'))
    if ($env:ProgramFiles) {
        foreach ($directory in @('Eclipse Adoptium', 'Graphviz')) {
            $parent = Join-Path $env:ProgramFiles $directory
            if (Test-Path -LiteralPath $parent) {
                $paths += Join-Path $parent 'bin'
                $paths += @(Get-ChildItem -LiteralPath $parent -Directory | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
            }
        }
    }
    if ($env:JAVA_HOME) { $paths += Join-Path $env:JAVA_HOME 'bin' }
    $paths += @([Environment]::GetEnvironmentVariable('Path', 'User'), [Environment]::GetEnvironmentVariable('Path', 'Machine'))
    $env:PATH = (($paths + @($env:PATH)) | Where-Object { $_ }) -join ';'
}
function Test-Tool([string] $Executable, [string[]] $Arguments) {
    # Prefer native shims over npm's .ps1 shims (execution policy may block those).
    if ($null -eq (Get-Command $Executable -ErrorAction SilentlyContinue)) { return $false }
    # Native programs such as dot print their version on stderr in PS 5.1.
    $ErrorActionPreference = 'Continue'
    try { & $Executable @Arguments *> $null; return $LASTEXITCODE -eq 0 } catch { return $false }
}
function Test-Java {
    try {
        # Windows PowerShell treats Java's stderr version banner as an error.
        $version = (& java.exe --version 2>$null | Out-String)
        return $LASTEXITCODE -eq 0 -and $version -match '(?:openjdk|java)\s+(\d+)' -and [int]$Matches[1] -ge 17
    } catch { return $false }
}
function Get-MissingTools {
    if (-not (Test-Java)) { 'Java 17+' }
    if (-not (Test-Tool 'node.exe' @('--version')) -or -not (Test-Tool 'npm.cmd' @('--version')) -or -not (Test-Tool 'sushi.cmd' @('--version'))) { 'Node.js/npm/SUSHI' }
    if ($JekyllPath -ne $managedJekyll -and (-not (Test-Tool 'ruby.exe' @('--version')) -or -not (Test-Tool 'gem.cmd' @('--version')) -or -not (Test-Tool 'bundle.cmd' @('--version')))) { 'Ruby/RubyGems/Bundler' }
    if (-not (Test-Tool $JekyllPath @('--version'))) { 'Jekyll' }
    if (-not (Test-Tool 'dot.exe' @('-V'))) { 'Graphviz' }
}
function Install-Package([string] $Id) {
    if ($null -eq (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw 'Automatic installation requires Windows App Installer (winget). Install it or install the missing tools manually, then retry.'
    }
    & winget.exe install --id $Id --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { throw "Could not install $Id (exit $LASTEXITCODE)." }
    Update-ToolPath
}
Update-ToolPath
if ($JekyllPath -eq 'jekyll') {
    $JekyllPath = if (Test-Path -LiteralPath $managedJekyll) { $managedJekyll } else { 'jekyll.cmd' }
}
$missing = @(Get-MissingTools)
if ($missing.Count -gt 0) {
    Write-Host ('Missing or unusable genonce prerequisites: ' + ($missing -join ', '))
    if (-not $Install) { exit 2 }
    if (-not (Test-Java)) { Install-Package 'EclipseAdoptium.Temurin.21.JDK' }
    if (-not (Test-Tool 'dot.exe' @('-V'))) { Install-Package 'Graphviz.Graphviz' }
    if ($missing -contains 'Node.js/npm/SUSHI') {
        & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install-tools.ps1') -PublisherOnly
        if ($LASTEXITCODE -ne 0) { throw 'Node.js/SUSHI installation failed.' }
        Update-ToolPath
    }
    if ($missing -contains 'Ruby/RubyGems/Bundler' -or -not (Test-Tool $JekyllPath @('--version'))) {
        if ($JekyllPath -ne 'jekyll.cmd' -and $JekyllPath -ne $managedJekyll) {
            throw "The configured Jekyll could not run: $JekyllPath. Fix fhirIg.preview.jekyllPath, then retry."
        }
        & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install-preview-tools.ps1') -InstallRoot (Join-Path $installRoot 'preview')
        if ($LASTEXITCODE -ne 0) { throw 'Ruby/Jekyll installation failed.' }
        $JekyllPath = $managedJekyll
    }
    $missing = @(Get-MissingTools)
    if ($missing.Count -gt 0) { throw ('Prerequisites are still unavailable: ' + ($missing -join ', ')) }
}
Write-Host 'genonce prerequisites are ready (Java, Node.js/npm/SUSHI, Ruby/Jekyll, Graphviz).'
if ($RunGenonce) {
    if ([IO.Path]::IsPathRooted($JekyllPath)) { $env:PATH = (Split-Path -Parent $JekyllPath) + ';' + $env:PATH }
    # cmd.exe cannot use a UNC working directory. PUSHD maps network shares for
    # this build; variables avoid interpolating paths into shell source code.
    $env:FHIR_IG_BUILD_ROOT = (Get-Location).Path
    $env:FHIR_IG_SETTINGS_PATH = $SettingsPath
    $command = if ($SettingsPath) {
        'pushd "%FHIR_IG_BUILD_ROOT%" && _genonce.bat -fhir-settings "%FHIR_IG_SETTINGS_PATH%"'
    } else { 'pushd "%FHIR_IG_BUILD_ROOT%" && _genonce.bat' }
    & cmd.exe /d /v:off /s /c $command
    exit $LASTEXITCODE
}
