// Game art, fetched from the official jars in the visitor's browser and kept
// there (IndexedDB), never shipped with the site.

import { unzip } from "fflate";
import { Jar, versionInfo } from "./versions";

export interface AssetFiles {
  /** "assets/<ns>/models/<path>.json" (and .obj/.mtl meshes) -> text */
  models: Record<string, string>;
  /** "assets/<ns>/textures/<path>.png" -> PNG */
  textures: Record<string, Blob>;
}

const DB_NAME = "mcc-assets";
const STORE = "jars";
// Bump when what is kept from a jar changes, so old caches are rebuilt.
const FORMAT = 4;

// Models, and textures for items, blocks, fluids, and the entity textures of
// the code-drawn items (see src/entity.ts).
const WANTED = new RegExp(
  "^assets/(minecraft|create)/(" +
    "models/(item|block)/.+\\.(json|obj|mtl)" +
    "|textures/(item|block|fluid)/.+\\.png" +
    "|textures/entity/(chest|bed|shulker|banner|conduit|decorated_pot)/.+\\.png" +
    "|textures/entity/(banner_base|shield_base_nopattern|creeper/creeper|skeleton/(wither_)?skeleton|zombie/zombie)\\.png" +
    ")$",
);

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function dbDelete(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const cacheKey = (version: string) => `${version}@${FORMAT}`;

/** The art for a version, if it was loaded before in this browser. */
export async function cachedAssets(version: string): Promise<AssetFiles | null> {
  try {
    return (await dbGet<AssetFiles>(cacheKey(version))) ?? null;
  } catch {
    return null;
  }
}

export async function forgetAssets(version: string) {
  await dbDelete(cacheKey(version));
}

export type Progress = (done: number, total: number, label: string) => void;

async function download(jar: Jar, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(jar.url);
  if (!res.ok || !res.body) throw new Error(`${jar.label}: HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length")) || jar.size;
  const out = new Uint8Array(total);
  const reader = res.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > out.length) throw new Error(`${jar.label}: larger than announced`);
    out.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  return out.subarray(0, at);
}

function extract(zip: Uint8Array, into: AssetFiles): Promise<void> {
  return new Promise((resolve, reject) => {
    unzip(zip, { filter: (f) => WANTED.test(f.name) }, (err, files) => {
      if (err) return reject(err);
      const text = new TextDecoder();
      for (const [name, bytes] of Object.entries(files)) {
        if (!name.endsWith(".png")) into.models[name] = text.decode(bytes);
        else into.textures[name] = new Blob([bytes as BlobPart], { type: "image/png" });
      }
      resolve();
    });
  });
}

/** From jars the visitor picked on their own computer. */
export async function assetsFromFiles(version: string, files: File[]): Promise<AssetFiles> {
  const out: AssetFiles = { models: {}, textures: {} };
  for (const f of files) await extract(new Uint8Array(await f.arrayBuffer()), out);
  if (!Object.keys(out.textures).length) throw new Error("Those files hold no Minecraft or Create textures");
  await dbPut(cacheKey(version), out);
  return out;
}

/** Download the official jars for a version, keep the art, cache it. */
export async function downloadAssets(version: string, progress: Progress): Promise<AssetFiles> {
  const { jars } = versionInfo(version);
  const total = jars.reduce((a, j) => a + j.size, 0);
  let done = 0;
  const out: AssetFiles = { models: {}, textures: {} };
  for (const jar of jars) {
    const bytes = await download(jar, (n) => {
      done += n;
      progress(done, total, jar.label);
    });
    progress(done, total, "Unpacking…");
    await extract(bytes, out);
  }
  await dbPut(cacheKey(version), out);
  return out;
}
