// Sound for version 3: "As U Are" by Whos Fault (NCS), 144 BPM, and version
// 2's effects moved onto its beats. Loads after sound2.js and shots3.js.
{
  const on = (beat) => beat * PULSE
  // Version 2's cues, kept in step with the pictures they belong to.
  const cues = SOUND.SETS.b
    .filter((cue) => cue.at !== 14.3)
    .map((cue) => {
      const beat = toBeat(cue.at)
      return {
        ...cue,
        at: on(beat),
        // This song is fuller; a little more level keeps the hits in front,
        // but the short pops may not go past the ceiling.
        level:
          cue.file === "b/punch"
            ? cue.level - 1
            : Math.min(cue.level + (beat >= SONG.drop ? 2 : 1), -4),
        length:
          cue.file === "b/typing" ? (cue.length ?? 0.86) / 1.2 : cue.length,
      }
    })
  const add = (beat, file, level, pitch = 1, length) =>
    cues.push({ at: on(beat), file: `b/${file}`, level, pitch, length })
  const air = (beat, level, pitch) => add(beat, "whoosh", level, pitch)

  // Version 2's pull back to the whole board
  air(28.7, -6, 0.95)
  // The drop: hundreds of cards at once
  air(31.75, -5, 0.8)
  add(32, "punch", 0)
  add(32.35, "gurgle", -2, 1.1)
  add(32.9, "gurgle", -6, 1.4)
  add(33, "whip", -4, 1, 0.3)
  // In and out, one move per beat
  ;[
    [36, 1.5],
    [37, 1.1],
    [38, 1.6],
    [39, 1.25],
    [40, 1.05],
    [41, 1.7],
    [42, 1.1],
    [43, 1.35],
  ].forEach(([beat, pitch]) => {
    air(beat + 0.12, -3, pitch)
    add(beat, "cork", -5, pitch * 0.75, 0.11)
  })
  add(40.4, "gurgle", -2, 1.25)

  cues.sort((a, b) => a.at - b.at)
  SOUND.SETS.a = SOUND.SETS.b = cues

  // Cut from 0:26.7 of the song, where the kick comes in. The drop (0:40)
  // falls on beat 32. On beat 48, under the folder hit, it skips six bars, so
  // that the drums stop (1:06.7) exactly on the logo, beat 72.
  MUSIC.file = "music3"
  MUSIC.at = 0
  MUSIC.level = [
    [0, -8],
    [on(31), -8],
    [on(31.95), -11],
    [on(32), -11.5],
    [on(47.2), -12],
    [on(47.9), -18],
    [on(48), -11.5],
    [on(71.5), -12],
    [on(72), -6],
    [on(76), -8],
    [on(79.8), -60],
  ]
}
