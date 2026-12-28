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
| `assets/` | Geist, the app's pixel folder, made-up previews |
| `assets/sound/` | Tonette sounds (MIT) and music (CC BY 4.0): see `CREDITS.md` |
| `art/` | Source of those previews; `node art/render.mjs` redraws them |

Not part of the app build.

## Version 2

`v2.html` is a second film with the same story in a freer motion language:
living colour, macro close-ups, a 3D stack, dot and pixel transitions. It has
its own `film2.js`, `film2.css`, `shots2.js` (scene list) and `sound2.js`, and
shares the player, sounds and art with version 1. Record it with
`node launch-video/render.mjs out.mp4 b v2.html`.

## Version 3

`v3.html` plays version 2 on the beats of a new song and adds a scene on its
drop, "Ultra fast canvas". `shots3.js` holds the beat map, `film3.js` the new
scene, `sound3.js` the cues and the music levels. Record it with
`node launch-video/render.mjs out.mp4 b v3.html`.

The song is "As U Are" by Whos Fault, 144 BPM, from https://ncs.io/asuare. NCS
music is free in a creator's own videos and on a company's own social accounts,
with credit; paid ads need a licence, and the file may not be handed out on its
own, so `assets/sound/music3.mp3` is not in the repository. To make it again
from the download:

```bash
ffmpeg -i asuare.mp3 -filter_complex "[0]atrim=26.666667:46.671667,asetpts=PTS-STARTPTS[a];[0]atrim=56.661667:70.6,asetpts=PTS-STARTPTS[b];[a][b]acrossfade=d=0.01:c1=tri:c2=tri[o]" -map "[o]" -ar 44100 -b:a 256k launch-video/assets/sound/music3.mp3
```

Credit to post with the video:

> Song: Whos Fault - As U are
> Music provided by NoCopyrightSounds
> Free Download/Stream: https://ncs.io/asuare

## Sound option B (the chosen one)

`assets/sound/b/` is not in git: the pack is free to download but states no
licence, and this repository is public. Get "Text SFX Pack" from the Google
Drive link under https://www.youtube.com/watch?v=XM461HUXH_8 and save the files
as `whip`, `cork`, `rip`, `whoosh`, `trill`, `droplet`, `typing`, `punch`,
`chime` and `gurgle` (`.mp3`), after the last or main word of each name. Without
them, option B plays music only.
