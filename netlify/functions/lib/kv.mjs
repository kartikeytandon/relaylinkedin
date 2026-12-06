import { getStore } from "@netlify/blobs";
import fs from "node:fs/promises";
import path from "node:path";

const BLOB_STORE = "relay-licenses";

export function useFileKv() {
  return (
    process.env.RELAY_LICENSE_STORE === "file" ||
    process.env.RELAY_DEV_MODE === "true"
  );
}

function filePath() {
  return (
    process.env.RELAY_LICENSE_FILE ||
    path.join(process.cwd(), ".local", "license-kv.json")
  );
}

async function readFileDb() {
  const fp = filePath();
  try {
    const raw = await fs.readFile(fp, "utf8");
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
}

async function writeFileDb(db) {
  const fp = filePath();
  await fs.mkdir(path.dirname(fp), { recursive: true });
  await fs.writeFile(fp, JSON.stringify(db, null, 2), "utf8");
}

export async function kvGet(key, { type } = {}) {
  if (useFileKv()) {
    const db = await readFileDb();
    const val = db[key];
    if (val === undefined) return null;
    return type === "json" ? val : val;
  }
  const store = getStore(BLOB_STORE);
  return store.get(key, type === "json" ? { type: "json" } : undefined);
}

export async function kvSetJSON(key, value) {
  if (useFileKv()) {
    const db = await readFileDb();
    db[key] = value;
    await writeFileDb(db);
    return;
  }
  const store = getStore(BLOB_STORE);
  await store.setJSON(key, value);
}

export async function kvIncr(key, ttlHintSec = 7200) {
  if (useFileKv()) {
    const db = await readFileDb();
    const n = Number(db[key] || "0") + 1;
    db[key] = String(n);
    await writeFileDb(db);
    return n;
  }
  const store = getStore(BLOB_STORE);
  const n = Number((await store.get(key)) || "0") + 1;
  await store.set(key, String(n), { metadata: { ttl: ttlHintSec } });
  return n;
}