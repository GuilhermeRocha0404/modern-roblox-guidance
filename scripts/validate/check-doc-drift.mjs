#!/usr/bin/env node
// Report-only: lists guides whose referenced official Roblox reference pages (Roblox/creator-docs)
// changed after the guide's `last-verified` date. Does not fail CI; it tells you where to re-verify.
//
// Usage: node scripts/validate/check-doc-drift.mjs [--since=YYYY-MM-DD] [--diff] [--json]
// --diff also fetches each commit patch and prints only the hunks that mention members the guide cites.
// Auth: uses GITHUB_TOKEN, else `gh auth token`, else unauthenticated (60 req/h; ~80 requests needed).

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";

const REPO = "Roblox/creator-docs";
const REF_ROOT = "content/en-us/reference/engine";
const KINDS = ["classes", "datatypes", "libraries", "globals", "enums"];

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const TOKEN = getToken();

async function gh(pathAndQuery) {
  const headers = { "User-Agent": "modern-roblox-guidance-drift/1.0", Accept: "application/vnd.github+json" };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${REPO}/${pathAndQuery}`, { headers });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub rate limit/forbidden (${res.status})`);
  return res;
}

// "Enum.KeyCode.X" -> ["enums","KeyCode"]; "Class.Member" / "Class" -> class name.
export function apiToPageName(api) {
  const parts = api.split(".");
  if (parts[0] === "Enum" && parts[1]) return { name: parts[1], kinds: ["enums"] };
  return { name: parts[0], kinds: KINDS };
}

async function latestChange(kinds, name, sinceIso) {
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

async function main() {
  const args = process.argv.slice(2);
  const sinceArg = args.find((a) => a.startsWith("--since="))?.slice(8);
  const asJson = args.includes("--json");
  const withDiff = args.includes("--diff");
  const guides = loadAllGuides().filter((g) => g.lastVerified);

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
  for (const [name, { kinds, since }] of pages) {
    results.set(name, await latestChange(kinds, name, `${since}T00:00:00Z`));
  }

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
    report.push({ guide: g.id, lastVerified: g.lastVerified, since, changed, unmapped });
  }

  report.sort((a, b) => b.changed.length - a.changed.length);
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  for (const r of report) {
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
