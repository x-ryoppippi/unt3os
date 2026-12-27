# unt3os guest tools

This is an original demo workspace for unt3os, a t3os-inspired browser
prototype. The Linux guest runs on Unkernel. It is not the upstream t3os image
or installer.

The shell runs as root inside this guest. It cannot read host files through a
mounted workspace, and guest network access is unavailable. Every workspace is
temporary. Save editor changes, then use **Save machine → Download snapshot** to
keep the running guest before closing or reloading the tab. The file includes
unencrypted memory. Use **Open** only with files you trust.

Run `unt3os demo` and choose **Duplicate** at the prompt. Type `fix` in the
copy. Switch back using the workspace name and type `keep` in the original.
The same process ID shows two different results.

On supported browsers, an optional WebMCP bridge may let a browser coding agent
work with the active unt3os workspace. Use those tools only when they are
available and enabled. They are scoped to the active workspace. The bridge runs
through the browser and does not install an AI service in the guest.

These files are seeded into `/workspace`. The shell can read and change those
files, and the browser UI can edit, create and download files in that directory.

`unt3os doctor` gives a read-only report about this guest. It checks the
available shell and a fixed list of development tools, the guest architecture,
the current uid, whether `/workspace` is writable, the IPv4 route table, and
optional guest-visible memory and filesystem sizes. It does not check the host,
network connectivity, a browser agent, or whether an agent can complete a task.
`unt3os doctor --json` prints the same report as JSON. A successful report
means only that `/workspace` exists and is writable. The route field reports
the guest route table and does not test network access.

Try these commands from `/workspace`:

```sh
unt3os info
unt3os doctor
unt3os doctor --json
sh hello.sh
sh check.sh
```

To see a failing check, change `Hello` to `Goodbye` in `hello.sh`, then run
`sh check.sh`. Restore `Hello` and run the check again. This prototype has no
CI or hosted AI service. `sh check.sh` runs locally inside the guest.
