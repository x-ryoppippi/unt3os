# unt3os guest tools

These files are a small demo workspace for the unt3os browser prototype. They
are original project files and are not part of the upstream t3os project.

The shell runs inside a Linux guest. `unt3os info` prints details read
from that guest. `unt3os doctor` reports the current user, the `/workspace`
directory, the IPv4 default route visible to the guest, and the workspace
filesystem. `unt3os guide` lists the demo commands.

There is no AI service in this demo. The scripts exercise real guest shell and
file operations. Start from `/workspace`:

```sh
unt3os info
unt3os doctor
sh hello.sh
sh check.sh
```

To see a failing check, change `Hello` to `Goodbye` in `hello.sh` and run
`sh check.sh`. Restore `Hello` and run the check again. Keep files outside this
session by exporting them first.
