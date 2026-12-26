# Design

Why Takeshed is the way it is. For how to work on it, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Intent

An original recording studio that runs in the browser. Someone opens a page, records or programs a few tracks,
mixes them, and leaves with a finished WAV.

The features are the ones recording programs have in common. The name, layout, look, code, presets and sounds are our
own. Drums and synths are computed in code, so there are no samples to license.

## What would make it a failure

- Losing a recording.
- Recordings landing audibly late against the beat.
- Export sounding different from playback.

## Local first

There is no server and no account. Recordings are private, a song can be worked on without a connection
once it is open, and timing is entirely under our control. Switching projects loads the page again, so that does need
one. The price is that projects stay on one computer, unless they are saved as a file.

Playback is built directly on Web Audio, not on a music library. Recording, clip editing and export need custom work
either way, and a library's own idea of time would get in the middle of it.

## Behaviour that matters

- **Recording:** one track at a time, after a one-bar count-in. Samples are written to disk during the take, so a crash
  loses about the last second at most. The take comes back when its project is next opened.
- **Delay:** takes are moved by the delay the browser reports, or by one measured with Check timing. Asking Firefox for its
  output delay can freeze the page, so a typical figure stands in for it there.
- **Microphone:** echo cancellation, noise suppression and automatic gain are off, because they damage music.
- **Clips never change their audio.** Trimming and splitting only choose which part is heard.
- **Tempo:** one per project. Changing it moves notes and clips. Audio keeps its length.
- **Notes:** a clip repeats a pattern of 1, 2, 4 or 8 bars.
- **Mixing:** each track has EQ, compressor, echo, pan and volume, and shares one reverb. One reverb each would be too
  slow.
- **Saving:** shortly after each edit, with the state always visible.
- **Several projects:** audio is deleted only when no saved project uses it. If one of them can't be read, nothing is
  deleted. Audio in a project file saved lately also stays for a while, because the browser may still be copying it.
  Opening another project reloads the page, so nothing of the old one lingers.
- **Export:** rendered by the same mixer and note code as playback, then converted to 44.1 kHz and 16 bits.
- **Size:** tested with 16 tracks and 10 minutes. That is not a limit.

## Project files

A `.takeshed` file is a plain tar archive. Any archive program opens it. Takeshed was first called Tapeyard, so `.tapeyard`
files open too, and what is stored in the browser still goes by that name.

- `project.json` holds `project`, in the format of `src/model/project.ts`, and `audio`, which says where each recording
  is, by its id.
- `audio/` holds the recordings as 32-bit WAV files at 48 kHz, exactly as they were stored.

Such a file may come from a stranger. `src/model/readProject.ts` rebuilds the project field by field and replaces every
id, so nothing unexpected gets through and nothing here can be overwritten.

The format has a version. Older projects are upgraded in `src/model/upgrade.ts`, and newer ones are refused.

## Browsers

Chrome, Edge, Chromium and Firefox on a computer. Safari has the features Takeshed needs, but nobody has tested it.

## Left out for now

Recording what you play on the keyboard, MIDI, automation, time-stretching, sampled instruments, plug-ins, phone
layouts, accounts and sync.
