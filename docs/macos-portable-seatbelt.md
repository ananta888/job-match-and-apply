# Job Match & Apply – portable macOS, Seatbelt und vorhandenes Claude

Stand: 2026-12-30. Basis e1d65180c64930d5eb8ff6734cd995f999a5e86a (kein Umbau der laufenden Installation).

## Ziel

Das Originalprojekt bleibt die Basis: gleiche Angular-Oberfläche, Express-API, Datenmodelle, versionierte Verträge und fachliche Submodule. Kein zweiter monolithischer Jobagent. Auf älteren Intel-Macs möglichst ohne systemweit installierten Node, npm, WSL, Docker oder GPU, mit vorhandenem Claude-Abo und einem Doppelklick-Start. Ein Teilnehmer nutzt einen bestehenden Befehl seatbelt-claude; dessen tatsächlicher Vertrag und macOS-Version sind noch unbekannt. Externe Projekte bleiben unverändert.

## Bestandsaufnahme

- Web: Angular 22.1, Build benötigt Node 22.22.3+ innerhalb 22.x (oder kompatible neuere Linie), vorgebaute JS/CSS-Dateien benötigen im Browser keinen Node-Build.
- Backend: Express/TypeScript, Node-Laufzeit erforderlich. node v22.x offizielle Darwin-Binaries deklarieren Mindestziel macOS 11.0 für x64 und arm64; Hersteller-Support und tatsächlicher Start separat prüfen. Neuere Bun-Binaries benötigen mindestens macOS 13; kein blindes Downgrade auf ungepatchte Runtime.
- Native CLI: bestehender Adapter server/src/agents/provider-sandbox.ts akzeptiert auf Darwin ausschließlich den projektspezifischen .local-data/bin/claude Docker-Shim; ohne Docker aktuell fail-closed. cv-ai-structuring.ts erwartet docker-container-v1 als Prozessattest. Das ist neben Node der konkrete Blocker.
- runtime-discovery.ts, provider-adapters.ts, generic-jsonl-adapter.ts, version approvals, process supervisor, contracts/v1/agent-provider-support.json und Tests sind die Wiederverwendungsgrenzen.
- job-search-mcp trusted-host Python-stdio darf niemals innerhalb einer Agenten-Sandbox laufen; der bestehende Darwin-Vertrag ist zu erhalten. Setup verlangt Python 3.12; Python 3.13 nicht automatisch gleichsetzen, Submodule-Kompatibilität separat verifizieren.
- Claude Code native Installation benötigt keine separate Node-Installation; Seatbelt ist die Betriebssystem-Sandbox, nicht die JavaScript-Laufzeit. Ein benutzereigener Wrapper ist kein Beweis für wirksame Grenzen.

## Ausbaustufen

1. Read-only Mac-Präflight: tatsächliches macOS, Architektur, vorhandene bzw. mitgelieferte Node-Version, Python, ausführbare CLI-Pfade, Seatbelt-Minimalprobe mit ausschließlich synthetischen Testdateien. Kein Download, keine Konto-/Schlüsselabfrage, keine Ausführung eines unbekannten Wrappers. Bei Shell-Alias/Funktion muss der Besitzer die Funktionsform separat erklären; keine untrusted Shell-Interpolation. Das Ergebnis ist Anforderung, nicht vollständige Sandbox-Attestierung.
2. Portables Original-Paket: nativer Node22.24.x aus verifiziertem Release, passende x64/arm64-Architektur; Angular production build und kompiliertes Backend mit geprüfter Produktionsabhängigkeit. Verträge/Submodule und notwendige Runtime-Artefakte an gepinnten Revisionen. Keine private .local-data, .application-work, Profile, Schlüssel, Logs, Node-Cache, Browserprofile. Live-Entwicklermodus unberührt. Frontend per eigener statischer, same-origin Loopback-Auslieferung mit gültiger Host-/Origin-Policy und API/WebSocket; Portkollision explizit, kein Bind auf 0.0.0.0. Doppelklick-Launcher im Projekt, kein globaler Installer.
3. Separater Darwin-Seatbelt-Adapter: die genaue Signatur des auf dem Ziel-Mac vorhandenen seatbelt-claude prüfen. Bevor irgendein Wrapper als vertrauenswürdig akzeptiert wird, reale Pfade, Eigentümer, Version, feste argv und erwartetes CLI-JSON-Protokoll verifizieren; keine Shell, keine CLI-Ausgabe als Attest. Falls der Wrapper lediglich eine Aliasform ist, projekt-eigene eindeutige native Sandbox-Grenze entwickeln. Kein Docker-Fallback nötig; alte Docker-Route weiterhin verfügbar. Keine pauschale danger-full-access- oder --dangerously-skip-permissions-Freigabe in Bewerbungsworkflows. Nichtinteraktives Arbeiten innerhalb begrenzter Policy ist möglich, vorhandene Tools/No-Tools-Gates und Version-Konformität bleiben erhalten. Für optionale ausgewählte Projekt-Entwicklungsjobs (nicht Bewerbungsfälle) wäre ein explizit getrenntes Workspace-Write-Profil erforderlich; außen liegende Dateien, Credentialstores und beliebiger Netzwerkzugriff bleiben außerhalb der Modellwerkzeuge. Kein ungeprüftes YOLO-Flag aus dem fremden Wrapper.
4. Reale Darwin-Abnahme: in isoliertem, synthetischem Workspace unter macOS 11/12 prüfen, sofern diese Version tatsächlich vorliegt. Lesen/Schreiben außerhalb der erlaubten Grenzen blockiert, Profile/Secrets isoliert, falsche Provider-Version und unerwartete Tool-Events fail-closed, echte JSON-Init/Ende/Cancellation, die Provider-Control-Plane darf nach Einwilligung ausschließlich den vorgesehenen Anbieter erreichen. Keine echte Bewerbung, kein Mailversand, kein kostenpflichtiger Test ohne Zustimmung. Bestehende WSL/Linux/Docker-Tests laufen weiterhin. Attest-ID und CV-Gate nur nach nachgewiesenen Eigenschaften ergänzen, nicht per Konfigurationsflag vortäuschen.
5. Native Python-MCP Jobsuche und Bewerbungs-Submodule offline prüfen; echte freie Quellen mit separater Freigabe. Optional OCR/Poppler/Fremdportale klar als verfügbare oder deaktivierte Fähigkeiten kennzeichnen; keine Browser-/GPU-Pflicht.
6. Mac-Browser- und Starttest mit synthetischem Profil, Suchlauf im Demo-Modus, explizite Merkliste, vollständiger evidenzgebundener Entwurfsworkflow mit Mock, dann auf dem Zielgerät mit der eigenen normalen Claude-Anmeldung. Erst bei lokaler Laufzeitbestätigung echtes Release, keine öffentliche Übertragung seiner Daten.

## Quellen
- Node 22: https://github.com/nodejs/node/blob/v22.x/BUILDING.md#platform-list
- Angular: https://angular.dev/reference/versions
- Claude: https://code.claude.com/docs/en/setup und https://code.claude.com/docs/en/sandboxing
- Bun Mindestversion: https://bun.com/docs/installation

## Offen
Exakte MacOS-Version, Architektur, CLI-Version und Bedeutung des Namens seatbelt-claude; ein physischer Mac ist auf dem Framework nicht verfügbar. Bis zum echten Darwin-Test bleibt der neue Produktionsrunner gesperrt. Kein Merge nach main automatisch.

## Implementierter Kandidat

Der experimentelle Adapter nutzt nur eine explizit konfigurierte native Mach-O-Claude-Datei und die projekt-eigene sandbox-exec-Grenze. Eine fremde seatbelt-claude-Aliasdefinition wird nicht als Sicherheitsbeweis gewertet. Start erst nach echten synthetischen Read/Write-Positiv- und Negativproben auf Darwin. Der native Pfad akzeptiert momentan nur read-only Bewerbungsworkflows, den vorhandenen strikten Tool-/MCP-Vertrag und das Claude-Abo, keine Vault-API-Key-Injektion. Die Sandbox begrenzt Dateidaten und Schreibpfade; Netzwerk bleibt providerseitiger Tool-Policy vorbehalten, kein OS-Domainfilter. Isolierter temporärer Claude-Config-/Temp-Pfad kann auf alten CLI-Versionen eine gesonderte normale Anmeldung erfordern. Bestehende native CLI nicht blind aktualisieren.

Nach Prüfung auf dem Ziel-Mac und expliziter Wahl:

```sh
export JMA_MACOS_SEATBELT_EXPERIMENTAL=1
export JMA_MACOS_SEATBELT_CLAUDE="$(command -v claude)"
./"Job Match and Apply.command"
```

Ein Alias oder Shell-Script ist nicht der native Binary-Pfad; der lokale Coding-Agent soll die vorhandene funktionierende Installation auflösen, nicht ersetzen. Kein physischer Darwin-Pass wird behauptet.

Der GitHub-Workflow baut je ein x64- und arm64-Artefakt auf macOS 15 mit heruntergeladener, explizit gehashter Node-Laufzeit. Sein isolierter nativer Seatbelt-OS-Test verwendet ausschließlich synthetische Dateien, keinen Anbieter und kein echtes Profil. Das gepackte UI/API-Artefakt ist vom experimentellen OS-Test getrennt. macOS 11/12 und die echte abonnierte CLI sind durch macOS 15 nicht nachgewiesen.

Der ARM64-CI-Build 52769071577 hat das gepackte Original und 94 Tests bestanden; der erste echte Seatbelt-Probeprozess scheiterte beim positiven Lesen, noch kein Sandbox-Pass. Native Dyld benötigt einen erlaubten Root-Vnode. Der Kandidat ergaenzt daher ausschliesslich das Literal / (kein Subtree) und prueft zusaetzlich den Zugriff ueber einen Symlink auf eine fremde synthetische Datei. Quelle: https://github.com/anthropics/sandbox-runtime/blob/main/src/sandbox/macos-sandbox-utils.ts . Keine Lockerung der ausserhalb des Workspace liegenden Dateidaten.

## Verifizierte CI-Abnahme / Download

Implementierungscommit 3e80c8bdeb27ae9ce5b75988122788cca9563eb7: [CI 52769948954](https://github.com/ananta888/job-match-and-apply/actions/runs/52769948954) erfolgreich auf macOS 15 Intel und ARM64. Je 94 Regressionstests, erfolgreicher Start des gepackten Originals, Health und HTML. Die getrennten echten OS-Tests bestanden in beiden Architekturen: erlaubtes Lesen und Scratch-Schreiben, blockiertes fremdes Lesen/Schreiben, blockiertes Schreiben im read-only Workspace und Symlink-Negativtest. Der lokale SHA- und Tar-Prueflauf bestaetigte beide Archive, je 16.185 Eintraege, keine lokalen Datenverzeichnisse oder externen Symlinkziele.

- [Intel x64](https://github.com/ananta888/job-match-and-apply/actions/runs/52769948954/artifacts/18248278599), SHA256 `7f7818b8d71c24382547074265e29c639e8ef2c816421004c3a2bd7485fc41ce`.
- [Apple Silicon arm64](https://github.com/ananta888/job-match-and-apply/actions/runs/52769948954/artifacts/18248619040), SHA256 `f3797d0d3ddf5e55958237821740619fdb2da10b9e93373520bb783c8bfa85da`.

Entpacken und den enthaltenen Starter doppelklicken. Fuer den Coding-Agenten ist CLAUDE.md der Einstieg. Artefaktlaufzeit 7 Tage. Dies ist ein portabler Build mit OS-Sandboxnachweis auf macOS 15, kein Beweis fuer macOS 11/12, native Anmeldung, echte externe Jobsuche oder abgeschlossenen Bewerbungsworkflow auf dem Zielgeraet.
