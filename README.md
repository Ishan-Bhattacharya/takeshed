# Takeshed

A music studio that runs in your browser. Record, make beats and tunes, arrange, mix, and export a finished song. There
is no account and no server: everything stays on your computer.

**[Try it in your browser](https://ishan-bhattacharya.github.io/takeshed/)**

![The studio with six tracks of the demo song](docs/screenshots/studio.png)

- **Record** from a microphone, in time with a metronome and your other tracks. If the browser crashes, the take is
  still there.
- **Drums and synth** with a step grid and a piano roll. Every sound is computed by Takeshed, so there are no samples.
- **Arrange** by dragging, trimming, splitting and repeating clips, with undo for everything.
- **Mix** with volume, pan, EQ, compressor, echo and reverb, even while recording.
- **Export** a WAV that sounds the same as what you heard.
- **Share** a project as one file, with all of its audio.

New here? Press **Open the demo song** on the empty page and look around.

## Your work stays with you

Projects are kept inside this browser, on this computer. Clearing the browser's data for the site deletes them. To keep a
copy, or to move to another computer, use **Projects > Save as a file**, and check that the file is there before
deleting anything. Any archive program can open such a file, and your recordings are inside as ordinary WAV files.

## Browsers

| Browser | |
|---|---|
| Chrome, Edge, Chromium | Works, tested on every change |
| Firefox | Works, tested on every change. Doesn't reliably say how late its sound is, so use Check timing before recording. Exports at most 30 minutes of recorded or imported audio, added up over all tracks. |
| Safari | Not tested. Reports are welcome. |
| Phones and tablets | The layout fits, and fingers work: swipe to scroll, tap to select, then drag to move. Tested only with a simulated touch screen, so reports are welcome. |

## Run it yourself

You need [Node](https://nodejs.org) 22.12 or newer.

```bash
npm install
npm run dev
```

Then open the address it prints. To put it on your own site, run `npm run build` and serve the `dist` folder over https.
It works at any address, and needs nothing but a server for plain files.

## How to use it

![A drum pattern open in the step grid](docs/screenshots/drums.png)

![A melody open in the piano roll](docs/screenshots/piano-roll.png)

### Record

Wear headphones. Press Record or R; after a one-bar count-in, play along. To choose a microphone, or to
line takes up with the beat on your equipment, open Input settings and use Check timing.

Audio is stored uncompressed: about 12 MB a minute for a recording, 23 MB a minute for stereo files.
If the browser closes during a take, reopen the project and the take is put back.

### Edit

- Drag a clip to move it, also onto another track. Drag an edge to trim it. Hold Alt to ignore Snap.
- Click the ruler to place the playhead, then press S to split the selected clip there.
- Ctrl+D duplicates, Delete deletes, and the arrow keys move the selected clip.
- Ctrl+Z undoes and Ctrl+Shift+Z redoes, until the page is closed.

Editing never changes the audio itself. Where clips overlap, the one edited last is heard. Audio clips
are not stretched, so settle the tempo before splitting them.

### Instruments

Add track offers Audio, Drums and Synth. A new drum or synth track comes with a one-bar clip, and Notes opens
its editor. Double-click the track's lane, or press New clip, to add more.

- A clip repeats its pattern: drag its right edge to make a one-bar beat last eight. Editing the pattern changes
  every repeat. Copies made with Duplicate or Split are independent.
- **Drums:** click steps, or drag across them. Shift+click accents. Click a sound's name to hear it.
- **Synth:** click to add a note and drag to set its length. Drag a note to move it, or its right edge to change
  its length. Double-click removes it. Shift+click or Shift+drag selects several, and Ctrl+A all of them.
- **With the keyboard:** arrows move and Enter adds. In the drum grid Shift+Enter accents. In the piano roll,
  square brackets, or Alt with the side arrows, change a selected note's length.
- **Play with keyboard** turns the letters into the instrument, to try out ideas. What you play is not recorded.

Changes are heard while the song plays, without a gap.

### Mix

- Every track has Mute, Solo and volume beside its name. Mixer adds pan, level meters and Master.
- Effects shows EQ, compressor, echo and reverb for the selected track. Reverb length is shared by all tracks.
- Double-click a slider to reset it. Mixing also works while recording, and never changes the audio itself.
- If Master says Too loud, turn it down.

### Export

Export saves what you hear, without the metronome, as a 16-bit stereo WAV at 44.1 kHz. Muted tracks are left
out, and the file runs on until echoes and reverb have faded.

## Help out

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, test and report a bug. [docs/design.md](docs/design.md)
explains how Takeshed works and why.

## Licence

[MIT](LICENSE). Music you make with Takeshed is entirely yours.
