#!/bin/sh
# Windows host pkgdata (CYGWINMSVC) also tries to install a nonexistent .lib
# beside libicudata.a when cross-compiling ICU statically for Android.
case "$1" in *.lib) [ -e "$1" ] || exit 0 ;; esac
exec /usr/bin/install -c "$@"
