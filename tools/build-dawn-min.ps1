param(
    [string]$Workspace = ".cache\tint",
    [string]$OutputDirectory = "artifacts\tools\dawn-min",
    [ValidateRange(0, 1024)][int]$Jobs = 0,
    [string]$CMake = $env:CMAKE_COMMAND
)

# Builds a minimal-footprint variant of the pinned Dawn library for
# size-optimized release packages: monolithic STATIC library folded
# into the executable, D3D12 only, MinSizeRel, static MSVC runtime,
# and no built DXC. Without DAWN_USE_BUILT_DXC Dawn force-disables the
# use_dxc toggle and compiles through FXC (d3dcompiler_47.dll), which
# it resolves from the executable directory or System32 - so the
# package ships no compiler DLLs at all. FXC instead of DXC moves lit
# surfaces by about 1 LSB, so parity is measured with the library of
# tools/build-dawn.ps1.

$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "bblite-tools.psm1") -Force
Import-Module (Join-Path $PSScriptRoot "dawn-options.psm1") -Force
$root = Get-RepositoryRoot
$pin = Get-Content (Join-Path $root "upstream\tint.json") -Raw |
    ConvertFrom-Json
$workspacePath = Resolve-RepositoryPath $Workspace
$source = Join-Path $workspacePath "dawn"
$build = Join-Path $workspacePath "build-dawn-min"
$output = Resolve-RepositoryPath $OutputDirectory
$CMake = Find-CMake $CMake

New-Item -ItemType Directory -Path $workspacePath, $output -Force |
    Out-Null
# The Windows D3D12 variant applies no maintained Dawn patch: the empty series.
Sync-PatchedCheckout $source $pin.repository $pin.commit "Dawn" dawn @() $CMake | Out-Null

$generatorArguments = @(Use-WindowsNinjaToolchain -BuildDirectory $build -Toolchain Msvc)

$dawnOptions = @(Get-DawnCommonOptions)
& $CMake -S $source -B $build `
    @generatorArguments `
    @dawnOptions `
    -DCMAKE_BUILD_TYPE=MinSizeRel `
    "-DCMAKE_INSTALL_PREFIX=$output" `
    '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded$<$<CONFIG:Debug>:Debug>' `
    -DABSL_MSVC_STATIC_RUNTIME=ON `
    '-DCMAKE_CXX_FLAGS_MINSIZEREL=/O1 /Ob1 /DNDEBUG /Gw /Zc:inline' `
    '-DCMAKE_C_FLAGS_MINSIZEREL=/O1 /Ob1 /DNDEBUG /Gw' `
    -DDAWN_ENABLE_INSTALL=ON `
    -DDAWN_BUILD_MONOLITHIC_LIBRARY=STATIC `
    -DDAWN_ENABLE_D3D12=ON `
    -DDAWN_ENABLE_VULKAN=OFF `
    -DTINT_BUILD_CMD_TOOLS=OFF `
    -DTINT_BUILD_GLSL_VALIDATOR=OFF
if ($LASTEXITCODE -ne 0) {
    throw "Dawn minimal CMake configuration failed."
}

$parallelArguments = Get-BuildParallelArguments $Jobs
& $CMake --build $build `
    --target webgpu_dawn `
    --config MinSizeRel `
    @parallelArguments
if ($LASTEXITCODE -ne 0) {
    throw "Dawn minimal build failed."
}

& $CMake --install $build --config MinSizeRel
if ($LASTEXITCODE -ne 0) {
    throw "Dawn minimal install failed."
}

# Install the Dawn license beside the library so release packaging can
# redistribute it without the source checkout (static linking still
# requires the notice).
Copy-ArtifactItem (Join-Path $source "LICENSE") (Join-Path $output "LICENSE.txt")

# The record still names the pin and the empty series (native/patch-identity.cmake).
Set-ArtifactContent (Join-Path $output "bblite-dawn-features.cmake") `
    ((@(Get-PatchRecord dawn @() $CMake) -join "`n") + "`n")
@{
    repository = $pin.repository
    commit = $pin.commit
    license = $pin.license
    variant = "monolithic-static, MinSizeRel, static CRT, D3D12 only, FXC (no built DXC)"
    builtAt = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json | Set-Content (Join-Path $output "provenance.json")

Write-Output "Built minimal Dawn $($pin.commit) into $output."
