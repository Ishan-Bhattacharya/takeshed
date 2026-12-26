# Tapeyard

An original recording studio that runs in the browser. Projects and audio stay on your device;
there is no server and no account.

Working now (stage 1): import audio files, play them with a metronome, change tempo, and have
the project saved automatically. Recording, clip editing, mixing, export, drums and synth come
in later stages. See `docs/superpowers/specs/2026-12-26-studio-design.md`.

## Run it

Needs Node 22.12 or newer (`.nvmrc` names the version used here).

```bash
npm install
npm run dev
```

Open the address it prints in desktop Chrome, Edge or Chromium.

## Check it

```bash
npm test                          # model, engine, storage and import
npx playwright install chromium   # once
npm run e2e                       # the real page in a browser
npm run build                     # type check and production build
```

## Layout

- `src/model`: project data and edits; no audio or interface code
- `src/engine`: works out what should sound and schedules it
- `src/storage`: saved projects (IndexedDB) and audio files (private file system)
- `src/app`: connects those to the interface
- `src/ui`: what you see
