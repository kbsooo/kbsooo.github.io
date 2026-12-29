// A day's sheet has two sides, and the way to the back is the first word of the
// briefing's name. Held for a moment it comes loose, and then it can be pulled
// off the sheet and thrown away. Its place stays empty, and from there a stain
// spreads over the sheet and brings the other side (lib/stain.ts).
// On the back the place of the word is empty as well. When it is pressed, small
// dots come up in it and print the word again, letter after letter, and then the
// stain brings the front. Typing the two letters does the same. The Back button
// brings the front without the letters, and from far down the page without the
// stain as well.
import { isWritten, prepared, wait } from "./back";
import { clamp, dotsOf, filming, glass, printOf, settle, smooth, stain, stillness, underWay, type Change, type Point, type Rows } from "./stain";

type Side = "front" | "back";

/** How long the word is held before it comes loose, in ms. */
const LOOSENING = 240;
/** How far the hand goes before the word comes off, in px. */
const TEARING = 38;
/** px per ms per ms */
const GRAVITY = 0.0036;
const TEXT = "AI";
/** The paper that comes off around the letters, in parts of their size. */
const RIM = 0.15;

const root = document.documentElement;
const toward = (dt: number, time: number) => 1 - Math.exp(-dt / time);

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
  /** Paper around the letters, in parts of their size. */
  rim?: number;
  /** A pull along a direction. */
  along?: number;
  stretch?: number;
  ink?: string;
}

const pen = document.createElement("canvas").getContext("2d")!;

function set(g: CanvasRenderingContext2D, word: Word) {
  g.font = `${word.weight} ${word.size}px ${word.family}`;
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
  const ink = set(pen, word);
  word.width = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight;
  word.height = ink.actualBoundingBoxAscent;
  word.x = left + (ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft) / 2;
  word.y = baseline - word.height / 2;
  return word;
}

/** The word around its middle. */
function draw(g: CanvasRenderingContext2D, word: Word, pose: Pose) {
  const { x, y, angle = 0, scale = 1, rim = 0, along = 0, stretch = 0, ink = "#000" } = pose;
  g.save();
  g.translate(x, y);
  if (stretch) {
    g.rotate(along);
    g.scale(1 + stretch, 1 - stretch * 0.45);
    g.rotate(-along);
  }
  g.rotate(angle);
  g.scale(scale, scale);
  const size = set(g, word);
  const left = (size.actualBoundingBoxLeft - size.actualBoundingBoxRight) / 2;
  const foot = size.actualBoundingBoxAscent / 2;
  if (rim) {
    g.lineJoin = "round";
    g.lineWidth = 2 * rim * word.size;
    g.strokeStyle = word.field;
    g.strokeText(TEXT, left, foot);
  }
  g.fillStyle = ink;
  g.fillText(TEXT, left, foot);
  g.restore();
}

/** A small pane over the place of the word, measured in px from its own corner. */
function patch(element: HTMLElement, word: Word) {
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
  element.append(canvas);
  return { g, sharp, width, height, middle: { x: width / 2, y: height / 2 } };
}

/** What is left where the word was torn off: the bare paper. */
function pierce(element: HTMLElement, word: Word) {
  const { g, middle } = patch(element, word);
  draw(g, { ...word, field: word.paper }, { ...middle, rim: RIM, ink: word.paper });
}

const mend = (element: HTMLElement) => {
  element.querySelector("canvas")?.remove();
  element.classList.remove("is-away");
};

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
  const said = stays ? "News" : "AI news";
  if (kind.textContent !== said) {
    kind.textContent = said;
    if (!stillness.matches) kind.parentElement!.animate({ opacity: [0, 1] }, 400);
  }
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
    for (const name of ["display", "position", "left", "width", "visibility"]) sheet.style.removeProperty(name);
  }
}

/** The other side, for the stain that brings it. It stays laid out behind this one until the sheet is turned. */
function other(side: Side): Change {
  const [front, back] = sides();
  const [old, next] = side === "back" ? [front, back] : [back, front];
  const ahead: Change["ahead"] = (look) => {
    ready(side);
    return look();
  };
  return { old, next, ahead };
}

// ── The letters ──

/** How long a letter takes to come up in dots, and to grow together out of them, in ms. */
const PRINTING = 340;
const CLOSING = 120;

/** Prints the word into its empty place: small dots come up there, one letter after the other. */
function print(element: HTMLElement, word: Word, printed: () => void) {
  if (stillness.matches) return printed();
  const { g, sharp, width, height, middle } = patch(element, word);
  const pitch = word.size / 9;
  const rows: Rows = { columns: Math.ceil(width / pitch), rows: Math.ceil(height / pitch), pitch, top: 0 };
  const sizes = printOf([{ draw: (g) => draw(g, word, middle) }], rows);
  const dot = dotsOf(pitch, sharp);
  const spot = (at: number) => [((at % rows.columns) + 0.5) * pitch, (Math.floor(at / rows.columns) + 0.5) * pitch];
  // Where each letter ends.
  const { actualBoundingBoxLeft, actualBoundingBoxRight } = set(g, word);
  const left = middle.x + (actualBoundingBoxLeft - actualBoundingBoxRight) / 2;
  const ends = [...TEXT].map((_, letter) => left + g.measureText(TEXT.slice(0, letter + 1)).width);
  const letterAt = (at: number) => Math.min(ends.filter((end) => end < spot(at)[0]).length, ends.length - 1);
  const starts = sizes.map((_, at) => PRINTING * (letterAt(at) + 0.6 * Math.random()));

  const began = performance.now();
  let done = false;
  const all = () => {
    done = true;
    underWay();
    printed();
  };
  underWay(all);
  const frame = (now: number) => {
    const time = now - began;
    const closed = ends.map((_, letter) => smooth(clamp((time - PRINTING * (letter + 1)) / CLOSING, 0, 1)));
    g.clearRect(0, 0, width, height);
    for (let at = 0; at < sizes.length; at++) {
      const [x, y] = spot(at);
      dot(g, x, y, sizes[at] * smooth(clamp((time - starts[at]) / (0.4 * PRINTING), 0, 1)) * (1 - closed[letterAt(at)]));
    }
    for (const [letter, end] of ends.entries()) {
      const begin = letter ? ends[letter - 1] : 0;
      g.save();
      g.beginPath();
      g.rect(begin, 0, (letter < ends.length - 1 ? end : width) - begin, height);
      g.clip();
      g.globalAlpha = closed[letter];
      draw(g, word, middle);
      g.restore();
    }
    if (!done && time >= PRINTING * ends.length) all();
    if (time < PRINTING * ends.length + CLOSING) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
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
  else quit = wait(() => turnBack(), () => show("back"));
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
    const stage = glass(true);
    element.classList.add("is-away");
    const ink = stain(word, other("back"));

    let mode: "loose" | "torn" | "home" | "thrown" = "loose";
    let last = then;
    let age = 0;
    const at = { x: word.x, y: word.y, vx: 0, vy: 0, angle: 0, spin: 0, scale: 1, stretch: 0, along: 0 };
    /** The stain is spreading; or the other side is there. */
    let running = false;
    let there = false;

    const run = () => {
      running = true;
      ink.run(
        () => {
          show("back");
          forget();
          mend(element);
        },
        () => {
          opened();
          there = true;
        },
      );
    };
    const done = () => {
      stage.canvas.remove();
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
      if (there && stillness.matches) return done();
      const length = Math.hypot(pull.x, pull.y);

      if (mode === "loose") {
        // It lifts a little, and gives way to the hand until it comes off.
        at.x += (word.x + pull.x * 0.3 - at.x) * toward(dt, 18);
        at.y += (word.y + pull.y * 0.3 - at.y) * toward(dt, 18);
        at.along = Math.atan2(pull.y, pull.x);
        at.stretch += (Math.min(length, TEARING) * 0.0062 - at.stretch) * toward(dt, 30);
        at.scale += (1.14 - at.scale) * toward(dt, 60);
        draw(stage.g, word, at);
        if (!held) mode = "home";
        else if (length > TEARING) {
          mode = "torn";
          at.scale = 1.42;
          pierce(element, word);
        }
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
          mend(element);
          ink.end();
          forget();
          return done();
        }
      } else if (mode === "thrown") {
        at.vy += GRAVITY * dt;
        at.x += at.vx * dt;
        at.y += at.vy * dt;
        at.angle += at.spin * dt;
        const out = at.y > window.innerHeight + stage.reach + word.size * 2 || at.x < -word.size * 3 || at.x > stage.width + word.size * 3;
        if (!out) draw(stage.g, word, { ...at, rim: RIM });
        if (age > 70 && !running) run();
        if (there && out) return done();
      }
      requestAnimationFrame(frame);
    };
    // The word on the page is hidden from now on, so it is drawn at once.
    frame(then);
  };
}

// ── The way back ──

/** The empty places of the word on the back, one in each language. */
const gaps = [...sides()[1].querySelectorAll<HTMLElement>(".word")];
const gap = () => gaps.find((place) => place.offsetWidth > 0)!;

/** The word is printed into its place again, and then the front comes; or it comes at once. */
function turnBack(atOnce = false) {
  if (busy || root.dataset.side !== "back") return;
  settle();
  busy = true;
  const place = gap();
  const word = take(place);
  // A word that is printed first is there on both sides, and the stain leaves it alone.
  place.classList.toggle("is-away", atOnce);
  const ink = stain(word, other("front"));
  const run = () =>
    ink.run(
      () => {
        show("front");
        forget();
        mend(place);
        place.classList.add("is-away");
      },
      () => {
        busy = false;
        stepBack();
      },
    );
  if (atOnce) run();
  else print(place, word, run);
}

for (const place of gaps) place.addEventListener("click", () => turnBack());

let typed = 0;
window.addEventListener("keydown", (event) => {
  if (root.dataset.side !== "back" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if ((event.target as Element).closest?.("input") || document.querySelector("dialog[open]")) return;
  // With the Korean keyboard on, the same keys give ㅁ and ㅑ.
  if (event.code !== `Key${TEXT[typed]}` && event.key.toUpperCase() !== TEXT[typed]) return;
  typed = (typed + 1) % TEXT.length;
  const { top, bottom } = gap().getBoundingClientRect();
  if (!typed && bottom > 0 && top < window.innerHeight) turnBack();
});

for (const element of sides()[0].querySelectorAll<HTMLElement>(".word")) {
  // A finger on the word moves the word, not the page, and marks nothing.
  element.addEventListener("touchstart", (event) => event.touches.length === 1 && event.preventDefault(), { passive: false });
  element.addEventListener("pointerdown", (event) => {
    if (event.isPrimary && event.button === 0 && !busy && !filming() && !event.ctrlKey) hold(element, event);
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
  // From far down the page the front is there at once, where it was left; and
  // after a swipe, for which the browser has shown it already.
  const far = gap().getBoundingClientRect().bottom < 0;
  if (far || (event.hasUAVisualTransition ?? window.matchMedia("(hover: none)").matches)) {
    const stand = stood ?? (far ? sides()[1].offsetTop - 1 : undefined);
    if (stand !== undefined) scrollTo({ top: stand, behavior: "instant" });
    show("front");
    return;
  }
  turnBack(true);
});

// A page that opened on its back shows the front after all if nothing can stand there.
if (root.dataset.side === "back") prepared.then((is) => show(is ? "back" : "front"));
