# Job Match & Apply

Lokale Angular-Oberfläche, die den [Job Search MCP](https://github.com/ananta888/job-search-mcp/)
mit dem [Bewerbungs-Schreib-Assistenten](https://github.com/ananta888/bewerbungs-schreib-assistent)
über stabile Adapter verbindet. Beide Upstreams liegen als Git-Submodules unter `integrations/`
und behalten ihre eigene Historie.

## Enthalten

- konfigurierbares Suchprofil: Region, Radius, Arbeitsmodell, Vertragsart, Muss-/Wunschbegriffe
  und Ausschlüsse
- nachvollziehbares lokales Matching und synthetische Demo-Daten für einen sofort ausführbaren
  Offline-Pfad
- generierte Inkognito-Identitäten mit zentralen Platzhaltern und `.invalid`-E-Mail-Adressen
- generischer stdio-MCP-Client für Suche, Status und sichtbaren StepStone-Login
- Quellenansicht für StepStone, Arbeitnow, Remotive, WWR und Profilimporte
- faktenkonservativer Bewerbungsentwurf hinter einer eigenen Assistenten-Schnittstelle
- serverseitige Inkognito-Sperre für Finalisierung sowie Profil-, Claim-, Stil- und Review-Gates
- lokale, versionierte Suchläufe, Bewerbungsfälle, Wiedervorlagen und bewusst aktivierte Suchpläne
- lokale Kandidaten- und Stilprofile, revisionsgebundene Stilbearbeitung und standardmäßig lokale
  Rechtschreibprüfung mit `nspell`
- nutzerkontrollierte Profilimporte als unbestätigte Vorschläge sowie DOCX-/PDF-Export
- freigabepflichtige Bewerbungspakete und ausschließlich seiteneffektfreie Submission-Dry-Runs
- Firmenakten mit getrennten Bewerbungen je Stelle, Antwort-/Termin-Inbox und nachvollziehbarer
  Dokumenthistorie
- expliziter IMAP-Abruf, manueller EML-Import und optionaler lokaler Nur-Empfang-SMTP-Dienst
- lokales Agent Control Center für Codex CLI sowie die exakt geprüften WSL-Versionen OpenCode
  `1.14.41` und Claude Code `2.1.232`–`2.1.234`; experimenteller Agent-Client-Protocol-Transport
  hinter demselben Runner-Port, derzeit nur als synthetische Fixture
- lokal verdrahtete Fünf-Rollen-Orchestrierung für Evidence, Author, ATS, Recruiter/Style und Finalizer;
  alle fünf Rollen laufen ohne Browser-Zwischengate durch und der Finalizer liefert direkt eine
  sicher normalisierte HTML-Seite

## Start

Git, npm und Node.js 22 ab 22.22.3 oder 24 ab 24.15 installieren.
Im Projektordner einmal die Abhängigkeiten installieren. In Windows PowerShell
kannst du für alle Befehle `npm.cmd` verwenden.

```bash
npm ci
npm --prefix server ci --include=optional
npm --prefix web ci
```

**Für echte Stellen** brauchst du Python 3.12. Wähle einen der beiden Wege.
Für die Offline-Demo kannst du direkt mit `npm run dev` starten.

**Demo** und **Inkognito** lassen sich links unten unabhängig umschalten. Demo wählt
Beispielstellen. Inkognito verwendet Platzhalter für die Vorschau und sperrt die endgültige
Ausgabe und den Versand. Fehlt noch ein echtes Profil oder die lokale Jobsuche, führt die App
zur Einrichtung. Auf kleinen Bildschirmen stehen die Schalter unter der oberen Navigation.

Unter **Ansicht & Ablauf** wählst du das aktive Profil und unabhängig davon das Design
(Klar, Alain oder Klassisch aus PR #7) und die Arbeitsweise. **Direkt** öffnet den zuletzt
benutzten Lebenslauf, sofern er noch in der Liste steht. **Schritt für Schritt** beginnt
beim Import. Design und Ablauf merkt sich der Browser. Mit **Erneut bearbeiten** kannst du
einen übernommenen Lebenslauf ohne erneuten Upload korrigieren oder mit KI strukturieren.

| Jobsuche | Einmal im Projektordner ausführen |
| --- | --- |
| Öffentliche Quellen wie Arbeitsagentur, Arbeitnow und Remotive ohne Browser | `npm run setup:integrations` |
| Dieselben Quellen plus StepStone mit lokalem Browsertest | `npm run setup:stepstone` |

StepStone lässt sich jederzeit mit dem zweiten Befehl nachrüsten.
Starte die App danach mit `npm run dev` und öffne <http://localhost:4201>.
Unter **Jobsuche → MCP einrichten** auf **Portalzugriff freigeben** klicken.
Dann **Zur Jobsuche**, Quellen auswählen und **Suche starten**. StepStone
bei Bedarf anhaken. Für die öffentliche Suche ist kein Login nötig.

[Schritt für Schritt für Windows, WSL, macOS und Linux, mit Fehlerhilfe](docs/setup-job-search-mcp.md)

## KI einrichten

Oben **KI einrichten** öffnen, **DeepSeek direkt**, **OpenRouter** oder **Eigene
OpenAI-kompatible API** auswählen, API-Key eintragen und speichern. Für eigene
Anbieter HTTPS-Basis-URL und Modellkennung angeben. Der Server ergänzt
`/chat/completions` und speichert den Schlüssel verschlüsselt in `.local-data/`.
Bei einem Wechsel der Basis-URL den zugehörigen Schlüssel neu eingeben.

Im selben Formular lassen sich Name, Adresse und Kontaktdaten aus den
Auftragstexten und Folgeantworten herausfiltern, auch für Claude. Die Auswahl
gilt nach dem Speichern. Der Filter nutzt gespeicherte Identitäten, beim
CV-Import erkannte Felder und Textmuster. Weitere Schreibweisen, Firmennamen
oder Adressen unter **Weitere Angaben** zeilenweise ergänzen. Diese Liste liegt
im lokalen KI-Profil. Der Filter garantiert keine vollständige Anonymisierung
und umfasst keine Dateien oder Werkzeugantworten.

## Bewerbungsantworten per IMAP

1. **Firmen & Antworten → IMAP verbinden** öffnen. E-Mail-Adresse, IMAP-Server und
   Passwort oder App-Passwort eintragen. Standard ist TLS auf Port 993.
   Alternativ stehen STARTTLS auf Port 143 und die Anmeldung per Zugriffstoken zur Wahl.
   Als Benutzername dient die E-Mail-Adresse, falls du keinen anderen angibst.
2. **Verbinden und Ordner laden** anklicken. Den gewünschten **IMAP-Ordner** wählen,
   zum Beispiel `Bewerbungen/Rückmeldungen`, und **Konto speichern**. Du kannst
   den Ordnerpfad auch von Hand eintragen. Die Zugangsdaten bleiben lokal verschlüsselt.
3. Beim gespeicherten Konto **Aktivieren** und **Jetzt abrufen** anklicken.
   Die App liest nur den gewählten Ordner, pro Abruf bis zu 100 Nachrichten.
   Sie verschickt keine Mails und markiert keine Nachricht als gelesen.
4. Zum Wechseln beim Konto **Ordner laden** anklicken und den **Abrufordner**
   ändern. Die App prüft den Ordner, speichert die Auswahl und merkt sich den
   Abrufstand für jeden Ordner getrennt. Bereits importierte Mails bleiben erhalten.

**Optionaler Funktionstest mit Docker** · `npm run test:imap` startet Dovecot
mit einem temporären Testkonto, erzeugt Testnachrichten und prüft die API mit TLS
und STARTTLS. Der Container ist nur lokal erreichbar und wird nach dem Test
entfernt. Für ein eigenes IMAP-Konto brauchst du kein Docker.

## Echte Upstream-Integrationen

Für den CV-Layout-/OCR-Import (PDF-Textschicht, transienter Seitenrender, lokale OCR)
werden die lokalen Systempakete `poppler-utils` (`pdftotext`, `pdftoppm`) und
`tesseract` mit den Sprachen `deu` und `eng` benötigt (unter Ubuntu/WSL:
`sudo apt install poppler-utils tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng`).
`npm run diagnose` prüft Tools und Sprachen. Ohne diese Pakete bleibt der flache
Textimport erhalten; Bildscans werden verständlich abgelehnt statt still falsch
eingelesen.

Das Setup schreibt den erkannten, lokalen Startvertrag nach
`.local-data/job-search-mcp-launch.json`; die API übernimmt daraus nur validierte `command`-,
`args`-, `env`-, `runtimeTarget`- und gegebenenfalls `distribution`-Werte sowie die feste Grenze
`executionIsolation: trusted-host`. Schema-, Realpfad- und Venv-Prüfung sind fail-closed. Sobald
dieser private Vertrag gültig ist und noch die frische Demo-Konfiguration vorliegt, übernimmt die
API ihn beim nächsten Laden automatisch als effektiven `stdio`-Modus. Der Job-Suche-MCP läuft
bewusst niemals in einer Agenten-, Bubblewrap-, Container- oder Netzwerk-Sandbox: Er besitzt den
sichtbaren StepStone-Login und die Portalverantwortung. Die Root-Anwendung ruft ihn über den
MCP-Vertrag auf; Agenten erhalten nur normalisierte, als nicht vertrauenswürdig behandelte Daten
oder – ausschließlich beim explizit aktivierten nativen Codex App Server – eng allowlistete,
rungebundene Dynamic Tools. OpenCode `1.14.41`, Claude Code `2.1.232`–`2.1.234`, Fake und Codex Exec arbeiten
prompt-only. Der experimentelle ACP-Adapter ist ebenfalls prompt-only, ohne Root-Tools und ohne
CV-KI-Zero-Tools-Vertrag. Externe Portale bleiben unabhängig vom aktiven `stdio`-Modus
mit `ALLOW_EXTERNAL_PORTALS=0` gesperrt. Sie werden ausschließlich über die bestätigte
Portalzugriffsaktion in **Quellen & MCP** freigegeben. **Sichtbaren Login öffnen** startet danach
den Camoufox-Ablauf; Captchas, 2FA und Portalrichtlinien werden nicht umgangen.

Beide Varianten prüfen den MCP-Start über stdio mit `tools/list` und
`capabilities`. Diese Prüfung lässt sich mit `npm run job-mcp:smoke` wiederholen.
Nur die StepStone-Erweiterung startet zusätzlich den Browser mit einer lokalen
Testseite. Beide Prüfungen kommen ohne Portalabfrage und Anmeldung aus.

Beim frischen Klonen können die Submodules direkt mitgeladen werden:

```powershell
git clone --recurse-submodules <repository-url>
```

Zur gemeinsamen Weiterentwicklung wird innerhalb des jeweiligen Submodules auf einem eigenen
Branch committed und gepusht. Danach übernimmt das Hauptprojekt den neuen Submodule-Commit.

## Befehle

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run diagnose
npm.cmd run job-mcp:smoke
npm.cmd run security:scan
npm.cmd run mail:server
npm.cmd run agent:mcp
```

Der SMTP-Dienst benötigt `LOCAL_MAIL_SECRET` (mindestens 16 Zeichen), bindet standardmäßig nur an
`127.0.0.1:2525` und versendet keine Nachrichten. Details stehen im Betriebsleitfaden.

Details zu Grenzen und Erweiterungen: [docs/architecture.md](docs/architecture.md).

Installation, Backup, Restore, Upgrade und Deinstallation: [docs/operations.md](docs/operations.md).
Die Integrationsgrenzen sind in [docs/contracts.md](docs/contracts.md) beschrieben.

Releasepins, Featuregrenzen, Rollback und reproduzierbare Offline-Prüfschritte stehen in der
[Release-Matrix](docs/release-matrix.md). Für Störungen und Datenschutzfälle gilt das
[Incident- und Datenschutz-Runbook](docs/incident-privacy-runbook.md). Neue Provider, Root-Tools
und Workflows folgen dem Leitfaden
[Provider-, MCP-Tool- und Workflow-Entwicklung](docs/adapter-workflow-development.md).

Entwicklungs-Todos, Skill-Routing und Agentenrollen sind in
[docs/application-agent-system.md](docs/application-agent-system.md) getrennt beschrieben.

Der lokale Import vorhandener PDF-, DOCX-, ODT- und HTML-Lebensläufe, vollständige auswählbare
Erkennungsstände mit optionaler strikt quellverankerter KI-Strukturierung, die ausdrückliche
Gesamtbestätigung, Formatvorlagen und der proof-gebundene HTML-Workflow sind im
[Lebenslauf-Studio](docs/cv-studio.md) beschrieben.

### Themen für eine Bewerbung

Öffne **Bewerbung** und wähle eine Stelle und das Dokument. Die Themenliste entsteht
lokal aus der Stellenanzeige und den für dieses Dokument nutzbaren Profilangaben.
Über **Belege anzeigen** siehst du die zugeordneten Aussagen. Der Abgleich erkennt
unter anderem Aufzählungen und Alternativen in deutschen und englischen Anzeigen.
Ungewöhnliche Formulierungen und nicht hinterlegte Synonyme können offen bleiben.

Du kannst ohne weitere Eingabe starten. Der Schreibauftrag verwendet belegte Angaben,
beschränkt Teiltreffer auf den belegten Umfang und lässt offene Themen aus. Du kannst
ein Thema hervorheben, kurz erwähnen oder weglassen. In Anschreiben und E-Mails kannst
du ein offenes Thema als Frage an die Firma formulieren lassen. Beim Anschreiben sind
Rückfragen zu Ton und Schwerpunkt optional und standardmäßig aus.

Die Auswahl gilt in der aktuellen Sitzung je Stelle, Identität und Dokumentart.
**Alles auf Standard** setzt sie zurück. Um einen fehlenden Beleg zu ergänzen, öffne
**Profil ergänzen** und bestätige die zutreffenden Angaben. **Neu abgleichen** aktualisiert
danach die Liste. Die Themenauswahl selbst ändert keine Fakten im Profil.

Architektur, Sicherheitsgrenzen und Providerstrategie des Agent Control Centers beschreibt
[docs/agent-control-center.md](docs/agent-control-center.md).

Die Seite **Agenten** enthält den vollständigen lokalen Bedienpfad: Providerdiagnose, sichere
Run-Erstellung, Queue, Live-/Replay-Timeline, Rückfragen, Freigaben, Abbruch und redigierten Export.
Sie steuert außerdem die versionierten Multi-Agent-Workflows und zeigt deren Rollen und Budgets.
`evidence-application-package@1.2.0` läuft nach einem Start vollständig bis zum fünften Agenten und
blendet dessen hashgebundenes `final_html` automatisch als sandboxed HTML-Seite ein. Dafür sind
weder JSON-Ansicht noch Review, Adoption oder Fallfreigabe nötig. Eine spätere externe Verwendung,
ein Export oder Versand bleibt davon getrennt. `fake` ist der konto- und netzwerkfreie
Referenzprovider. Reale CLIs werden ausschließlich dann freigeschaltet, wenn Binary, exakte
Version, Runtime und Capability-Vertrag nachweisbar passen.

Der Codex App Server bleibt experimentell und ist standardmäßig aus. Er wird serverseitig über
das explizite Operator-Featureflag `CODEX_APP_SERVER_EXPERIMENTAL=1` oder über
`features.codexAppServerExperimental` im bestätigten persistenten Agentenprofil aktiviert. Der
Angular-CAS-Editor zeigt aktives Profil und Last-known-good-Quelle, erlaubt keine Secret-, Pfad-,
Command- oder argv-Felder und verlangt für dieses Opt-in eine zusätzliche Bestätigung. Nach dem
Speichern werden Providererkennung und Preflight erneuert. Bei Auswahl erzwingt der Server über die
Codex-`SandboxPolicy` stets `networkAccess:false`; ein fehlgeschlagener Offline-Healthcheck oder
eine nicht verfügbare Root-Tool-Brücke beendet den Run fail-closed. OpenCode und Claude laufen nur
read-only in WSL/Bubblewrap. Ihre Provider-Control-Plane darf das Modell erreichen, während die
servereigene Toolpolicy Shell-, Schreib-, Web-, MCP- und Subagent-Zugriffe verweigert. Diese Grenze
ist keine allgemeine Host-Netzwerkisolation.

Der Approval-Lifecycle wird lokal append-only und ohne Rohparameter, Akteur oder Bearer-Token
persistiert; Bindungen, Parameter und Akteure erscheinen nur als Hash. Nach einem Serverneustart
werden zuvor offene oder bereits erteilte, noch nicht verbrauchte Freigaben im Journal widerrufen
und müssen neu angefordert werden.
