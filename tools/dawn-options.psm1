# The CMake options every build of the pinned Dawn checkout sets: the Dawn
# libraries (tools/build-dawn.ps1, tools/build-dawn-min.ps1) and Tint
# (tools/build-tint.ps1). A file of its own, so an artifact's identity covers
# the options and nothing else the builders share.
function Get-DawnCommonOptions {
    '-DDAWN_FETCH_DEPENDENCIES=ON'
    '-DDAWN_ENABLE_D3D11=OFF'
    '-DDAWN_ENABLE_NULL=OFF'
    '-DDAWN_ENABLE_DESKTOP_GL=OFF'
    '-DDAWN_ENABLE_OPENGLES=OFF'
    '-DDAWN_USE_WINDOWS_UI=OFF'
    '-DDAWN_USE_GLFW=OFF'
    '-DDAWN_BUILD_SAMPLES=OFF'
    '-DDAWN_BUILD_TESTS=OFF'
    '-DDAWN_BUILD_BENCHMARKS=OFF'
    '-DDAWN_BUILD_PROTOBUF=OFF'
    '-DTINT_BUILD_TESTS=OFF'
    '-DTINT_BUILD_BENCHMARKS=OFF'
    '-DTINT_BUILD_IR_BINARY=OFF'
}

Export-ModuleMember -Function Get-DawnCommonOptions
