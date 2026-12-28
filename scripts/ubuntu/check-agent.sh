#!/bin/bash
set -euo pipefail

printf '#include <stdio.h>\nint main(void) { puts("hello"); }\n' > hello.c
printf 'all: hello\n' > Makefile
make
test "$(./hello)" = hello
file hello | grep -q 'ARM aarch64'
test "$(fd '^hello\.c$')" = hello.c
python -c 'import zipfile; zipfile.ZipFile("hello.zip", "w").write("hello.c")'
unzip -p hello.zip hello.c | diff - hello.c
curl -fsS "file://$PWD/hello.c" | diff - hello.c
test "$(node -p 'const v = process.config.variables; v.node_use_node_snapshot && v.node_use_node_code_cache')" = true
node --jitless -e 'require("node:fs").writeFileSync("answer.sql", "select 6 * 7;")'
test "$(sqlite3 :memory: < answer.sql)" = 42
test "$(bc <<< '6*7')" = 42
patch --version | sed -n '1p'
wget --version | sed -n '1p'
tmux -V
hyperfine --version
/usr/bin/time -f '%x' true
node --version
gcc --version | sed -n '1p'
