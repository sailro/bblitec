# The dependencies of a scene, as the names of vcpkg.json's features:
# BBLITE_DEPENDENCIES. Configure links what this list names
# (CMakeLists.txt) and records it in the cache, from which a package takes
# its notices (src/package-notices.ts); VCPKG_MANIFEST_FEATURES, what vcpkg
# installs, holds at least the same names.
set(BBLITE_DEPENDENCIES "")

# Selects `dependency` when the scene reaches one of the features that follow.
macro(bblite_dependency_of dependency)
    foreach(BBLITE_DEPENDENCY_FEATURE IN ITEMS ${ARGN})
        if("${BBLITE_DEPENDENCY_FEATURE}" IN_LIST BBLITE_RUNTIME_FEATURES)
            list(APPEND BBLITE_DEPENDENCIES "${dependency}")
            break()
        endif()
    endforeach()
endmacro()

# SDL comes from vcpkg unless a trimmed SDL artifact replaces it: a build
# naming one (BBLITE_SDL_DIR), and every shipping profile
# (tools/shipping-profile.cmake), which always builds against one.
if(NOT BBLITE_SDL_DIR AND NOT BBLITE_SDL_TRIMMED)
    list(APPEND BBLITE_DEPENDENCIES "sdl")
endif()

# Image codecs reached by the scene's materialized assets: generation
# writes the list into features.cmake, and a tree without one is not a
# tree this file knows how to build.
if(NOT DEFINED BBLITE_IMAGE_CODECS)
    message(
        FATAL_ERROR
        "${BBLITE_GENERATED_DIR}/features.cmake carries no BBLITE_IMAGE_CODECS "
        "list; regenerate the scene (scene -- compile <id>)."
    )
endif()
set(BBLITE_REQUIRED_IMAGE_CODECS ${BBLITE_IMAGE_CODECS})
if(BBLITE_VISUAL_CAPTURE)
    list(APPEND BBLITE_REQUIRED_IMAGE_CODECS "png")
endif()
file(READ "${BBLITE_NATIVE_ROOT}/vcpkg.json" BBLITE_DEPENDENCY_MANIFEST)
foreach(BBLITE_IMAGE_CODEC IN LISTS BBLITE_REQUIRED_IMAGE_CODECS)
    string(JSON BBLITE_CODEC_METADATA_TYPE ERROR_VARIABLE BBLITE_CODEC_ERROR
        TYPE "${BBLITE_DEPENDENCY_MANIFEST}" features "${BBLITE_IMAGE_CODEC}" "$bblite-image")
    if(BBLITE_CODEC_ERROR OR NOT BBLITE_CODEC_METADATA_TYPE STREQUAL "OBJECT")
        message(FATAL_ERROR "Unknown BBLITE_IMAGE_CODECS entry '${BBLITE_IMAGE_CODEC}'; regenerate the scene.")
    endif()
    list(APPEND BBLITE_DEPENDENCIES "${BBLITE_IMAGE_CODEC}")
endforeach()

bblite_dependency_of("physics" "physics:world")
bblite_dependency_of("navigation" "navigation:recast")
bblite_dependency_of("navigation-crowd" "navigation:crowd")
bblite_dependency_of("navigation-tile-cache" "navigation:tile-cache")
bblite_dependency_of("ui" "ui:rml")
# The development RmlUi artifact is built with its SVG plugin.
if(NOT BBLITE_MINSIZE OR "ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES)
    bblite_dependency_of("ui-svg" "ui:rml")
endif()
bblite_dependency_of("text-layout" "text:layout")
bblite_dependency_of("locale" "data:locale")
bblite_dependency_of("http" "platform:http")
bblite_dependency_of("compression" "platform:compression")
bblite_dependency_of("meshopt" "platform:meshopt")
bblite_dependency_of("indexeddb" "storage:indexeddb")
bblite_dependency_of("json"
    "data:json" "environment:env" "export:gltf" "loader:babylon" "loader:gltf" "loader:gltf-runtime")

list(REMOVE_DUPLICATES BBLITE_DEPENDENCIES)
list(APPEND VCPKG_MANIFEST_FEATURES ${BBLITE_DEPENDENCIES})
list(REMOVE_DUPLICATES VCPKG_MANIFEST_FEATURES)
