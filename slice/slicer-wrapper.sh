#!/bin/sh
exec timeout -k 5 100 /app/squashfs-root/AppRun "$@"
