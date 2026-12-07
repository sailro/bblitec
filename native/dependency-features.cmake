# SDL comes from vcpkg unless a trimmed SDL artifact replaces it: a build
# naming one (BBLITE_SDL_DIR), and every shipping profile
# (tools/shipping-profile.cmake), which always builds against one.
if(NOT BBLITE_SDL_DIR AND NOT BBLITE_SDL_TRIMMED AND NOT "sdl" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "sdl")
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
    if(NOT "${BBLITE_IMAGE_CODEC}" IN_LIST VCPKG_MANIFEST_FEATURES)
        list(APPEND VCPKG_MANIFEST_FEATURES "${BBLITE_IMAGE_CODEC}")
    endif()
endforeach()

# The rigid-body solver, selected the same way and for the same reason: a
# scene that creates no physics world installs and links nothing.
if(
    "physics:world" IN_LIST BBLITE_RUNTIME_FEATURES
    AND NOT "physics" IN_LIST VCPKG_MANIFEST_FEATURES
)
    list(APPEND VCPKG_MANIFEST_FEATURES "physics")
endif()

# The navigation toolset, same shape: a scene that creates no navigation
# plugin installs and links nothing.
if(
    "navigation:recast" IN_LIST BBLITE_RUNTIME_FEATURES
    AND NOT "navigation" IN_LIST VCPKG_MANIFEST_FEATURES
)
    list(APPEND VCPKG_MANIFEST_FEATURES "navigation")
endif()
foreach(BBLITE_NAV_COMPONENT IN ITEMS "crowd" "tile-cache")
    if("navigation:${BBLITE_NAV_COMPONENT}" IN_LIST BBLITE_RUNTIME_FEATURES)
        list(APPEND VCPKG_MANIFEST_FEATURES "navigation-${BBLITE_NAV_COMPONENT}")
    endif()
endforeach()

# Scene-created DOM lowers to a retained UI IR. Only that reached surface
# installs the font dependency and composes RmlUi into the executable.
if(
    "ui:rml" IN_LIST BBLITE_RUNTIME_FEATURES
    AND NOT "ui" IN_LIST VCPKG_MANIFEST_FEATURES
)
    list(APPEND VCPKG_MANIFEST_FEATURES "ui")
endif()
if("ui:rml" IN_LIST BBLITE_RUNTIME_FEATURES AND
   ("ui:inline-svg" IN_LIST BBLITE_RUNTIME_FEATURES OR NOT BBLITE_MINSIZE) AND
   NOT "ui-svg" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "ui-svg")
endif()

if("text:layout" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "text-layout" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "text-layout")
endif()

if("data:locale" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "locale" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "locale")
endif()

if("platform:http" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "http" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "http")
endif()

if("platform:compression" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "compression" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "compression")
endif()

if("platform:meshopt" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "meshopt" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "meshopt")
endif()

if("storage:indexeddb" IN_LIST BBLITE_RUNTIME_FEATURES AND NOT "indexeddb" IN_LIST VCPKG_MANIFEST_FEATURES)
    list(APPEND VCPKG_MANIFEST_FEATURES "indexeddb")
endif()

if(
    (
        "loader:gltf" IN_LIST BBLITE_RUNTIME_FEATURES OR
        "loader:babylon" IN_LIST BBLITE_RUNTIME_FEATURES OR
        "environment:env" IN_LIST BBLITE_RUNTIME_FEATURES OR
        "data:json" IN_LIST BBLITE_RUNTIME_FEATURES
    )
    AND NOT "json" IN_LIST VCPKG_MANIFEST_FEATURES
)
    list(APPEND VCPKG_MANIFEST_FEATURES "json")
endif()

