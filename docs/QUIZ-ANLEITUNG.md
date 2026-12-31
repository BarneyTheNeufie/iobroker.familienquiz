# Familienquiz: Anleitung und Geschichte

Das Familienquiz bringt alle an einem Bildschirm zusammen und lässt jede Person bequem am eigenen Smartphone mitspielen. Der Hauptbildschirm zeigt die Fragen, den Punktestand und den Fragenpool. Die Spielsteuerung übernimmt eine Moderatorin oder ein Moderator am Handy.

## Wie das Familienquiz entstanden ist

Wie jedes Jahr saßen wir über die Weihnachtstage als Familie zusammen und wollten ein Quiz spielen. Oft hatten wir dafür ein Quizvideo auf YouTube ausgesucht. Dabei passten die Themen nicht immer für alle am Tisch, oder das Video lief zu schnell: Jemand war noch beim Lesen, während die nächste Frage schon weiterging. Anhalten und zurückspulen störte den gemeinsamen Spielfluss.

Deshalb haben wir uns hingesetzt und ein eigenes Familienquiz entwickelt: mit selbst wählbaren Themen, einer angenehmen Spielgeschwindigkeit und einer Steuerung, die direkt auf dem Handy liegt. So können wir gemeinsam spielen und die Fragen an unseren Abend anpassen. Jetzt möchten wir das Quiz auch mit anderen teilen.

## Installation und erster Start

Das Familienquiz wird als ioBroker-Adapter installiert. Für die Installation aus GitHub wird im ioBroker-Terminal ausgeführt:

```bash
iobroker url https://github.com/BarneyTheNeufie/iobroker.familienquiz/archive/refs/tags/v1.3.6.tar.gz
iobroker add familienquiz --enabled
```

Danach:

1. Öffne in ioBroker die Instanz `familienquiz.0`.
2. Schalte in ioBroker unter **Objekte** den Datenpunkt `familienquiz.0.control.enabled` auf `true`. Damit wird das Quiz gestartet.
3. Öffne auf dem Fernseher oder dem großen Bildschirm die Hauptseite:
   `http://<ioBroker-IP>:8096/`
4. Die Spielerseite für Smartphones lautet:
   `http://<ioBroker-IP>:8096/play`

Alle Geräte müssen die Adresse des ioBroker-Servers im selben Heimnetz erreichen können. Auf dem Hauptbildschirm wird außerdem ein QR-Code angezeigt, der direkt zur Spielerseite führt.

Zum Abschalten des Quiz wird `familienquiz.0.control.enabled` wieder auf `false` gesetzt.

## Eine Runde starten

![Hauptbildschirm mit Fragenpool und angemeldeten Spielern](./screenshots/01-hauptbildschirm-lobby.png)

1. Jede mitspielende Person öffnet die Spielerseite, trägt einen Namen ein und tippt auf **Beitreten**. Alternativ kann der QR-Code auf dem Hauptbildschirm gescannt werden.
2. Wartet, bis alle Mitspielenden angemeldet sind. Danach übernimmt genau eine Person auf ihrem Handy mit **Ich übernehme die Moderation** die Spielleitung.
3. Die Moderatorin oder der Moderator legt die Anzahl der Spielerplätze, die Fragenzahl der Runde und den Fragetyp fest. Zur Auswahl stehen gemischte Fragen, nur Multiple Choice oder nur Freitext. Lokale Audiofragen können bei Bedarf ein- oder ausgeschaltet werden.
4. Wähle am Hauptbildschirm unter **Themengebiete & Audio anpassen** die gewünschten Themen an oder ab.
5. Mit **Spiel starten** beginnt die Runde. Die im Feld **Fragen pro Runde** eingestellte Zahl bestimmt die Rundengröße. Fragen werden zufällig aus den verfügbaren Themen gezogen.

Die Themen werden nur ein- oder ausgeschaltet. Es gibt keine Kategorienauswahl für jede einzelne Frage: Das Quiz zieht die Fragen in zufälliger Reihenfolge aus den aktivierten Themen.

![Moderatorsteuerung auf dem Smartphone](./screenshots/02-moderator-steuerung.png)

## So läuft das Spiel

- Die aktuelle Frage erscheint auf dem Hauptbildschirm. Die Mitspielenden geben ihre Antworten auf den eigenen Handys ein.
- Bei Multiple-Choice-Fragen wird eine der Antwortmöglichkeiten ausgewählt. Bei Freitextfragen wird die Antwort eingetippt; **Weiß ich nicht** ist ebenfalls möglich.
- Eindeutig richtige Antworten werden automatisch gewertet. Wenn eine Freitextantwort nicht automatisch als richtig erkannt wird, stimmen die Mitspielenden gemeinsam ab. Punkte für eine solche Antwort gibt es nur bei einstimmiger Zustimmung.
- Die Frage zeigt ihre Punktzahl entsprechend der Schwierigkeit an. Der Punktestand wird während der Runde aktualisiert.
- Nach der eingestellten Zahl an Fragen erscheint der Endstand. Für eine weitere Runde muss eine Person erneut die Moderation übernehmen.

Der Hauptbildschirm zeigt den Fragenpool auch während der Lobby an:

- **Gesamt**: alle Fragen im Katalog.
- **Aus der Auswahl verfügbar**: Fragen in den ausgewählten Themen, die noch nicht gespielt wurden.
- **Gespielt**: bereits verwendete Fragen aus der aktuellen Auswahl.

Damit ist früh erkennbar, wann der verfügbare Vorrat kleiner wird und ein neues Fragenpaket sinnvoll ist.

Im gezeigten aktuellen Stand umfasst der Katalog **206 Fragen**: **193 verfügbar**, **13 gespielt**. Diese Zahlen ändern sich mit dem Spielverlauf und nach jedem erfolgreichen Import; maßgeblich ist immer der live angezeigte Zähler.

## Neue Fragen erstellen und einspielen

### Fragenpaket vorbereiten

In den Einstellungen der Instanz gibt es den Tab **Fragenpakete** mit einem Prompt zum Erstellen neuer Fragen. Kopiere den Prompt, ergänze die gewünschte Anzahl und Themen und lass daraus eine JSON-Datei erstellen. Die Datei muss reines JSON enthalten, ohne Markdown-Codezaun oder zusätzlichen Erklärungstext. Prüfe Fragen und Quellen vor dem Import.

Jedes Paket hat die Form `{"schemaVersion":1,"questions":[...]}`. Eine Frage benötigt:

- eine eindeutige ID aus Buchstaben, Ziffern, `_` oder `-` (höchstens 80 Zeichen),
- einen Themenbereich, der im Quiz vorhanden ist,
- Schwierigkeit `leicht`, `mittel`, `schwer` oder `experte` und dazu passend 100, 200, 300 oder 400 Punkte,
- den Typ `mc` (Multiple Choice) oder `text` (Freitext),
- Frage, richtige Antwort und `accepted_answers` mit der richtigen Antwort,
- eine Erklärung (darf leer sein), eine Quelle und eine gültige HTTP(S)-Quellen-URL.

Eine Multiple-Choice-Frage braucht genau vier unterschiedliche Optionen, darunter die richtige Antwort. Eine Freitextfrage hat kein `options`-Feld. Ein Beispiel und das vollständige Schema liegen in [`data/question-pack.example.json`](../data/question-pack.example.json) und [`question-pack.schema.json`](../question-pack.schema.json).

### JSON-Datei importieren

![Hinweise zum Fragenpaket-Import](./screenshots/03-fragenpaket-import.png)

1. Stelle sicher, dass das Quiz in der Lobby ist. Während einer laufenden Runde ist der Import nicht möglich.
2. Wähle auf dem Hauptbildschirm **Fragenpaket**.
3. Tippe auf **JSON-Datei auswählen** und öffne das gespeicherte Fragenpaket.
4. Lies die Rückmeldung zum Import. Ungültige Pakete werden abgelehnt; doppelte IDs und bereits vorhandene Fragetexte werden übersprungen.

Der Import ergänzt den vorhandenen Fragenbestand. Alte Fragen werden nicht gelöscht oder ersetzt. Die Fragen werden in den Daten der Quiz-Instanz gespeichert, üblicherweise unter `iobroker-data/familienquiz.0/questions.json`. Gespielte Fragen und Langzeitstatistiken werden getrennt gespeichert. Ein neues Paket muss daher nicht zusammen mit den alten Fragen erneut erstellt werden.

## Fragenpakete und Spielstand sichern

Für eine Sicherung sollten die Daten der Quiz-Instanz mitgesichert werden. Darin liegen der Fragenkatalog, die Markierungen gespielter Fragen und die Langzeitstatistik. Das Einspielen eines neuen Fragenpakets ersetzt diese Daten nicht; der Katalog wird um gültige, bisher nicht vorhandene Fragen erweitert.
