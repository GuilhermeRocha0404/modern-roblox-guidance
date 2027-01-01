#!/usr/bin/env node
// Report-only: lists guides whose referenced official Roblox reference pages (Roblox/creator-docs)
// changed after the guide's `last-verified` date. Does not fail CI; it tells you where to re-verify.
// Also lists cited APIs that creator-docs marks as deprecated, which API-Dump.json does not always flag.
//
// Usage: node scripts/validate/check-doc-drift.mjs [--since=YYYY-MM-DD] [--diff] [--json]
// --diff also fetches each commit patch and prints only the hunks that mention members the guide cites.
// Needs `npm run fetch:roblox` once (API-Dump.json is used to recognize class names).
// Auth: uses GITHUB_TOKEN, else `gh auth token`, else unauthenticated (60 req/h; ~80 requests needed).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";
import { isLegacyLineOrCell } from "./audit-apis.mjs";

const REPO = "Roblox/creator-docs";
const REF_ROOT = "content/en-us/reference/engine";
const KINDS = ["classes", "datatypes", "libraries", "globals", "enums"];
const DUMP_URL = new URL("../../.cache/roblox/API-Dump.json", import.meta.url);

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

let token;

// Runs fn over items with a few requests at a time and returns the results in order.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Retries dropped connections and server errors, which would otherwise discard the whole report.
export async function fetchWithRetry(url, options = {}, { attempts = 4, delayMs = 500 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const last = attempt === attempts;
    try {
      const res = await fetch(url, options);
      if (res.status < 500 || last) return res;
    } catch (err) {
      if (last) throw new Error(`${err.message} after ${attempts} attempts: ${url}`);
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs * 2 ** (attempt - 1)));
  }
}

async function gh(pathAndQuery) {
  token ??= getToken() ?? "";
  const headers = { "User-Agent": "modern-roblox-guidance-drift/1.0", Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchWithRetry(`https://api.github.com/repos/${REPO}/${pathAndQuery}`, { headers });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub rate limit/forbidden (${res.status})`);
  return res;
}

// "Enum.KeyCode.X" -> ["enums","KeyCode"]; "Class.Member" / "Class" -> class name.
export function apiToPageName(api) {
  const parts = api.split(".");
  if (parts[0] === "Enum" && parts[1]) return { name: parts[1], kinds: ["enums"] };
  return { name: parts[0], kinds: KINDS };
}

export async function latestChange(kinds, name, sinceIso) {
  for (const kind of kinds) {
    const file = `${REF_ROOT}/${kind}/${name}.yaml`;
    const res = await gh(`commits?path=${encodeURIComponent(file)}&since=${encodeURIComponent(sinceIso)}&per_page=30`);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
    const commits = await res.json();
    // An empty list for an existing file means "no change since"; probe existence only when empty.
    if (commits.length === 0) {
      const probe = await gh(`commits?path=${encodeURIComponent(file)}&per_page=1`);
      const any = probe.ok ? await probe.json() : [];
      if (any.length === 0) continue; // file does not exist in this kind
      return { kind, file, count: 0 };
    }
    return {
      kind,
      file,
      count: commits.length,
      shas: commits.map((x) => x.sha),
      newest: commits[0].commit.committer.date.slice(0, 10),
      subject: commits[0].commit.message.split("\n")[0]
    };
  }
  return null;
}

function splitHunks(patch) {
  const hunks = [];
  let cur = null;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      cur = { header: line, lines: [] };
      hunks.push(cur);
    } else if (cur) cur.lines.push(line);
  }
  return hunks;
}

// Members cited by a guide for a given page: "Class.Member" -> "Member"; bare "Class" -> none (class-level).
function citedMembers(guide, pageName) {
  const out = new Set();
  for (const api of guide.robloxApis) {
    const parts = api.split(".");
    const isEnum = parts[0] === "Enum";
    const page = isEnum ? parts[1] : parts[0];
    const member = isEnum ? parts[2] : parts[1];
    if (page === pageName && member) out.add(member);
  }
  return [...out];
}

async function relevantHunks(sha, file, members) {
  const res = await gh(`commits/${sha}`);
  if (!res.ok) return [];
  const detail = await res.json();
  const f = (detail.files ?? []).find((x) => x.filename === file);
  if (!f?.patch) return [];
  const out = [];
  for (const h of splitHunks(f.patch)) {
    const haystack = `${h.header}\n${h.lines.join("\n")}`;
    const hit = members.find((m) => new RegExp(`\\b${m}\\b`).test(haystack));
    const changes = h.lines.filter((l) => l.startsWith("+") || l.startsWith("-"));
    if (hit && changes.length) out.push({ member: hit, changes: changes.slice(0, 14), more: Math.max(0, changes.length - 14) });
  }
  return out;
}

// Reads a reference page and returns its deprecation notices: page-level and per member/enum item.
export function parseDeprecations(yaml) {
  const page = { message: null, members: new Map(), inherits: [] };
  const lines = yaml.replace(/\r/g, "").split("\n");
  let member = null;
  let listKey = null;
  const mark = (message) => {
    if (member) page.members.set(member, page.members.get(member) || message);
    else page.message = page.message || message;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const top = line.match(/^([a-z_]+):/);
    if (top) {
      member = null;
      listKey = top[1];
    }
    const name = line.match(/^  - name: (.+)$/);
    if (name) member = name[1].trim().split(/[.:]/).pop();
    const nested = line.match(/^    ([a-z_]+):/);
    if (nested) listKey = nested[1];

    const item = line.match(/^(?:  |      )- (\S+)$/);
    if (item && listKey === "tags" && item[1] === "Deprecated") mark("tagged Deprecated");
    if (item && listKey === "inherits") page.inherits.push(item[1]);

    const dep = line.match(/^( {0}| {4})deprecation_message: *(.*)$/);
    if (!dep) continue;
    let message = dep[2].trim();
    if (/^[|>][-+]?$/.test(message)) {
      const block = [];
      while (i + 1 < lines.length && (lines[i + 1] === "" || lines[i + 1].startsWith(`${dep[1]}  `))) block.push(lines[++i].trim());
      message = block.join(" ").trim();
    }
    if (!message || message === "''" || message === '""') continue;
    // A written message is more useful than the bare tag found earlier.
    if (member) page.members.set(member, message);
    else page.message = message;
  }
  return page;
}

// APIs a guide recommends: frontmatter, inline code outside "legacy/avoid" lines, and GetService calls in modern snippets.
export function recommendedApis(guide, classNames, enumItemNames = new Set()) {
  const out = new Set(guide.robloxApis);
  let inFence = false;
  let modern = false;
  let inSources = false; // links to a deprecated page are references, not recommendations
  let legacyColumns = null; // set while inside a Markdown table
  for (const line of guide.body.split(/\r?\n/)) {
    const fence = line.trim().match(/^```(.*)$/);
    if (fence) {
      inFence = !inFence;
      const info = fence[1].trim().toLowerCase();
      modern = inFence && info.startsWith("luau") && !/legacy|bad|skip/.test(info);
      continue;
    }
    if (inFence) {
      if (modern) for (const m of line.matchAll(/GetService\(\s*"(\w+)"/g)) out.add(m[1]);
      continue;
    }
    if (line.startsWith("## ")) inSources = /^## Sources\b/.test(line);
    if (inSources) continue;
    if (!line.trim().startsWith("|")) legacyColumns = null;
    else if (!legacyColumns) {
      const header = line.trim().split("|").slice(1, -1);
      legacyColumns = new Set(header.flatMap((cell, i) => (/legacy|deprecated|avoid|do not|don't|never/i.test(cell) ? [i] : [])));
    }
    // "Zero `X` anywhere", "replacing `X`" and "the old `X`" name what to remove; isLegacyLineOrCell does not cover them.
    if (/\b(zero|replacing|old)\b/i.test(line)) continue;
    for (const code of line.matchAll(/`([^`]+)`/g)) {
      if (isLegacyLineOrCell(line, code.index)) continue;
      if (legacyColumns?.has(line.trim().slice(0, code.index).split("|").length - 2)) continue;
      for (const m of code[1].matchAll(/\bEnum\.\w+(?:\.\w+)?/g)) out.add(m[0]);
      for (const m of code[1].matchAll(/(?<![.\w])([A-Z]\w+)(?:[.:](\w+))?/g)) {
        // A bare name that is also an enum item (`Plane`) is read as the enum item, not the class.
        if (!m[2] && enumItemNames.has(m[1])) continue;
        if (classNames.has(m[1])) out.add(m[2] ? `${m[1]}.${m[2]}` : m[1]);
      }
    }
  }
  return [...out];
}

const pageCache = new Map();
const unreadable = new Set();

// raw.githubusercontent.com does not count against the GitHub API rate limit.
function referencePage(kinds, name) {
  const key = `${kinds.join()}/${name}`;
  if (!pageCache.has(key)) {
    pageCache.set(key, (async () => {
      for (const kind of kinds) {
        const url = `https://raw.githubusercontent.com/${REPO}/main/${REF_ROOT}/${kind}/${name}.yaml`;
        const res = await fetchWithRetry(url).catch(() => null);
        if (res?.status === 404) continue;
        if (!res?.ok) {
          unreadable.add(name);
          return null;
        }
        return parseDeprecations(await res.text());
      }
      return null;
    })());
  }
  return pageCache.get(key);
}

export async function deprecationFor(api) {
  const { name, kinds } = apiToPageName(api);
  const parts = api.split(".");
  const member = parts[0] === "Enum" ? parts[2] : parts[1];
  const page = await referencePage(kinds, name);
  if (!page) return null;
  if (page.message) return { api: parts[0] === "Enum" ? `Enum.${name}` : name, message: page.message };
  if (!member) return null;
  // The member may be declared on a superclass page.
  const queue = [page];
  while (queue.length) {
    const current = queue.shift();
    if (current.members.has(member)) return { api, message: current.members.get(member) };
    for (const parent of current.inherits) {
      const next = await referencePage(["classes"], parent);
      if (next) queue.push(next);
    }
  }
  return null;
}

async function findDeprecations(guides) {
  if (!fs.existsSync(DUMP_URL)) throw new Error("missing .cache/roblox/API-Dump.json; run 'npm run fetch:roblox' first");
  const dump = JSON.parse(fs.readFileSync(DUMP_URL, "utf8"));
  const classNames = new Set(dump.Classes.map((c) => c.Name));
  const enumItemNames = new Set(dump.Enums.flatMap((e) => e.Items.map((item) => item.Name)));
  const out = new Map();
  for (const g of guides) {
    const found = new Map();
    for (const hit of await Promise.all(recommendedApis(g, classNames, enumItemNames).map(deprecationFor))) {
      if (hit) found.set(hit.api, hit.message);
    }
    if (found.size) out.set(g.id, [...found].map(([api, message]) => ({ api, message })));
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const sinceArg = args.find((a) => a.startsWith("--since="))?.slice(8);
  const asJson = args.includes("--json");
  const withDiff = args.includes("--diff");
  const allGuides = loadAllGuides();
  const guides = allGuides.filter((g) => g.lastVerified);

  // Runs first so its result is printed even if the drift requests hit the API rate limit.
  const deprecations = await findDeprecations(allGuides);
  if (!asJson) {
    console.log(`Deprecated in creator-docs but cited as current: ${deprecations.size} guide(s)`);
    for (const [id, hits] of deprecations) {
      for (const h of hits) console.log(`  - ${id}: ${h.api}: ${h.message.slice(0, 200)}`);
    }
    if (unreadable.size) console.log(`  (could not read, NOT checked: ${[...unreadable].join(", ")})`);
  }

  // page -> earliest since among the guides that use it (one request per page)
  const pages = new Map();
  for (const g of guides) {
    const since = sinceArg ?? g.lastVerified;
    for (const api of g.robloxApis) {
      const { name, kinds } = apiToPageName(api);
      const cur = pages.get(name);
      if (!cur || since < cur.since) pages.set(name, { kinds, since });
    }
  }

  const results = new Map();
  await mapLimit([...pages], 8, async ([name, { kinds, since }]) => {
    results.set(name, await latestChange(kinds, name, `${since}T00:00:00Z`));
  });

  const report = [];
  for (const g of guides) {
    const since = sinceArg ?? g.lastVerified;
    const changed = [];
    const unmapped = [];
    const seen = new Set();
    for (const api of g.robloxApis) {
      const { name } = apiToPageName(api);
      if (seen.has(name)) continue;
      seen.add(name);
      const r = results.get(name);
      if (!r) unmapped.push(name);
      else if (r.count > 0 && r.newest >= since) changed.push({ page: name, kind: r.kind, file: r.file, shas: r.shas, commits: r.count, newest: r.newest, subject: r.subject });
    }
    report.push({ guide: g.id, lastVerified: g.lastVerified, since, changed, unmapped, deprecated: deprecations.get(g.id) ?? [] });
  }

  report.sort((a, b) => b.changed.length - a.changed.length);
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const drifted = report.filter((r) => r.changed.length || r.unmapped.length);
  console.log(`\nReference pages checked: ${pages.size}. Guides with changed or missing pages: ${drifted.length} of ${report.length}`);
  for (const r of drifted) {
    console.log(`\n${r.guide} (last-verified ${r.lastVerified}): ${r.changed.length} changed page(s)`);
    for (const c of r.changed) {
      console.log(`  - ${c.kind}/${c.page}: ${c.commits} commit(s), newest ${c.newest} "${c.subject}"`);
      if (!withDiff) continue;
      const guide = guides.find((x) => x.id === r.guide);
      const members = citedMembers(guide, c.page);
      if (members.length === 0) {
        console.log(`      (guide cites the class only; member-level filtering not applicable)`);
        continue;
      }
      let shown = 0;
      for (const sha of c.shas) {
        for (const h of await relevantHunks(sha, c.file, members)) {
          shown++;
          console.log(`      [${h.member}] ${sha.slice(0, 7)}`);
          for (const l of h.changes) console.log(`        ${l.slice(0, 160)}`);
          if (h.more) console.log(`        ... +${h.more} more changed line(s)`);
        }
      }
      if (shown === 0) console.log(`      (no changed hunk mentions: ${members.join(", ")})`);
    }
    if (r.unmapped.length) console.log(`  (no reference page found for: ${r.unmapped.join(", ")})`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`[fail] check-doc-drift: ${err.message}`);
    process.exit(1);
  });
}
