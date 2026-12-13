# featureSources selects canonical SDL_GPU unit names. Resolve only the
# compiled backends; an unselected backend's source files need not exist.
# Core scene families compile separately from optional families (shadows,
# post-process/screen-space, SSAO, GPU picking) so scenes omitting optional
# families neither compile them nor fragment their header-cache / ccache keys.
set(BBLITE_SCENE_DRIVER_SOURCES ${BBLITE_RUNTIME_SOURCES})
list(FILTER BBLITE_SCENE_DRIVER_SOURCES INCLUDE REGEX "/src/pal_sdl_gpu\\.cpp$")
if(BBLITE_SCENE_DRIVER_SOURCES)
    list(FILTER BBLITE_RUNTIME_SOURCES EXCLUDE REGEX "/src/pal_sdl_gpu\\.cpp$")
    list(
        APPEND BBLITE_RUNTIME_SOURCES
        "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_meshes.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_variants.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_textures.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_targets.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu.cpp"
    )
    if("shadow:pcf" IN_LIST BBLITE_RUNTIME_FEATURES OR "shadow:esm" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_shadows.cpp")
    endif()
    if("renderer:post-process" IN_LIST BBLITE_RUNTIME_FEATURES OR "renderer:screen-space" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_post_process.cpp")
    endif()
    if("renderer:ssao" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_ssao.cpp")
    endif()
    if(
        "renderer:depth-pyramid" IN_LIST BBLITE_RUNTIME_FEATURES
        OR "texture:prefilter-cube" IN_LIST BBLITE_RUNTIME_FEATURES
        OR "renderer:ssr" IN_LIST BBLITE_RUNTIME_FEATURES
    )
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_ssr.cpp")
    endif()
    if("renderer:volumetric-fog" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_volumetric_fog.cpp")
    endif()
    if("light:cookie" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_light_cookie.cpp")
    endif()
    if("picking:gpu" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_scene_picking.cpp")
    endif()
endif()
if("platform:window" IN_LIST BBLITE_RUNTIME_FEATURES)
    list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_sdl_gpu_window_presenter.cpp")
endif()
set(BBLITE_SDL_GPU_SOURCES ${BBLITE_RUNTIME_SOURCES})
set(BBLITE_GPU_SOURCE_PATTERN "/src/pal_sdl_gpu[^/]*\\.cpp$")
list(FILTER BBLITE_SDL_GPU_SOURCES INCLUDE REGEX "${BBLITE_GPU_SOURCE_PATTERN}")
set(BBLITE_DAWN_SOURCES "")
if(BBLITE_BACKEND_DAWN)
    foreach(bblite_sdl_gpu_source IN LISTS BBLITE_SDL_GPU_SOURCES)
        string(REPLACE "/src/pal_sdl_gpu" "/src/pal_dawn" bblite_dawn_source "${bblite_sdl_gpu_source}")
        if(NOT EXISTS "${bblite_dawn_source}")
            message(FATAL_ERROR "The selected Dawn backend needs ${bblite_dawn_source}.")
        endif()
        list(APPEND BBLITE_DAWN_SOURCES "${bblite_dawn_source}")
    endforeach()
endif()
if(NOT BBLITE_BACKEND_SDL_GPU)
    list(FILTER BBLITE_RUNTIME_SOURCES EXCLUDE REGEX "${BBLITE_GPU_SOURCE_PATTERN}")
    set(BBLITE_SDL_GPU_SOURCES "")
endif()
# Shared GPU concerns are needed by every renderer and the window presenter;
# the SDL application loop reads the frame options without either.
set(BBLITE_SDL_APPLICATION_SOURCES ${BBLITE_RUNTIME_SOURCES})
list(FILTER BBLITE_SDL_APPLICATION_SOURCES INCLUDE REGEX "/src/pal_sdl\\.cpp$")
if(BBLITE_SDL_GPU_SOURCES OR BBLITE_DAWN_SOURCES)
    list(
        APPEND BBLITE_RUNTIME_SOURCES
        "${BBLITE_NATIVE_ROOT}/src/pal_gpu_frame.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_gpu_images.cpp"
        "${BBLITE_NATIVE_ROOT}/src/pal_gpu_shared.cpp"
    )
elseif(BBLITE_SDL_APPLICATION_SOURCES)
    list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_gpu_frame.cpp")
endif()
