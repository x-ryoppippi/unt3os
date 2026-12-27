#!/bin/sh
set -eu
cd "$(dirname "$0")"
status=0
awk '
function out(s) { print s > "index.html" }
BEGIN { out("<!doctype html><main>") }
/^[A-Za-z][A-Za-z0-9_-]*$/ {
 key = $0
 # Try: key = tolower($0)
 if (!seen[key]++) got++
 if (!unique[tolower($0)]++) want++
 rows=rows "<li>" $0 " " (seen[key]==1?"new":"repeat") "</li>\n"
 n++; next
}
NF { bad=1 }
END {
 if (bad || !n) { out("<p>Invalid ASCII input</p><style>"); close("index.html"); exit 2 }
 state=got==want?"good":"bad"
 out("<p class=" state ">Check " (got==want?"passed":"failed") ".</p>")
 out("<div class=grid>")
 out("<section>Expected <b>" want "</b>")
 out("<i style=\"width:" int(100*want/n) "%\"></i></section>")
 out("<section>Counted <b>" got "</b>")
 out("<i style=\"width:" int(100*got/n) "%;background:" (got==want?"#70d4a2":"#ff8995") "\"></i></section></div>")
 out("<ul>" rows "</ul><style>")
 close("index.html"); printf "Expected %d; counted %d.\n",want,got
 exit (got==want?0:1)
}' input.txt || status=$?
cat <<'CSS' >> index.html
body{margin:0;padding:18px;background:#161319;color:#efeaf2;font:13px system-ui}
main{max-width:640px;margin:auto;overflow-wrap:anywhere}
p,section{padding:12px;border:1px solid #39313f;border-radius:8px;background:#211e26}
p{margin:0 0 12px;font-weight:600}.bad{background:#38232e;color:#ffabb4}.good{background:#19332a;color:#87dbb0}
.grid{display:flex;gap:12px}section{flex:1;color:#c9bfd2}
b{display:block;font-size:24px;color:white}i{display:block;height:4px;border-radius:4px;background:#f59eca;margin-top:6px}
ul{padding:0;list-style:none}li{padding:6px 2px;border-bottom:1px solid #35303b;font-family:monospace}
</style></main></html>
CSS
exit "$status"
