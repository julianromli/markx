// Version 3: version 2 cut to new music at 144 BPM, with a new scene on the
// drop. Loads after shots2.js, whose constants it reuses.
//
// Everything is counted in beats of the new song. Version 2 was drawn on
// half-second beats, so `toOld` says which of its seconds to show.

const SONG = { bpm: 144, beats: 80, drop: 32, back: 44, hold: 30.28 }
const PULSE = 60 / SONG.bpm
BPM = SONG.bpm
BEAT = PULSE
DURATION = SONG.beats * PULSE

/** The second of version 2 that belongs to beat `b`. */
const toOld = (b) => (b < SONG.back ? Math.min(b, SONG.hold) / 2 : (b - 14) / 2)
/** The beat on which a second of version 2 is shown. */
const toBeat = (u) => (u < SONG.hold / 2 ? u * 2 : u * 2 + 14)

{
  const fast = {
    name: "Ultra fast canvas",
    beat: SONG.drop,
    sound: "Drop: pukulan, ratusan kartu masuk, whoosh di tiap zoom",
    next: "Mendarat lagi di papan awal, lalu semuanya diseleksi",
    shots: [
      [32, "Drop: ratusan kartu masuk"],
      [33, "Kartu minggir, teks muncul"],
      [36, "Zoom in dan out ikut beat"],
      [40, "Semua kartu dimuat ulang"],
      [43, "Balik ke papan"],
    ],
  }
  const old = SCENES.map((scene) => ({
    ...scene,
    beat: toBeat(scene.start),
    shots: scene.shots.map(([t, name]) => [toBeat(t), name]),
  }))
  const canvas = old.find((scene) => scene.name === "Kanvas")
  const gather = {
    ...canvas,
    name: "Masuk folder",
    beat: SONG.back,
    sound: "Tetes, lalu tarikan panjang",
    shots: canvas.shots.splice(2),
  }
  gather.shots[0][0] = SONG.back
  canvas.sound = "Whoosh tiap kamera pindah, musik makin naik"
  canvas.next = "Kamera ancang-ancang, lalu drop"
  old.find((scene) => scene.name === "Punya tempat").sound =
    "Pukulan tepat di awal bar"
  old.splice(old.indexOf(canvas) + 1, 0, fast, gather)
  SCENES.splice(
    0,
    SCENES.length,
    ...old.map((scene) => ({
      ...scene,
      start: scene.beat * PULSE,
      soundB: scene.sound,
      shots: scene.shots.map(([b, name]) => [b * PULSE, name]),
    }))
  )
  SHOTS.splice(
    0,
    SHOTS.length,
    ...SCENES.flatMap((scene, s) =>
      scene.shots.map(([t, name], i) => ({ t, name, scene, s, i, html: "" }))
    )
  )
}
