# features.cmake names each GPU unit by its SDL_GPU file. Resolve only the
# compiled backends; an unselected backend's source files need not exist.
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
        "${BBLITE_NATIVE_ROOT}/src/pal_image.cpp"
    )
elseif(BBLITE_SDL_APPLICATION_SOURCES)
    list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_gpu_frame.cpp")
endif()
# A reached codec compiles the application's readers that decode through it.
if(BBLITE_REQUIRED_IMAGE_CODECS AND BBLITE_SDL_APPLICATION_SOURCES)
    list(APPEND BBLITE_RUNTIME_SOURCES "${BBLITE_NATIVE_ROOT}/src/pal_image.cpp")
endif()
list(REMOVE_DUPLICATES BBLITE_RUNTIME_SOURCES)
