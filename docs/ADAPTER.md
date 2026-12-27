# Adapterbetrieb

## Installation aus GitHub

```bash
iobroker url https://github.com/BarneyTheNeufie/iobroker.familienquiz/archive/refs/tags/v1.3.6.tar.gz
iobroker add familienquiz --enabled
```

Die Tag-Archiv-URL vermeidet den npm-Hinweis für Git-Abhängigkeiten. Sie ersetzt jedoch keine Integritätsprüfung über eine Paketregistrierung.

Danach ist die Instanz `familienquiz.0` angelegt. Port, Bind-Adresse, angezeigte IP und optionale Themen werden in der Instanzkonfiguration gesetzt. Zum Übernehmen geänderter Adaptereinstellungen die Instanz neu starten.

## Start und Stop des Webservers

Der Adapterprozess kann dauerhaft laufen, der Quiz-Webserver startet dagegen standardmäßig **nicht**. Der beschreibbare Datenpunkt `familienquiz.0.control.enabled` schaltet den Listener:

| Wert | Wirkung |
|---|---|
| `true` | HTTP-/REST-Server wird gestartet; `info.connection` wird wahr |
| `false` | HTTP-Server wird geschlossen; Port wird freigegeben; `info.connection` wird falsch |

Beim Adapterstart und beim Entladen wird `control.enabled` auf `false` gesetzt. Ein Portkonflikt wird im ioBroker-Log als Fehler gemeldet und der Schalter zurückgesetzt.

## Weitere Datenpunkte

| Datenpunkt | Typ | Bedeutung |
|---|---|---|
| `familienquiz.0.info.connection` | Boolean, read-only | REST-Webserver läuft |
| `familienquiz.0.info.url` | String, read-only | URL der Hauptseite, leer wenn ausgeschaltet |
| `familienquiz.0.control.enabled` | Boolean | Webserver ein-/ausschalten |

## Weboberfläche und Rechte

- Hauptseite `/`: Anzeige von Lobby, Quizfrage, Auswertung und Rangliste. Sie stellt keine Spielsteuerung bereit.
- Spielerseite `/play`: Spieler antworten und stimmen über Freitextantworten ab.
- Moderator: Der erste Spieler, der vor einer Runde auf „Moderator werden“ tippt, erhält exklusiv die Steuerung für die Runde. Die Rolle umfasst Start, Optionen, Brettauswahl, Auswertung, nächste Frage und Abbruch.
- Am Rundenende oder bei Abbruch wird die Rolle freigegeben; für die nächste Runde wird sie neu übernommen.
- Spielaktionen im REST-Endpunkt werden serverseitig auf den aktuellen Moderator begrenzt. Antworten und Abstimmungen bleiben allen Spielern erlaubt.
- REST verwendet kein zusätzliches Token; den Dienst daher nur im vorgesehenen privaten LAN betreiben.

## Browser-REST

Die Seiten pollen `GET /api/state` einmal pro Sekunde. Schreibaktionen verwenden `POST /api/action/{event}`. Die REST-Antworten enthalten JSON; die Seite zeigt Server- und Validierungsfehler an. Weitere Leseendpunkte sind `/api/version`, `/api/pool`, `/api/stats` und `/api/stats/export.csv`.

## Instanzdaten und Backups

Der Adapter nutzt `@iobroker/adapter-core` und speichert veränderliche Dateien unter dem Instanzdatenordner, üblicherweise:

```text
/opt/iobroker/iobroker-data/familienquiz.0/
```

Darin liegen Fragen (`questions.json`), Fragenpakete (werden in dieselbe Fragenliste integriert), verwendete IDs, Statistiken und `media/audio`. Diesen Ordner zusammen mit der ioBroker-Konfiguration sichern.

## Entwicklung und Qualitätssicherung

```bash
npm ci
npm test
npm run validate
```

Der Integrationstest verwendet einen zufälligen lokalen HTTP-Port und ein temporäres Datenverzeichnis. Er verändert keine ioBroker-Instanz.
