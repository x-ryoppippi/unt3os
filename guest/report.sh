#!/bin/sh
set -eu

html_escape() {
    awk '
        {
            encoded = ""
            for (i = 1; i <= length($0); i++) {
                character = substr($0, i, 1)
                if (character == "&") encoded = encoded "&amp;"
                else if (character == "<") encoded = encoded "&lt;"
                else if (character == ">") encoded = encoded "&gt;"
                else if (character == "\"") encoded = encoded "&quot;"
                else if (character == sprintf("%c", 39)) encoded = encoded "&#39;"
                else encoded = encoded character
            }
            print encoded
        }
    '
}

pretty_name=$(awk -F= '
    $1 == "PRETTY_NAME" {
        value = substr($0, index($0, "=") + 1)
        if (value ~ /^".*"$/) value = substr(value, 2, length(value) - 2)
        print value
        exit
    }
' /etc/os-release 2>/dev/null || true)
if [ -z "$pretty_name" ]; then pretty_name="Linux guest"; fi
pretty_name_html=$(printf '%s\n' "$pretty_name" | html_escape)
kernel_html=$(uname -r 2>/dev/null | html_escape || true)
architecture_html=$(uname -m 2>/dev/null | html_escape || true)
if [ -z "$kernel_html" ]; then kernel_html="Unknown"; fi
if [ -z "$architecture_html" ]; then architecture_html="Unknown"; fi

memory_total=$(awk '$1 == "MemTotal:" { print $2; exit }' /proc/meminfo 2>/dev/null || true)
memory_available=$(awk '$1 == "MemAvailable:" { print $2; exit }' /proc/meminfo 2>/dev/null || true)
case "$memory_total" in ''|*[!0-9]*) memory_total=0 ;; esac
memory_known=1
case "$memory_available" in ''|*[!0-9]*) memory_available=0; memory_known=0 ;; esac
if [ "$memory_total" -gt 0 ] && [ "$memory_known" -eq 1 ]; then
    if [ "$memory_available" -gt "$memory_total" ]; then memory_available=$memory_total; fi
    memory_total_mib=$(awk -v kib="$memory_total" 'BEGIN { printf "%d", int((kib + 512) / 1024) }')
    memory_available_mib=$(awk -v kib="$memory_available" 'BEGIN { printf "%d", int((kib + 512) / 1024) }')
    memory_percent=$(awk -v total="$memory_total" -v available="$memory_available" '
        BEGIN {
            if (available > total) available = total
            if (total > 0) printf "%d", int((available * 100 / total) + 0.5)
            else print 0
        }
    ')
else
    memory_total_mib=0
    memory_available_mib=0
    memory_percent=0
fi

files=0
if [ -d /workspace ]; then
    for path in /workspace/* /workspace/.[!.]* /workspace/..?*; do
        if [ -f "$path" ] && [ ! -L "$path" ]; then
            files=$((files + 1))
        fi
    done
fi

tools=""
tool_count=0
for candidate in awk bash git jq rg python3 node; do
    if command -v "$candidate" >/dev/null 2>&1; then
        tools="$tools<li>$candidate</li>"
        tool_count=$((tool_count + 1))
    fi
done

if [ "$(id -u)" = 0 ]; then
    identity="root"
    identity_detail="Full control inside this guest"
else
    identity="user"
    identity_detail="Unprivileged guest account"
fi

if [ -r /proc/net/route ] && awk '
    NR > 1 && $2 == "00000000" { found = 1 }
    END { exit !found }
' /proc/net/route; then
    route_class="has-route"
    route_label="Default route present"
    route_detail="IPv4 may reach another network"
else
    route_class="no-route"
    route_label="No default route"
    route_detail="No IPv4 gateway in this guest"
fi

cat <<EOF
<style>
body {
    --panel:#211e26;
    --line:#35303b;
    --muted:#b8afc0;
    --rose:#f59eca;
    --mint:#7cdbad;
    --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
    margin:0;
    background:#161319;
    color:#f4f0f6;
    font:13px/1.45 system-ui,sans-serif;
    overflow-wrap:anywhere;
}
article {max-width:580px;margin:auto;padding:clamp(14px,5vw,28px)}
h1,h2,p,ul {margin:0}
h1 {font-size:clamp(22px,5.8vw,28px);letter-spacing:-.04em;line-height:1.2;font-weight:620}
h2,.eyebrow {font:600 11px/1.4 var(--mono);letter-spacing:.09em;text-transform:uppercase}
.eyebrow {color:var(--rose);margin-bottom:6px}
h2 {color:var(--muted);margin:22px 0 9px}
.panel {background:var(--panel);border:1px solid var(--line);border-radius:10px}
.system,.row {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px}
.system {margin-top:18px;padding:14px 16px}
.system strong {font-size:16px;letter-spacing:-.02em}
code,ul,.value {font:12px/1.5 var(--mono)}
code,small,footer {color:var(--muted)}
small {display:block;font-size:12px;margin-top:2px}
.arch {color:var(--rose)}
.resources {padding:0 15px}
.row {padding:12px 0}
.row + .row,.check + .check {border-top:1px solid var(--line)}
.value {font-weight:600}
.percent {color:var(--mint)}
.low .percent {color:var(--rose)}
meter {display:block;flex-basis:100%;width:100%;height:6px;appearance:none;border:0;border-radius:4px;background:var(--line)}
meter::-webkit-meter-bar {background:var(--line);border:0;border-radius:4px}
meter::-webkit-meter-optimum-value {background:var(--mint);border-radius:4px}
meter::-moz-meter-bar {background:var(--mint);border-radius:4px}
.low meter::-webkit-meter-optimum-value {background:var(--rose)}
.low meter::-moz-meter-bar {background:var(--rose)}
ul {display:flex;flex-wrap:wrap;gap:5px;flex-basis:100%;padding:2px 0 0;list-style:none}
li {padding:2px 7px;border-radius:5px;background:#161319;border:1px solid var(--line)}
.check {padding:10px 0 10px 17px;position:relative}
.check::before {content:"";position:absolute;left:0;top:16px;width:7px;height:7px;border-radius:50%;background:var(--mint)}
.has-route::before {background:var(--rose)}
footer {margin-top:16px;border-top:1px solid var(--line);padding-top:13px;font-size:12px}
footer strong {color:var(--rose)}
</style>
<article class="unt3os-report" aria-labelledby="unt3os-report-title">
  <header>
    <p class="eyebrow">Guest diagnostics</p>
    <h1 id="unt3os-report-title">Workspace report</h1>
  </header>
  <section class="panel system" aria-label="Operating system">
    <div><strong>$pretty_name_html</strong><small><code>Linux $kernel_html</code></small></div>
    <code class="arch">$architecture_html</code>
  </section>
  <section>
    <h2>Resources</h2>
    <div class="panel resources">
      <div class="row"><code>/workspace</code><span class="value">$files files</span></div>
EOF
if [ "$memory_total" -gt 0 ] && [ "$memory_known" -eq 1 ]; then
    memory_class=""
    if [ "$memory_percent" -lt 15 ]; then memory_class=" low"; fi
    cat <<EOF
      <div class="row$memory_class">
        <span>Available memory</span>
        <span class="value">$memory_available_mib / $memory_total_mib MiB · <span class="percent">$memory_percent%</span></span>
        <meter aria-label="Available memory" min="0" max="100" value="$memory_percent"></meter>
      </div>
EOF
else
    printf '%s\n' '      <div class="row"><span>Available memory</span><span class="value">Unknown</span></div>'
fi
cat <<EOF
      <div class="row">
        <span>Tools</span><span class="value">$tool_count available</span>
        <ul>${tools:-<li>None found</li>}</ul>
      </div>
      <div class="row">
        <div>Session identity<small>$identity_detail</small></div>
        <span class="value">$identity</span>
      </div>
    </div>
  </section>
  <section>
    <h2>Isolation</h2>
    <div class="check"><strong>Host files</strong><small>No host folder mounted</small></div>
    <div class="check $route_class"><strong>$route_label</strong><small>$route_detail</small></div>
  </section>
  <footer>This guest is temporary. Use <strong>Save machine</strong> to download your work before reloading.</footer>
</article>
EOF
