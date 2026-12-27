// The moving video. FILM.mount(el) builds every actor once; FILM.render(t)
// places all of them for second t. Nothing depends on the previous frame, so
// any moment can be shown, scrubbed or recorded on its own.
//
// One white shape runs through scenes 1 and 2 (tab, popup, canvas), its blue
// favicon becomes the tick and then the first card, and the board ends up
// inside the folder.

const FILM = (() => {
  // ---------- Time helpers ----------
  const clamp = (x) => Math.min(1, Math.max(0, x))
  const mix = (a, b, p) => a + (b - a) * p
  const linear = (p) => p
  const land = (p) => 1 - (1 - p) ** 4 // things that arrive
  const leave = (p) => p ** 3 // things that go away
  const glide = (p) => (p < 0.5 ? 8 * p ** 4 : 1 - (2 - 2 * p) ** 4 / 2) // views
  /** 0 to 1 between two times. */
  const span = (t, from, to, ease = linear) =>
    ease(clamp((t - from) / (to - from)))
  /** In, hold, out. */
  const show = (t, a, b, c, d) =>
    span(t, a, b, land) * (1 - span(t, c, d, leave))
  /** Springs from 0 to 1 starting on `at`. Paper: about 5% over; pop: 12%. */
  const paper = (t, at) =>
    t < at ? 0 : 1 - Math.exp(-13 * (t - at)) * Math.cos(12 * (t - at))
  const pop = (t, at) =>
    t < at ? 0 : 1 - Math.exp(-10 * (t - at)) * Math.cos(15 * (t - at))
  /** A knock that dies out: 0, then a dip, then rest. */
  const knock = (t, at) =>
    t < at ? 0 : Math.exp(-11 * (t - at)) * Math.sin(20 * (t - at))
  /** A press: down just before `at`, up just after. */
  const press = (t, at) =>
    span(t, at - 0.07, at, land) * (1 - span(t, at + 0.06, at + 0.24, land))

  /** Keyframes [time, ...values]; moves only between neighbours that differ. */
  const track = (t, keys, ease = glide) => {
    let i = keys.findLastIndex((k) => k[0] <= t)
    if (i < 0) i = 0
    const a = keys[i]
    const b = keys[i + 1]
    if (!b) return a.slice(1)
    const p = span(t, a[0], b[0], ease)
    return a.slice(1).map((v, n) => mix(v, b[n + 1], p))
  }
  const color = (a, b, p) =>
    `rgb(${a.map((v, i) => Math.round(mix(v, b[i], p))).join(" ")})`
  /** A point between two others, bowed to one side like a hand would move. */
  const arc = (a, b, p, bow) => {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const k = Math.sin(Math.PI * p) * bow
    return [mix(a[0], b[0], p) - dy * k, mix(a[1], b[1], p) + dx * k]
  }

  const INK = [32, 32, 32]
  const WHITE = [255, 255, 255]
  const CANVAS = [235, 237, 238]
  const GREY = [58, 58, 58]
  const BLUE = [97, 219, 253]
  const GREEN = [22, 163, 74]

  // ---------- Actors ----------
  let el = {}
  let wordWidth = 0

  /** Writes a style only when it changed. */
  const css = (node, style) => {
    for (const key in style) {
      const value = style[key]
      node.memo ??= {}
      if (node.memo[key] === value) continue
      node.memo[key] = value
      node.style.setProperty(key, value)
    }
  }
  /** Places an actor by its centre. Hidden when it can't be seen. */
  const put = (
    node,
    { x, y, w, h, s = 1, sy = s, turn = 0, o = 1, ...rest }
  ) => {
    const seen = o > 0.002 && Math.abs(s) > 0.002
    css(node, { visibility: seen ? "visible" : "hidden" })
    if (!seen) return
    if (w !== undefined) css(node, { width: `${w}px`, height: `${h}px` })
    css(node, {
      opacity: o,
      transform: `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${turn}deg) scale(${s},${sy})`,
      ...rest,
    })
  }
  const words = (id, text, cls = "") =>
    `<div class="words ${cls}" data-a="${id}">${text
      .split(" ")
      .map((w) => `<span>${w}</span>`)
      .join(" ")}</div>`
  /** Words rise in one after another, then leave together. */
  const say = (node, t, from, to, gap = 0.07) => {
    const seen = t > from - 0.05 && t < to + 0.22
    css(node, { visibility: seen ? "visible" : "hidden" })
    if (!seen) return
    const out = span(t, to, to + 0.2, leave)
    ;[...node.children].forEach((w, i) => {
      const p = span(t, from + i * gap - 0.05, from + i * gap + 0.4, land)
      css(w, {
        opacity: clamp(p * 1.6) * (1 - out),
        transform: `translateY(${(1 - p) * 34 - out * 18}px)`,
      })
    })
  }
  const type = (node, text, p) => {
    const next = text.slice(0, Math.round(text.length * p))
    if (node.textContent !== next) node.textContent = next
  }

  // ---------- Scene data ----------
  const IDLE = [
    // title, centre x, centre y, colour, pops at, row, slot
    ["Free icon set", 128, 75, "--yellow", 0.5, 0, 2],
    ["Try this SaaS", 518, 117, "--green", 0.75, 1, 1],
    ["New on X", 158, 259, "--green", 1, 1, 2],
    ["Type scales", 358, 51, "--pink", 1.125, 1, 0],
    ["Motion refs", 528, 245, "--pink", 1.25, 2, 0],
    ["Pricing refs", 338, 311, "--yellow", 1.375, 2, 1],
  ]
  const ROWS = [
    [
      -40,
      26,
      "Hero sections",
      "Dark mode refs",
      0,
      "Color tools",
      "Font pairs",
    ],
    [-96, 70, 0, 0, 0, "Button states", "Bento grids"],
    [-20, 114, 0, 0, "Shader demos", "Figma plugins", "CLI starter"],
    [
      -70,
      246,
      "Empty states",
      "Vibe coding",
      0,
      "AI agent repo",
      "Landing refs",
    ],
    [
      -30,
      290,
      "Auth starter",
      "Chart library",
      "Form patterns",
      "Side projects",
      "Grid systems",
    ],
    [
      -90,
      334,
      "Launch on X",
      "Onboarding refs",
      "Open source CRM",
      "Table component",
      "Indie apps",
    ],
  ]
  const slotX = (row, i) => ROWS[row][0] + i * 154 + 73
  const drift = (row, t) => (row % 2 ? -11 : 11) * (t - 2.2)
  const EXTRAS = ROWS.flatMap((r, row) =>
    r.slice(2).flatMap((name, i) => (name ? [{ name, row, i }] : []))
  ).map((x, n) => ({ ...x, at: 1.5 + ((n * 7) % 23) * 0.02 }))

  const KEYS = [174, 342, 488]
  const FOLDERS = ["Repos", "Design refs", "SaaS to try"]
  const LOOSE = [
    // text, colour, centre, turn, lands in its folder at
    ["Star that icon repo", "pink", 112, 88, -6, 24.5],
    ["Check type scales", "yellow", 324, 136, 4, 24.75],
    ["Cancel free trial", "green", 522, 76, 9, 25],
  ]
  const TOOLS = [
    // icon, fill, icon colour, side, lands at
    ["link", "#fff", "var(--ink)", -1, -1, 27.25],
    ["note", "#5c5c5c", "#fff", 1, -1, 27.5],
    ["image", "#c9c9c9", "var(--ink)", -1, 1, 27.75],
    ["folder", "#929292", "var(--ink)", 1, 1, 28],
  ]
  const PROMPT = "Sort my loose notes into folders"

  const a = (id, cls = "", html = "") =>
    `<div class="a ${cls}" data-a="${id}">${html}</div>`

  function mount(root) {
    root.innerHTML =
      `<div class="ground ink"></div>` +
      EXTRAS.map((x, i) => a(`extra${i}`, "crowd", x.name)).join("") +
      IDLE.map((x, i) =>
        a(
          `idle${i}`,
          "crowd",
          `<i style="background:var(${x[3]})"></i><b>${x[0]}</b>`
        )
      ).join("") +
      words("question", "Where did I save that?", "light") +
      ["Cmd", "Shift", "S"].map((k, i) => a(`key${i}`, "key", k)).join("") +
      a(
        "win",
        "win",
        `<div class="picker" data-a="picker"><p>${icon("search", 22, "var(--ink-muted)")}Search folders...</p>${FOLDERS.toSorted(
          (x) => (x === "Design refs" ? -1 : 0)
        )
          .map(
            (n, i) =>
              `<div data-a="row${i}">${folder(28)}<b>${n}</b>${i ? "" : `<span data-a="rowCheck">${icon("check", 22, "var(--ink)")}</span>`}</div>`
          )
          .join("")}</div><hr data-a="rule">`
      ) +
      `<b class="label" data-a="title">Open source UI kit</b><span class="label soft" data-a="host">github.com</span>` +
      a("close", "", icon("close", 30, "var(--ink-muted)")) +
      words("saved", "Saved to Design refs", "saved-text") +
      `<u class="label soft" data-a="open">Open folder</u>` +
      `<div class="ground canvas" data-a="home"></div>` +
      `<div class="screen" data-a="screen"><div class="ground flat"></div><div class="ground dots" data-a="dots"></div>
        <div class="world" data-a="world">
          <div class="a card" data-a="kit" style="--r:14.5px"><img src="assets/kit.jpg" alt=""></div>
          <div class="a card plans" data-a="plans" style="--r:14.5px"><b>Design tokens</b><span>Color, type, and spacing</span></div>
          <div class="a card" data-a="saas" style="--r:14.5px"><img src="assets/saas.jpg" alt=""></div>
          <div class="a note yellow" data-a="note"><span data-a="noteText"></span><i class="caret" data-a="caret"></i></div>
          <div class="a card" data-a="app" style="--r:16px"><img src="assets/app.jpg" alt=""></div>
        </div><div class="rim" data-a="rim"></div></div>` +
      a(
        "gem",
        "gem",
        `<img src="assets/kit.jpg" alt="" data-a="gemPhoto"><span data-a="tick">${icon("check", 36, "var(--white)")}</span>`
      ) +
      words("list", "A canvas, not a list") +
      words("kinds", "Links, notes, images") +
      LOOSE.map((n, i) => a(`loose${i}`, `note ${n[1]}`, n[0])).join("") +
      FOLDERS.map(
        (n, i) =>
          a(`folder${i}`, "", folder(200)) +
          `<b class="label mid" data-a="name${i}">${n}</b>`
      ).join("") +
      `<span class="label mid soft" data-a="count">3 bookmarks, 1 note, 1 image</span>` +
      words("main1", "Everything you save", "main") +
      words("main2", "has a place", "main") +
      words("tidy", "Or let your AI tidy up") +
      `<div class="ground blue" data-a="blue"></div>` +
      a(
        "pill",
        "pill",
        `<span class="hint" data-a="hint">Ask your AI</span><span class="typed" data-a="typed"></span>`
      ) +
      a("send", "send", icon("arrowUp", 24, "var(--white)")) +
      words("apps", "Works with Claude, ChatGPT, and Cursor", "apps") +
      `<div class="mask" data-a="mask"><b class="wordmark" data-a="wordmark">${[..."markx"].map((c) => `<span>${c}</span>`).join("")}</b></div>` +
      a("tile", "tile") +
      TOOLS.map((x, i) =>
        a(`tool${i}`, "tool", `<span>${icon(x[0], 50, x[2])}</span>`)
      ).join("") +
      words("url", "markx.app", "url-line") +
      a(
        "cursor",
        "",
        `<svg viewBox="0 0 24 24"><path d="M4 3.5L20.5 9.8L13.2 13.2L9.8 20.5L4 3.5Z" fill="#202020" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`
      )
    el = {}
    root.querySelectorAll("[data-a]").forEach((n) => (el[n.dataset.a] = n))
  }

  // ---------- Scenes 1 and 2: tabs, shortcut, popup ----------
  function tabs(t) {
    EXTRAS.forEach((x, i) => {
      const cx = slotX(x.row, x.i) + drift(x.row, t)
      const cy = ROWS[x.row][1]
      const far = Math.hypot(cx - 320, cy - 180) / 380
      const gone = span(t, 3 + far * 0.16, 3.22 + far * 0.16, leave)
      put(el[`extra${i}`], {
        x: cx,
        y: cy,
        w: 146,
        h: 36,
        s: paper(t, x.at) * (1 - gone),
      })
    })
    IDLE.forEach(([, x, y, , at, row, i], n) => {
      const p = span(t, 1.5, 1.95, glide)
      const cx = mix(x, slotX(row, i) + drift(row, t), p)
      const cy = mix(y, ROWS[row][1], p)
      const far = Math.hypot(cx - 320, cy - 180) / 380
      const gone = span(t, 3 + far * 0.16, 3.22 + far * 0.16, leave)
      const node = el[`idle${n}`]
      put(node, {
        x: cx,
        y: cy + Math.sin(t * 2 + n) * 1.5 * (1 - p),
        w: mix(176, 146, p),
        h: mix(42, 36, p),
        s: pop(t, at) * (1 - gone),
        color: color(WHITE, [166, 166, 166], p),
        "font-size": `${mix(16, 14, p)}px`,
      })
      css(node.firstChild, {
        width: `${mix(16, 0, p)}px`,
        "margin-right": `${mix(10, 0, p)}px`,
      })
    })
    say(el.question, t, 2, 2.92, 0.06)

    KEYS.forEach((x, i) => {
      const p = span(t, 3.55 + i * 0.08, 3.98 + i * 0.04, land)
      const out = span(t, 4.66 + i * 0.03, 4.92 + i * 0.03, leave)
      const down = press(t, 4.5)
      put(el[`key${i}`], {
        x,
        y: 230 + (1 - p) * 210 + down * 6 + out * 210,
        w: i === 2 ? 104 : 148,
        h: 104,
        s: 1 - down * 0.06,
        o: t < 3.5 || t > 5.1 ? 0 : 1,
        background: i === 2 ? color(WHITE, BLUE, span(t, 4.44, 4.5)) : "#fff",
      })
    })
  }

  // time, centre x, y, width, height, radius, padding, favicon, gap, title scale, header y
  const WIN = [
    [0, 320, 180, 540, 112, 28, 30, 50, 22, 2.1, 56],
    [0.4, 320, 180, 540, 112, 28, 30, 50, 22, 2.1, 56],
    [0.95, 320, 177, 240, 50, 13, 14, 22, 10, 0.9, 25],
    [1.5, 320, 177, 240, 50, 13, 14, 22, 10, 0.9, 25],
    [1.95, 311, 246, 146, 36, 9, 12, 0, 0, 0.7, 18],
    [3, 311, 246, 146, 36, 9, 12, 0, 0, 0.7, 18],
    [3.5, 320, 180, 360, 56, 14, 15, 24, 11, 1, 28],
    [3.55, 320, 180, 360, 56, 14, 15, 24, 11, 1, 28],
    [4, 320, 94, 360, 56, 14, 15, 24, 11, 1, 28],
    [4.55, 320, 94, 360, 56, 14, 15, 24, 11, 1, 28],
    [5.3, 320, 180, 480, 314, 24, 20, 32, 14, 1.05, 37],
    [6.4, 320, 180, 480, 314, 24, 20, 32, 14, 1.05, 37],
    [6.95, 320, 180, 400, 212, 22, 20, 32, 14, 1.05, 37],
    [7.5, 320, 180, 400, 212, 22, 20, 32, 14, 1.05, 37],
    [8, 320, 180, 660, 380, 0, 20, 32, 14, 1.05, 37],
  ]

  function popup(t) {
    const [cx0, cy, w, h, r, pad, fav, gap, k, head] = track(t, WIN)
    const lost = span(t, 1.5, 1.95, glide) * (1 - span(t, 3, 3.18, land))
    const inRow = span(t, 1.5, 1.95, glide) * (1 - span(t, 3, 3.5, glide))
    const cx = cx0 + drift(3, t) * inRow
    const left = cx - w / 2
    const top = cy - h / 2
    const on = t < 8.05 ? 1 : 0
    const whole = span(t, 7.6, 8, linear)
    // A small knock when the shortcut lands and when the folder is picked.
    const s = 1 + press(t, 4.5) * 0.02 - press(t, 6) * 0.012
    put(el.win, {
      x: cx,
      y: cy,
      w,
      h,
      s,
      o: on,
      "border-radius": `${r}px`,
      background: whole
        ? color(WHITE, CANVAS, whole)
        : color(WHITE, GREY, lost),
    })

    const header = 1 - span(t, 6.4, 6.55)
    const host = span(t, 4.85, 5.1, land)
    const tx = left + pad + fav + gap
    const ty = top + head
    css(el.title, {
      visibility: t < 6.6 ? "visible" : "hidden",
      opacity: header,
      color: color(INK, [166, 166, 166], lost),
      transform: `translate(${tx}px,${ty - host * 11}px) translateY(-50%) scale(${k})`,
    })
    css(el.host, {
      visibility: t > 4.8 && t < 6.6 ? "visible" : "hidden",
      opacity: host * header,
      transform: `translate(${tx}px,${ty + 13 + (1 - host) * 6}px) translateY(-50%)`,
    })
    put(el.close, {
      x: left + w - pad - 15,
      y: cy,
      s: 1 - span(t, 0.4, 0.75),
      o: 1 - span(t, 0.4, 0.7),
    })

    const list = 1 - span(t, 6.4, 6.6)
    css(el.picker, {
      visibility: t > 4.8 && t < 6.6 ? "visible" : "hidden",
      opacity: list * span(t, 4.85, 5.1),
      transform: `translateY(${(1 - list) * -14}px)`,
    })
    css(el.rule, { opacity: span(t, 4.8, 5) * list })
    for (let i = 0; i < 3; i++) {
      const p = span(t, 5 + i * 0.07, 5.38 + i * 0.07, land)
      css(el[`row${i}`], {
        opacity: p,
        transform: `translateY(${(1 - p) * 26}px) scale(${i ? 1 : 1 - press(t, 6) * 0.03})`,
      })
    }
    css(el.row0, {
      background: `rgb(235 235 235 / ${span(t, 5.62, 5.75)})`,
    })
    css(el.rowCheck, { transform: `scale(${pop(t, 6)})` })

    say(el.saved, t, 7.03, 7.42, 0.05)
    css(el.open, {
      visibility: t > 7 && t < 7.7 ? "visible" : "hidden",
      opacity: show(t, 7.15, 7.4, 7.42, 7.58),
      transform: `translate(320px,244px) translate(-50%,-50%) translateY(${(1 - span(t, 7.15, 7.5, land)) * 14}px)`,
    })

    // The favicon: sits in the tab, becomes the tick, then the first card.
    const seat = [left + pad + fav / 2, ty, fav, fav, fav * 0.29]
    const p1 = span(t, 6.42, 6.95, glide)
    const p2 = span(t, 7.5, 8, glide)
    const tickAt = arc(seat, [320, 142], p1, 0.12)
    const g = [
      mix(tickAt[0], 320, p2),
      mix(tickAt[1], 180, p2),
      mix(mix(seat[2], 64, p1), 340, p2),
      mix(mix(seat[3], 64, p1), 178, p2),
      mix(mix(seat[4], 32, p1), 19.7, p2),
    ]
    put(el.gem, {
      x: g[0],
      y: g[1],
      w: g[2],
      h: g[3],
      s: s + (t > 7 && t < 7.5 ? knock(t, 7) * 0.22 : 0),
      o: t < 8 && fav > 0.3 ? 1 : 0,
      "border-radius": `${g[4]}px`,
      "border-width": `${p2 * 3.4}px`,
      background: color(BLUE, GREEN, span(t, 6.55, 6.9)),
      "box-shadow": `3px 3px 8px rgb(0 0 0 / ${p2 * 0.1}), 11px 10px 15px rgb(0 0 0 / ${p2 * 0.09})`,
    })
    css(el.gemPhoto, { opacity: span(t, 7.64, 7.76) })
    css(el.tick, {
      opacity: 1 - span(t, 7.5, 7.62),
      transform: `scale(${pop(t, 6.93)})`,
    })
  }

  // ---------- Scenes 3 and 4: the board ----------
  // time, looks at x, y, zoom (log)
  const VIEW = [
    [8, 300, 165, 1.36],
    [8.5, 300, 165, 1.36],
    [9, 291.7, 157.9, 1.12],
    [9.12, 291.7, 157.9, 1.12],
    [9.65, 320, 180, 1],
    [10.15, 320, 180, 1],
    [10.7, 320.7, 269.4, 0.68],
    [11.45, 320.7, 269.4, 0.68],
    [12.02, 732.5, 251.5, 0.98],
    [12.1, 732.5, 251.5, 0.98],
    [12.6, 732.5, 251.5, 1.121],
    [13, 732.5, 251.5, 1.121],
    [13.5, 888, 215, 0.95],
    [13.85, 888, 215, 0.95],
    [14.45, 594.5, 316.9, 0.52],
  ].map(([t, x, y, z]) => [t, x, y, Math.log(z)])

  /** Falls onto the canvas and touches it exactly on `at`. */
  const fall = (t, at) => ({
    s: mix(1.34, 1, span(t, at - 0.26, at, leave)) - knock(t, at) * 0.05,
    o: span(t, at - 0.26, at - 0.19),
  })

  function board(t) {
    const seen = t >= 8 && t < 17
    css(el.screen, { display: seen ? "block" : "none" })
    put(el.cursor, { x: 0, y: 0, o: 0 })
    say(el.list, t, 10.5, 11.42)
    say(el.kinds, t, 14.5, 15.52)
    if (!seen) return
    const [cx, cy, lz] = track(t, VIEW)
    // The view keeps breathing a little while words are being read.
    const z =
      Math.exp(lz) * (1 + 0.008 * Math.sin((t - 8.3) * 1.1) * span(t, 8.3, 9.3))
    const toScreen = (x, y) => [(x - cx) * z + 320, (y - cy) * z + 180]

    css(el.world, {
      transform: `translate(320px,180px) scale(${z}) translate(${-cx}px,${-cy}px)`,
    })
    const step = 20 * z
    css(el.dots, {
      opacity: span(t, 8, 8.4),
      "background-size": `${step}px ${step}px`,
      "background-position": `${320 - cx * z}px ${180 - cy * z}px`,
    })

    const drag = span(t, 8.5, 9, glide)
    const held = span(t, 8.42, 8.5) * (1 - span(t, 9, 9.12))
    const fx = mix(175, 56, drag)
    const fy = mix(100, 40, drag) - Math.sin(Math.PI * drag) * 10
    put(el.kit, {
      x: fx + 125,
      y: fy + 65.5,
      w: 250,
      h: 131,
      s: 1 - knock(t, 8) * 0.045 + held * 0.035 - knock(t, 9) * 0.03,
      turn: -Math.sin(Math.PI * drag) * 2.4,
      "border-color": color(WHITE, INK, held),
      "box-shadow": `${3 + held * 5}px ${3 + held * 7}px ${8 + held * 10}px rgb(0 0 0 / .1), 11px ${10 + held * 12}px ${15 + held * 14}px rgb(0 0 0 / .09)`,
    })
    put(el.plans, { x: 461, y: 149.5, w: 250, h: 131, ...fall(t, 9.5) })
    put(el.saas, { x: 255, y: 267.5, w: 250, h: 131, ...fall(t, 10) })

    put(el.note, { x: 732.5, y: 251.5, w: 223, h: 223, s: pop(t, 12) })
    type(el.noteText, NOTE_TEXT, span(t, 12.25, 13.15))
    css(el.caret, {
      opacity: t > 12.15 && t < 13.35 ? 1 : 0,
    })

    const carry = span(t, 13.02, 13.5, land)
    const [mx, my] = arc([1330, 520], [1019.5, 188], carry, 0.14)
    put(el.app, {
      x: mx,
      y: my,
      w: 273,
      h: 204,
      s: 1.05 - 0.05 * paper(t, 13.5) - knock(t, 13.5) * 0.04,
      turn: 5 * (1 - paper(t, 13.5)),
      o: t < 13 ? 0 : 1,
    })

    // One hand does the dragging. Its tip is the top left of the arrow.
    const grip = toScreen(fx + 209, fy + 91)
    const click = toScreen(732.5, 251.5)
    const lift = toScreen(mx + 78, my + 71)
    let hand
    if (t < 8.5) hand = arc([690, 330], grip, span(t, 8.05, 8.42, land), -0.16)
    else if (t < 9.1) hand = grip
    else if (t < 11)
      hand = arc(grip, [700, 330], span(t, 9.1, 9.5, leave), 0.12)
    else if (t < 12.15)
      hand = arc([700, 400], click, span(t, 11.5, 11.92, land), -0.14)
    else if (t < 13)
      hand = arc(click, [700, 400], span(t, 12.15, 12.55, leave), 0.14)
    else if (t < 13.65) hand = lift
    else hand = arc(lift, [720, 400], span(t, 13.65, 14, leave), 0.14)
    if (t > 8.02 && t < 14.05)
      place(
        hand,
        Math.max(
          press(t, 12),
          held * 0.7,
          t > 13 ? 0.7 * (1 - span(t, 13.5, 13.62)) : 0
        )
      )

    // The whole view turns out to be a board, and drops behind the folder.
    const [y, ls, frame] = track(t, [
      [8, 180, 0, 0],
      [15.6, 180, 0, 0],
      [16.1, 180, Math.log(0.48), 1],
      [16.16, 180, Math.log(0.48), 1],
      [16.6, 40, Math.log(0.2), 1],
    ])
    const s = Math.exp(ls)
    const sink = span(t, 16.76, 17, leave)
    const up = Math.sin(Math.PI * span(t, 16.7, 16.8)) * 5
    css(el.screen, {
      transform: `translate(320px,${y - up + sink * 112}px) translate(-50%,-50%) scale(${s})`,
      "border-radius": `${frame * 42}px`,
      "box-shadow": `${11 / s}px ${10 / s}px ${18 / s}px rgb(0 0 0 / ${frame * 0.12})`,
    })
    css(el.rim, {
      "box-shadow": `inset 0 0 0 ${frame * 8.5}px #fff`,
      "border-radius": `${frame * 42}px`,
    })
  }

  const place = ([x, y], down = 0) =>
    put(el.cursor, { x: x + 18, y: y + 18, w: 52, h: 52, s: 1 - down * 0.13 })

  // ---------- Scenes 5 to 7: folders, AI, logo ----------
  function folders(t) {
    css(el.home, { visibility: t >= 15.55 ? "visible" : "hidden" })
    const live = t > 16.2 && t < 26.94
    // Two dives share one camera: into the blue at 20.3, back out at 23.5.
    const inP = span(t, 20.3, 20.92, leave)
    const outP = span(t, 23.5, 24.05, glide)
    const second = t > 22
    const zoom = second ? 9 ** (1 - outP) : 12.5 ** inP
    const fix = second ? [322, 250] : [322.6, 76.5]
    const view = (x, y) => [
      fix[0] + (x - fix[0]) * zoom,
      fix[1] + (y - fix[1]) * zoom,
    ]
    if (t >= 15.55)
      css(el.home, {
        "background-size": `${20 * zoom}px ${20 * zoom}px`,
        "background-position": `${fix[0] * (1 - zoom)}px ${fix[1] * (1 - zoom)}px`,
      })

    // Everything folds into one point before the logo.
    const fold = span(t, 26.5, 26.9, leave)

    FOLDERS.forEach((_, i) => {
      const side = i - 1
      let x, y, size, name, label
      if (!second) {
        const rise = span(t, 16.28, 16.72, land)
        const row = span(t, 17.55, 18, glide)
        const out = i === 1 ? 1 : paper(t, 17.8)
        x = 320 + side * 170 * out
        y = mix(145 + (1 - rise) * 330, 88, row)
        size = mix(190, 88, row)
        name = mix(1.62, 1, row)
        label = i === 1 ? span(t, 17, 17.2) : span(t, 17.9, 18.1)
        if (i !== 1 && t < 17.8) size = 0
      } else {
        const up = span(t, 25.08, 25.5, glide)
        x = mix(320 + side * 187, 320, fold)
        y = mix(mix(246, 123, up), 180, fold)
        size = mix(100, 46, fold)
        name = 1
        label = 1 - span(t, 26.45, 26.6)
      }
      // A slow breath while words are being read, so the picture never freezes.
      const rest = second
        ? span(t, 25.5, 25.9) * (1 - span(t, 26.3, 26.5))
        : span(t, 18.2, 18.9) * (1 - span(t, 19.9, 20.3))
      y += Math.sin(t * 2.6 + i * 1.3) * 1.8 * rest
      const hit = second ? LOOSE[i][5] : i === 1 ? 17 : 99
      const k = knock(t, hit)
      const force = second ? 0.13 : 0.2
      const [sx, sy] = view(x, y)
      const s = (size / 200) * zoom
      const gap = view(x, y + size / 2 + (second || t > 17.6 ? 13 : 16))
      put(el[`folder${i}`], {
        x: sx,
        y: sy + k * size * 0.06,
        w: 200,
        h: 200,
        s: s * (1 + k * force * 0.6),
        sy: s * (1 - k * force),
        o: live && size ? 1 : 0,
        filter:
          fold > 0
            ? `brightness(${1 - fold * 0.85}) saturate(${1 - fold * 0.9})`
            : "none",
      })
      css(el[`name${i}`], {
        visibility: live && label > 0 && zoom < 11 ? "visible" : "hidden",
        opacity: label,
        transform: `translate(${gap[0]}px,${gap[1]}px) translate(-50%,-50%) scale(${name * zoom * (0.9 + 0.1 * label)})`,
      })
    })
    css(el.count, {
      visibility: t > 17 && t < 17.8 ? "visible" : "hidden",
      opacity: show(t, 17.08, 17.3, 17.5, 17.66),
      transform: `translate(320px,${287 + (1 - span(t, 17.08, 17.4, land)) * 12}px) translate(-50%,-50%)`,
    })
    say(el.main1, t, 18, 20.2, 0.08)
    say(el.main2, t, 18.5, 20.2, 0.08)
    css(el.blue, {
      visibility: t > 20.7 && t < 23.7 ? "visible" : "hidden",
      opacity: span(t, 20.76, 20.96) * (1 - span(t, 23.5, 23.64)),
    })

    // Loose notes: seen from far as the view backs out, then filed away.
    LOOSE.forEach(([, , x, y, turn, at], i) => {
      const fly = span(t, at - 0.42, at, (p) => p ** 2.2)
      const [nx, ny] = arc(
        [x, y],
        [320 + (i - 1) * 187, 246],
        fly,
        i === 1 ? 0 : (1 - i) * 0.18
      )
      const [vx, vy] = view(
        nx,
        ny - Math.sin(Math.PI * span(t, at - 0.55, at - 0.3)) * 7
      )
      put(el[`loose${i}`], {
        x: vx,
        y: vy + Math.sin(t * 2.4 + i * 2) * 1.6 * (1 - fly),
        w: 104,
        h: 104,
        s: zoom * mix(1, 0.42, fly),
        turn: turn * (1 - fly) + fly * (1 - i) * 10,
        o: t > 23.45 && t < at ? 1 : 0,
      })
    })
    say(el.tidy, t, 25.25, 26.42, 0.06)
  }

  function ai(t) {
    const live = t >= 21 && t < 23.85
    const [w, h, y] = track(t, [
      [21, 68, 68, 180],
      [21.12, 68, 68, 180],
      [21.5, 380, 68, 180],
      [21.62, 380, 68, 180],
      [21.98, 540, 76, 156],
      [23.52, 540, 76, 156],
      [23.8, 60, 60, 200],
    ])
    const go = press(t, 23.5)
    const hover = span(t, 23.2, 23.34, land) * (1 - span(t, 23.5, 23.6))
    const away = 1 - span(t, 23.6, 23.82, leave)
    const s = pop(t, 21) * away
    const o = live ? 1 : 0
    put(el.pill, { x: 320, y, w, h, s, o, "border-radius": `${h / 2}px` })
    put(el.send, {
      x: 320 + (w / 2 - h / 2) * s,
      y,
      w: 50,
      h: 50,
      s: s * (1 + hover * 0.08 - go * 0.2),
      o,
    })
    css(el.hint, { opacity: show(t, 21.32, 21.5, 21.66, 21.78) })
    type(el.typed, PROMPT, span(t, 21.85, 23))
    css(el.typed, { opacity: 1 - span(t, 23.52, 23.6) })
    say(el.apps, t, 22.25, 23.4, 0.05)

    // The hand arrives a little early, presses send on the beat, then leaves.
    if (t > 22.8 && t < 24) {
      const button = [562, 167]
      place(
        t < 23.56
          ? arc([700, 400], button, span(t, 22.82, 23.32, land), -0.16)
          : arc(button, [710, 330], span(t, 23.56, 23.78, leave), 0.12),
        go
      )
    }
  }

  function logoScene(t) {
    const live = t > 26.88
    // size, centre x, y
    const lockW = 124 + 24 + wordWidth
    const lockX = 320 - lockW / 2 + 62
    const [size, x, y] = track(t, [
      [26.85, 302, 320, 180],
      [28.25, 302, 320, 180],
      [28.65, 171, 320, 180],
      [28.73, 171, 320, 180],
      [29.15, 111.6, lockX, 180],
      [29.45, 111.6, lockX, 180],
      [29.88, 111.6, lockX, 147],
    ])
    const s = paper(t, 26.88)
    const slim = span(t, 28.25, 28.65, glide)
    const hits = TOOLS.reduce((sum, x) => sum + knock(t, x[5]), 0)
    put(el.tile, {
      x,
      y,
      w: size,
      h: size,
      s: s * (1 - hits * 0.018),
      o: live ? 1 : 0,
      "border-radius": `${size * 0.248}px`,
      "box-shadow": `inset 0 0 0 ${size / 18}px rgb(56 56 56 / ${slim})`,
    })
    TOOLS.forEach(([, fill, , sx, sy, at], i) => {
      const go = span(t, at - 0.24, at, leave)
      const unit = size / 302
      const off = mix(60, 0.140625 * 302, slim)
      const edge = mix(98, 0.21875 * 302, slim) * unit
      const node = el[`tool${i}`]
      put(node, {
        x: x + sx * (off * unit + (1 - go) * 120),
        y: y + sy * (off * unit + (1 - go) * 70),
        w: edge,
        h: edge,
        s: mix(1.5, 1, go) - knock(t, at) * 0.08,
        o: span(t, at - 0.24, at - 0.1),
        background: fill,
        "border-radius": `${edge * (i === 1 ? 0.5 : 0.2857)}px`,
      })
      css(node.firstChild, {
        opacity: 1 - span(t, 28.25, 28.45),
        transform: `scale(${1 - span(t, 28.25, 28.5, leave) * 0.5})`,
      })
    })
    // The name slides out from behind the tile.
    const edge = x + size / 2 + 2
    css(el.mask, {
      visibility: t > 28.73 ? "visible" : "hidden",
      transform: `translate(${edge}px,${y}px) translateY(-50%)`,
    })
    ;[...el.wordmark.children].forEach((c, i) => {
      const p = span(t, 28.77 + i * 0.045, 29.22 + i * 0.045, land)
      css(c, {
        opacity: clamp(p * 2),
        transform: `translateX(${(1 - p) * -90}px)`,
      })
    })
    css(el.wordmark, { left: `${lockX + 62 + 24 - (lockX + 111.6 / 2 + 2)}px` })
    say(el.url, t, 29.5, 40)
  }

  /** The name is split into letters, which loses kerning. Put it back, and
   *  measure the width the last layout needs. Call again once fonts load. */
  function fit() {
    const letters = [...el.wordmark.children]
    const plain = el.wordmark.cloneNode()
    plain.textContent = "markx"
    el.wordmark.after(plain)
    const scale = plain.getBoundingClientRect().width / plain.offsetWidth || 1
    const range = document.createRange()
    const left = letters.map((_, i) => {
      range.setStart(plain.firstChild, i)
      range.setEnd(plain.firstChild, i + 1)
      return range.getBoundingClientRect().left / scale
    })
    letters.forEach((c) => (c.style.marginLeft = "0px"))
    letters.forEach((c, i) => {
      if (!i) return
      const gap = c.offsetLeft - letters[0].offsetLeft
      c.style.marginLeft = `${left[i] - left[0] - gap}px`
    })
    wordWidth = plain.offsetWidth
    plain.remove()
  }

  function render(t) {
    tabs(t)
    popup(t)
    board(t)
    if (t > 5.1 && t < 6.7) {
      const at = [438, 196]
      place(
        t < 6.2
          ? arc([690, 390], at, span(t, 5.15, 5.72, land), -0.16)
          : arc(at, [700, 330], span(t, 6.2, 6.6, leave), 0.1),
        press(t, 6)
      )
    }
    folders(t)
    ai(t)
    logoScene(t)
  }

  return { mount, fit, render }
})()
