// Reads the pages of the days from Notion, for the scripts that write them into
// the site: sync-daily.mjs and sync-back.mjs.
//
// What comes from Notion is published without anyone reading it first, so it
// is treated as untrusted: text stays text, links must be http or https, and a
// picture is decoded and written again, never copied as it came.

import { createHash } from "node:crypto";

/** The Notion page that holds every day's pages. */
const parentPage = process.env.NOTION_DAILY_PAGE ?? "43a845fc6dd2803b8fd1e9b7820bc0ee";
/** The first day that goes on the site. */
export const since = "2026-11-01";

const api = "https://api.notion.com/v1";
const apiVersion = "2026-03-11";
/** No request may hang a run: Notion and the picture hosts each get this long. */
const timeoutMs = 30_000;
const maxPictureBytes = 25 * 1024 * 1024;

export const token = process.env.NOTION_TOKEN;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One GET to Notion, waiting and trying again when it says to slow down. */
async function notion(path) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(`${api}${path}`, {
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": apiVersion },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // The line dropped or the answer never came: try again a few times.
      if (attempt >= 3) throw new Error(`Notion did not answer for ${path.split("?")[0]}: ${error.name}`);
      await sleep(2 ** attempt * 1000);
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 5) {
      const wait = Number(response.headers.get("retry-after")) || 2 ** attempt;
      await sleep(wait * 1000);
      continue;
    }
    if (!response.ok) {
      // The body names the error; it never holds the token.
      const body = await response.json().catch(() => ({}));
      throw new Error(`Notion answered ${response.status} for ${path.split("?")[0]}: ${body.code ?? ""} ${body.message ?? ""}`);
    }
    return response.json();
  }
}

/** Every child block of a block or page, following the pages of the list. */
export async function children(blockId) {
  const blocks = [];
  let cursor;
  do {
    const query = new URLSearchParams({ page_size: "100" });
    if (cursor) query.set("start_cursor", cursor);
    const page = await notion(`/blocks/${blockId}/children?${query}`);
    blocks.push(...page.results);
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);
  return blocks;
}

/**
 * The pages of the days since the first one on the site: those whose title is a
 * date and a name, "YYYY.MM.DD AI 모닝 브리핑". `among` says how many pages there are in all.
 */
export async function dayPages() {
  // The day pages are child pages of the one parent page, among other pages.
  // Today they lie directly on it; if they are ever folded under a heading or
  // a toggle, they are found there too.
  const found = [];
  const collect = async (blockId, depth) => {
    for (const block of await children(blockId)) {
      if (block.type === "child_page") found.push(block);
      else if (block.has_children && block.type !== "child_database" && depth < 3) await collect(block.id, depth + 1);
    }
  };
  await collect(parentPage, 0);

  const pages = found
    .map((block) => ({ block, title: (block.child_page?.title ?? "").normalize("NFC").trim() }))
    .map(({ block, title }) => ({ block, title, match: /^(\d{4})\.(\d{2})\.(\d{2}) (.+)$/.exec(title) }))
    .filter(({ match }) => match)
    // The day is the one in the title: a page is made the evening before, by the clock Notion keeps.
    .map(({ block, title, match }) => ({
      id: block.id,
      date: `${match[1]}-${match[2]}-${match[3]}`,
      name: match[4],
      title,
      edited: block.last_edited_time ?? "",
    }))
    .filter(({ date }) => date >= since && !Number.isNaN(Date.parse(date)));
  return { pages, among: found.length };
}

/** The pages by their day. Of two pages for one day the one edited last stands. */
export function byDay(pages) {
  const days = new Map();
  for (const page of pages) {
    const other = days.get(page.date);
    if (!other || other.edited < page.edited) days.set(page.date, page);
  }
  return days;
}

/** A link is kept only if it is an ordinary web address. */
function safeLink(href) {
  if (typeof href !== "string") return undefined;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Notion's rich text, reduced to runs of text with the few marks the site sets. */
function runs(richText = []) {
  const out = [];
  for (const piece of richText) {
    const text = piece.plain_text ?? "";
    if (!text) continue;
    const run = { text };
    const marks = piece.annotations ?? {};
    if (marks.bold) run.bold = true;
    if (marks.italic) run.italic = true;
    if (marks.code) run.code = true;
    if (marks.strikethrough) run.strike = true;
    const href = safeLink(piece.href);
    if (href) run.href = href;
    const last = out.at(-1);
    const same = last && ["bold", "italic", "code", "strike", "href"].every((key) => last[key] === run[key]);
    if (same) last.text += text;
    else out.push(run);
  }
  return out;
}

export const plain = (pieces) => pieces.map(({ text }) => text).join("");

/** How the line that says who a picture is from begins: "사진: METR (CC-BY)". */
const creditPattern = /^(사진|이미지|그림|출처|자료|photo|image|source|credit)\s*[:：]/i;

let sharpModule;
/** The image library that Astro already installs for the site's own pictures. */
async function sharp() {
  sharpModule ??= (await import("sharp")).default;
  return sharpModule;
}

/** Fetches a picture and decodes it, ready to be written again. */
export async function picture(url) {
  const address = safeLink(url);
  if (!address) throw new Error("the picture has no web address");
  const response = await fetch(address, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`the picture answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxPictureBytes) throw new Error("the picture is too large");

  const make = await sharp();
  // Decoding fails on anything that is not a picture. Only the first frame of
  // an animation is kept, and nothing of the file's own metadata.
  return make(bytes, { animated: false, limitInputPixels: 80_000_000 }).rotate();
}

/**
 * Turn Notion's blocks into the site's own, smaller set. Unknown kinds are counted and skipped.
 * `context` counts what was met and says how a page is taken:
 *   highest   the highest level a heading keeps
 *   hang      writes the picture at an address under a key; what it returns goes into the block
 */
export async function convert(blocks, context) {
  const out = [];
  for (const block of blocks) {
    const data = block[block.type] ?? {};
    const nested = async () => (block.has_children ? convert(await children(block.id), context) : []);

    switch (block.type) {
      case "heading_1":
      case "heading_2":
      case "heading_3": {
        const text = runs(data.rich_text);
        if (text.length > 0) out.push({ type: "heading", level: Math.max(context.highest, Number(block.type.at(-1))), text });
        break;
      }
      case "paragraph": {
        const text = runs(data.rich_text);
        const line = plain(text).trim();
        const last = out.at(-1);
        let isCredit = false;
        if (last?.type === "image") {
          // Who a picture is from is written either under it, as its caption,
          // or as the line after it, and on some days as both. It is kept once,
          // with the picture.
          const credit = plain(last.caption).trim();
          if (credit) isCredit = credit === line;
          else if (creditPattern.test(line) && line.length <= 200) {
            last.caption = text;
            isCredit = true;
          }
        }
        if (line && !isCredit) out.push({ type: "paragraph", text });
        out.push(...(await nested()));
        break;
      }
      case "bulleted_list_item":
      case "numbered_list_item":
      case "to_do": {
        const ordered = block.type === "numbered_list_item";
        const item = { text: runs(data.rich_text), children: await nested() };
        const last = out.at(-1);
        if (last?.type === "list" && last.ordered === ordered) last.items.push(item);
        else out.push({ type: "list", ordered, items: [item] });
        break;
      }
      case "quote":
      case "callout": {
        const text = runs(data.rich_text);
        if (plain(text).trim()) out.push({ type: "quote", text });
        out.push(...(await nested()));
        break;
      }
      case "code": {
        const text = plain(runs(data.rich_text));
        if (text.trim()) out.push({ type: "code", text });
        break;
      }
      case "divider":
        out.push({ type: "divider" });
        break;
      case "image": {
        const url = data.type === "external" ? data.external?.url : data.file?.url;
        context.pictures += 1;
        // A picture is known by its block and when that block last changed, so
        // one that is already here is not fetched and written a second time.
        const key = createHash("sha256").update(`${block.id}:${block.last_edited_time}`).digest("hex").slice(0, 12);
        try {
          out.push({ type: "image", key, ...(await context.hang(url, key)), caption: runs(data.caption) });
        } catch (error) {
          // A picture that cannot be read is left out; the text still goes up.
          context.problems.push(`picture ${context.pictures}: ${error.message}`);
        }
        break;
      }
      case "toggle":
      case "synced_block":
      case "column_list":
      case "column": {
        const text = runs(data.rich_text);
        if (plain(text).trim()) out.push({ type: "paragraph", text });
        out.push(...(await nested()));
        break;
      }
      default:
        context.skipped[block.type] = (context.skipped[block.type] ?? 0) + 1;
    }
  }
  return out;
}

/** Every picture in a list of blocks, however deep. */
export function* picturesIn(blocks) {
  for (const block of blocks ?? []) {
    if (block.type === "image") yield block;
    if (block.type === "list") for (const item of block.items) yield* picturesIn(item.children);
  }
}
