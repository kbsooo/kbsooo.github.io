// Makes the lock of the back of the daily sheets, public/back/lock.json, with a
// passphrase that is typed here and kept nowhere:
//
//   node scripts/lock.mjs
//
// It is run once, by the person who will read the back. What is locked is told in
// src/lib/seal.mjs. A lost passphrase cannot be found again; a new lock (--new)
// makes the files that are there unreadable, and scripts/sync-back.mjs then
// writes them again from Notion.

import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeLock, open, seal, unlock } from "../src/lib/seal.mjs";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "back", "lock.json");
const shortest = 14;

/** A line typed at the terminal without being shown. */
function typed(question) {
  const { stdin, stdout } = process;
  stdout.write(question);
  return new Promise((resolve) => {
    let line = "";
    const hear = (chunk) => {
      // An arrow or another such key sends a sequence, which is no part of a passphrase.
      for (const letter of chunk.replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|O.|.)?/g, "")) {
        if (letter === "\u0003") {
          stdin.setRawMode(false);
          stdout.write("\n그만뒀어요. 아무것도 바뀌지 않았어요.\n");
          process.exit(130);
        }
        if (letter === "\r" || letter === "\n") {
          stdin.off("data", hear);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          resolve(line);
          return;
        }
        if (letter === "\u007f" || letter === "\b") line = line.slice(0, -1);
        else if (letter === "\u0015") line = "";
        else if (letter >= " ") line += letter;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", hear);
  });
}

if (!process.stdin.isTTY) {
  console.error("터미널에서 직접 실행해주세요: node scripts/lock.mjs");
  process.exit(1);
}
if (!process.argv.includes("--new") && (await access(file).then(() => true, () => false))) {
  console.error("이미 잠금이 있어요. 새로 만들려면 --new 를 붙여주세요. 그러면 지금까지 잠근 파일은 다시 만들어야 해요.");
  process.exit(1);
}

console.log(`
데일리 뒷면을 여는 암호를 정해주세요.

  · 영문, 숫자, 기호, 띄어쓰기로 ${shortest}자 이상이에요. 영어 낱말 네댓 개를 이으면 외우기 쉽고 튼튼해요.
  · 입력해도 화면에는 보이지 않아요. 한글은 쓸 수 없어요.
  · 한 번 올린 파일은 공개 기록에 계속 남아요. 나중에 바꾸기보다 처음부터 튼튼하게 정해주세요.
  · 잊어버리면 되찾을 수 없으니 암호 앱에 저장해두세요. 기기마다 처음 한 번 물어봐요.
`);

let passphrase = "";
for (;;) {
  passphrase = await typed("암호: ");
  if (!/^[\x20-\x7e]*$/.test(passphrase)) console.log("영문, 숫자, 기호만 쓸 수 있어요. 한/영 키를 확인해주세요.\n");
  else if (passphrase !== passphrase.trim()) console.log("맨 앞이나 맨 뒤에 띄어쓰기가 들어갔어요.\n");
  else if (passphrase.length < shortest) console.log(`${shortest}자보다 짧아요.\n`);
  else if (new Set(passphrase).size < 6) console.log("같은 글자가 너무 많아요.\n");
  else if ((await typed("한 번 더: ")) !== passphrase) console.log("두 번이 서로 달라요. 처음부터 다시 할게요.\n");
  else break;
}

const lock = await makeLock(passphrase);
// It is tried before it is written.
const trial = new TextEncoder().encode("trial");
const opened = await open((await seal(trial, "trial", lock)).buffer, "trial", await unlock(lock, passphrase));
if (new TextDecoder().decode(opened) !== "trial") throw new Error("The lock does not open.");

await mkdir(dirname(file), { recursive: true });
// A lock that is there already is never written over by accident.
await writeFile(file, `${JSON.stringify(lock, null, 2)}\n`, { flag: process.argv.includes("--new") ? "w" : "wx" });
console.log("\n잠갔어요. 이 창은 닫아도 돼요.");
