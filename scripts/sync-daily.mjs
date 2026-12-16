// Copies the "AI 모닝 브리핑" pages from Notion into the site.
//
// Each day becomes one data file, src/data/daily/YYYY-MM-DD.json, and its
// pictures, re-encoded, in public/media/daily/YYYY-MM-DD/. Only pages whose title is
// "YYYY.MM.DD AI 모닝 브리핑" are read; everything else under the Notion page
// is left alone. Run it with the token in the environment:
//
//   node --env-file=.env scripts/sync-daily.mjs
//
// Options: --all reads every day again, --dry-run writes nothing.
//
// What comes from Notion is published without anyone reading it first, so it
// is treated as untrusted: text stays text, links must be http or https, and a
// picture is decoded and written again, never copied as it came.

import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "src", "data", "daily");
const mediaDir = join(root, "public", "media", "daily");

/** The Notion page that holds every day's pages. */
const parentPage = process.env.NOTION_DAILY_PAGE ?? "3dfb3708215a80c78790dc3ce77c6414";
/** The first day that goes on the site. */
const since = "2026-12-01";
/** Days this recent are read again on every run: a page is often revised later in the day. */
const recentDays = 4;
const titlePattern = /^(\d{4})\.(\d{2})\.(\d{2}) AI 모닝 브리핑$/;

const api = "https://api.notion.com/v1";
const apiVersion = "2026-03-11";
/** No request may hang a run: Notion and the picture hosts each get this long. */
const timeoutMs = 30_000;
const token = process.env.NOTION_TOKEN;

const all = process.argv.includes("--all");
const dryRun = process.argv.includes("--dry-run");

/** Widths a picture is written at: the small one for the page, the large one for the viewer. */
const widths = { small: 720, large: 1600 };
const maxPictureBytes = 25 * 1024 * 1024;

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
async function children(blockId) {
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

const plain = (pieces) => pieces.map(({ text }) => text).join("");

/** How the line that says who a picture is from begins: "사진: METR (CC-BY)". */
const creditPattern = /^(사진|이미지|그림|출처|자료|photo|image|source|credit)\s*[:：]/i;

let sharpModule;
/** The image library that Astro already installs for the site's own pictures. */
async function sharp() {
  sharpModule ??= (await import("sharp")).default;
  return sharpModule;
}

const exists = (path) => access(path).then(() => true, () => false);

/** Fetch a picture, decode it, and write it again as two WebP files. Returns what the page needs to know. */
async function picture(url, folder, name) {
  const address = safeLink(url);
  if (!address) throw new Error("the picture has no web address");
  const response = await fetch(address, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`the picture answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxPictureBytes) throw new Error("the picture is too large");

  const make = await sharp();
  // Decoding fails on anything that is not a picture. Only the first frame of
  // an animation is kept, and nothing of the file's own metadata.
  const source = make(bytes, { animated: false, limitInputPixels: 80_000_000 }).rotate();
  const large = await source
    .clone()
    .resize({ width: widths.large, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  const small = await source
    .clone()
    .resize({ width: widths.small, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer({ resolveWithObject: true });

  if (!dryRun) {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${name}.webp`), large.data);
    await writeFile(join(folder, `${name}.s.webp`), small.data);
  }
  return {
    file: `${name}.webp`,
    small: `${name}.s.webp`,
    width: large.info.width,
    height: large.info.height,
    smallWidth: small.info.width,
  };
}

/** Turn Notion's blocks into the site's own, smaller set. Unknown kinds are counted and skipped. */
async function convert(blocks, context) {
  const out = [];
  for (const block of blocks) {
    const data = block[block.type] ?? {};
    const nested = async () => (block.has_children ? convert(await children(block.id), context) : []);

    switch (block.type) {
      case "heading_1":
      case "heading_2":
      case "heading_3": {
        const text = runs(data.rich_text);
        // The site's own headings take the first two levels, so a page starts at the second.
        if (text.length > 0) out.push({ type: "heading", level: block.type === "heading_3" ? 3 : 2, text });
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
        const had = context.previous.get(key);
        try {
          const kept =
            had && (await exists(join(context.folder, had.file))) && (await exists(join(context.folder, had.small)));
          const made = kept
            ? { file: had.file, small: had.small, width: had.width, height: had.height, smallWidth: had.smallWidth }
            : await picture(url, context.folder, key);
          out.push({ type: "image", key, ...made, caption: runs(data.caption) });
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
function* picturesIn(blocks) {
  for (const block of blocks ?? []) {
    if (block.type === "image") yield block;
    if (block.type === "list") for (const item of block.items) yield* picturesIn(item.children);
  }
}

/** The pictures a day's data file already lists, by key. */
function picturesOf(json) {
  try {
    return new Map([...picturesIn(JSON.parse(json).blocks)].map((block) => [block.key, block]));
  } catch {
    return new Map();
  }
}

/** The days written so far, with the edit time each was read at. */
async function known() {
  const days = new Map();
  let names = [];
  try {
    names = await readdir(dataDir);
  } catch {
    return days;
  }
  for (const name of names) {
    const match = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
    if (!match) continue;
    try {
      const day = JSON.parse(await readFile(join(dataDir, name), "utf8"));
      days.set(match[1], day.edited ?? "");
    } catch {
      days.set(match[1], "");
    }
  }
  return days;
}

async function main() {
  if (!token) {
    console.error("NOTION_TOKEN is not set. Locally: node --env-file=.env scripts/sync-daily.mjs");
    process.exit(1);
  }

  // The day pages are child pages of the one parent page, among other pages.
  // Today they lie directly on it; if they are ever folded under a heading or
  // a toggle, they are found there too.
  const pages = [];
  const collect = async (blockId, depth) => {
    for (const block of await children(blockId)) {
      if (block.type === "child_page") pages.push(block);
      else if (block.has_children && block.type !== "child_database" && depth < 3) await collect(block.id, depth + 1);
    }
  };
  await collect(parentPage, 0);

  const listed = pages
    .map((block) => ({ block, match: titlePattern.exec((block.child_page?.title ?? "").normalize("NFC").trim()) }))
    .filter(({ match }) => match)
    // The day is the one in the title: a page is made the evening before, by the clock Notion keeps.
    .map(({ block, match }) => ({
      id: block.id,
      date: `${match[1]}-${match[2]}-${match[3]}`,
      title: block.child_page.title.normalize("NFC").trim(),
      edited: block.last_edited_time ?? "",
    }))
    .filter(({ date }) => date >= since && !Number.isNaN(Date.parse(date)));

  const byDate = new Map();
  for (const page of listed) {
    // Two pages for one day: the one edited last stands.
    const other = byDate.get(page.date);
    if (!other || other.edited < page.edited) byDate.set(page.date, page);
  }

  if (byDate.size === 0) {
    // Nothing found is a fault, not a quiet day: the page moved, the titles
    // changed, or the connection cannot see the pages.
    throw new Error(`no page titled "YYYY.MM.DD AI 모닝 브리핑" since ${since} among ${pages.length} pages under the parent page`);
  }

  const have = await known();
  const recent = new Date(Date.now() - recentDays * 86_400_000).toISOString().slice(0, 10);
  let written = 0;
  let unchanged = 0;

  for (const page of [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const fresh = have.get(page.date) === page.edited;
    if (fresh && !all && page.date < recent) {
      unchanged += 1;
      continue;
    }

    const folder = join(mediaDir, page.date);
    const file = join(dataDir, `${page.date}.json`);
    let before = "";
    try {
      before = await readFile(file, "utf8");
    } catch {}

    const context = { folder, pictures: 0, skipped: {}, problems: [], previous: picturesOf(before) };
    const blocks = await convert(await children(page.id), context);
    if (blocks.length === 0) {
      console.log(`${page.date}: the page is empty, left out`);
      continue;
    }

    const day = { date: page.date, title: page.title, edited: page.edited, blocks };
    const text = `${JSON.stringify(day, null, 2)}\n`;

    if (!dryRun) {
      await mkdir(dataDir, { recursive: true });
      if (before !== text) await writeFile(file, text);
      // Pictures the page no longer has are removed.
      const keep = new Set([...picturesIn(blocks)].flatMap((b) => [b.file, b.small]));
      for (const name of await readdir(folder).catch(() => [])) {
        if (!keep.has(name)) await rm(join(folder, name));
      }
    }

    if (before !== text) written += 1;
    else unchanged += 1;
    const notes = [
      `${blocks.length} blocks`,
      `${context.pictures} pictures`,
      ...Object.entries(context.skipped).map(([kind, count]) => `skipped ${count} ${kind}`),
      ...context.problems,
    ];
    console.log(`${page.date}: ${before !== text ? "written" : "same"} (${notes.join(", ")})`);
  }

  console.log(`${byDate.size} days in Notion since ${since}; ${written} written, ${unchanged} unchanged${dryRun ? " (dry run)" : ""}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
