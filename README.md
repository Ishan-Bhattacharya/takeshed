# Tapeyard

An original recording studio that runs in the browser. Projects and audio stay on your device;
there is no server and no account.

Working now (stages 1 to 5): import audio files, record from a microphone in time with a
metronome and other tracks, make beats and tunes with built-in drums and synth, arrange clips with undo,
mix with effects, export a WAV, change tempo, and have the project saved automatically.
See `docs/superpowers/specs/2026-12-26-studio-design.md`.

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

## Instruments

Add track offers Audio, Drums and Synth. A new drum or synth track comes with a one-bar clip, and Notes opens
its editor. Double-click the track's lane, or press New clip, to add more.

- A clip repeats its pattern: drag its right edge to make a one-bar beat last eight. Editing the pattern changes
  every repeat. Copies made with Duplicate or Split are independent.
- **Drums:** click steps, or drag across them. Shift+click accents. Click a sound's name to hear it.
- **Synth:** click to add a note and drag to set its length. Drag a note to move it, or its right edge to change
  its length. Double-click removes it. Shift+click or Shift+drag selects several, and Ctrl+A all of them.
- **With the keyboard:** arrows move and Enter adds. In the drum grid Shift+Enter accents. In the piano roll,
  square brackets change a selected note's length.
- **Play with keyboard** turns the letters into the instrument, to try out ideas. What you play is not recorded.

Changes are heard while the song plays, without a gap. All sounds are computed by Tapeyard; there are no samples.

## Mix

- Every track has Mute, Solo and volume beside its name. Mixer adds pan, level meters and Master.
- Effects shows EQ, compressor, echo and reverb for the selected track. Reverb length is shared by all tracks.
- Double-click a slider to reset it. Mixing also works while recording, and never changes the audio itself.
- If Master says Too loud, turn it down.

Projects saved by this version can't be opened by earlier ones.

## Export

Export saves what you hear, without the metronome, as a 16-bit stereo WAV at 44.1 kHz. Muted tracks are left
out, and the file runs on until echoes and reverb have faded.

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

## Licence

[MIT](LICENSE)
