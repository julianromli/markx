// The video as data: 7 scenes, 4 still shots each, on a 120 BPM grid
// (one beat = 0.5 s = 30 frames at 60 fps). Mirrors the Wonder storyboard.
//
// Shots are drawn on a 640 × 360 board and scaled up, so 1 unit here is 3 px
// in the 1920 × 1080 video.

const BPM = 120
const BEAT = 60 / BPM
const DURATION = 32

const icon = (name, size, color) =>
  `<svg class="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" style="width:${size}px;height:${size}px;color:${color}">${ICONS[name]}</svg>`

const at = (x, y, w, h) =>
  `left:${x}px;top:${y}px;` +
  (w ? `width:${w}px;` : "") +
  (h ? `height:${h}px;` : "")

const dark = (html) => `<div class="ground ink">${html}</div>`
const canvas = (html) => `<div class="ground canvas">${html}</div>`
const blue = (html) => `<div class="ground blue">${html}</div>`

const cursor = (x, y) =>
  `<svg class="abs" style="${at(x, y, 52, 52)}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3.5L20.5 9.8L13.2 13.2L9.8 20.5L4 3.5Z" fill="#202020" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`

/** The one tab the story follows. `s` scales it, so it can start close up. */
const openTab = (x, y, w, h, s, close) =>
  `<div class="abs tab open" style="${at(x, y, w, h)}border-radius:${h / 4}px;padding:0 ${15 * s}px;gap:${11 * s}px;font-size:${20 * s}px">
    <i style="width:${24 * s}px;height:${24 * s}px;border-radius:${7 * s}px"></i><b>Open source UI kit</b>${close ? icon("close", 14 * s, "var(--ink-muted)") : ""}
  </div>`

const idleTab = ([title, x, y, color]) =>
  `<div class="abs tab idle" style="${at(x, y, 176, 42)}"><i style="background:${color}"></i><b>${title}</b></div>`

const tabRow = ([x, y, ...titles]) =>
  `<div class="abs tab-row" style="${at(x, y)}">${titles.map((t) => `<span>${t}</span>`).join("")}</div>`

const photo = (src, x, y, w, h, style = "") =>
  `<div class="abs card" style="${at(x, y, w, h)}--r:${w * 0.058}px;${style}"><img src="assets/${src}.jpg" alt=""></div>`

const plans = (x, y, w, h, title, sub) =>
  `<div class="abs card plans" style="${at(x, y, w, h)}--r:${w * 0.058}px"><b style="font-size:${title}px">Design tokens</b>${sub ? `<span>Color, type, and spacing</span>` : ""}</div>`

const note = (x, y, size, font, text, color = "yellow", turn = 0) =>
  `<div class="abs note ${color}" style="${at(x, y, size, size)}font-size:${font}px;padding:${size * 0.09}px;transform:rotate(${turn}deg)">${text}</div>`

const folder = (size) =>
  `<img class="folder" src="assets/folder.svg" alt="" style="width:${size}px;height:${size}px">`

const homeFolders = (size, gap) =>
  `<div class="row" style="gap:${gap}px">${[
    "Repos",
    "Design refs",
    "SaaS to try",
  ]
    .map((n) => `<div class="home-folder">${folder(size)}<b>${n}</b></div>`)
    .join("")}</div>`

const popupHeader = (big) =>
  `<header class="${big ? "big" : ""}"><i></i><div><b>Open source UI kit</b><span>github.com</span></div></header>`

const prompt = (w, h, text, typed) =>
  `<div class="prompt ${typed ? "typed" : ""}" style="width:${w}px;height:${h}px;border-radius:${h / 2}px"><span>${text}</span><i>${icon("arrowUp", 24, "var(--white)")}</i></div>`

const logo = (size) =>
  `<svg style="width:${size}px;height:${size}px" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="1" y="1" width="18" height="18" rx="4.5" fill="#262626"/><rect x="1.5" y="1.5" width="17" height="17" rx="4" stroke="#383838"/><rect x="5.5" y="5.5" width="3.9375" height="3.9375" rx="1.125" fill="#fff"/><circle cx="12.53125" cy="7.46875" r="1.96875" fill="#fff" fill-opacity=".25"/><rect x="5.5" y="10.5625" width="3.9375" height="3.9375" rx="1.125" fill="#fff" fill-opacity=".75"/><rect x="10.5625" y="10.5625" width="3.9375" height="3.9375" rx="1.125" fill="#fff" fill-opacity=".5"/></svg>`

const lockup = `<div class="row lockup">${logo(124)}<b>markx</b></div>`

// The line break is fixed, so no word jumps to the next line while it is typed.
const NOTE_TEXT = "Steal this\nhover state"

const SCENES = [
  {
    name: "Tab numpuk",
    start: 0,
    sound: "Paper: open tiap tab, not-found di pertanyaan, lalu collapse",
    soundB: "Pop gabus tiap tab, gelembung, lalu robekan kertas",
    next: "Tab terakhir tetap di layar, lalu shortcut ditekan",
    shots: [
      {
        t: 0,
        name: "Satu tab kebuka",
        html: dark(openTab(50, 124, 540, 112, 2.1, true)),
      },
      {
        t: 1,
        name: "Jadi banyak, tiap beat",
        html: dark(
          [
            ["Free icon set", 40, 54, "var(--yellow)"],
            ["Type scales", 270, 30, "var(--pink)"],
            ["Try this SaaS", 430, 96, "var(--green)"],
            ["New on X", 70, 238, "var(--green)"],
            ["Pricing refs", 250, 290, "var(--yellow)"],
            ["Motion refs", 440, 224, "var(--pink)"],
          ]
            .map(idleTab)
            .join("") + openTab(200, 152, 240, 50, 0.9)
        ),
      },
      {
        t: 2,
        name: "Pertanyaannya muncul",
        html: dark(
          [
            [
              -40,
              8,
              "Hero sections",
              "Dark mode refs",
              "Free icon set",
              "Color tools",
              "Font pairs",
            ],
            [
              -96,
              52,
              "Type scales",
              "Try this SaaS",
              "New on X",
              "Button states",
              "Bento grids",
            ],
            [
              -20,
              96,
              "Motion refs",
              "Pricing refs",
              "Shader demos",
              "Figma plugins",
              "CLI starter",
            ],
            [
              -70,
              228,
              "Empty states",
              "Vibe coding",
              "Toast library",
              "AI agent repo",
              "Landing refs",
            ],
            [
              -30,
              272,
              "Auth starter",
              "Chart library",
              "Form patterns",
              "Side projects",
              "Grid systems",
            ],
            [
              -90,
              316,
              "Launch on X",
              "Onboarding refs",
              "Open source CRM",
              "Table component",
              "Indie apps",
            ],
          ]
            .map(tabRow)
            .join("") +
            `<div class="line light" style="top:153px">Where did I save that?</div>`
        ),
      },
      {
        t: 3.5,
        name: "Tinggal satu tab",
        html: dark(openTab(140, 152, 360, 56, 1)),
      },
    ],
  },
  {
    name: "Simpan",
    start: 4,
    sound: "Paper: command, select, lalu success",
    soundB: "Pop berat di shortcut, pop di folder, lalu chime",
    next: "Popup putih melebar jadi kanvas, favicon biru tumbuh jadi kartu",
    shots: [
      {
        t: 4,
        name: "Shortcut ditekan",
        html: dark(
          openTab(140, 66, 360, 56, 1) +
            `<div class="abs row keys" style="left:0;top:178px;width:640px"><kbd>Cmd</kbd><kbd>Shift</kbd><kbd class="hit">S</kbd></div>`
        ),
      },
      {
        t: 5,
        name: "Tab melar jadi popup",
        html: dark(
          `<div class="center"><div class="popup" style="width:380px;height:150px">${popupHeader()}</div></div>`
        ),
      },
      {
        t: 6,
        name: "Folder dipilih",
        html: dark(
          `<div class="center"><div class="popup" style="width:480px">${popupHeader(true)}
            <div class="picker"><p>${icon("search", 22, "var(--ink-muted)")}Search folders...</p>
            ${["Design refs", "Repos", "SaaS to try"]
              .map(
                (n, i) =>
                  `<div class="${i ? "" : "selected"}">${folder(28)}<b>${n}</b>${i ? "" : icon("check", 22, "var(--ink)")}</div>`
              )
              .join("")}</div></div></div>` + cursor(430, 186)
        ),
      },
      {
        t: 7,
        name: "Tersimpan",
        html: dark(
          `<div class="center"><div class="popup saved">${icon("checkCircle", 64, "var(--success)")}<b>Saved to Design refs</b><u>Open folder</u></div></div>`
        ),
      },
    ],
  },
  {
    name: "Mendarat di kanvas",
    start: 8,
    sound: "Paper: drop tiap kartu, lift dan snap waktu digeser",
    soundB: "Pop gabus tiap kartu, whoosh pelan waktu kamera gerak",
    next: "Kursor lanjut ke ruang kosong dan narik keluar sebuah note",
    shots: [
      {
        t: 8,
        name: "Kartu mendarat",
        html: canvas(photo("kit", 150, 91, 340, 178)),
      },
      {
        t: 9,
        name: "Digeser ke tempatnya",
        html: canvas(
          photo("kit", 56, 48, 280, 147, "border-color:var(--ink)") +
            cursor(290, 150)
        ),
      },
      {
        t: 9.5,
        name: "Dua kartu nyusul",
        html: canvas(
          photo("kit", 56, 40, 250, 131) +
            plans(336, 84, 250, 131, 26, true) +
            photo("saas", 130, 202, 250, 131)
        ),
      },
      {
        t: 10.5,
        name: "Teksnya muncul",
        html: canvas(
          photo("kit", 140, 24, 170, 89) +
            plans(330, 54, 170, 89, 18) +
            photo("saas", 190, 134, 170, 89) +
            `<div class="line" style="top:262px">A canvas, not a list</div>`
        ),
      },
    ],
  },
  {
    name: "Bukan cuma link",
    start: 12,
    sound: "Paper: open, key tiap huruf, lalu drop",
    soundB: "Robekan kertas, ketikan, lalu whip waktu foto jatuh",
    next: "Kamera terus mundur sampai board jadi kecil",
    shots: [
      {
        t: 12,
        name: "Note kebuka",
        html: canvas(
          photo("kit", -90, 60, 250, 131) +
            note(270, 120, 110, 16, "") +
            cursor(362, 212)
        ),
      },
      {
        t: 12.5,
        name: "Note diketik",
        html: canvas(
          note(195, 55, 250, 30, `${NOTE_TEXT}<i class="caret"></i>`)
        ),
      },
      {
        t: 13.5,
        name: "Gambar dijatuhin",
        html: canvas(
          note(60, 100, 180, 22, NOTE_TEXT) +
            photo("app", 290, 62, 280, 210, "transform:rotate(4deg)") +
            cursor(510, 240)
        ),
      },
      {
        t: 14.5,
        name: "Semua di satu board",
        html: canvas(
          photo("kit", 40, 36, 130, 68) +
            plans(185, 59, 130, 68, 17) +
            photo("saas", 78, 120, 130, 68) +
            note(334, 88, 116, 16, NOTE_TEXT) +
            photo("app", 470, 60, 142, 106) +
            `<div class="line" style="top:262px">Links, notes, images</div>`
        ),
      },
    ],
  },
  {
    name: "Masuk folder",
    start: 16,
    sound: "Reel: zoom-out, drop di 0:17 (paling keras), lalu zoom-in",
    soundB: "Whoosh, pukulan di 0:17 (paling keras), lalu whoosh",
    next: "Biru folder jadi latar scene AI",
    shots: [
      {
        t: 16,
        name: "Board mengecil",
        html: canvas(
          `<div class="abs board" style="${at(166, 91, 308, 178)}">` +
            photo("kit", 18, 45, 59, 31) +
            plans(83, 55, 59, 31, 8) +
            photo("saas", 35, 83, 59, 31) +
            note(150, 68, 52, 7, NOTE_TEXT) +
            photo("app", 212, 56, 64, 48) +
            `</div>`
        ),
      },
      {
        t: 17,
        name: "Ternyata isi folder",
        html: canvas(
          `<div class="center col">${folder(190)}<b class="folder-name">Design refs</b><span class="folder-count">3 bookmarks, 1 note, 1 image</span></div>`
        ),
      },
      {
        t: 18,
        name: "Kalimat utama",
        html: canvas(
          `<div class="center col" style="gap:24px">${homeFolders(88, 40)}<div class="main-line">Everything you save<br>has a place</div></div>`
        ),
      },
      {
        t: 20.5,
        name: "Biru memenuhi layar",
        html: canvas(
          `<img class="abs" src="assets/folder.svg" alt="" style="${at(-260, -330, 1100, 1100)}max-width:none">`
        ),
      },
    ],
  },
  {
    name: "Suruh AI",
    start: 21,
    sound: "Paper: key, click, send, lalu drop makin tinggi tiap note",
    soundB: "Ketikan, pop di tombol kirim, lalu tetes air makin tinggi",
    next: "Tiga folder menyatu di tengah, menggelap, lalu jadi kotak logo",
    shots: [
      {
        t: 21,
        name: "Kolom prompt kebuka",
        html: blue(
          `<div class="center">${prompt(380, 68, "Ask your AI")}</div>`
        ),
      },
      {
        t: 22,
        name: "Prompt diketik",
        html: blue(
          `<div class="center col" style="gap:22px">${prompt(540, 76, "Sort my loose notes into folders", true)}<span class="apps">Works with Claude, ChatGPT, and Cursor</span></div>`
        ),
      },
      {
        t: 24,
        name: "Note jalan sendiri",
        html: canvas(
          `<div class="abs" style="left:0;top:196px;width:640px">${homeFolders(100, 57)}</div>` +
            note(60, 36, 104, 18, "Star that icon repo", "pink", -6) +
            note(272, 84, 104, 18, "Check type scales", "yellow", 4) +
            note(470, 24, 104, 18, "Cancel free trial", "green", 9)
        ),
      },
      {
        t: 25.5,
        name: "Home rapi lagi",
        html: canvas(
          `<div class="center col" style="gap:30px">${homeFolders(100, 57)}<div class="line flow">Or let your AI tidy up</div></div>`
        ),
      },
    ],
  },
  {
    name: "Logo",
    start: 27,
    sound: "Paper: snap empat kali, lalu Reel: success",
    soundB: "Empat pop makin tinggi, lalu chime penutup",
    next: "Selesai, gambar terakhir ditahan 2,5 detik",
    shots: [
      {
        t: 27,
        name: "Empat alat masuk ke logo",
        html: canvas(
          `<div class="center"><div class="tools">${[
            ["link", "#fff", "var(--ink)", 28],
            ["note", "#5c5c5c", "#fff", 49],
            ["image", "#c9c9c9", "var(--ink)", 28],
            ["folder", "#929292", "var(--ink)", 28],
          ]
            .map(
              ([n, bg, fg, r]) =>
                `<i style="background:${bg};border-radius:${r}px">${icon(n, 50, fg)}</i>`
            )
            .join("")}</div></div>`
        ),
      },
      {
        t: 28.5,
        name: "Ikonnya hilang, jadi logo",
        html: canvas(`<div class="center">${logo(190)}</div>`),
      },
      {
        t: 29,
        name: "Nama keluar dari logo",
        html: canvas(`<div class="center">${lockup}</div>`),
      },
      {
        t: 29.5,
        name: "Tahan sampai habis",
        html: canvas(
          `<div class="center col" style="gap:22px">${lockup}<span class="url">markx.app</span></div>`
        ),
      },
    ],
  },
]

const SHOTS = SCENES.flatMap((scene, s) =>
  scene.shots.map((shot, i) => ({ ...shot, scene, s, i }))
)
