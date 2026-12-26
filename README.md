# Tapeyard

An original recording studio that runs in the browser. Projects and audio stay on your device;
there is no server and no account.

Working now (stages 1 to 3): import audio files, record from a microphone in time with a
metronome and other tracks, arrange clips with undo, change tempo, and have the project saved
automatically. Mixing, export, drums and synth come in later stages. See `docs/superpowers/specs/2026-12-26-studio-design.md`.

## Run it

Needs Node 22.12 or newer (`.nvmrc` names the version used here).

```bash
npm install
npm run dev
```

Open the address it prints in desktop Chrome, Edge or Chromium.

## Record

Wear headphones. Press Record or R; after a one-bar count-in, play along. To choose a microphone, or to
line takes up with the beat on your equipment, open Input settings and use Check timing.

Audio is stored uncompressed: about 12 MB a minute for a recording, 23 MB a minute for stereo files.
If the browser closes during a take, reopen Tapeyard and the take is put back.

## Edit

- Drag a clip to move it, also onto another track. Drag an edge to trim it. Hold Alt to ignore Snap.
- Click the ruler to place the playhead, then press S to split the selected clip there.
- Ctrl+D duplicates, Delete deletes, and the arrow keys move the selected clip.
- Ctrl+Z undoes and Ctrl+Shift+Z redoes, until the page is closed.

Editing never changes the audio itself. Where clips overlap, the one edited last is heard. Audio clips
are not stretched, so settle the tempo before splitting them.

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
- `src/storage`: saved projects (IndexedDB) audio and waveforms (private file system), and unfinished takes
- `src/app`: connects those to the interface
- `src/ui`: what you see
