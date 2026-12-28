// Puts a page that goes on the back of a day's sheet in order (sync-back.mjs).
//
// A page that comes in several editions a day has the time of each as a heading
// of the first level; the parts of an edition have headings of the second level,
// and the pieces of a part headings of the third. All of them stay in the order
// in which the page has them, whichever edition stands first.

import { plain } from "./notion.mjs";

/** A line of text cut at its first break. */
function cut(runs) {
  const at = plain(runs).indexOf("\n");
  let from = at + 1;
  const rest = [];
  for (const run of runs) {
    if (from < run.text.length) rest.push({ ...run, text: run.text.slice(from) });
    from = Math.max(0, from - run.text.length);
  }
  return [[{ text: plain(runs).slice(0, at).trim() }], rest];
}

/** A short first line that is no sentence says where a piece is from. */
const saysWhere = (block) => {
  const line = block.type === "paragraph" ? plain(block.text).trim() : "";
  return line.length > 0 && line.length < 60 && !/[.!?…"'”’]$/.test(line);
};

/** The pieces of one part. */
function piecesOf(blocks) {
  // Where no piece has a heading, each block of several lines is one: its first line, and what it says.
  // A block that is alone in this is only a text with a break in it, such as a quotation and its author.
  const lined = (block) => ["paragraph", "quote"].includes(block.type) && plain(block.text).trim().includes("\n");
  const listed = !blocks.some(({ type }) => type === "heading") && blocks.filter(lined).length > 1;
  const pieces = [];
  const begin = (heading) => pieces[pieces.push({ heading, pictures: [], body: [] }) - 1];
  for (const block of blocks) {
    if (block.type === "heading") {
      begin(block.text);
    } else if (listed && lined(block)) {
      const [line, rest] = cut(block.text);
      begin(line).body.push({ type: "paragraph", text: rest });
    } else {
      const piece = pieces.at(-1) ?? begin();
      if (block.type === "image") piece.pictures.push({ key: block.key, width: block.width, height: block.height, caption: block.caption });
      else piece.body.push(block);
    }
  }
  for (const piece of pieces) {
    if (piece.heading && piece.body.length > 1 && saysWhere(piece.body[0])) piece.source = plain(piece.body.shift().text).trim();
  }
  return pieces;
}

/** One page, as the back of the sheet shows it. */
export function paperOf(name, blocks) {
  const editions = [];
  let edition;
  let part;
  for (const block of blocks) {
    if (block.type === "divider") continue;
    if (block.type === "heading" && block.level === 1) {
      editions.push((edition = { time: plain(block.text).replace(/\s*KST$/, "").trim(), parts: [] }));
      part = undefined;
      continue;
    }
    if (!edition) editions.push((edition = { time: "", parts: [] }));
    const opens = block.type === "heading" && block.level === 2;
    if (opens || !part) edition.parts.push((part = { name: opens ? plain(block.text).trim() : "", blocks: [] }));
    if (!opens) part.blocks.push(block);
  }

  const set = editions.map(({ time, parts }) => ({
    time,
    parts: parts.map(({ name: title, blocks: own }) => {
      const pieces = piecesOf(own);
      // Short pieces without a picture stand side by side. One among them may say more.
      const brief = pieces.filter(({ body }) => body.length < 3).length;
      const short = pieces.length > 2 && brief > pieces.length / 2 && pieces.every(({ pictures }) => pictures.length === 0);
      return { name: title, short, pieces };
    }),
  }));
  const pieces = set.flatMap(({ parts }) => parts.flatMap((one) => one.pieces));
  const pictures = pieces.reduce((sum, piece) => sum + piece.pictures.length, 0);
  const stories = pieces.filter(({ heading }) => heading).length;
  const count = `${stories} ${stories === 1 ? "story" : "stories"}, ${pictures} ${pictures === 1 ? "picture" : "pictures"}`;
  return { name, count, editions: set };
}
