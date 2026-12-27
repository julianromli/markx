// Every sound in the video, from Tonette (MIT, assets/sound/LICENSE).
// Paper is the hand: taps, cards, typing. Reel is the camera, the folder
// moment and the last note.
//
// A cue's time is when the sound should be HEARD. Files start with a short
// run-up, so SOUND finds where each one really hits and starts it earlier.
// `level` is in decibels against files brought to one loudness. `pitch` keeps
// repeats from sounding like a machine.

const CUES = (() => {
  const cues = []
  const paper = (at, name, level = -4, pitch = 1) =>
    cues.push({ at, file: `paper-${name}`, level, pitch })
  const reel = (at, name, level = -4, pitch = 1) =>
    cues.push({ at, file: `reel-${name}`, level, pitch })
  /** A small, repeatable wobble around 1. */
  const vary = (i, by = 0.07) => 1 + Math.sin(i * 12.9898 + 4) * by
  /** One key per letter, in step with the letters film.js draws. */
  const typing = (from, to, text) => {
    for (let i = 0; i < text.length; i++)
      if (text[i].trim())
        paper(
          from + ((i + 0.5) / text.length) * (to - from),
          "key",
          -13 + Math.sin(i * 7.3) * 2,
          vary(i, 0.1)
        )
  }

  // 1. Tabs pile up
  ;[0.5, 0.75, 1, 1.125, 1.25, 1.375].forEach((at, i) =>
    paper(at, "open", -6, 0.94 + i * 0.05)
  )
  ;[1.5, 1.57, 1.64, 1.71, 1.78, 1.85, 1.92].forEach((at, i) =>
    paper(at, "tab", -14 + i * 0.5, 1.1 + i * 0.05)
  )
  paper(2, "not-found", -3)
  paper(3.12, "collapse", -3)
  paper(3.48, "snap", -7)

  // 2. Shortcut and popup
  ;[3.86, 3.93, 4].forEach((at, i) => paper(at, "drop", -12, 1.1 + i * 0.06))
  paper(4.5, "command", -4)
  paper(4.5, "click", -8, 0.9)
  paper(4.86, "expand", -6)
  paper(5.68, "hover", -12)
  paper(6, "select", -4)
  paper(6.62, "collapse", -8, 1.1)
  paper(7, "success", 0)
  paper(7.76, "expand", -7, 0.92)

  // 3. The canvas
  paper(8, "drop", -1)
  paper(8.5, "lift", -4)
  paper(9, "snap", -3)
  paper(9.5, "drop", -2, 1.05)
  paper(10, "drop", -2, 0.94)
  paper(10.42, "slide", -9)
  paper(11.72, "next", -8)

  // 4. Notes and images
  paper(12, "open", -1)
  typing(12.25, 13.15, NOTE_TEXT)
  paper(13.25, "next", -9, 1.12)
  paper(13.5, "drop", -1, 0.9)
  paper(14.15, "zoom-out", -9)

  // 5. Into the folder: the one big moment
  reel(15.85, "zoom-out", -3)
  paper(16.42, "lift", -7, 0.9)
  reel(17, "drop", 5)
  paper(17, "group", 1)
  paper(17.8, "open", -7, 1)
  paper(17.88, "open", -7, 1.12)
  reel(20.82, "zoom-in", 0)

  // 6. Ask the AI
  paper(21, "open", -2, 0.95)
  paper(21.3, "expand", -8, 1.08)
  typing(21.85, 23, "Sort my loose notes into folders")
  paper(23.28, "hover", -12)
  paper(23.5, "click", -4)
  paper(23.56, "send", -4)
  reel(23.8, "zoom-out", -7, 1.1)
  ;[24.5, 24.75, 25].forEach((at, i) =>
    paper(at, "drop", -2, [1, 1.122, 1.26][i])
  )

  // 7. The name
  paper(26.82, "group", -3)
  reel(26.95, "drop", -5, 1.15)
  ;[27.25, 27.5, 27.75, 28].forEach((at, i) =>
    paper(at, "snap", -5 + i * 0.4, [1, 1.06, 1.122, 1.19][i])
  )
  paper(28.45, "collapse", -7)
  paper(28.82, "slide", -7)
  reel(29, "success", 2)

  return cues.sort((a, b) => a.at - b.at)
})()

// "Digital Lemonade" by Kevin MacLeod, CC BY 4.0 (assets/sound/CREDITS.md).
// 120 BPM. It opens up exactly 16 seconds in, so starting it at 1 s puts that
// on the folder moment at 17 s. `level`: [second, decibels]; it dips just
// before a big hit so the hit stands out.
const MUSIC = {
  file: "music",
  at: 1,
  level: [
    [1, -9],
    [4.2, -9],
    [4.42, -13],
    [4.65, -9],
    [16.5, -9],
    [16.9, -18],
    [17, -7],
    [19, -9],
    [23.3, -9],
    [23.46, -13],
    [23.75, -9],
    [28.65, -9],
    [28.95, -16],
    [29.4, -11],
    [30, -13],
    [31.6, -60],
  ],
}

const SOUND = (() => {
  const MASTER = 0.9
  const LOUD = 0.13 // each file's loudest 40 ms is brought here
  const files = {}
  let loading

  /** Where the file hits, and how much to turn it up or down. */
  function measure(buffer) {
    const sides = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i)
    )
    const data = sides[0].map(
      (_, i) => sides.reduce((sum, side) => sum + side[i], 0) / sides.length
    )
    const loudest = (ms) => {
      const n = Math.round((buffer.sampleRate * ms) / 1000)
      const parts = []
      for (let i = 0; i + n <= data.length; i += n) {
        let sum = 0
        for (let j = i; j < i + n; j++) sum += data[j] ** 2
        parts.push(Math.sqrt(sum / n))
      }
      return { parts, max: Math.max(...parts) }
    }
    const fine = loudest(5)
    const hit = fine.parts.findIndex((x) => x > fine.max * 0.5)
    const first = data.findIndex((x) => Math.abs(x) > 0.01)
    return {
      buffer,
      hit: hit * 0.005,
      first: first / buffer.sampleRate,
      gain: LOUD / loudest(40).max,
    }
  }

  /** Fetches and decodes every file once. Works for live and offline audio. */
  const load = (context) =>
    (loading ??= Promise.all(
      [...new Set([...CUES.map((c) => c.file), MUSIC.file])].map(
        async (name) => {
          const reply = await fetch(`assets/sound/${name}.mp3`)
          if (!reply.ok) throw new Error(`${name}.mp3: ${reply.status}`)
          files[name] = measure(
            await context.decodeAudioData(await reply.arrayBuffer())
          )
        }
      )
    ).catch((error) => {
      loading = undefined
      throw error
    }))

  /** The music, joined at any moment. Decoders pad files differently, so the
   *  first audible sample is what counts as its start. */
  function playMusic(context, out, from, when) {
    const file = files[MUSIC.file]
    if (!file) return
    const source = context.createBufferSource()
    const gain = context.createGain()
    const loud = (db) => 10 ** (db / 20)
    const after = MUSIC.level.findIndex(([at]) => at > from)
    if (after < 0) return
    const [a, b] = [MUSIC.level[Math.max(0, after - 1)], MUSIC.level[after]]
    const p = Math.min(1, Math.max(0, (from - a[0]) / (b[0] - a[0] || 1)))
    const begin = Math.max(from, MUSIC.at)
    gain.gain.setValueAtTime(loud(a[1]) * (1 - p) + loud(b[1]) * p, when)
    for (const [at, db] of MUSIC.level.slice(after))
      gain.gain.linearRampToValueAtTime(loud(db), when + at - from)
    source.buffer = file.buffer
    source.connect(gain).connect(out)
    source.start(when + begin - from, file.first + begin - MUSIC.at)
    source.stop(when + DURATION - from)
  }

  /** Queues every cue after `from`, so that `from` plays at `when`. */
  function play(context, from, when, rate = 1, music = true) {
    const out = context.createGain()
    out.gain.value = MASTER
    out.connect(context.destination)
    // Slowed down, the music would change key: leave it out.
    if (music && rate === 1) playMusic(context, out, from, when)
    for (const cue of CUES) {
      const file = files[cue.file]
      if (!file || cue.at < from) continue
      const source = context.createBufferSource()
      const gain = context.createGain()
      source.buffer = file.buffer
      source.playbackRate.value = cue.pitch
      gain.gain.value = file.gain * 10 ** (cue.level / 20)
      source.connect(gain).connect(out)
      const at = when + (cue.at - from) / rate - file.hit / cue.pitch
      const late = Math.max(0, context.currentTime - at)
      source.start(Math.max(0, at), late * cue.pitch)
    }
    return () => out.disconnect()
  }

  /** The whole soundtrack as one buffer, for the video file. */
  async function render(sampleRate = 48000, music = true) {
    const context = new OfflineAudioContext(
      2,
      DURATION * sampleRate,
      sampleRate
    )
    await load(context)
    play(context, 0, 0, 1, music)
    return context.startRendering()
  }

  return { load, play, render, files }
})()
