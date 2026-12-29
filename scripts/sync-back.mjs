// Writes the back of the days' sheets from Notion: what else a day has there,
// for one reader. All of it is locked before it is written (src/lib/seal.mjs),
// with a key that can only lock, and nothing of it is said in the log:
//
//   public/back/YYYY-MM-DD.bin          the text of a day
//   public/back/YYYY-MM-DD.en.json      its English, each piece locked by itself
//   public/back/YYYY-MM-DD/<key>.bin    its pictures
//   src/data/back/YYYY-MM-DD.json       which lock and what state of the pages this
//                                       is, so that a day that has not changed is
//                                       left alone, and how far its English is
//
//   node --env-file=.env scripts/sync-back.mjs
//
// The text is in Korean, and Claude writes the English (scripts/english.mjs), if
// there is a key for it. What is locked cannot be read again here, so a piece is
// known by the mark of its Korean text: while that stays the same it keeps the
// English it has and is not asked for again. The Korean of all days is written
// first, and it stands whatever goes wrong with the English; the next run asks
// again for what is missing.
//
// Options: --all writes the text of every day again; --dry-run writes nothing and
// asks for nothing; --only=YYYY-MM-DD does one day; --english-from=YYYY-MM-DD puts
// all days from that one on into English, however many they are. Without a lock
// (scripts/lock.mjs) there is no back, and nothing is done.

import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { markOf } from "../src/lib/daily-text.mjs";
import { seal } from "../src/lib/seal.mjs";
import { Halt, instructions, strikes, translate, used } from "./english.mjs";
import { byDay, children, convert, dayPages, picture, plain, token } from "./notion.mjs";
import { everyPiece, linesOfPiece, paperOf, tellingOf } from "./papers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sealedDir = join(root, "public", "back");
const stateDir = join(root, "src", "data", "back");

const all = process.argv.includes("--all");
const dryRun = process.argv.includes("--dry-run");
const option = (name) => process.argv.find((word) => word.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option("only");

const digest = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
/** Which pages go on the back, by the digest of their name, in the order in which they are shown. */
const kinds = ["261e0f1187cd1de4", "dbae1508a1379808"];
/** A name in Latin letters is shown as it is. */
const nameOf = (name) => (/^[\x20-\x7e]+$/.test(name) ? name : "News");

const pictureWidth = 1280;

/** The first day that is put into English. */
const englishFrom = option("english-from") ?? "2026-12-27";
/** Of a run that nobody watches no more is asked than the newest of the days that wait for their English. */
const daysAtMost = option("english-from") ? Infinity : 3;
/** Days that are put into English at the same time. */
const together = 2;
/** One request is for pieces of about this many letters. */
const lot = 8000;

const system = instructions(
  `You are translating a daily news briefing from Korean into English. It is written in Korean every day for one reader, who can read it in either language. Nobody edits your English before it is read, so it has to be right as you write it.

You are given one JSON object: the date of the briefing and its parts. A part is one piece of the news. Every line of text has an id and a kind. Some lines are broken (\\n): break your English for such a line as often, and at the same places.`,
  `The kinds: "section" is the name of the section that a piece opens, "headline" the title of a piece and "subheading" a smaller title inside it; "source" says where a piece is from, such as a newspaper and its section; "paragraph" and "list item" are its text; "quote" is a quotation that stands by itself with who said it: this one stays a quotation, in its original English wording if you know that for certain, and otherwise plainly translated; "picture credit" is the line under a picture that says where it is from: translate its label and keep names and licence marks as they are.`,
);

const exists = (path) => access(path).then(() => true, () => false);
const read = async (path) => JSON.parse(await readFile(path, "utf8").catch(() => "null"));
const packed = (value) => new Uint8Array(gzipSync(JSON.stringify(value), { level: 9 }));

/** Everything there is to say on the back of a day, piece by piece, each with its mark. */
function piecesOf(papers) {
  const pieces = papers
    .flatMap(everyPiece)
    .map(({ piece, name }) => ({ piece, name, lines: linesOfPiece(piece, name) }))
    .filter(({ lines }) => lines.length > 0);
  for (const one of pieces) one.mark = one.piece.mark = markOf(one.lines);
  return pieces;
}

const textFile = (date) => join(sealedDir, `${date}.bin`);
const englishFile = (date) => join(sealedDir, `${date}.en.json`);
const writeState = (date, state) => writeFile(join(stateDir, `${date}.json`), `${JSON.stringify(state)}\n`);

/** How far the English of these pieces is: what a piece has of it, locked, and how often it was asked for in vain. */
const standing = (pieces) => ({
  told: pieces.filter((one) => one.sealed).length,
  waiting: pieces.filter((one) => !one.sealed && one.tries < strikes).length,
  tries: Object.fromEntries(pieces.filter((one) => !one.sealed && one.tries > 0).map((one) => [one.mark, one.tries])),
});

/** Reads one day and writes its back in Korean, if it is not the `same` as it was. */
async function writeDay(date, pages, lock, state, { before, same, wants }) {
  const folder = join(sealedDir, date);
  const had = before?.pictures ?? {};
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
  const hung = new Set(papers.flatMap(everyPiece).flatMap(({ piece }) => piece.pictures.map(({ key }) => key)));
  for (const key of Object.keys(pictures)) if (!hung.has(key)) delete pictures[key];
  const pieces = piecesOf(papers);

  // Under a new lock there is no English yet. A file that cannot be read is written again.
  const told = before?.english ? await read(englishFile(date)).catch(() => null) : null;
  for (const one of pieces) Object.assign(one, { sealed: told?.[one.mark], tries: before?.english?.tries[one.mark] ?? 0 });
  const whole = { ...state, pictures, english: wants ? standing(pieces) : undefined };

  if (!dryRun && !(same && before.english)) {
    await mkdir(sealedDir, { recursive: true });
    await mkdir(stateDir, { recursive: true });
    await writeFile(textFile(date), await seal(packed(papers), date, lock));
    await writeState(date, whole);
    for (const name of await readdir(folder).catch(() => [])) if (!hung.has(name.replace(/\.bin$/, ""))) await rm(join(folder, name));
  }
  return { date, pieces, state: whole, missing: context.problems.length };
}

// ── The English ──

const count = { made: 0, kept: 0, left: 0, waiting: 0 };

/** Pieces in lots, one for each request. */
function lots(pieces) {
  const out = [];
  let size = Infinity;
  for (const one of pieces) {
    const letters = one.lines.reduce((sum, { runs }) => sum + plain(runs).length, 0);
    if (size + letters > lot) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(one);
    size += letters;
  }
  return out;
}

/** Puts one day into English, as far as it is not yet. */
async function tell({ date, pieces, state }, lock) {
  const had = pieces.filter((one) => one.sealed).length;
  const todo = pieces.filter((one) => !one.sealed && one.tries < strikes);

  let halt;
  if (todo.length > 0 && !dryRun) {
    for (const { status, reason } of await Promise.allSettled(lots(todo).map((some) => translate({ system, broken: true }, date, some)))) {
      if (status === "fulfilled") continue;
      if (!(reason instanceof Halt)) throw reason;
      halt ??= reason;
    }
    for (const one of todo) {
      if (!one.made) continue;
      const telling = packed(tellingOf(one.piece, one.name, one.made.texts));
      one.sealed = Buffer.from(await seal(telling, `${date}/${one.mark}`, lock)).toString("base64");
    }
  }

  const english = standing(pieces);
  const left = pieces.length - english.told - english.waiting;
  if (!dryRun) {
    const told = Object.fromEntries(pieces.filter((one) => one.sealed).map((one) => [one.mark, one.sealed]));
    await writeFile(englishFile(date), `${JSON.stringify(told)}\n`);
    await writeState(date, { ...state, english });
  }

  count.made += english.told - had;
  count.kept += had;
  count.left += left;
  count.waiting += english.waiting;
  const whys = [...new Set(pieces.filter((one) => !one.sealed && one.why).map((one) => one.why))].join("; ");
  console.log(
    `${date}: ${pieces.length} pieces, ${english.told - had} put into English, ${had} kept, ${left} left in Korean, ${english.waiting} waiting${whys && ` (${whys})`}`,
  );
  if (halt) throw halt;
}

/** Puts the days into English that wait for it, the newest first. */
async function tellAll(days, lock) {
  // An empty key, as a secret that is not set arrives, is no key.
  if (process.env.ANTHROPIC_API_KEY === "") delete process.env.ANTHROPIC_API_KEY;
  let halt;
  const next = async () => {
    while (days.length > 0 && !halt) {
      try {
        await tell(days.shift(), lock);
      } catch (error) {
        if (!(error instanceof Halt)) throw error;
        halt ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: together }, next));
  const spent = used.requests > 0 ? `; ${used.requests} requests, ${used.in} tokens in, ${used.out} out` : "";
  console.log(`English: ${count.made} pieces written, ${count.kept} kept, ${count.left} left in Korean, ${count.waiting} waiting${spent}${dryRun ? " (dry run)" : ""}`);
  // What the API says of a request is not for the log of a page that is locked.
  if (halt) console.log(`${process.env.GITHUB_ACTIONS ? "::warning title=Backs in English::" : ""}Not everything was put into English: ${halt.message}. The next run tries again.`);
}

// ── The days ──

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
  /** Days that wait for their English. */
  const waiting = [];
  for (const [date, own] of [...days].sort(([a], [b]) => b.localeCompare(a))) {
    if (only && date !== only) continue;
    // The state of the pages is which they are and when each was last changed.
    const state = { lock: digest(lock.publicKey), pages: digest(JSON.stringify(own.map(({ id, edited }) => [id, edited]))) };
    const found = await read(join(stateDir, `${date}.json`)).catch(() => null);
    // Under a new lock everything is written again.
    const before = found?.lock === state.lock ? found : undefined;
    const same = !all && before?.pages === state.pages && (await exists(textFile(date)));
    // A day that was put into English once is kept in English.
    const wants = date >= englishFrom || Boolean(before?.english);
    const turn = wants && waiting.length < daysAtMost;
    if (same && !(turn && before.english?.waiting !== 0)) {
      unchanged += 1;
      continue;
    }
    try {
      const day = await writeDay(date, own, lock, state, { before, same, wants });
      if (turn) waiting.push(day);
      written += 1;
      const pictures = Object.keys(day.state.pictures).length;
      console.log(`${date}: ${same ? "read again" : "written"} (${own.length} pages, ${pictures} pictures${day.missing ? `, ${day.missing} left out` : ""})`);
    } catch (error) {
      // One day that cannot be read does not keep the others back; the next run asks again.
      failed += 1;
      console.log(`${date}: not written (${error.message})`);
    }
  }
  console.log(`${days.size} days; ${written} written, ${unchanged} unchanged, ${failed} failed${dryRun ? " (dry run)" : ""}`);
  if (failed > 0) process.exitCode = 1;
  if (waiting.length > 0) await tellAll(waiting, lock);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
