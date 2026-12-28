// How a line of a briefing is set, on the page (DailyText) and in the browser
// (lib/back.ts). What is written in it comes from Notion unread.
import type { Run } from "./daily";

/** A link is followed only to an ordinary web address. */
export const web = (href?: string) => (href && /^https?:\/\//i.test(href) ? href : undefined);

// A particle stays with its word: "47%는", "(34%)가". After such a sign a line may
// end, `keep-all` or not, so the sign and the syllable after it are held together.
// Where the sign ends a link and the particle is outside it, a word joiner stands
// between them. An ellipsis stays with what it follows: Safari begins a line with it.
export const joint = /([%°℃)\]」』》〉’”?!][가-힣]|\S…)/;
export const parted = (run: Run, next?: Run) => next !== undefined && joint.test(run.text.slice(-1) + next.text.slice(0, 1));
