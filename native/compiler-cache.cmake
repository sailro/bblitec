option(BBLITE_NATIVE_CACHE "Reuse compiled objects across scene trees with ccache" ON)
# The cache root: ccache's objects and native-header-cache.cmake's
# content-addressed inputs, with or without ccache.
set(BBLITE_NATIVE_CACHE_DIR "${BBLITE_NATIVE_ROOT}/../artifacts/native-cache" CACHE PATH "Shared native object cache")
get_filename_component(BBLITE_NATIVE_CACHE_DIR "${BBLITE_NATIVE_CACHE_DIR}" ABSOLUTE)

# Whether Ninja can read every header under BASE by its path relative to the
# build folder. It takes the /showIncludes lines through GetFullPathNameA, which
# refuses 260 characters of build folder and path before it folds the `..`.
function(_bblite_ninja_reads_relative_headers output base)
    set(${output} TRUE PARENT_SCOPE)
    if(NOT MSVC OR NOT CMAKE_GENERATOR MATCHES "Ninja")
        return()
    endif()
    set(generated "${BBLITE_GENERATED_DIR}/upstream/include")
    set(installed "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/include")
    # A generated header is read in place or from the cache (native-header-cache.cmake).
    set(roots "${generated}" "${generated}" "${installed}")
    set(spellings "${generated}" "${BBLITE_NATIVE_CACHE_DIR}/headers/0123456789abcdef" "${installed}")
    foreach(root spelling IN ZIP_LISTS roots spellings)
        cmake_path(IS_PREFIX base "${spelling}" NORMALIZE inside)
        if(NOT inside)
            continue()
        endif()
        file(GLOB_RECURSE headers RELATIVE "${root}" "${root}/*")
        if(NOT "physics" IN_LIST BBLITE_DEPENDENCIES)
            # The longest paths of the install, which only the solver's units include.
            list(FILTER headers EXCLUDE REGEX "^bullet/")
        endif()
        file(RELATIVE_PATH relative "${CMAKE_BINARY_DIR}" "${spelling}")
        string(LENGTH "${CMAKE_BINARY_DIR}/${relative}/" prefix)
        foreach(header IN LISTS headers)
            string(LENGTH "${header}" length)
            math(EXPR length "${prefix} + ${length}")
            if(length GREATER_EQUAL 260)
                set(${output} FALSE PARENT_SCOPE)
                return()
            endif()
        endforeach()
    endforeach()
endfunction()

set(BBLITE_NATIVE_CACHE_ACTIVE OFF)
if(BBLITE_NATIVE_CACHE AND CMAKE_GENERATOR MATCHES "Ninja|Makefiles" AND NOT CMAKE_CXX_COMPILER_LAUNCHER)
    find_program(BBLITE_CCACHE NAMES ccache HINTS "${BBLITE_NATIVE_ROOT}/../artifacts/tools/ccache")
    if(BBLITE_CCACHE)
        # Worktrees share this cache (tools/setup-worktree.ps1). base_dir makes
        # every path under the checkout relative in the key, so another
        # checkout of the same sources hits; the size covers several trees'
        # populations instead of evicting them in turn. The sloppiness lets
        # Clang precompiled-header users be cached (native/CMakeLists.txt);
        # no native unit reads __DATE__ or __TIME__. In depend mode a miss
        # takes the unit's headers from the compiler's own dependency output
        # instead of preprocessing the unit first, a pass that re-reads every
        # header its precompiled header holds (about 0.4 s a unit); hits come
        # from direct mode either way. base_dir also makes the compiler print
        # its headers relative to the build folder: a tree Ninja could not read
        # them from keeps absolute paths, and shares its entries within its
        # checkout only.
        get_filename_component(BBLITE_CACHE_BASE_DIR "${BBLITE_NATIVE_ROOT}/.." ABSOLUTE)
        _bblite_ninja_reads_relative_headers(BBLITE_CACHE_RELATIVE_PATHS "${BBLITE_CACHE_BASE_DIR}")
        if(BBLITE_CACHE_RELATIVE_PATHS)
            set(BBLITE_CACHE_BASE_OPTION "base_dir=${BBLITE_CACHE_BASE_DIR};")
        else()
            set(BBLITE_CACHE_BASE_OPTION "")
        endif()
        set(CMAKE_CXX_COMPILER_LAUNCHER
            "${BBLITE_CCACHE};cache_dir=${BBLITE_NATIVE_CACHE_DIR};namespace=bblite;${BBLITE_CACHE_BASE_OPTION}max_size=25G;depend_mode=true;sloppiness=pch_defines,time_macros,include_file_mtime,include_file_ctime")
        if(CMAKE_CXX_COMPILER_ID STREQUAL "Clang" AND CMAKE_CXX_COMPILER_FRONTEND_VARIANT STREQUAL "MSVC")
            # ccache replays /showIncludes on a hit; it does not retain the
            # dependency file requested through CMake's -clang:-MF spelling.
            set(CMAKE_DEPFILE_FLAGS_CXX "/showIncludes")
            set(CMAKE_CXX_DEPFILE_FORMAT msvc)
        endif()
        string(TOUPPER "${CMAKE_BUILD_TYPE}" BBLITE_CACHE_CONFIG)
        set(BBLITE_CACHE_FLAGS "${CMAKE_CXX_FLAGS} ${CMAKE_CXX_FLAGS_${BBLITE_CACHE_CONFIG}}")
        # Sources have absolute paths. Release objects can share a cache key
        # across output directories; debug builds retain directory checks.
        if(CMAKE_BUILD_TYPE MATCHES "^(Release|MinSizeRel)$" AND NOT BBLITE_CACHE_FLAGS MATCHES "[-/]Z[iI7]|(^| )-g")
            list(APPEND CMAKE_CXX_COMPILER_LAUNCHER "hash_dir=false")
        endif()
        set(BBLITE_NATIVE_CACHE_ACTIVE ON)
    endif()
endif()
