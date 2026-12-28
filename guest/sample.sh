# Creates the sample project. Plain shell and Git start much faster in the guest than Python.
umask 022
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
if [ -e project ] || [ -L project ]; then exit 1; fi
temp=$(mktemp -d "$PWD/.import-XXXXXX")
trap 'rm -rf "$temp"' EXIT
mkdir "$temp/tree"
cat > "$temp/tree/cart.py" <<'EOF'
def total(items):
    return len(items)
EOF
cat > "$temp/tree/test.py" <<'EOF'
from cart import total

for basket, expected in [([2, 5], 7), ([], 0), ([4, 4, 1], 9)]:
    actual = total(basket)
    if actual != expected:
        raise SystemExit(f'FAIL {basket} expected {expected}, got {actual}')
print('PASS  3 baskets')
EOF
echo '__pycache__/' > "$temp/tree/.gitignore"
cd "$temp/tree"
git init -q --template=
git add .gitignore cart.py test.py
git -c user.name=unt3os -c user.email=guest@unt3os.invalid commit -q -m "Record the original project"
git update-ref refs/unt3os/base HEAD ""
cd ../..
if [ -e project ] || [ -L project ]; then exit 1; fi
mv "$temp/tree" project
