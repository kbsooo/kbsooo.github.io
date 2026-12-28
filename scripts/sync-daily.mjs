// Copies the "AI 모닝 브리핑" pages from Notion into the site.
//
// Each day becomes one data file, src/data/daily/YYYY-MM-DD.json, and its
// pictures, re-encoded, in public/media/daily/YYYY-MM-DD/. Only pages whose title is
// "YYYY.MM.DD AI 모닝 브리핑" are read here. Run it with the token in the environment:
//
//   node --env-file=.env scripts/sync-daily.mjs
//
// Options: --all reads every day again, --dry-run writes nothing.

import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { byDay, children, convert, dayPages, picture, picturesIn, since, token } from "./notion.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "src", "data", "daily");
const mediaDir = join(root, "public", "media", "daily");

const briefing = "AI 모닝 브리핑";
/** Days this recent are read again on every run: a page is often revised later in the day. */
const recentDays = 4;

const all = process.argv.includes("--all");
const dryRun = process.argv.includes("--dry-run");

/** Widths a picture is written at: the small one for the page, the large one for the viewer. */
const widths = { small: 720, large: 1600 };

const exists = (path) => access(path).then(() => true, () => false);

/** Fetch a picture, decode it, and write it again as two WebP files. Returns what the page needs to know. */
async function writePicture(url, folder, name) {
  const source = await picture(url);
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

  const { pages, among } = await dayPages();
  const byDate = byDay(pages.filter(({ name }) => name === briefing));
  if (byDate.size === 0) {
    // Nothing found is a fault, not a quiet day: the page moved, the titles
    // changed, or the connection cannot see the pages.
    throw new Error(`no page titled "YYYY.MM.DD ${briefing}" since ${since} among ${among} pages under the parent page`);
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

    const previous = picturesOf(before);
    const context = {
      // The site's own headings take the first two levels, so a page starts at the second.
      highest: 2,
      pictures: 0,
      skipped: {},
      problems: [],
      async hang(url, key) {
        const had = previous.get(key);
        const kept = had && (await exists(join(folder, had.file))) && (await exists(join(folder, had.small)));
        return kept
          ? { file: had.file, small: had.small, width: had.width, height: had.height, smallWidth: had.smallWidth }
          : writePicture(url, folder, key);
      },
    };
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
