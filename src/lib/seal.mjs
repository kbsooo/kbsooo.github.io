// The lock of the back of a day's sheet (src/lib/back.ts).
//
// There is a pair of keys. The public one only locks: the script that writes the
// back needs nothing else, so no secret is kept where it runs. The private one
// opens. It lies in public/back/lock.json, itself locked with a passphrase that
// only the reader knows; it is opened in the reader's browser and nowhere else.
//
// Each file is locked on its own: a key that is made once and thrown away meets
// the public one (ECDH on P-256), what comes of it (HKDF) locks the file
// (AES-256-GCM), and the name of the file is part of it, so that a file cannot
// stand in another's place. This runs in Node and in browsers alike.

const { crypto } = globalThis;
const curve = { name: "ECDH", namedCurve: "P-256" };
/** How often the passphrase is hashed: a moment for its owner, once on each device; long for whoever guesses. */
const rounds = 3_000_000;
/** A public key of the curve, as it stands at the head of each locked file. */
const headLength = 65;
/** A key made for one file never locks a second one, so its counter can stay at nought. */
const nought = new Uint8Array(12);

const bytesOf = (/** @type {string} */ text) => new TextEncoder().encode(text);
const toBase64 = (/** @type {ArrayBuffer | Uint8Array} */ bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
export const fromBase64 = (/** @type {string} */ text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

/**
 * @typedef {object} Lock
 * @property {string} publicKey
 * @property {string} salt
 * @property {number} rounds
 * @property {string} iv
 * @property {string} privateKey The private key, locked with the passphrase.
 */

/** The key a passphrase makes. */
async function keyOf(/** @type {string} */ passphrase, /** @type {Uint8Array<ArrayBuffer>} */ salt, /** @type {number} */ iterations) {
  const words = await crypto.subtle.importKey("raw", bytesOf(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, words, { name: "AES-GCM", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ]);
}

/** The key of one file, from either side: a private key and the other's public one. */
async function keyBetween(
  /** @type {CryptoKey} */ own,
  /** @type {CryptoKey} */ other,
  /** @type {Uint8Array<ArrayBuffer>} */ head,
  /** @type {string} */ name,
) {
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: other }, own, 256);
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: head, info: bytesOf(name) }, base, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * A new pair of keys, the private one locked with the passphrase.
 * @param {string} passphrase
 * @returns {Promise<Lock>}
 */
export async function makeLock(passphrase) {
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  const publicKey = await crypto.subtle.exportKey("raw", pair.publicKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const privateKey = await crypto.subtle.wrapKey("jwk", pair.privateKey, await keyOf(passphrase, salt, rounds), {
    name: "AES-GCM",
    iv,
    additionalData: publicKey,
  });
  return { publicKey: toBase64(publicKey), salt: toBase64(salt), rounds, iv: toBase64(iv), privateKey: toBase64(privateKey) };
}

/**
 * The key that opens the files. It fails if the passphrase is not the right one.
 * The key can be used and kept by the browser, but not be read out of it.
 * @param {Lock} lock
 * @param {string} passphrase
 */
export async function unlock(lock, passphrase) {
  return crypto.subtle.unwrapKey(
    "jwk",
    fromBase64(lock.privateKey),
    await keyOf(passphrase, fromBase64(lock.salt), lock.rounds),
    { name: "AES-GCM", iv: fromBase64(lock.iv), additionalData: fromBase64(lock.publicKey) },
    curve,
    false,
    ["deriveBits"],
  );
}

/**
 * Locks a file under its name.
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {string} name
 * @param {Lock} lock
 */
export async function seal(bytes, name, lock) {
  const theirs = await crypto.subtle.importKey("raw", fromBase64(lock.publicKey), curve, false, []);
  const once = await crypto.subtle.generateKey(curve, false, ["deriveBits"]);
  const head = new Uint8Array(await crypto.subtle.exportKey("raw", once.publicKey));
  const key = await keyBetween(once.privateKey, theirs, head, name);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nought }, key, bytes));
  const sealed = new Uint8Array(head.length + body.length);
  sealed.set(head);
  sealed.set(body, head.length);
  return sealed;
}

/**
 * Opens a file that was locked under this name.
 * @param {ArrayBuffer} sealed
 * @param {string} name
 * @param {CryptoKey} key
 */
export async function open(sealed, name, key) {
  const head = new Uint8Array(sealed.slice(0, headLength));
  const theirs = await crypto.subtle.importKey("raw", head, curve, false, []);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: nought }, await keyBetween(key, theirs, head, name), sealed.slice(headLength));
}
