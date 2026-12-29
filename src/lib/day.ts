// From one day of Daily to another. The new page opens out of the day that was
// pressed, in its own colour (BaseLayout). Where that colour comes, the text of
// the last day stands in dots; these become the dots of the new text, and out of
// them that comes clear. What stands above the text changes with the colour.
//
// The dots of the last day are handed over as that page is left. The new page
// draws them at once (the script in DailyView), and here they go on from there.
import { clamp, dotsOf, glass, printOf, settle, smooth, spread, stillness, thingsOn, underWay, type Rows } from "./stain";

/** What one page hands to the next. Everything is measured in px of the window. */
export interface Handed {
  href: string;
  /** Where the day hangs that was pressed. */
  from: { x: number; y: number };
  /** The rows in which the dots stand, and how large each is, as a letter from "0" on. */
  rows?: Rows;
  sizes?: string;
  /** Where pictures hung: there the paper is white. */
  plates?: number[][];
}

/** A place begins to change so long after the page has come, the first one and the last one, in ms. */
const [FIRST, LAST] = [180, 440];
const CHANGING = 240;
/** Before a place has changed it begins to come clear. */
const [CLEARS, CLEARING] = [190, 230];
const OVER = LAST + CLEARS + CLEARING;
/** How long the text and its type may be waited for; and pictures, which can come later as well. */
const PATIENCE = 1500;
const GLIMPSE = 160;
/** The sizes that a letter can say. */
export const SIZES = 64;

const root = document.documentElement;
const briefings = () => [...document.querySelectorAll<HTMLElement>(".briefing")];
const shown = () => briefings().find((sheet) => sheet.offsetWidth > 0);
const reach = () => (root.classList.contains("under-bars") ? 150 : 0);
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The part of the window in which the text of a sheet is seen: under its head, and down to what follows it. */
function field(sheet: HTMLElement) {
  const top = Math.max(-reach(), sheet.querySelector(".sheet__head")!.getBoundingClientRect().bottom);
  const next = [...document.querySelectorAll<HTMLElement>(".sheet")].find(
    (other) => other.offsetWidth > 0 && !other.matches(".briefing") && sheet.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const foot = Math.min(window.innerHeight + reach(), sheet.getBoundingClientRect().bottom, next?.getBoundingClientRect().top ?? Infinity);
  return { top, foot };
}

const textOn = (sheet: HTMLElement, top: number, foot: number) =>
  [...sheet.querySelectorAll<HTMLElement>(":scope > .parts, :scope > .back__paper")].filter((text) => text.offsetWidth > 0).flatMap((text) => thingsOn(text, top, foot));

// ── The page that is left ──

let handed: Handed | undefined;

document.addEventListener("click", (event) => {
  handed = undefined;
  const day = (event.target as Element).closest<HTMLAnchorElement>(".week a");
  if (!day || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || stillness.matches) return;
  settle();
  const { left, top, width, height } = day.getBoundingClientRect();
  handed = { href: day.href, from: { x: left + width / 2, y: top + height / 2 } };
  const sheet = shown();
  // From the calendar the next page opens at its top: there is nothing to go on from.
  if (!sheet || !day.closest(".this-week")) return;
  const { top: begin, foot } = field(sheet);
  if (foot <= begin) return;
  const wide = root.clientWidth;
  const columns = Math.round(wide / clamp(wide / 190, 5.5, 10));
  const pitch = wide / columns;
  const rows: Rows = { columns, rows: Math.ceil((foot - begin) / pitch), pitch, top: begin };
  const things = textOn(sheet, begin, foot);
  handed.rows = rows;
  handed.sizes = String.fromCharCode(...printOf(things, rows).map((size) => 48 + Math.round(size * (SIZES - 1))));
  handed.plates = things.filter(({ picture }) => picture).map(({ left, top, width, height }) => [left, top, width, height]);
});

window.addEventListener("pagehide", () => {
  if (!handed) return;
  try {
    sessionStorage.setItem("day-dots", JSON.stringify(handed));
  } catch {
    // Without storage the next page opens without the dots.
  }
  handed = undefined;
});

// ── The page that comes ──

/** What DailyView has taken over and drawn. */
interface Arriving extends Handed {
  canvas?: HTMLCanvasElement;
  since: number;
  /** Shows the text, and takes the first dots away. */
  bare(): void;
}

async function arrive(last: Arriving) {
  let stopped = false;
  const stop = () => {
    stopped = true;
    last.bare();
  };
  underWay(stop);

  // Before the first frame the page does not stand yet where the last one stood.
  await new Promise(requestAnimationFrame);
  const began = performance.now();
  const late = () => performance.now() - began > PATIENCE;
  await Promise.race([document.fonts.ready, wait(PATIENCE)]);
  // The back is written as soon as it is unlocked.
  while (!stopped && !late() && root.dataset.side === "back" && !shown()?.matches(".is-written")) await new Promise(requestAnimationFrame);
  let sheet = shown();
  if (stopped) return;
  if (!root.classList.contains("is-arriving") || !sheet || (sheet.matches(".back") && !sheet.matches(".is-written"))) {
    underWay();
    return stop();
  }
  const { foot: end } = field(sheet);
  const near = [...sheet.querySelectorAll("img")].filter((image) => !image.complete && image.getBoundingClientRect().top < end && image.offsetWidth > 0);
  await Promise.race([Promise.all(near.map((image) => image.decode().catch(() => {}))), wait(GLIMPSE)]);
  if (stopped) return;
  sheet = shown()!;

  // From here to the first picture of the film nothing is shown in between.
  last.bare();
  const { top, foot } = field(sheet);
  const { canvas, g, sharp, width, wipe } = glass(false, sheet);
  const columns = Math.round(width / clamp(width / 190, 5.5, 10));
  const pitch = width / columns;
  // The rows go on where those of the last page stood, also if this head is not as high.
  const goesOn = last.rows && last.sizes && last.rows.columns === columns ? last.rows : undefined;
  const above = goesOn ? Math.max(0, Math.ceil((goesOn.top - top) / pitch)) : 0;
  const start = goesOn ? goesOn.top - above * pitch : top;
  const rows: Rows = { columns, rows: Math.max(1, Math.ceil((foot - start) / pitch)), pitch, top: start };
  const things = textOn(sheet, top, foot);
  const then = printOf(things, rows);
  const before = new Float32Array(then.length);
  if (goesOn)
    for (let at = above * columns, from = 0; at < before.length && from < last.sizes!.length; at++, from++)
      before[at] = (last.sizes!.charCodeAt(from) - 48) / (SIZES - 1);
  const turns = spread(rows, last.from);
  const plates = [
    ...(goesOn ? (last.plates ?? []) : []).map((box) => ({ box, comes: false })),
    ...things.filter(({ picture }) => picture).map(({ left, top, width, height }) => ({ box: [left, top, width, height], comes: true })),
  ];
  const { backgroundColor: paper, color } = getComputedStyle(sheet);
  const dot = dotsOf(pitch, sharp, color);

  const small = document.createElement("canvas");
  small.width = columns;
  small.height = rows.rows;
  const veil = small.getContext("2d")!;
  const share = veil.createImageData(columns, rows.rows);
  const sizes = new Float32Array(turns.length);
  const lay = (time: number) => {
    const way = (since: number, lasting: number) => smooth(clamp((time - since) / lasting, 0, 1));
    for (let at = 0; at < turns.length; at++) {
      const begins = FIRST + turns[at] * (LAST - FIRST);
      const dotted = 1 - way(begins + CLEARS, CLEARING);
      share.data[at * 4 + 3] = 255 * dotted;
      sizes[at] = (before[at] + (then[at] - before[at]) * way(begins, CHANGING)) * dotted;
    }
    veil.putImageData(share, 0, 0);
    wipe();
    g.save();
    g.beginPath();
    g.rect(0, top, width, foot - top);
    g.clip();
    g.fillStyle = paper;
    g.fillRect(0, top, width, foot - top);
    g.fillStyle = "#fff";
    const changed = way(FIRST, LAST - FIRST + CHANGING);
    for (const { box, comes } of plates) {
      g.globalAlpha = comes ? changed : 1 - changed;
      g.fillRect(box[0], box[1], box[2], box[3]);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "destination-in";
    g.drawImage(small, 0, start, width, rows.rows * pitch);
    g.globalCompositeOperation = "source-over";
    for (let at = 0; at < sizes.length; at++) dot(g, ((at % columns) + 0.5) * pitch, start + (Math.floor(at / columns) + 0.5) * pitch, sizes[at]);
    g.restore();
  };

  let request = 0;
  underWay(() => {
    cancelAnimationFrame(request);
    canvas.remove();
  });
  // What was waited for is part of the film, as far as nothing changes in it.
  let time = Math.min(performance.now() - last.since, FIRST);
  lay(time);
  let drawn = performance.now();
  const frame = (now: number) => {
    time += clamp(now - drawn, 0, 40);
    drawn = now;
    if (time >= OVER) return settle();
    lay(time);
    request = requestAnimationFrame(frame);
  };
  request = requestAnimationFrame(frame);
}

const arriving = (window as { __arriving?: Arriving }).__arriving;
if (arriving) void arrive(arriving);
