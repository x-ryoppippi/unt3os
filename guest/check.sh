#!/bin/sh
set -eu

expected='Hello, Ada!'
actual=$(sh hello.sh)
if [ "$actual" != "$expected" ]; then
    printf 'Check failed\nExpected: %s\nActual:   %s\n' "$expected" "$actual" >&2
    exit 1
fi

printf 'Check passed: %s\n' "$actual"
