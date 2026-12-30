#!/bin/bash
# Project-local runtime preparation only, no administrator or global npm install.
set -euo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
[[ "$(uname -s)" == Darwin ]] || { echo "Run on the target Mac." >&2; exit 2; }
# Mac OS 11+ technically required by this official Node binary. Old OS support is separate.
version="$(/usr/bin/sw_vers -productVersion)"
[[ "$version" =~ ^[0-9]+([.][0-9]+)*$ ]] || exit 2
major="${version%%.*}"
(( major >= 11 )) || { echo "macOS < 11: Node 22 binary unsupported; keep existing alternative." >&2; exit 2; }
case "$(uname -m)" in
  x86_64) arch=x64; digest=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
  arm64) arch=arm64; digest=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
  *) echo "Unsupported Mac architecture." >&2; exit 2 ;;
esac
[[ "$#" -le 1 && ( "$#" == 0 || "$1" == "--build" ) ]] || { echo "Usage: $0 [--build]" >&2; exit 2; }
mkdir -p "$root/.runtime"
runtime="$root/.runtime/node"
if [[ ! -e "$runtime" ]]; then
  temp="$(/usr/bin/mktemp -d "$root/.runtime/node-stage.XXXXXXXX")"
  trap '/bin/rm -rf -- "$temp"' EXIT
  archive="node-v22.24.0-darwin-$arch.tar.gz"
  /usr/bin/curl --proto '=https' --tlsv1.2 --fail --location --silent --show-error \
    "https://nodejs.org/dist/v22.24.0/$archive" -o "$temp/$archive"
  (cd "$temp"; printf '%s  %s\n' "$digest" "$archive" | /usr/bin/shasum -a 256 -c -)
  mkdir "$temp/node"
  /usr/bin/tar -xzf "$temp/$archive" -C "$temp/node" --strip-components=1
  [[ "$("$temp/node/bin/node" --version)" == "v22.24.0" ]] || { echo "Node cannot run on this OS." >&2; exit 3; }
  [[ ! -e "$runtime" ]] || { echo "Runtime appeared concurrently; refusing replacement." >&2; exit 3; }
  /bin/mv "$temp/node" "$runtime"
fi
[[ -x "$runtime/bin/node" && "$("$runtime/bin/node" --version)" == "v22.24.0" ]] || { echo "Existing local Node runtime incompatible. Not overwritten." >&2; exit 3; }
printf '%s\n' 'Project-local Node 22.24.0 verified; no global installation.'
export PATH="$runtime/bin:$PATH"
if [[ "${1:-}" == "--build" ]]; then
  # Only install absent project-local dependency sets. Never remove an existing one.
  for component in server web; do
    if [[ ! -d "$root/$component/node_modules" ]]; then
      (cd "$root/$component"; "$runtime/bin/npm" ci --no-audit --no-fund)
    fi
    (cd "$root/$component"; "$runtime/bin/npm" run build)
  done
  printf '%s\n' 'Local original Angular and API build complete. Launch Job Match and Apply.command.'
fi
