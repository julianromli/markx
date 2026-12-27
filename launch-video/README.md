# markx launch video

A 32 second, 1920 × 1080 motion graphic, built as a web page. It moves
and has music and sound effects.

Open it with any static server, for example `npx serve launch-video`.

| File | What |
| --- | --- |
| `shots.js` | The storyboard as data: 7 scenes, 28 reference stills, on a 120 BPM grid |
| `shots.css` | Everything inside the frame, on a 640 × 360 board |
| `film.js`, `film.css` | The moving video. `FILM.render(t)` draws any second on its own |
| `sound.js` | Every sound cue. `SOUND.render()` gives the whole soundtrack |
| `player.js` | Slider, playback, beat. `window.seek(t)` shows any moment |
| `render.mjs` | Records an MP4: `node launch-video/render.mjs out.mp4 b` |
| `icons.js` | Phosphor icon paths (MIT) |
| `assets/` | Geist, the app's pixel folder, three made-up previews |
| `assets/sound/` | Tonette sounds (MIT) and music (CC BY 4.0): see `CREDITS.md` |
| `art/` | Source of those previews; `node art/render.mjs` redraws them |

Not part of the app build.

## Sound option B (the chosen one)

`assets/sound/b/` is not in git: the pack is free to download but states no
licence, and this repository is public. Get "Text SFX Pack" from the Google
Drive link under https://www.youtube.com/watch?v=XM461HUXH_8 and save the files
as `whip`, `cork`, `rip`, `whoosh`, `trill`, `droplet`, `typing`, `punch`,
`chime` and `gurgle` (`.mp3`), after the last or main word of each name. Without
them, option B plays music only.
