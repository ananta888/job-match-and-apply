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

## Technik & Tests

Im gleichnamigen Menüpunkt zeigt **Neu erkennen** die lokale MCP-Verbindung und die
installierten Agenten. Die beiden Live-Tests starten erst auf Knopfdruck.

- **Suche testen** fragt das gewählte Portal über den eingerichteten MCP-Server nach
  „Projekt“. Die App speichert weder Treffer noch einen Suchlauf. Eine leere Antwort
  wird getrennt von einem Fehler angezeigt.
- **Modell testen** startet die gewählte Agenteninstallation mit dem gespeicherten
  Modell oder dessen Standard. Sie muss einen zufälligen Prüfcode als JSON zurückgeben.
  Dafür werden keine Bewerbungsdaten mitgeschickt. Der Anbieter kann Kosten berechnen.
  API-Schlüssel werden pro Anbieter eingerichtet. Ein erfolgreicher direkter
  OpenRouter-Test bestätigt daher keine separate OpenCode-Anmeldung.

Bei einer Störung führen die Schaltflächen an der Fehlermeldung zu den Tests.

**Laufanalyse** zeigt die letzten 50 Läufe seit dem Serverstart. Du kannst nach
Modell, Rolle, Anbieter, Status, Lauf-ID oder Agentenkette filtern. Für jeden Lauf
siehst du die gefilterten Eingaben, den Start, die Dauer und gegebenenfalls das
Zeitlimit und den Fehlercode. Die Ansicht zeigt maximal 192.000 Zeichen pro Lauf.
Auch gefilterte Texte können persönliche Angaben enthalten. Der Verlauf liegt
im Arbeitsspeicher. **Verlauf leeren** oder ein Serverneustart entfernt ihn.

Ein Klick auf eine Agentenkarte öffnet die zugehörige Analyse direkt im aktuellen
Fenster. Während der Ausführung zeigt der Balken den Verbrauch des Zeitlimits.
Die Restdauer der Modellantwort ist unbekannt. Erfolgreich abgeschlossene Schritte
werden grün, Fehler rot. Bei einem neuen Versuch gehört die Karte zum jüngsten Lauf.
Unter **Installation & Fehlerhilfe** stehen die Befehle für die Basisinstallation,
den optionalen Browser und die lokale Diagnose.

## Vom Lebenslauf zur Suche

Öffne **Jobsuche**. **Mein Profil** übernimmt aus dem gültigen Kandidatenprofil zuerst
einen Wunschberuf, sonst eine aktuelle Tätigkeit, eine Ausbildung oder eine Kenntnis.
Weitere Berufsbezeichnungen, frühere Arbeitsorte und Kenntnisse lassen sich einzeln auswählen.
Bis zu sechs Kenntnisse starten als Wünsche. Das sind Suchpräferenzen. Änderungen daran
ergänzen keine Bewerbungsbelege. **Allgemein** öffnet eine freie Suche ohne Vorgaben.
Ein bereits angepasstes Suchprofil bleibt erhalten. Bei unveränderten Werkseinstellungen
lädt die Oberfläche den Lebenslaufvorschlag automatisch, sobald er verfügbar ist.

Trenne bis zu fünf Suchbegriffe und bis zu fünf Orte jeweils durch Kommas.
Die Arbeitsagentur berücksichtigt 0 bis 200 km um jeden Ort. Browserportale wie StepStone
verwenden den ersten Ort. Ohne Ortswahl suchen die Portale ohne Ortsvorgabe.
**Als Standard speichern** setzt das Profil auch für die lokale MCP-Brücke. Weitere Suchen
ändern den festen Standard erst beim erneuten Speichern. Ohne festen Standard merkt sich die
App die letzte ausgeführte Suche.

Mit **Firma ausschließen** am Treffer oder unter **Jobsuche → Firmen ausschließen**
sperrst du einen Arbeitgeber für alle Suchprofile und geplanten Suchen. Es zählt der
vollständige Firmenname, unabhängig von Großschreibung und mehrfachen Leerzeichen.
Die Liste bleibt lokal. **Zulassen** hebt die Sperre auf. Bereits gespeicherte Jobs und
Bewerbungen bleiben erhalten. Starte die Suche erneut, um alle Treffer zu aktualisieren.

Die Suche fasst doppelte Links zusammen und unterscheidet Stellen-IDs im Link von
Tracking-Parametern. Ohne Link zählen Titel, Firma und Ort. Bei verschiedenen Portalen
müssen zusätzlich die Beschreibung (mindestens 80 Zeichen) und diese drei Felder
übereinstimmen. **Meine Jobs** behält beim Zusammenführen Kategorie und Quellen bei.

Unter **Suchscore anpassen** verteilst du das Gewicht auf Muss-Begriffe (60), Wünsche (20),
Ort (10) und Arbeitsmodell (10). Die aktiven Gewichte werden auf 100 Punkte umgerechnet.
Bei Begriffen zählt der gefundene Anteil. Für eine leere Liste zählt stattdessen ein
Suchbegriff im Titel voll oder nur im Text und den Kenntnissen zur Hälfte. Ort und Arbeitsmodell
zählen nur bei einer Auswahl. Jeder ausgeschlossene Suchbegriff kostet 30 Punkte, der Mindestwert ist null.
Ein fehlender Suchbegriff, ein fehlendes Muss, ein Ausschluss oder eine zu niedrige bekannte
Gehaltsobergrenze führt unabhängig von den Punkten zu „Prüfen“. Unter **Warum … Punkte?**
siehst du die Rechnung des jeweiligen Suchlaufs. Der Wert bewertet Suchwünsche und
ist kein ATS-Score.

## Einzelne Stelle ohne MCP hinzufügen

Öffne **Jobsuche** oder **Meine Jobs** und wähle **Stelle hinzufügen**.
Füge den öffentlichen Link ein und klicke **Link lesen**. Die App ruft diese Seite
direkt ab, ohne Browseranmeldung oder KI. Sie liest strukturierte Stellenangaben
und sichtbaren Text. Die Vorschau lässt sich vor dem Speichern korrigieren.

Bei Login, Zugriffsschutz oder nachgeladenem Inhalt öffne **Text einfügen oder
Datei hochladen**. Kopiere den Anzeigentext, wähle eine HTML-, TXT- oder
PDF-Datei bis 8 MiB oder nutze **Selbst ausfüllen**. Gescannte PDFs brauchen
eine durchsuchbare Textebene. Der Link bleibt als optionale Quelle erhalten.
Prüfe bei einer Seite mit mehreren Stellen, ob der Text zur gewünschten Stelle passt.

**In Meine Jobs speichern** übernimmt die Anzeige mit dem Suchscore des
gespeicherten Profils. Ausschlüsse und Dublettenprüfung gelten auch hier.
Du kannst anschließend wie bei einem Suchtreffer eine Bewerbung beginnen.

## Dokumentfassungen vergleichen

Nach dem ersten erfolgreichen Fünf-Agenten-Lauf findest du **Version überarbeiten**
in der Bewerbungswerkstatt bzw. im letzten Schritt des Lebenslauf-Studios.
Ab zwei Fassungen derselben Stelle, Identität und Dokumentart kannst du unter
**Versionen vergleichen** links A und rechts B auswählen.

Bei Lebensläufen und Anschreiben im zugehörigen persönlichen Profil startet
die Mitte als Kopie von A. Beide Ansichten verwenden denselben Editor für die
fertigen HTML-Dokumente. Überschriften, Absätze und Listenpunkte lassen sich
einzeln auswählen. Bei Inkognito-Vorschauen bleiben die Originale schreibgeschützt.
Wähle **A ↔ B**, **A ↔ Mitte** oder **Mitte ↔ B**. Durchgestrichene Wörter
stehen nur auf der linken Vergleichsseite, unterstrichene nur auf der rechten.
**Nur Unterschiede** blendet gemeinsame Absätze aus. Die Pfeile kopieren den
Abschnitt in die angegebene Spalte. Klicke in einer beliebigen Spalte auf
Text, um ihn selbst oder mit dem Abschlussagenten zu ändern.

**Mitte speichern** legt einen eigenen, lokal verschlüsselten Entwurf für
dieselbe Auswahl von A und B an. Beim nächsten Öffnen dieses Paars wird er
geladen. Die Änderungen an den Seitenkopien und ungespeicherte Änderungen
in der Mitte verfallen beim Schließen. **Mitte ansehen** und **HTML speichern**
verwenden das Layout von A. Die Prüfungen der Originale gelten nur für diese.
Der Vergleich, das Kopieren und das Speichern laufen lokal ohne KI.

Unter **Layout & Prompt** siehst du die Originale mit ihren ursprünglichen
Aufträgen und die Mitte. **Mitte speichern und verwenden**
übernimmt den aktuellen Entwurf als Vorlage. Bei einer gespeicherten Mitte ist
**Mitte verwenden** automatisch ausgewählt. A und B lassen sich unabhängig
dazunehmen. Für die Originale allein kannst du den Haken bei der Mitte entfernen.
**Mitte ansehen** bleibt als Einzelvorschau im Abschnittsvergleich verfügbar.

Mit **Als PDF speichern** erhältst du das jeweilige Dokument als lokal
erzeugte A4-Datei. Der Zeilen- und Seitenumbruch kann vom HTML abweichen.

Wähle deine Vorlagen und beschreibe deine Änderung.
**Neue Fassung erstellen** startet die fünf Agenten erneut. Die ausgewählten
Texte dienen als Vorlagen. Für die Fakten gelten weiterhin die aktuellen
Profilbelege. Die bisherige Auswahl bleibt als eigenständige Version erhalten.

## Profilanalyse und Zeitlimits

Öffne **Technik & Tests → Profilanalyse** oder **Mein Profil → Profilanalyse**.
Für jedes persönliche Profil speichert die App die letzten 200 Entscheidungen und
Änderungen lokal verschlüsselt. Dazu gehören eigene Suchbegriffe, Antworten,
Korrekturen und Überarbeitungswünsche. Unveränderte KI-Vorschläge und Eingaben in
Zugangsdatenfeldern landen nicht im Lernverlauf. Im Inkognitomodus pausiert die
Profilanalyse. Der Verlauf liefert keine Qualifikationsbelege.

Bei Antwortstil, Dokumentart und Rückfragen wählt die App eine Einstellung vor,
sobald du sie mindestens dreimal und in mehr als der Hälfte der Fälle für dieses
Feld gewählt hast. Unter **Erweiterte Einstellungen** kannst du feste Werte setzen,
die Schwelle und die Länge des Verlaufs ändern oder Texteingaben nur zählen lassen.
Die Analyse zeigt die Häufigkeiten und erlaubt dir, einzelne Einträge, alle Texte
oder den gesamten Verlauf zu löschen.

Unter **Zeitlimits der Agenten** siehst du die Messwerte für die fünf Schritte
der Bewerbung. Die App trennt Profil, Anbieteranbindung, Modell, Denkmodus,
Laufzeitumgebung und Dokumentart. Für jeden Schritt gilt der Median der bis zu
fünf letzten erfolgreichen Ausführungen plus 40 % Reserve als Richtwert, auf die nächste
volle Sekunde aufgerundet. Du kannst zwischen 30 und 50 % wählen. War in den letzten
fünf Versuchen ein Zeitlimit zu kurz, zählt mindestens das höchste erreichte Limit als Basis.

Bei einem Median von 10 Sekunden zeigt die App mit der Standardeinstellung 14 Sekunden
an. Der Schritt hat im Hintergrund weitere 50 % Zeit und läuft bis zu 21 Sekunden.
Erst nach einem Timeout kannst du „Schritt wiederholen“ wählen. Der betroffene Schritt
bekommt dann das Dreifache des ersten Richtwerts, hier 42 Sekunden. Weitere Wiederholungen
bleiben bei diesem Wert. Erfolgreiche Schritte bleiben erhalten, übersprungene Schritte
behalten ihre eigenen Zeitvorgaben. Die festen Höchstwerte der Schritte und das Gesamtbudget
gelten weiterhin. Ohne Messwerte oder bei abgeschalteter Automatik gelten die festen Limits. Die Messwerte stammen
aus den gespeicherten Bewerbungsfällen und bleiben beim Löschen des Lernverlaufs erhalten.

## Einen Abschnitt im Lebenslauf oder Anschreiben ändern

Öffne mit dem persönlichen Profil ein fertiges Dokument unter **Bewerbung**
oder im letzten Schritt des **Lebenslauf-Studios**.
Klicke auf den Text oder auf **Bearbeiten**. Ein eigener Wunsch ist optional.
**Umformulieren** erhält die Aussage, **Neu schreiben** gibt dem Block einen
neuen Aufbau. Ein Stilbutton wie **Kreativ** oder **Kurz und direkt** startet
sofort einen Vorschlag. Beim Wechsel des Stils dient der gespeicherte Abschnitt
als Grundlage. Wenn du bereits selbst am Vorschlag geschrieben hast, verwendet
die App deinen Entwurf. Ein erneuter Klick auf denselben Stil variiert den
Schreibauftrag. Bei gleichem Wortlaut zeigt die App **Keine Änderung** und
behält deinen bisherigen Vorschlag. **Selbst ändern** funktioniert ohne KI.

Nur das Abschlussmodell der ursprünglichen Fassung wird aufgerufen, mit
abgeschaltetem Denkmodus, soweit der Anbieter das unterstützt. Es erhält den
Block, kurze Auszüge der Nachbarblöcke, Stelle und Firma, bis zu fünf passende
Belege sowie deinen Wunsch und gegebenenfalls den gerade bearbeiteten Vorschlag.
Absender und Layout werden lokal eingesetzt.

Mit **Abschnitt übernehmen** speicherst du die Arbeitsfassung lokal verschlüsselt.
**Layout** zeigt das Ergebnis, **HTML speichern** lädt die Arbeitsfassung herunter.
Über **Original** und **Rückgängig** kannst du vergleichen und zurückgehen.
Die ursprünglichen Prüfungen gelten für das Original. Beim Löschen des zugehörigen
Abschlusslaufs wird auch seine Arbeitsfassung entfernt. Ältere Fassungen kannst
du im Versionsvergleich als A oder B auswählen und dort bearbeiten.

### Wann brauche ich die Prüfdaten?

Zum Bearbeiten und Speichern eines Anschreibens kannst du **Erweitert · Vorhandene
Prüfdaten importieren** geschlossen lassen. Der Bereich ist für einen separaten
Prüflauf gedacht. Dort kannst du zwei zusammengehörige Dateien laden oder deren
Inhalte einfügen. `annotated.md` enthält den Text mit Verweisen auf die Belege im
Profil. `iteration.yaml` dokumentiert, welche Fassung die einzelnen Rollen geprüft
haben. Für eine lokale Sprachprüfung allein genügt der Text.

## Eigene Angaben zur Bewerbung

Den **KI-Antwortstil** wählst du vor dem Abgleich in der Jobsuche, in **Meine Jobs**
oder in der Bewerbungswerkstatt aus. **Als Standard** speichert die Auswahl im
persönlichen Profil oder bei Inkognito in diesem Browser. Du kannst sie auch unter **KI einrichten** festlegen. Ohne Auswahl
ist der Ton sachlich. Beim ersten Abgleich liefert die KI Vorschläge für die
offenen Fragen im gewählten Stil. Über die Tasten an der Antwort kannst du
einzelne Texte umformulieren. Dabei erhält der Anbieter die Frage, die Anforderung,
den Entwurf, den Stellentitel und passende freigegebene Belege. Erst **Übernehmen**
macht einen Vorschlag zu deiner Angabe für dieses Dokument. **Alles übernehmen**
übernimmt auch Vorschläge aus eingeklappten Themen. Eigene Antworten, ausgewählte
Profilbelege und bewusst ausgelassene Punkte bleiben erhalten.

Die Werkstatt startet den ersten Abgleich mit dem eingerichteten Anbieter
automatisch. **Nur lokal prüfen** schaltet die Automatik im Browser aus.
Beim KI-Abgleich erhält der Anbieter die Stellenanzeige, dafür freigegebene
Lebenslaufangaben, deine Korrekturen und die ausdrücklich als regelbasiert
gekennzeichnete Voranalyse. Diese findest du unter **Technik & Tests → Laufanalyse**.
Das Modell sieht,
welche Aussagen zur selben Station gehören. Es liefert kurze Bezeichnungen,
Themenbereiche, Belegverweise und Rückfragen als strukturierte Daten.
Dafür ist kein eigener Embedding-Dienst nötig. Die Werkstatt zeigt die Zahl der
offenen Fragen und die drei wichtigsten zuerst. Über **Alle … Fragen anzeigen**
kannst du den Rest ohne neuen KI-Aufruf aufklappen. **Antwort ergänzen** öffnet
das zugehörige Thema und setzt den Cursor ins Eingabefeld.

Die App zeigt zu KI-Zuordnungen die Originalaussage an. Standardmäßig darf nur
diese Aussage verwendet werden. Mit **Beleg ändern** oder **Weglassen** hast du
Vorrang. **Erneut mit KI abgleichen** berücksichtigt in derselben Werkstatt auch
die vorherigen Gruppen, Fragen und Zuordnungen. Ergänze bei Bedarf einen Hinweis
im Feld „Was soll die KI noch einmal prüfen?“. Bei einem Fehler bleibt das bisherige
Ergebnis erhalten. **Lokal neu prüfen** verwirft die KI-Gruppierung. Der automatische
Abgleich lässt sich im Browser für den angezeigten Anbieter ein- und ausschalten.

In der Bewerbungswerkstatt kannst du jedes Thema auf Standard lassen. Für eine abweichende
Bezeichnung wählst du **Steht anders im Lebenslauf** und suchst eine für das Dokument
freigegebene Aussage. Für zusätzliche Erfahrung wählst du **Das kann ich** oder
**Das kann ich teilweise** und beschreibst kurz deine tatsächliche Arbeit. Ohne Eingabe
gilt der Standard. Beim Start speichert die App die Angaben im lokalen Bewerbungsfall.
Sie gelten nur für dieses Dokument und fließen als eigene Angaben oder verknüpfte Belege in
den Abgleich und die Prüfung ein. Die App ändert den Stammlebenslauf dabei nicht.
Zum Entfernen die Auswahl zurücksetzen und den Lauf erneut starten.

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
im lokalen KI-Profil. In der Bewerbungskette stehen für ausgeblendete Begriffe
eindeutige Platzhalter. Die lokale Dokumentvorlage setzt sie im echten Dokument
wieder ein und ergänzt den Absender aus der Identität des Falls. Bei Inkognito
werden keine echten Angaben zurückgesetzt. Der Filter garantiert keine vollständige Anonymisierung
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
Bei aktivierten Rückfragen zeigt der Abschluss **Wartet auf Antworten**.
Die KI schlägt im gewählten Antwortstil Formulierungen vor. Ältere Fragerunden
füllst du mit **Offene Antworten vorschlagen** aus. Du kannst jede Antwort
einzeln umformulieren, bearbeiten, zurücksetzen oder löschen. Mit
**Anschreiben fertigstellen** übernimmt der Abschluss die ausgefüllten
Antworten als Hinweise für dieses Schreiben. Die vorherigen Prüfungen bleiben erhalten.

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
erwartet von ihm Titel, Abschnitte, Absätze und Listen als JSON. Die App erzeugt daraus
lokal mit einer gemeinsamen HTML- und CSS-Vorlage das Dokument `final_html` und zeigt
es in einer isolierten Vorschau an. Für diese Vorschau sind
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

## Portable macOS (experimentell)

Für einen Mac ohne globales Node/Docker: [macOS-Runbook](docs/macos-portable-seatbelt.md), zuerst `bash scripts/macos-portable-check.sh`. Ein vorhandenes Build-Artefakt entpacken und `Job Match and Apply.command` starten. Bei Quellcheckout: `bash scripts/macos-portable-prepare.sh --build` erzeugt die projektlokale verifizierte Node-Laufzeit und baut das Original. Native Claude/Seatbelt bleibt ein explizit zu prüfender, separater Pilot. Claude Code lädt die allgemein gehaltene Anleitung über `CLAUDE.md` → `AGENTS.md`.
