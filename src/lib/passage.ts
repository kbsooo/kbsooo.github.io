// A switch between two things that a sheet can show, such as the two languages
// of a briefing (DailyLang) or the two papers on the back of a day (lib/back.ts).
// What the sheet shows passes into the other through dots (lib/stain).
import { settle, stain, stillness, type Change, type Stain } from "./stain";

/** How long the type of what comes may be waited for, in ms. */
const PATIENCE = 1500;

interface Switch<T> {
  shown(): T;
  /** Lays it out. This is also done for a moment, unseen, to look at what comes. */
  show(one: T): void;
  /** What is shown has changed for the reader. */
  changed?(): void;
  /** The switch that was pressed, the word in it from which the dots spread, and the sheet they cover. */
  at(next: T): { place: HTMLElement; word: HTMLElement; sheet: HTMLElement } | undefined;
}

/** Returns what leads the sheet to the one that is asked for. */
export function passage<T>({ shown, show, changed, at }: Switch<T>) {
  let presses = 0;
  let film: Stain | undefined;

  return async (next: T) => {
    const press = ++presses;
    // Asked for the other one on its way, the film turns round.
    if (film) return film.reverse();
    settle();
    const now = shown();
    if (now === next) return;

    const turned = (there: boolean) => {
      show(there ? next : now);
      changed?.();
    };
    const where = at(next);
    if (!where || stillness.matches) return turned(true);
    const { place, word, sheet } = where;

    // What comes is laid out and looked at between two frames.
    const ahead: Change["ahead"] = (look) => {
      const stood = window.scrollY;
      show(next);
      const seen = look();
      show(now);
      // A page that was shorter for this moment may have moved.
      if (window.scrollY !== stood) window.scrollTo({ top: stood, behavior: "instant" });
      return seen;
    };
    // Its type is not there yet if it has not been shown on this page.
    ahead(() => sheet.offsetHeight);
    if (document.fonts.status === "loading") {
      await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, PATIENCE))]);
      if (press !== presses) return;
    }

    const box = word.getBoundingClientRect();
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    film = stain(middle, { old: sheet, next: sheet, ahead, spare: place });
    film.run(turned, () => (film = undefined));
  };
}
