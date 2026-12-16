# Hash once per PCH build, not once per consuming translation unit.
file(SHA256 "${PCH}" digest)
# Let Ninja's restat stop a timestamp-only change at the PCH.
if(EXISTS "${STAMP}")
    file(READ "${STAMP}" previous)
    if(previous STREQUAL digest)
        return()
    endif()
endif()
file(WRITE "${STAMP}" "${digest}")
