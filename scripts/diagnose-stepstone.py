"""Einmalige StepStone-Diagnose: führt genau eine öffentliche Suche aus und zeigt den vollen Fehler.

Aufruf im Projektordner:
    integrations/job-search-mcp/.venv/bin/python scripts/diagnose-stepstone.py

Die Oberfläche zeigt bei StepStone-Fehlern nur "internal"; hier erscheint die eigentliche
Ursache (Browserstart, Seitenaufbau, Selektoren). Es wird nichts gespeichert, kein Login.
"""

from __future__ import annotations

import os
import sys
import traceback
from pathlib import Path

root = Path(__file__).resolve().parent.parent
os.environ["ALLOW_EXTERNAL_PORTALS"] = "1"
os.environ.setdefault("JOB_MCP_STATE_DIR", str(root / ".local-data" / "mcp-state"))
os.chdir(root / "integrations" / "job-search-mcp")

from job_search_mcp.interfaces.mcp_server import portal_suche  # noqa: E402

query = sys.argv[1] if len(sys.argv) > 1 else "Software Engineer"
ort = sys.argv[2] if len(sys.argv) > 2 else "Berlin"
print(f"StepStone-Suche: {query!r} in {ort!r} …", flush=True)
try:
    result = portal_suche("stepstone", query=query, ort=ort)
except Exception:  # noqa: BLE001 - Diagnose soll jeden Fehler vollständig zeigen
    print("\nFEHLER:\n")
    traceback.print_exc()
    sys.exit(1)
angebote = result.get("angebote", [])
print(f"OK: {len(angebote)} Treffer, Zugriffsart {result.get('zugriffsart')!r}")
for angebot in angebote[:3]:
    print(" -", angebot.get("titel") or angebot.get("title"), "|", angebot.get("firma") or angebot.get("company"))
