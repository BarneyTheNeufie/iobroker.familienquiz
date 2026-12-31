# Zusätzliche Fragenpakete

## Prompt verwenden

1. In ioBroker `familienquiz.0` die Einstellungen öffnen und den Tab **Fragenpakete** auswählen.
2. Den Prompt kopieren.
3. Gewünschte Themen und Anzahl vor dem Prompt ergänzen und in ein KI-Modell einfügen.
4. Die Antwort muss eine Datei mit reinem JSON sein. Keine Code-Fences und kein erklärender Begleittext.
5. In der Quiz-Lobby **Fragenpaket** öffnen und die JSON-Datei auswählen.

Der Prompt verlangt die exportierbare Form `{"schemaVersion":1,"questions":[...]}`. `question-pack.schema.json` ist das verbindliche Schema; `data/question-pack.example.json` ist ein Beispieldatensatz.

## Fragenobjekt

Pflichtfelder:

- `id`: eindeutige ID, höchstens 80 ASCII-Zeichen aus Buchstaben, Ziffern, `_` und `-`
- `category`: vorhandener Themenbereich
- `difficulty`: `leicht`, `mittel`, `schwer` oder `experte`
- `points`: passend zur Schwierigkeit `100`, `200`, `300` oder `400`
- `type`: `mc` oder `text`
- `question`, `answer`
- `accepted_answers`: nicht leeres Array mit der richtigen Antwort und akzeptierten Varianten
- `source`, `source_url` mit HTTP(S)-URL
- `explanation` (darf leer sein)
- bei `mc`: genau vier unterschiedliche `options`, darunter die richtige Antwort
- bei `text`: kein `options`-Feld

## Importverhalten

Der Import wird nur in der Lobby angenommen. Der Adapter prüft das ganze Paket, bevor er es speichert. Fragen mit einer bereits vorhandenen ID oder einem bereits vorhandenen Fragetext werden übersprungen; keine bestehende Frage wird still überschrieben. Eine ungültige neue Frage lehnt das Paket ab, statt einen Teilerfolg zu speichern. Nach erfolgreichem Import wird der Pool neu geladen und die zusätzlichen Fragen können im Quiz verwendet werden.

Ein Paket darf in Teilen importiert werden, solange es jeweils die Paketwurzel mit `schemaVersion` und einem nicht leeren `questions`-Array enthält. Eine fehlerhafte Frage führt zur Ablehnung des Pakets, nicht zu einem Teilerfolg.
