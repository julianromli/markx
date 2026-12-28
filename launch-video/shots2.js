// Version 2: scene list and shared constants. The picture itself is film2.js.

// Version 3 changes these to fit its own song.
let BPM = 120
let BEAT = 60 / BPM
let DURATION = 32
const NOTE_TEXT = "Steal this\nhover state"

const icon = (name, size, color) =>
  `<svg class="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" style="width:${size}px;height:${size}px;color:${color}">${ICONS[name]}</svg>`

const SCENES = [
  {
    name: "Hilang",
    start: 0,
    sound: "Whoosh, robekan piksel, lalu pop tiap kata",
    next: "Teks kehapus, address bar masuk dari kanan",
    shots: [
      [0, "Warna nyapu huruf"],
      [2, "Pecah jadi piksel"],
      [2.5, "Pertanyaannya, kata per kata"],
    ],
  },
  {
    name: "Simpan",
    start: 4,
    sound: "Ketikan, klik, whoosh turun, lalu chime",
    next: "Titik-titik menyusun kartu pertama",
    shots: [
      [4, "Close-up address bar"],
      [5.5, "Klik extension"],
      [6.5, "Folder dipilih"],
      [7, "Tersimpan"],
    ],
  },
  {
    name: "Tumpukan",
    start: 8,
    sound: "Pop tiap kartu, nadanya makin naik",
    next: "Kartu menyebar ke kanvas",
    shots: [
      [8, "Kartu dari titik"],
      [8.5, "Satu kartu tiap setengah beat"],
      [10.5, "Kamera mundur"],
    ],
  },
  {
    name: "Kanvas",
    start: 12,
    sound: "Whoosh tiap kamera pindah, lalu tarikan panjang",
    next: "Semua kartu kesedot ke folder",
    shots: [
      [12, "Kamera nyusurin kartu"],
      [14.5, "Semuanya kelihatan"],
      [15.5, "Dipilih sekaligus"],
    ],
  },
  {
    name: "Punya tempat",
    start: 17,
    sound: "Pukulan di 0:17 (paling keras)",
    next: "Folder ngeblur, prompt muncul",
    shots: [
      [17, "Ledakan piksel"],
      [18, "Kalimat utama"],
    ],
  },
  {
    name: "Suruh AI",
    start: 21,
    sound: "Ketikan, klik, whoosh, lalu tetes air tiap note",
    next: "Gambar jatuh miring dan mengecil jadi logo",
    shots: [
      [21, "Prompt"],
      [21.5, "Close-up ketikan"],
      [23.5, "Kirim, panah nyapu teks"],
      [24.5, "Note masuk satu per satu"],
    ],
  },
  {
    name: "Logo",
    start: 26.5,
    sound: "Pop makin tinggi, lalu chime penutup",
    next: "Selesai, gambar terakhir ditahan",
    shots: [
      [26.5, "Gambar ditarik sudutnya"],
      [27.5, "Empat bentuk ngunci warna"],
      [29, "Nama"],
      [29.5, "Tahan sampai habis"],
    ],
  },
].map((scene) => ({ ...scene, soundB: scene.sound }))

const SHOTS = SCENES.flatMap((scene, s) =>
  scene.shots.map(([t, name], i) => ({ t, name, scene, s, i, html: "" }))
)
