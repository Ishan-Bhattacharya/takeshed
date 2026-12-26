# Contributing

Bug reports, fixes and ideas are welcome. For anything larger than a fix, please open an issue first, so that nobody
spends a weekend on something that doesn't fit.

## Set up

You need Node 22.12 or newer.

```bash
npm install
npm run dev
```

## Before you send a change

```bash
npm run build                             # type check and production build
npm test                                  # fast tests, no browser
npx playwright install chromium firefox   # once
npm run e2e                               # the real page in both browsers
```

`npm run e2e -- --project=chromium` runs only one of them. The browser tests listen to real audio output, so close
heavy programs while they run.

A fix should come with a test that fails without it.

## Where things are

| Folder | What it does |
|---|---|
| `src/model` | Project data and every edit. Plain functions, with no audio or page code. |
| `src/engine` | Works out what should sound, and schedules it. Knows nothing about the page. |
| `src/storage` | Projects, audio, waveforms and unfinished takes. |
| `src/app` | Connects those to the page. `studio.ts` is the place to start reading. |
| `src/ui` | What you see. |

[docs/design.md](docs/design.md) explains why.

## Rules that keep it working

- **Every edit is a command** in `src/model`, and one action by the user is one undo step.
- **Export must match playback.** Both use the same mixer and note code. Never give one a path of its own.
- **Saved projects must keep opening.** Changing their format means a new version and an upgrade in `upgrade.ts`.
- **Never lose audio.** Delete it only when no project can need it.
- **Everything works with the keyboard,** and controls have names that a screen reader can say.
- **Only original work.** No samples, presets, icons, code or designs taken from other products.
- **No new package** without a good reason. The app has three: React, React DOM and idb.

## Report a bug

Say what you did, what you expected and what happened, with your browser and system. If a project shows the problem,
Projects > Save as a file makes one file you can attach. It contains your recordings, so share only what you are happy
to make public.

By contributing you agree that your work is under the [MIT licence](LICENSE).
