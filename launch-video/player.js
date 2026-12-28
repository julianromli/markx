// Review player for film.js; shots.js holds the reference stills. `seek(t)` is the only way time changes, so a
// recorder can step through the video frame by frame with window.seek.
{
  const $ = (id) => document.getElementById(id)
  const svg = (name) =>
    `<svg viewBox="0 0 256 256" aria-hidden="true">${ICONS[name]}</svg>`
  const clock = (t) => `0:${t.toFixed(1).padStart(4, "0")}`

  // Every frame, large or small, scales its 640-wide board to fit.
  const fit = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries)
      target.style.setProperty("--s", contentRect.width / 640)
  })
  const frame = (el) => fit.observe(el)

  const shotHtml = (shot) =>
    `<div class="shot" style="transform:scale(var(--s,1))">${shot.html}</div>`

  $("scenes").innerHTML = SCENES.map((scene, i) => {
    const end = SCENES[i + 1]?.start ?? DURATION
    return `<button style="--d:${end - scene.start}" data-t="${scene.start}" aria-label="Scene ${i + 1}, ${scene.name}">${i + 1}<span> ${scene.name}</span></button>`
  }).join("")

  $("all").innerHTML = SCENES.map(
    (scene, s) =>
      `<h3>${s + 1}. ${scene.name}</h3><div class="strip">${SHOTS.filter(
        (x) => x.s === s
      )
        .map(
          (x) =>
            `<button data-t="${x.t}"><div class="frame">${shotHtml(x)}</div><span>${clock(x.t)} ${x.name}</span></button>`
        )
        .join("")}</div>`
  ).join("")
  document.querySelectorAll(".frame").forEach(frame)

  $("stage").innerHTML =
    `<div class="shot film" style="transform:scale(var(--s,1))"></div>`
  FILM.mount($("stage").firstChild)
  FILM.fit()
  const sceneButtons = [...$("scenes").children]
  const thumbs = [...$("all").querySelectorAll("button")]

  let time = 0
  let current = -1

  const shotAt = (t) => SHOTS.findLastIndex((x) => x.t <= t + 1e-6)

  function seek(t) {
    time = Math.min(DURATION, Math.max(0, t))
    $("seek").value = time
    $("time").textContent = `${clock(time)} / 0:${Math.floor(DURATION)}`
    FILM.render(time)
    const index = shotAt(time)
    if (index === current) return
    current = index
    const shot = SHOTS[index]
    sceneButtons.forEach((el, i) =>
      el.setAttribute("aria-current", i === shot.s)
    )
    thumbs.forEach((el, i) => el.setAttribute("aria-current", i === index))
    $("seek").setAttribute("aria-valuetext", `${clock(time)}, ${shot.name}`)
    $("now-shot").textContent =
      `Scene ${shot.s + 1}, gambar ${shot.i + 1}: ${shot.name}`
    $("now-sound").textContent =
      soundSet === "a" ? shot.scene.sound : shot.scene.soundB
    $("now-next").textContent = shot.scene.next
  }
  window.seek = seek

  // Sound leads and the picture follows: while audio runs, time is read from
  // its clock, minus the delay of the speakers (wireless ones are late).
  let audio
  let soundOn = true
  let musicOn = true
  let soundSet = "b"
  let stopSound = () => {}
  const now = () =>
    audio?.state === "running"
      ? audio.currentTime - (audio.outputLatency || audio.baseLatency || 0)
      : performance.now() / 1000
  async function wake() {
    audio ??= new AudioContext({ latencyHint: "interactive" })
    // Never let a blocked or failed sound hold up the picture.
    const ready = Promise.all([audio.resume(), SOUND.load(audio, soundSet)])
    const patience = new Promise((done) => setTimeout(done, 4000))
    try {
      await Promise.race([ready, patience])
    } catch (error) {
      console.warn("Sound is off:", error)
    }
  }
  /** Lines the sound up with the picture from the current moment on. */
  function sync() {
    stopSound()
    startedAt = now() - time / rate
    if (!soundOn || audio?.state !== "running") return
    const lead = 0.06
    startedAt += lead
    const late = audio.outputLatency || audio.baseLatency || 0
    stopSound = SOUND.play(audio, time, startedAt + time / rate + late, {
      rate,
      music: musicOn,
      set: soundSet,
    })
  }

  // The beat, scheduled on the same clock.
  let beatOn = false
  let nextBeat = 0
  function tick(when, strong) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = strong ? 1320 : 880
    gain.gain.setValueAtTime(strong ? 0.25 : 0.12, when)
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.05)
    osc.connect(gain).connect(audio.destination)
    osc.start(when)
    osc.stop(when + 0.06)
  }

  let playing = false
  let rate = 1
  let startedAt = 0
  let turn = 0
  async function setPlaying(on) {
    const mine = ++turn
    playing = on
    $("play").innerHTML = svg(on ? "pause" : "play")
    $("play").setAttribute("aria-label", on ? "Jeda" : "Putar")
    if (!on) return stopSound()
    await wake()
    if (mine !== turn) return // paused or moved while the sound was loading
    if (time >= DURATION) seek(0)
    sync()
    nextBeat = Math.ceil(time / BEAT - 1e-6)
    requestAnimationFrame(step)
  }
  function step() {
    if (!playing) return
    const t = Math.max(time, (now() - startedAt) * rate)
    seek(t)
    while (nextBeat * BEAT <= time + 0.1 && nextBeat * BEAT < DURATION) {
      if (beatOn && audio)
        tick(
          audio.currentTime + Math.max(0, (nextBeat * BEAT - time) / rate),
          nextBeat % 4 === 0
        )
      nextBeat++
    }
    if (time >= DURATION) setPlaying(false)
    else requestAnimationFrame(step)
  }

  const jump = (t) => {
    setPlaying(false)
    seek(t)
  }
  const stepShot = (d) =>
    jump(SHOTS[Math.min(SHOTS.length - 1, Math.max(0, current + d))].t)

  $("prev").innerHTML = svg("prev")
  $("next").innerHTML = svg("next")
  $("beat").innerHTML = `${svg("beat")}Beat`
  $("sound").innerHTML = `${svg("sound")}Suara`
  $("music").innerHTML = `${svg("music")}Musik`
  const copyLabel = `${svg("copy")}Salin posisi`
  $("copy").innerHTML = copyLabel

  $("play").onclick = () => setPlaying(!playing)
  $("prev").onclick = () => stepShot(-1)
  $("next").onclick = () => stepShot(1)
  $("seek").oninput = (e) => jump(Number(e.target.value))
  $("scenes").onclick = (e) => {
    const b = e.target.closest("button")
    if (b) jump(Number(b.dataset.t))
  }
  $("all").onclick = (e) => {
    const b = e.target.closest("button")
    if (!b) return
    jump(Number(b.dataset.t))
    $("stage").scrollIntoView({ block: "center" })
  }
  $("slow").onclick = () => {
    rate = rate === 1 ? 0.5 : 1
    $("slow").setAttribute("aria-pressed", rate !== 1)
    if (playing) sync()
  }
  const setLabel = () =>
    ($("set").textContent =
      soundSet === "a" ? "SFX A: Tonette" : "SFX B: Frame House")
  setLabel()
  // Swaps in place, so the same moment can be heard both ways.
  $("set").onclick = async () => {
    soundSet = soundSet === "a" ? "b" : "a"
    setLabel()
    current = -1
    seek(time)
    if (!playing) return
    await wake()
    if (playing) sync()
  }
  $("music").onclick = () => {
    musicOn = !musicOn
    $("music").setAttribute("aria-pressed", musicOn)
    if (playing) sync()
  }
  $("beat").onclick = () => {
    beatOn = !beatOn
    $("beat").setAttribute("aria-pressed", beatOn)
  }
  $("sound").onclick = () => {
    soundOn = !soundOn
    $("sound").setAttribute("aria-pressed", soundOn)
    if (playing) sync()
  }
  $("copy").onclick = async () => {
    const shot = SHOTS[current]
    const text = `Di ${clock(time)} (scene ${shot.s + 1}, ${shot.name}): `
    try {
      await navigator.clipboard.writeText(text)
      $("copy").innerHTML = `${svg("check")}Tersalin`
    } catch {
      $("copy").textContent = text
    }
    setTimeout(() => ($("copy").innerHTML = copyLabel), 2500)
  }
  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === " " && !e.target.closest?.("button")) {
      e.preventDefault()
      setPlaying(!playing)
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault()
      stepShot(e.key === "ArrowLeft" ? -1 : 1)
    }
  })

  setPlaying(false)
  seek(0)
  document.fonts.ready.then(() => {
    FILM.fit()
    seek(time)
  })
}
