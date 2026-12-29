# Content-addressed compile inputs for the object cache.
#
# A unit names the folder it reads generated headers from on its compile line.
# A folder holding exactly the generated headers the unit's include closure
# names, keyed on their paths and bytes, is the same folder in every tree whose
# generated inputs to that unit agree: the unit's cache key and its Ninja
# dependencies then follow what it reads, and a header only other units read
# neither rebuilds nor misses it. Closures follow #include lines without
# evaluating conditions, so a unit's set can only be a superset of what the
# preprocessor opens. Generated units compile from content-addressed copies and
# every unit of a checkout's trees uses the same precompiled header wherever its
# inputs agree, so a unit two trees generate alike is one cache entry.

if(NOT BBLITE_NATIVE_CACHE_DIR)
    message(FATAL_ERROR "native-header-cache.cmake requires the cache root compiler-cache.cmake sets (BBLITE_NATIVE_CACHE_DIR).")
endif()
get_filename_component(BBLITE_GENERATED_INCLUDE_DIR "${BBLITE_GENERATED_DIR}/upstream/include" ABSOLUTE)
get_filename_component(BBLITE_CACHED_SOURCE_DIR "${BBLITE_NATIVE_CACHE_DIR}/sources" ABSOLUTE)

# Remove orphaned content-addressed object/dep files left behind in this build
# tree by earlier configurations whose hashed source or PCH filenames are no
# longer referenced. Scheduled once per directory via cmake_language(DEFER).
function(bblite_prune_stale_cached_objects)
    if(NOT EXISTS "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles")
        return()
    endif()
    get_property(active GLOBAL PROPERTY BBLITE_ACTIVE_CACHED_SOURCES)
    file(
        GLOB_RECURSE candidates
        "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles/*.obj"
        "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles/*.o"
        "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles/*.d"
    )
    foreach(candidate IN LISTS candidates)
        get_filename_component(name "${candidate}" NAME)
        if(name MATCHES "^(.+-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]\\.(cpp|cxx|cc|c))\\.(obj\\.d|o\\.d|obj|o|d)$")
            set(source_name "${CMAKE_MATCH_1}")
            if(NOT source_name IN_LIST active)
                file(REMOVE "${candidate}")
            endif()
        endif()
    endforeach()
endfunction()

function(_bblite_register_active_cached_source copy_path)
    get_filename_component(copy_name "${copy_path}" NAME)
    set_property(GLOBAL APPEND PROPERTY BBLITE_ACTIVE_CACHED_SOURCES "${copy_name}")
    if(NOT CMAKE_SCRIPT_MODE_FILE)
        get_property(deferred DIRECTORY PROPERTY BBLITE_PRUNE_DEFERRED)
        if(NOT deferred)
            set_property(DIRECTORY PROPERTY BBLITE_PRUNE_DEFERRED TRUE)
            cmake_language(DEFER CALL bblite_prune_stale_cached_objects)
        endif()
    endif()
endfunction()

# Both scanners prefix a newline so a first-line include, including one
# after a UTF-8 BOM, has the same anchor as later directives.
string(ASCII 239 187 191 _bblite_utf8_bom)
set(_bblite_include_prefix "\n(${_bblite_utf8_bom})?[ \t]*#[ \t]*include[ \t]*")

# The files one file includes: repository files (beside it or under
# native/include) and generated headers, the latter by include name.
function(_bblite_file_includes file out_repository out_generated)
    string(MD5 key "${file}")
    get_property(scanned GLOBAL PROPERTY "BBLITE_SCANNED_${key}" SET)
    if(NOT scanned)
        string(FIND "${file}" "${BBLITE_CACHED_SOURCE_DIR}/" cached_source_at)
        if(NOT cached_source_at EQUAL 0)
            set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${file}")
        endif()
        get_filename_component(directory "${file}" DIRECTORY)
        # Scan the buffer once instead of processing every source line.
        file(READ "${file}" content)
        string(REGEX MATCHALL "${_bblite_include_prefix}[<\"][^>\"\n]+[>\"]" lines "\n${content}")
        set(repository "")
        set(generated "")
        foreach(line IN LISTS lines)
            string(REGEX MATCH "([<\"])([^>\"]+)[>\"]$" include_name "${line}")
            set(name "${CMAKE_MATCH_2}")
            if(CMAKE_MATCH_1 STREQUAL "\"" AND EXISTS "${directory}/${name}")
                get_filename_component(local "${directory}/${name}" ABSOLUTE)
                string(FIND "${local}" "${BBLITE_GENERATED_INCLUDE_DIR}/" generated_at)
                if(generated_at EQUAL 0)
                    string(LENGTH "${BBLITE_GENERATED_INCLUDE_DIR}/" prefix)
                    string(SUBSTRING "${local}" ${prefix} -1 relative)
                    list(APPEND generated "${relative}")
                else()
                    list(APPEND repository "${local}")
                endif()
            elseif(EXISTS "${BBLITE_GENERATED_INCLUDE_DIR}/${name}")
                list(APPEND generated "${name}")
            elseif(EXISTS "${BBLITE_NATIVE_ROOT}/include/${name}")
                list(APPEND repository "${BBLITE_NATIVE_ROOT}/include/${name}")
            endif()
        endforeach()
        set_property(GLOBAL PROPERTY "BBLITE_SCANNED_${key}" TRUE)
        set_property(GLOBAL PROPERTY "BBLITE_REPOSITORY_${key}" "${repository}")
        set_property(GLOBAL PROPERTY "BBLITE_GENERATED_${key}" "${generated}")
    endif()
    get_property(repository GLOBAL PROPERTY "BBLITE_REPOSITORY_${key}")
    get_property(generated GLOBAL PROPERTY "BBLITE_GENERATED_${key}")
    set(${out_repository} "${repository}" PARENT_SCOPE)
    set(${out_generated} "${generated}" PARENT_SCOPE)
endfunction()

# The generated headers one file's closure reaches, memoized per file. A file
# met again while its own closure is being collected (an include cycle) adds
# nothing there and reports its depth; every file below it on that path stays
# unmemoized, since its closure lacks the cycle's head, which is complete
# once it has gathered all of them.
function(_bblite_file_closure file depth out_headers out_low)
    string(MD5 key "${file}")
    get_property(memoized GLOBAL PROPERTY "BBLITE_CLOSURE_${key}" SET)
    if(memoized)
        get_property(headers GLOBAL PROPERTY "BBLITE_CLOSURE_${key}")
        set(${out_headers} "${headers}" PARENT_SCOPE)
        set(${out_low} ${depth} PARENT_SCOPE)
        return()
    endif()
    get_property(open GLOBAL PROPERTY "BBLITE_OPEN_${key}")
    if(open)
        set(${out_headers} "" PARENT_SCOPE)
        set(${out_low} ${open} PARENT_SCOPE)
        return()
    endif()
    set_property(GLOBAL PROPERTY "BBLITE_OPEN_${key}" ${depth})
    _bblite_file_includes("${file}" repository generated)
    set(headers ${generated})
    set(low ${depth})
    set(children ${repository})
    foreach(header IN LISTS generated)
        list(APPEND children "${BBLITE_GENERATED_INCLUDE_DIR}/${header}")
    endforeach()
    math(EXPR child_depth "${depth} + 1")
    foreach(child IN LISTS children)
        _bblite_file_closure("${child}" ${child_depth} child_headers child_low)
        list(APPEND headers ${child_headers})
        if(child_low LESS low)
            set(low ${child_low})
        endif()
    endforeach()
    list(REMOVE_DUPLICATES headers)
    set_property(GLOBAL PROPERTY "BBLITE_OPEN_${key}" "")
    if(low EQUAL depth)
        set_property(GLOBAL PROPERTY "BBLITE_CLOSURE_${key}" "${headers}")
    endif()
    set(${out_headers} "${headers}" PARENT_SCOPE)
    set(${out_low} ${low} PARENT_SCOPE)
endfunction()

# The generated headers, by include name, the given files' closures reach.
function(bblite_generated_inputs output)
    set(headers "")
    foreach(file IN LISTS ARGN)
        _bblite_file_closure("${file}" 1 file_headers low)
        list(APPEND headers ${file_headers})
    endforeach()
    list(REMOVE_DUPLICATES headers)
    list(SORT headers)
    set(${output} "${headers}" PARENT_SCOPE)
endfunction()

# The content-addressed folder holding exactly these generated headers.
function(bblite_cached_headers output)
    set(headers ${ARGN})
    list(SORT headers)
    set(identity "")
    foreach(header IN LISTS headers)
        string(MD5 key "${header}")
        get_property(digest GLOBAL PROPERTY "BBLITE_DIGEST_${key}")
        if(NOT digest)
            file(SHA256 "${BBLITE_GENERATED_INCLUDE_DIR}/${header}" digest)
            set_property(GLOBAL PROPERTY "BBLITE_DIGEST_${key}" "${digest}")
        endif()
        string(APPEND identity "${header}:${digest}\n")
    endforeach()
    string(SHA256 key "${identity}")
    # Ninja opens a header through the build folder: 260 characters at most on Windows.
    string(SUBSTRING "${key}" 0 16 key)
    get_filename_component(cache_root "${BBLITE_NATIVE_CACHE_DIR}/headers" ABSOLUTE)
    set(directory "${cache_root}/${key}")
    file(MAKE_DIRECTORY "${cache_root}")
    file(LOCK "${cache_root}/${key}.lock" GUARD FUNCTION TIMEOUT 60)
    # Reuse age is separate from compiler input mtimes (clean --cache-days).
    file(TOUCH "${cache_root}/${key}.lock")
    if(NOT EXISTS "${directory}/complete")
        foreach(header IN LISTS headers)
            configure_file("${BBLITE_GENERATED_INCLUDE_DIR}/${header}"
                "${directory}/${header}" COPYONLY)
        endforeach()
        file(WRITE "${directory}/complete" "${identity}")
    endif()
    set(${output} "${directory}" PARENT_SCOPE)
endfunction()

# Each generated unit as a copy named by its bytes: two trees generating the
# same unit compile the same path. A diagnostic names the copy,
# `<unit>-<digest>.cpp`, whose lines are the generated unit's.
# Generated .cpp files are intentionally NOT appended to CMAKE_CONFIGURE_DEPENDS
# (generatorWouldReconfigure tracks generated source freshness directly when the
# native cache is active, avoiding mid-build Ninja RERUN_CMAKE churn).
function(_bblite_cache_source output source)
    # The optional third argument is the normalized application unit.
    if(ARGC GREATER 2)
        string(SHA256 digest "${ARGV2}")
    else()
        file(SHA256 "${source}" digest)
    endif()
    string(SUBSTRING "${digest}" 0 16 digest)
    get_filename_component(stem "${source}" NAME_WE)
    get_filename_component(extension "${source}" LAST_EXT)
    set(copy "${BBLITE_CACHED_SOURCE_DIR}/${stem}-${digest}${extension}")
    file(LOCK "${copy}.lock" GUARD FUNCTION TIMEOUT 60)
    file(TOUCH "${copy}.lock")
    if(NOT EXISTS "${copy}")
        # Publish only complete copies, without configure_file's implicit
        # reconfigure dependency on the generated source.
        if(ARGC GREATER 2)
            file(WRITE "${copy}.partial" "${ARGV2}")
        else()
            file(COPY_FILE "${source}" "${copy}.partial")
        endif()
        file(RENAME "${copy}.partial" "${copy}")
    endif()
    _bblite_register_active_cached_source("${copy}")
    set(${output} "${copy}" PARENT_SCOPE)
endfunction()

function(bblite_content_addressed_sources output)
    set(copies "")
    file(MAKE_DIRECTORY "${BBLITE_CACHED_SOURCE_DIR}")
    foreach(source IN LISTS ARGN)
        _bblite_cache_source(copy "${source}")
        list(APPEND copies "${copy}")
    endforeach()
    set(${output} "${copies}" PARENT_SCOPE)
endfunction()

# Content-address non-entry lowered application/library units. Units whose only
# quoted include is `(..|sources/)*application.hpp` normalize that include to
# `"application.hpp"` and receive `${BBLITE_GENERATED_DIR}/sources` in their
# include directories; units with other relative includes stay in place.
function(bblite_content_addressed_application_sources output out_with_app_header out_preamble)
    set(copies "")
    set(with_app_header "")
    set(preamble "")
    file(MAKE_DIRECTORY "${BBLITE_CACHED_SOURCE_DIR}")
    foreach(source IN LISTS ARGN)
        # Read once for both the include scan and normalization.
        file(READ "${source}" content)
        string(REGEX MATCHALL "${_bblite_include_prefix}\"[^\"\n]+\"" quoted_includes "\n${content}")
        set(can_cache TRUE)
        set(needs_app_header FALSE)
        foreach(line IN LISTS quoted_includes)
            if(line MATCHES "^${_bblite_include_prefix}\"(\\.\\./|sources/)*application\\.hpp\"")
                set(needs_app_header TRUE)
            else()
                set(can_cache FALSE)
            endif()
        endforeach()
        if(NOT can_cache)
            list(APPEND copies "${source}")
            list(APPEND with_app_header "${source}")
            continue()
        endif()
        if(needs_app_header)
            string(
                REGEX REPLACE
                "([ \t]*#[ \t]*include[ \t]*\")(\\.\\./|sources/)*application\\.hpp(\")"
                "\\1application.hpp\\3"
                normalized
                "${content}"
            )
            _bblite_cache_source(copy "${source}" "${normalized}")
            list(APPEND copies "${copy}")
            list(APPEND with_app_header "${copy}")
            # A forced preamble must not move an include ahead of a define,
            # a conditional or another header. Only the leading include of
            # the normalized application modules qualifies.
            string(SUBSTRING "${normalized}" 0 512 prefix)
            if(prefix MATCHES "^(${_bblite_utf8_bom})?([ \t\r\n]|//[^\n]*\n)*#include \"application\\.hpp\"")
                list(APPEND preamble "${copy}")
            endif()
        else()
            _bblite_cache_source(copy "${source}")
            list(APPEND copies "${copy}")
        endif()
    endforeach()
    set(${output} "${copies}" PARENT_SCOPE)
    set(${out_with_app_header} "${with_app_header}" PARENT_SCOPE)
    set(${out_preamble} "${preamble}" PARENT_SCOPE)
endfunction()

# Give every repository and copied generated unit of the targets its own
# folder. SCENE_INVARIANT names targets whose units may read only the
# activation macros: a unit there that reaches any other generated header is
# refused, since its compile line would then differ between scenes that reach
# the same features. EXCLUDE names units that read the tree in place.
function(bblite_cache_unit_headers)
    cmake_parse_arguments(PARSE_ARGV 0 arg "" "" "TARGETS;SCENE_INVARIANT;EXCLUDE")
    foreach(target IN LISTS arg_TARGETS)
        get_target_property(sources ${target} SOURCES)
        foreach(source IN LISTS sources)
            get_filename_component(source "${source}" ABSOLUTE BASE_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
            string(FIND "${source}" "${BBLITE_NATIVE_ROOT}/src/" native_at)
            string(FIND "${source}" "${BBLITE_CACHED_SOURCE_DIR}/" copy_at)
            if((NOT native_at EQUAL 0 AND NOT copy_at EQUAL 0) OR source IN_LIST arg_EXCLUDE)
                continue()
            endif()
            bblite_generated_inputs(headers "${source}")
            if(NOT headers)
                continue()
            endif()
            if(target IN_LIST arg_SCENE_INVARIANT)
                foreach(header IN LISTS headers)
                    if(NOT header MATCHES "^bblite/features/")
                        message(FATAL_ERROR
                            "${source} reaches the generated ${header}; a scene-invariant PAL "
                            "unit reads only bblite/features/ macros.")
                    endif()
                endforeach()
            endif()
            bblite_cached_headers(directory ${headers})
            set_source_files_properties("${source}" PROPERTIES INCLUDE_DIRECTORIES "${directory}")
        endforeach()
    endforeach()
endfunction()

# A precompiled header shared by build trees, for Clang (clang-cl, GNU-driver
# Clang, and AppleClang). ccache keys a user's compile on the PCH's bytes, and
# Clang records in them the absolute path of every file the PCH was built from;
# CMake's own PCH is built from cmake_pch.hxx in each tree, and for MSVC-style
# /Yc and /Yu ccache also drops base_dir and keys on the tree's absolute paths,
# so no user of it hit across scenes. This PCH is built with Clang's own
# -emit-pch from a source named by its text under the cache and read through
# -include-pch. Its creation is cached without base_dir: the entry records this
# checkout's paths, so the trees of this checkout share one PCH and its users'
# entries, and a PCH naming another worktree's files is never handed out. Where
# ccache preprocesses a user, the PCH's source is included as text. NAME is the
# PCH's own object library; HEADERS are `<system>` spellings or absolute paths;
# optional EXCEPTION_TYPES emits a content-addressed forced-include header so
# clang-cl preserves Microsoft-ABI CatchableType copy constructors for
# PCH-declared types.
function(bblite_shared_pch)
    cmake_parse_arguments(PARSE_ARGV 0 arg "APPLICATION" "NAME" "TARGETS;HEADERS;EXCEPTION_TYPES")
    set(text "// A precompiled header of native/CMakeLists.txt.\n")
    foreach(header IN LISTS arg_HEADERS)
        if(header MATCHES "^<")
            string(APPEND text "#include ${header}\n")
        else()
            string(APPEND text "#include \"${header}\"\n")
        endif()
    endforeach()
    string(SHA256 key "${text}")
    string(SUBSTRING "${key}" 0 16 key)
    get_filename_component(source "${BBLITE_NATIVE_CACHE_DIR}/pch/bblite_pch-${key}.cxx" ABSOLUTE)
    get_filename_component(directory "${source}" DIRECTORY)
    file(MAKE_DIRECTORY "${directory}")
    file(LOCK "${source}.lock" TIMEOUT 60)
    file(TOUCH "${source}.lock")
    if(NOT EXISTS "${source}")
        file(WRITE "${source}.partial" "${text}")
        file(RENAME "${source}.partial" "${source}")
    endif()
    file(LOCK "${source}.lock" RELEASE)
    _bblite_register_active_cached_source("${source}")
    set(exception_record "")
    if(arg_EXCEPTION_TYPES)
        set(exception_text "// Forced-include exception copy-constructor record for clang-cl PCH.\n")
        set(exception_index 0)
        foreach(exception_type IN LISTS arg_EXCEPTION_TYPES)
            string(APPEND exception_text
                "inline void bblite_pch_thrown_${exception_index}(const ${exception_type}& value) { throw value; }\n")
            math(EXPR exception_index "${exception_index} + 1")
        endforeach()
        if(arg_APPLICATION)
            # These additional exceptions are declared only when the application
            # reaches their headers. clang-cl's __if_exists tests the final name.
            string(APPEND exception_text "namespace bbl::ir {} namespace bbl::pal {} namespace bbl::pinned {}\n")
            foreach(exception_type IN ITEMS
                    bbl::ir::Unsupported bbl::ir::Thrown bbl::pinned::ThrownValue
                    bbl::pal::InvalidCanvasState bbl::pal::CanvasRangeError
                    bbl::pal::DataCloneError bbl::pal::ComputeTextureValidationError)
                string(APPEND exception_text
                    "__if_exists(${exception_type}) { inline void bblite_pch_thrown_${exception_index}(const ${exception_type}& value) { throw value; } }\n")
                math(EXPR exception_index "${exception_index} + 1")
            endforeach()
        endif()
        string(SHA256 exception_key "${exception_text}")
        string(SUBSTRING "${exception_key}" 0 16 exception_key)
        get_filename_component(
            exception_record
            "${BBLITE_NATIVE_CACHE_DIR}/pch/bblite_pch_exceptions-${exception_key}.hpp"
            ABSOLUTE
        )
        file(LOCK "${exception_record}.lock" TIMEOUT 60)
        file(TOUCH "${exception_record}.lock")
        if(NOT EXISTS "${exception_record}")
            file(WRITE "${exception_record}.partial" "${exception_text}")
            file(RENAME "${exception_record}.partial" "${exception_record}")
        endif()
        file(LOCK "${exception_record}.lock" RELEASE)
    endif()
    add_library(${arg_NAME} OBJECT "${source}")
    if(arg_APPLICATION)
        target_link_libraries(${arg_NAME} PRIVATE bblite_features)
        target_include_directories(${arg_NAME} PRIVATE "${BBLITE_GENERATED_DIR}/sources" "${BBLITE_GENERATED_INCLUDE_DIR}")
    else()
        target_link_libraries(${arg_NAME} PRIVATE bblite_core)
    endif()
    # As clang-cl's /Yc does, the PCH instantiates the templates its headers
    # leave pending, so no user instantiates them again.
    target_compile_options(
        ${arg_NAME} PRIVATE "SHELL:-Xclang -emit-pch" "SHELL:-Xclang -fpch-instantiate-templates"
    )
    set(launcher ${CMAKE_CXX_COMPILER_LAUNCHER})
    list(FILTER launcher EXCLUDE REGEX "^base_dir=")
    set_property(TARGET ${arg_NAME} PROPERTY CXX_COMPILER_LAUNCHER "${launcher}")
    # The compile's output object is the PCH the units read. A source's
    # OBJECT_DEPENDS takes no generator expression, so the units depend on a
    # stamp written after each compile of it. ccache's depend mode can
    # distinguish PCH revisions in the manifest but store their objects
    # under the same result key. Include the digest in the key itself.
    set(pch "$<TARGET_OBJECTS:${arg_NAME}>")
    set(stamp "${CMAKE_CURRENT_BINARY_DIR}/${arg_NAME}.stamp")
    set(stamp_script "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/pch-stamp.cmake")
    add_custom_command(
        OUTPUT "${stamp}"
        COMMAND "${CMAKE_COMMAND}" "-DPCH=${pch}" "-DSTAMP=${stamp}" -P "${stamp_script}"
        DEPENDS "${pch}" "${stamp_script}"
        VERBATIM
    )
    add_custom_target(${arg_NAME}_stamp DEPENDS "${stamp}")
    foreach(target IN LISTS arg_TARGETS)
        add_dependencies(${target} ${arg_NAME}_stamp)
        set_property(TARGET ${target} APPEND PROPERTY CXX_COMPILER_LAUNCHER "extra_files_to_hash=${stamp}")
        target_compile_options(
            ${target} PRIVATE "$<$<COMPILE_LANGUAGE:CXX>:SHELL:-Xclang -include-pch -Xclang ${pch}>"
        )
        if(exception_record)
            get_filename_component(exception_name "${exception_record}" NAME)
            target_include_directories(${target} PRIVATE "${directory}")
            if(CMAKE_CXX_COMPILER_FRONTEND_VARIANT STREQUAL "MSVC")
                target_compile_options(${target} PRIVATE "$<$<COMPILE_LANGUAGE:CXX>:/FI${exception_name}>")
            else()
                target_compile_options(${target} PRIVATE "$<$<COMPILE_LANGUAGE:CXX>:SHELL:-include ${exception_name}>")
            endif()
        endif()
        get_target_property(sources ${target} SOURCES)
        set_property(SOURCE ${sources} APPEND PROPERTY OBJECT_DEPENDS "${stamp}")
    endforeach()
endfunction()
