// The icons of the site, drawn when it is built: the name, for the browser's tab
// and a phone's home screen, and the number of each day, for the tabs of Daily.
// An icon is a sheet of 32 by 32 in a colour of the palette, with round corners.
// What is written on it stands 4 or more from the edges, where the corners leave it room.
import sharp from "sharp"; // The image library that Astro already installs for the site's own pictures.
import { outlines } from "../data/outlines";
import { dayOfMonth, toneOf, type Tone } from "./daily";

/** Draws an icon for a size in pixels. */
type Icon = (size: number) => string;

// The colours of the sheets, as in global.css.
const colours: Record<Tone, string> = {
  red: "#f97d81",
  orange: "#f9ad7d",
  yellow: "#f9d77d",
  green: "#7fd9ac",
  blue: "#83b4f9",
  purple: "#bc9af7",
  brown: "#c49a83",
};

/** How round the corners are. */
const ROUND = 9;

const sheet = (size: number, tone: Tone, marks: string, round = ROUND) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">` +
  `<rect fill="${colours[tone]}" width="32" height="32" rx="${round}"/>${marks}</svg>`;

/** One letter or figure, fitted into a box. */
function mark(sign: string, x: number, y: number, width: number, height: number) {
  const outline = outlines[sign];
  const scale = `scale(${width / outline.width} ${height / 1000})`;
  return `<path transform="translate(${x} ${y}) ${scale}" d="${outline.path}"/>`;
}

const line = (letters: string, y: number, height: number) =>
  [...letters].map((letter, index) => mark(letter, 2 + 10 * index, y, 8, height)).join("");

// The letters and the lines keep 2 from each other, in a block of 28 by 28.
const name = line("KB", 2, 13) + line("SOO", 17, 13);
// At 16 pixels the lines of 13 would end in the middle of a pixel.
const nameAt16 = line("KB", 2, 14) + line("SOO", 18, 12);

/** The block of the name in the middle of the sheet, so many wide and high. */
const block = (marks: string, wide: number) =>
  `<g transform="translate(16 16) scale(${wide / 28}) translate(-16 -16)">${marks}</g>`;

/** The name, on the one colour that no section of the site has for its own. */
export const nameIcon: Icon = (size) => sheet(size, "purple", block(size === 16 ? nameAt16 : name, 24));

/** The name for a home screen, which rounds the corners off itself: here they are square. */
export const homeIcon: Icon = (size) =>
  sheet(size, "purple", block(name, 22.4), 0);

/** The number of a day on the colour of its weekday. Two figures are narrowed until they fit. */
export function dayIcon(date: string): Icon {
  const figures = [...dayOfMonth(date)];
  const height = 20;
  const gaps = 2 * (figures.length - 1);
  const natural = figures.map((figure) => (outlines[figure].width * height) / 1000);
  const total = natural.reduce((sum, width) => sum + width, 0);
  const narrowing = Math.min(1, (23 - gaps) / total);

  let x = (32 - total * narrowing - gaps) / 2;
  const number = figures.map((figure, index) => {
    const width = natural[index] * narrowing;
    const drawn = mark(figure, x, (32 - height) / 2, width, height);
    x += width + 2;
    return drawn;
  });
  return (size) => sheet(size, toneOf(date), number.join(""));
}

export const png = (icon: Icon, size: number) => sharp(Buffer.from(icon(size))).png().toBuffer();

/** An .ico file: the icon at several sizes, of which a browser takes the one it needs. */
export async function ico(icon: Icon, sizes = [16, 32, 48, 96]) {
  const pictures = await Promise.all(sizes.map((size) => png(icon, size)));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); // It is an icon, not a cursor.
  head.writeUInt16LE(sizes.length, 4);

  let start = head.length;
  pictures.forEach((picture, index) => {
    const entry = 6 + 16 * index;
    head.writeUInt8(sizes[index], entry); // width
    head.writeUInt8(sizes[index], entry + 1); // height
    head.writeUInt16LE(1, entry + 4); // colour planes
    head.writeUInt16LE(32, entry + 6); // bits for a pixel
    head.writeUInt32LE(picture.length, entry + 8);
    head.writeUInt32LE(start, entry + 12);
    start += picture.length;
  });
  return Buffer.concat([head, ...pictures]);
}
