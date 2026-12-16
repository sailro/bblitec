# Track even the first asset after an empty generation. A membership change
# must sync older files too; adding them to DEPENDS alone does not dirty a stamp.
file(GLOB_RECURSE bblite_asset_files CONFIGURE_DEPENDS "${BBLITE_GENERATED_DIR}/assets/*")
if(bblite_asset_files)
    set(asset_manifest "${CMAKE_CURRENT_BINARY_DIR}/bblite-generated-assets.manifest")
    string(SHA256 membership "${bblite_asset_files}")
    file(GENERATE OUTPUT "${asset_manifest}" CONTENT "${membership}")
    # CMake 3.24/3.25 lack the content-comparing directory command.
    if(CMAKE_VERSION VERSION_LESS 3.26)
        set(bblite_asset_copy copy_directory)
    else()
        set(bblite_asset_copy copy_directory_if_different)
    endif()
    get_property(bblite_is_multi_config GLOBAL PROPERTY GENERATOR_IS_MULTI_CONFIG)
    if(bblite_is_multi_config)
        set(bblite_assets_stamp "${CMAKE_CURRENT_BINARY_DIR}/.bblite_assets-$<CONFIG>.stamp")
    else()
        set(bblite_assets_stamp "${CMAKE_CURRENT_BINARY_DIR}/.bblite_assets.stamp")
    endif()
    add_custom_command(
        OUTPUT "${bblite_assets_stamp}"
        DEPENDS ${bblite_asset_files} "${asset_manifest}"
        COMMAND
            "${CMAKE_COMMAND}" -E ${bblite_asset_copy}
            "${BBLITE_GENERATED_DIR}/assets"
            "$<TARGET_FILE_DIR:bblite_native>/assets"
        COMMAND "${CMAKE_COMMAND}" -E touch "${bblite_assets_stamp}"
        COMMENT "Syncing generated assets"
        VERBATIM
    )
    add_custom_target(bblite_assets ALL DEPENDS "${bblite_assets_stamp}")
    add_dependencies(bblite_assets bblite_native)
endif()
