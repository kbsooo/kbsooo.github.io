// A day's sheet has two sides, and the way to the back is the first word of the
// briefing's name. Held for a moment it comes loose, and then it can be pulled
// off the sheet and thrown away. Its place stays empty, and from there a stain
// spreads over the sheet: here and there its words and pictures turn into dots,
// the dots become those of what stands there on the other side, and out of them
// comes that side itself. The paper between them stays clean, and what both
// sides have in the same place stays as it is.
// On the back the place of the word is empty as well. When it is pressed, small
// dots come up in it and print the word again, letter after letter, and then the
// stain brings the front. Typing the two letters does the same. The Back button
// brings the front without the letters, and from far down the page without the
// stain as well.
import { isWritten, prepared, wait } from "./back";

type Side = "front" | "back";
interface Point {
  x: number;
  y: number;
}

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

// ── The glass over the page, on which the word flies and the dots stand ──

/** A pane as large as the window. It stays with the window, or it lies on the page and moves with it. */
function glass(stays: boolean) {
  const reach = bars();
  const canvas = document.createElement("canvas");
  const [width, height] = [root.clientWidth, window.innerHeight + 2 * reach];
  const sharp = Math.min(devicePixelRatio, 2.5);
  canvas.width = Math.round(width * sharp);
  canvas.height = Math.round(height * sharp);
  canvas.setAttribute("aria-hidden", "true");
  // Nothing that stays with the window is seen behind the bars of an iPhone.
  const fixed = stays && !reach;
  canvas.style.cssText =
    `position:${fixed ? "fixed" : "absolute"};left:0;top:${fixed ? 0 : window.scrollY - reach}px;` +
    `width:${width}px;height:${height}px;z-index:${stays ? 31 : 30};pointer-events:none`;
  document.body.append(canvas);
  const g = canvas.getContext("2d")!;
  return {
    canvas,
    g,
    reach,
    width,
    height,
    sharp,
    /** An empty pane, measured in the px of the window. */
    wipe() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(sharp, 0, 0, sharp, 0, reach * sharp);
    },
  };
}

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

// ── The stain ──

/** How long the stain takes to reach every place, in ms. */
const SPREADING = 540;
/** How long a place takes to turn into dots, and out of them again. */
const TURNING = 260;
/** How long it stays in the dots of the old side, and how long these take to become those of the other one. */
const RESTING = 100;
const CHANGING = 340;
/** Now everything is in dots, and the sheet is turned underneath. */
const COVERED = SPREADING + TURNING;
/** The places leave their dots in the order in which they came, the last one as soon as it has changed. */
const LEAVING = RESTING + CHANGING;
/** How much of a place's turn owes to its distance from the word; the rest is chance. */
const NEARNESS = 0.55;

/** A word or a picture on a sheet, and where it lies in the window. A word is named after the whole line it is of. */
interface Thing {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  picture: boolean;
  draw(g: CanvasRenderingContext2D): void;
}

/** The dots stand in rows over the sheet. */
interface Rows {
  columns: number;
  rows: number;
  /** The distance between two dots, and where the first row begins, in px of the window. */
  pitch: number;
  top: number;
}

/** What is to be seen of a sheet. */
function thingsOn(sheet: HTMLElement, { rows, pitch, top }: Rows) {
  const things: Thing[] = [];
  const seen = (box: DOMRect) => box.width > 0 && box.bottom > top && box.top < top + rows * pitch;
  for (const image of sheet.querySelectorAll("img")) {
    const box = image.getBoundingClientRect();
    if (!image.complete || !image.naturalWidth || image.src.startsWith("data:") || !seen(box)) continue;
    const { left, top, width, height } = box;
    things.push({ name: image.src, left, top, width, height, picture: true, draw: (g) => g.drawImage(image, left, top, width, height) });
  }
  const texts = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    range.selectNodeContents(text);
    if (!seen(range.getBoundingClientRect()) || text.parentElement!.closest(".is-away")) continue;
    const style = getComputedStyle(text.parentElement!);
    const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const spacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    pen.font = font;
    const rise = pen.measureText("x").fontBoundingBoxAscent;
    for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      const box = range.getBoundingClientRect();
      if (!seen(box)) continue;
      const { left, top, width, height } = box;
      const draw = (g: CanvasRenderingContext2D) => {
        g.font = font;
        g.letterSpacing = spacing;
        g.fillText(word, left, top + rise);
      };
      things.push({ name: `${index} ${text.data} ${font}`, left, top, width, height, picture: false, draw });
    }
  }
  return things;
}

/** The same thing, in the same place. */
const alike = (one: Thing, other: Thing) => one.name === other.name && Math.hypot(one.left - other.left, one.top - other.top) < 1;

/** How large each dot has to be to print these things. */
function printOf(things: Pick<Thing, "draw">[], { columns, rows, pitch, top }: Rows) {
  const FINE = 3;
  const canvas = document.createElement("canvas");
  const [width, height] = [(canvas.width = columns * FINE), (canvas.height = rows * FINE)];
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.scale(FINE / pitch, FINE / pitch);
  g.translate(0, -top);
  g.fillStyle = "#000";
  for (const thing of things) thing.draw(g);
  const { data } = g.getImageData(0, 0, width, height);
  const sizes = new Float32Array(columns * rows);
  for (let y = 0, at = 0; y < height; y++)
    for (let x = 0; x < width; x++, at += 4)
      sizes[Math.floor(y / FINE) * columns + Math.floor(x / FINE)] += 1 - (0.3 * data[at] + 0.59 * data[at + 1] + 0.11 * data[at + 2]) / 255;
  return sizes.map((ink) => Math.min(1, 2 * Math.sqrt(ink / FINE ** 2 / Math.PI)));
}

/** Dots of every size, drawn once. */
function dotsOf(pitch: number, sharp: number) {
  const SIZES = 64;
  const box = Math.ceil(pitch * sharp) + 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = box * 8;
  const g = canvas.getContext("2d")!;
  for (let size = 1; size < SIZES; size++) {
    g.beginPath();
    g.arc(box * ((size % 8) + 0.5), box * ((size >> 3) + 0.5), ((size / (SIZES - 1)) * pitch * sharp) / 2, 0, 2 * Math.PI);
    g.fill();
  }
  const wide = box / sharp;
  return (g: CanvasRenderingContext2D, x: number, y: number, size: number) => {
    const at = Math.round(size * (SIZES - 1));
    if (at > 0) g.drawImage(canvas, box * (at % 8), box * (at >> 3), box, box, x - wide / 2, y - wide / 2, wide, wide);
  };
}

/** When the stain reaches each place, from 0 to 1. It breaks out in spots, sooner near the word than far from it, and they grow until they meet. */
function spread({ columns, rows, pitch, top }: Rows, from: Point) {
  // The spots stand a twelfth of the window apart.
  const apart = clamp((columns * pitch) / 12, 70, 130) / pitch;
  const heart = { x: from.x / pitch, y: clamp((from.y - top) / pitch, 0, rows) };
  const most = Math.hypot(Math.max(heart.x, columns - heart.x), Math.max(heart.y, rows - heart.y));
  const spots = [{ ...heart, turn: 0 }];
  for (let row = 0; row < rows; row += apart)
    for (let column = 0; column < columns; column += apart) {
      const [x, y] = [column + Math.random() * apart, row + Math.random() * apart];
      spots.push({ x, y, turn: mix(Math.random(), Math.hypot(x - heart.x, y - heart.y) / most, NEARNESS) });
    }
  // They grow faster here and slower there, so none of them is round.
  const knot = apart / 2;
  const wide = Math.ceil(columns / knot) + 2;
  const knots = Float32Array.from({ length: wide * (Math.ceil(rows / knot) + 2) }, Math.random);
  const turns = new Float32Array(columns * rows);
  let last = 0;
  for (let at = 0; at < turns.length; at++) {
    const column = at % columns;
    const row = Math.floor(at / columns);
    const near = Math.floor(row / knot) * wide + Math.floor(column / knot);
    const u = smooth((column / knot) % 1);
    const rough = mix(mix(knots[near], knots[near + 1], u), mix(knots[near + wide], knots[near + wide + 1], u), smooth((row / knot) % 1));
    const pace = (0.28 * (0.5 + rough)) / apart;
    let first = Infinity;
    for (const spot of spots) {
      const aside = column + 0.5 - spot.x;
      const down = row + 0.5 - spot.y;
      first = Math.min(first, spot.turn + pace * Math.sqrt(aside * aside + down * down));
    }
    turns[at] = first;
    last = Math.max(last, first);
  }
  return turns.map((turn) => turn / last);
}

interface Stain {
  /** It spreads over the sheet. Once everything is in dots the sheet is `turned`; when the last dots are gone, it is `over`. */
  run(turned: () => void, over: () => void): void;
  end(): void;
}

/** A stain that spreads from a place, and through which the sheet comes to show its other side. */
function stain(from: Point, to: Side): Stain {
  ready(to);
  const [old, next] = to === "back" ? sides() : sides().reverse();
  const { canvas, g, reach, sharp, width, height, wipe } = glass(false);
  const began = window.scrollY;

  // The rows begin with the sheet and end with it, or with the window.
  const [one, other] = [old, next].map((sheet) => sheet.getBoundingClientRect());
  const top = Math.max(-reach, one.top);
  const foot = Math.min(height - reach, Math.max(one.bottom, other.bottom));
  const columns = Math.round(width / clamp(width / 190, 5.5, 10));
  const pitch = width / columns;
  const rows: Rows = { columns, rows: Math.max(1, Math.ceil((foot - top) / pitch)), pitch, top };
  const dot = dotsOf(pitch, sharp);
  const turns = spread(rows, from);

  // What both sides have in the same place is left alone.
  const [before, after] = [thingsOn(old, rows), thingsOn(next, rows)];
  const kept = before.filter((thing) => after.some((other) => alike(thing, other)));
  const [going, coming] = [before, after].map((things) => things.filter((thing) => !kept.some((other) => alike(thing, other))));
  const [was, will] = [printOf(going, rows), printOf(coming, rows)];

  let time = 0;
  const way = (since: number, lasting: number) => smooth(clamp((time - since) / lasting, 0, 1));
  /** How far the dots of a place have become those of the other side. */
  const changed = (at: number) => way(turns[at] * SPREADING + TURNING + RESTING, CHANGING);
  const middle = ({ left, top: y, width, height }: Thing) =>
    Math.floor(clamp((y + height / 2 - top) / pitch, 0, rows.rows - 1)) * columns + Math.floor(clamp((left + width / 2) / pitch, 0, columns - 1));

  const field = getComputedStyle(old).backgroundColor;
  const small = document.createElement("canvas");
  small.width = columns;
  small.height = rows.rows;
  const veil = small.getContext("2d")!;
  const share = veil.createImageData(columns, rows.rows);
  const sizes = new Float32Array(turns.length);
  const lay = () => {
    for (let at = 0; at < turns.length; at++) {
      const dotted = way(turns[at] * SPREADING, TURNING) * (1 - way(COVERED + turns[at] * LEAVING, TURNING));
      share.data[at * 4 + 3] = 255 * dotted;
      sizes[at] = mix(was[at], will[at], changed(at)) * dotted;
    }
    veil.putImageData(share, 0, 0);

    // The things themselves vanish under paper of the sheet's own colour. Under a
    // picture it is white, and that comes and goes in one piece.
    wipe();
    g.fillStyle = field;
    g.fillRect(0, top, width, rows.rows * pitch);
    g.fillStyle = "#fff";
    for (const thing of [...going, ...coming]) {
      if (!thing.picture) continue;
      const gone = changed(middle(thing));
      g.globalAlpha = going.includes(thing) ? 1 - gone : gone;
      g.fillRect(thing.left, thing.top, thing.width, thing.height);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "destination-in";
    g.drawImage(small, 0, top, width, rows.rows * pitch);
    g.globalCompositeOperation = "source-over";
    for (const { left, top, width, height } of kept) g.clearRect(left, top, width, height);

    for (let at = 0; at < sizes.length; at++) dot(g, ((at % columns) + 0.5) * pitch, top + (Math.floor(at / columns) + 0.5) * pitch, sizes[at]);
  };

  const end = () => {
    canvas.remove();
    forget();
  };
  return {
    end,
    run(turned, over) {
      // The page has moved since, or the window has changed: then it is made anew.
      if (window.scrollY !== began || root.clientWidth !== width || window.innerHeight + 2 * reach !== height) {
        end();
        return stain({ x: from.x, y: from.y + began - window.scrollY }, to).run(turned, over);
      }
      if (stillness.matches) {
        end();
        turned();
        return over();
      }
      let there = false;
      let last = performance.now();
      const frame = (now: number) => {
        time += clamp(now - last, 0, 40);
        last = now;
        if (time >= COVERED && !there) {
          there = true;
          turned();
        }
        if (time >= COVERED + LEAVING + TURNING) {
          end();
          return over();
        }
        lay();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
  };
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
    if (!done && time >= PRINTING * ends.length) {
      done = true;
      printed();
    }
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
    const ink = stain(word, "back");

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
  busy = true;
  const place = gap();
  const word = take(place);
  // A word that is printed first is there on both sides, and the stain leaves it alone.
  place.classList.toggle("is-away", atOnce);
  const ink = stain(word, "front");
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
