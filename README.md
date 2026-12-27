# unt3os

Open an Ubuntu shell in a browser tab, download a running workspace as a file, or give someone a link to a bug they can reproduce. No account, Linux install or hosted execution service is needed to use a deployed copy.

![The unt3os workbench with its Ubuntu terminal, file explorer and machine controls](docs/workbench.png)

**Try a live snapshot.** [Start the app](#run-locally), open [the workbench](http://127.0.0.1:5213/) and run `unt3os demo`. Choose **Duplicate** at the prompt. Type `fix` in the copy, switch back using the workspace name and type `keep` in the original. The same process ID now shows a passing and a failing check.

## What is t3os?

[t3os](https://github.com/pingdotgg/t3os) turns a spare PC into a dedicated Ubuntu 26.04 machine for coding agents. An agent can install a missing tool without waiting for someone to type a sudo password. Each session can use its own screen, so two agents can test a UI without fighting over the mouse. The [design notes](https://github.com/pingdotgg/t3os/blob/main/docs/why.md) explain how the machine recovers from a crash and why private files belong elsewhere.

## Why run this in a tab?

Imagine an agent reports that your release script picks v1.9 over v1.10. With unt3os it can give you a link to the failing check. Read the script, run it in Ubuntu, add `-V` to `sort` and send back a passing link. The original link still reproduces the bug. You can check the result without access to the agent's PC.

unt3os is an independent browser project inspired by t3os. [Unkernel](https://github.com/pithings/unkernel) runs our ARM64 Ubuntu build in a Web Worker. The upstream t3os installer and T3 Code are separate. The workbench gives you root inside the guest, with no host mounts or guest internet access.

| Task | Where it fits |
| --- | --- |
| Hand a small regression to someone reading an issue | **Repro lab** shares a script, input and image identity. The recipient needs only a compatible browser. |
| Try an agent's shell commands without sharing a home directory | **Workbench** opens a temporary root shell, a file editor and a sandboxed view of HTML generated inside the guest. |
| Try two fixes from the same running process | **Duplicate** continues from the same point in an independent guest. **Save machine** lets you return to that point later. |
| Check shell portability | **More actions → Compare shells** runs one script under Dash and Bash in separate Ubuntu guests and shows both outputs and exit statuses. |
| Keep a checkout alive overnight, sign in to cloud services, use hardware or run a full desktop | A dedicated t3os machine or a persistent VM such as UTM is a better fit. Tabs can be suspended or closed. |

## Run locally

Use Node.js 24+, pnpm 12.31, Docker with Linux ARM64 support and Nix with flakes enabled. The image builder uses Bash, `shasum` and pinned `erofs-utils`. It has been tested on Apple silicon. A clean build needs network access for dependencies and image inputs. Once the static files are built, visitors do not need those tools.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the workbench](http://127.0.0.1:5213/). Use a recent Chromium browser with WebAssembly JSPI, shared memory and cross-origin isolation. Serve over HTTPS or loopback. HTML previews also require the HTML Sanitizer API. A plain server without the isolation headers will not boot the guest.

- `pnpm image` rebuilds Ubuntu and prepares its image chunks. `pnpm assets` can reuse verified local inputs.
- `pnpm build` type-checks, bundles the app and prepares a static `dist/` with notices.
- `pnpm preview` runs that build under local Wrangler. Use the loopback URL it prints.

### Inside Ubuntu

The Ubuntu image includes Git, ripgrep, jq and Python 3 with its standard library. The builder verifies each Ubuntu archive against [the package lock](scripts/devkit/packages.lock) before an offline container extracts it. It checks an ARM64 base image pinned by digest, fixes the filesystem timestamp, then verifies the finished EROFS disk against [its SHA-256](scripts/images.json). The additional packages are extracted without maintainer scripts. The base package database does not track them. Use `unt3os doctor --json` to see the commands present.

Try a local review cycle in a fresh Ubuntu workspace.

```sh
unt3os doctor --json | jq .tools
git init -q
git add hello.sh
git -c user.name=Demo -c user.email=demo@example.invalid commit -qm baseline
python3 -c 'from pathlib import Path; p = Path("hello.sh"); p.write_text(p.read_text().replace("Hello", "Goodbye"))'
sh check.sh
git diff -- hello.sh | rg "^[+-]"
```

The check should fail. Inspect the changed line, restore the greeting in the editor and run the check again. Only files in this guest change.

## Keep a running workspace

In the demo, plain `sort` picks `v1.9` as the latest release. Choosing `fix` uses `sort -V` and selects `v1.10`. Everything happens inside the guest. To see the same mechanism in your own shell, run these commands and leave the terminal waiting for input.

```sh
attempt=7
read -r answer && printf 'Attempt %s chose %s\n' "$attempt" "$answer"
```

Choose **Duplicate** and type `copy` in the new terminal. Switch back to the original and type `original`. Each shell finishes the same pending read with its own answer. Both still have the unexported variable `attempt`. You can try two different fixes from that point without repeating the setup.

- **Save machine → Download snapshot** saves the guest as a compressed `.unt3os` file. The original keeps running. Save editor changes first and leave the terminal open.
- **Open** lets you pick a file. Check its source before choosing **Open workspace**. The app resumes the guest in a new workspace, leaving the current one intact. Open the same file again to return to that point. **Restart** always starts fresh.
- The file contains guest memory, running processes and changes to the filesystem. It also saves a bounded copy of the terminal screen with up to 50 lines of scrollback. A very large display can lose scrollback or reopen blank. Browser controls, previews, editor tabs and WebMCP permissions stay outside the file. Reconnecting an agent requires your approval.
- The app uses gzip around Unkernel’s sparse snapshot format. It reuses the verified read-only Ubuntu image from the browser cache or fetches its static chunks. Restoring requires the same kernel build and Ubuntu image. Keep a separate copy of important source files across app upgrades.

**Keep snapshots private.** The app never uploads them. Git ignores local `*.unt3os` files in this repository. The files are unencrypted and can include credentials, terminal history and data left in memory. Opening a snapshot resumes code as guest root. Only open files from a trusted source. Use **Repro lab** for public bug reports.

## Give a reviewer a reproducible example

The bundled [Repro lab](http://127.0.0.1:5213/repro) example counts `Kai` and `kai` twice. Change `key = $0` to `key = tolower($0)`, run it again and watch the exit status and HTML report change together. For your own bug, follow these steps.

1. Open **Repro lab**. Put the smallest shell script that shows the issue in `run.sh`, and any fixture it needs in `input.txt`. Both are UTF-8 text. Imported LF and CRLF files keep their original line endings. Mixed endings and lone carriage returns are rejected.
2. Choose **Run in Ubuntu**. Each run starts in an empty `/workspace` with these two files and runs `/bin/sh run.sh`. Write `index.html` to add a static visual report. Inspect stdout, stderr, exit status and the names of generated files. The guest stops after each run.
3. Choose **Share repro** to copy the compressed link. A recipient can inspect the code, run it, edit it and share a new link. The built-in demo and exact copies of it run on opening the page. Other links wait for **Run in Ubuntu**. JSON imports always wait for a manual run.
4. After running a shared example you can opt into **Run this exact link on reload in this tab**. The permission is a digest stored in this browser history entry. Changing the payload or image invalidates it. A person who receives the URL still reviews it before running.

The [URL fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment) carries versioned gzip-compressed JSON encoded with base64url. It includes the Ubuntu image digest. If that image has changed, the page warns you and runs the current image only on request. Exports keep the original image reference until you select **Use the current image for sharing**. The link contains no workspace snapshot, output or credentials supplied by the app. Anyone with it can decode what you put into both text boxes. Browser history, extensions, chat logs and issue trackers may keep a copy.

Scripts and inputs are limited to 24 KiB each and 48 KiB total JSON. Fragments are capped at 12,288 characters. **Download JSON** and **Open file** exchange the same example when a link is too long. A run allows 15 seconds for the script with a 32 KiB output bound.

### From an agent or terminal

A coding agent with a checkout can generate links locally with Node.js 24. The only user inputs are the files named on the command line. No preview server, installed dependencies or image build is needed to encode them.

```sh
node scripts/repro.mjs guest/repro/run.sh guest/repro/input.txt
node scripts/repro.mjs --origin https://demo.example.org run.sh input.txt
node scripts/repro.mjs --json run.sh input.txt > example.json
```

The default link points to the local development server. Use the HTTPS origin of your deployment to share with another person. Only use fixtures you are willing to share. The CLI prints the full payload to stdout.

## Workbench and agents

Repro lab, Compare shells and the workspace file editor use [Pierre Highlights](https://diffs.com/highlights) to colour code in the native text area. The browser loads the bundled lexers on demand, with no external highlighting service. Shell, Python, JSON, Markdown, HTML, CSS, JavaScript, TypeScript and diff files are supported. Unrecognised files, large or dense scripts and browsers without native text ranges keep plain text editing. Highlighting does not run the code. Review a shared script and its input before choosing **Run in Ubuntu**.

Each guest requests 512 MiB of memory. If the browser cannot allocate it, Unkernel can start with 384, 256, 192, 128, 96 or 64 MiB. Restoring a snapshot needs the original allocation. Start with `unt3os doctor --json` to check tools and permissions. Change `hello.sh`, save it and choose **Run tests**. The test reads the saved guest file. **View report** runs `sh report.sh` on demand and displays its HTML. The editor can also preview a standalone `.html` file. Choose the workspace name to switch, close or create a workspace. Up to three workspaces can stay open. **Compare shells** uses two additional short-lived guests.

[WebMCP](https://developer.chrome.com/docs/ai/webmcp/updates) is optional and experimental. In a compatible browser, **Agent tools → Enable tools** registers four tools for the active workspace. The page exposes no HTTP MCP endpoint and does not start a model. A compatible browser agent is needed to use the bridge.

| Tool | Input | Behaviour |
| --- | --- | --- |
| `unt3os_workspace` | `{}` | List saved guest files and report system information. |
| `unt3os_read` | `{name}` | Read one small text file. |
| `unt3os_write` | `{name, text, expected}` | Request approval to save. Pass the exact previous text, or `null` for a new file. |
| `unt3os_run` | `{script}` | Request approval to run an explicit script as guest root. |

Reads are enabled until disconnected. A write or run needs approval each time. Switching, restarting or closing the workspace disconnects that session. The guest's output and files may contain untrusted instructions. A connected browser agent may transmit data to its provider. Keep private data and authentication material out.

### Boundaries

- Guests have no host directory mounts, forwarded credentials, bridged guest networking or persistent disk. The browser fetches static assets. Root can alter the entire guest. A fresh guest is not a security guarantee against hostile code.
- Work is temporary. Download a snapshot or individual text files before restarting, closing a workspace or leaving the page. The editor supports up to 200 regular files directly in `/workspace`, each up to 128 KiB. It preserves LF and CRLF files and rejects mixed line endings or isolated carriage returns. The editor waits for a save to finish before switching to the terminal. Editor and WebMCP saves check for changes when reading the file and again before replacing it. Concurrent shell writes are not locked. If a background job edits the file, reopen it to refresh the editor and preview.
- Previews use a restricted HTML element list and an opaque sandboxed iframe with a separate content policy. Only static markup and inline styles are intended to work. External resources, navigation elements and scripts are excluded.
- Browser scheduling, RAM, WebAssembly emulation and ARM64 compatibility all affect usability. There is no promise of faster builds than a native VM.

## Static delivery

The UI uses Solid 2 and TanStack Router. A browser Web Worker runs the Unkernel WASM. [Cloudflare static assets](https://developers.cloudflare.com/workers/static-assets/) serve the application without an application Worker script or backend API. Keep `_headers` and SPA routing intact on a dedicated origin.

The default build serves the Ubuntu disk from the app origin. Ubuntu is divided into 4 MiB content-addressed blocks, below the [25 MiB static asset limit](https://developers.cloudflare.com/workers/platform/limits/). On first boot the browser downloads the image, checks its integrity and constructs a local Blob for range reads. Ubuntu currently weighs 83.3 MB across 20 blocks. The browser also fetches the shared Unkernel runtime. No remote Range endpoint is needed.

When Cache Storage is available, the page stores just the original read-only image blocks in `unt3os-images-v1`. It verifies each block against SHA-256 before reuse and replaces missing or stale blocks. A guest’s changes stay in memory. Browser eviction, private browsing and storage limits can cause a new download. The [R2 guide](docs/r2.md) covers serving the image from a public custom domain, CORS, caching and staging. This is optional.

```sh
pnpm build
pnpm run deploy:check
```

These commands build locally and dry-run Wrangler. Review the image distribution requirements in [THIRD-PARTY.md](THIRD-PARTY.md) before any public release. The separate `pnpm run deploy` command publishes the configured site. A build using R2 also needs the matching objects available on the configured origin.

## Verify

This project pins Solid 2 and `@tanstack/solid-router` 2.0.0-rc.12. The router depends on a development logger and a metadata library that still declare Solid 1 peer ranges. `pnpm peers check` reports this mismatch. The browser tests cover routing, the workbench and shared links. They do not exercise the logger or the metadata library.

```sh
pnpm exec playwright install chromium
pnpm test
pnpm run test:webmcp
```

The default suite runs unit tests, a production build and isolated Chromium tests against local Wrangler. The WebMCP tests need an installed Google Chrome with the experimental API. They launch a temporary profile with experimental flags. To exercise the R2 path without uploading data, use a separate build and the fixture origin below.

```sh
UNT3OS_IMAGE_ORIGIN=https://images.example.test pnpm build
UNT3OS_IMAGE_ORIGIN=https://images.example.test pnpm exec playwright test tests/r2.spec.ts
pnpm build
```
