// A day's sheet has two sides, and the way to the back is the first word of the
// briefing's name. Held for a moment, it comes loose. Then it can be
//   - pulled off the sheet and thrown away: the sheet turns over;
//   - held on to: it swells until it bursts, and its ink runs over the window.
// On the back the word is missing, so it is printed anew: a knock on the name sets
// the first letter in front of it and makes the sheet sway, a second one sets the
// other and the sheet goes over to the front. The keys of the two letters do the
// same, and the Back button does both at once.
import { isWritten, prepared, wait } from "./back";

type Side = "front" | "back";
interface Point {
  x: number;
  y: number;
}

/** How long the word is held before it comes loose, and until it bursts, in ms. */
const LOOSENING = 240;
const SWELLING = 1250;
/** How far the hand goes before the word comes off, in px. */
const TEARING = 38;
/** px per ms per ms */
const GRAVITY = 0.0036;
const TURNING = 780;
const TEXT = "AI";
/** The paper that comes off around the letters, in parts of their size. */
const RIM = 0.15;

const root = document.documentElement;
const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const toward = (dt: number, time: number) => 1 - Math.exp(-dt / time);
const smooth = (q: number) => q * q * (3 - 2 * q);
/** Behind the browser's bars of an iPhone the page is seen too. */
const bars = () => (root.classList.contains("under-bars") ? 150 : 0);

// ── The word ──

interface Word extends Point {
  size: number;
  weight: number;
  family: string;
  spacing: string;
  width: number;
  height: number;
  field: string;
  paper: string;
}

interface Pose extends Point {
  angle?: number;
  scale?: number;
  weight?: number;
  /** Ink added around the letters, in parts of their size: they grow round. */
  puff?: number;
  /** Paper around the letters, in parts of their size. */
  rim?: number;
  /** A pull along a direction. */
  along?: number;
  stretch?: number;
  ink?: string;
}

const pen = document.createElement("canvas").getContext("2d")!;

function set(g: CanvasRenderingContext2D, word: Word, weight: number) {
  g.font = `${Math.round(weight)} ${word.size}px ${word.family}`;
  g.letterSpacing = word.spacing;
  return g.measureText(TEXT);
}

/** Where the word stands in the window, and how it is set. */
function take(element: HTMLElement): Word {
  const style = getComputedStyle(element);
  const foot = document.createElement("span");
  foot.style.cssText = "display:inline-block;width:0;height:0";
  element.append(foot);
  const baseline = foot.getBoundingClientRect().bottom;
  foot.remove();
  const { left } = element.getBoundingClientRect();
  const word: Word = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    size: parseFloat(style.fontSize),
    weight: Number(style.fontWeight),
    family: style.fontFamily,
    spacing: style.letterSpacing === "normal" ? "0px" : style.letterSpacing,
    field: getComputedStyle(element.closest(".sheet")!).backgroundColor,
    paper: getComputedStyle(root).getPropertyValue("--paper").trim(),
  };
  const ink = set(pen, word, word.weight);
  word.width = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight;
  word.height = ink.actualBoundingBoxAscent;
  word.x = left + (ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft) / 2;
  word.y = baseline - word.height / 2;
  return word;
}

/** The word around its middle. */
function draw(g: CanvasRenderingContext2D, word: Word, pose: Pose) {
  const { x, y, angle = 0, scale = 1, weight = word.weight, puff = 0, rim = 0, along = 0, stretch = 0, ink = "#000" } = pose;
  g.save();
  g.translate(x, y);
  if (stretch) {
    g.rotate(along);
    g.scale(1 + stretch, 1 - stretch * 0.45);
    g.rotate(-along);
  }
  g.rotate(angle);
  g.scale(scale, scale);
  const size = set(g, word, weight);
  const left = (size.actualBoundingBoxLeft - size.actualBoundingBoxRight) / 2;
  const foot = size.actualBoundingBoxAscent / 2;
  g.lineJoin = "round";
  if (rim) {
    g.strokeStyle = g.fillStyle = word.field;
    g.lineWidth = (2 * rim + puff) * word.size;
    g.strokeText(TEXT, left, foot);
  }
  g.strokeStyle = g.fillStyle = ink;
  if (puff) {
    g.lineWidth = puff * word.size;
    g.strokeText(TEXT, left, foot);
  }
  g.fillText(TEXT, left, foot);
  g.restore();
}

/** What is left where the word was torn off: the bare paper. */
function pierce(element: HTMLElement, word: Word) {
  const box = element.getBoundingClientRect();
  const pad = Math.ceil(word.size * (RIM + 0.08));
  const [width, height] = [word.width + 2 * pad, word.height + 2 * pad];
  const [left, top] = [word.x - width / 2 - box.left, word.y - height / 2 - box.top];
  const canvas = document.createElement("canvas");
  const sharp = Math.min(3, Math.max(2, devicePixelRatio));
  canvas.width = width * sharp;
  canvas.height = height * sharp;
  canvas.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
  const g = canvas.getContext("2d")!;
  g.scale(sharp, sharp);
  draw(g, { ...word, field: word.paper }, { x: width / 2, y: height / 2, rim: RIM, ink: word.paper });
  element.append(canvas);
}

const mend = (element: HTMLElement) => {
  element.querySelector("canvas")?.remove();
  element.classList.remove("is-away");
};

// ── The stage: a sheet of glass over the window, on which the word moves ──

function raise() {
  const reach = bars();
  const canvas = document.createElement("canvas");
  const [width, height] = [root.clientWidth, window.innerHeight + 2 * reach];
  const sharp = Math.min(devicePixelRatio, 2.5);
  canvas.width = Math.round(width * sharp);
  canvas.height = Math.round(height * sharp);
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText =
    `position:${reach ? "absolute" : "fixed"};left:0;top:${reach ? window.scrollY - reach : 0}px;` +
    `width:${width}px;height:${height}px;z-index:30;pointer-events:none`;
  document.body.append(canvas);
  const g = canvas.getContext("2d")!;
  return {
    g,
    reach,
    width,
    height,
    /** An empty glass, measured in the px of the window. */
    wipe() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(sharp, 0, 0, sharp, 0, reach * sharp);
    },
    lower: () => canvas.remove(),
  };
}
type Stage = ReturnType<typeof raise>;

// ── The sheet ──

/** Ends the wait for something to stand on the back. */
let quit: (() => void) | undefined;
const kind = document.querySelector<HTMLElement>("[data-kind]")!;

function show(side: Side) {
  if (side === "back") root.dataset.side = "back";
  else {
    delete root.dataset.side;
    quit?.();
    quit = undefined;
  }
  // A written back stays open from day to day.
  const stays = side === "back" && isWritten();
  kind.textContent = stays ? "News" : "AI news";
  try {
    if (stays) sessionStorage.setItem("side", "back");
    else sessionStorage.removeItem("side");
  } catch {
    // Without storage the back is open on this page only.
  }
}

const sides = () => ["front", "back"].map((side) => document.querySelector<HTMLElement>(`.sheet[data-side-of="${side}"]`)!);

/** Lays the other side out behind the one that is seen, so that nothing is left to do while the sheet turns. */
function ready(to: Side) {
  const [front, back] = sides();
  const [from, next] = to === "back" ? [front, back] : [back, front];
  Object.assign(next.style, { display: "block", position: "absolute", top: `${from.offsetTop}px`, left: "0", width: "100%", visibility: "hidden" });
  for (const picture of [...next.querySelectorAll<HTMLImageElement>("img")].slice(0, 2)) picture.loading = "eager";
}

function forget() {
  for (const sheet of sides()) {
    // Where a sheet holds while the next slides over it is not ours (BaseLayout).
    if (sheet.style.position === "absolute") sheet.style.removeProperty("top");
    for (const name of ["display", "position", "left", "width", "visibility", "clip-path", "z-index", "backface-visibility", "-webkit-backface-visibility", "will-change", "transform-origin", "transform"])
      sheet.style.removeProperty(name);
  }
}

/** Turns the part of the sheet that is seen in the window over, about its middle. */
function turning(to: Side) {
  ready(to);
  const [front, back] = sides();
  const [from, next] = to === "back" ? [front, back] : [back, front];
  const { top, height } = from.getBoundingClientRect();
  const foot = Math.min(window.innerHeight + bars(), top + Math.min(height, next.offsetHeight));
  const head = Math.max(top, -bars());
  const far = 1.5 * Math.max(root.clientWidth, window.innerHeight);
  for (const sheet of [front, back]) {
    Object.assign(sheet.style, {
      zIndex: "5",
      visibility: "visible",
      backfaceVisibility: "hidden",
      webkitBackfaceVisibility: "hidden",
      willChange: "transform",
      clipPath: `inset(${head - top}px 0 ${sheet.offsetHeight - (foot - top)}px 0)`,
      transformOrigin: `50% ${(head + foot) / 2 - top}px`,
    });
  }
  root.style.overflowX = "clip";

  /** The sheet turned by so many degrees, to the right or (less than nothing) to the left. */
  const lean = (degrees: number) => {
    // It goes off the wall a little as it turns, so that it does not strike the days above it.
    const depth = -0.16 * root.clientWidth * Math.sin((Math.abs(degrees) * Math.PI) / 180);
    const lay = (angle: number) => `perspective(${far}px) translateZ(${depth}px) rotateY(${angle}deg)`;
    from.style.transform = lay(degrees);
    next.style.transform = lay(degrees - 180 * (Math.sign(degrees) || 1));
  };

  return {
    lean,
    /** The sheet after a part of the turn, from 0 to 1. */
    pose: (q: number, way: number) => lean((Math.sign(way) || 1) * 180 * smooth(1 - (1 - clamp(q, 0, 1)) ** 1.5)),
    /** The turn is done; or it was taken back. */
    end(done = true) {
      if (done) show(to);
      forget();
      root.style.removeProperty("overflow-x");
    },
  };
}

// ── The ink ──

/** The burst: the swollen word breaks into a splash, its ink runs over the window in dots, and the dots open on the other side. */
function bursting(stage: Stage, word: Word, last: Pose, to: Side) {
  const { g, reach, width } = stage;
  const height = window.innerHeight;
  const pitch = clamp(width / 96, 9.5, 15);

  // The dots in all their sizes, drawn once.
  const LEVELS = 24;
  const sharp = Math.min(devicePixelRatio, 2.5);
  const box = Math.ceil(pitch * 1.6 * sharp);
  const dots = document.createElement("canvas");
  dots.width = box * (LEVELS + 1);
  dots.height = box;
  const d = dots.getContext("2d")!;
  for (let level = 1; level <= LEVELS; level++) {
    d.beginPath();
    d.arc(box * (level + 0.5), box / 2, pitch * 0.76 * Math.sqrt(level / LEVELS) * sharp, 0, 6.2832);
    d.fill();
  }

  // The front of the ink is not round: it runs further here than there.
  const waves = [2, 3, 5, 9].map((times) => ({ times, turn: Math.random() * 6.28, size: 0.12 / Math.sqrt(times / 2) }));
  const edge = (angle: number, rough: number) => 1 + rough * waves.reduce((sum, { times, turn, size }) => sum + size * Math.sin(times * angle + turn), 0);

  const columns = Math.ceil(width / pitch) + 1;
  const rows = Math.ceil((height + 2 * reach) / pitch) + 1;
  const far = new Float32Array(columns * rows);
  const turn = new Float32Array(columns * rows);
  let most = 0;
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const [x, y] = [(column + 0.5) * pitch - last.x, (row + 0.5) * pitch - reach - last.y];
      const at = row * columns + column;
      far[at] = Math.hypot(x, y);
      turn[at] = Math.atan2(y, x);
      most = Math.max(most, far[at]);
    }
  /** How far the front has to go until the last dot is reached. */
  const whole = (band: number, rough: number) => {
    let least = 0;
    for (let at = 0; at < far.length; at++) least = Math.max(least, (far[at] + band) / edge(turn[at], rough));
    return least;
  };

  /** Lays the dots. Between `front` and `band` before it they go from nothing to closed; or the other way round. */
  const lay = (front: number, band: number, rough: number, opening: boolean) => {
    g.fillStyle = "#000";
    for (let row = 0; row < rows; row++) {
      const y = row * pitch - reach;
      let run = -1;
      for (let column = 0; column <= columns; column++) {
        const at = row * columns + column;
        const share = column < columns ? clamp((front * edge(turn[at], rough) - far[at]) / band, 0, 1) : 0;
        const ink = column < columns ? (opening ? 1 - share : share) : 0;
        if (ink >= 1) {
          if (run < 0) run = column;
          continue;
        }
        if (run >= 0) {
          g.fillRect(run * pitch - 0.4, y - 0.4, (column - run) * pitch + 0.8, pitch + 0.8);
          run = -1;
        }
        const level = Math.round(ink * LEVELS);
        if (level > 0) g.drawImage(dots, box * level, 0, box, box, (column + 0.5) * pitch - box / sharp / 2, y + pitch / 2 - box / sharp / 2, box / sharp, box / sharp);
      }
    }
  };

  // The splash: drops thrown out from the rim of the word, each with its tail.
  const radius = 0.5 * Math.hypot(word.width, word.height) * (last.scale ?? 1);
  const small = clamp(Math.hypot(width, height) / 1450, 0.58, 1.15);
  const drops = Array.from({ length: 190 }, () => {
    const angle = Math.random() * 6.2832;
    const speed = small * (0.7 + 3.1 * Math.random() ** 1.5);
    const from = radius * (0.35 + 0.5 * Math.random());
    return {
      x: last.x + Math.cos(angle) * from,
      y: last.y + Math.sin(angle) * from * 0.8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 1.6 + (15 * small - 3 * speed) * Math.random() ** 1.3,
    };
  });

  const RUNNING = 620;
  const OPENING = 620;
  const thin = radius * 0.5;
  const wide = Math.max(140, most * 0.3);
  const reached = whole(wide, 1);
  const opened = whole(wide, 0.45);
  // Behind the upper bar of an iPhone, above the start of the page, lies the ground: it goes black with the ink.
  const ground = document.body.style.background;
  const edgeOfPage = Math.floor(reach / pitch) * columns + (columns >> 1);
  const tint = (front: number, band: number, rough: number, opening: boolean) => {
    if (!reach) return;
    const share = (front * edge(turn[edgeOfPage], rough) - far[edgeOfPage]) / band;
    document.body.style.background = share > 0.6 !== opening ? "#000" : ground;
  };

  let time = 0;
  /** Draws the next moment. False when it is over. */
  return (dt: number) => {
    time += dt;
    if (time < RUNNING) {
      const q = time / RUNNING;
      // First the drops fly, then the ink runs after them and overtakes them. It begins as large as the word was.
      const run = 0.1 * q + 0.9 * q ** 1.75;
      const ink = [mix(radius * 0.55 + thin, reached, run), mix(thin, wide, Math.min(1, run * 2)), mix(2.1, 1, Math.min(1, run * 2.4)), false] as const;
      lay(...ink);
      tint(...ink);
      g.strokeStyle = "#000";
      g.lineCap = "round";
      for (const drop of drops) {
        drop.x += drop.vx * dt;
        drop.y += drop.vy * dt;
        const slower = Math.exp(-dt / 210);
        drop.vx *= slower;
        drop.vy *= slower;
        g.lineWidth = 2 * Math.max(1.2, drop.r);
        g.beginPath();
        g.moveTo(drop.x, drop.y);
        g.lineTo(drop.x - drop.vx * 14, drop.y - drop.vy * 14);
        g.stroke();
      }
      return true;
    }
    if ((root.dataset.side ?? "front") !== to) {
      show(to);
      forget();
    }
    const q = (time - RUNNING) / OPENING;
    if (q >= 1) {
      if (reach) document.body.style.background = ground;
      return false;
    }
    const ink = [opened * (0.85 * q + 0.15 * q * q), wide, 0.45, true] as const;
    lay(...ink);
    tint(...ink);
    return true;
  };
}

// ── The hand ──

let busy = false;
/** Where the page stood when the front was left. */
let stood: number | undefined;

/** Bare paper is turned back by itself, unless something is written on it. */
async function look() {
  await prepared;
  if (root.dataset.side !== "back" || quit) return;
  if (isWritten()) show("back");
  else quit = wait(turnBack, () => show("back"));
}

/** The back is a step in the history, so that the Back button leads to the front. The page does not move with that step. */
function opened() {
  look();
  stood = window.scrollY;
  if (history.state?.side === "back") return;
  history.scrollRestoration = "manual";
  history.pushState({ side: "back" }, "");
  history.scrollRestoration = "auto";
}

let stepping = false;
/** The front is there again: so the step is taken back. */
function stepBack() {
  if (history.state?.side !== "back") return;
  stepping = true;
  history.back();
}

function hold(element: HTMLElement, first: PointerEvent) {
  busy = true;
  const start = { x: first.clientX, y: first.clientY };
  const hand = { ...start };
  const finger = first.pointerType !== "mouse";
  const trace: (Point & { time: number })[] = [];
  const began = performance.now();
  let held = true;
  let thrown: Point = { x: 0, y: 0 };

  const own = new AbortController();
  const { signal } = own;
  const listen = (type: string, heard: (event: any) => void) => window.addEventListener(type, heard, { signal });
  listen("pointermove", (event: PointerEvent) => {
    if (event.pointerId !== first.pointerId) return;
    hand.x = event.clientX;
    hand.y = event.clientY;
    trace.push({ ...hand, time: performance.now() });
    if (trace.length > 16) trace.shift();
  });
  for (const type of ["pointerup", "pointercancel"])
    listen(type, (event: PointerEvent) => {
      if (event.pointerId !== first.pointerId || !held) return;
      thrown = speed();
      held = false;
    });
  /** How fast the hand is, from its last moves. */
  const speed = (within = 90): Point => {
    const now = performance.now();
    const recent = trace.filter(({ time }) => now - time < within);
    if (recent.length < 2) return { x: 0, y: 0 };
    const [a, b] = [recent[0], recent[recent.length - 1]];
    const time = Math.max(8, b.time - a.time);
    const v = { x: (b.x - a.x) / time, y: (b.y - a.y) / time };
    const most = Math.min(1, 3 / (Math.hypot(v.x, v.y) || 1));
    return { x: v.x * most, y: v.y * most };
  };

  const wait = (now: number) => {
    // Someone who marks the text or presses in passing is left alone.
    if (!held || Math.hypot(hand.x - start.x, hand.y - start.y) > 8) {
      own.abort();
      busy = false;
      return;
    }
    if (now - began < LOOSENING) requestAnimationFrame(wait);
    else loosen(now);
  };
  requestAnimationFrame(wait);

  const loosen = (then: number) => {
    for (const type of ["selectstart", "dragstart", "contextmenu"]) listen(type, (event: Event) => event.preventDefault());
    getSelection()?.removeAllRanges();
    root.classList.add("is-holding");
    try {
      element.setPointerCapture(first.pointerId);
    } catch {}
    const word = take(element);
    const stage = raise();
    element.classList.add("is-away");

    let mode: "loose" | "torn" | "home" | "thrown" | "burst" = "loose";
    let swell = 0;
    let last = then;
    let age = 0;
    const at = { x: word.x, y: word.y, vx: 0, vy: 0, angle: 0, spin: 0, scale: 1, stretch: 0, along: 0, weight: word.weight };
    let turn: ReturnType<typeof turning> | undefined;
    let way = 1;
    let burst: ReturnType<typeof bursting> | undefined;
    const full = clamp(window.innerWidth * 0.25, 175, 330) / word.width;

    const done = () => {
      stage.lower();
      own.abort();
      root.classList.remove("is-holding");
      busy = false;
    };

    const frame = (now: number) => {
      const dt = clamp(now - last, 0, 40);
      last = now;
      age += dt;
      stage.wipe();
      const pull = { x: hand.x - start.x, y: hand.y - start.y };
      // Where animations are switched off the word still follows the hand, and then the side changes at once.
      if (stillness.matches && (mode === "thrown" || mode === "burst")) {
        show("back");
        forget();
        mend(element);
        opened();
        done();
        return;
      }
      const length = Math.hypot(pull.x, pull.y);

      if (mode === "loose" || (mode === "home" && swell > 0)) {
        if (mode === "loose" && !held) [mode, age] = ["home", 0];
        swell = clamp(swell + (mode === "loose" && length < 10 ? dt / SWELLING : -dt / 170), 0, 1);
        const give = mode === "loose" ? 0.3 : 0;
        at.x += (word.x + pull.x * give - at.x) * toward(dt, 18);
        at.y += (word.y + pull.y * give - at.y) * toward(dt, 18);
        at.along = Math.atan2(pull.y, pull.x);
        at.stretch += ((mode === "loose" ? Math.min(length, TEARING) * 0.0062 : 0) - at.stretch) * toward(dt, 30);
        // It swells slowly, then faster, and trembles before it bursts.
        const grown = swell ** 2.1;
        const nervous = clamp((swell - 0.55) / 0.45, 0, 1) ** 2;
        const scale = mix(1.04, full, grown) * (1 + 0.012 * nervous * Math.sin(now / 17));
        const [halfWide, halfHigh] = [(word.width * scale) / 2 + 22 * grown, (word.height * scale) / 2 + 22 * grown];
        const pose: Pose = {
          x: mix(at.x, clamp(at.x, halfWide, stage.width - halfWide), grown) + nervous * 2.4 * Math.sin(now / 11),
          y: mix(at.y, clamp(at.y, halfHigh, window.innerHeight - halfHigh), grown) + nervous * 2.4 * Math.cos(now / 13),
          angle: nervous * 0.022 * Math.sin(now / 23),
          scale,
          weight: mix(word.weight, 1000, Math.min(1, swell * 1.6)),
          puff: 0.2 * grown,
          along: at.along,
          stretch: at.stretch,
        };
        if (mode === "loose" && swell >= 1) {
          mode = "burst";
          burst = bursting(stage, word, pose, "back");
        } else if (mode === "loose" && length > TEARING && swell < 0.3) {
          mode = "torn";
          swell = 0;
          at.scale = 1.42;
          pierce(element, word);
          ready("back");
        }
        if (mode !== "burst") draw(stage.g, word, { ...pose, rim: mode === "torn" ? RIM : 0 });
      } else if (mode === "torn") {
        const v = speed();
        const lift = finger ? 38 : 0;
        at.x += (word.x + pull.x - at.x) * toward(dt, 32);
        at.y += (word.y + pull.y - lift - at.y) * toward(dt, 32);
        at.angle += (clamp(v.x * 0.24, -0.6, 0.6) - at.angle) * toward(dt, 80);
        at.scale += (1.24 - at.scale) * toward(dt, 70);
        at.stretch += (0 - at.stretch) * toward(dt, 60);
        draw(stage.g, word, { ...at, rim: RIM });
        if (!held) {
          const near = Math.hypot(at.x - word.x, at.y + lift - word.y) < 46 && Math.hypot(thrown.x, thrown.y) < 0.5;
          [mode, age] = [near ? "home" : "thrown", 0];
          at.vx = thrown.x;
          at.vy = thrown.y;
          at.spin = clamp(thrown.x * 0.005, -0.012, 0.012) || 0.002;
          root.classList.remove("is-holding");
        }
      } else if (mode === "home") {
        // Back to its place.
        const k = toward(dt, 45);
        at.x += (word.x - at.x) * k;
        at.y += (word.y - at.y) * k;
        at.angle += (0 - at.angle) * k;
        at.scale += (1 - at.scale) * k;
        at.stretch += (0 - at.stretch) * k;
        draw(stage.g, word, { ...at, rim: element.querySelector("canvas") ? RIM : 0 });
        if (Math.hypot(at.x - word.x, at.y - word.y) < 0.4 && Math.abs(at.scale - 1) < 0.01) {
          forget();
          mend(element);
          done();
          return;
        }
      } else if (mode === "thrown") {
        at.vy += GRAVITY * dt;
        at.x += at.vx * dt;
        at.y += at.vy * dt;
        at.angle += at.spin * dt;
        const out = at.y > window.innerHeight + stage.reach + word.size * 2 || at.x < -word.size * 3 || at.x > stage.width + word.size * 3;
        if (!out) draw(stage.g, word, { ...at, rim: RIM });
        if (age > 70 && !turn) {
          // The sheet is taken along by the throw: it turns the way the word went.
          way = Math.sign(Math.abs(thrown.x) > 0.2 ? thrown.x : at.x - word.x) || 1;
          turn = turning("back");
          age = 0.001;
        }
        if (turn) {
          const q = age / TURNING;
          turn.pose(q, way);
          if (q >= 1 && out) {
            turn.end();
            mend(element);
            opened();
            done();
            return;
          }
        }
      } else if (mode === "burst" && burst && !burst(dt)) {
        mend(element);
        opened();
        done();
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
}

// ── The way back: the word is printed again ──

const LANDING = 95;
const GOING_OVER = 680;
/** How long the A waits for its I. */
const PATIENCE = 1700;

const name = document.querySelector<HTMLButtonElement>(".back .title button")!;
const letters = [...name.querySelectorAll<HTMLElement>(".letter")];
const rest = name.querySelector<HTMLElement>(".rest")!;
/** How many letters of the word stand again. */
let printed = 0;
let waiting = 0;
let place: ReturnType<typeof places>;
let struck: { turn: ReturnType<typeof turning>; lean: number; speed: number; over?: { from: number; time: number } } | undefined;

/** Where the letters and the rest of the name stand on the front, from the left edge of the name on the back. */
function places() {
  const word = [...document.querySelectorAll<HTMLElement>(".word")].find((one) => one.offsetParent !== null)!;
  const after = word.nextSibling as Text;
  const at = (text: Node, from: number, to: number) => {
    const range = document.createRange();
    range.setStart(text, from);
    range.setEnd(text, to);
    return range.getBoundingClientRect();
  };
  const edge = word.getBoundingClientRect().left;
  const [a, i] = [at(word.firstChild!, 0, 1), at(word.firstChild!, 1, 2)];
  const begin = after.data.search(/\S/);
  return { letters: [a.left - edge, i.left - edge], rest: at(after, begin, begin + 1).left - edge, last: i.width };
}

/** The letters are gone from the back again, and the rest of the name stands where it stood. */
function clear() {
  window.clearTimeout(waiting);
  printed = 0;
  for (const letter of letters) letter.classList.remove("is-printed");
  rest.style.removeProperty("transform");
}

/** No second knock came: the A tips over and falls off. */
function drop() {
  const letter = letters[0];
  clear();
  if (stillness.matches) return;
  // The rest of the name closes up once the letter is out of the way.
  rest.style.transitionDelay = "0.22s";
  letter.animate(
    [
      { opacity: 1, transform: "none", easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" },
      { opacity: 1, transform: "rotate(-24deg)", offset: 0.4, easing: "cubic-bezier(0.5, 0, 1, 0.7)" },
      { opacity: 0, transform: "translate(-0.35em, 2.6em) rotate(-115deg)" },
    ],
    { duration: 460 },
  );
}

/** Sets the next letter, and knocks on the sheet with it. */
function print() {
  if (busy || printed === letters.length) return;
  window.clearTimeout(waiting);
  // Measured while the sheet hangs still: once it sways, the front stands mirrored behind it.
  if (!struck) {
    ready("front");
    place = places();
  }
  const letter = letters[printed];
  letter.style.left = `${place.letters[printed]}px`;
  printed++;
  const whole = printed === letters.length;
  letter.classList.add("is-printed");
  rest.style.removeProperty("transition-delay");
  rest.style.transform = `translateX(${place.rest - (whole ? 0 : place.last)}px)`;
  if (!whole) waiting = window.setTimeout(drop, PATIENCE);
  if (stillness.matches) {
    forget();
    if (whole) arrive();
    return;
  }
  busy = whole;
  letter.animate(
    [
      { opacity: 0, transform: "translateY(-0.75em) rotate(-9deg) scale(2.7)", easing: "cubic-bezier(0.5, 0, 0.9, 0.5)" },
      { opacity: 1, transform: "translateY(0.05em) scale(1.14, 0.8)", offset: 0.52, easing: "cubic-bezier(0.2, 0.8, 0.4, 1)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: LANDING / 0.52 },
  );
  window.setTimeout(knock, LANDING, whole);
}

function knock(whole: boolean) {
  const still = !struck;
  struck ??= { turn: turning("front"), lean: 0, speed: 0 };
  // It is struck on its left, where the name stands: that side goes back.
  if (whole) struck.over = { from: struck.lean, time: 0 };
  else struck.speed -= 0.25;
  if (!still) return;
  let last = performance.now();
  const frame = (now: number) => {
    if (!struck) return;
    const dt = clamp(now - last, 0, 40);
    last = now;
    if (struck.over) {
      struck.over.time += dt;
      const q = Math.min(1, struck.over.time / GOING_OVER);
      struck.lean = mix(struck.over.from, -180, 1 - (1 - q ** 1.35) ** 2.4);
      if (q >= 1) {
        struck.turn.end();
        struck = undefined;
        busy = false;
        arrive();
        return;
      }
    } else {
      // It sways, and comes to rest.
      for (let left = dt; left > 0; left -= 4) {
        const step = Math.min(4, left);
        struck.speed -= (0.00036 * struck.lean + 0.0105 * struck.speed) * step;
        struck.lean += struck.speed * step;
      }
      if (Math.abs(struck.lean) < 0.06 && Math.abs(struck.speed) < 0.002) {
        struck.turn.end(false);
        struck = undefined;
        return;
      }
    }
    struck.turn.lean(struck.lean);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** The front is there. */
function arrive() {
  show("front");
  clear();
  stepBack();
}

/** The word is printed by itself, and the sheet goes over. */
function turnBack() {
  if (busy || root.dataset.side !== "back") return;
  while (printed < letters.length - 1) print();
  window.setTimeout(print, stillness.matches ? 0 : 150);
}

name.addEventListener("click", print);
window.addEventListener("keydown", (event) => {
  if (root.dataset.side !== "back" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if ((event.target as Element).closest?.("input")) return;
  const key = TEXT[printed];
  // With the Korean keyboard on, the same keys give ㅁ and ㅑ.
  if (!key || (event.code !== `Key${key}` && event.key.toUpperCase() !== key)) return;
  const { top, bottom } = name.getBoundingClientRect();
  if (bottom > 0 && top < window.innerHeight && !document.querySelector("dialog[open]")) print();
});

for (const element of document.querySelectorAll<HTMLElement>(".word")) {
  // A finger on the word moves the word, not the page, and marks nothing.
  element.addEventListener("touchstart", (event) => event.touches.length === 1 && event.preventDefault(), { passive: false });
  element.addEventListener("pointerdown", (event) => {
    if (event.isPrimary && event.button === 0 && !busy && !event.ctrlKey) hold(element, event);
  });
}

window.addEventListener("popstate", (event) => {
  if (event.state?.side === "back") {
    if (!busy) {
      show("back");
      look();
    }
    return;
  }
  history.scrollRestoration = "auto";
  if (stepping) {
    stepping = false;
    return;
  }
  if (busy || root.dataset.side !== "back") return;
  // From far down the page the front is met where it was left.
  if (name.getBoundingClientRect().bottom < 0) scrollTo({ top: stood ?? sides()[1].offsetTop - 1, behavior: "instant" });
  // After a swipe the browser has shown the front already.
  if (event.hasUAVisualTransition ?? window.matchMedia("(hover: none)").matches) {
    if (stood !== undefined) scrollTo({ top: stood, behavior: "instant" });
    show("front");
    clear();
    return;
  }
  turnBack();
});

// A page that opened on its back shows the front after all if nothing can stand there.
if (root.dataset.side === "back") prepared.then((is) => show(is ? "back" : "front"));
