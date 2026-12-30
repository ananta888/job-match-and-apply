#!/bin/bash
# Compatibility diagnostic, not an installer or a sandbox security certification.
# No user files are read, no credentials, no network, no third-party wrapper execution.
set -u
umask 077
if [[ "$(uname -s)" != "Darwin" ]]; then
  printf '%s\n' 'macOS required: run this diagnostic on the target Mac.' >&2
  exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)" || exit 2
printf 'macOS: %s\n' "$(/usr/bin/sw_vers -productVersion)"
printf 'Architecture: %s\n' "$(/usr/bin/uname -m)"
check_version() {
  local name="$1" candidate="$2" value
  if [[ -z "$candidate" || "$candidate" != /* || ! -x "$candidate" ]]; then
    printf '%s: not available\n' "$name"
    return 1
  fi
  value="$("$candidate" --version 2>/dev/null | /usr/bin/head -n 1)"
  if [[ -z "$value" ]]; then
    printf '%s: could not run version probe\n' "$name"
    return 1
  fi
  printf '%s: %s\n' "$name" "$value"
}
check_version "System Node" "$(command -v node || true)" || :
check_version "Bundled Node" "$root/.runtime/node/bin/node" || :
check_version "Python" "$(command -v python3 || true)" || :
check_version "Claude native CLI" "$(command -v claude || true)" || :
if command -v seatbelt-claude >/dev/null 2>&1; then
  printf '%s\n' 'seatbelt-claude: found (not executed; wrapper contract unverified)'
else
  printf '%s\n' 'seatbelt-claude: not found in noninteractive PATH; check the interactive shell separately.'
fi
if [[ ! -x /usr/bin/sandbox-exec ]]; then
  printf '%s\n' 'Seatbelt: sandbox-exec unavailable'
  exit 3
fi
tmp="$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/jma-seatbelt-probe.XXXXXXXX")" || exit 3
trap '/bin/rm -f -- "$tmp/baseline" "$tmp/denied"; /bin/rmdir -- "$tmp"' EXIT
/bin/touch "$tmp/baseline" || exit 3
# Baseline creates a synthetic file. Under the OS profile all writes must be denied.
if /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny file-write*)' /bin/touch "$tmp/denied" >/dev/null 2>&1; then
  printf '%s\n' 'Seatbelt minimal probe: FAIL (write was allowed)' >&2
  exit 4
fi
if [[ -e "$tmp/denied" ]] || ! /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny file-write*)' /bin/cat "$tmp/baseline" >/dev/null 2>&1; then
  printf '%s\n' 'Seatbelt minimal probe: FAIL (did not confirm read path)' >&2
  exit 4
fi
printf '%s\n' 'Seatbelt minimal probe: read allowed, synthetic write denied.'
printf '%s\n' 'This is not a full agent sandbox attestation. No provider request was made.'
