// Writes the back of the days' sheets from Notion: what else a day has there,
// for one reader. All of it is locked before it is written (src/lib/seal.mjs),
// with a key that can only lock, and nothing of it is said in the log:
//
//   public/back/YYYY-MM-DD.bin          the text of a day
//   public/back/YYYY-MM-DD/<key>.bin    its pictures
//   src/data/back/YYYY-MM-DD.json       which lock and what state of the pages this
//                                       is, so that a day that has not changed is
//                                       left alone
//
//   node --env-file=.env scripts/sync-back.mjs
//
// Options: --all writes the text of every day again, --dry-run writes nothing. Without a
// lock (scripts/lock.mjs) there is no back, and nothing is done.

import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { seal } from "../src/lib/seal.mjs";
import { byDay, children, convert, dayPages, picture, token } from "./notion.mjs";
import { paperOf } from "./papers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sealedDir = join(root, "public", "back");
const stateDir = join(root, "src", "data", "back");

const all = process.argv.includes("--all");
const dryRun = process.argv.includes("--dry-run");

const digest = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
/** Which pages go on the back, by the digest of their name, in the order in which they are shown. */
const kinds = ["261e0f1187cd1de4", "dbae1508a1379808"];
/** A name in Latin letters is shown as it is. */
const nameOf = (name) => (/^[\x20-\x7e]+$/.test(name) ? name : "News");

const pictureWidth = 1280;

const exists = (path) => access(path).then(() => true, () => false);
const read = async (path) => JSON.parse(await readFile(path, "utf8").catch(() => "null"));

/** Writes the back of one day. Returns how many pictures it has and how many could not be read. */
async function writeDay(date, pages, lock, state, had) {
  const folder = join(sealedDir, date);
  const pictures = {};
  const context = {
    highest: 1,
    pictures: 0,
    skipped: {},
    problems: [],
    async hang(url, key) {
      const file = join(folder, `${key}.bin`);
      if (had[key] && (await exists(file))) {
        pictures[key] = had[key];
      } else {
        const { data, info } = await (await picture(url))
          .resize({ width: pictureWidth, withoutEnlargement: true })
          .webp({ quality: 78 })
          .toBuffer({ resolveWithObject: true });
        if (!dryRun) {
          await mkdir(folder, { recursive: true });
          await writeFile(file, await seal(new Uint8Array(data), `${date}/${key}`, lock));
        }
        pictures[key] = [info.width, info.height];
      }
      return { width: pictures[key][0], height: pictures[key][1] };
    },
  };

  const papers = [];
  for (const { id, name } of pages) papers.push(paperOf(nameOf(name), await convert(await children(id), context)));
  // Only what hangs on the sheet is kept.
  const hung = new Set(papers.flatMap(({ editions }) => editions.flatMap(({ parts }) => parts.flatMap(({ pieces }) => pieces.flatMap((piece) => piece.pictures.map(({ key }) => key))))));
  for (const key of Object.keys(pictures)) if (!hung.has(key)) delete pictures[key];

  if (!dryRun) {
    const text = gzipSync(JSON.stringify(papers), { level: 9 });
    await mkdir(sealedDir, { recursive: true });
    await mkdir(stateDir, { recursive: true });
    await writeFile(join(sealedDir, `${date}.bin`), await seal(new Uint8Array(text), date, lock));
    await writeFile(join(stateDir, `${date}.json`), `${JSON.stringify({ ...state, pictures })}\n`);
    for (const name of await readdir(folder).catch(() => [])) if (!hung.has(name.replace(/\.bin$/, ""))) await rm(join(folder, name));
  }
  return { pictures: hung.size, missing: context.problems.length };
}

async function main() {
  const lock = await read(join(sealedDir, "lock.json"));
  if (!lock) {
    console.log("There is no lock, so there is no back.");
    return;
  }
  if (!token) throw new Error("NOTION_TOKEN is not set. Locally: node --env-file=.env scripts/sync-back.mjs");

  const { pages } = await dayPages();
  const days = new Map();
  for (const kind of kinds) for (const [date, page] of byDay(pages.filter(({ name }) => digest(name) === kind))) days.set(date, [...(days.get(date) ?? []), page]);

  let written = 0;
  let unchanged = 0;
  let failed = 0;
  for (const [date, own] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    // The state of the pages is which they are and when each was last changed.
    const state = { lock: digest(lock.publicKey), pages: digest(JSON.stringify(own.map(({ id, edited }) => [id, edited]))) };
    const before = await read(join(stateDir, `${date}.json`)).catch(() => null);
    const opens = before?.lock === state.lock;
    if (!all && opens && before.pages === state.pages && (await exists(join(sealedDir, `${date}.bin`)))) {
      unchanged += 1;
      continue;
    }
    try {
      // Under a new lock the pictures are written again too.
      const { pictures, missing } = await writeDay(date, own, lock, state, opens ? before.pictures : {});
      written += 1;
      console.log(`${date}: written (${own.length} pages, ${pictures} pictures${missing ? `, ${missing} left out` : ""})`);
    } catch (error) {
      // One day that cannot be read does not keep the others back; the next run asks again.
      failed += 1;
      console.log(`${date}: not written (${error.message})`);
    }
  }
  console.log(`${days.size} days; ${written} written, ${unchanged} unchanged, ${failed} failed${dryRun ? " (dry run)" : ""}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
