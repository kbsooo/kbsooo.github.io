// The daily briefings. Each day is one data file in src/data/daily/, written by
// scripts/sync-daily.mjs from the Notion pages; its pictures are in
// public/media/daily/. A day is written in Korean; where
// scripts/translate-daily.mjs has put a part of it into English, that is in
// src/data/daily/en/. Nothing here is written by hand.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fits, groups, linesOf, markOf, withTexts } from "./daily-text.mjs";

/** A run of text with the few marks the site sets. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  href?: string;
}

export interface Picture {
  type: "image";
  key: string;
  /** The large file, for the viewer, and the small one, for the page. */
  file: string;
  small: string;
  width: number;
  height: number;
  smallWidth: number;
  /** Who the picture is from. */
  caption: Run[];
}

export interface ListItem {
  text: Run[];
  children: Block[];
}

export type Block =
  | { type: "heading"; level: 2 | 3; text: Run[] }
  | { type: "paragraph"; text: Run[] }
  | { type: "quote"; text: Run[] }
  | { type: "code"; text: string }
  | { type: "divider" }
  | { type: "list"; ordered: boolean; items: ListItem[] }
  | Picture;

export interface Day {
  /** "2026-12-16" */
  date: string;
  /** The title of the Notion page: "2026.12.16 AI 모닝 브리핑". */
  title: string;
  edited: string;
  blocks: Block[];
}

/** What one part of a day says, in one language. */
export interface Telling {
  heading?: Run[];
  /** The heading as plain text. */
  title: string;
  /** The pictures of the part; the line under each is in the language of the telling. */
  pictures: Picture[];
  body: Block[];
}

/** One part of a day: a story with its pictures, or a list such as the short news. */
export interface Part extends Telling {
  id: string;
  /** A story is told in paragraphs; the other parts are only lists. */
  story: boolean;
  /** The same part in English, line for line, where it has been put into English. */
  en?: Telling;
}

export type Language = "ko" | "en";

// The seven colours of the palette are the seven days of the week, Sunday first.
export const tones = ["red", "orange", "yellow", "green", "blue", "purple", "brown"] as const;
export type Tone = (typeof tones)[number];

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// A date is a day of the calendar, not a moment: it is read in UTC so that the
// machine that builds the site cannot move it.
const at = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (moment: Date) => moment.toISOString().slice(0, 10);

/** 0 for Sunday to 6 for Saturday. */
export const weekday = (date: string) => at(date).getUTCDay();
export const toneOf = (date: string): Tone => tones[weekday(date)];
export const dayName = (date: string) => dayNames[weekday(date)];
/** "16" */
export const dayOfMonth = (date: string) => String(at(date).getUTCDate());
/** "12.16" */
export const shortDate = (date: string) => `${date.slice(5, 7)}.${date.slice(8, 10)}`;
/** "Wednesday, 16 December 2026" */
export const longDate = (date: string) =>
  `${dayName(date)}, ${at(date).getUTCDate()} ${monthNames[at(date).getUTCMonth()]} ${at(date).getUTCFullYear()}`;

export function addDays(date: string, days: number) {
  const moment = at(date);
  moment.setUTCDate(moment.getUTCDate() + days);
  return iso(moment);
}

/** The seven days of the week a day is in, Sunday to Saturday. */
export function weekOf(date: string) {
  const sunday = addDays(date, -weekday(date));
  return Array.from({ length: 7 }, (_, index) => addDays(sunday, index));
}

export const plain = (runs: Run[]) => runs.map(({ text }) => text).join("");

/** Where a picture of a day is served from. */
export const pictureUrl = (date: string, file: string) => `/media/daily/${date}/${file}`;

// ── Reading the data files ──

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const filePattern = /^[a-f0-9]{12}(\.s)?\.webp$/;

/** A picture is shown only if it is what the sync script writes and its files are there. */
function sound(date: string, block: Picture) {
  return (
    filePattern.test(block.file) &&
    filePattern.test(block.small) &&
    Number.isInteger(block.width) &&
    Number.isInteger(block.height) &&
    block.width > 0 &&
    block.height > 0 &&
    Array.isArray(block.caption) &&
    existsSync(join(process.cwd(), "public", "media", "daily", date, block.file)) &&
    existsSync(join(process.cwd(), "public", "media", "daily", date, block.small))
  );
}

/** Leave out the pictures that cannot be shown, at any depth. */
function clean(date: string, blocks: Block[]): Block[] {
  return blocks
    .filter((block) => {
      if (block.type !== "image" || sound(date, block)) return true;
      console.warn(`daily ${date}: a picture is left out, its files are missing or misnamed`);
      return false;
    })
    .map((block) =>
      block.type === "list"
        ? { ...block, items: block.items.map((item) => ({ ...item, children: clean(date, item.children ?? []) })) }
        : block,
    );
}

const files = import.meta.glob<Day>("../data/daily/*.json", { eager: true, import: "default" });

// The English is read as text and taken apart here, not by the bundler: a
// file that cannot be read costs a day its English, never the site its build.
const englishFiles = import.meta.glob<string>("../data/daily/en/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** The English that has been written for a day, by the mark of the Korean part it was written for. */
function englishFor(date: string) {
  const written = new Map<string, unknown>();
  const text = englishFiles[`../data/daily/en/${date}.json`];
  if (text === undefined) return written;
  try {
    for (const part of JSON.parse(text).parts ?? []) {
      if (typeof part?.mark === "string" && Array.isArray(part.texts)) written.set(part.mark, part.texts);
    }
  } catch {
    console.warn(`daily ${date}: the English cannot be read, the day is shown in Korean`);
  }
  return written;
}

/** What some blocks say: their headline, their pictures, and the rest. Nothing, if they hold nothing to show. */
function telling(blocks: Block[]): Telling | undefined {
  const first = blocks[0];
  const heading = first?.type === "heading" && first.level === 2 ? first.text : undefined;
  const rest = heading ? blocks.slice(1) : blocks;
  const pictures = rest.filter((block): block is Picture => block.type === "image");
  const body = rest.filter((block) => block.type !== "image" && block.type !== "divider");
  if (!heading && body.length === 0 && pictures.length === 0) return undefined;
  return { heading, title: heading ? plain(heading).trim() : "", pictures, body };
}

/**
 * A day cut into its parts at the headlines. Pictures are taken out of the
 * text to hang beside it. A part has its English only while that English was
 * written for the Korean it has now, line for line.
 */
function cut(date: string, blocks: Block[]): Part[] {
  const english = englishFor(date);
  const parts: Part[] = [];
  groups(blocks).forEach((group, index) => {
    const korean = telling(clean(date, group));
    if (!korean) return;
    const lines = linesOf(group);
    const texts = english.get(markOf(lines));
    const en = fits(lines, texts) ? telling(clean(date, withTexts(group, texts))) : undefined;
    parts.push({
      id: `part-${index + 1}`,
      ...korean,
      story: korean.body.some((block) => block.type === "paragraph"),
      en,
    });
  });
  return parts;
}

const partsByDate = new Map<string, Part[]>();

/** Every day there is, newest first. A data file that is not a day stops the build. */
export const days: Day[] = Object.entries(files)
  .map(([path, day]) => {
    const name = path.split("/").at(-1)!.replace(/\.json$/, "");
    if (!datePattern.test(name) || Number.isNaN(at(name).getTime()) || day?.date !== name || !Array.isArray(day.blocks)) {
      throw new Error(`${path} is not a day of the daily briefing.`);
    }
    partsByDate.set(name, cut(name, day.blocks));
    return { ...day, blocks: clean(name, day.blocks) };
  })
  .sort((a, b) => b.date.localeCompare(a.date));

const byDate = new Map(days.map((day) => [day.date, day]));
export const dayOn = (date: string) => byDate.get(date);
export const latest: Day | undefined = days[0];

/** The page of a day: the newest one is the Daily page itself. */
export const hrefOf = (date: string) => (date === latest?.date ? "/daily/" : `/daily/${date}/`);

/** The name of the briefing without its date: "AI 모닝 브리핑". */
export const nameOf = (day: Day) => day.title.replace(/^\d{4}\.\d{2}\.\d{2}\s*/, "") || day.title;
/** The same name in English. */
export const englishName = "AI Morning Briefing";

/** The parts of a day, in order. */
export const partsOf = (day: Day): Part[] => partsByDate.get(day.date) ?? [];

/** Whether any of a day can be read in English. */
export const inEnglish = (day: Day) => partsOf(day).some(({ en }) => en);

/** "7 stories, 4 pictures" */
export function countLine(parts: Part[]) {
  const stories = parts.filter(({ story }) => story).length;
  const pictures = parts.reduce((sum, { pictures }) => sum + pictures.length, 0);
  const count = (number: number, word: string) => `${number} ${number === 1 ? word : word.replace(/y$/, "ie") + "s"}`;
  return [stories > 0 && count(stories, "story"), pictures > 0 && count(pictures, "picture")].filter(Boolean).join(", ");
}

/** The first headline of a day, for the name of its link: in English if asked and there is English. */
export function leadOf(day: Day, language: Language = "ko") {
  const lead = partsOf(day).find(({ title }) => title);
  return (language === "en" && lead?.en?.title) || lead?.title || "";
}

/** The month of a date as whole weeks of dates, Sunday first: a blank where the month has no such day. */
export function monthOf(date: string) {
  const key = date.slice(0, 7);
  const first = `${key}-01`;
  const cells: (string | null)[] = Array.from({ length: weekday(first) }, () => null);
  for (let next = first; next.startsWith(key); next = addDays(next, 1)) cells.push(next);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export interface Month {
  /** YYYY-MM */
  key: string;
  figure: string;
  name: string;
  /** How many of its days have a briefing. */
  count: number;
  /** The page of its last briefing. */
  href: string;
}

/** The months that have a briefing, by year, newest first. */
export function years() {
  const found: { year: string; months: Month[] }[] = [];
  for (const { date } of days) {
    const [year, month] = date.split("-");
    if (found.at(-1)?.year !== year) found.push({ year, months: [] });
    const { months } = found.at(-1)!;
    const key = `${year}-${month}`;
    if (months.at(-1)?.key !== key) {
      const name = `${monthNames[Number(month) - 1]} ${year}`;
      months.push({ key, figure: String(Number(month)), name, count: 0, href: hrefOf(date) });
    }
    months.at(-1)!.count += 1;
  }
  return found;
}
