// Version 2 of the video, in a freer motion language: living colour, macro
// close-ups, a 3D stack, pictures made of dots and pixels.
// As in film.js, FILM.render(t) draws any second on its own.

const FILM = (() => {
  // ---------- Time ----------
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const mix = (a, b, p) => a + (b - a) * p
  const linear = (p) => p
  const land = (p) => 1 - (1 - p) ** 4
  const leave = (p) => p ** 3
  const glide = (p) => (p < 0.5 ? 8 * p ** 4 : 1 - (2 - 2 * p) ** 4 / 2)
  const soft = (p) => p * p * (3 - 2 * p)
  const span = (t, a, b, ease = linear) => ease(clamp((t - a) / (b - a)))
  const pop = (t, at) =>
    t < at ? 0 : 1 - Math.exp(-10 * (t - at)) * Math.cos(15 * (t - at))
  const knock = (t, at) =>
    t < at ? 0 : Math.exp(-11 * (t - at)) * Math.sin(20 * (t - at))
  const press = (t, at) =>
    span(t, at - 0.07, at, land) * (1 - span(t, at + 0.06, at + 0.24, land))
  const track = (t, keys, ease = glide) => {
    const i = Math.max(
      0,
      keys.findLastIndex((k) => k[0] <= t)
    )
    const [a, b] = [keys[i], keys[i + 1]]
    if (!b) return a.slice(1)
    const p = span(t, a[0], b[0], ease)
    return a.slice(1).map((v, n) => mix(v, b[n + 1], p))
  }
  const arc = (a, b, p, bow) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const k = Math.sin(Math.PI * p) * bow
    return [mix(a[0], b[0], p) - dy * k, mix(a[1], b[1], p) + dx * k]
  }
  /** Repeatable randomness: the same input always gives the same 0 to 1. */
  const rand = (a, b = 0) => {
    const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return x - Math.floor(x)
  }

  // ---------- Colour ----------
  const LIME = [201, 242, 107]
  const SKY = [97, 219, 253]
  const EMBER = [255, 107, 61]
  const INK = [32, 32, 32]
  const WHITE = [255, 255, 255]
  const rgb = (c) => `rgb(${c.map(Math.round).join(" ")})`
  const blend = (a, b, p) => a.map((v, i) => mix(v, b[i], p))
  const ramp = (stops, p) => {
    const x = clamp(p) * (stops.length - 1)
    const i = Math.min(stops.length - 2, Math.floor(x))
    return blend(stops[i], stops[i + 1], x - i)
  }

  // ---------- Actors ----------
  let el = {}
  const wide = {} // measured text widths
  const css = (node, style) => {
    node.memo ??= {}
    for (const key in style)
      if (node.memo[key] !== style[key])
        node.style.setProperty(key, (node.memo[key] = style[key]))
  }
  const seen = (node, on) =>
    css(node, { visibility: on ? "visible" : "hidden" })
  const put = (
    node,
    { x, y, w, h, s = 1, sy = s, turn = 0, o = 1, ...rest }
  ) => {
    const on = o > 0.002 && Math.abs(s) > 0.002
    seen(node, on)
    if (!on) return
    if (w !== undefined) css(node, { width: `${w}px`, height: `${h}px` })
    css(node, {
      opacity: o,
      transform: `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${turn}deg) scale(${s},${sy})`,
      ...rest,
    })
  }
  const a = (id, cls = "", html = "") =>
    `<div class="a ${cls}" data-a="${id}">${html}</div>`
  const letters = (id, text, cls = "") =>
    `<div class="a line2 ${cls}" data-a="${id}">${[...text].map((c) => `<span>${c}</span>`).join("")}</div>`

  /** A band of colour runs through the letters and leaves them in `final`.
   *  From `out` on they vanish in the same order. */
  function sweep(
    node,
    t,
    at,
    {
      gap = 0.03,
      final = INK,
      out = 99,
      outGap = 0.02,
      via = EMBER,
      head = [LIME, SKY],
    } = {}
  ) {
    const list = [...node.children]
    const on = t > at && t < out + list.length * outGap + 0.15
    seen(node, on)
    if (!on) return
    list.forEach((c, i) => {
      const p = (t - at - i * gap) / 0.5
      const q = span(t, out + i * outGap, out + i * outGap + 0.12)
      css(c, {
        opacity: clamp(p * 5) * (1 - q),
        color: rgb(ramp([...head, via, final, final], p)),
      })
    })
  }

  /** Four squares around a box, as on a selected layer. They come and go one
   *  at a time, at most four times a second. */
  function handles(t, on, x, y, w, h) {
    for (let i = 0; i < 4; i++) {
      const tick = Math.floor(t * 4 + i * 0.25)
      const show = on && rand(tick, i + 1) > 0.3
      put(el[`h${i}`], {
        x: x + (i % 2 ? 1 : -1) * (w / 2),
        y: y + (i < 2 ? -1 : 1) * (h / 2),
        o: show ? 1 : 0,
      })
    }
  }

  const place = ([x, y], down = 0) =>
    put(el.cursor, { x: x + 18, y: y + 18, w: 52, h: 52, s: 1 - down * 0.13 })

  /** Pins a w × h box to any four corners (top left, then clockwise). */
  function pin(node, w, h, [p0, p1, p2, p3]) {
    const [dx1, dx2, dx3] = [
      p1[0] - p2[0],
      p3[0] - p2[0],
      p0[0] - p1[0] + p2[0] - p3[0],
    ]
    const [dy1, dy2, dy3] = [
      p1[1] - p2[1],
      p3[1] - p2[1],
      p0[1] - p1[1] + p2[1] - p3[1],
    ]
    const det = dx1 * dy2 - dx2 * dy1
    const g = (dx3 * dy2 - dx2 * dy3) / det
    const k = (dx1 * dy3 - dx3 * dy1) / det
    const m = [
      (p1[0] - p0[0] + g * p1[0]) / w,
      (p1[1] - p0[1] + g * p1[1]) / w,
      0,
      g / w,
      (p3[0] - p0[0] + k * p3[0]) / h,
      (p3[1] - p0[1] + k * p3[1]) / h,
      0,
      k / h,
      0,
      0,
      1,
      0,
      p0[0],
      p0[1],
      0,
      1,
    ]
    css(node, {
      transform: `matrix3d(${m.map((v) => +v.toFixed(7)).join(",")})`,
    })
  }

  // ---------- Living colour ----------
  // Soft blobs on a tiny canvas; scaling it up does the blurring.
  const MESH_OPEN = [
    // colour, x, y, radius, drift
    [[214, 247, 140], 0.2, 0.02, 0.75, 0.05],
    [[97, 219, 253], 0.85, 0.2, 0.7, 0.07],
    [[255, 138, 209], 0.7, 0.95, 0.75, 0.06],
    [[255, 122, 80], 0.15, 0.95, 0.6, 0.08],
  ]
  const MESH_RISE = [
    [[97, 219, 253], 0.1, 0.92, 0.62, 0.05],
    [[64, 132, 255], 0.42, 1.12, 0.6, 0.06],
    [[201, 242, 107], 0.98, 1.08, 0.5, 0.05],
    [[97, 219, 253], 0.82, 0.8, 0.45, 0.08],
    [[255, 138, 100], 0.62, 1.22, 0.42, 0.05],
  ]
  function mesh(node, t, blobs, { rise = 1, base = "#ebedee" } = {}) {
    const c = node.getContext("2d")
    const [W, H] = [node.width, node.height]
    c.globalCompositeOperation = "source-over"
    c.fillStyle = base
    c.fillRect(0, 0, W, H)
    blobs.forEach(([color, x, y, r, drift], i) => {
      const cx = (x + Math.sin(t * 0.9 + i * 2.1) * drift) * W
      const cy =
        (y + Math.cos(t * 0.75 + i * 1.7) * drift + (1 - rise) * 0.9) * H
      const R = r * W * (0.94 + 0.06 * Math.sin(t * 1.3 + i))
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, R)
      const [k, m, n] = color
      // Many stops, so the falloff stays smooth and shows no rings.
      for (let j = 0; j <= 8; j++) {
        const q = j / 8
        g.addColorStop(q, `rgb(${k} ${m} ${n} / ${(1 - soft(q)) * 0.95})`)
      }
      c.fillStyle = g
      c.fillRect(0, 0, W, H)
    })
  }
  /** Fine still noise. It hides the steps in large gradients. */
  function grain(node) {
    const c = node.getContext("2d")
    const image = c.createImageData(node.width, node.height)
    for (let i = 0; i < image.data.length; i += 4) {
      const v = rand(i * 0.13, i * 0.0071) * 255
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v
      image.data[i + 3] = 13
    }
    c.putImageData(image, 0, 0)
  }

  // ---------- Things people save ----------
  const CARDS = [
    // art or note, width, height, x and y on the board seen from afar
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
  const AFAR = 0.52
  const home = (i) => [(CARDS[i][3] - 320) / AFAR, (CARDS[i][4] - 180) / AFAR]
  /** Where card i sits in the 3D stack. */
  const stacked = (i) => {
    if (i < 4) return [i * 30, -i * 12, i * 36]
    if (i < 8) return [130 + (i - 4) * 62, -44 - (i - 4) * 20, i * 36]
    return [390 + (i - 8) * 118, [-96, 0, -90, -12][i - 8], i * 36]
  }
  const dealt = (i) => 8.25 + i * 0.25

  const FOLDERS = ["Repos", "Design refs", "SaaS to try"]
  const folderImg = `<img src="assets/folder.svg" alt="">`
  const URL_TEXT = "github.com/open-ui-kit"
  const PROMPT = "Sort my loose notes into folders"
  const ROWS = [
    ["pink", "Star that icon repo", "Repos", 24.75],
    ["yellow", "Check type scales", "Design refs", 25],
    ["green", "Cancel free trial", "SaaS to try", 25.25],
  ]
  const FLIP = ["kit", "app", "saas", "poster", "type", "repo", "palette"]
  const SHAPES = [
    ["#ffffff", -1, -1, 27.5],
    ["#5c5c5c", 1, -1, 27.75],
    ["#c9c9c9", -1, 1, 28],
    ["#929292", 1, 1, 28.25],
  ]
  const burst = Array.from({ length: 84 }, (_, i) => ({
    turn: rand(i, 1) * Math.PI * 2,
    far: 90 + rand(i, 2) * 250,
    size: 5 + Math.floor(rand(i, 3) * 3) * 4,
    color: ["#61dbfd", "#00d4ff", "#0ab0f5", "#ffffff", "#c9f26b"][i % 5],
    life: 0.5 + rand(i, 4) * 0.5,
  }))

  const pictures = {}

  function mount(root) {
    const flips = (id) =>
      FLIP.map(
        (f) => `<img src="assets/${f}.jpg" alt="" data-flip="${id}">`
      ).join("")
    root.innerHTML =
      `<div class="ground canvas" data-a="ground"></div>` +
      // 1
      `<div class="open" data-a="open"><canvas data-a="mesh1" width="160" height="90"></canvas>
        ${[0, 1, 2].map((i) => `<div class="ghost" data-a="ghost${i}"><div></div></div>`).join("")}
        <canvas class="grain" data-a="grain1" width="640" height="360"></canvas>
        ${letters("lose1", "You save everything")}<hr data-a="cut0"><hr data-a="cut1"></div>` +
      `<canvas class="full" data-a="bits" width="1920" height="1080"></canvas>` +
      `<div class="a line2" data-a="lose2">${["Then", "it’s", "gone"].map((w) => `<span>${w}</span>`).join(" ")}</div>` +
      // 2
      `<div class="macro" data-a="macro"><div class="macro-in" data-a="macroIn">
        ${a("bar", "urlbar", `<i class="sheen" data-a="barSheen"></i>`)}
        ${a("site", "site")}
        <b class="big" data-a="address"></b><i class="caret2" data-a="addressCaret"></i>
        ${a("ext", "ext", logoMark(64))}
        <div class="drop" data-a="drop"><header><i></i><div><b>Open source UI kit</b><span>github.com</span></div></header>
          ${["Repos", "SaaS to try", "Design refs", "Launch ideas"].map((n, i) => `<div class="pick" data-a="pick${i}"><i class="sheen" data-a="pickSheen${i}"></i>${folderImg}<b>${n}</b></div>`).join("")}
        </div></div></div>` +
      a("chipL", "chip", `${folderImg}Repos`) +
      a("chipR", "chip", `${folderImg}SaaS to try`) +
      a("ring", "ring") +
      a(
        "chip",
        "chip main",
        `${folderImg}<span data-a="chipText"></span>${icon("checkCircle", 26, "var(--success)")}`
      ) +
      // 3 and 4
      `<div class="ground dots" data-a="dots"></div>` +
      `<canvas class="full" data-a="mosaic" width="1920" height="1080"></canvas>` +
      `<div class="deep" data-a="deep"><div class="space" data-a="space">${CARDS.map(
        ([name, w, h, , , tint], i) =>
          tint
            ? a(`card${i}`, `note ${tint}`, name)
            : name === "tokens"
              ? a(
                  `card${i}`,
                  "card plans",
                  `<b>Design tokens</b><span>Color, type, and spacing</span><i class="light" data-a="light${i}"></i>`
                )
              : a(
                  `card${i}`,
                  "card",
                  `<img src="assets/${name}.jpg" alt=""><i class="light" data-a="light${i}"></i>`
                )
      ).join("")}</div></div>` +
      ["Links", "Notes", "Images"]
        .map((w, i) => letters(`kind${i}`, w, "kind"))
        .join("") +
      letters("list", "A canvas, not a list") +
      a("marquee", "marquee") +
      // 5
      `<canvas class="full" data-a="mesh2" width="160" height="90"></canvas><canvas class="full grain" data-a="grain2" width="640" height="360"></canvas>` +
      `<canvas class="full" data-a="spray" width="1920" height="1080"></canvas>` +
      `<div class="full" data-a="trio">${FOLDERS.map((n, i) => a(`folder${i}`, "pix", folderImg) + `<b class="label mid" data-a="name${i}">${n}</b>`).join("")}
        ${letters("main1", "Everything you save")}${letters("main2", "has a place")}</div>` +
      // 6
      `<div class="full zoom" data-a="zoom">${a("glass", "glass", `<i class="sheen" data-a="glassSheen"></i>`)}<b class="ask" data-a="ask"></b><i class="caret2" data-a="askCaret"></i>${a("send2", "send2")}${a("arrow", "", icon("arrowUp", 18, "var(--white)"))}</div>` +
      letters("tidy", "Let your AI tidy up") +
      `<i class="rail" data-a="rail"></i>` +
      ROWS.map(
        ([tint, text, to], i) =>
          `<div class="task" data-a="task${i}"><i class="${tint}" data-a="paper${i}"></i><span data-a="taskText${i}">${[...text].map((c) => `<span>${c}</span>`).join("")}</span><em data-a="taskTo${i}">${folderImg}${to}</em></div>`
      ).join("") +
      `<span class="works" data-a="works">Works with Claude, ChatGPT, and Cursor</span>` +
      // 7
      `<div class="quad" data-a="quad">${flips("quad")}</div>` +
      [0, 1, 2, 3].map((i) => a(`x${i}`, "cross")).join("") +
      `<div class="mask" data-a="mask"><b class="wordmark" data-a="wordmark">${[..."markx"].map((c) => `<span>${c}</span>`).join("")}</b></div>` +
      a("tile", "tile") +
      SHAPES.map((_, i) => a(`shape${i}`, "shape", flips(`shape${i}`))).join(
        ""
      ) +
      letters("url", "markx.app", "url2") +
      [0, 1, 2, 3].map((i) => a(`h${i}`, "handle")).join("") +
      a(
        "cursor",
        "",
        `<svg viewBox="0 0 24 24"><path d="M4 3.5L20.5 9.8L13.2 13.2L9.8 20.5L4 3.5Z" fill="#202020" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`
      )
    el = {}
    root.querySelectorAll("[data-a]").forEach((n) => (el[n.dataset.a] = n))
    grain(el.grain1)
    grain(el.grain2)
    // The first card, read once for the dot picture.
    const image = root.querySelector(`[data-a="card0"] img`)
    const read = () => {
      const c = document.createElement("canvas")
      ;[c.width, c.height] = [DOTS_X, DOTS_Y]
      const g = c.getContext("2d", { willReadFrequently: true })
      g.drawImage(image, 0, 0, DOTS_X, DOTS_Y)
      pictures.kit = g.getImageData(0, 0, DOTS_X, DOTS_Y).data
    }
    ready = image.decode().then(read)
  }
  const DOTS_X = 38
  const DOTS_Y = 20
  let ready

  const logoMark = (size) =>
    `<svg style="width:${size}px;height:${size}px" viewBox="1 1 18 18" fill="none"><rect x="1" y="1" width="18" height="18" rx="4.5" fill="#262626"/><rect x="5.5" y="5.5" width="3.9375" height="3.9375" rx="1.125" fill="#fff"/><circle cx="12.53125" cy="7.46875" r="1.96875" fill="#fff" fill-opacity=".25"/><rect x="5.5" y="10.5625" width="3.9375" height="3.9375" rx="1.125" fill="#fff" fill-opacity=".75"/><rect x="10.5625" y="10.5625" width="3.9375" height="3.9375" rx="1.125" fill="#fff" fill-opacity=".5"/></svg>`

  const type = (node, text, n) => {
    const next = text.slice(0, Math.floor(n))
    if (node.textContent !== next) node.textContent = next
  }
  /** Width of the first `n` letters; fractions fall between two letters. */
  const upTo = (id, n) => {
    const list = wide[id]
    const i = clamp(Math.floor(n), 0, list.length - 1)
    return mix(
      list[i],
      list[Math.min(list.length - 1, i + 1)],
      n - Math.floor(n)
    )
  }

  // ---------- 1. It gets lost (0 to 4) ----------
  const COLS = 50
  /** How far down column c has been eaten, 0 to 1 and beyond. */
  const eaten = (c, t) => {
    const x = c / COLS
    const shape =
      0.5 +
      0.3 * Math.sin(x * 7 + 1) +
      0.16 * Math.sin(x * 17 + 2.4) +
      0.12 * (rand(c, 9) - 0.5)
    return (span(t, 1.95, 2.72) * 1.9 - shape * 0.9) * 1.05
  }
  function lost(t) {
    const on = t < 2.8
    css(el.open, { display: on ? "block" : "none" })
    const bits = el.bits.getContext("2d")
    seen(el.bits, on && t > 1.9)
    if (on) {
      mesh(el.mesh1, t + 3, MESH_OPEN, { base: "#cfe9ee" })
      const inset = span(t, 1.25, 1.95, glide)
      const s = mix(1.03 + t * 0.012, 0.86, inset)
      // A big soft folder turns behind the words, then slips apart in bands.
      const split = span(t, 1.5, 1.95, glide)
      const cuts = [mix(0, 0.27, split), mix(1, 0.7, split)]
      for (let i = 0; i < 3; i++) {
        const top = i === 0 ? 0 : cuts[i - 1]
        const bottom = i === 2 ? 1 : cuts[i]
        css(el[`ghost${i}`], {
          "clip-path": `inset(${top * 100}% 0 ${(1 - bottom) * 100}% 0)`,
          transform: `translateX(${[-46, 0, 58][i] * split}px)`,
        })
        css(el[`ghost${i}`].firstChild, {
          transform: `translate(${mix(-26, 22, span(t, 0, 2.6))}px,${mix(10, -6, span(t, 0, 2.6))}px) rotate(${mix(-9, 5, span(t, 0, 2.6))}deg) scale(${mix(1.12, 1.24, span(t, 0, 2.6))})`,
          "background-position": `${mix(0, 90, span(t, 0, 2.8))}% ${mix(0, 60, span(t, 0, 2.8))}%`,
        })
      }
      for (const i of [0, 1])
        css(el[`cut${i}`], { top: `${cuts[i] * 100}%`, opacity: split * 0.7 })
      sweep(el.lose1, t, 0.08, { final: WHITE, gap: 0.035, via: WHITE })
      css(el.lose1, { transform: `translate(-50%,-50%)` })

      const points = []
      bits.clearRect(0, 0, 1920, 1080)
      const cell = 640 / COLS
      for (let c = 0; c < COLS; c++) {
        const row = Math.round((eaten(c, t) * 360) / cell)
        const y = t < 1.95 ? 0 : clamp(row * cell, 0, 361)
        points.push(
          `${(c * cell).toFixed(2)}px ${y}px`,
          `${((c + 1) * cell).toFixed(2)}px ${y}px`
        )
        if (y <= 0 || y >= 360) continue
        const depth = 1 + Math.floor(rand(c, Math.floor(t * 20)) * 2.4)
        for (let d = 0; d < depth; d++) {
          bits.fillStyle = [
            "#c9f26b",
            "#61dbfd",
            "#4a5cff",
            "#ff6b3d",
            "#ff8ad1",
          ][Math.floor(rand(c + d * 3, 5 + Math.floor(t * 12)) * 5)]
          const k = 3 * s
          bits.fillRect(
            960 + (c * cell - 320) * k,
            540 + (y - d * cell - 180) * k,
            cell * k + 1,
            cell * k + 1
          )
        }
      }
      css(el.open, {
        transform: `scale(${s})`,
        "clip-path":
          t < 1.95
            ? "none"
            : `polygon(${points.join(",")},640px 361px,0px 361px)`,
      })
    }

    // Three words; the line opens up as each one lands.
    const words = [...el.lose2.children]
    const at = [2.5, 3, 3.25]
    const on2 = t >= 2.5 && t < 4.35
    seen(el.lose2, on2)
    if (on2) {
      let total = 0
      words.forEach((w, i) => {
        const p = span(t, at[i], at[i] + 0.3, land)
        const width = wide.lose2[i]
        const x = total
        total += (width + (i < 2 ? 12 : 0)) * p
        const q = span(t, 3.92 + i * 0.1, 4.08 + i * 0.1)
        css(w, {
          left: `${x}px`,
          opacity: clamp(p * 2) * (1 - q),
          transform: `translateY(${(1 - p) * 10}px)`,
        })
      })
      css(el.lose2, {
        width: `${total}px`,
        transform: `translate(-50%,-50%) scale(${1 + span(t, 2.5, 4) * 0.03})`,
      })
      handles(t, t < 3.95, 320, 180, total + 34, 74)
    }
  }

  // ---------- 2. Saving, seen very close (4 to 8) ----------
  function save(t) {
    const on = t > 3.95 && t < 7.2
    css(el.macro, { display: on ? "block" : "none" })
    // The view slides along the bar, then backs off to fit the whole list.
    const view = track(t, [
      [3.95, 640, 0, 1],
      [4.55, 52, 0, 1],
      [4.95, 34, 0, 1],
      [5.42, -560, 0, 1],
      [5.55, -566, 0, 1],
      [6.06, -290, -154, 0.68],
      [6.78, -290, -157, 0.68],
    ])
    view[0] += Math.sin(t * 2) * 1.6
    // Where a point of the page is on screen, so the cursor stays on target.
    const spot = (px, py) => [view[0] + px * view[2], view[1] + py * view[2]]
    const onLogo = spot(904, 184)
    const onRow = spot(968, 566)
    const aim =
      t < 5.8
        ? arc([700, 380], onLogo, span(t, 5.12, 5.42, land), -0.16)
        : t < 6.6
          ? arc(onLogo, onRow, span(t, 5.8, 6.24, glide), 0.12)
          : arc(onRow, [710, 330], span(t, 6.6, 6.9, leave), 0.1)
    if (on) {
      css(el.macroIn, {
        transform: `translate(${view[0]}px,${view[1]}px) scale(${view[2]})`,
      })
      put(el.bar, { x: 490, y: 180, w: 980, h: 100 })
      css(el.barSheen, {
        transform: `translateX(${mix(-160, 760, span(t, 4.05, 4.95, soft))}px) skewX(-14deg)`,
        opacity: 1 - span(t, 4.7, 5),
      })
      put(el.site, { x: 62, y: 180, s: pop(t, 4.3) })
      const n = span(t, 4.3, 5.05) * URL_TEXT.length
      type(el.address, URL_TEXT, n)
      css(el.addressCaret, {
        left: `${106 + upTo("address", Math.floor(n))}px`,
        opacity: t < 5.2 ? 1 : 0,
      })
      const hot = span(t, 5.25, 5.45, land)
      put(el.ext, {
        x: 900,
        y: 180,
        s: (1 + hot * 0.16) * (1 - press(t, 5.5) * 0.14),
        "box-shadow": `0 0 0 ${span(t, 5.5, 5.85, land) * 26}px rgb(97 219 253 / ${0.5 * (1 - span(t, 5.5, 5.9))})`,
      })
      const open = span(t, 5.52, 5.95, land)
      css(el.drop, {
        visibility: t > 5.5 ? "visible" : "hidden",
        "clip-path": `inset(0 0 ${(1 - open) * 100}% 0 round 30px)`,
        transform: `translateY(${(1 - open) * -30}px)`,
      })
      // Whichever row the cursor is over lights up, as in the real popup.
      const over = Math.floor(((aim[1] - view[1]) / view[2] - 352) / 84)
      for (let i = 0; i < 4; i++) {
        const lit = t > 5.9 && (t < 6.5 ? over === i : i === 2)
        const p = span(t, 5.66 + i * 0.07, 6 + i * 0.07, land)
        const chosen = i === 2
        const gone = chosen ? 0 : span(t, 6.62, 6.78)
        css(el[`pick${i}`], {
          opacity: p * (1 - gone) * (chosen ? 1 - span(t, 6.86, 6.92) : 1),
          transform: `translateY(${(1 - p) * 40}px) scale(${chosen ? 1 + span(t, 6.2, 6.4, land) * 0.03 - press(t, 6.5) * 0.04 : 1})`,
          background: lit ? "#ebedee" : "none",
        })
        css(el[`pickSheen${i}`], {
          opacity: chosen ? 1 : 0,
          transform: `translateX(${mix(-160, 460, span(t, 6.45, 6.85, soft))}px) skewX(-14deg)`,
        })
      }
      // Everything but the chosen row is wiped away from below.
      css(el.macro, {
        "clip-path": `inset(0 0 ${span(t, 6.62, 7, glide) * 100}% 0)`,
      })
    }
    if (t > 5.1 && t < 6.95) place(aim, press(t, t < 6 ? 5.5 : 6.5))

    // The row lets go of the list and becomes a chip between its neighbours.
    const p = span(t, 6.78, 7.18, glide)
    const big = pop(t, 7) * 0.12
    const shrink = span(t, 7.55, 7.86, leave)
    const live = t > 6.78 && t < 7.9
    const words = t < 7 ? "Design refs" : "Saved to Design refs"
    const n = t < 7 ? 99 : mix(8, 21, span(t, 7, 7.24))
    type(el.chipText, words, n)
    const rowAt = spot(892, 562)
    const width = mix(mix(310, 220, p), 372, span(t, 6.98, 7.24, land))
    put(el.chip, {
      x: mix(rowAt[0], 320, p),
      y: mix(rowAt[1], 180, p),
      w: width * (1 - shrink * 0.8),
      h: 60,
      s: (mix(0.9, 1.08, p) + big) * (1 - shrink * 0.55),
      o: live ? 1 - span(t, 7.78, 7.88) : 0,
    })
    // It starts lined up with the row's own icon and name.
    css(el.chip, { "padding-right": `${22 + 80 * (1 - p)}px` })
    css(el.chip.lastElementChild, { transform: `scale(${pop(t, 7.06)})` })
    const side = span(t, 6.95, 7.35, land)
    for (const [id, dir] of [
      ["chipL", -1],
      ["chipR", 1],
    ])
      put(el[id], {
        x: 320 + dir * (mix(440, 312, side) + shrink * 120),
        y: 180,
        o: live ? side * 0.6 * (1 - shrink) : 0,
      })
    const ring = span(t, 7.02, 7.5, land)
    put(el.ring, {
      x: 320,
      y: 180,
      w: 360 + ring * 60,
      h: 66 + ring * 60,
      o: t > 7.02 && t < 7.55 ? 1 - ring : 0,
    })
  }

  // ---------- 3. Dots become a card (7.7 to 8.4) ----------
  function dots(t) {
    const on = t > 7.66 && t < 8.42 && pictures.kit
    seen(el.mosaic, on)
    if (!on) return
    const c = el.mosaic.getContext("2d")
    c.clearRect(0, 0, 1920, 1080)
    const cell = (288 * 3) / DOTS_X
    const top = 540 - (cell * DOTS_Y) / 2
    const data = pictures.kit
    for (let y = 0; y < DOTS_Y; y++)
      for (let x = 0; x < DOTS_X; x++) {
        const born = 7.68 + rand(x, y) * 0.36
        const p = span(t, born, born + 0.12, land)
        if (!p) continue
        const i = (y * DOTS_X + x) * 4
        const tint = [LIME, SKY, EMBER, [255, 138, 209]][
          Math.floor(rand(y, x) * 4)
        ]
        const color = blend(
          tint,
          [data[i], data[i + 1], data[i + 2]],
          span(t, born + 0.1, born + 0.34)
        )
        const r = cell * mix(0.4, 0.74, span(t, 8.14, 8.32)) * p
        c.fillStyle = rgb(color)
        c.beginPath()
        c.arc(960 - 432 + (x + 0.5) * cell, top + (y + 0.5) * cell, r, 0, 7)
        c.fill()
      }
  }

  // ---------- 3 and 4. The stack, then the board (8.2 to 17) ----------
  function stack(t) {
    const on = t > 8.2 && t < 17
    css(el.deep, { display: on ? "block" : "none" })
    const flat = span(t, 11.45, 12.1, glide)

    // The view follows the newest card; every deal pushes it a little.
    const at = clamp((t - dealt(0)) / 0.25, 0, 11)
    const base = Math.floor(at)
    const p = land(at - base)
    const from = stacked(Math.max(0, base - 1))
    const to = stacked(base)
    const eye = from.map((v, i) => mix(v, to[i], p))
    const view = track(t, [
      [12.1, ...home(0), 1.22],
      [12.5, ...home(0), 1.22],
      [13, ...home(8), 1.3],
      [13.3, ...home(8), 1.3],
      [13.8, ...home(2), 1.22],
      [14, ...home(2), 1.22],
      [14.62, 0, 0, AFAR],
    ])
    const push = Math.sin(t * 1.4) * 6 * flat
    const zoom =
      mix(mix(1.02, 0.78, span(t, 9, 11.3, soft)), view[2], flat) *
      (1 + 0.012 * span(t, 14.6, 16.4))
    const ry = mix(
      mix(0, -28, span(t, 8.4, 9.2, soft)) + span(t, 9.2, 11.4) * 8,
      0,
      flat
    )
    const rx = mix(mix(0, 5, span(t, 8.4, 9.2, soft)), 0, flat)
    const cx = mix(eye[0], view[0] + push * (view[2] > 1 ? 1 : 0), flat)
    const cy = mix(eye[1], view[1], flat)
    const cz = mix(eye[2], 0, flat)
    const shift = mix(mix(0, -112, span(t, 8.3, 8.8, soft)), 0, flat)

    // The canvas grid shows once the view lies flat.
    const step = 20 * mix(1.22, zoom, flat)
    css(el.dots, {
      opacity: t < 17 ? span(t, 11.8, 12.3) : 0,
      "background-size": `${step}px ${step}px`,
      "background-position": `${320 - cx * zoom}px ${180 - cy * zoom}px`,
    })
    if (on) {
      css(el.space, {
        transform: `translate3d(${320 + shift}px,180px,0) scale(${zoom}) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(${-cx}px,${-cy}px,${-cz}px)`,
      })
      CARDS.forEach(([, w, h], i) => {
        const s0 = stacked(i)
        const b0 = home(i)
        const fly = span(
          t,
          11.45 + rand(i, 7) * 0.12,
          12 + rand(i, 7) * 0.12,
          glide
        )
        // Last, everything is pulled into the folder.
        const pull = 16.22 + rand(i, 3) * 0.3
        const q = span(t, pull, pull + 0.46, (v) => v ** 2.6)
        const [x, y] = arc(
          [mix(s0[0], b0[0], fly), mix(s0[1], b0[1], fly)],
          [0, 10],
          q,
          0.22
        )
        const born = dealt(i)
        const drop = i ? 1 + (1 - span(t, born, born + 0.22, land)) * 0.16 : 1
        const caught = t > 15.5 && inside(CARDS[i][3], CARDS[i][4], t)
        const node = el[`card${i}`]
        const live = t >= born && q < 1
        seen(node, live)
        if (!live) return
        css(node, {
          // Drawn three times larger and scaled down: 3D layers are otherwise
          // painted small and blow up blurred.
          width: `${w * 3}px`,
          height: `${h * 3}px`,
          transform: `translate3d(${x}px,${y}px,${mix(s0[2], 0, fly)}px) translate(-50%,-50%) rotate(${q * (i % 2 ? 50 : -50)}deg) scale(${(drop * mix(1, 0.12, q)) / 3})`,
          outline: caught ? "21px solid #3b82f6" : "0px solid #3b82f6",
        })
        const light = el[`light${i}`]
        if (light) {
          const when = { 0: 12.05, 8: 12.75, 2: 13.55 }[i]
          const g = when ? span(t, when, when + 0.75, soft) : 1
          css(light, {
            opacity: when && t > 11.7 ? (1 - g) * 0.95 : 0,
            "background-position": `0 ${g * 100}%`,
          })
        }
      })
    }

    // What was dealt, named beside the stack.
    ;[
      [8.8, 9.12],
      [9.5, 10.12],
      [10.5, 11.3],
    ].forEach(([from, out], i) => {
      sweep(el[`kind${i}`], t, from - 0.2, { gap: 0.03, out, outGap: 0.015 })
    })

    sweep(el.list, t, 14.35, { gap: 0.024, out: 15.42, outGap: 0.01 })
    css(el.list, {
      transform: `translate(-50%,-50%) scale(${1 + span(t, 14.3, 15.6) * 0.02})`,
    })

    // One selection around everything.
    const m = sweepBox(t)
    put(el.marquee, {
      x: (m[0] + m[2]) / 2,
      y: (m[1] + m[3]) / 2,
      w: m[2] - m[0],
      h: m[3] - m[1],
      o: t > 15.5 && t < 16.4 ? 1 - span(t, 16.22, 16.36) : 0,
    })
    if (t > 15.15 && t < 16.6)
      place(
        t < 15.5
          ? arc([-60, 140], [10, 10], span(t, 15.15, 15.45, land), 0.2)
          : t < 16.15
            ? [m[2], m[3]]
            : arc([m[2], m[3]], [720, 400], span(t, 16.2, 16.55, leave), 0.1),
        t > 15.45 && t < 16.1 ? 0.7 : 0
      )
  }
  const sweepBox = (t) => {
    const p = span(t, 15.5, 16.05, glide)
    return [10, 10, mix(12, 630, p), mix(12, 350, p)]
  }
  const inside = (x, y, t) => {
    const m = sweepBox(t)
    return x < m[2] && y < m[3]
  }

  // ---------- 5. A place for all of it (16.3 to 21) ----------
  function belongs(t) {
    const on = t > 16.3 && t < 21.1
    css(el.trio, { display: on ? "block" : "none" })
    // Colour floods up with the hit and stays for the prompt.
    const flood = t > 17 && t < 24.6
    seen(el.mesh2, flood)
    seen(el.grain2, flood)
    if (flood) {
      const fade = 1 - span(t, 24, 24.5, soft)
      mesh(el.mesh2, t, MESH_RISE, {
        rise: span(t, 17, 18.6, land) * 1.02 + span(t, 20.4, 21.4, soft) * 0.32,
      })
      css(el.mesh2, { opacity: fade })
      css(el.grain2, { opacity: fade })
    }
    // The folder's own pixels fly off it.
    const spray = el.spray.getContext("2d")
    const flying = t >= 17 && t < 18.05
    seen(el.spray, flying)
    if (flying) {
      spray.clearRect(0, 0, 1920, 1080)
      for (const b of burst) {
        const p = clamp((t - 17) / b.life)
        if (p >= 1) continue
        const d = 60 + land(p) * b.far
        const size = b.size * 3 * (p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4)
        // On a grid, like the folder.
        const snap = (v) => Math.round(v / 12) * 12
        spray.fillStyle = b.color
        spray.fillRect(
          snap(960 + Math.cos(b.turn) * d * 3.2) - size / 2,
          snap(560 + Math.sin(b.turn) * d * 2.3 + p * p * 160) - size / 2,
          size,
          size
        )
      }
    }
    if (!on) return
    const row = span(t, 17.5, 17.98, glide)
    const k = knock(t, 17)
    FOLDERS.forEach((_, i) => {
      const side = i - 1
      const out = i === 1 ? 1 : span(t, 17.72, 18.15, land)
      const rise = i === 1 ? pop(t, 16.35) : out
      const breath = Math.sin(t * 2.6 + i * 1.3) * 1.8 * span(t, 18.2, 18.9)
      const size = mix(180, 84, row) * rise
      const x = 320 + side * 170 * out
      const y = mix(184, 86, row) + breath
      const hit = i === 1 ? k : 0
      put(el[`folder${i}`], {
        x,
        y: y + hit * 14,
        w: size,
        h: size,
        s: 1 + hit * 0.16,
        sy: 1 - hit * 0.24,
        o: i === 1 || t > 17.72 ? 1 : 0,
      })
      const label = span(t, 17.95, 18.15)
      css(el[`name${i}`], {
        opacity: label,
        transform: `translate(${x}px,${y + 56}px) translate(-50%,-50%)`,
      })
    })
    sweep(el.main1, t, 17.92, { gap: 0.022, head: [WHITE, WHITE] })
    sweep(el.main2, t, 18.42, { gap: 0.026, head: [WHITE, WHITE] })
    const swell = 1 + span(t, 18, 20.4) * 0.025
    css(el.main1, { transform: `translate(-50%,-50%) scale(${swell})` })
    css(el.main2, { transform: `translate(-50%,-50%) scale(${swell})` })
    if (t > 18.9 && t < 20.4)
      handles(t, true, 320, 246, wide.main1 * swell + 26, 146)
    // It all melts into the colour behind it.
    const melt = span(t, 20.4, 20.95, soft)
    css(el.trio, {
      filter: melt ? `blur(${melt * 16}px) saturate(${1 + melt * 2})` : "none",
      opacity: 1 - span(t, 20.55, 20.98),
      transform: `scale(${1 + melt * 0.12})`,
    })
  }

  // ---------- 6. Ask your AI (21 to 26.4) ----------
  const ASK_X = 118
  function ask(t) {
    const on = t > 20.8 && t < 24.25
    css(el.zoom, { display: on ? "block" : "none" })
    if (on) {
      const n = clamp(
        span(t, 21.12, 21.5) * 5 + span(t, 21.5, 22.98) * (PROMPT.length - 5),
        0,
        PROMPT.length
      )
      // Snap right up to the letters, ride along, snap back.
      const q = span(t, 21.42, 21.6, glide) * (1 - span(t, 23, 23.2, glide))
      const z = Math.exp(q * Math.log(4.7))
      const at = ASK_X + upTo("ask", n)
      const wx = mix(320, at, q)
      const sx = mix(320, 440, q)
      css(el.zoom, {
        transform: `translate(${sx}px,180px) scale(${z}) translate(${-wx}px,-180px)`,
        opacity: span(t, 20.85, 21.05) * (1 - span(t, 24.05, 24.22)),
      })
      const shut = span(t, 23.98, 24.22, leave)
      put(el.glass, {
        x: 320,
        y: 180,
        w: 452 * (1 - shut * 0.3),
        h: 62,
        s: 0.9 + 0.1 * pop(t, 20.9) + press(t, 23.5) * 0.02,
      })
      css(el.glassSheen, {
        transform: `translateX(${mix(-160, 560, (t * 0.55) % 1)}px) skewX(-14deg)`,
      })
      type(el.ask, PROMPT, n + 0.001)
      // The arrow turns, then sweeps the words away as it goes.
      const run = span(t, 23.62, 24, glide)
      const ax = mix(515, ASK_X - 4, run)
      css(el.ask, {
        "clip-path": run
          ? `inset(-10px ${Math.max(0, ASK_X + upTo("ask", 99) - ax + 12)}px -10px -4px)`
          : "none",
      })
      css(el.askCaret, {
        left: `${ASK_X + 2 + upTo("ask", Math.floor(n))}px`,
        opacity: t < 23.2 && (t < 23 || Math.floor(t * 4) % 2) ? 1 : 0,
      })
      const hover = span(t, 23.22, 23.34, land) * (1 - span(t, 23.5, 23.6))
      put(el.send2, {
        x: 515,
        y: 180,
        s:
          (1 + hover * 0.1 - press(t, 23.5) * 0.2) *
          (1 - span(t, 23.66, 23.86, leave)),
      })
      put(el.arrow, {
        x: ax,
        y: 180,
        turn: -90 * span(t, 23.52, 23.66, land),
        filter: run ? "brightness(0)" : "none",
        o: 1 - span(t, 23.94, 24.02),
      })
    }
    if (t > 23 && t < 23.95)
      place(
        t < 23.58
          ? arc([700, 400], [525, 192], span(t, 23.02, 23.36, land), -0.16)
          : arc([525, 192], [710, 340], span(t, 23.58, 23.86, leave), 0.12),
        press(t, 23.5)
      )

    // The answer, one line per note.
    const out = 26.02
    sweep(el.tidy, t, 24.1, { gap: 0.022, out, outGap: 0.012 })
    const up = span(t, 24.38, 24.72, glide)
    css(el.tidy, {
      transform: `translate(${mix(-50, 0, up)}%,-50%) scale(${mix(1, 0.72, up)})`,
      left: `${mix(320, 108, up)}px`,
      top: `${mix(180, 84, up)}px`,
    })
    const listed = t > 24.6 && t < 26.6
    css(el.rail, {
      opacity: listed ? 0.22 * (1 - span(t, out, out + 0.2)) : 0,
      transform: `scaleY(${span(t, 24.7, 25.45, land)})`,
    })
    ROWS.forEach(([, , , at], i) => {
      const node = el[`task${i}`]
      const p = span(t, at - 0.12, at + 0.24, land)
      const gone = span(t, out + 0.05 + i * 0.05, out + 0.25 + i * 0.05, leave)
      seen(node, p > 0 && gone < 1)
      if (!p || gone === 1) return
      css(node, {
        opacity: clamp(p * 2) * (1 - gone),
        transform: `translate(${(1 - p) * 26 - gone * 40}px,0)`,
      })
      ;[...el[`taskText${i}`].children].forEach((c, j) =>
        css(c, {
          opacity: clamp((t - at - j * 0.016 + 0.1) * 9),
          color: rgb(
            ramp([LIME, SKY, EMBER, INK], (t - at - j * 0.016) / 0.42)
          ),
        })
      )
      css(el[`paper${i}`], {
        transform: `rotate(${mix(-24, [-6, 4, 9][i], p)}deg) scale(${pop(t, at)})`,
      })
      css(el[`taskTo${i}`], {
        opacity: span(t, at + 0.12, at + 0.26),
        transform: `translateX(${(1 - span(t, at + 0.12, at + 0.45, land)) * -30}px)`,
      })
    })
    const w = span(t, 25.45, 25.75) * (1 - span(t, out, out + 0.2))
    css(el.works, {
      opacity: w,
      "background-position": `${100 - span(t, 25.4, 26.5) * 200}% 0`,
    })
  }

  // ---------- 7. The name (26.4 to 32) ----------
  const flip = (node, t, k = 0, speed = 8) => {
    const now = (Math.floor(t * speed) + k * 3) % FLIP.length
    ;[...node.querySelectorAll("img")].forEach((img, i) =>
      css(img, { visibility: i === now ? "inherit" : "hidden" })
    )
  }
  function name(t) {
    // A picture dropped in at an angle; its corners pull it straight.
    const on = t > 26.35 && t < 27.42
    seen(el.quad, on)
    const lerp = (A, B, p) =>
      A.map((c, i) => c.map((v, j) => mix(v, B[i][j], p)))
    const box = (w, h) => [
      [320 - w / 2, 180 - h / 2],
      [320 + w / 2, 180 - h / 2],
      [320 + w / 2, 180 + h / 2],
      [320 - w / 2, 180 + h / 2],
    ]
    const thrown = [
      [120, -120],
      [610, 40],
      [500, 330],
      [30, 210],
    ]
    const tilt = [
      [196, 62],
      [452, 96],
      [488, 286],
      [160, 300],
    ]
    let c = lerp(thrown, tilt, span(t, 26.38, 26.62, land))
    c = lerp(c, box(300, 188), span(t, 26.6, 26.95, glide))
    c = lerp(
      c,
      [
        [214, 118],
        [402, 84],
        [438, 252],
        [236, 284],
      ],
      span(t, 26.95, 27.1, soft)
    )
    c = lerp(c, box(170, 170), span(t, 27.08, 27.32, glide))
    if (on) {
      // Large pictures change four times a second at most: easy on the eyes.
      flip(el.quad, t, 0, 4)
      pin(el.quad, 400, 252, c)
      css(el.quad, { opacity: 1 - span(t, 27.3, 27.42) })
    }
    c.forEach(([x, y], i) =>
      put(el[`x${i}`], { x, y, o: on && t > 26.5 && t < 27.34 ? 1 : 0 })
    )

    // The tile takes its place; four windows flip until each finds its tone.
    const lockW = 124 + 24 + wide.wordmark
    const lockX = 320 - lockW / 2 + 62
    const [size, x, y] = track(t, [
      [27.2, 190, 320, 180],
      [28.5, 200, 320, 180],
      [28.98, 111.6, lockX, 180],
      [29.4, 111.6, lockX, 180],
      [29.85, 111.6, lockX, 147],
    ])
    const hits = SHAPES.reduce((sum, h) => sum + knock(t, h[3]), 0)
    put(el.tile, {
      x,
      y,
      w: size,
      h: size,
      s: 1 - hits * 0.02,
      o: span(t, 27.24, 27.36),
      "border-radius": `${size * 0.25}px`,
      "box-shadow": `inset 0 0 0 ${size / 18}px rgb(56 56 56 / ${span(t, 28.4, 28.8)})`,
    })
    SHAPES.forEach(([fill, sx, sy, at], i) => {
      const node = el[`shape${i}`]
      const edge = 0.21875 * size
      put(node, {
        x: x + sx * 0.140625 * size,
        y: y + sy * 0.140625 * size,
        w: edge,
        h: edge,
        s: pop(t, 27.26 + i * 0.03) + knock(t, at) * 0.22,
        o: t > 27.26 ? 1 : 0,
        "border-radius": `${edge * (i === 1 ? 0.5 : 0.2857)}px`,
        background: fill,
      })
      if (t > 27.2 && t < at) flip(node, t, i + 1)
      else
        [...node.children].forEach((img) => css(img, { visibility: "hidden" }))
    })
    css(el.mask, {
      visibility: t > 28.56 ? "visible" : "hidden",
      transform: `translate(${x + size / 2 + 2}px,${y}px) translateY(-50%)`,
    })
    ;[...el.wordmark.children].forEach((node, i) => {
      const p = span(t, 28.6 + i * 0.05, 29.05 + i * 0.05, land)
      css(node, {
        opacity: clamp(p * 2),
        transform: `translateX(${(1 - p) * -90}px)`,
        color: rgb(
          ramp([SKY, LIME, EMBER, INK, INK], (t - 28.62 - i * 0.06) / 0.75)
        ),
      })
    })
    css(el.wordmark, { left: `${lockX + 62 + 24 - (lockX + 111.6 / 2 + 2)}px` })
    sweep(el.url, t, 29.5, { gap: 0.03, final: [92, 92, 92] })
  }

  /** Measures text. Call after mount, and again once fonts have loaded. */
  function fit() {
    const measure = (host, text) => {
      const probe = host.cloneNode()
      probe.removeAttribute("data-a")
      probe.removeAttribute("style")
      probe.style.cssText =
        "position:absolute;left:0;top:0;width:auto;visibility:hidden;transform:none"
      probe.textContent = text
      host.after(probe)
      const width = probe.offsetWidth
      probe.remove()
      return width
    }
    const hidden = [el.macro, el.trio, el.zoom, el.open]
    const was = hidden.map((n) => n.style.display)
    hidden.forEach((n) => (n.style.display = "block"))
    wide.address = [...URL_TEXT, ""].map((_, i) =>
      measure(el.address, URL_TEXT.slice(0, i))
    )
    wide.ask = [...PROMPT, ""].map((_, i) =>
      measure(el.ask, PROMPT.slice(0, i))
    )
    wide.main1 = el.main1.offsetWidth
    wide.lose2 = [...el.lose2.children].map((w) => w.offsetWidth)
    // Letters lose kerning when split; put it back in the name.
    const list = [...el.wordmark.children]
    const plain = el.wordmark.cloneNode()
    plain.textContent = "markx"
    el.wordmark.after(plain)
    const scale = plain.getBoundingClientRect().width / plain.offsetWidth || 1
    const range = document.createRange()
    const left = list.map((_, i) => {
      range.setStart(plain.firstChild, i)
      range.setEnd(plain.firstChild, i + 1)
      return range.getBoundingClientRect().left / scale
    })
    list.forEach((c) => (c.style.marginLeft = "0px"))
    list.forEach((c, i) => {
      if (i)
        c.style.marginLeft = `${left[i] - left[0] - (c.offsetLeft - list[0].offsetLeft)}px`
    })
    wide.wordmark = plain.offsetWidth
    plain.remove()
    hidden.forEach((n, i) => (n.style.display = was[i]))
  }

  function render(t) {
    seen(el.cursor, false)
    handles(t, false, 0, 0, 0, 0)
    lost(t)
    save(t)
    dots(t)
    stack(t)
    belongs(t)
    ask(t)
    name(t)
  }

  return { mount, fit, render, ready: () => ready }
})()
