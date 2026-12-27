# markx launch video

A 32 second, 1920 × 1080 motion graphic, built as a web page. It moves
and has sound effects; there is no music yet.

Open it with any static server, for example `npx serve launch-video`.

| File | What |
| --- | --- |
| `shots.js` | The storyboard as data: 7 scenes, 28 reference stills, on a 120 BPM grid |
| `shots.css` | Everything inside the frame, on a 640 × 360 board |
| `film.js`, `film.css` | The moving video. `FILM.render(t)` draws any second on its own |
| `sound.js` | Every sound cue. `SOUND.render()` gives the whole soundtrack |
| `player.js` | Slider, playback, beat. `window.seek(t)` shows any moment |
| `icons.js` | Phosphor icon paths (MIT) |
| `assets/` | Geist, the app's pixel folder, three made-up previews |
| `assets/sound/` | Tonette's Paper and Reel sounds (MIT, licence inside) |
| `art/` | Source of those previews; `node art/render.mjs` redraws them |

Not part of the app build.
