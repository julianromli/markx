# markx launch video

A 32 second, 1920 × 1080 motion graphic, built as a web page. Right now it
holds the still pictures; movement and sound come next.

Open it with any static server, for example `npx serve launch-video`.

| File | What |
| --- | --- |
| `shots.js` | The video as data: 7 scenes, 28 shots, on a 120 BPM grid |
| `shots.css` | Everything inside the frame, on a 640 × 360 board |
| `player.js` | Slider, playback, beat. `window.seek(t)` shows any moment |
| `icons.js` | Phosphor icon paths (MIT) |
| `assets/` | Geist, the app's pixel folder, three Unsplash photos |

Not part of the app build.
