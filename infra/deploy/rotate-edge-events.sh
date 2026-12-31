#!/bin/sh
# Запуск внутри внешнего nginx с общим томом журналов. Пишем в тот же inode.
set -eu

file=/var/log/capacity/edge-events.log
[ -f "$file" ] || exit 0
size=$(wc -c < "$file")
[ "$size" -ge 134217728 ] || exit 0
umask 077
cp "$file" "$file.1.tmp"
mv "$file.1.tmp" "$file.1"
: > "$file"
