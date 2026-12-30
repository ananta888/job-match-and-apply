#!/bin/bash
# Portable local launcher, no downloads or installs during ordinary startup.
set -euo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
[[ "$(uname -s)" == Darwin ]] || { echo 'This launcher is for macOS.' >&2; exit 2; }
runtime="$root/.runtime/node"
node="$runtime/bin/node"
[[ -x "$node" && "$("$node" --version)" == v22.24.0 ]] || {
  echo 'Run scripts/macos-portable-prepare.sh --build once, or unpack a matching prepared release.' >&2
  exit 3
}
web="$root/web/dist/web/browser"
[[ -f "$web/index.html" && -f "$root/server/dist/index.js" && -d "$root/server/node_modules" ]] || {
  echo 'Built application missing. Run scripts/macos-portable-prepare.sh --build.' >&2
  exit 3
}
port="${JMA_PORTABLE_PORT:-4201}"
[[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || { echo 'Invalid port.' >&2; exit 2; }
url="http://127.0.0.1:$port"
if /usr/bin/curl --noproxy '*' --silent --max-time 1 "$url/" >/dev/null 2>&1; then
  echo "Port $port already occupied. Existing service untouched; choose JMA_PORTABLE_PORT." >&2
  exit 3
fi
export PATH="$runtime/bin:$PATH"
export JMA_PORTABLE_WEB_ROOT="$web" PORT="$port"
cd "$root/server"
"$node" dist/index.js &
child=$!
stop() { if /bin/kill -0 "$child" 2>/dev/null; then /bin/kill -TERM "$child"; fi; wait "$child" 2>/dev/null || :; }
trap stop EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready=0
for attempt in {1..30}; do
  /bin/kill -0 "$child" 2>/dev/null || { echo 'Backend exited. Check terminal output.' >&2; exit 3; }
  if /usr/bin/curl --noproxy '*' --fail --silent --max-time 1 "$url/api/health" | /usr/bin/grep -q '"status":"ok"'; then ready=1; break; fi
  /bin/sleep 1
done
[[ "$ready" == 1 ]] || { echo 'Backend did not reach readiness.' >&2; exit 3; }
/usr/bin/open "$url/" || printf 'Open %s in your browser.\n' "$url"
printf 'Job Match & Apply: %s\nClose this terminal to stop it.\n' "$url"
wait "$child"
