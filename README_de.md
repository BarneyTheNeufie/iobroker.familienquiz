# Familienquiz für ioBroker

[🇬🇧 English Version (README.md)](README.md)

Ein lokales Mehrspieler-Quiz für Hauptbildschirm und Smartphones. Die Browserseiten verwenden ausschließlich eine REST-API mit Aktualisierung im Sekundentakt. Es wird keine Cloud-Verbindung benötigt.

## Adapter installieren

Im ioBroker-Verzeichnis:

```bash
iobroker url iobroker.familyquiz
iobroker add familyquiz
```

In der ioBroker-Adminoberfläche die Instanz `familyquiz.0` öffnen. Sie startet zunächst **ohne Webserver**. Schalte den Datenpunkt `familyquiz.0.control.enabled` auf `true` (oder aktiviere den Webserver direkt in den Instanzeinstellungen), wenn du das Quiz verwenden möchtest. Zum Abschalten auf `false` setzen; der HTTP-Listener wird geschlossen und der Port freigegeben.

Der Standardport ist `8096` (auch beim eigenständigen Start mit `npm start`).

Wenn der Webserver eingeschaltet ist:

- Hauptbildschirm: `http://<ioBroker-IP>:8096/`
- Smartphones: `http://<ioBroker-IP>:8096/play`

Eine ausführliche Anleitung mit Installation, Spielablauf und Fragenimport steht in der [Quiz-Anleitung](docs/QUIZ-ANLEITUNG.md).

Die Adapterinstanz zeigt die Quiz-URL und den Laufzustand zusätzlich in `familyquiz.0.info.url` und `familyquiz.0.info.connection`.

## Spielablauf und Moderator

Alle Spieler geben zuerst auf dem Handy ihren Namen ein. Danach übernimmt genau eine Person durch **„Ich übernehme die Moderation“** die Moderation. Erst auf diesem Handy werden Spielerplätze und Spieloptionen eingeblendet; der Moderator kann das Quiz anschließend starten und steuern. Die Kategorien werden vor dem Start ein- oder ausgeschaltet; Fragen und Schwierigkeitsstufen werden danach zufällig gezogen. Die übrigen Handys können normal antworten und abstimmen. Der Hauptbildschirm ist eine Anzeige ohne Spielsteuerung.

Nach Ende oder Abbruch der Runde wird die Moderatorrolle freigegeben. Für die nächste Runde muss sie erneut übernommen werden.

Falls noch eine alte oder fertige Runde offen ist, können Spieler über den Button **„Quiz beenden & neue Session starten“** (im Endstand oder auf dem Anmeldebildschirm) alle Teilnehmer sauber in eine neue Lobby zurücksetzen.

Der Fragenpool-Zähler mit verfügbaren und bereits gespielten Fragen steht sowohl auf dem Hauptbildschirm als auch auf der Handy-Startseite, bevor ein Spieler beitritt.

## Themenbereiche

Unter den Einstellungen von `familyquiz.0` können Themen ausgewählt werden, die im Quizpool berücksichtigt werden. Die Auswahl ist optional: bei leerer oder fehlender Auswahl verwendet der Adapter alle verfügbaren Themen. Änderungen werden beim nächsten Start der Quiz-Webseite bzw. beim Neustart der Adapterinstanz übernommen.

## Zusätzliche Fragenpakete

Im Ordner `Fragenpack/` befindet sich ein optionales Zusatzpaket mit 500 Fragen (`familienquiz_zusatzpaket_500...json`), das über die Lobby (**„Fragenpaket“** → **JSON-Datei auswählen**) importiert werden kann.

Die Instanzeinstellungen enthalten außerdem einen kopierbaren Prompt für ein KI-Modell. Ergänze darin die gewünschte Anzahl und gewünschte Themen. Der Prompt verlangt **ausschließlich** eine exportierbare JSON-Datei nach `question-pack.schema.json`, ohne Markdown-Zaun oder Begleittext. Das Beispiel `data/question-pack.example.json` zeigt ein Paket.

In den ioBroker-Instanzeinstellungen unter **„Fragen“** führt der Import-Link direkt zu einer Seite mit Anleitung und Dateiauswahl. Alternativ in der Lobby des Hauptbildschirms **„Fragenpaket“** wählen und die erzeugte JSON-Datei öffnen. Der Import:

- prüft Schema, Themenbereich, Schwierigkeit, Punkte, Antwort und Quellen-URL,
- verlangt bei Multiple-Choice genau vier eindeutige Optionen mit richtiger Antwort,
- ergänzt den vorhandenen Fragenbestand, löscht keine alten Fragen und überspringt doppelte IDs oder Fragetexte,
- ist nur in der Lobby möglich.

Das Paket wird im Datenverzeichnis dieser Adapterinstanz gespeichert. Gespielte Fragen und Statistiken bleiben getrennt von anderen Quizinstallationen.

## Daten und Audio

Fragen, Pakete, gespielte IDs, Statistiken und Audio-Konfiguration werden im ioBroker-Instanzdatenordner `iobroker-data/familyquiz.0` gespeichert. Audiodateien gehören nach `media/audio` innerhalb dieses Ordners und werden in `audio_tracks.json` beschrieben.

## Lokale Entwicklung und Tests

```bash
npm install
npm test
python3 scripts/validate_questions.py
```

Der REST-Integrationstest deckt Beitritt, Moderatorrechte, Spielerplatzeinstellung, erste Frage und Fragenpaket-Import ab.

## REST-API

- `GET /api/version`
- `GET /api/state?role=host`
- `GET /api/state?role=player&playerId=<id>&clientId=<browser-id>`
- `POST /api/action/<event>` mit JSON `{ "role": "player", "clientId": "...", "playerId": "...", "payload": ... }`
- `POST /api/questions/import` mit einem Fragenpaket
- `GET /api/pool`, Statistik-Endpunkte und CSV-Export

Die Schnittstelle ist für ein privates Heimnetz vorgesehen. Es wird kein zusätzlicher Zugriffstoken eingerichtet. Der REST-Endpunkt akzeptiert Spielsteuerung nur vom aktuellen Moderator-Spieler.

Weitere Details: [Adapterbetrieb](docs/ADAPTER.md) und [Fragenpakete](docs/FRAGENPAKETE.md).

## Logo und Lizenz

Das Familienquiz verwendet das bereitgestellte ioBroker-Familienquiz-Logo als Instanzsymbol und in den Browseroberflächen. Der Adaptercode wird unter MIT lizenziert; das Logo ist Marken-/Urheberrechtsmaterial und wird durch die MIT-Lizenz nicht zur beliebigen Weiterverwendung freigegeben.

## Changelog

### 1.4.1 (2027-01-02)
- (BarneyTheNeufie) Import-Link in `jsonConfig.json` dynamisch gemacht
- (BarneyTheNeufie) `author`, `repository` und Changelog für das ioBroker Latest-Repository ergänzt
- (BarneyTheNeufie) Adapterversion synchronisiert und ioBroker-Paket- sowie Integrationstests in GitHub Actions ergänzt

### 1.4.0 (2027-01-01)
- (BarneyTheNeufie) Adapter und npm-Paket in `iobroker.familyquiz` umbenannt
- (BarneyTheNeufie) Prüfung in `onStateChange` auf `${this.namespace}.control.enabled` korrigiert
- (BarneyTheNeufie) Feste IP entfernt und dynamische IP-Erkennung für `info.url` ergänzt
- (BarneyTheNeufie) Typ in `io-package.json` auf `misc-data` umgestellt
- (BarneyTheNeufie) Buttons zum Beenden/Zurücksetzen einer Session auf der Handy-Anmelde- und Endstandseite hinzugefügt
- (BarneyTheNeufie) Ordner `Fragenpack/` (500-Fragen-Zusatzpaket) und `README_de.md` in das npm-Paket aufgenommen