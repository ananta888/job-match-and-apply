#!/usr/bin/env bash
# Einrichtung der echten Jobsuche (job-search-mcp) auf macOS und Linux.
# Gegenstück zu setup-integrations.ps1 (Windows/WSL).
#
#   npm run setup:integrations:mac            # komplett, inkl. Camoufox-Browser
#   SKIP_BROWSER_FETCH=1 npm run setup:integrations:mac
#
# Ergebnis: integrations/job-search-mcp/.venv, .local-data/job-search-mcp-launch.json
# Externe Portale bleiben gesperrt (ALLOW_EXTERNAL_PORTALS=0), bis du sie in der
# Oberfläche unter "Quellen & MCP" bewusst freigibst.
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
integration_root="$project_root/integrations"
mcp_root="$integration_root/job-search-mcp"
server_root="$project_root/server"
runtime_root="$project_root/.local-data"
state_root="$runtime_root/mcp-state"
profile_root="$runtime_root/profiles"
launch_spec="$runtime_root/job-search-mcp-launch.json"

case "$(uname -s)" in
  Darwin) runtime_target=darwin ;;
  Linux) runtime_target=linux ;;
  *) echo "Nur macOS und Linux; unter Windows: npm run setup:integrations" >&2; exit 1 ;;
esac

echo "→ Submodules aktualisieren"
git -C "$project_root" submodule update --init --recursive
[[ -f "$mcp_root/pyproject.toml" ]] || { echo "job-search-mcp-Submodule fehlt." >&2; exit 1; }

# Die venv ist privater Laufzeitstand und gehört nicht ins Submodule-Repository.
exclude_file="$(git -C "$mcp_root" rev-parse --git-path info/exclude)"
[[ "$exclude_file" = /* ]] || exclude_file="$mcp_root/$exclude_file"
mkdir -p "$(dirname "$exclude_file")"
grep -qxF '/.venv/' "$exclude_file" 2>/dev/null || echo '/.venv/' >> "$exclude_file"

mkdir -p "$runtime_root" "$state_root" "$profile_root"

python_bin="${PYTHON312:-}"
if [[ -z "$python_bin" ]]; then
  for candidate in python3.12 /opt/homebrew/bin/python3.12 /usr/local/bin/python3.12; do
    if command -v "$candidate" >/dev/null 2>&1; then python_bin="$(command -v "$candidate")"; break; fi
  done
fi
if [[ -z "$python_bin" ]]; then
  echo "Python 3.12 nicht gefunden. Auf dem Mac: brew install python@3.12" >&2
  exit 1
fi
"$python_bin" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 12) else 2)' \
  || { echo "$python_bin ist nicht Python 3.12." >&2; exit 1; }

venv="$mcp_root/.venv"
if [[ ! -x "$venv/bin/python" ]]; then
  echo "→ Python-Umgebung anlegen"
  "$python_bin" -m venv "$venv"
fi
"$venv/bin/python" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 12) else 2)' \
  || { echo "Vorhandene .venv ist nicht Python 3.12 – bitte $venv löschen und neu starten." >&2; exit 1; }

echo "→ job-search-mcp installieren"
"$venv/bin/python" -m pip --disable-pip-version-check install --no-input -q -e "$mcp_root"
# Die Skill-Skripte des Bewerbungs-Assistenten (Lebenslauf-Import, Profile) nutzen dieselbe venv.
"$venv/bin/python" -m pip --disable-pip-version-check install --no-input -q pyyaml

if [[ "${SKIP_BROWSER_FETCH:-0}" != "1" ]]; then
  echo "→ Camoufox-Browser laden (für StepStone)"
  # Ab v159 heißt der Browser-Build "camoucat"; camoufox 0.5.4 findet ihn nicht
  # (properties.json fehlt in Camoufox.app). Daher die letzte Version unter altem Namen.
  "$venv/bin/python" -m camoufox set "${CAMOUFOX_VERSION:-official/stable/158.0.1-beta.41}"
  "$venv/bin/python" -m camoufox fetch
fi
[[ -x "$venv/bin/job-search-mcp" ]] || { echo "job-search-mcp wurde nicht installiert." >&2; exit 1; }

tmp_spec="$launch_spec.tmp"
cat > "$tmp_spec" <<JSON
{
  "contractVersion": "1.0",
  "executionIsolation": "trusted-host",
  "runtimeTarget": "$runtime_target",
  "command": "$venv/bin/job-search-mcp",
  "args": [],
  "env": {
    "ALLOW_EXTERNAL_PORTALS": "0",
    "JOB_MCP_STATE_DIR": "$state_root"
  }
}
JSON

[[ -f "$profile_root/candidate-profile.yaml" ]] \
  || cp "$integration_root/bewerbungs-schreib-assistent/candidate-profile.example.yaml" "$profile_root/candidate-profile.yaml"
[[ -f "$profile_root/style-profile.yaml" ]] \
  || cp "$integration_root/bewerbungs-schreib-assistent/style-profile.example.yaml" "$profile_root/style-profile.yaml"

echo "→ Offline-Test (ohne Suche, ohne Login)"
npm --prefix "$server_root" run job-mcp:smoke -- --launch-contract "$tmp_spec"
mv -f "$tmp_spec" "$launch_spec"

cat <<EOF

Fertig. Startvertrag: $launch_spec
Nächste Schritte:
  1. npm run dev neu starten
  2. In der Oberfläche "Quellen & MCP" → Runtime "Nativ (macOS)" wählen
  3. Portalzugriff dort bewusst freigeben
EOF
