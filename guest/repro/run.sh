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
 out("<i style=\"width:" int(100*got/n) "%;background:" (got==want?"#56886a":"#cf6471") "\"></i></section></div>")
 out("<ul>" rows "</ul><style>")
 close("index.html"); printf "Expected %d; counted %d.\n",want,got
 exit (got==want?0:1)
}' input.txt || status=$?
cat <<'CSS' >> index.html
body{margin:0;padding:20px;background:#f8f7f4;color:#282531;font:14px system-ui}
main{max-width:520px;margin:auto}
p,section{padding:10px;border:1px solid #ddd;border-radius:8px}
.bad{background:#fff3f3}.good{background:#f1faf3}
.grid{display:flex;gap:8px}section{flex:1}
b{display:block;font-size:24px}i{display:block;height:5px;background:#8973bb}
ul{padding:0;list-style:none}li{padding:5px}
</style></main></html>
CSS
exit "$status"
