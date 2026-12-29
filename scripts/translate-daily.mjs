// Puts the daily briefings into English.
//
// The briefings are written in Korean (scripts/sync-daily.mjs copies them from
// Notion into src/data/daily/). This script asks Claude for the English of
// every part that has none yet and writes it to
// src/data/daily/en/YYYY-MM-DD.json, where the site finds it and sets it
// beside the Korean. Run it after the sync, with a key in the environment:
//
//   node --env-file=.env scripts/translate-daily.mjs
//
// Options: --again asks for every part again, --only=YYYY-MM-DD does one day,
// --dry-run asks for nothing and writes nothing: it only says what is missing.
//
// A part is known by the mark of its Korean text (src/lib/daily-text.mjs). A
// part whose mark has not changed keeps the English it has and is not asked
// for again, so a day costs a request once, and once more only for the parts
// that are revised.
//
// How the English is asked for and what is checked before it is taken is in
// scripts/english.mjs. A part that does not pass stays in Korean.
//
// The English is an addition. Whatever goes wrong here, without a key, or
// when the API cannot be reached, this script says so and ends well: the
// briefings still go up in Korean, and the next run tries again.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fits, groups, linesOf, markOf } from "../src/lib/daily-text.mjs";
import { Halt, instructions, strikes, translate, used } from "./english.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "src", "data", "daily");
const englishDir = join(dataDir, "en");

/** Days asked for at the same time. */
const together = 3;

const again = process.argv.includes("--again");
const dryRun = process.argv.includes("--dry-run");
const only = process.argv.find((word) => word.startsWith("--only="))?.slice("--only=".length);

const system = instructions(
  `You are translating a daily briefing of AI news from Korean into English. It is written in Korean each morning for a personal website, and your English is published beside it for readers who do not read Korean. Nobody edits it before it goes up, so it has to be right as you write it.

You are given one JSON object: the date of the briefing and its parts. A part is one news story (a headline, then its paragraphs and lists) or a list of shorter items. Every line of text has an id and a kind.`,
  `The kinds: "headline" is the title of a story and "subheading" a smaller title inside one; "paragraph", "list item" and "quote" are its text; "picture credit" is the line under a picture that says where it is from ("사진: METR (CC-BY)" becomes "Photo: METR (CC-BY)"): translate its label and keep names and licence marks as they are.`,
);

// ── The days ──

const count = { made: 0, kept: 0, failed: 0, waiting: 0 };

async function day(date) {
  const korean = JSON.parse(await readFile(join(dataDir, `${date}.json`), "utf8"));
  const file = join(englishDir, `${date}.json`);
  const before = await readFile(file, "utf8").catch(() => "");

  const had = new Map();
  try {
    for (const part of JSON.parse(before).parts ?? []) if (typeof part?.mark === "string") had.set(part.mark, part);
  } catch {
    // A file that cannot be read is written again.
  }

  const parts = groups(korean.blocks ?? [])
    .map((blocks) => linesOf(blocks))
    .filter((lines) => lines.length > 0)
    .map((lines) => {
      const mark = markOf(lines);
      const old = had.get(mark);
      const kept = !again && old && fits(lines, old.texts);
      return {
        lines,
        mark,
        made: kept ? { mark, model: old.model, texts: old.texts } : undefined,
        tries: again ? 0 : Number(old?.tries) || 0,
        why: again ? undefined : old?.why,
      };
    });

  const todo = parts.filter((part) => !part.made && part.tries < strikes);
  const kept = parts.filter((part) => part.made).length;
  let halted;
  if (todo.length > 0 && !dryRun) {
    try {
      await translate({ system }, date, todo);
    } catch (error) {
      if (!(error instanceof Halt)) throw error;
      halted = error;
    }
  }

  const made = todo.filter((part) => part.made).length;
  const failed = parts.filter((part) => !part.made && part.tries > 0);
  const waiting = parts.length - kept - made - failed.length;
  count.made += made;
  count.kept += kept;
  count.failed += failed.length;
  count.waiting += waiting;

  // Parts that were never asked for, because the run was stopped, are left out: the next run asks.
  const told = parts
    .map((part) => part.made ?? (part.tries > 0 ? { mark: part.mark, tries: part.tries, why: part.why } : undefined))
    .filter(Boolean);
  const text = `${JSON.stringify({ date, parts: told }, null, 2)}\n`;
  if (!dryRun && told.length > 0 && text !== before) {
    await mkdir(englishDir, { recursive: true });
    await writeFile(file, text);
  }

  // Parts left in Korean, counted by why.
  const whys = new Map();
  for (const part of failed) {
    const why = `${part.why}, try ${part.tries} of ${strikes}`;
    whys.set(why, (whys.get(why) ?? 0) + 1);
  }
  const notes = [
    made > 0 && `${made} put into English`,
    kept > 0 && `${kept} kept`,
    waiting > 0 && `${waiting} waiting`,
    ...[...whys].map(([why, number]) => `${number} left in Korean (${why})`),
  ].filter(Boolean);
  if (made > 0 || failed.length > 0 || waiting > 0) console.log(`${date}: ${parts.length} parts, ${notes.join(", ")}`);
  if (halted) throw halted;
}

/** A line that GitHub shows on the page of the run. */
const warn = (text) => console.log(process.env.GITHUB_ACTIONS ? `::warning title=Daily in English::${text}` : text);

async function main() {
  // An empty key, as a secret that is not set arrives, is no key.
  if (process.env.ANTHROPIC_API_KEY === "") delete process.env.ANTHROPIC_API_KEY;

  const names = await readdir(dataDir).catch(() => []);
  const dates = names
    .map((name) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)?.[1])
    .filter((date) => date && (!only || date === only))
    // The newest day first: if the run is stopped, the day people are reading has its English.
    .sort()
    .reverse();

  let halt;
  const next = async () => {
    for (;;) {
      const date = dates.shift();
      if (date === undefined || halt) return;
      try {
        await day(date);
      } catch (error) {
        if (!(error instanceof Halt)) throw error;
        halt ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: together }, next));

  const spent = used.requests > 0 ? `; ${used.requests} requests, ${used.in} tokens in, ${used.out} out` : "";
  console.log(
    `English: ${count.made} parts written, ${count.kept} kept, ${count.failed} left in Korean, ${count.waiting} waiting${spent}${dryRun ? " (dry run)" : ""}`,
  );
  if (halt) warn(`The briefings were not all put into English: ${[halt.message, halt.detail].filter(Boolean).join(": ")}. They go up in Korean; the next run tries again.`);
  else if (count.failed > 0) warn(`${count.failed} parts of the briefings are left in Korean: the English that came back did not pass the checks.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
