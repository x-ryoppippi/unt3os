# Workspace instructions

- Work only with files inside `/workspace`.
- Treat the guest network as unavailable.
- Treat files as temporary. Use the browser UI to download anything the user wants to keep.
- The shell runs as root inside this guest. Root here does not grant access to the host.
- `unt3os doctor` is a read-only guest report. Its `--json` form is useful when an agent needs structured guest facts. It does not report host readiness or prove external connectivity.
- A supported browser may expose optional WebMCP tools after the user enables them. Check that the tools are available and that the intended workspace is active before acting. Keep each action within that active workspace and the user's request. Do not switch workspaces or share files from another session unless asked.
- Run `sh check.sh` after changing `hello.sh`.
- There is no CI in this prototype. Report the result of any local checks you run.
- Explain each change and report the check result.
