// The stain: how what stands on a sheet gives way to something else. Here and
// there its words and pictures turn into dots, the dots become those of what
// comes in that place, and out of them comes that itself. The paper between them
// stays clean, and what is there before and after, in the same place, stays as
// it is.
//
// It brings the other side of a day's sheet (lib/turn.ts), and the other language
// of a briefing or the other paper on the back (lib/passage.ts).

export interface Point {
  x: number;
  y: number;
}

const root = document.documentElement;
export const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");
export const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
export const smooth = (q: number) => q * q * (3 - 2 * q);
const mix = (a: number, b: number, share: number) => a + (b - a) * share;
/** Behind the browser's bars of an iPhone the page is seen too. */
const bars = () => (root.classList.contains("under-bars") ? 150 : 0);

/** How long the stain takes to reach every place, in ms. */
const SPREADING = 540;
/** How long a place takes to turn into dots, and out of them again. */
const TURNING = 260;
/** How long it stays in the dots of what was there, and how long these take to become those of what comes. */
const RESTING = 100;
const CHANGING = 340;
/** Now everything is in dots, and what comes is laid out underneath. */
const COVERED = SPREADING + TURNING;
/** The places leave their dots in the order in which they came, the last one as soon as it has changed. */
const LEAVING = RESTING + CHANGING;
/** A sheet that ends in the window grows or shrinks while the dots cover it: from when, and for how long. */
const [GROWS, GROWING] = [COVERED - 220, 360];
/** How much of a place's turn owes to its distance from where the stain began; the rest is chance. */
const NEARNESS = 0.55;

// ── The glass over the page, on which the dots stand ──

/** A pane as large as the window. It stays with the window, or it lies on the page, or on a part of it, and moves with that. */
export function glass(stays: boolean, on: HTMLElement = document.body) {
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
  on.append(canvas);
  // On a sheet it is laid from the corner of that sheet, wherever the sheet holds its place.
  const { left, top } = canvas.getBoundingClientRect();
  if (!fixed && (left || top + reach)) {
    canvas.style.left = `${canvas.offsetLeft - left}px`;
    canvas.style.top = `${canvas.offsetTop - top - reach}px`;
  }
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

// ── What stands on a sheet, and its dots ──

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
export interface Rows {
  columns: number;
  rows: number;
  /** The distance between two dots, and where the first row begins, in px of the window. */
  pitch: number;
  top: number;
}

const pen = document.createElement("canvas").getContext("2d")!;

/** What is to be seen of a sheet between two heights of the window. */
export function thingsOn(sheet: HTMLElement, top: number, foot: number) {
  const things: Thing[] = [];
  const seen = (box: DOMRect) => box.width > 0 && box.bottom > top && box.top < foot;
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
export function printOf(things: Pick<Thing, "draw">[], { columns, rows, pitch, top }: Rows) {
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
export function dotsOf(pitch: number, sharp: number, ink = "#000") {
  const SIZES = 64;
  const box = Math.ceil(pitch * sharp) + 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = box * 8;
  const g = canvas.getContext("2d")!;
  g.fillStyle = ink;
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

/** When the stain reaches each place, from 0 to 1. It breaks out in spots, sooner near its beginning than far from it, and they grow until they meet. */
export function spread({ columns, rows, pitch, top }: Rows, from: Point) {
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

// ── The film ──

/** Brings the film that is under way to its end. */
let ending: (() => void) | undefined;

/** A film that can be brought to its end at once says how. */
export const underWay = (finish?: () => void) => {
  ending = finish;
};
/** Whether a film is under way. */
export const filming = () => ending !== undefined;
/** Brings what is under way to its end, and what that has begun. */
export function settle() {
  while (ending) {
    const finish = ending;
    ending = undefined;
    finish();
  }
}

/** What a sheet is to show instead of what it shows now. */
export interface Change {
  /** What is seen, and what will be: two sheets, or one and the same. */
  old: HTMLElement;
  next: HTMLElement;
  /** Lays out what will be seen, unseen, and looks at it. */
  ahead<T>(look: () => T): T;
  /** What has changed already: it is left alone. */
  spare?: HTMLElement;
}

export interface Stain {
  /**
   * It spreads over the sheet. Once everything is in dots the sheet is `turned`;
   * when the last dots are gone, it is `over`. If it is turned round on its way,
   * the sheet is turned back as well: both are told whether what comes is there.
   */
  run(turned: (there: boolean) => void, over: (there: boolean) => void): void;
  /** Turns it round, and it goes the way back that it came. */
  reverse(): void;
  end(): void;
}

/** A stain that spreads from a place, and through which a sheet comes to show something else. */
export function stain(from: Point, change: Change): Stain {
  settle();
  const { old, next, ahead, spare } = change;
  const paper = old.closest<HTMLElement>(".sheet")!;
  // One sheet that changes carries its dots, and what slides over it covers them.
  const { canvas, g, reach, sharp, width, height, wipe } = glass(false, old === next ? paper : undefined);
  const began = window.scrollY;
  const spoken = root.dataset.dailyLang;
  const columns = Math.round(width / clamp(width / 190, 5.5, 10));
  const pitch = width / columns;

  const look = (sheet: HTMLElement) => ({
    sheet: sheet.getBoundingClientRect(),
    things: thingsOn(sheet, -reach, height - reach + pitch),
    spare: spare?.getBoundingClientRect(),
  });
  const [was, will] = [look(old), ahead(() => look(next))];

  // The rows begin with the sheet and end with it, or with the window.
  const top = Math.max(-reach, was.sheet.top);
  const foot = Math.min(height - reach, Math.max(was.sheet.bottom, will.sheet.bottom));
  const rows: Rows = { columns, rows: Math.max(1, Math.ceil((foot - top) / pitch)), pitch, top };
  const { backgroundColor: field } = getComputedStyle(paper);
  const dot = dotsOf(pitch, sharp, getComputedStyle(old).color);
  const turns = spread(rows, from);

  // What is there before and after, in the same place, is left alone.
  const kept = was.things.filter((thing) => will.things.some((other) => alike(thing, other)));
  const [going, coming] = [was.things, will.things].map((things) => things.filter((thing) => !kept.some((other) => alike(thing, other))));
  const [before, then] = [printOf(going, rows), printOf(coming, rows)];
  const alone: Pick<DOMRect, "left" | "top" | "width" | "height">[] = [...kept];
  if (was.spare && will.spare && Math.hypot(was.spare.left - will.spare.left, was.spare.top - will.spare.top) < 1) {
    // With the line around it, if it has one.
    const { left, top, width, height } = was.spare;
    alone.push({ left: left - 7, top: top - 7, width: width + 14, height: height + 14 });
  }
  // What comes after a sheet that ends in the window would jump as the sheet changes: it is led there.
  const grows = old === next && Math.min(was.sheet.bottom, will.sheet.bottom) < height - reach;

  let time = 0;
  /** What comes is there. */
  let there = false;
  const way = (since: number, lasting: number) => smooth(clamp((time - since) / lasting, 0, 1));
  /** How far the dots of a place have become those of what comes. */
  const changed = (at: number) => way(turns[at] * SPREADING + TURNING + RESTING, CHANGING);
  const middle = ({ left, top: y, width, height }: Thing) =>
    Math.floor(clamp((y + height / 2 - top) / pitch, 0, rows.rows - 1)) * columns + Math.floor(clamp((left + width / 2) / pitch, 0, columns - 1));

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
      sizes[at] = mix(before[at], then[at], changed(at)) * dotted;
    }
    veil.putImageData(share, 0, 0);

    // The things themselves vanish under paper of the sheet's own colour. Under a
    // picture it is white, and that comes and goes in one piece.
    wipe();
    g.save();
    if (grows) {
      const tall = mix(was.sheet.height, will.sheet.height, way(GROWS, GROWING));
      old.style.height = `${tall}px`;
      g.beginPath();
      g.rect(0, top, width, was.sheet.top + tall - top);
      g.clip();
    }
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
    for (const { left, top, width, height } of alone) g.clearRect(left, top, width, height);

    for (let at = 0; at < sizes.length; at++) dot(g, ((at % columns) + 0.5) * pitch, top + (Math.floor(at / columns) + 0.5) * pitch, sizes[at]);
    g.restore();
  };

  let request = 0;
  const end = () => {
    cancelAnimationFrame(request);
    canvas.remove();
    if (grows) for (const name of ["height", "clip-path"]) old.style.removeProperty(name);
  };
  let onward = true;
  let anew: Stain | undefined;
  return {
    end,
    reverse() {
      if (anew) anew.reverse();
      else onward = !onward;
    },
    run(turned, over) {
      settle();
      // The page has moved since, or the window or the language has changed: then it is made anew.
      if (window.scrollY !== began || root.clientWidth !== width || window.innerHeight + 2 * reach !== height || root.dataset.dailyLang !== spoken) {
        end();
        anew = stain({ x: from.x, y: from.y + began - window.scrollY }, change);
        return anew.run(turned, over);
      }
      const finish = () => {
        underWay();
        end();
        if (there !== onward) turned((there = onward));
        over(there);
      };
      if (stillness.matches) return finish();
      underWay(finish);
      // What is not covered yet is cut off at its foot.
      if (grows) old.style.clipPath = "inset(-2rem -2rem 0)";
      let last = performance.now();
      const frame = (now: number) => {
        time += (onward ? 1 : -1) * clamp(now - last, 0, 40);
        last = now;
        if (onward ? time >= COVERED + LEAVING + TURNING : time <= 0) return finish();
        if (time >= COVERED !== there) turned((there = !there));
        lay();
        request = requestAnimationFrame(frame);
      };
      request = requestAnimationFrame(frame);
    },
  };
}
