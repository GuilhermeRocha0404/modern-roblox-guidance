import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";

export const DEFAULT_BETA_MAX_DAYS = 60;
export const DEFAULT_LIVE_MAX_DAYS = 180;
export const VALID_MATURITIES = new Set(["live", "beta", "deprecated"]);
export const COHERENCE_BETA_ID_RE = /(^|-)beta(-|$)/i;
export const COHERENCE_BETA_PROSE_RE =
  /(?:\*{0,2}\bStatus\*{0,2}:\*{0,2}\s*`?beta`?\b|\bClient Beta constraints\b|\bbeta opt-in\b|\bonly in Studio Beta\b|\bnot yet available in live\b)/i;

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function parseStrictUtcDate(dateStr) {
  if (typeof dateStr !== "string") return null;
  const m = dateStr.match(DATE_ONLY_RE);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

export function checkGuideFreshness(
  guides = loadAllGuides(),
  {
    now = new Date(),
    betaMaxDays = DEFAULT_BETA_MAX_DAYS,
    liveMaxDays = DEFAULT_LIVE_MAX_DAYS
  } = {}
) {
  const nowUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const errors = [];
  const betaGuides = [];
  const canonicalIds = new Set(guides.map((g) => g.id));
  const seenAliases = new Map();

  for (const guide of guides) {
    if (!VALID_MATURITIES.has(guide.maturity)) {
      errors.push(`${guide.id}: invalid maturity '${String(guide.maturity)}' (expected live, beta, or deprecated)`);
      continue;
    }
    if (guide.maturity === "beta") {
      betaGuides.push({ id: guide.id, lastVerified: guide.lastVerified });
    }

    // 1. Strict YYYY-MM-DD + Freshness SLA
    const verifiedUtcMs = parseStrictUtcDate(guide.lastVerified);
    if (verifiedUtcMs === null) {
      errors.push(`${guide.id}: missing or invalid 'last-verified' date (${String(guide.lastVerified)})`);
    } else {
      const ageDays = Math.floor((nowUtcMs - verifiedUtcMs) / MS_PER_DAY);
      if (ageDays < -1) {
        errors.push(`${guide.id}: 'last-verified' (${guide.lastVerified}) is in the future`);
      } else if (guide.maturity === "beta" && ageDays > betaMaxDays) {
        errors.push(
          `${guide.id}: beta guide last-verified '${guide.lastVerified}' is ${ageDays}d old (SLA <= ${betaMaxDays}d)`
        );
      } else if (guide.maturity === "live" && ageDays > liveMaxDays) {
        errors.push(
          `${guide.id}: live guide last-verified '${guide.lastVerified}' is ${ageDays}d old (SLA <= ${liveMaxDays}d)`
        );
      }
    }

    // 2. Metadata / prose coherence for live guides
    if (guide.maturity === "live") {
      if (COHERENCE_BETA_ID_RE.test(guide.id)) {
        errors.push(`${guide.id}: maturity is 'live' but canonical id still carries a '-beta' suffix`);
      }
      const proseMatch = guide.body.match(COHERENCE_BETA_PROSE_RE);
      if (proseMatch) {
        errors.push(
          `${guide.id}: maturity is 'live' but body contains active-beta phrasing ('${proseMatch[0]}')`
        );
      }
    }

    // 3. Alias uniqueness & canonical collision checks
    for (const alias of guide.aliases || []) {
      if (canonicalIds.has(alias)) {
        errors.push(`${guide.id}: alias '${alias}' collides with a canonical guide id`);
      }
      const prevOwner = seenAliases.get(alias);
      if (prevOwner) {
        errors.push(`${guide.id}: duplicate alias '${alias}' also claimed by '${prevOwner}'`);
      } else {
        seenAliases.set(alias, guide.id);
      }
    }
  }

  return {
    checkedCount: guides.length,
    betaGuides,
    errors,
    ok: errors.length === 0
  };
}

function main() {
  const nowArg = process.argv.find((a) => a.startsWith("--now="));
  let now = new Date();
  if (nowArg) {
    const raw = nowArg.slice("--now=".length);
    const parsedMs = parseStrictUtcDate(raw);
    if (parsedMs === null) {
      console.error(`Invalid --now date '${raw}' (expected YYYY-MM-DD)`);
      process.exit(1);
    }
    now = new Date(parsedMs);
  }

  const report = checkGuideFreshness(loadAllGuides(), { now });
  console.log(
    `Checked ${report.checkedCount} guide(s) for freshness (beta <= ${DEFAULT_BETA_MAX_DAYS}d, live <= ${DEFAULT_LIVE_MAX_DAYS}d) and coherence.`
  );
  if (report.betaGuides.length > 0) {
    console.log(
      `Beta guides queued for monthly review (${report.betaGuides.length}): ${report.betaGuides
        .map((b) => `${b.id} (${b.lastVerified || "unverified"})`)
        .join(", ")}`
    );
  }

  if (!report.ok) {
    for (const err of report.errors) {
      console.error(`FAIL: ${err}`);
    }
    process.exit(1);
  }
  console.log("Freshness SLA & coherence check passed with 0 issues.");
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
