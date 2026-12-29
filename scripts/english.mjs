// Asks Claude for the English of what is written in Korean: translate-daily.mjs
// and sync-back.mjs. Each says what kind of text it is (`instructions`); how it
// is to be put into English, and what is done with the answer, is the same.
//
// What the model answers is shown without anyone reading it first, so it is
// taken as text and checked: a line of English for each line of Korean, tags
// that close, and no link the Korean does not have. A part that does not pass
// stays in Korean.

import Anthropic from "@anthropic-ai/sdk";
import { fits } from "../src/lib/daily-text.mjs";

/** @typedef {import("../src/lib/daily-text.mjs").Line} Line */

const model = "claude-opus-5-5";
const effort = "high";
/** Room for the longest day; the answer is read as a stream, so nothing waits on it. */
const maxTokens = 64_000;
/** A part that fails this many times is left in Korean until its text changes. */
export const strikes = 3;

const rules = `Write the English of every line, one for one:

- Translate faithfully and completely. Keep every fact, figure, name, date and attribution. Add nothing and drop nothing, and do not soften or sharpen a claim: where the Korean hedges, the English hedges as much.
- Korean often leaves out the subject of a sentence and seldom says whether a person is a man or a woman. Adding nothing covers that too: write "he" or "she" only for someone the Korean calls a man or a woman, or for a public figure whose gender is common knowledge. For anyone else repeat the name or the role, or write "they"; do not guess from a name.
- Write as a good English-language news brief reads: plain, precise sentences in natural English word order, not a word-for-word rendering. Headlines are concise, in sentence case, with no full stop.
- Give companies, products, models, people and institutions their established English spelling (OpenAI, DeepSeek, Tsinghua University). Names and version numbers that are already in Latin letters stay exactly as written. For a name you do not recognise, romanise it plainly; do not guess at a different name.
- Korean news often quotes, in Korean, people who spoke or wrote in English. Your English would then be a translation of a translation, not their words, so do not present it as a direct quotation: report it as indirect speech or a close paraphrase, without quotation marks. Keep quotation marks only around single terms and titles.
- Keep numbers as given, converting Korean units (만, 억, 조) correctly and leaving currencies as they are. The date of the briefing is in the input: in a briefing dated 15 December, "14일" is "on 14 December".`;

const tags = `Some lines carry tags. <b>, <i> and <s> mark bold, italic and struck text, <c> marks code, and links are numbered: <a1>…</a1>, <a2>…</a2>. Keep each link tag of a line in your English for that same line, exactly once, around the words that correspond to the linked Korean words; never add a link tag, renumber one or move one to another line. Keep the other tags where their sense carries over. What is inside <c> is code or an identifier: copy it unchanged. The characters &, < and > of the text itself are written &amp;, &lt; and &gt;, in the input and in your answer.`;

const ending = `Answer with the English for every id you were given, each id once. Do not merge or split lines, and do not add notes of your own, even where the Korean seems mistaken: translate what it says.`;

/** What the model is told: what the text is, and which kinds of lines it has. */
export const instructions = (what, kinds) => [what, rules, tags, kinds, ending].join("\n\n");

/** The answer: a line of English for each id. */
const format = {
  type: "json_schema",
  schema: {
    type: "object",
    properties: {
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "integer" }, text: { type: "string" } },
          required: ["id", "text"],
          additionalProperties: false,
        },
      },
    },
    required: ["lines"],
    additionalProperties: false,
  },
};

// ── Runs as a line of tagged text, and back ──

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescape = (text) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&(#39|apos);/g, "'")
    .replace(/&amp;/g, "&");

/** Runs as one line the model reads: marks as tags, each link as a numbered tag. */
export function tagged(runs) {
  const links = [];
  let line = "";
  let open = null;
  for (const run of runs) {
    const href = run.href ?? null;
    if (href !== open) {
      if (open !== null) line += `</a${links.length}>`;
      open = href;
      if (open !== null) {
        links.push(open);
        line += `<a${links.length}>`;
      }
    }
    let text = escape(run.text);
    if (run.code) text = `<c>${text}</c>`;
    if (run.strike) text = `<s>${text}</s>`;
    if (run.italic) text = `<i>${text}</i>`;
    if (run.bold) text = `<b>${text}</b>`;
    line += text;
  }
  if (open !== null) line += `</a${links.length}>`;
  return { line, links };
}

const tag = /<(\/?)(?:([bisc])|a(\d+))>/g;
const names = { b: "bold", i: "italic", s: "strike", c: "code" };
const hangul = /[ㄱ-ㆎ가-힣]/g;

/**
 * The line the model wrote, as runs again. It is refused, with the reason,
 * when a tag does not close, when a link of the Korean is missing, twice
 * there or not one of its links at all, or when what came back is not English.
 */
export function untagged(line, links, source) {
  const runs = [];
  const on = { bold: false, italic: false, strike: false, code: false };
  const words = links.map(() => "");
  let link = 0;
  let last = 0;

  const say = (text) => {
    if (!text) return;
    const run = { text: unescape(text) };
    for (const [mark, set] of Object.entries(on)) if (set) run[mark] = true;
    if (link) {
      run.href = links[link - 1];
      words[link - 1] += run.text;
    }
    const before = runs.at(-1);
    const same = before && ["bold", "italic", "code", "strike", "href"].every((key) => before[key] === run[key]);
    if (same) before.text += run.text;
    else runs.push(run);
  };

  const whole = line.trim();
  for (const match of whole.matchAll(tag)) {
    say(whole.slice(last, match.index));
    last = match.index + match[0].length;
    const closing = match[1] === "/";
    if (match[2]) {
      const mark = names[match[2]];
      if (on[mark] === !closing) throw new Error(`the tag ${match[0]} is out of place`);
      on[mark] = !closing;
    } else {
      const number = Number(match[3]);
      if (closing) {
        if (link !== number) throw new Error(`the tag ${match[0]} closes nothing`);
        link = 0;
      } else {
        if (link !== 0) throw new Error("a link is opened inside a link");
        if (number < 1 || number > links.length) throw new Error(`the link ${number} is not in the Korean`);
        if (words[number - 1] !== "") throw new Error(`the link ${number} is there twice`);
        link = number;
      }
    }
  }
  say(whole.slice(last));

  if (link !== 0 || Object.values(on).some(Boolean)) throw new Error("a tag is left open");
  if (words.some((text) => text.trim() === "")) throw new Error("a link of the Korean is missing");

  const text = runs.map((run) => run.text).join("");
  if (text.trim() === "") throw new Error("the line is empty");
  if (text.length > Math.max(400, source.length * 8)) throw new Error("the line is far longer than the Korean");
  if ((text.match(hangul) ?? []).length > text.length * 0.3) throw new Error("the line is still in Korean");
  return runs;
}

// ── Asking ──

/** What stops a run: the key, the account, the network. No part is blamed for it. What the API said of it, if anything, is the `detail`. */
export class Halt extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

/** What this run has cost so far. */
export const used = { in: 0, out: 0, requests: 0 };
let client;

/**
 * One request for some parts of a day. Answers with the text for each id and
 * the model that wrote it, or with why there is none.
 */
async function ask(system, date, parts) {
  const sent = [];
  let id = 0;
  const payload = {
    date,
    parts: parts.map((part) => ({
      lines: part.lines.map(({ kind, runs }) => {
        const { line, links } = tagged(runs);
        id += 1;
        sent.push({ part, links, source: line });
        return { id, kind, text: line };
      }),
    })),
  };

  let message;
  try {
    client ??= new Anthropic({ maxRetries: 3 });
    const stream = client.beta.messages.stream({
      model,
      max_tokens: maxTokens,
      // If the model declines a day for policy reasons, the API asks the
      // model it recommends instead, in the same request.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort, format },
      messages: [{ role: "user", content: JSON.stringify(payload) }],
    });
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) throw new Halt("the API key was not accepted");
    if (error instanceof Anthropic.PermissionDeniedError) throw new Halt("the key may not do this", error.message);
    if (error instanceof Anthropic.RateLimitError) throw new Halt("the API asks to slow down");
    if (error instanceof Anthropic.APIConnectionError) throw new Halt("the API could not be reached");
    // The other answers of the API, a balance that has run out among them. The message never holds the key.
    if (error instanceof Anthropic.APIError) throw new Halt(`the API answered ${error.status ?? "an error"}`, error.message);
    if (error instanceof Anthropic.AnthropicError) {
      const keyed = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
      throw keyed ? new Halt("no request could be made", error.message) : new Halt("no API key was found (ANTHROPIC_API_KEY)");
    }
    throw error;
  }

  used.requests += 1;
  used.in += message.usage?.input_tokens ?? 0;
  used.out += message.usage?.output_tokens ?? 0;

  if (message.stop_reason === "refusal") return { why: `declined (${message.stop_details?.category ?? "no category"})` };
  if (message.stop_reason === "max_tokens") return { why: "cut short" };

  let lines;
  try {
    lines = JSON.parse(message.content.filter((block) => block.type === "text").map((block) => block.text).join("")).lines;
  } catch {
    return { why: "not an answer that can be read" };
  }
  if (!Array.isArray(lines)) return { why: "not an answer that can be read" };

  const byId = new Map();
  for (const line of lines) {
    if (!Number.isInteger(line?.id) || typeof line.text !== "string" || byId.has(line.id)) continue;
    byId.set(line.id, line.text);
  }
  return { model: message.model, sent, byId };
}

/** How often a line is broken. */
const breaks = (text) => text.trim().split("\n").length;

/**
 * Ask for the parts and keep what passes, as what is `made` of a part. Parts
 * that fail together are asked for once more, each alone, so that one line
 * cannot cost a day its English.
 * @param {{ system: string, broken?: boolean }} how What the model is told, and whether the breaks in a
 *   line have to stay as they are.
 * @param {string} date
 * @param {{ lines: Line[], mark: string, tries: number, why?: string, made?: object }[]} parts
 */
export async function translate(how, date, parts, alone = false) {
  const answer = await ask(how.system, date, parts);
  const failed = new Map();

  if (answer.why) {
    for (const part of parts) failed.set(part, answer.why);
  } else {
    const texts = new Map(parts.map((part) => [part, []]));
    answer.sent.forEach(({ part, links, source }, index) => {
      if (failed.has(part)) return;
      const text = answer.byId.get(index + 1);
      try {
        if (text === undefined) throw new Error("a line has no English");
        const runs = untagged(text, links, source);
        if (how.broken && breaks(runs.map((run) => run.text).join("")) !== breaks(source)) throw new Error("a line is broken in other places");
        texts.get(part).push(runs);
      } catch (error) {
        failed.set(part, error.message);
      }
    });
    for (const part of parts) {
      if (failed.has(part)) continue;
      if (fits(part.lines, texts.get(part))) part.made = { mark: part.mark, model: answer.model, texts: texts.get(part) };
      else failed.set(part, "the lines do not match the Korean");
    }
  }

  for (const [part, why] of failed) {
    if (!alone && parts.length > 1) await translate(how, date, [part], true);
    else {
      part.tries += 1;
      part.why = why;
    }
  }
}
