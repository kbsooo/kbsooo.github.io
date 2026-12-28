// What stands on the back of a day's sheet. It is kept locked (seal.mjs) and is
// opened here, in the browser, with a key that is made once on a device and then
// stays there. Without the key the back is bare paper: a press on it sets a caret.
import type { Block, Run } from "./daily";
import { joint, parted, web } from "./line";
import { open, unlock, type Lock } from "./seal.mjs";

/** A day's papers, as scripts/papers.mjs puts them in order. */
interface Paper {
  name: string;
  count: string;
  editions: { time: string; parts: { name: string; short: boolean; pieces: Piece[] }[] }[];
}
interface Piece {
  heading?: Run[];
  /** Where it is from. */
  source?: string;
  pictures: Picture[];
  body: Block[];
}
interface Picture {
  key: string;
  width: number;
  height: number;
  caption: Run[];
}

const sheet = document.querySelector<HTMLElement>(".back")!;
const date = sheet.querySelector("time")!.dateTime;

// ── The key ──

/** The name of the store; and in localStorage it says that there is a key, so that nobody else gets a store. */
const STORE = "back";
interface Kept {
  key: CryptoKey;
  /** The lock it is for. */
  lock: string;
}

/** One step in the browser's own store. It holds the key itself, which can be used from there but not be read. */
async function shelf<T>(mode: IDBTransactionMode, act: (keys: IDBObjectStore) => IDBRequest<T>) {
  const store = await new Promise<IDBDatabase>((resolve, reject) => {
    const asked = indexedDB.open(STORE, 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore("keys");
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const work = store.transaction("keys", mode);
      const request = act(work.objectStore("keys"));
      work.oncomplete = () => resolve(request.result);
      work.onerror = work.onabort = () => reject(work.error);
    });
  } finally {
    store.close();
  }
}

const kept = async () =>
  localStorage.getItem(STORE) === null ? undefined : shelf<Kept | undefined>("readonly", (keys) => keys.get("key"));

async function keep(one: Kept) {
  await shelf("readwrite", (keys) => keys.put(one, "key"));
  localStorage.setItem(STORE, "kept");
}

async function forget() {
  localStorage.removeItem(STORE);
  await shelf("readwrite", (keys) => keys.delete("key"));
}

const lockNow = async (): Promise<Lock> => (await fetch("/back/lock.json", { cache: "no-cache" })).json();

/** A locked file, opened. */
async function opened(name: string, key: CryptoKey, asked?: RequestInit) {
  const answer = await fetch(`/back/${name}.bin`, asked);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  return open(await answer.arrayBuffer(), name, key);
}

// ── The text ──

const plain = (runs: Run[]) => runs.map(({ text }) => text).join("").trim();

type Child = Node | string | false | undefined;
function make<K extends keyof HTMLElementTagNameMap>(tag: K, name = "", ...children: Child[]) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  element.append(...children.filter((child) => child instanceof Node || Boolean(child)) as (Node | string)[]);
  return element;
}

/** As DailyText sets a line. */
const line = (runs: Run[]): Node[] =>
  runs.flatMap((run, i) => {
    let set: Node[] = run.code ? [make("code", "", run.text)] : run.text.split(joint).map((piece, n) => (n % 2 ? make("span", "held", piece) : new Text(piece)));
    if (run.bold) set = [make("strong", "", ...set)];
    if (run.italic) set = [make("em", "", ...set)];
    if (run.strike) set = [make("s", "", ...set)];
    const href = web(run.href);
    if (href) set = [Object.assign(make("a", "", ...set), { href, target: "_blank", rel: "noreferrer" })];
    return parted(run, runs[i + 1]) ? [...set, new Text("\u2060")] : set;
  });

/** As DailyBlocks sets the blocks of a part. */
const text = (blocks: Block[]): Node[] =>
  blocks.flatMap((block): Node[] => {
    if (block.type === "paragraph") return [make("p", "", ...line(block.text))];
    if (block.type === "heading") return [make("h6", "", ...line(block.text))];
    if (block.type === "quote") return [make("blockquote", "", ...line(block.text))];
    if (block.type === "code") return [make("pre", "", make("code", "", block.text))];
    if (block.type !== "list") return [];
    return [
      make(
        block.ordered ? "ol" : "ul",
        block.ordered ? "numbered" : "",
        ...block.items.map((item) => make("li", "", ...line(item.text), ...text(item.children))),
      ),
    ];
  });

/** Writes the back of the sheet. */
function write(papers: Paper[], key: CryptoKey) {
  /** The pictures that do not hang yet. */
  const bare = new Map<Element, () => void>();

  const figure = ({ key: name, width, height, caption }: Picture, title: string) => {
    const credit = plain(caption);
    const image = Object.assign(new Image(width, height), { decoding: "async" });
    // Its room is kept free until it is there.
    image.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`)}`;
    const plate = Object.assign(make("button", "back__plate", image), { type: "button" });
    bare.set(plate, async () => {
      bare.delete(plate);
      const address = URL.createObjectURL(new Blob([await opened(`${date}/${name}`, key)], { type: "image/webp" }));
      Object.assign(image, { src: address, alt: [title, credit].filter(Boolean).join(". ") });
      // From now on it can be seen larger (Lightbox).
      Object.assign(plate.dataset, { plate: "", label: credit, work: title, full: address, width, height });
    });
    return make("figure", "", plate, credit && make("figcaption", "", credit));
  };

  const piece = ({ heading, source, pictures, body }: Piece) => {
    const title = heading ? plain(heading) : "";
    return make(
      "section",
      "back__piece",
      heading && make("h5", "back__title", ...line(heading)),
      source && make("p", "back__source", source),
      pictures.length > 0 && make("div", "back__pictures", ...pictures.map((picture) => figure(picture, title))),
      make("div", "back__text", ...text(body)),
    );
  };

  const bodies = papers.map(({ editions }) =>
    Object.assign(
      make(
        "div",
        "back__paper",
        ...editions.map(({ time, parts }) =>
          make(
            "section",
            "back__edition",
            time && make("h3", "back__time", time),
            ...parts.map(({ name, short, pieces }) =>
              make("section", "back__part", name && make("h4", "back__name", name), make("div", short ? "back__side-by-side" : "back__pieces", ...pieces.map(piece))),
            ),
          ),
        ),
      ),
      { lang: "ko" },
    ),
  );
  const counts = papers.map(({ count }) => make("p", "", count));
  const names = papers.map(({ name }) => Object.assign(make("button", "", name), { type: "button" }));
  const choose = (chosen: number) =>
    papers.forEach((_, index) => {
      names[index].setAttribute("aria-pressed", String(index === chosen));
      counts[index].hidden = bodies[index].hidden = index !== chosen;
    });
  names.forEach((name, index) => name.addEventListener("click", () => choose(index)));
  choose(0);

  const group = make("div", "back__names", ...names);
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Briefing");
  sheet.querySelector(".briefing__aside")!.replaceChildren(...counts, group);
  for (const body of bodies) Object.assign(body.dataset, { sheet: "", tone: sheet.dataset.tone });
  sheet.append(...bodies);
  sheet.classList.add("is-written");

  // A picture is fetched as the reader comes near it. The first ones hang there before the sheet turns.
  const hang = (plate: Element) => Promise.resolve(bare.get(plate)?.()).catch(() => {});
  const near = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => isIntersecting && hang(target)), { rootMargin: "100% 0px" });
  // As on the front, it is lit while the reader reads past it.
  const lit = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => target.classList.toggle("is-lit", isIntersecting)), {
    rootMargin: "-30% 0px -30% 0px",
  });
  [...bare.keys()].forEach((plate, index) => {
    if (index < 2) hang(plate);
    near.observe(plate);
    lit.observe(plate);
  });
}

let done = false;
export const isWritten = () => done;

async function fill({ key }: Kept) {
  // The day may have been added to since it was last read here.
  const packed = new Blob([await opened(date, key, { cache: "no-cache" })]);
  const papers: Paper[] = await new Response(packed.stream().pipeThrough(new DecompressionStream("gzip"))).json();
  if (!done) write(papers, key);
  done = true;
}

/** On a device that has the key the back is written before anyone turns the sheet. Comes to whether it is. */
export const prepared: Promise<boolean> = (async () => {
  try {
    const one = await kept();
    if (!one) return false;
    try {
      await fill(one);
    } catch {
      // The key opens nothing any more if there is a new lock.
      if ((await lockNow()).publicKey !== one.lock) await forget();
    }
  } catch {
    // A browser that lets nothing be kept, or a page without a line.
  }
  return done;
})();

// ── Bare paper ──

/** How long bare paper is looked at, in ms. */
const LINGER = 6000;

/** What was written falls off the paper. */
async function fall(field: HTMLInputElement) {
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const fallen = { opacity: 0, transform: "translate(0.3em, 3.4em) rotate(5deg)" };
    await field.animate([{ opacity: 1, transform: "none", easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" }, fallen], 420).finished.catch(() => {});
  }
  field.value = "";
}

/**
 * The back is seen and nothing stands on it. A press on the paper sets a caret
 * there. If what is written opens the lock, the back is `filled`; if nothing
 * comes of it, the reader is led away again (`leave`). Returns what ends this.
 */
export function wait(leave: () => void, filled: () => void) {
  const own = new AbortController();
  const { signal } = own;
  const field = Object.assign(make("input"), { type: "password", autocomplete: "current-password", enterKeyHint: "go" });
  field.setAttribute("aria-label", "Passphrase");
  const form = make("form", "back__hand", field);

  let timer = 0;
  const linger = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(leave, LINGER);
  };
  const end = () => {
    own.abort();
    window.clearTimeout(timer);
    form.remove();
  };

  sheet.addEventListener(
    "click",
    (event) => {
      if ((event.target as Element).closest("button, input")) return;
      window.clearTimeout(timer);
      if (!form.isConnected) sheet.append(form);
      field.focus();
    },
    { signal },
  );
  field.addEventListener(
    "blur",
    () => {
      if (field.value || !form.isConnected) return;
      form.remove();
      linger();
    },
    { signal },
  );

  let trying = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (trying || !field.value) return;
    trying = true;
    form.classList.add("is-tried");
    try {
      const lock = await lockNow();
      const one = { key: await unlock(lock, field.value), lock: lock.publicKey };
      // A browser that does not keep the key asks for it again on the next page.
      await keep(one).catch(() => {});
      await fill(one);
      const gone = signal.aborted;
      end();
      if (!gone) filled();
    } catch (error) {
      if ((error as Error).name === "OperationError") await fall(field);
    } finally {
      trying = false;
      form.classList.remove("is-tried");
    }
  });

  linger();
  return end;
}
