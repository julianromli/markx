// Version 3 of the video. It plays film2.js on the beats of a new song and
// adds "Ultra fast canvas": hundreds of cards, zoomed in and out on the beat.
// Those cards are drawn on one <canvas>. As before, any second can be drawn
// on its own.

{
  const base = { ...FILM }
  const AFAR = 0.52 // the same view version 2 ends its board on
  const HOME = AFAR * (1 + 0.012 * 0.222)
  const FAR = 0.111 // 25%, as far out as MarkX goes
  const NEAR = FAR * 8 // 200%, as close as it goes
  const LIME = "#c9f26b"
  const SKY = "#61dbfd"

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const mix = (a, b, p) => a + (b - a) * p
  const land = (p) => 1 - (1 - p) ** 4
  const soft = (p) => p * p * (3 - 2 * p)
  const span = (t, a, b, ease = (p) => p) => ease(clamp((t - a) / (b - a)))
  const rand = (a, b = 0) => {
    const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return x - Math.floor(x)
  }

  // ---------- The cards ----------
  // The first twelve sit exactly where version 2 leaves them.
  const FIRST = [
    ["kit", 288, 151, 100, 70],
    ["repo", 288, 151, 98, 292],
    ["saas", 288, 151, 447, 82],
    ["tokens", 288, 151, 447, 286],
    ["Steal this\nhover state", 138, 138, 212, 92, "yellow"],
    ["Star that\nicon repo", 138, 138, 576, 64, "pink"],
    ["Try this\nfont", 138, 138, 588, 180, "blue"],
    ["Cancel\nfree trial", 138, 138, 328, 300, "green"],
    ["app", 200, 150, 307, 62],
    ["type", 200, 150, 64, 180],
    ["poster", 200, 150, 232, 278],
    ["palette", 200, 150, 582, 298],
  ]
  const PAPER = {
    yellow: "#fef08a",
    pink: "#fbcfe8",
    blue: "#bfdbfe",
    green: "#bbf7d0",
  }
  const WORDS = [
    "Check type\nscales",
    "Fix the\nempty state",
    "Copy this\neasing",
    "Ask about\npricing",
    "Try dark\nmode",
    "Read the\nchangelog",
    "Nice footer\nidea",
    "Rename\ntokens",
    "Ship the\nbeta",
    "Better 404\npage",
  ]
  // Made-up sites: background, ink, accent, layout.
  const SITES = [
    ["#ffffff", "#202020", "#ff6b3d", 0],
    ["#17181c", "#f5f5f5", "#c9f26b", 1],
    ["#e9e4ff", "#2a1f66", "#7a5cff", 2],
    ["#fff4d6", "#3b2a00", "#ffb000", 0],
    ["#0d3b2e", "#e9fff2", "#7ee2a8", 2],
    ["#dff6ff", "#07384a", "#1da7d6", 1],
    ["#ffe3ee", "#5a0f2e", "#ff4f8b", 0],
    ["#1f2bd6", "#ffffff", "#ffd34d", 2],
    ["#f3f3f1", "#202020", "#1f9d55", 1],
    ["#ff6b3d", "#2a0d00", "#ffffff", 2],
    ["#101820", "#ffffff", "#61dbfd", 0],
    ["#ffffff", "#202020", "#4a5cff", 2],
  ]

  const CARDS = FIRST.map(([name, w, h, x, y, tint]) => ({
    look: tint ? `${name}|${tint}` : name,
    name,
    tint,
    w,
    h,
    x: (x - 320) / AFAR,
    y: (y - 180) / AFAR,
  }))
  {
    const STEP = 326
    let n = 0
    for (let c = -11; c <= 11; c++) {
      let y = -2300 - rand(c, 1) * 150
      while (y < 2300) {
        const r = rand(++n, c + 40)
        const x = c * STEP
        const kind = r < 0.5 ? "site" : r < 0.76 ? "note" : "image"
        const h = kind === "site" ? 151 : kind === "note" ? 138 : 200
        const mid = y + h / 2
        y += h + 38
        // Leave the first board alone.
        if (Math.abs(x) < 640 + 150 && Math.abs(mid) < 360 + h / 2) continue
        const lean = (rand(n, 3) - 0.5) * 18
        if (kind === "note")
          for (const side of [-1, 1]) {
            const tint = Object.keys(PAPER)[Math.floor(rand(n, 5 + side) * 4)]
            const text = WORDS[Math.floor(rand(n, 8 + side) * WORDS.length)]
            CARDS.push({
              look: `${text}|${tint}`,
              name: text,
              tint,
              w: 138,
              h: 138,
              x: x + side * 75 + lean,
              y: mid + lean * side,
            })
          }
        else {
          const pick = Math.floor(rand(n, 11) * 100)
          const name =
            kind === "image"
              ? [
                  "app",
                  "poster",
                  "palette",
                  "app",
                  "type",
                  "poster",
                  "palette",
                ][pick % 7]
              : pick < 24
                ? ["kit", "repo", "saas", "tokens"][pick % 4]
                : `site${pick % SITES.length}`
          CARDS.push({
            look: name,
            name,
            w: kind === "image" ? 266 : 288,
            h,
            x: x + lean,
            y: mid,
          })
        }
      }
    }
  }
  CARDS.forEach((card, i) => {
    card.far = Math.hypot(card.x / 16, card.y / 9) / 230
    card.i = i
  })

  // ---------- Pictures of the cards ----------
  // Each look is drawn once, large, then halved a few times, so that small
  // cards stay clean and quick.
  const SHARP = 3
  const EDGE = 30 // room for the shadow, in board units
  const looks = {}
  const images = {}

  const box = (c, x, y, w, h, r) => {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
  }
  function drawSite(c, w, h, [ground, ink, accent, layout]) {
    c.fillStyle = ground
    c.fillRect(0, 0, w, h)
    const bar = (x, y, bw, bh, color, o = 1, r = bh / 2) => {
      c.globalAlpha = o
      c.fillStyle = color
      box(c, x, y, bw, bh, r)
      c.fill()
      c.globalAlpha = 1
    }
    bar(16, 14, 10, 10, accent)
    for (let i = 0; i < 3; i++) bar(w - 104 + i * 32, 17, 22, 4, ink, 0.45)
    if (layout === 0) {
      bar(16, 48, 128, 13, ink)
      bar(16, 67, 96, 13, ink)
      bar(16, 90, 110, 5, ink, 0.4)
      bar(16, 108, 58, 18, accent)
      bar(172, 44, 100, 90, accent, 0.9, 10)
    } else if (layout === 1) {
      for (let i = 0; i < 3; i++) {
        bar(16 + i * 88, 44, 80, 50, i ? ink : accent, i ? 0.13 : 1, 8)
        bar(16 + i * 88, 102, 60, 6, ink, 0.75)
        bar(16 + i * 88, 114, 42, 5, ink, 0.35)
      }
    } else {
      bar(w / 2 - 82, 46, 164, 14, ink)
      bar(w / 2 - 56, 66, 112, 14, ink)
      bar(w / 2 - 66, 90, 132, 5, ink, 0.4)
      bar(w / 2 - 34, 108, 68, 20, accent)
    }
  }
  function drawLook(card) {
    const { w, h, name, tint } = card
    const canvas = document.createElement("canvas")
    canvas.width = (w + EDGE * 2) * SHARP
    canvas.height = (h + EDGE * 2) * SHARP
    const c = canvas.getContext("2d")
    c.scale(SHARP, SHARP)
    c.translate(EDGE, EDGE)
    const r = tint ? 9 : 15
    const shadow = (x, y, blur, o) => {
      c.shadowColor = `rgb(0 0 0 / ${o})`
      c.shadowOffsetX = x * SHARP
      c.shadowOffsetY = y * SHARP
      c.shadowBlur = blur * SHARP
      c.fillStyle = tint ? PAPER[tint] : "#fff"
      box(c, 0, 0, w, h, r)
      c.fill()
    }
    shadow(11, 10, 15, 0.09)
    shadow(3, 3, 8, 0.1)
    c.shadowColor = "transparent"
    const font = (size, weight) => {
      c.font = `${weight} ${size}px Geist, sans-serif`
    }
    if (tint) {
      c.fillStyle = "#202020"
      font(20, 500)
      c.textBaseline = "alphabetic"
      name.split("\n").forEach((line, i) => c.fillText(line, 14, 34 + i * 25.4))
    } else {
      c.save()
      box(c, 2.5, 2.5, w - 5, h - 5, r - 2.5)
      c.clip()
      if (images[name]) {
        const image = images[name]
        const k = Math.max(w / image.width, h / image.height)
        const [iw, ih] = [image.width * k, image.height * k]
        c.imageSmoothingQuality = "high"
        c.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih)
      } else if (name === "tokens") {
        c.fillStyle = "#202020"
        c.fillRect(0, 0, w, h)
        c.textAlign = "center"
        c.fillStyle = "#fff"
        font(30, 600)
        c.letterSpacing = "-0.6px"
        c.fillText("Design tokens", w / 2, 74)
        c.letterSpacing = "0px"
        c.fillStyle = "#a6a6a6"
        font(18, 400)
        c.fillText("Color, type, and spacing", w / 2, 102)
      } else drawSite(c, w, h, SITES[Number(name.slice(4))])
      c.restore()
    }
    const sizes = [canvas]
    for (let i = 0; i < 4; i++) {
      const from = sizes[i]
      const small = document.createElement("canvas")
      small.width = Math.ceil(from.width / 2)
      small.height = Math.ceil(from.height / 2)
      const g = small.getContext("2d")
      g.imageSmoothingQuality = "high"
      g.drawImage(from, 0, 0, small.width, small.height)
      sizes.push(small)
    }
    return sizes
  }
  const lookOf = (card) => (looks[`${card.look}|${card.w}`] ??= drawLook(card))

  // ---------- The camera ----------
  // [beat, x, y, zoom, beats the move takes]. Every move starts on its beat
  // and lands softly, so the eye gets the hit exactly on the drum.
  const pickNear = (name, x, y) =>
    CARDS.filter((card) => card.look === name && card.i >= 12).sort(
      (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)
    )[0]
  const [A, B, C] = [
    pickNear("poster", -1500, -900),
    pickNear("site7", 1600, 900),
    pickNear("app", 900, -1200),
  ]
  const MOVES = [
    [30.28, 0, 0, HOME, 0],
    [32, 0, 0, FAR, 1],
    [36, A.x, A.y, NEAR, 0.9],
    [37, 0, 0, FAR, 0.95],
    [38, B.x, B.y, NEAR, 0.9],
    [39, -700, 300, FAR * 2.4, 0.95],
    [40, 0, 0, FAR, 0.95],
    [41, C.x, C.y, NEAR, 0.9],
    [42, 0, 0, FAR, 0.95],
    [43, 0, 0, HOME, 0.95],
  ]
  function cameraAt(b) {
    // The board is pulled in a little before the drop throws it out.
    const wind = 1 + 0.17 * span(b, 30.28, 32, soft)
    let view = [0, 0, HOME * wind]
    for (const [at, x, y, z, long] of MOVES.slice(1)) {
      if (b < at) break
      const p = land(clamp((b - at) / long))
      const [x0, y0, z0] = view
      const zoom = z0 * (z / z0) ** p
      // Straight lines on screen: the target grows out of where it was.
      const q =
        Math.abs(z - z0) < 1e-6 ? p : (1 / zoom - 1 / z0) / (1 / z - 1 / z0)
      view = [mix(x0, x, q), mix(y0, y, q), zoom]
    }
    const [x, y, z] = view
    // Small kicks on the beats while the words are up.
    const beat = b - Math.floor(b)
    const kick = b >= 33 && b < 36 ? 1 + 0.035 * Math.exp(-beat * 7) : 1
    const drift = b >= 32 && b < 43 ? 1 + 0.012 * Math.sin((b - 32) * 1.1) : 1
    const alive = mix(1, drift, span(b, 32, 34) * (1 - span(b, 42, 43)))
    return [x, y, z * kick * alive, z]
  }

  // ---------- Drawing ----------
  let layer, ctx, spare, line, title, slab, percent, list
  const BAND = 560 // how far the rows part for the words, in board units

  function drawWorld(c, b, [x, y, z]) {
    const k = z * 3
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalAlpha = 1
    c.fillStyle = "#ebedee"
    c.fillRect(0, 0, 1920, 1080)
    // Canvas dots, until they get too fine to see.
    const step = 20 * k
    const visible = clamp((step - 14) / 14) * 0.1
    if (visible > 0) {
      c.fillStyle = `rgb(0 10 20 / ${visible})`
      const r = Math.min(6, step * 0.05)
      const [ox, oy] = [960 - x * k + step / 2, 540 - y * k + step / 2]
      for (let px = ((ox % step) + step) % step; px < 1920; px += step)
        for (let py = ((oy % step) + step) % step; py < 1080; py += step) {
          c.beginPath()
          c.arc(px, py, r, 0, 7)
          c.fill()
        }
    }
    const open = span(b, 33, 33.7, land) * (1 - span(b, 35.7, 36.25, soft))
    // The smallest picture that is still sharp enough.
    const size = clamp(Math.floor(Math.log2((SHARP / k) * 1.05)), 0, 4)
    for (const card of CARDS) {
      const part = open * BAND * (card.y < 0 ? -1 : 1)
      const sx = 960 + (card.x - x) * k
      const sy = 540 + (card.y + part - y) * k
      const [hw, hh] = [(card.w / 2 + EDGE) * k, (card.h / 2 + EDGE) * k]
      if (sx < -hw || sx > 1920 + hw || sy < -hh || sy > 1080 + hh) continue
      // Loading: a colour first, then the picture, spreading from the middle
      // on the drop and from left to right on beat 40.
      let born = card.i < 12 ? 0 : 32.02 + card.far * 0.62
      let grow = 1
      if (b >= 40 && b < 42) {
        born = 40.02 + ((card.x + 3000) / 6000) * 0.62 + rand(card.i, 2) * 0.1
        if (b < born) born = 0
        else grow = 0.72
      } else if (card.i >= 12) grow = 0.3
      if (b < born) continue
      const p = span(b, born, born + 0.3, land)
      const tint = born ? 1 - span(b, born + 0.1, born + 0.5, soft) : 0
      const s = mix(grow, 1, p) * k
      c.setTransform(s, 0, 0, s, sx, sy)
      const [w, h] = [card.w, card.h]
      if (tint < 1) {
        const sprite = lookOf(card)[size]
        c.drawImage(
          sprite,
          -w / 2 - EDGE,
          -h / 2 - EDGE,
          w + EDGE * 2,
          h + EDGE * 2
        )
      }
      if (tint > 0) {
        c.globalAlpha = tint
        c.fillStyle = [LIME, SKY, "#ffffff"][card.i % 3]
        box(c, -w / 2, -h / 2, w, h, card.tint ? 9 : 15)
        c.fill()
        c.globalAlpha = 1
      }
    }
  }

  function fast(b) {
    const on = b >= SONG.hold && b < SONG.back
    for (const node of [layer, title, slab])
      node.style.visibility = on ? "visible" : "hidden"
    line.style.visibility = on && b < 32.5 ? "visible" : "hidden"
    if (!on) return
    // Quick moves are drawn several times within one frame and averaged,
    // the way a camera shutter blurs them.
    const shutter = 0.5 / 60 / PULSE
    const [a, z] = [cameraAt(b - shutter), cameraAt(b)]
    const speed =
      Math.abs(Math.log(z[2] / a[2])) * 960 +
      Math.hypot(z[0] - a[0], z[1] - a[1]) * z[2] * 3
    const starts = MOVES.some(([at]) => b >= at && b - shutter < at)
    const times = starts ? 1 : clamp(Math.ceil(speed / 5), 1, 16)
    if (times === 1) drawWorld(ctx, b, z)
    else {
      // The cards are drawn once, wide enough for every camera position in
      // this frame; the blur is that one picture moved and averaged.
      const side = (k, dir, half) => {
        const ends = [a, z].map((v) => v[k] + (dir * half) / v[2])
        return dir < 0 ? Math.min(...ends) : Math.max(...ends)
      }
      const [l, r] = [side(0, -1, 320), side(0, 1, 320)]
      const [u, d] = [side(1, -1, 180), side(1, 1, 180)]
      const [mx, my] = [(l + r) / 2, (u + d) / 2]
      const wide = Math.min(640 / (r - l), 360 / (d - u))
      drawWorld(spare, b, [mx, my, wide])
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      for (let i = 0; i < times; i++) {
        const [x, y, zoom] = cameraAt(b - shutter * (1 - (i + 1) / times))
        const f = zoom / wide
        ctx.globalAlpha = 1 / (i + 1)
        ctx.drawImage(
          spare.canvas,
          960 + (mx - x) * zoom * 3 - 960 * f,
          540 + (my - y) * zoom * 3 - 540 * f,
          1920 * f,
          1080 * f
        )
      }
    }
    ctx.globalAlpha = 1

    // The old line belongs to the board: it shrinks away with it.
    line.style.transform = `translate(-50%,-50%) scale(${(z[2] / HOME) * 1.0127})`
    line.style.opacity = 1 - span(b, 32.05, 32.45)

    // The new one is wiped in by the cards making room for it.
    const letters = [...title.children]
    letters.forEach((node, i) => {
      const at = 33.05 + i * 0.045
      const out = 35.6 + i * 0.012
      const p = span(b, at, at + 0.55, land)
      node.style.opacity = clamp(p * 3) * (1 - span(b, out, out + 0.12))
      node.style.transform = `translateY(${(1 - p) * 34}px)`
      const heat = clamp((b - at) / 1.1)
      node.style.color =
        heat < 0.5
          ? `color-mix(in srgb, #1da7d6 ${heat * 200}%, #8bd11f)`
          : `color-mix(in srgb, #202020 ${(heat - 0.5) * 200}%, #1da7d6)`
    })
    const beat = b - Math.floor(b)
    title.style.transform = `translate(-50%,-50%) scale(${1 + 0.03 * Math.exp(-beat * 7) * (b >= 34 ? 1 : 0) + span(b, 33, 36) * 0.03})`

    // MarkX's own zoom readout, 25% to 200%.
    const shown = span(b, 32, 32.4, land) * (1 - span(b, 43.3, 43.9, soft))
    slab.style.opacity = shown
    slab.style.transform = `translate(-50%,${(1 - shown) * 30}px)`
    const now = `${Math.round(clamp((z[3] / FAR) * 25, 25, 200))}%`
    if (percent.textContent !== now) percent.textContent = now
  }

  FILM.mount = (root) => {
    root.innerHTML = `<div class="film-old"></div><canvas class="fast" width="1920" height="1080"></canvas>
      <div class="a line2 fast-line">A canvas, not a list</div>
      <div class="a line2 fast-title">${[..."Ultra fast canvas"].map((c) => `<span>${c}</span>`).join("")}</div>
      <div class="fast-zoom"><b></b></div>`
    base.mount(root.firstChild)
    layer = root.querySelector(".fast")
    ctx = layer.getContext("2d", { alpha: false })
    const second = document.createElement("canvas")
    ;[second.width, second.height] = [1920, 1080]
    spare = second.getContext("2d", { alpha: false })
    line = root.querySelector(".fast-line")
    title = root.querySelector(".fast-title")
    slab = root.querySelector(".fast-zoom")
    percent = slab.firstChild
    list = root.querySelector('[data-a="list"]')
    const names = ["kit", "repo", "saas", "app", "type", "poster", "palette"]
    pictures = Promise.all(
      names.map(async (name) => {
        const image = new Image()
        image.src = `assets/${name}.jpg`
        await image.decode()
        images[name] = image
      })
    ).then(() => {
      for (const key in looks) delete looks[key]
    })
  }
  let pictures
  FILM.ready = async () => {
    await Promise.all([base.ready(), pictures, document.fonts.ready])
    for (const card of CARDS) lookOf(card)
  }
  FILM.fit = () => {
    base.fit()
    // Notes are drawn with the font, so redraw them once it is there.
    for (const key in looks) delete looks[key]
  }
  FILM.render = (t) => {
    const b = t / PULSE
    base.render(toOld(b))
    // The line has been read by the time the board comes back.
    list.style.display = b >= SONG.hold ? "none" : ""
    fast(b)
  }
  FILM.cards = CARDS.length
}
