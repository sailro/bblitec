cmake_minimum_required(VERSION 3.24)

set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

set(BBLITE_GENERATED_DIR "" CACHE PATH "Directory produced by bblitec")
if(NOT BBLITE_GENERATED_DIR)
    message(FATAL_ERROR "Set BBLITE_GENERATED_DIR to a directory containing main.cpp and features.cmake.")
endif()

get_filename_component(BBLITE_GENERATED_DIR "${BBLITE_GENERATED_DIR}" ABSOLUTE)
set(BBLITE_NATIVE_ROOT "${CMAKE_CURRENT_LIST_DIR}")
# Native GPU render backend selection. BOTH compiles the dual-backend
# development binary (the differential gate); SDL_GPU and DAWN produce
# single-backend release shapes whose runtime payloads follow the
# compiled set (target-selected offline SDL shader versus WGSL text, Dawn DLLs).
# Declared before features.cmake and project() so every pre-project guard
# (iOS simulator backend, minimal capture/SDL checks) sees the cache option.
set(
    BBLITE_BACKEND
    "SDL_GPU"
    CACHE STRING
    "Native GPU render backend set: SDL_GPU, DAWN, or BOTH"
)
set_property(
    CACHE BBLITE_BACKEND
    PROPERTY STRINGS "SDL_GPU" "DAWN" "BOTH"
)

# Minimal-size release shape: whole-program optimization and
# dead-stripping for the executable. Pair with the vcpkg
# x64-windows-static triplet (static SDL/image/CRT) and, for Dawn,
# BBLITE_DAWN_DIR pointing at a tools/build-dawn-min.ps1 install so
# the whole payload folds into one executable.
option(
    BBLITE_MINSIZE
    "Optimize the executable for minimal size (LTCG, dead-stripping)"
    OFF
)

# Included before project() so the reached feature set can select
# vcpkg manifest features - the toolchain installs dependencies
# during project().
include("${BBLITE_GENERATED_DIR}/features.cmake")

if(BBLITE_MINSIZE)
    set(BBLITE_VISUAL_CAPTURE_DEFAULT OFF)
else()
    set(BBLITE_VISUAL_CAPTURE_DEFAULT ON)
endif()
option(BBLITE_VISUAL_CAPTURE "Build screenshot and render-state capture" ${BBLITE_VISUAL_CAPTURE_DEFAULT})
option(BBLITE_CHECKED_HANDLES "Name the call site in native record handle refusals" OFF)

include("${CMAKE_CURRENT_LIST_DIR}/dependency-features.cmake")

# A scene reaching a subsystem against a trimmed SDL that omitted it would
# fail late and opaquely. The builder records capabilities explicitly; load
# them before project() so an incompatible pair is the first configure error.
if(BBLITE_SDL_DIR)
    set(BBLITE_SDL_FEATURES "${BBLITE_SDL_DIR}/bblite-sdl-features.cmake")
    if(EXISTS "${BBLITE_SDL_FEATURES}")
        include("${BBLITE_SDL_FEATURES}")
    endif()
endif()
if(
    BBLITE_SDL_DIR
    AND "audio:engine" IN_LIST BBLITE_RUNTIME_FEATURES
)
    if(NOT BBLITE_SDL_AUDIO)
        message(
            FATAL_ERROR
            "This scene reaches audio:engine, but BBLITE_SDL_DIR does not "
            "declare BBLITE_SDL_AUDIO=ON. Use the toolchain SDL3, or build "
            "the feature-compatible trimmed install with "
            "tools/build-sdl-min.ps1 -EnableAudio."
        )
    endif()
endif()
if(
    BBLITE_SDL_DIR
    AND "input:gamepad" IN_LIST BBLITE_RUNTIME_FEATURES
    AND NOT BBLITE_SDL_GAMEPAD
)
    message(
        FATAL_ERROR
        "This scene reaches input:gamepad, but BBLITE_SDL_DIR does not "
        "declare BBLITE_SDL_GAMEPAD=ON. Rebuild the trimmed install with "
        "tools/build-sdl-min.ps1 -EnableGamepad or use the toolchain SDL3."
    )
endif()
if(
    BBLITE_SDL_DIR
    AND "browser:file" IN_LIST BBLITE_RUNTIME_FEATURES
    AND NOT CMAKE_SYSTEM_NAME STREQUAL "iOS"
    AND NOT BBLITE_SDL_DIALOG
)
    message(
        FATAL_ERROR
        "This scene reaches browser:file, but BBLITE_SDL_DIR does not "
        "declare BBLITE_SDL_DIALOG=ON. Rebuild the trimmed install with "
        "tools/build-sdl-min.ps1 or use the toolchain SDL3."
    )
endif()
# The reverse mismatch is not an error -- an over-featured SDL links and
# runs -- but a minimal build exists to ship only what the scene reaches,
# and a subsystem the trimmed SDL keeps alive through SDL_InitSubSystem
# survives dead-stripping. Name the smaller install.
if(BBLITE_SDL_DIR AND BBLITE_MINSIZE)
    foreach(bblite_sdl_subsystem IN ITEMS "AUDIO;audio:engine;-EnableAudio" "GAMEPAD;input:gamepad;-EnableGamepad")
        list(GET bblite_sdl_subsystem 0 bblite_sdl_capability)
        list(GET bblite_sdl_subsystem 1 bblite_sdl_feature)
        list(GET bblite_sdl_subsystem 2 bblite_sdl_switch)
        if(BBLITE_SDL_${bblite_sdl_capability} AND NOT "${bblite_sdl_feature}" IN_LIST BBLITE_RUNTIME_FEATURES)
            message(
                WARNING
                "This minimal scene does not reach ${bblite_sdl_feature}, but "
                "BBLITE_SDL_DIR declares BBLITE_SDL_${bblite_sdl_capability}=ON; "
                "the subsystem ships in the executable. Point BBLITE_SDL_DIR at "
                "an install built without ${bblite_sdl_switch} "
                "(tools/build-sdl-min.ps1)."
            )
        endif()
    endforeach()
endif()

# The vcpkg toolchain would copy every imported DLL beside the executable
# after each link. The build tree hard-links them instead (below, with the
# Dawn DLLs): one physical copy of ~30 MB of runtime libraries serves every
# scene tree rather than one copy per tree. The toolchain's option() runs
# during project(), so the choice is made here.
set(VCPKG_APPLOCAL_DEPS OFF)

project(babylon_lite_native LANGUAGES CXX)
if(ANDROID)
    set(CMAKE_POSITION_INDEPENDENT_CODE ON)
    if("ui:rml" IN_LIST BBLITE_RUNTIME_FEATURES AND ANDROID_PLATFORM_LEVEL LESS 29)
        message(FATAL_ERROR "Android system-font UI requires API 29 or newer.")
    endif()
endif()
if(IOS)
    set(BBLITE_IOS_BUNDLE_IDENTIFIER "org.bblite.prototype" CACHE STRING "iOS application identifier")
    set(BBLITE_IOS_BUNDLE_NAME "Babylon Lite" CACHE STRING "iOS application name")
    set(BBLITE_IOS_DOCUMENT_PROPERTIES "")
    if("browser:file" IN_LIST BBLITE_RUNTIME_FEATURES)
        set(BBLITE_IOS_DOCUMENT_PROPERTIES
            "<key>UIFileSharingEnabled</key><true/><key>LSSupportsOpeningDocumentsInPlace</key><true/>")
    endif()
    if(CMAKE_OSX_SYSROOT MATCHES "[Ss]imulator")
        set(BBLITE_IOS_SUPPORTED_PLATFORM "iPhoneSimulator")
        set(BBLITE_IOS_SDK "iphonesimulator")
        set(BBLITE_IOS_RUNTIME_NAME "clang_rt.iossim")
        if(NOT BBLITE_BACKEND STREQUAL "DAWN")
            message(FATAL_ERROR "iOS Simulator requires BBLITE_BACKEND=DAWN; the pinned SDL_GPU Metal backend does not support Simulator.")
        endif()
    else()
        set(BBLITE_IOS_SUPPORTED_PLATFORM "iPhoneOS")
        set(BBLITE_IOS_SDK "iphoneos")
        set(BBLITE_IOS_RUNTIME_NAME "clang_rt.ios")
    endif()
endif()
include("${BBLITE_NATIVE_ROOT}/compiler-cache.cmake")
if(BBLITE_NATIVE_CACHE_ACTIVE)
    include("${BBLITE_NATIVE_ROOT}/native-header-cache.cmake")
endif()

# Offline WAV capture is a development/parity facility. It needs
# RecorderNode/libnyquist, while reached decoded audio also keeps libnyquist.
# Shipping builds leave capture out unless a caller explicitly opts back in.
if(BBLITE_MINSIZE)
    set(BBLITE_AUDIO_CAPTURE_DEFAULT OFF)
else()
    set(BBLITE_AUDIO_CAPTURE_DEFAULT ON)
endif()
option(
    BBLITE_AUDIO_CAPTURE
    "Build offline audio capture and its codec dependency"
    ${BBLITE_AUDIO_CAPTURE_DEFAULT}
)

# Installed pinned Dawn package root. The default is the differential-
# gate library (tools/build-dawn.ps1, shared + built DXC); minimal
# builds point this at artifacts/tools/dawn-min.
set(
    BBLITE_DAWN_DIR
    "${BBLITE_NATIVE_ROOT}/../artifacts/tools/dawn"
    CACHE PATH
    "Installed pinned Dawn library root"
)

# Installed LabSound root (tools/build-labsound.ps1). LabSound is not in
# the vcpkg registry, so it is built once from a pinned commit into
# artifacts/tools the way Dawn and Tint are. Unlike Dawn it is consumed
# by path rather than through find_package: LabSound's install(EXPORT)
# names every backend target, including the two this build deliberately
# does not compile, so its package config cannot resolve.
set(
    BBLITE_LABSOUND_DIR
    "${BBLITE_NATIVE_ROOT}/../artifacts/tools/labsound"
    CACHE PATH
    "Installed pinned LabSound root"
)

# Installed pinned RmlUi root (tools/build-rmlui.ps1). vcpkg carries an
# rmlui port, but not at the revision pinned in upstream/rmlui.json and
# not carrying the maintained RmlUi patches (native/patches/manifest.json),
# so the library is built once into artifacts/tools the way Dawn, Tint and
# LabSound are. Unlike LabSound it is consumed through find_package:
# RmlUi's root-project install exports exactly the targets it built, so its
# package config resolves. Minimal builds point this at
# artifacts/tools/rmlui-static.
set(BBLITE_RMLUI_DEFAULT "${BBLITE_NATIVE_ROOT}/../artifacts/tools/rmlui")
if(BBLITE_MINSIZE)
    string(APPEND BBLITE_RMLUI_DEFAULT "-static")
    if("ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES)
        string(APPEND BBLITE_RMLUI_DEFAULT "-svg")
    endif()
endif()
set(
    BBLITE_RMLUI_DIR
    "${BBLITE_RMLUI_DEFAULT}"
    CACHE PATH
    "Installed pinned RmlUi root"
)

# Optional subsystem-trimmed static SDL3 (tools/build-sdl-min.ps1).
# Empty selects the toolchain-provided SDL3 (vcpkg).
set(
    BBLITE_SDL_DIR
    ""
    CACHE PATH
    "Installed trimmed SDL3 root (empty = toolchain SDL3)"
)

if(BBLITE_BACKEND STREQUAL "SDL_GPU")
    set(BBLITE_BACKEND_SDL_GPU ON)
    set(BBLITE_BACKEND_DAWN OFF)
elseif(BBLITE_BACKEND STREQUAL "DAWN")
    set(BBLITE_BACKEND_SDL_GPU OFF)
    set(BBLITE_BACKEND_DAWN ON)
elseif(BBLITE_BACKEND STREQUAL "BOTH")
    set(BBLITE_BACKEND_SDL_GPU ON)
    set(BBLITE_BACKEND_DAWN ON)
else()
    message(
        FATAL_ERROR
        "BBLITE_BACKEND must be SDL_GPU, DAWN, or BOTH (got '${BBLITE_BACKEND}')."
    )
endif()
include("${CMAKE_CURRENT_LIST_DIR}/backend-sources.cmake")

# Omit pal_image.cpp when neither image codecs nor any runtime caller reaches
# decode_image / encode_image / encode_image_data_url.
set(BBLITE_PAL_IMAGE_ACTIVE OFF)
if(
    BBLITE_REQUIRED_IMAGE_CODECS
    OR BBLITE_SDL_GPU_SOURCES
    OR BBLITE_DAWN_SOURCES
    OR "ui:rml" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "canvas:2d" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "image:canvas-encode" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "browser:image-bitmap" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "environment:procedural-sky" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "export:gltf" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "loader:gltf" IN_LIST BBLITE_RUNTIME_FEATURES
    OR "loader:gltf-runtime" IN_LIST BBLITE_RUNTIME_FEATURES
)
    set(BBLITE_PAL_IMAGE_ACTIVE ON)
endif()
if(NOT BBLITE_PAL_IMAGE_ACTIVE)
    list(FILTER BBLITE_RUNTIME_SOURCES EXCLUDE REGEX "/src/pal_image\\.cpp$")
endif()

# The PAL units whose preprocessed text depends on the generated tree only
# through the activation macros they test (bblite/features/); the two
# backend families, the window realm, the build stamp and the navigation
# PAL include lowered module headers. Under the object cache they compile
# in their own object library against folders holding only those macros,
# so their compile lines are the same in every scene whose macros they read
# agree (a unit reaching any other generated header is refused). An object
# library rather than an archive: the executable links every object exactly
# as before, where an archive would drop an unreferenced object and the
# static registrations it carries.
set(
    BBLITE_PAL_COMMON_PATTERN
    "/src/(pal|pal_sdl|pal_image|pal_ui_rml[^/]*|pal_audio_labsound[^/]*|pal_physics_bullet[^/]*|pal_physics_debug|pal_file|pal_storage|pal_text_layout|pal_gpu_frame|pal_gpu_images|pal_http|pal_compression|pal_meshopt|pal_locale|pal_indexed_db|pal_media_query|pal_web_platform|pal_library_textures|js_gc|ir_engine)\\.cpp$"
)
set(BBLITE_PAL_COMMON_SOURCES ${BBLITE_RUNTIME_SOURCES})
list(FILTER BBLITE_PAL_COMMON_SOURCES INCLUDE REGEX "${BBLITE_PAL_COMMON_PATTERN}")
list(APPEND BBLITE_PAL_COMMON_SOURCES
    "${BBLITE_NATIVE_ROOT}/src/js_gc.cpp"
    "${BBLITE_NATIVE_ROOT}/src/ir_engine.cpp"
)
list(REMOVE_DUPLICATES BBLITE_PAL_COMMON_SOURCES)
list(FILTER BBLITE_RUNTIME_SOURCES EXCLUDE REGEX "${BBLITE_PAL_COMMON_PATTERN}")

# The usage requirements every unit of the executable shares -- the
# feature macros, the include directories, the linked libraries and the
# warning and size options -- carried by one interface target both the
# object library and the executable consume.
add_library(bblite_features INTERFACE)
add_library(bblite_core INTERFACE)
target_link_libraries(bblite_features INTERFACE bblite_core)
if(APPLE)
    find_package(boost_charconv CONFIG REQUIRED)
    find_library(BBLITE_CORE_FOUNDATION CoreFoundation REQUIRED)
    target_link_libraries(bblite_core INTERFACE Boost::charconv "${BBLITE_CORE_FOUNDATION}")
endif()
add_library(bblite_pal_common OBJECT ${BBLITE_PAL_COMMON_SOURCES})
target_link_libraries(bblite_pal_common PRIVATE bblite_features)
set(BBLITE_ENTRY_SOURCE "${BBLITE_GENERATED_DIR}/main.cpp")
# The platform wrapper includes main.cpp; every other application unit is compiled normally.
set(BBLITE_APPLICATION_UNITS ${BBLITE_APPLICATION_SOURCES})
list(REMOVE_ITEM BBLITE_APPLICATION_UNITS "${BBLITE_GENERATED_DIR}/main.cpp")
set(BBLITE_APPLICATION_WITH_APP_HEADER "")
# Under the object cache the lowered modules and non-entry application units
# compile from content-addressed copies (native-header-cache.cmake), so a
# module two scenes generate alike is one cache entry.
if(BBLITE_NATIVE_CACHE_ACTIVE)
    bblite_content_addressed_sources(BBLITE_GENERATED_UNITS ${BBLITE_GENERATED_SOURCES})
    bblite_content_addressed_application_sources(
        BBLITE_APPLICATION_UNITS
        BBLITE_APPLICATION_WITH_APP_HEADER
        BBLITE_APPLICATION_PREAMBLE_UNITS
        ${BBLITE_APPLICATION_UNITS}
    )
else()
    set(BBLITE_GENERATED_UNITS ${BBLITE_GENERATED_SOURCES})
endif()
if(ANDROID)
    set(BBLITE_ENTRY_SOURCE "${BBLITE_NATIVE_ROOT}/src/pal_android_main.cpp")
    add_library(bblite_native SHARED "${BBLITE_ENTRY_SOURCE}")
    set_target_properties(bblite_native PROPERTIES OUTPUT_NAME main)
    set_source_files_properties("${BBLITE_ENTRY_SOURCE}" PROPERTIES
        COMPILE_DEFINITIONS "BBLITE_ANDROID_ENTRY=\"${BBLITE_GENERATED_DIR}/main.cpp\"")
    target_link_libraries(bblite_features INTERFACE log)
elseif(IOS)
    set(BBLITE_ENTRY_SOURCE "${BBLITE_NATIVE_ROOT}/src/pal_ios_main.cpp")
    add_executable(bblite_native MACOSX_BUNDLE "${BBLITE_ENTRY_SOURCE}")
    set_source_files_properties("${BBLITE_ENTRY_SOURCE}" PROPERTIES
        COMPILE_DEFINITIONS "BBLITE_IOS_ENTRY=\"${BBLITE_GENERATED_DIR}/main.cpp\"")
    set_target_properties(bblite_native PROPERTIES
        MACOSX_BUNDLE_INFO_PLIST "${BBLITE_NATIVE_ROOT}/ios/Info.plist.in"
        MACOSX_BUNDLE_GUI_IDENTIFIER "${BBLITE_IOS_BUNDLE_IDENTIFIER}"
        MACOSX_BUNDLE_BUNDLE_NAME "${BBLITE_IOS_BUNDLE_NAME}"
        XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED NO)
else()
    add_executable(bblite_native "${BBLITE_ENTRY_SOURCE}")
endif()
target_sources(
    bblite_native PRIVATE
    # The one TU that includes the generated build stamp
    # (bblite_build_stamp): unconditional and scene-dependent by design,
    # so only it recompiles when the stamp changes within one tree.
    "${BBLITE_NATIVE_ROOT}/src/pal_build_stamp.cpp"
    ${BBLITE_RUNTIME_SOURCES}
    ${BBLITE_GENERATED_UNITS}
)
target_link_libraries(bblite_native PRIVATE bblite_features bblite_pal_common)
# Build-option macros are defined here; every feature-keyed macro is a
# generated header of its own (bblite/features/, src/feature-macros.ts) that
# each file testing it includes, and the generator's own decisions live in
# render_capabilities.hpp. Every macro is always 0/1 and tested with a plain
# `#if X`; the undefined-macro diagnostic (the warning options below) makes a
# missing definition a compile error.
target_compile_definitions(bblite_core INTERFACE BBLITE_CHECKED_HANDLES=$<BOOL:${BBLITE_CHECKED_HANDLES}> BBLITE_SEPARATE_RUNTIME_UNITS=1)
if(NOT EXISTS "${BBLITE_GENERATED_DIR}/upstream/include/bblite/features")
    message(
        FATAL_ERROR
        "${BBLITE_GENERATED_DIR} carries no feature macro headers; regenerate "
        "the scene (scene -- compile <id>)."
    )
endif()

target_compile_features(bblite_core INTERFACE cxx_std_20)
target_include_directories(bblite_core INTERFACE "${BBLITE_NATIVE_ROOT}/include")
target_compile_definitions(bblite_core INTERFACE BBLITE_ASSET_DIR="assets")
target_compile_definitions(bblite_core INTERFACE
    BBLITE_VISUAL_CAPTURE=$<BOOL:${BBLITE_VISUAL_CAPTURE}>
    BBLITE_AUDIO_CAPTURE=$<BOOL:${BBLITE_AUDIO_CAPTURE}>
)
target_compile_definitions(bblite_core INTERFACE BBLITE_GPU_SHADER_DIR="shaders")

include("${BBLITE_NATIVE_ROOT}/asset-deployment.cmake")

include("${BBLITE_NATIVE_ROOT}/shader-deployment.cmake")

if(BBLITE_SDL_DIR)
    # find_package prefers a cached SDL3_DIR from an earlier
    # configure; pin it to the requested install so switching
    # BBLITE_SDL_DIR never silently keeps the toolchain SDL3.
    if(EXISTS "${BBLITE_SDL_DIR}/cmake/SDL3Config.cmake")
        set(SDL3_DIR "${BBLITE_SDL_DIR}/cmake" CACHE PATH "SDL3 package directory" FORCE)
    elseif(EXISTS "${BBLITE_SDL_DIR}/lib/cmake/SDL3/SDL3Config.cmake")
        set(SDL3_DIR "${BBLITE_SDL_DIR}/lib/cmake/SDL3" CACHE PATH "SDL3 package directory" FORCE)
    else()
        message(
            FATAL_ERROR
            "BBLITE_SDL_DIR does not contain an SDL3 CMake package: ${BBLITE_SDL_DIR}"
        )
    endif()
    # Not REQUIRED: the shared guard below is the one refusal, and its
    # message names both ways to fix a missing SDL3.
    find_package(SDL3 CONFIG QUIET NO_DEFAULT_PATH NO_CMAKE_FIND_ROOT_PATH PATHS "${SDL3_DIR}")
    # Trimmed installs carry a single configuration (MinSizeRel); map
    # every consumer configuration onto whichever exists.
    foreach(bblite_sdl_target SDL3::SDL3-static SDL3::SDL3-shared)
        if(TARGET ${bblite_sdl_target})
            set_target_properties(
                ${bblite_sdl_target}
                PROPERTIES
                MAP_IMPORTED_CONFIG_RELEASE "Release;MinSizeRel;RelWithDebInfo"
                MAP_IMPORTED_CONFIG_RELWITHDEBINFO "RelWithDebInfo;Release;MinSizeRel"
                MAP_IMPORTED_CONFIG_MINSIZEREL "MinSizeRel;Release;RelWithDebInfo"
                MAP_IMPORTED_CONFIG_DEBUG "Debug;Release;MinSizeRel;RelWithDebInfo"
            )
        endif()
    endforeach()
else()
    # Forget a trimmed-SDL selection from an earlier configure of this
    # build directory; the toolchain package should win again.
    unset(SDL3_DIR CACHE)
    find_package(SDL3 CONFIG QUIET)
endif()
# SDL3 is required, not optional: it is the platform layer both GPU
# backends bring their window, events and device up through, and bblitec
# has no path that renders without one.
if(NOT SDL3_FOUND)
    message(
        FATAL_ERROR
        "SDL3 was not found. It is required: bblitec renders only on a GPU, "
        "and both backends reach the device through SDL3. Set VCPKG_ROOT (or "
        "BBLITE_SDL_DIR) and configure this build directory again."
    )
endif()
target_link_libraries(bblite_core INTERFACE SDL3::SDL3)
if(APPLE AND NOT IOS)
    enable_language(OBJCXX)
    set_target_properties(bblite_pal_common PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED YES)
    target_sources(bblite_pal_common PRIVATE "${BBLITE_NATIVE_ROOT}/src/pal_system_preferences_macos.mm")
    set_source_files_properties("${BBLITE_NATIVE_ROOT}/src/pal_system_preferences_macos.mm" PROPERTIES
        COMPILE_OPTIONS "-fobjc-arc" SKIP_PRECOMPILE_HEADERS ON)
    find_library(BBLITE_APPKIT AppKit REQUIRED)
    target_link_libraries(bblite_core INTERFACE "${BBLITE_APPKIT}")
endif()
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(DBUS REQUIRED IMPORTED_TARGET dbus-1)
    target_sources(bblite_pal_common PRIVATE "${BBLITE_NATIVE_ROOT}/src/pal_system_preferences_linux.cpp")
    target_link_libraries(bblite_core INTERFACE PkgConfig::DBUS)
endif()
if(IOS AND "browser:file" IN_LIST BBLITE_RUNTIME_FEATURES)
    enable_language(OBJCXX)
    set_target_properties(bblite_pal_common PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED YES)
    target_sources(bblite_pal_common PRIVATE "${BBLITE_NATIVE_ROOT}/src/pal_file_ios.mm")
    set_source_files_properties("${BBLITE_NATIVE_ROOT}/src/pal_file_ios.mm" PROPERTIES
        COMPILE_OPTIONS "-fobjc-arc" SKIP_PRECOMPILE_HEADERS ON)
    find_library(BBLITE_UNIFORM_TYPE_IDENTIFIERS UniformTypeIdentifiers REQUIRED)
    target_link_libraries(bblite_features INTERFACE "${BBLITE_UNIFORM_TYPE_IDENTIFIERS}")
endif()

target_compile_definitions(bblite_core INTERFACE BBLITE_HAS_SDL_GPU=$<BOOL:${BBLITE_BACKEND_SDL_GPU}>)

# Runtime libraries the executable loads beside itself, placed after each
# link (the vcpkg install's DLLs join them at the end of this file).
set(BBLITE_RUNTIME_LIBRARIES "")
if(BBLITE_DAWN_SOURCES)
    set(
        Dawn_DIR "${BBLITE_DAWN_DIR}/lib/cmake/Dawn"
        CACHE PATH "Dawn package selected by BBLITE_DAWN_DIR" FORCE
    )
    find_package(
        Dawn CONFIG REQUIRED
        PATHS "${BBLITE_DAWN_DIR}/lib/cmake/Dawn"
        NO_DEFAULT_PATH
        NO_CMAKE_FIND_ROOT_PATH
    )
    # The static monolithic Dawn export references Threads::Threads,
    # which DawnConfig.cmake does not resolve itself.
    find_package(Threads REQUIRED)
    # Installed Dawn packages carry a single configuration (Release for
    # the shared differential-gate library, MinSizeRel for the minimal
    # static one); map every consumer configuration onto whichever
    # exists so multi-config generators can generate all of them.
    set_target_properties(
        dawn::webgpu_dawn
        PROPERTIES
        MAP_IMPORTED_CONFIG_RELEASE "Release;MinSizeRel;RelWithDebInfo"
        MAP_IMPORTED_CONFIG_RELWITHDEBINFO "RelWithDebInfo;Release;MinSizeRel"
        MAP_IMPORTED_CONFIG_MINSIZEREL "MinSizeRel;Release;RelWithDebInfo"
        MAP_IMPORTED_CONFIG_DEBUG "Debug;Release;MinSizeRel;RelWithDebInfo"
    )
    # The Dawn twins of the selected SDL_GPU units (derived above).
    target_sources(bblite_native PRIVATE ${BBLITE_DAWN_SOURCES})
    target_link_libraries(bblite_core INTERFACE dawn::webgpu_dawn)
    target_compile_definitions(bblite_core INTERFACE BBLITE_HAS_DAWN=1)
    get_target_property(BBLITE_DAWN_LIBRARY_TYPE dawn::webgpu_dawn TYPE)
    if(ANDROID AND NOT BBLITE_DAWN_LIBRARY_TYPE STREQUAL "STATIC_LIBRARY")
        message(FATAL_ERROR "Android requires a monolithic static Dawn install from tools/build-dawn.ps1 -AndroidAbi.")
    endif()
    if(BBLITE_DAWN_LIBRARY_TYPE STREQUAL "SHARED_LIBRARY")
        # Dawn resolves its DXC and validator DLLs relative to the
        # loaded module, matching how Chrome deploys them beside
        # chrome.dll.
        # FXC (d3dcompiler_47.dll) is not deployed: the PAL preloads it
        # from the executable directory or System32, so only an
        # intentionally placed SDK copy ever ships. A static Dawn
        # deploys no DLLs at all.
        list(
            APPEND BBLITE_RUNTIME_LIBRARIES
            "$<TARGET_FILE:dawn::webgpu_dawn>"
        )
        if(WIN32)
            list(APPEND BBLITE_RUNTIME_LIBRARIES
                "$<TARGET_FILE_DIR:dawn::webgpu_dawn>/dxcompiler.dll"
                "$<TARGET_FILE_DIR:dawn::webgpu_dawn>/dxil.dll")
        elseif(APPLE)
            set_property(TARGET bblite_native APPEND PROPERTY BUILD_RPATH "@loader_path")
        elseif(UNIX)
            set_property(TARGET bblite_native APPEND PROPERTY BUILD_RPATH "$ORIGIN")
        endif()
    endif()
    # Whether the installed Dawn carries its built DXC
    # (tools/build-dawn.ps1 deploys dxcompiler.dll and dxil.dll into
    # bin; the minimal FXC-only install has no bin at all). An FXC-only library
    # force-ignores the use_dxc toggle with a console warning, so the
    # request is only worth making when DXC is actually present.
    if(EXISTS "${BBLITE_DAWN_DIR}/bin/dxcompiler.dll" AND
       EXISTS "${BBLITE_DAWN_DIR}/bin/dxil.dll")
        target_compile_definitions(bblite_core INTERFACE BBLITE_DAWN_DXC=1)
    else()
        target_compile_definitions(bblite_core INTERFACE BBLITE_DAWN_DXC=0)
    endif()
else()
    target_compile_definitions(bblite_core INTERFACE BBLITE_HAS_DAWN=0 BBLITE_DAWN_DXC=0)
endif()

if(SDL3_FOUND AND BBLITE_REQUIRED_IMAGE_CODECS)
    # Use libwebp's exported config; SDL_image's fallback spells WebP_FOUND
    # differently and cannot discover static WebP consistently.
    # The shared development SDL_image also reaches WebP when this scene
    # does not. Prefer its config there too; trimmed installs may omit it.
    find_package(WebP CONFIG QUIET)
    find_package(SDL3_image CONFIG REQUIRED)
    foreach(BBLITE_IMAGE_CODEC IN LISTS BBLITE_REQUIRED_IMAGE_CODECS)
        string(TOUPPER "${BBLITE_IMAGE_CODEC}" BBLITE_SDL_IMAGE_CODEC)
        if(BBLITE_SDL_IMAGE_CODEC STREQUAL "JPEG")
            set(BBLITE_SDL_IMAGE_CODEC "JPG")
        endif()
        if(NOT SDLIMAGE_${BBLITE_SDL_IMAGE_CODEC})
            message(FATAL_ERROR
                "The installed SDL_image lacks required codec '${BBLITE_IMAGE_CODEC}'. "
                "Prepare the scene's dependency features before using installed dependencies.")
        endif()
    endforeach()
    target_link_libraries(bblite_features INTERFACE
        $<IF:$<TARGET_EXISTS:SDL3_image::SDL3_image-shared>,SDL3_image::SDL3_image-shared,SDL3_image::SDL3_image-static>
    )
    # Run-time createImageBitmap decodes WebP through libwebp directly
    # (pal_image_bitmap.hpp), concurrently and outside SDL_image's lock.
    if("webp" IN_LIST BBLITE_REQUIRED_IMAGE_CODECS)
        find_package(WebP CONFIG REQUIRED)
        target_link_libraries(bblite_features INTERFACE WebP::webp)
    endif()
endif()

if("text:layout" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(harfbuzz CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE harfbuzz::harfbuzz)
endif()

if("data:locale" IN_LIST BBLITE_RUNTIME_FEATURES)
    if(WIN32)
        target_link_libraries(bblite_features INTERFACE icu)
    else()
        find_package(ICU REQUIRED COMPONENTS uc i18n)
        target_link_libraries(bblite_features INTERFACE ICU::uc ICU::i18n)
    endif()
endif()

if("platform:http" IN_LIST BBLITE_RUNTIME_FEATURES)
    if(WIN32)
        target_link_libraries(bblite_features INTERFACE winhttp)
    else()
        find_package(CURL REQUIRED)
        target_link_libraries(bblite_features INTERFACE CURL::libcurl)
    endif()
endif()

if("platform:compression" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(ZLIB REQUIRED)
    target_link_libraries(bblite_features INTERFACE ZLIB::ZLIB)
    find_package(libdeflate CONFIG REQUIRED)
    if(TARGET libdeflate::libdeflate_shared)
        target_link_libraries(bblite_features INTERFACE libdeflate::libdeflate_shared)
    elseif(TARGET libdeflate::libdeflate_static)
        target_link_libraries(bblite_features INTERFACE libdeflate::libdeflate_static)
    elseif(TARGET libdeflate::libdeflate)
        target_link_libraries(bblite_features INTERFACE libdeflate::libdeflate)
    else()
        message(FATAL_ERROR "libdeflate package found but exported no known libdeflate:: target.")
    endif()
    target_compile_definitions(bblite_features INTERFACE BBLITE_HAS_LIBDEFLATE=1)
else()
    target_compile_definitions(bblite_features INTERFACE BBLITE_HAS_LIBDEFLATE=0)
endif()

if("platform:meshopt" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(meshoptimizer CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE meshoptimizer::meshoptimizer)
endif()

if("storage:indexeddb" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(unofficial-sqlite3 CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE unofficial::sqlite3::sqlite3)
endif()

if("ui:rml" IN_LIST BBLITE_RUNTIME_FEATURES)
    # The exact RmlUi revision projected by our backend-neutral recorder
    # is pinned in upstream/rmlui.json and installed once by
    # tools/build-rmlui.ps1, patch included, instead of being re-fetched
    # and re-built inside every UI tree at configure. The generated
    # application still links only against our UI IR entry points; this
    # dependency remains behind the PAL.
    if(NOT EXISTS "${BBLITE_RMLUI_DIR}/lib/cmake/RmlUi/RmlUiConfig.cmake")
        message(
            FATAL_ERROR
            "This scene reaches ui:rml but no RmlUi install was found at "
            "${BBLITE_RMLUI_DIR}. Build it once with tools/build-rmlui.ps1, "
            "or point BBLITE_RMLUI_DIR at an existing install."
        )
    endif()
    set(
        BBLITE_RMLUI_FEATURES
        "${BBLITE_RMLUI_DIR}/bblite-rmlui-features.cmake"
    )
    if(EXISTS "${BBLITE_RMLUI_FEATURES}")
        include("${BBLITE_RMLUI_FEATURES}")
    endif()
    # The rebuild that makes an artifact current, named by every refusal
    # below: the shipping variants take the static runtime and, for a
    # scene reaching inline SVG, the plugin.
    set(BBLITE_RMLUI_BUILD_COMMAND "tools/build-rmlui.ps1")
    if(BBLITE_MINSIZE)
        if(WIN32)
            string(APPEND BBLITE_RMLUI_BUILD_COMMAND " -StaticRuntime")
        else()
            string(APPEND BBLITE_RMLUI_BUILD_COMMAND " -MinSize")
        endif()
        if("ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES)
            string(APPEND BBLITE_RMLUI_BUILD_COMMAND " -EnableSvg")
        endif()
    endif()
    if(BBLITE_MINSIZE AND WIN32 AND NOT BBLITE_RMLUI_STATIC_RUNTIME)
        message(
            FATAL_ERROR
            "A minimal UI build requires the static-CRT RmlUi variant. "
            "Build it with ${BBLITE_RMLUI_BUILD_COMMAND} and point "
            "BBLITE_RMLUI_DIR at that install."
        )
    endif()
    if(BBLITE_MINSIZE AND UNIX AND NOT BBLITE_RMLUI_MINSIZE)
        message(FATAL_ERROR "Minimal UI builds require RmlUi built with -MinSize: ${BBLITE_RMLUI_BUILD_COMMAND}.")
    endif()
    # The artifact's source and patch record is verified with the other
    # prebuilt dependencies (bblite_verify_dependency_artifacts, below).
    # The package config resolves Freetype::Freetype and lunasvg::lunasvg
    # itself (RmlUi's own Dependencies.cmake), against this tree's vcpkg
    # install via the ui manifest feature -- so both linked libraries follow
    # the consuming triplet and CRT.
    # find_package otherwise prefers its cached RmlUi_DIR even when PATHS and
    # NO_DEFAULT_PATH name a different install. The explicit BBLITE root must
    # choose both the backend sources and the linked library on reconfigure.
    set(
        RmlUi_DIR "${BBLITE_RMLUI_DIR}/lib/cmake/RmlUi"
        CACHE PATH "RmlUi package selected by BBLITE_RMLUI_DIR" FORCE
    )
    find_package(
        RmlUi CONFIG REQUIRED
        PATHS "${BBLITE_RMLUI_DIR}/lib/cmake/RmlUi"
        NO_DEFAULT_PATH
        NO_CMAKE_FIND_ROOT_PATH
    )
    if(
        "ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES
        AND NOT RMLUI_SVG_PLUGIN
    )
        message(
            FATAL_ERROR
            "This scene reaches bounded inline SVG, but the pinned RmlUi "
            "artifact was built without its SVG plugin. Rebuild it with "
            "${BBLITE_RMLUI_BUILD_COMMAND}."
        )
    endif()
    if(BBLITE_MINSIZE AND RMLUI_SVG_PLUGIN AND
       NOT "ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES)
        message(FATAL_ERROR
            "This minimal scene reaches no inline SVG but its RmlUi artifact "
            "includes LunaSVG. Use tools/build-rmlui.ps1 -StaticRuntime and "
            "BBLITE_RMLUI_DIR=artifacts/tools/rmlui-static.")
    endif()

    target_sources(
        bblite_pal_common
        PRIVATE
        "${BBLITE_NATIVE_ROOT}/src/pal_system_fonts.cpp"
        # RmlUi builds Backends/ only under its samples and installs none
        # of it, so build-rmlui.ps1 carries the SDL platform pair into
        # the artifact and the translation unit compiles here, as before.
        "${BBLITE_RMLUI_DIR}/Backends/RmlUi_Platform_SDL.cpp"
    )
    target_include_directories(bblite_features INTERFACE "${BBLITE_RMLUI_DIR}/Backends"
    )
    target_compile_definitions(bblite_features INTERFACE RMLUI_SDL_VERSION_MAJOR=3)
    target_link_libraries(bblite_features INTERFACE
        RmlUi::Core
        Freetype::Freetype
    )
    if(WIN32)
        target_link_libraries(bblite_features INTERFACE dwrite)
    elseif(ANDROID)
        target_link_libraries(bblite_features INTERFACE android)
    elseif(APPLE)
        find_library(BBLITE_CORE_TEXT CoreText REQUIRED)
        target_link_libraries(bblite_features INTERFACE
            "${BBLITE_CORE_TEXT}"
        )
        if(IOS)
            find_library(BBLITE_CORE_GRAPHICS CoreGraphics REQUIRED)
            target_link_libraries(bblite_features INTERFACE "${BBLITE_CORE_GRAPHICS}")
        endif()
    else()
        find_package(PkgConfig REQUIRED)
        pkg_check_modules(FONTCONFIG REQUIRED IMPORTED_TARGET fontconfig)
        target_link_libraries(bblite_features INTERFACE PkgConfig::FONTCONFIG)
    endif()
endif()

# The solver is reached only through `bblite/pal_physics.hpp`, whose
# implementation is one translation unit the feature list selects
# (`featureSources`). Nothing generated names Bullet.
if("physics:world" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(Bullet CONFIG REQUIRED)
    target_compile_definitions(bblite_features INTERFACE BT_THREADSAFE=1)
    if(MSVC AND CMAKE_CXX_COMPILER_ID MATCHES "Clang" AND
       NOT CMAKE_CXX_COMPILER_ARCHITECTURE_ID MATCHES "ARM")
        # The Windows Bullet package uses MSVC's SIMD solver-record layout.
        target_compile_definitions(bblite_features INTERFACE
            BT_USE_SSE BT_NO_SIMD_OPERATOR_OVERLOADS)
    endif()
    target_link_libraries(bblite_features INTERFACE BulletDynamics BulletCollision LinearMath
    )
endif()

# The navigation toolset is reached only through
# `bblite/pal_navigation.hpp`, whose implementation is one translation
# unit the feature list selects (`featureSources`). Nothing generated
# names Recast.
if("navigation:recast" IN_LIST BBLITE_RUNTIME_FEATURES)
    find_package(recastnavigation CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE
            RecastNavigation::Recast
            RecastNavigation::Detour
    )
    if("navigation:crowd" IN_LIST BBLITE_RUNTIME_FEATURES)
        target_link_libraries(bblite_features INTERFACE RecastNavigation::DetourCrowd)
    endif()
    # The tile-cache arm's own dependency: the two RecastDemo files the
    # overlay port builds into a library from the same pinned commit. Only
    # a scene that asked for obstacles links it, which is the same fact
    # that decided which build call was emitted.
    if("navigation:tile-cache" IN_LIST BBLITE_RUNTIME_FEATURES)
        target_link_libraries(bblite_features INTERFACE RecastNavigation::DetourTileCache RecastNavigation::RecastNavigationTileCache
        )
    endif()
endif()

# The Web Audio engine is reached only through `bblite/pal_audio.hpp`,
# whose implementation is one translation unit the feature list selects
# (`featureSources`). Nothing generated names LabSound. SDL3 is already
# linked as the platform layer and carries the audio device
# (`pal_audio_sdl_device.hpp`), so no second platform dependency appears.
if("audio:engine" IN_LIST BBLITE_RUNTIME_FEATURES)
    if("audio:decoded-buffer" IN_LIST BBLITE_RUNTIME_FEATURES)
        set(BBLITE_AUDIO_DECODE_FILE ON)
    else()
        set(BBLITE_AUDIO_DECODE_FILE OFF)
    endif()
    find_library(BBLITE_LABSOUND_LIBRARY NAMES LabSound
        PATHS "${BBLITE_LABSOUND_DIR}/lib" NO_DEFAULT_PATH NO_CMAKE_FIND_ROOT_PATH NO_CACHE)
    if(NOT BBLITE_LABSOUND_LIBRARY)
        message(
            FATAL_ERROR
            "This scene reaches audio:engine but no LabSound install was "
            "found at ${BBLITE_LABSOUND_DIR}. Build it once with "
            "tools/build-labsound.ps1, or point BBLITE_LABSOUND_DIR at an "
            "existing install."
        )
    endif()
    set(
        BBLITE_LABSOUND_FEATURES
        "${BBLITE_LABSOUND_DIR}/bblite-labsound-features.cmake"
    )
    if(EXISTS "${BBLITE_LABSOUND_FEATURES}")
        include("${BBLITE_LABSOUND_FEATURES}")
    endif()
    if(BBLITE_MINSIZE)
        if(WIN32 AND NOT BBLITE_LABSOUND_STATIC_RUNTIME)
            message(
                FATAL_ERROR
                "A minimal audio build requires the static-CRT LabSound "
                "variant. Build it with tools/build-labsound.ps1 "
                "-StaticRuntime (plus -EnableCodecs for decoded audio) and "
                "point BBLITE_LABSOUND_DIR at that install."
            )
        endif()
        if(UNIX AND NOT BBLITE_LABSOUND_MINSIZE)
            message(FATAL_ERROR "Minimal audio builds require tools/build-labsound.ps1 -MinSize (plus -EnableCodecs for decoded audio).")
        endif()
    endif()
    if(
        NOT BBLITE_AUDIO_CAPTURE
        AND NOT BBLITE_AUDIO_DECODE_FILE
        AND NOT BBLITE_LABSOUND_CORE_ONLY
    )
        message(
            FATAL_ERROR
            "An audio build without capture/codecs requires the core-only "
            "LabSound variant. Build it with tools/build-labsound.ps1 "
            "-CoreOnly (-StaticRuntime implies it unless -EnableCodecs is set)."
        )
    endif()
    # SYSTEM: LabSound's headers are not warning-clean under /W4, and
    # this project's own sources must stay so.
    target_include_directories(bblite_features SYSTEM INTERFACE "${BBLITE_LABSOUND_DIR}/include"
    )
    target_link_libraries(bblite_features INTERFACE
            "${BBLITE_LABSOUND_LIBRARY}"
    )
    if(APPLE)
        # The pinned LabSound uses Apple's FFT and vector math implementations.
        find_library(BBLITE_ACCELERATE Accelerate REQUIRED)
        target_link_libraries(bblite_features INTERFACE "${BBLITE_ACCELERATE}")
    endif()
    if(BBLITE_AUDIO_CAPTURE OR BBLITE_AUDIO_DECODE_FILE)
        find_library(BBLITE_NYQUIST_LIBRARY NAMES libnyquist
            PATHS "${BBLITE_LABSOUND_DIR}/lib" NO_DEFAULT_PATH NO_CMAKE_FIND_ROOT_PATH NO_CACHE)
        if(NOT BBLITE_NYQUIST_LIBRARY)
            message(
                FATAL_ERROR
                "Audio capture or decoded-file support requires libnyquist at "
                "${BBLITE_LABSOUND_DIR}/lib."
            )
        endif()
        target_link_libraries(bblite_features INTERFACE
            "${BBLITE_NYQUIST_LIBRARY}"
        )
    endif()
    if(BBLITE_AUDIO_DECODE_FILE AND NOT EXISTS "${BBLITE_LABSOUND_DIR}/include/libnyquist/Decoders.h")
        message(FATAL_ERROR "Decoded audio requires the libnyquist headers; reinstall with tools/build-labsound.ps1 (-StaticRuntime -EnableCodecs for a minimal build).")
    endif()
endif()

if(
    "export:gltf" IN_LIST BBLITE_RUNTIME_FEATURES OR
    "loader:gltf" IN_LIST BBLITE_RUNTIME_FEATURES OR
    "loader:gltf-runtime" IN_LIST BBLITE_RUNTIME_FEATURES OR
    "loader:babylon" IN_LIST BBLITE_RUNTIME_FEATURES OR
    "environment:env" IN_LIST BBLITE_RUNTIME_FEATURES OR
    "data:json" IN_LIST BBLITE_RUNTIME_FEATURES
)
    find_package(nlohmann_json CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE nlohmann_json::nlohmann_json)
    find_package(yyjson CONFIG REQUIRED)
    target_link_libraries(bblite_features INTERFACE yyjson::yyjson)
    target_compile_definitions(bblite_features INTERFACE BBLITE_HAS_YYJSON=1)
else()
    target_compile_definitions(bblite_features INTERFACE BBLITE_HAS_YYJSON=0)
endif()

if(IOS)
    # External LLVM installations often omit iOS builtins, including the
    # @available runtime used by SDL and Dawn. Use the selected Xcode's archive.
    execute_process(COMMAND xcrun --sdk "${BBLITE_IOS_SDK}" clang -print-resource-dir
        OUTPUT_VARIABLE BBLITE_IOS_CLANG_RESOURCES OUTPUT_STRIP_TRAILING_WHITESPACE
        COMMAND_ERROR_IS_FATAL ANY)
    find_library(BBLITE_IOS_RUNTIME NAMES "${BBLITE_IOS_RUNTIME_NAME}"
        PATHS "${BBLITE_IOS_CLANG_RESOURCES}/lib/darwin"
        NO_DEFAULT_PATH NO_CMAKE_FIND_ROOT_PATH NO_CACHE REQUIRED)
    target_link_libraries(bblite_features INTERFACE "${BBLITE_IOS_RUNTIME}")
endif()

# An undefined name in a `#if` is an error in this project's units: the
# macro convention above defines every bblite macro wherever it is tested.
# Dependency headers are external -- imported and SYSTEM include directories,
# and for MSVC also the INCLUDE directories (the SDK and the standard library,
# which test undefined names themselves) -- so the check never fires there.
# Sources, generated ones included, are UTF-8 and strings are stored as UTF-8:
# clang does both by default, MSVC with /utf-8 (otherwise it uses the code page).
if(MSVC)
    target_compile_options(bblite_core INTERFACE /W4 /WX /permissive- /EHsc /bigobj)
    if(CMAKE_CXX_COMPILER_ID STREQUAL "MSVC")
        target_compile_options(bblite_core INTERFACE /we4668 /external:env:INCLUDE /external:W0 /utf-8)
    else()
        target_compile_options(bblite_core INTERFACE -Wundef -Werror=undef)
    endif()
else()
    target_compile_options(bblite_core INTERFACE -Wall -Wextra -Wpedantic -Werror -Wundef)
endif()

option(
    BBLITE_MINSIZE_LTO
    "Enable link-time optimization in BBLITE_MINSIZE builds"
    ON
)
option(
    BBLITE_MINSIZE_CODE
    "Compile BBLITE_MINSIZE builds for size; OFF keeps their trimmed dependencies and compiles for speed"
    ON
)
if(BBLITE_MINSIZE AND BBLITE_MINSIZE_CODE)
    # The link-time optimization switches of each toolchain, empty when
    # BBLITE_MINSIZE_LTO is off.
    set(BBLITE_LTO_COMPILE "")
    set(BBLITE_LTO_LINK "")
    if(CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        if(MSVC)
            # clang-cl needs LLVM LTO rather than MSVC's /GL. Keep the
            # Microsoft ABI and COFF section switches so the same static
            # dependencies remain link-compatible.
            if(BBLITE_MINSIZE_LTO)
                set(BBLITE_LTO_COMPILE /clang:-flto=thin)
                set(BBLITE_LTO_LINK /LTCG)
            endif()
            target_compile_options(
                bblite_core INTERFACE /clang:-Oz ${BBLITE_LTO_COMPILE} /Gy /Gw /Zc:inline
            )
            target_link_options(
                bblite_native
                PRIVATE ${BBLITE_LTO_LINK} /OPT:REF /OPT:ICF /INCREMENTAL:NO /MAP
            )
        else()
            if(BBLITE_MINSIZE_LTO)
                set(BBLITE_LTO_COMPILE -flto=thin)
                set(BBLITE_LTO_LINK -flto=thin)
            endif()
            if(APPLE)
                target_compile_options(bblite_core INTERFACE -Oz ${BBLITE_LTO_COMPILE})
                target_link_options(bblite_native PRIVATE ${BBLITE_LTO_LINK} -Wl,-dead_strip)
            else()
                find_program(BBLITE_LLD NAMES ld.lld REQUIRED)
                target_compile_options(
                    bblite_core INTERFACE -Oz ${BBLITE_LTO_COMPILE} -ffunction-sections
                    -fdata-sections
                )
                target_link_options(
                    bblite_native
                    PRIVATE ${BBLITE_LTO_LINK} "-fuse-ld=${BBLITE_LLD}" -Wl,--gc-sections
                )
            endif()
        endif()
    elseif(MSVC)
        # The scene command uses Release for this opt-in shape. Remove its
        # superseded speed options so MSVC does not warn on every source.
        string(REPLACE "/O2" "" CMAKE_CXX_FLAGS_RELEASE "${CMAKE_CXX_FLAGS_RELEASE}")
        string(REPLACE "/Ob2" "" CMAKE_CXX_FLAGS_RELEASE "${CMAKE_CXX_FLAGS_RELEASE}")
        # Without /GL, /Gy keeps functions in their own sections for /OPT:REF.
        set(BBLITE_LTO_COMPILE /Gy)
        if(BBLITE_MINSIZE_LTO)
            set(BBLITE_LTO_COMPILE /GL)
            set(BBLITE_LTO_LINK /LTCG)
        endif()
        target_compile_options(
            bblite_core INTERFACE /O1 /Ob1 ${BBLITE_LTO_COMPILE} /Gw /Zc:inline
        )
        # /MAP emits the linker map beside the executable for
        # tools/map-size-report.mjs attribution.
        target_link_options(
            bblite_native
            PRIVATE ${BBLITE_LTO_LINK} /OPT:REF /OPT:ICF /INCREMENTAL:NO /MAP
        )
    else()
        target_compile_options(bblite_core INTERFACE -Os -ffunction-sections -fdata-sections
        )
        target_link_options(bblite_native PRIVATE -Wl,--gc-sections)
    endif()
elseif(MSVC)
    # Speed builds keep each function and datum in its own section, so the
    # linker drops what nothing reaches. Folding identical sections is the
    # size builds' (/OPT:ICF above): the type tags that are identities by
    # address (engine_object_tag, BaseEventRef::type_tag, a closure's tag)
    # are writable, which the linker never folds. /DEBUG changes both
    # defaults unless they are stated, also when the LINK environment
    # variable supplies it; dropping excludes incremental linking.
    target_compile_options(bblite_core INTERFACE /Gy /Gw)
    target_link_options(
        bblite_native
        PRIVATE "$<$<CONFIG:Release,RelWithDebInfo>:/OPT:REF;/OPT:NOICF;/INCREMENTAL:NO>"
    )
    if(CMAKE_CXX_COMPILER_ID MATCHES "Clang" AND
       CMAKE_CXX_COMPILER_ARCHITECTURE_ID STREQUAL "x64")
        # SSE4.1 rounds in one instruction (roundsd) with the results of the
        # CRT calls it replaces. x64 only, and nothing wider: FMA, AVX2 and
        # fast-math change results or the processors the build runs on.
        target_compile_options(
            bblite_core INTERFACE "$<$<CONFIG:Release,RelWithDebInfo>:/clang:-msse4.1>"
        )
    endif()
endif()
if(MSVC)
    # Lowered static data and deep scene builders can exceed Windows'
    # 1 MiB default stack (Linux/macOS default to 8 MiB). Reserve virtual
    # address space explicitly; pages remain demand-committed. One option
    # for both Microsoft-ABI compilers, whose linker is the same.
    target_link_options(bblite_native PRIVATE /STACK:8388608)
    # A shipped application opens no console window of its own. Its output still
    # reaches a caller that redirects it, and `main` stays the entry point.
    if(BBLITE_MINSIZE)
        target_link_options(bblite_native PRIVATE /SUBSYSTEM:WINDOWS /ENTRY:mainCRTStartup)
    endif()
endif()

# Every prebuilt dependency artifact this tree consumes must carry the source
# and patch record the pin and native/patches/manifest.json select.
include("${BBLITE_NATIVE_ROOT}/patch-identity.cmake")
bblite_verify_dependency_artifacts()

# Precompiled header. Every translation unit parses runtime.hpp, js_data.hpp
# and their standard-library closure before its own text; a small generated
# unit spends most of its compile there. Precompiling that invariant set
# removes the parse from every unit across development and shipping trees;
# pass -DBBLITE_PCH=OFF to compile every unit without it.
option(
    BBLITE_PCH
    "Precompile the stable native headers once per build tree"
    ON
)
# Under the native cache only Clang (clang-cl, GNU-driver Clang, and
# AppleClang) keeps the PCH, without a timestamp in it and with the PCH
# sloppiness compiler-cache.cmake sets. It builds from a source under the
# cache (bblite_shared_pch, below), so its bytes and its users' cache keys
# are the same in every tree of the checkout whose PCH inputs agree. Other
# compilers under the cache build without one.
set(BBLITE_SHARED_PCH OFF)
set(BBLITE_PCH_HEADERS "")
set(BBLITE_PCH_EXCEPTION_TYPES "")
if(BBLITE_PCH AND (NOT BBLITE_NATIVE_CACHE_ACTIVE OR CMAKE_CXX_COMPILER_ID MATCHES "Clang"))
    if(BBLITE_NATIVE_CACHE_ACTIVE)
        target_compile_options(bblite_core INTERFACE "$<$<COMPILE_LANGUAGE:CXX>:SHELL:-Xclang -fno-pch-timestamp>")
    endif()
    # The invariant repository headers bring the standard library they use;
    # the rest are what the PAL units include beyond them.
    set(
        BBLITE_PCH_HEADERS
        <bblite/runtime.hpp>
        <SDL3/SDL.h>
        <chrono>
        <cstdio>
        <cstring>
        <filesystem>
        <fstream>
        <iomanip>
        <iostream>
        <sstream>
        <stdexcept>
    )
    if(BBLITE_PAL_IMAGE_ACTIVE)
        list(PREPEND BBLITE_PCH_HEADERS <bblite/pal_image.hpp>)
    endif()
    if(BBLITE_BACKEND_SDL_GPU)
        list(APPEND BBLITE_PCH_HEADERS <SDL3/SDL_gpu.h>)
    endif()
    if(BBLITE_DAWN_SOURCES)
        list(APPEND BBLITE_PCH_HEADERS <webgpu/webgpu.h>)
    endif()
    # clang-cl on the Microsoft C++ ABI drops CatchableType copy constructors
    # for exception classes thrown only from inside a PCH
    # (test/pch-exception-copies.test.ts). Force-including a tiny inline throw
    # record per consumer TU restores the copy-constructor entries while
    # keeping full C++20 STL + <bblite/runtime.hpp> precompilation.
    if(CMAKE_CXX_COMPILER_ID STREQUAL "Clang" AND CMAKE_CXX_SIMULATE_ID STREQUAL "MSVC")
        set(
            BBLITE_PCH_EXCEPTION_TYPES
            bbl::GpuTransportError
            bbl::js::AggregateError
            bbl::js::NamedError
            bbl::js::ObjectError
            bbl::js::ThrownString
            bbl::js::UnrepresentedThrownValue
            std::bad_alloc
            std::bad_function_call
            std::bad_optional_access
            std::bad_variant_access
            std::bad_weak_ptr
            std::domain_error
            std::exception
            std::filesystem::filesystem_error
            std::invalid_argument
            std::ios_base::failure
            std::length_error
            std::logic_error
            std::out_of_range
            std::overflow_error
            std::range_error
            std::runtime_error
            std::system_error
            std::underflow_error
        )
    endif()
    # Feature-owned APIs and JSON stay in their users' include closures.
    # Built once and used by every unit of the object library and the
    # executable. The PCH consumes only bblite_core; scene-owned dependencies
    # and definitions belong to bblite_features.
    if(BBLITE_NATIVE_CACHE_ACTIVE)
        set(BBLITE_SHARED_PCH ON)
    else()
        if(BBLITE_PCH_EXCEPTION_TYPES)
            # The record is force-included in the unit that creates the PCH too,
            # before the types it names: it is empty until the PCH is loaded.
            set(_bblite_pch_loaded "${CMAKE_CURRENT_BINARY_DIR}/bblite_pch_loaded.hpp")
            file(CONFIGURE OUTPUT "${_bblite_pch_loaded}" CONTENT "#define BBLITE_PCH_LOADED 1\n")
            list(APPEND BBLITE_PCH_HEADERS "${_bblite_pch_loaded}")
        endif()
        target_precompile_headers(bblite_pal_common PRIVATE ${BBLITE_PCH_HEADERS})
        target_precompile_headers(bblite_native REUSE_FROM bblite_pal_common)
        if(BBLITE_PCH_EXCEPTION_TYPES)
            set(_bblite_exc_text "// Forced-include exception copy-constructor record for clang-cl PCH.\n#ifdef BBLITE_PCH_LOADED\n")
            set(_bblite_exc_index 0)
            foreach(_bblite_exc_type IN LISTS BBLITE_PCH_EXCEPTION_TYPES)
                string(APPEND _bblite_exc_text
                    "inline void bblite_pch_thrown_${_bblite_exc_index}(const ${_bblite_exc_type}& value) { throw value; }\n")
                math(EXPR _bblite_exc_index "${_bblite_exc_index} + 1")
            endforeach()
            string(APPEND _bblite_exc_text "#endif\n")
            set(_bblite_exc_file "${CMAKE_CURRENT_BINARY_DIR}/bblite_pch_exceptions.hpp")
            set(_bblite_exc_existing "")
            if(EXISTS "${_bblite_exc_file}")
                file(READ "${_bblite_exc_file}" _bblite_exc_existing)
            endif()
            if(NOT _bblite_exc_existing STREQUAL _bblite_exc_text)
                file(WRITE "${_bblite_exc_file}" "${_bblite_exc_text}")
            endif()
            target_compile_options(bblite_pal_common PRIVATE "/FI${_bblite_exc_file}")
            target_compile_options(bblite_native PRIVATE "/FI${_bblite_exc_file}")
        endif()
    endif()
endif()

# Amortize the scene-specific PCH only on large applications. Keep it
# separate from the cross-scene PCH and out of workers and standalone units.
list(LENGTH BBLITE_APPLICATION_PREAMBLE_UNITS BBLITE_PREAMBLE_COUNT)
if(BBLITE_SHARED_PCH AND NOT BBLITE_MINSIZE AND BBLITE_PREAMBLE_COUNT GREATER_EQUAL 64)
    add_library(bblite_application OBJECT ${BBLITE_APPLICATION_PREAMBLE_UNITS})
    target_link_libraries(bblite_application PRIVATE bblite_features)
    list(REMOVE_ITEM BBLITE_APPLICATION_UNITS ${BBLITE_APPLICATION_PREAMBLE_UNITS})
endif()
if(BBLITE_APPLICATION_UNITS)
    target_sources(bblite_native PRIVATE ${BBLITE_APPLICATION_UNITS})
endif()

# Generated headers. Without the object cache every unit reads the tree in
# place. Under it, the entry, build stamp, and application units referencing
# application.hpp read the generated tree in place; every repository unit,
# copied lowered module, and standalone application unit reads a
# content-addressed folder holding exactly the generated headers its include
# closure names (native-header-cache.cmake), so its compile line and
# dependencies follow what it reads, and a scene-invariant PAL unit's line is
# the same in every scene whose activation macros it reads agree. The
# cross-scene precompiled header must have no generated inputs.
if(BBLITE_NATIVE_CACHE_ACTIVE)
    set_source_files_properties(
        "${BBLITE_ENTRY_SOURCE}"
        "${BBLITE_NATIVE_ROOT}/src/pal_build_stamp.cpp"
        PROPERTIES INCLUDE_DIRECTORIES "${BBLITE_GENERATED_DIR}/upstream/include")
    if(BBLITE_APPLICATION_WITH_APP_HEADER)
        set_source_files_properties(
            ${BBLITE_APPLICATION_WITH_APP_HEADER}
            PROPERTIES INCLUDE_DIRECTORIES "${BBLITE_GENERATED_DIR}/sources;${BBLITE_GENERATED_DIR}/upstream/include")
    endif()
    bblite_cache_unit_headers(
        TARGETS bblite_pal_common bblite_native
        SCENE_INVARIANT bblite_pal_common
        EXCLUDE
            "${BBLITE_ENTRY_SOURCE}"
            "${BBLITE_NATIVE_ROOT}/src/pal_build_stamp.cpp"
            ${BBLITE_APPLICATION_WITH_APP_HEADER}
    )
    set(BBLITE_PCH_ROOTS "")
    foreach(bblite_pch_header IN LISTS BBLITE_PCH_HEADERS)
        if(bblite_pch_header MATCHES "^<(bblite/.+)>$")
            list(APPEND BBLITE_PCH_ROOTS "${BBLITE_NATIVE_ROOT}/include/${CMAKE_MATCH_1}")
        endif()
    endforeach()
    bblite_generated_inputs(BBLITE_PCH_GENERATED ${BBLITE_PCH_ROOTS})
    if(BBLITE_PCH_GENERATED)
        message(FATAL_ERROR "The shared PCH must not depend on generated headers: ${BBLITE_PCH_GENERATED}")
    endif()
    if(BBLITE_SHARED_PCH)
        bblite_shared_pch(
            NAME bblite_pch
            TARGETS bblite_pal_common bblite_native
            HEADERS ${BBLITE_PCH_HEADERS}
            EXCEPTION_TYPES ${BBLITE_PCH_EXCEPTION_TYPES}
        )
        if(TARGET bblite_application)
            bblite_shared_pch(
                APPLICATION
                NAME bblite_application_pch
                TARGETS bblite_application
                HEADERS ${BBLITE_PCH_HEADERS} "${BBLITE_GENERATED_DIR}/sources/application.hpp"
                EXCEPTION_TYPES ${BBLITE_PCH_EXCEPTION_TYPES}
            )
            target_sources(bblite_native PRIVATE $<TARGET_OBJECTS:bblite_application>)
        endif()
    endif()
else()
    target_include_directories(bblite_features INTERFACE "${BBLITE_GENERATED_DIR}/upstream/include")
endif()

# Runtime libraries beside the executable: the Dawn DLLs collected above
# and, for a vcpkg build, every DLL of the consumed install (the set the
# toolchain's applocal step would have copied is a subset of that
# directory; the extra links cost nothing). Hard links where the file
# system allows them, copies otherwise -- one physical file per library
# for every scene tree on the volume. A static triplet has no bin
# directory and a trimmed static SDL none either; both skip.
if(DEFINED VCPKG_INSTALLED_DIR AND DEFINED VCPKG_TARGET_TRIPLET)
    set(BBLITE_VCPKG_RUNTIME_DIRECTORY "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/bin")
else()
    set(BBLITE_VCPKG_RUNTIME_DIRECTORY "")
endif()
if(BBLITE_RUNTIME_LIBRARIES OR EXISTS "${BBLITE_VCPKG_RUNTIME_DIRECTORY}")
    add_custom_command(
        TARGET bblite_native POST_BUILD
        COMMAND
            "${CMAKE_COMMAND}"
            "-DBBLITE_FILES=${BBLITE_RUNTIME_LIBRARIES}"
            "-DBBLITE_DIRECTORY=${BBLITE_VCPKG_RUNTIME_DIRECTORY}"
            "-DBBLITE_DESTINATION=$<TARGET_FILE_DIR:bblite_native>"
            -P "${BBLITE_NATIVE_ROOT}/link-runtime-libraries.cmake"
        VERBATIM
    )
endif()

message(STATUS "Babylon Lite native features: ${BBLITE_RUNTIME_FEATURES}")
