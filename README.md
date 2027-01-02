# Family Quiz for ioBroker

[🇩🇪 Deutsche Version (README_de.md)](README_de.md)

A local multiplayer quiz for a main screen (TV/monitor) and smartphones. The browser interfaces exclusively use a REST API with one-second polling. No cloud connection is required.

## Installation

In your ioBroker directory:

```bash
iobroker url iobroker.familyquiz
iobroker add familyquiz
```

Open the instance `familyquiz.0` in the ioBroker Admin UI. It starts **without the web server** by default. Set the state `familyquiz.0.control.enabled` to `true` when you want to use the quiz (or enable it directly in the instance settings). Set it to `false` to stop the HTTP listener and release the port.

The default port is `8096` (also when started standalone via `npm start`).

When the web server is running:

- Main screen (TV): `http://<ioBroker-IP>:8096/`
- Smartphones: `http://<ioBroker-IP>:8096/play`

The adapter instance also exposes the quiz URL and connection status in `familyquiz.0.info.url` and `familyquiz.0.info.connection`.

A detailed guide (in German) covering installation, gameplay, and question imports can be found in the [Quiz Guide](docs/QUIZ-ANLEITUNG.md).

## Gameplay and Moderator

All players enter their name on their smartphone first. Then one person takes over the moderation by clicking **"Ich übernehme die Moderation"**. Player slots and game options are only shown on this phone, allowing the moderator to start and control the quiz. Categories are enabled or disabled in the adapter settings before the start; questions and difficulty levels are then drawn randomly. All other phones can answer and vote normally. The main screen is display-only without game controls.

After the end or cancellation of a round, the moderator role is released and must be claimed again for the next round.

If a previous round is still open or stuck, players can use the **"Quiz beenden & neue Session starten"** button on the summary screen or on the join screen to cleanly reset the session back to the lobby.

The question pool counter showing available and already played questions is displayed on both the main screen and the smartphone start page before joining.

## Categories

Under the settings of `familyquiz.0`, you can select which categories are included in the quiz pool. The selection is optional: if empty or missing, the adapter uses all available categories. Changes take effect on the next start of the quiz web server or adapter restart.

## Additional Question Packs

The repository and npm package include an optional bonus pack with 500 questions in the `Fragenpack/` directory (`familienquiz_zusatzpaket_500...json`). It is not loaded automatically and can be imported manually via the lobby.

The instance settings also contain a copyable prompt for an AI model. Specify the desired number of questions and categories. The prompt requires **strictly** an exportable JSON file matching `question-pack.schema.json`, without markdown fences or extra text. See `data/question-pack.example.json` for an example.

In the ioBroker instance settings under **"Questions"**, the import link leads to the page with instructions and file selection. Alternatively, select **"Fragenpaket"** in the main screen lobby and open the generated JSON file. The import:

- validates schema, category, difficulty, points, answer, and source URL,
- requires exactly four unique options including the correct answer for multiple-choice questions,
- appends to the existing question pool without deleting old questions and skips duplicate IDs or question texts,
- is only possible in the lobby.

## Data and Audio

Questions, packs, played IDs, statistics, and audio configuration are stored in the ioBroker instance data directory `iobroker-data/familyquiz.0`. Audio files belong in `media/audio` inside this folder and are described in `audio_tracks.json`.

## Local Development and Tests

```bash
npm install
npm test
python3 scripts/validate_questions.py
```

## REST API

- `GET /api/version`
- `GET /api/state?role=host`
- `GET /api/state?role=player&playerId=<id>&clientId=<browser-id>`
- `POST /api/action/<event>` with JSON `{ "role": "player", "clientId": "...", "playerId": "...", "payload": ... }`
- `POST /api/questions/import` with a question pack
- `GET /api/pool`, statistics endpoints, and CSV export

The interface is designed for a private home network without additional access tokens. Game control actions are only accepted from the current moderator player.

More details: [Adapter Operation](docs/ADAPTER.md) and [Question Packs](docs/FRAGENPAKETE.md).

## Logo and License

Family Quiz uses the provided logo as the instance icon and in the browser interfaces. The adapter code is licensed under the MIT License; the logo is brand/copyright material and is not released for arbitrary reuse under the MIT license.

## Changelog

### 1.4.1 (2027-01-02)
- (BarneyTheNeufie) Made import link in `jsonConfig.json` dynamic
- (BarneyTheNeufie) Added `author`, `repository` and Changelog for ioBroker Latest repository compliance
- (BarneyTheNeufie) Synchronized adapter version and added ioBroker package and integration tests to GitHub Actions

### 1.4.0 (2027-01-01)
- (BarneyTheNeufie) Rebranded adapter and npm package to `iobroker.familyquiz`
- (BarneyTheNeufie) Fixed `onStateChange` check for `${this.namespace}.control.enabled`
- (BarneyTheNeufie) Removed hardcoded IP and added dynamic IP detection for `info.url`
- (BarneyTheNeufie) Changed `io-package.json` type to `misc-data`
- (BarneyTheNeufie) Added session reset buttons on mobile join and summary screens
- (BarneyTheNeufie) Included `Fragenpack/` (500-question bonus pack) and `README_de.md` in npm package