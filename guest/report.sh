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

printf '%s\n' '<style>
body{margin:0;background:#f8f8f3}
.unt3os-report{--ink:#192621;--muted:#69766e;--line:#e3e5dc;--paper:#f8f8f3;--wash:#eef2e8;--green:#407b5a;box-sizing:border-box;width:min(100%,540px);margin:0 auto;padding:26px 27px 22px;background:var(--paper);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;line-height:1.45;}
.unt3os-report *{box-sizing:border-box}
.unt3os-report .topline{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:20px;border-bottom:1px solid var(--line)}
.unt3os-report .brand,.unt3os-report .snapshot,.unt3os-report .eyebrow,.unt3os-report .tool-list{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.unt3os-report .brand{display:flex;align-items:center;gap:8px;color:#36473b;font-size:11px;letter-spacing:.055em}
.unt3os-report .orb{width:8px;height:8px;border-radius:50%;background:#72bd84;box-shadow:0 0 0 3px #72bd841e}
.unt3os-report .snapshot{color:#829087;font-size:9px;letter-spacing:.12em}
.unt3os-report .intro{padding:25px 0 20px}
.unt3os-report .eyebrow{margin:0 0 8px;color:var(--green);font-size:9px;font-weight:650;letter-spacing:.13em;text-transform:uppercase}
.unt3os-report h1{margin:0;color:#17241e;font-size:clamp(29px,7vw,39px);font-weight:570;letter-spacing:-.055em;line-height:1.02}
.unt3os-report .lede{margin:10px 0 0;color:var(--muted);font-size:13px}
.unt3os-report .platform{display:flex;justify-content:space-between;align-items:flex-end;gap:14px;padding:17px 18px;border:1px solid #e4e7da;border-radius:12px;background:var(--wash)}
.unt3os-report .platform-name{margin:0;color:#20362a;font-size:19px;font-weight:580;letter-spacing:-.035em}
.unt3os-report .platform-meta{margin:5px 0 0;color:#667469;font-size:10px;letter-spacing:.015em}
.unt3os-report .arch{flex:none;padding:5px 8px;border:1px solid #d8dfd1;border-radius:7px;background:#f8faf5;color:#46614d;font:10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.unt3os-report .section-title{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:22px 0 10px}
.unt3os-report h2{margin:0;font-size:12px;font-weight:650;letter-spacing:.005em}
.unt3os-report .section-note{color:#838c83;font-size:10px}
.unt3os-report .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr));gap:9px}
.unt3os-report .card{min-width:0;padding:13px 14px 12px;border:1px solid var(--line);border-radius:11px;background:#fff}
.unt3os-report .card-label{margin:0;color:#78837a;font:9px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.09em;text-transform:uppercase}
.unt3os-report .card-value{margin:7px 0 0;color:#24342a;font-size:20px;font-weight:570;letter-spacing:-.045em}
.unt3os-report .card-detail{margin:3px 0 0;color:#778078;font-size:10px}
.unt3os-report .memory-meter{display:block;width:100%;height:6px;margin:11px 0 7px;appearance:none;border:0;border-radius:9px;background:#e7ebe3}
.unt3os-report .memory-meter::-webkit-meter-bar{border:0;border-radius:9px;background:#e7ebe3}
.unt3os-report .memory-meter::-webkit-meter-optimum-value{border-radius:9px;background:#71b783}
.unt3os-report .memory-meter::-moz-meter-bar{border-radius:9px;background:#71b783}
.unt3os-report .memory-meter.low::-webkit-meter-optimum-value,.unt3os-report .memory-meter.low::-moz-meter-bar{background:#b69add}
.unt3os-report .unit,.unt3os-report .count-label{font-size:11px;font-weight:450;letter-spacing:0}
.unt3os-report .tool-list{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0;padding:0;list-style:none}
.unt3os-report .tool-list li{padding:3px 6px;border:1px solid #e1e5df;border-radius:5px;background:#f8faf7;color:#526257;font-size:9px}
.unt3os-report .tool-list .none{border-style:dashed;color:#859087}
.unt3os-report .status-list{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:11px}
.unt3os-report .status{display:flex;align-items:flex-start;gap:9px;min-width:0;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:#fff}
.unt3os-report .status-dot{flex:none;width:7px;height:7px;margin-top:4px;border-radius:50%;background:#65ad77}
.unt3os-report .has-route .status-dot{background:#d69d57}
.unt3os-report .status strong{display:block;color:#314137;font-size:10px;font-weight:620}
.unt3os-report .status small{display:block;margin-top:2px;color:#818980;font-size:9px;line-height:1.35}
.unt3os-report .closing{margin:17px 0 0;padding-top:12px;border-top:1px solid var(--line);color:#7b837b;font-size:10px}
.unt3os-report .closing strong{color:#526c57;font-weight:570}
</style>'
printf '<article class="unt3os-report" aria-labelledby="unt3os-report-title">\n'
printf '%s\n' '  <div class="topline"><span class="brand"><i class="orb"></i> unt3os / guest</span><span class="snapshot">SNAPSHOT</span></div>'
printf '%s\n' '  <header class="intro"><p class="eyebrow">Guest diagnostics</p><h1 id="unt3os-report-title">Workspace report</h1><p class="lede">Generated by sh report.sh in /workspace.</p></header>'
printf '  <section class="platform" aria-label="Operating system"><div><p class="eyebrow">SYSTEM</p><p class="platform-name">%s</p><p class="platform-meta">Linux %s</p></div><span class="arch">%s</span></section>\n' "$pretty_name_html" "$kernel_html" "$architecture_html"
printf '%s\n' '  <section><div class="section-title"><h2>Ready to work</h2><span class="section-note">Guest capabilities</span></div><div class="cards">'
printf '    <div class="card"><p class="card-label">Workspace</p><p class="card-value">%s files</p><p class="card-detail">Top level of /workspace</p></div>\n' "$files"
if [ "$memory_total" -gt 0 ]; then
    memory_detail="of $memory_total_mib MiB reported"
    if [ "$memory_percent" -lt 15 ]; then memory_class=" low"; else memory_class=""; fi
    printf '    <div class="card"><p class="card-label">Memory available</p><p class="card-value">%s <span class="unit">MiB</span></p><meter class="memory-meter%s" aria-label="Available memory" min="0" max="100" value="%s"></meter><p class="card-detail">%s · %s%% available</p></div>\n' "$memory_available_mib" "$memory_class" "$memory_percent" "$memory_detail" "$memory_percent"
else
    printf '%s\n' '    <div class="card"><p class="card-label">Memory available</p><p class="card-value">Unknown</p><p class="card-detail">Not reported by this kernel</p></div>'
fi
printf '    <div class="card"><p class="card-label">Useful tools</p><p class="card-value">%s <span class="count-label">available</span></p><ul class="tool-list">%s</ul></div>\n' "$tool_count" "${tools:-<li class=\"none\">none found</li>}"
printf '    <div class="card"><p class="card-label">Session identity</p><p class="card-value">%s</p><p class="card-detail">%s</p></div>\n' "$identity" "$identity_detail"
printf '%s\n' '  </div></section>'
printf '  <section><div class="section-title"><h2>Boundaries</h2><span class="section-note">Session settings</span></div><div class="status-list"><div class="status"><i class="status-dot"></i><span><strong>Host files</strong><small>No host folder mounted</small></span></div><div class="status %s"><i class="status-dot"></i><span><strong>%s</strong><small>%s</small></span></div></div></section>\n' "$route_class" "$route_label" "$route_detail"
printf '%s\n' '  <p class="closing"><strong>Temporary guest.</strong> Download your work before reloading this tab.</p></article>'
