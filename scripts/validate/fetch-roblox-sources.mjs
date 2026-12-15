#!/usr/bin/env node
// Downloads the latest official Roblox API-Dump.json (MaximumADHD/Roblox-Client-Tracker)
// and globalTypes.d.luau (JohnnyMorganz/luau-lsp) into .cache/roblox/.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CACHE_DIR = path.join(REPO_ROOT, ".cache", "roblox");

const SOURCES = [
  {
    name: "API-Dump.json",
    urls: [
      "https://raw.githubusercontent.com/MaximumADHD/Roblox-Client-Tracker/roblox/API-Dump.json",
      "https://raw.githubusercontent.com/MaximumADHD/Roblox-Client-Tracker/roblox/Full-API-Dump.json"
    ],
    validate: (text) => {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.Classes) || parsed.Classes.length < 100) {
        throw new Error("Invalid API-Dump.json payload");
      }
      return `Classes=${parsed.Classes.length}, Enums=${parsed.Enums?.length ?? 0}`;
    }
  },
  {
    name: "globalTypes.d.luau",
    urls: [
      "https://raw.githubusercontent.com/JohnnyMorganz/luau-lsp/main/scripts/globalTypes.d.luau",
      "https://raw.githubusercontent.com/JohnnyMorganz/luau-lsp/main/scripts/globalTypes.None.d.luau"
    ],
    validate: (text) => {
      if (
        (!text.includes("declare extern type Instance") && !text.includes("declare class Instance")) ||
        text.length < 50000
      ) {
        throw new Error("Invalid globalTypes.d.luau payload");
      }
      return `bytes=${Buffer.byteLength(text, "utf8")}`;
    }
  }
];

async function fetchWithFallback(urls) {
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "modern-roblox-guidance-validator/1.0" }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return { url, text: await res.text() };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  for (const src of SOURCES) {
    const { url, text } = await fetchWithFallback(src.urls);
    const info = src.validate(text);
    const dest = path.join(CACHE_DIR, src.name);
    fs.writeFileSync(dest, text, "utf8");
    console.log(`[ok] ${src.name} (${info}) <- ${url}`);
  }
}

main().catch((err) => {
  console.error(`[fail] fetch-roblox-sources: ${err.message}`);
  process.exit(1);
});
