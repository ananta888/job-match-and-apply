#!/bin/bash
# Intended for a clean, GitHub-hosted macOS checkout. No local user state is packaged.
set -euo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$root"
[[ "$(uname -s)" == Darwin ]] || exit 2
arch="${1:-}"
case "$(uname -m):$arch" in x86_64:x64|arm64:arm64) ;; *) echo "Architecture mismatch" >&2; exit 2;; esac
[[ -x .runtime/node/bin/node && "$(.runtime/node/bin/node --version)" == v22.24.0 ]]
[[ -f web/dist/web/browser/index.html && -f server/dist/index.js && -d server/node_modules ]]
[[ -n "${RUNNER_TEMP:-}" && -d "$RUNNER_TEMP" ]] || { echo "Clean build runner required." >&2; exit 2; }
# No dirty source and no credential metadata in the archive; git archive only
# exports tracked sources from the reviewed commit and pinned submodules.
git diff --quiet && git diff --cached --quiet
staging="$(/usr/bin/mktemp -d "$RUNNER_TEMP/jma-portable.XXXXXXXX")"
trap '/bin/rm -rf -- "$staging"' EXIT
package="$staging/JobMatchAndApply"
mkdir "$package"
git archive HEAD | tar -xf - -C "$package"
for integration in job-search-mcp bewerbungs-schreib-assistent; do
  sub="integrations/$integration"
  expected="$(git ls-tree HEAD -- "$sub" | awk '{print $3}')"
  actual="$(git -C "$sub" rev-parse HEAD)"
  [[ "$actual" == "$expected" && -n "$expected" ]] || { echo "Submodule revision mismatch" >&2; exit 3; }
  mkdir -p "$package/$sub"
  git -C "$sub" archive HEAD | tar -xf - -C "$package/$sub"
done
export PATH="$root/.runtime/node/bin:$PATH"
(cd server; npm prune --omit=dev --no-audit --no-fund)
mkdir -p "$package/.runtime" "$package/server" "$package/web"
cp -R .runtime/node "$package/.runtime/node"
cp -R server/dist server/node_modules "$package/server/"
cp -R web/dist "$package/web/"
# npm's local file: dependency may be a symlink. Ensure its target is local.
if [[ -L "$package/server/node_modules/job-match-and-apply" ]]; then
  rm -- "$package/server/node_modules/job-match-and-apply"
  ln -s ../.. "$package/server/node_modules/job-match-and-apply"
fi
mkdir -p portable-release
archive="$root/portable-release/job-match-and-apply-macos-$arch.tar.gz"
# Start the staged package, not the source build; all test data remains outside the archive.
(
  cd "$package/server"
  JMA_PORTABLE_WEB_ROOT="$package/web/dist/web/browser" PORT=14201 "$package/.runtime/node/bin/node" dist/index.js &
  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :' EXIT
  for attempt in {1..30}; do
    kill -0 "$pid" || exit 4
    if /usr/bin/curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:14201/api/health | grep -q '"status":"ok"'; then
      /usr/bin/curl --noproxy '*' -fsS http://127.0.0.1:14201/ | grep -q '<app-root'
      exit 0
    fi
    sleep 1
  done
  exit 4
)
# The verified staged application may create empty local state; never export it.
for private_dir in "$package/.local-data" "$package/server/.local-data" "$package/.application-work" "$package/server/.application-work"; do
  if [[ -d "$private_dir" && ! -L "$private_dir" ]]; then rm -rf -- "$private_dir"; fi
done
# Packaging must not contain Git control directories or machine-local .env/profile data.
if find "$package" -type d \( -name .git -o -name .local-data -o -name .application-work \) -print -quit | grep -q .; then
  echo "Unexpected private directory in package." >&2; exit 4
fi
printf 'Portable candidate, source %s; target architecture %s; GitHub macOS build only. Older macOS and authenticated native Claude remain unverified. See CLAUDE.md and AGENTS.md.\n' "$(git rev-parse HEAD)" "$arch" > "$package/PORTABLE-READ-ME.txt"
tar -czf "$archive" -C "$staging" JobMatchAndApply
(cd portable-release; shasum -a 256 "$(basename "$archive")" > "$(basename "$archive").sha256")
ls -lh "$archive"
