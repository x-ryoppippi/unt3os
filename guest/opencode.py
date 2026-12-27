import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import resource
import signal
import subprocess
import sys
import tempfile
import threading


class Chat(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            return self.send_error(404)
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 7 or not 0 < int(length) <= 524288:
            return self.send_error(413)
        body = self.rfile.read(int(length))
        try:
            streaming = json.loads(body).get("stream") is True
            result = subprocess.run(["/run/kw/bin/unt3os-chat"], input=body, capture_output=True, timeout=130)
        except (OSError, ValueError, AttributeError, subprocess.TimeoutExpired):
            return self.send_error(400)
        if result.returncode:
            return self.send_error(403)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream" if streaming else "application/json")
        self.send_header("Content-Length", str(len(result.stdout)))
        self.end_headers()
        self.wfile.write(result.stdout)


def config(port):
    return {
        "model": "local/coder",
        "providers": {"local": {
            "name": "Local model",
            "package": "@opencode/ai/providers/openai-compatible",
            "settings": {"baseURL": f"http://127.0.0.1:{port}/v1"},
            "models": {"coder": {
                "modelID": "coder",
                "capabilities": {"tools": True, "input": ["text"], "output": ["text"]},
                "limit": {"context": 32768, "output": 4096},
            }},
        }},
    }


def stop(*_):
    raise SystemExit(130)


def run(folder, task, digest):
    resource.setrlimit(resource.RLIMIT_NOFILE, (65536, 1048576))
    binary = folder / "opencode"
    with binary.open("xb") as out:
        subprocess.run(["/usr/bin/tar", "-xzOf", "-", "package/bin/opencode"], stdin=sys.stdin.buffer,
                       stdout=out, check=True)
    with binary.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != digest:
            raise ValueError("Unexpected OpenCode binary")
    binary.chmod(0o700)
    print(json.dumps({"type": "ready"}), flush=True)
    with HTTPServer(("127.0.0.1", 0), Chat) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        settings = folder / "config" / "opencode"
        settings.mkdir(parents=True)
        (settings / "opencode.json").write_text(json.dumps(config(server.server_port)))
        env = dict(os.environ, XDG_CONFIG_HOME=str(settings.parent), TERM="dumb", NO_COLOR="1",
                   OPENCODE_DISABLE_AUTOUPDATE="1", OPENCODE_DISABLE_MODELS_FETCH="1",
                   OPENCODE_DISABLE_FREE_MODELS="1", OPENCODE_DISABLE_PROJECT_CONFIG="1",
                   OPENCODE_DISABLE_FILEWATCHER="1", PYTHONDONTWRITEBYTECODE="1")
        command = [binary, "run", "--standalone", "--format", "json", "--auto", "--title", "unt3os",
                   "--model", "local/coder", "--", task]
        with subprocess.Popen(command, env=env, stdin=subprocess.DEVNULL) as agent:
            try:
                return agent.wait()
            finally:
                if agent.poll() is None:
                    agent.kill()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    with tempfile.TemporaryDirectory(prefix="unt3os-") as work:
        sys.exit(run(Path(work), *sys.argv[1:]))
