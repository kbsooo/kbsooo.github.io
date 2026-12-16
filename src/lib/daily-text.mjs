// The text of a day's briefing, taken out of its blocks and put back.
//
// A briefing is written in Korean. Its English is written part by part by
// scripts/translate-daily.mjs and set beside the Korean by src/lib/daily.ts.
// Both go through the functions here, so that a line of English always
// belongs to the line of Korean it was written for: a part is known by a mark
// made from its Korean text, and its English stands only while that mark is
// the same.
import { createHash } from "node:crypto";

/** @typedef {import("./daily").Run} Run */
/** @typedef {import("./daily").Block} Block */
/** @typedef {"headline" | "subheading" | "paragraph" | "quote" | "list item" | "picture credit"} Kind */
/** @typedef {{ kind: Kind, runs: Run[] }} Line */

/**
 * The blocks of a day in groups, one for each part: a new one begins at every
 * headline.
 * @param {Block[]} blocks
 * @returns {Block[][]}
 */
export function groups(blocks) {
  /** @type {Block[][]} */
  const out = [];
  for (const block of blocks) {
    if (out.length === 0 || (block.type === "heading" && block.level === 2)) out.push([]);
    out[out.length - 1].push(block);
  }
  return out;
}

/** @param {unknown} runs */
const said = (runs) =>
  Array.isArray(runs) && runs.some((run) => typeof run?.text === "string" && run.text.trim() !== "");

/**
 * The same blocks with every line of text passed through `put`, in reading
 * order: a headline, a paragraph, a quotation, an item of a list and then what
 * lies under it, the line under a picture. Code is left as it is, and so is a
 * line with nothing in it.
 * @param {Block[]} blocks
 * @param {(runs: Run[], kind: Kind) => Run[]} put
 * @returns {Block[]}
 */
export function mapText(blocks, put) {
  /** @type {(runs: Run[], kind: Kind) => Run[]} */
  const line = (runs, kind) => (said(runs) ? put(runs, kind) : runs);
  return blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return { ...block, text: line(block.text, block.level === 2 ? "headline" : "subheading") };
      case "paragraph":
        return { ...block, text: line(block.text, "paragraph") };
      case "quote":
        return { ...block, text: line(block.text, "quote") };
      case "list":
        return {
          ...block,
          items: block.items.map((item) => {
            const text = line(item.text, "list item");
            return { ...item, text, children: mapText(item.children ?? [], put) };
          }),
        };
      case "image":
        return { ...block, caption: line(block.caption, "picture credit") };
      default:
        return block;
    }
  });
}

/**
 * Every line of text in the blocks, in reading order.
 * @param {Block[]} blocks
 * @returns {Line[]}
 */
export function linesOf(blocks) {
  /** @type {Line[]} */
  const out = [];
  mapText(blocks, (runs, kind) => {
    out.push({ kind, runs });
    return runs;
  });
  return out;
}

/**
 * The mark of some lines: it changes when anything in them does, a letter, a
 * weight or the address of a link.
 * @param {Line[]} lines
 */
export function markOf(lines) {
  const told = lines.map(({ kind, runs }) => [
    kind,
    runs.map((run) => [run.text, +!!run.bold, +!!run.italic, +!!run.code, +!!run.strike, run.href ?? ""]),
  ]);
  return createHash("sha256").update(JSON.stringify(told)).digest("hex").slice(0, 16);
}

/**
 * Whether these lines of English may stand for those lines of Korean: one for
 * one, each with something in it, and no link to an address the Korean does
 * not link to.
 * @param {Line[]} lines
 * @param {unknown} texts
 * @returns {texts is Run[][]}
 */
export function fits(lines, texts) {
  if (!Array.isArray(texts) || texts.length !== lines.length) return false;
  return texts.every((runs, index) => {
    if (!said(runs)) return false;
    const known = new Set(lines[index].runs.map((run) => run.href).filter(Boolean));
    return runs.every(
      (/** @type {any} */ run) =>
        run !== null &&
        typeof run === "object" &&
        typeof run.text === "string" &&
        (run.href === undefined || known.has(run.href)),
    );
  });
}

/**
 * The blocks with other text in them, a line for each line the blocks have.
 * @param {Block[]} blocks
 * @param {Run[][]} texts
 */
export function withTexts(blocks, texts) {
  let index = 0;
  return mapText(blocks, () => texts[index++]);
}
