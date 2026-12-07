# Reconcile a desktop mini dependency with the same artifact stamp as the mobile lanes.
param(
    [Parameter(Mandatory)][ValidateSet('sdl3', 'labsound', 'rmlui', 'dawn')][string]$Library,
    [Parameter(Mandatory)][string]$ToolchainIdentity,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [int]$Jobs,
    [string]$MacArchitecture,
    [string]$FreetypeRoot,
    [switch]$EnableAudio, [switch]$EnableGamepad, [switch]$EnableCodecs, [switch]$EnableSvg
)
$ErrorActionPreference = 'Stop'
Import-Module "$PSScriptRoot/bblite-tools.psm1" -Force
$root = Get-RepositoryRoot
Assert-ContainedPath $root $OutputDirectory
$options = @{}
foreach ($key in @('MacArchitecture', 'FreetypeRoot', 'EnableAudio', 'EnableGamepad', 'EnableCodecs', 'EnableSvg')) {
    if ($PSBoundParameters[$key]) { $options[$key] = $PSBoundParameters[$key] }
}
$variants = @()
$extraIdentity = @()
$builderOverride = ""
switch ($Library) {
    sdl3 {
        $variants = @('trimmed')
        $archive = if ($IsWindows) { 'SDL3-static.lib' } else { 'libSDL3.a' }
        $required = @("lib/$archive", 'bblite-sdl-features.cmake', 'LICENSE.txt', 'NOTICES.txt')
    }
    labsound {
        $archive = if ($IsWindows) { 'LabSound.lib' } else { 'libLabSound.a' }
        $required = @("lib/$archive", 'bblite-labsound-features.cmake', 'include/LabSound/LabSound.h')
        if ($EnableCodecs) {
            $required += if ($IsWindows) { 'lib/libnyquist.lib' } else { 'lib/liblibnyquist.a' }
        } else { $variants = @('core-only') }
    }
    rmlui {
        $archive = if ($IsWindows) { 'rmlui.lib' } else { 'librmlui.a' }
        $required = @("lib/$archive", 'lib/cmake/RmlUi/RmlUiConfig.cmake', 'bblite-rmlui-features.cmake', 'Backends/RmlUi_Platform_SDL.cpp')
        # Hash FreeType (and LunaSVG) ABI records by content rather than vcpkg
        # install path so scenes with different image-codec profiles share one
        # RmlUi static build.
        foreach ($pkg in (@('freetype') + $(if ($EnableSvg) { @('lunasvg') }))) {
            $abiPath = "$FreetypeRoot/share/$pkg/vcpkg_abi_info.txt"
            $extraIdentity += "$pkg-abi=" + (Get-FileHash -LiteralPath $abiPath -Algorithm SHA256).Hash
        }
    }
    dawn {
        $archive = if ($IsWindows) { 'webgpu_dawn.lib' } else { 'libwebgpu_dawn.a' }
        $required = @("lib/$archive", 'lib/cmake/Dawn/DawnConfig.cmake', 'bblite-dawn-features.cmake', 'LICENSE.txt')
        $builderOverride = 'tools/build-dawn-min.ps1'
    }
}
if ($Library -in @('labsound', 'rmlui')) {
    $options[$(if ($IsWindows) { 'StaticRuntime' } else { 'MinSize' })] = $true
}
$identity = @($ToolchainIdentity) + @(
    $options.Keys | Where-Object { $_ -ne 'FreetypeRoot' } | Sort-Object |
        ForEach-Object { "$_=$($options[$_])" }
) + $extraIdentity
$inputs = @(Get-DependencyInputs $Library $variants -Builder $builderOverride) + @($PSCommandPath)
Build-DependencyArtifact $Library $OutputDirectory $identity $inputs $required {
    if ((Test-Path -LiteralPath $OutputDirectory) -and (Get-ChildItem -LiteralPath $OutputDirectory -Force)) {
        throw "Refusing to rebuild $Library at $OutputDirectory with a missing or mismatched artifact stamp. Move it aside first."
    }
    $workspace = Join-Path $root ".cache/shipping/$([guid]::NewGuid())"
    Assert-ContainedPath $root $workspace
    $manifest = Get-Content "$root/native/patches/manifest.json" -Raw | ConvertFrom-Json
    $builderRelative = if ($builderOverride) { $builderOverride } else { $manifest.libraries.$Library.builder }
    & (Join-Path $root $builderRelative) -Workspace $workspace -OutputDirectory $OutputDirectory -Jobs $Jobs @options
}
Assert-PatchIdentity $Library $OutputDirectory $variants
