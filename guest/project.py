from contextlib import contextmanager
import io
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unicodedata
import zipfile

PROJECT = Path.cwd() / "project"
BASE = "refs/unt3os/base"
MIB = 1024 * 1024
ARCHIVE = 8 * MIB
EXPANDED = 24 * MIB
PATCH = 8 * MIB
FILES = 1000
SECRET = {
    ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config", ".netrc",
    ".npmrc", ".pypirc", ".yarnrc", ".yarnrc.yml", ".envrc", ".git-credentials", "credentials", "credentials.json",
    "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "secrets.json",
}


def require(condition):
    if not condition:
        raise ValueError()


def read_mounts():
    # OverlayFS may report different devices for a directory and its regular files.
    if sys.platform != "linux":
        return os.path.ismount
    with open("/proc/self/mountinfo", "rb") as table:
        paths = {re.sub(rb"\\([0-7]{3})", lambda m: bytes([int(m[1], 8)]), row.split()[4]) for row in table}
    return lambda path: os.fsencode(path) in paths


class Manifest:
    def __init__(self):
        self.paths = {}
        self.files = []
        self.size = 0

    def add(self, name, directory, size):
        parts = name.split("/")
        require(len(parts) <= 32 and len(name.encode()) <= 512)
        require(size >= 0 and self.size + size <= EXPANDED)
        self.size += size
        prefix = ""
        for i, part in enumerate(parts):
            key = unicodedata.normalize("NFKC", part).casefold()
            require(part and len(part.encode()) <= 255 and part.isprintable())
            require(key.strip() == key and not key.endswith("."))
            require(not set('/\\:*?"<>|').intersection(key))
            require(key != ".git" and not key.startswith("git~"))
            require(key not in SECRET and not key.startswith(".env"))
            require(not key.endswith((".pem", ".key", ".p12", ".pfx", ".jks", ".keystore")))
            prefix += "/" + key
            folder = directory or i < len(parts) - 1
            require(self.paths.setdefault(prefix, (part, folder)) == (part, folder))
            require(len(self.paths) <= 2 * FILES)
        if not directory:
            require(len(self.files) < FILES and name not in self.files)
            self.files.append(name)


def git(*args, root=PROJECT, data=None, index=None, limit=MIB):
    env = dict(PATH=os.environ["PATH"], GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
               GIT_NO_REPLACE_OBJECTS="1", GIT_OPTIONAL_LOCKS="0")
    if index:
        env["GIT_INDEX_FILE"] = str(index)
    with subprocess.Popen(
        ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", *args],
        cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    ) as proc:
        try:
            if data:
                proc.stdin.write(data)
            proc.stdin.close()
            result = proc.stdout.read(limit + 1)
            require(len(result) <= limit and proc.wait() == 0)
            return result
        finally:
            if proc.poll() is None:
                proc.kill()


def stage(files, index=None, *, root=PROJECT):
    if files:
        git("update-index", "--add", "-z", "--stdin", root=root, index=index,
            data=b"".join(name.encode() + b"\0" for name in files))


def baseline(root=PROJECT):
    mounted = read_mounts()
    require(root.is_dir() and not root.is_symlink() and not mounted(root))
    manifest = Manifest()

    def scan(folder):
        for entry in folder.iterdir():
            info = entry.lstat()
            directory = stat.S_ISDIR(info.st_mode)
            require(directory or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1))
            require(not mounted(entry))
            manifest.add(entry.relative_to(root).as_posix(), directory, 0 if directory else info.st_size)
            if directory:
                scan(entry)

    scan(root)
    metadata = root / ".git"
    metadata.mkdir()
    try:
        git("init", "-q", "--template=", root=root)
        stage(manifest.files, root=root)
        git("-c", "user.name=unt3os", "-c", "user.email=guest@unt3os.invalid",
            "commit", "-q", "--allow-empty", "-m", "Record the original project", root=root)
        git("update-ref", BASE, "HEAD", "", root=root)
    except Exception:
        shutil.rmtree(metadata)
        raise


@contextmanager
def prepare():
    require(not os.path.lexists(PROJECT))
    with tempfile.TemporaryDirectory(dir=PROJECT.parent, prefix=".import-") as temp:
        root = Path(temp) / "tree"
        root.mkdir()
        yield root
        baseline(root)
        require(not os.path.lexists(PROJECT))
        root.rename(PROJECT)


def sample():
    with prepare() as root:
        (root / "cart.py").write_text("def total(items):\n    return len(items)\n")
        (root / "test.py").write_text(
            "from cart import total\n\n"
            "for basket, expected in [([2, 5], 7), ([], 0), ([4, 4, 1], 9)]:\n"
            "    actual = total(basket)\n"
            "    if actual != expected:\n"
            "        raise SystemExit(f'FAIL {basket} expected {expected}, got {actual}')\n"
            "print('PASS  3 baskets')\n"
        )
        (root / ".gitignore").write_text("__pycache__/\n")


def unpack():
    data = sys.stdin.buffer.read(ARCHIVE + 1)
    # ZipFile allocates every central directory entry before we can inspect it.
    require(len(data) <= ARCHIVE and data.count(b"PK\x01\x02") <= 2 * FILES)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        manifest = Manifest()
        seen = set()
        for item in archive.infolist():
            require(item.orig_filename == item.filename)
            name = item.filename.removesuffix("/")
            require(name not in seen and len(seen) < 2 * FILES)
            seen.add(name)
            directory = item.is_dir()
            mode = item.external_attr >> 16
            require(stat.S_IFMT(mode) in (0, stat.S_IFDIR if directory else stat.S_IFREG))
            require(not (item.external_attr & 0x10) or directory)
            require(not directory or item.file_size == 0)
            require(item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            require(not item.flag_bits & 1)
            manifest.add(name, directory, item.file_size)
        require(manifest.files)
        with prepare() as root:
            for item in archive.infolist():
                path = root / item.filename
                with archive.open(item) as source:
                    if item.is_dir():
                        path.mkdir(parents=True, exist_ok=True)
                        continue
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("xb") as target:
                        shutil.copyfileobj(source, target, 65536)
                        require(target.tell() == item.file_size)
                    path.chmod(0o755 if (item.external_attr >> 16) & 0o111 else 0o644)


def patch():
    mounted = read_mounts()
    require(PROJECT.is_dir() and not PROJECT.is_symlink() and not mounted(PROJECT))
    metadata = PROJECT / ".git"
    require(metadata.is_dir() and not metadata.is_symlink())
    manifest = Manifest()
    paths = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate")
    for raw in paths.split(b"\0"):
        if not raw:
            continue
        name = raw.decode()
        require(not name.startswith("/") and ".." not in name.split("/"))
        path = PROJECT
        try:
            for part in name.split("/"):
                path /= part
                info = path.lstat()
                require(not stat.S_ISLNK(info.st_mode) and not mounted(path))
        except (FileNotFoundError, NotADirectoryError):
            continue
        if stat.S_ISDIR(info.st_mode) and not name.endswith("/") and not (path / ".git").exists():
            continue
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        manifest.add(name, False, info.st_size)
    with tempfile.TemporaryDirectory(dir=metadata) as temp:
        index = Path(temp) / "index"
        stage(manifest.files, index)
        return git("diff", "--cached", "--binary", "--no-renames", "--no-ext-diff",
                   "--no-textconv", BASE, "--", index=index, limit=PATCH)


if __name__ == "__main__":
    try:
        command, = sys.argv[1:]
        if command == "patch":
            sys.stdout.buffer.write(patch())
        else:
            {"import": unpack, "baseline": baseline, "sample": sample}[command]()
    except Exception:
        sys.exit("Project operation failed. Check the project, paths and size limits.")
