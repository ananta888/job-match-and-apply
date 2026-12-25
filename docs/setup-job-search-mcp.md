# Jobsuche einrichten, mit oder ohne StepStone

Für Arbeitsagentur, Arbeitnow, Remotive und We Work Remotely reicht die Basis.
StepStone lässt sich sofort mitinstallieren oder später ergänzen.
Du brauchst für die Jobsuche weder einen KI-Schlüssel noch ein StepStone-Konto.

## 1. Projekt vorbereiten

Installiere Git, Python 3.12 und Node.js mit npm (22 ab 22.22.3 oder 24 ab 24.15).
Öffne ein Terminal im Projektordner. In Windows PowerShell kannst du statt
`npm` durchgehend `npm.cmd` schreiben. Bei einer frischen Kopie einmal ausführen:

```bash
git submodule update --init --recursive
npm ci
npm --prefix server ci --include=optional
npm --prefix web ci
```

## 2. Einen Weg wählen

**Ohne StepStone** installiert dieser Befehl den Suchdienst ohne Browserdownload.

```bash
npm run setup:integrations
```

**Mit StepStone** genügt dieser Befehl allein. Du kannst ihn auch nach dem
Basissetup ausführen. Beende vorher die laufende App mit Strg+C.

```bash
npm run setup:stepstone
```

Das Setup prüft zuerst die Basis und speichert den Startbefehl. Danach installiert es
Playwright und Camoufox in derselben Python-Umgebung. Der erste Browserdownload
ist groß (unter Linux rund 1,3 GB). Halte mehrere GB zum Entpacken frei.
**StepStone bereit** bedeutet, dass der Browser lokal eine Testseite öffnen
konnte. Dabei findet keine Suche und keine Anmeldung statt.

## 3. Die erste Suche starten

1. Starte die App mit `npm run dev` und öffne <http://localhost:4201>.
   Der Server startet den MCP-Dienst selbst.
2. Öffne **Jobsuche → MCP einrichten**. Bei einer neuen Installation wird die
   eingerichtete Laufzeit automatisch übernommen. Ist sie noch nicht aktiv,
   klicke bei der verfügbaren Laufzeit auf **Diese Runtime verwenden**.
3. Klicke einmal auf **Portalzugriff freigeben**. Bei einer Suche erhalten die
   gewählten Portale deine Suchanfrage. **Portalzugriff sperren** schaltet
   die Verbindung wieder aus.
4. Über **Zur Jobsuche** einen Suchbegriff eingeben, Quellen anhaken und
   **Suche starten**. Für StepStone den Haken bei **StepStone** setzen.
   Entferne ihn für eine Suche nur über die anderen Quellen. Die installierte
   Erweiterung und deine Profile bleiben dabei erhalten.

**Optionaler Login** für Kontofunktionen unter **MCP einrichten → StepStone →
Sichtbaren Login öffnen**. Dafür brauchst du eine grafische Oberfläche, in WSL
zum Beispiel WSLg. Schließe Anmeldung, Captcha und Zwei-Faktor-Abfrage selbst
im Fenster ab. Die öffentliche Suche funktioniert ohne gespeicherte Sitzung.

## Hinweise zum Betriebssystem

- **Linux oder Terminal innerhalb von WSL** verwendet Python ab 3.12 und
  `integrations/job-search-mcp/.venv`. Führe Installation und App im selben
  Terminalsystem aus.
- **macOS** benötigt Python 3.12, zum Beispiel über `brew install python@3.12`.
  Über `PYTHON312` kannst du den Pfad zum Interpreter vorgeben.
- **Windows PowerShell** prüft zuerst die WSL-Distribution Ubuntu auf Python 3.12.
  Fehlt es dort, sucht das Setup ein natives Python 3.12, auch über `py -3.12`.
  Unter Ubuntu kann für die virtuelle Umgebung das Paket `python3.12-venv` nötig sein.
  WSL nutzt `.venv-wsl`, Windows nativ nutzt `.venv`.

Wenn du unter Windows eine bestimmte Umgebung möchtest, wähle genau eine
der folgenden Varianten. Nutze beim Nachrüsten dieselbe Umgebung und ersetze
`setup:integrations` durch `setup:stepstone`.

```powershell
npm.cmd run setup:integrations -- -RuntimeTarget windows
npm.cmd run setup:integrations -- -RuntimeTarget wsl -Distribution Ubuntu
```

## Wenn etwas fehlt

| Problem | Nächster Schritt |
| --- | --- |
| Angular meldet eine zu alte Node-Version | Aktualisiere Node oder starte die App einmalig mit `npx --yes --package=node@24.15.0 -c "npm run dev"`. Das lässt die globale Installation unverändert. |
| Windows meldet beim PDF-Import `DOMMatrix` oder `@napi-rs/canvas` | App beenden und `npm.cmd --prefix server ci --include=optional` erneut ausführen. Die PDF-Bibliothek braucht das native Paket für dein Betriebssystem. |
| Weiterhin Demo oder keine Laufzeit verfügbar | App nach dem Setup neu starten. `npm run diagnose` und `npm run job-mcp:smoke` im Projektordner ausführen. |
| Portalzugriff gesperrt | Unter **MCP einrichten** die aktive Laufzeit prüfen und **Portalzugriff freigeben** anklicken. |
| StepStone ausgegraut oder Browserdownload abgebrochen | Die Basis kann nach erfolgreicher MCP-Prüfung weiterlaufen. Internetverbindung, Speicherplatz und im Fehler genannte Systembibliotheken prüfen. `npm run setup:stepstone` erneut ausführen, App neu starten und **Status aktualisieren** wählen. |
| Kein sichtbares Loginfenster | Grafische Sitzung in der gewählten Umgebung prüfen. Für die öffentliche Suche den Login überspringen. |

## Plattformtests

[Native MCP and app](https://github.com/ananta888/job-match-and-apply/actions/workflows/native-mcp.yml)
prüft Windows und macOS auf Intel und Apple Silicon. Im Reiter **Actions**
lässt sich der Test über **Run workflow** für `main` wiederholen.
Der Test startet mit einer frischen Installation ohne Browser, ergänzt StepStone
und prüft beide Male über die App, welche Quellen bereit sind. Anschließend
laufen die Anwendungstests und der Build. Die Windows-Version steht im Schritt
**Identify native host**. Für Windows 11 lässt sich derselbe Ablauf auf einem
PC mit den Befehlen oben durchführen. Verwende für die native Installation
`-RuntimeTarget windows`.

## Was die Prüfung abdeckt

`npm run job-mcp:smoke` prüft den privaten Startvertrag
`.local-data/job-search-mcp-launch.json`, die ausführbare Datei in der
virtuellen Umgebung, den stdio-Handshake, `tools/list` und `capabilities`.
Der Test läuft mit `ALLOW_EXTERNAL_PORTALS=0`. Die Erreichbarkeit von
Jobportalen und der Browserstart gehören nicht zu diesem Test.

Der Suchdienst läuft als eigener vertrauenswürdiger Hostprozess außerhalb
der Agenten-Sandbox. Die WSL-Brücke überträgt nur `ALLOW_EXTERNAL_PORTALS`
und `JOB_MCP_STATE_DIR`. Profile, Sitzungen und Startvertrag bleiben lokal.
Weitere technische Details stehen unter [Lokaler Betrieb](operations.md).

## Jobsuche direkt in Claude Code nutzen

Der Ordner `claude-jobsuche/` meldet denselben Suchdienst als `jobsuche` bei Claude Code an. Mit der Unix-Umgebung `.venv/bin/job-search-mcp` nach dem
Setup dort `claude` starten (nicht im Projektordner) und die Rueckfrage zum Projekt-MCP bestaetigen.
Claude nutzt die eigene Anmeldung; ein API-Schluessel ist nicht noetig. Anders als in der App ist der
Portalzugriff hier eingeschaltet (`ALLOW_EXTERNAL_PORTALS=1`), sonst waere keine Suche moeglich.
`.claude/settings.json` sperrt fuer Claude alle Werkzeuge fuer Zugangsdaten, Login und Sitzungen.

Die Dateien duerfen nicht in den Projektordner selbst: App-Agenten arbeiten dort und duerfen den
Suchdienst nie selbst starten. Der Server bricht deren Start sonst mit
`trusted_host_job_mcp_must_not_run_in_agent_sandbox` ab.
