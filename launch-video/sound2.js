// Sound for version 2: the same Frame House pack and music as version 1,
// placed on the new movement. Loads after sound.js.
{
  const cues = []
  const add = (at, file, level, pitch = 1, length) =>
    cues.push({ at, file: `b/${file}`, level, pitch, length })
  const cork = (at, level, pitch) => add(at, "cork", level, pitch, 0.11)
  const drip = (at, level, pitch) => add(at, "droplet", level, pitch, 0.055)
  const air = (at, level, pitch) => add(at, "whoosh", level, pitch)

  // 1. It gets lost
  add(0.2, "chime", -13, 0.8)
  air(1.6, -7, 1.1)
  add(2.12, "rip", -5)
  add(2.3, "gurgle", -8)
  add(2.5, "rip", -11, 0.8)
  ;[2.5, 3, 3.25].forEach((at, i) => cork(at, -4, 0.85 + i * 0.12))

  // 2. Saving, up close
  air(4.25, -8, 1.15)
  add(4.36, "typing", -8, 1.05)
  air(5.2, -10, 1.4)
  cork(5.5, -4, 0.85)
  air(5.78, -9, 1.2)
  cork(6.5, -4, 1.1)
  add(6.8, "rip", -12, 1.25)
  add(7, "chime", -6)

  // 3. Dots, then a card on every half beat, each a little higher
  add(7.8, "gurgle", -6)
  add(8.05, "gurgle", -10, 1.25)
  for (let i = 0; i < 12; i++) cork(8.25 + i * 0.25, -5, 0.78 + i * 0.045)

  // 4. The board
  air(11.72, -4)
  air(12.78, -11, 1.35)
  air(13.58, -11, 1.45)
  air(14.3, -7, 0.95)
  drip(15.5, -6, 1)
  cork(16.05, -7, 0.9)
  air(16.62, -4, 0.85)

  // 5. The big one
  add(17, "punch", 2)
  add(17.06, "rip", -12, 1.3)
  cork(17.8, -8, 1)
  cork(17.88, -8, 1.15)
  air(20.6, -8, 0.9)

  // 6. Ask your AI
  add(21.14, "typing", -12, 1, 0.34)
  air(21.52, -5, 1.6)
  add(21.62, "typing", -6)
  add(22.32, "typing", -7, 1.08, 0.66)
  air(23.1, -8, 1.6)
  cork(23.5, -3, 1.1)
  air(23.8, -9, 1.5)
  ;[24.75, 25, 25.25].forEach((at, i) => drip(at, -2, [1, 1.122, 1.26][i]))

  // 7. The name
  air(26.48, -6, 1.2)
  cork(26.62, -6, 0.7)
  cork(26.95, -7, 0.8)
  add(27.3, "punch", -9, 1.25, 0.3)
  ;[27.5, 27.75, 28, 28.25].forEach((at, i) =>
    cork(at, -5 + i * 0.4, [1, 1.06, 1.122, 1.19][i])
  )
  air(28.72, -12, 1.5)
  add(29, "chime", -4)

  cues.sort((a, b) => a.at - b.at)
  SOUND.SETS.a = SOUND.SETS.b = cues
}
