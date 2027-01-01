import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  parseFrontmatter,
  loadAllGuides,
  searchGuides,
  retrieveGuides,
  runLegacyScan
} from "../skills/modern-roblox-guidance/scripts/cli.mjs";
import { checkGuideFreshness } from "../scripts/validate/check-freshness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SKILL_MD_PATH = path.join(REPO_ROOT, "skills", "modern-roblox-guidance", "SKILL.md");
const CLI_PATH = path.join(REPO_ROOT, "skills", "modern-roblox-guidance", "scripts", "cli.mjs");

const VALID_CATEGORIES = new Set([
  "luau",
  "engine",
  "input",
  "networking",
  "persistence",
  "physics",
  "ui",
  "audio",
  "workflow",
  "assets-3d"
]);
const VALID_KINDS = new Set(["discipline", "use-case", "ecosystem"]);
const VALID_MATURITIES = new Set(["live", "beta", "deprecated"]);

test("SKILL.md stays concise and follows progressive-disclosure rules", () => {
  const raw = fs.readFileSync(SKILL_MD_PATH, "utf8");
  const lines = raw.split(/\r?\n/);
  assert.ok(lines.length <= 105, `SKILL.md too long: ${lines.length} lines (budget <= 105)`);
  assert.match(raw, /name:\s*modern-roblox-guidance/);
  assert.match(raw, /DO NOT trigger for:/);
  assert.match(raw, /legacy-scan/);
  assert.match(raw, /keepWhen/);

  // Agent Skills specification: description is 1-1024 characters.
  const block = raw.replace(/\r/g, "").match(/description: \|\n([\s\S]*?)\n---/)[1];
  const description = block.split("\n").map((l) => l.replace(/^ {2}/, "")).join("\n");
  assert.ok(description.length <= 1024, `SKILL.md description has ${description.length} characters (limit 1024)`);
});

test("all 29 guides satisfy frontmatter schema and line budgets", () => {
  const guides = loadAllGuides();
  assert.equal(guides.length, 29, `Expected 29 guides, found ${guides.length}`);

  const seenIds = new Set();
  for (const g of guides) {
    assert.ok(!seenIds.has(g.id), `Duplicate guide id: ${g.id}`);
    seenIds.add(g.id);

    assert.ok(VALID_CATEGORIES.has(g.category), `Invalid category '${g.category}' on ${g.id}`);
    assert.ok(VALID_KINDS.has(g.kind), `Invalid kind '${g.kind}' on ${g.id}`);
    assert.ok(VALID_MATURITIES.has(g.maturity), `Invalid maturity '${g.maturity}' on ${g.id}`);
    assert.ok(g.description.length >= 25 && g.description.length <= 220, `Bad description length on ${g.id}`);
    assert.ok(g.tags.length >= 3, `Expected >= 3 tags on ${g.id}`);

    const lineCount = g.raw.split(/\r?\n/).length;
    assert.ok(lineCount <= 220, `Guide ${g.id} exceeds line budget: ${lineCount} lines`);
    assert.match(g.body, /## Baseline & Support/);
    assert.match(g.body, /## Audit Checklist/);
  }
});

test("search accurately ranks implied-intent and Roblox queries", () => {
  const cases = [
    ["prevent item duping", "profilestore-session-locking"],
    ["robux developer product receipt", "marketplace-process-receipt"],
    ["dash constraint movement", "constraint-movers"],
    ["melee spherecast hitbox", "spatial-queries-shapecast"],
    ["npc obstacle navigation", "pathfinding-navigation"],
    ["custom physics character controller", "character-controller-manager"],
    ["multithreading actors sharedtable", "parallel-luau-actors"],
    ["binary buffer native codegen", "buffers-and-native-codegen"],
    ["cross platform sprint keybind", "input-action-system"],
    ["server authoritative exploit validation", "networking-security"],
    ["server authority rollback", "server-authority"],
    ["blink idl bytenet packet", "blink-and-bytenet"],
    ["jecs ecs entity query", "jecs-ecs-architecture"],
    ["streaming enabled atomic model", "streaming-enabled-models"],
    ["prevent memory leak connections", "memory-and-connection-cleanup"],
    ["css stylesheet button hover", "ui-styling-sheets"],
    ["3d spatial audio reverb", "spatial-audio-graph"],
    ["rojo studio mcp workflow", "rojo-studio-mcp"],
    ["blender pbr normal map surfaceappearance", "surface-appearance-pbr"],
    ["modular level kit attachments", "modular-kits-and-attachments"]
  ];

  for (const [query, expectedTopId] of cases) {
    const results = searchGuides(query, { limit: 5 });
    assert.ok(results.length > 0, `Query '${query}' returned no results`);
    const top2 = results.slice(0, 2).map((r) => r.id);
    assert.ok(
      top2.includes(expectedTopId),
      `Query '${query}' expected '${expectedTopId}' in top 2, got [${top2.join(", ")}]`
    );
  }
});

test("search returns empty results for unrelated non-Roblox queries", () => {
  const negativeQueries = [
    "postgres sql migration",
    "docker compose nginx",
    "stripe webhook invoice"
  ];
  for (const query of negativeQueries) {
    const results = searchGuides(query);
    assert.equal(results.length, 0, `Unrelated query '${query}' should return [], got ${JSON.stringify(results)}`);
  }
});

test("retrieve supports single, multi-id, and >9.5KB temp file spill", () => {
  const { found, missing } = retrieveGuides(["luau,input-action-system"]);
  assert.equal(missing.length, 0);
  assert.deepEqual(
    found.map((g) => g.id),
    ["luau", "input-action-system"]
  );

  // Trigger temp-file spill with 5 guides via CLI
  const spillRes = spawnSync(
    process.execPath,
    [CLI_PATH, "retrieve", "luau,engine-core,networking-security,persistence,physics-animation"],
    { encoding: "utf8" }
  );
  assert.equal(spillRes.status, 0);
  const parsed = JSON.parse(spillRes.stdout);
  assert.ok(parsed.spilledToFile && fs.existsSync(parsed.spilledToFile), "Expected temp spill file to exist");
  assert.ok(parsed.bytes > 9500);
  fs.unlinkSync(parsed.spilledToFile);
});

test("legacy-scan detects true legacy patterns and avoids comment/string false positives", () => {
  const legacyReport = runLegacyScan(path.join(REPO_ROOT, "tests", "fixtures", "legacy-sample.luau"));
  const ruleIds = new Set(legacyReport.findings.map((f) => f.ruleId));

  const expectedRules = [
    "legacy-missing-strict",
    "legacy-wait-spawn-delay",
    "legacy-tick-global",
    "legacy-deprecated-globals",
    "legacy-while-wait-loop",
    "legacy-pairs-ipairs",
    "legacy-instance-new-parent",
    "legacy-body-movers",
    "legacy-ray-findpart",
    "legacy-findpath-async",
    "legacy-humanoid-load-animation",
    "legacy-collision-group-id",
    "legacy-runservice-stepped",
    "legacy-remote-invoke-client",
    "legacy-datastore-setasync",
    "legacy-profileservice",
    "legacy-prompt-product-purchase-finished",
    "legacy-chat-service",
    "legacy-context-action-service"
  ];

  for (const expected of expectedRules) {
    assert.ok(ruleIds.has(expected), `Expected legacy-scan to detect '${expected}'`);
  }

  // The engine spells this one with a capital L: FindPartsInRegion3WithWhiteList
  assert.equal(legacyReport.findings.filter((f) => f.ruleId === "legacy-ray-findpart").length, 2);

  // Every finding must carry keepWhen and dropWhen rubrics
  for (const f of legacyReport.findings) {
    assert.ok(f.keepWhen && f.keepWhen.length > 10, `Missing keepWhen on ${f.ruleId}`);
    assert.ok(f.dropWhen && f.dropWhen.length > 10, `Missing dropWhen on ${f.ruleId}`);
  }

  // Clean modern file with comment/string traps must yield 0 findings
  const cleanReport = runLegacyScan(path.join(REPO_ROOT, "tests", "fixtures", "clean-modern.luau"));
  assert.equal(
    cleanReport.findingCount,
    0,
    `Expected 0 false positives on clean-modern.luau, got: ${JSON.stringify(cleanReport.findings, null, 2)}`
  );

  // Generated Blink file must not trigger legacy-missing-strict
  const blinkReport = runLegacyScan(path.join(REPO_ROOT, "tests", "fixtures", "generated-blink.luau"));
  assert.equal(blinkReport.findingCount, 0, `Generated Blink file should have 0 findings`);

  // Directory scan on tests/fixtures must ignore Packages/vendor-legacy.luau
  const dirReport = runLegacyScan(path.join(REPO_ROOT, "tests", "fixtures"));
  assert.ok(
    !dirReport.findings.some((f) => f.file.includes("Packages/")),
    "legacy-scan must ignore Packages/ vendor directory"
  );

  // Same-line deduplication: ProfileService:LoadProfileAsync on line 43 should emit only 1 finding for that line
  const profileLine43Hits = legacyReport.findings.filter(
    (f) => f.ruleId === "legacy-profileservice" && f.line === 43
  );
  assert.equal(profileLine43Hits.length, 1, "Expected deduplicated 1 hit per (ruleId, line)");

  // CLI legacy-scan --json spills to temp file when output > 9.5 KB
  const scanCliRes = spawnSync(
    process.execPath,
    [CLI_PATH, "legacy-scan", path.join(REPO_ROOT, "tests", "fixtures"), "--json"],
    { encoding: "utf8" }
  );
  assert.equal(scanCliRes.status, 0);
  const scanPayload = JSON.parse(scanCliRes.stdout);
  assert.ok(scanPayload.spilledToFile && fs.existsSync(scanPayload.spilledToFile), "Expected legacy-scan spill file");
  const spilledJson = JSON.parse(fs.readFileSync(scanPayload.spilledToFile, "utf8"));
  assert.equal(spilledJson.scannedFiles, 4);
  fs.unlinkSync(scanPayload.spilledToFile);

  // Deprecated Rust Studio MCP config detection (rule #20)
  const mcpReport = runLegacyScan(path.join(REPO_ROOT, "tests", "fixtures", "mcp-legacy.json"));
  assert.ok(mcpReport.findings.some((f) => f.ruleId === "legacy-studio-rust-mcp"));
});

test("legacy-scan handles indirect calls, interpolated strings, and trailing comments", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrg-scan-"));
  const scan = (code) => {
    const file = path.join(dir, "sample.luau");
    fs.writeFileSync(file, `--!strict\n${code}\n`);
    return runLegacyScan(file).findings.map((f) => f.ruleId);
  };
  try {
    const detected = [
      ['game:GetService("ContextActionService"):BindAction("x", f, false)', "legacy-context-action-service"],
      ["CAS:BindActionAtPriority(n, f, false, 1)", "legacy-context-action-service"],
      ['game:GetService("Chat"):Chat(part, "oi")', "legacy-chat-service"],
      ["Chat:Chat(part, text)", "legacy-chat-service"],
      ['ReplicatedStorage:WaitForChild("DefaultChatSystemChatEvents")', "legacy-chat-service"],
      ["hum:LoadAnimation(a)", "legacy-humanoid-load-animation"],
      ["character.Humanoid:LoadAnimation(a)", "legacy-humanoid-load-animation"],
      ['character:WaitForChild("Humanoid", 5):LoadAnimation(a)', "legacy-humanoid-load-animation"],
      ["animationController:LoadAnimation(a)", "legacy-humanoid-load-animation"],
      ["local s = `x {wait(1)} y`", "legacy-wait-spawn-delay"],
      ["local s = `a {f({ b = `{tick()}` })} c`", "legacy-tick-global"],
      ["model:SetPrimaryPartCFrame(cf)", "legacy-set-primary-part-cframe"],
      ["model:MakeJoints()", "legacy-make-joints"],
      ["rootPart.Velocity = v", "legacy-part-velocity"],
      ["local r = character.HumanoidRootPart.RotVelocity", "legacy-part-velocity"],
      ["local b = Instance.new('BodyGyro')", "legacy-body-movers"]
    ];
    for (const [code, ruleId] of detected) {
      assert.deepEqual(scan(code), [ruleId], code);
    }

    const clean = [
      'local z = 1 -- Instance.new("BodyGyro")',
      'local z = "a" --[[ Instance.new("BodyGyro") ]] .. "b"',
      "local z = [[ Instance.new(\"BodyGyro\") ]]",
      'print("use LegacyChatService or wait(1)")',
      "local s = `wait(1) \\{tick()} {name}`",
      "animator:LoadAnimation(a)",
      "humanoidAnimator:LoadAnimation(a)",
      'humanoid:FindFirstChildOfClass("Animator"):LoadAnimation(a)',
      "part.AssemblyLinearVelocity = v",
      "state.Velocity = v",
      "model:PivotTo(cf)"
    ];
    for (const code of clean) {
      assert.deepEqual(scan(code), [], code);
    }

    // --!strict is the default of this skill; weaker modes are reported, .config.luau is exempt.
    const strictHits = (name, code) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, code);
      const findings = runLegacyScan(file).findings;
      fs.rmSync(file);
      return findings.map((f) => `${f.ruleId}:${f.line}`);
    };
    assert.deepEqual(strictHits("a.luau", "--!strict\nreturn {}\n"), []);
    assert.deepEqual(strictHits("a.luau", "--!native\n--!strict\nreturn {}\n"), []);
    assert.deepEqual(strictHits("a.luau", "return {}\n"), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits("a.luau", "--!nocheck\nreturn {}\n"), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits("a.luau", "--!native\n--!nonstrict\nreturn {}\n"), ["legacy-missing-strict:2"]);
    const header = "-- Inventory\r\n-- Game X\r\n\r\n--[==[\r\n notes ]] \r\n]==]\r\n-- 2027\r\n";
    assert.deepEqual(strictHits("a.luau", `${header}--!strict\r\nreturn {}\r\n`), []);
    assert.deepEqual(strictHits("a.luau", `${header}--!nocheck\r\nreturn {}\r\n`), ["legacy-missing-strict:8"]);
    assert.deepEqual(strictHits("a.luau", "local a = 1\n--!strict\nreturn a\n"), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits("a.luau", "--[[\n--!strict\n]]\nreturn {}\n"), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits("a.luau", ""), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits("a.luau", "-- only a comment"), ["legacy-missing-strict:1"]);
    assert.deepEqual(strictHits(".config.luau", "return {}\n"), []);
    assert.deepEqual(strictHits("my.config.luau", "return {}\n"), ["legacy-missing-strict:1"]);

    // Claude Code worktrees are copies of the project.
    const copy = path.join(dir, ".claude", "worktrees", "copy");
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(copy, "a.luau"), "--!strict\nwait(1)\n");
    assert.equal(runLegacyScan(dir).findingCount, 0);
    assert.equal(runLegacyScan(copy).findingCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("search ignores generic words and finds game passes", () => {
  assert.deepEqual(searchGuides("teleport players between places"), []);
  for (const query of ["gamepass", "gamepasses"]) {
    assert.equal(searchGuides(query)[0]?.id, "marketplace-process-receipt", query);
  }
  assert.ok(searchGuides("save player data").length > 0);
});

test("search filters out irrelevant tail noise on focused queries", () => {
  const results = searchGuides("prevent item duping", { limit: 5 });
  const ids = results.map((r) => r.id);
  assert.equal(ids[0], "profilestore-session-locking");
  assert.ok(!ids.includes("ui"), `Expected 'ui' to be filtered out of 'prevent item duping', got [${ids.join(", ")}]`);
});

test("CLI runs cleanly from an external working directory with spaces in repo path", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "search", "dash constraint movement"], {
    cwd: os.tmpdir(),
    encoding: "utf8"
  });
  assert.equal(res.status, 0, `CLI failed from external cwd: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed[0].id, "constraint-movers");
});

test("embedded JSON blocks in guides (e.g. default.project.json) and plugin.json are valid", () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "plugin.json"), "utf8"));
  const allowedKeys = new Set([
    "name",
    "displayName",
    "description",
    "logo",
    "suggestedPrompts",
    "version",
    "author",
    "homepage",
    "repository",
    "disabled"
  ]);
  for (const key of Object.keys(plugin)) {
    assert.ok(allowedKeys.has(key), `Unexpected non-standard key in plugin.json: ${key}`);
  }

  const rojoGuide = fs.readFileSync(
    path.join(REPO_ROOT, "skills", "modern-roblox-guidance", "guides", "workflow", "rojo-studio-mcp.md"),
    "utf8"
  );
  const jsonMatch = rojoGuide.match(/```json\r?\n([\s\S]*?)```/);
  assert.ok(jsonMatch, "Expected JSON block in rojo-studio-mcp.md");
  const projectJson = JSON.parse(jsonMatch[1]);
  assert.equal(projectJson.tree.Workspace.$ignoreUnknownInstances, true);
});

test("CLI --version and legacy-scan --fail-on-findings behave as documented", () => {
  for (const flag of ["--version", "-v"]) {
    const verRes = spawnSync(process.execPath, [CLI_PATH, flag], { encoding: "utf8" });
    assert.equal(verRes.status, 0);
    assert.equal(verRes.stdout.trim(), "1.1.5");
  }

  const failRes = spawnSync(
    process.execPath,
    [CLI_PATH, "legacy-scan", path.join(REPO_ROOT, "tests", "fixtures", "legacy-sample.luau"), "--json", "--inline", "--fail-on-findings"],
    { encoding: "utf8" }
  );
  assert.equal(failRes.status, 1, "Expected exit code 1 when --fail-on-findings sees legacy patterns");
  const failJson = JSON.parse(failRes.stdout);
  assert.ok(failJson.findingCount > 0);

  const cleanRes = spawnSync(
    process.execPath,
    [CLI_PATH, "legacy-scan", path.join(REPO_ROOT, "tests", "fixtures", "clean-modern.luau"), "--json", "--fail-on-findings"],
    { encoding: "utf8" }
  );
  assert.equal(cleanRes.status, 0, "Expected exit code 0 when --fail-on-findings sees 0 findings");
});

test("canonical alias resolution works cleanly without catalog duplication", () => {
  const guides = loadAllGuides();
  assert.equal(guides.length, 29);

  // Search by canonical phrase or legacy alias returns server-authority once
  const aliasSearch = searchGuides("server-authority-beta", { limit: 5 });
  assert.equal(aliasSearch[0].id, "server-authority");
  assert.equal(
    aliasSearch.filter((g) => g.id === "server-authority").length,
    1,
    "Alias matching must never duplicate guide results"
  );

  // retrieveGuides resolves both bare alias and category/alias cleanly
  const direct = retrieveGuides(["server-authority-beta"]);
  assert.equal(direct.missing.length, 0);
  assert.equal(direct.found.length, 1);
  assert.equal(direct.found[0].id, "server-authority");
  assert.deepEqual(direct.deprecatedAliases, [
    { alias: "server-authority-beta", canonicalId: "server-authority" }
  ]);

  const deduped = retrieveGuides(["networking/server-authority-beta", "server-authority"]);
  assert.equal(deduped.found.length, 1);
  assert.equal(deduped.found[0].id, "server-authority");

  // End-to-end CLI invocation emits deprecation warning to stderr, clean output to stdout, exit code 0
  const cliRes = spawnSync(process.execPath, [CLI_PATH, "retrieve", "server-authority-beta", "--inline"], {
    encoding: "utf8"
  });
  assert.equal(cliRes.status, 0);
  assert.match(cliRes.stderr, /\[deprecated\].*'server-authority-beta'.*'server-authority'.*v1\.3\.0/);
  assert.match(cliRes.stdout, /^<!-- guide: networking\/server-authority \| maturity: live -->/);
});

test("all 29 guides pass freshness SLA, last-verified schema, and maturity coherence lint", () => {
  const guides = loadAllGuides();
  // Pin reference clock in unit tests so PR CI stays time-invariant; validate:freshness uses wall clock.
  const report = checkGuideFreshness(guides, { now: new Date("2027-01-01T00:00:00Z") });
  assert.ok(report.ok, `Freshness/coherence errors:\n${report.errors.join("\n")}`);

  // Regression guard: ensure live guides with historical 'Client Beta graduated' prose do not false-positive,
  // while stale beta policy phrases, bold **Status:** `beta`, unknown maturities, and SLA boundaries DO fail.
  const syntheticLiveGraduated = {
    id: "example-live",
    aliases: [],
    maturity: "live",
    lastVerified: "2026-12-15",
    body: "- **Status:** `live` (Client Beta graduated to live publishing)."
  };
  const okSynth = checkGuideFreshness([syntheticLiveGraduated], { now: new Date("2026-12-15T00:00:00Z") });
  assert.ok(okSynth.ok, `Expected historical phrase not to trigger false positive: ${okSynth.errors.join(", ")}`);

  const badBetaId = { ...syntheticLiveGraduated, id: "example-beta" };
  const badBetaProse = {
    ...syntheticLiveGraduated,
    body: "- **Status:** `live` (requires beta opt-in in Studio)."
  };
  const badBoldBetaStatus = {
    ...syntheticLiveGraduated,
    body: "- **Status:** `beta` (preview feature)."
  };
  const badMaturity = { ...syntheticLiveGraduated, maturity: "preview" };
  const badCalendarDate = { ...syntheticLiveGraduated, lastVerified: "2026-02-30" };
  const futureMinus2 = { ...syntheticLiveGraduated, lastVerified: "2026-12-17" };
  const futureMinus1Slack = { ...syntheticLiveGraduated, lastVerified: "2026-12-16" };
  const boundaryLive180 = {
    ...syntheticLiveGraduated,
    lastVerified: "2026-06-18"
  };
  const boundaryBeta60 = {
    id: "preview-thing",
    aliases: [],
    maturity: "beta",
    lastVerified: "2026-10-16",
    body: "- **Status:** `beta`."
  };
  const duplicateAliasA = { ...syntheticLiveGraduated, id: "a", aliases: ["shared-alias"] };
  const duplicateAliasB = { ...syntheticLiveGraduated, id: "b", aliases: ["shared-alias"] };
  const collidingAlias = { ...syntheticLiveGraduated, id: "b", aliases: ["example-live"] };

  assert.equal(checkGuideFreshness([badBetaId], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([badBetaProse], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([badBoldBetaStatus], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([badMaturity], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([badCalendarDate], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([futureMinus2], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([futureMinus1Slack], { now: new Date("2026-12-15T00:00:00Z") }).ok, true);
  assert.equal(checkGuideFreshness([boundaryLive180], { now: new Date("2026-12-15T00:00:00Z") }).ok, true);
  assert.equal(checkGuideFreshness([boundaryLive180], { now: new Date("2026-12-16T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([boundaryBeta60], { now: new Date("2026-12-15T00:00:00Z") }).ok, true);
  assert.equal(checkGuideFreshness([boundaryBeta60], { now: new Date("2026-12-16T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([duplicateAliasA, duplicateAliasB], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);
  assert.equal(checkGuideFreshness([syntheticLiveGraduated, collidingAlias], { now: new Date("2026-12-15T00:00:00Z") }).ok, false);

  const freshnessScript = path.join(REPO_ROOT, "scripts", "validate", "check-freshness.mjs");
  const okCli = spawnSync(process.execPath, [freshnessScript, "--now=2027-01-01"], { encoding: "utf8" });
  assert.equal(okCli.status, 0);
  const expiredCli = spawnSync(process.execPath, [freshnessScript, "--now=2099-01-01"], { encoding: "utf8" });
  assert.equal(expiredCli.status, 1);
});

test("YAML inline arrays, CLI error exit codes, strict flags, list, and alias spill work as contracted", () => {
  const { meta } = parseFrontmatter('---\nname: sample\naliases: ["old-a", "old-b"]\ntags: [one, two]\n---\nBody');
  assert.deepEqual(meta.aliases, ["old-a", "old-b"]);
  assert.deepEqual(meta.tags, ["one", "two"]);

  // Bare 'beta' must not match live server-authority solely via deprecated alias suffix
  assert.equal(searchGuides("beta").some((r) => r.id === "server-authority"), false);
  assert.equal(searchGuides("server authority beta")[0].id, "server-authority");

  // Canonical-then-alias order deduplicates without dropping deprecation notice
  const canonFirst = retrieveGuides(["server-authority", "server-authority-beta"]);
  assert.equal(canonFirst.found.length, 1);
  assert.equal(canonFirst.found[0].id, "server-authority");
  assert.deepEqual(canonFirst.deprecatedAliases, [
    { alias: "server-authority-beta", canonicalId: "server-authority" }
  ]);

  // Partial missing IDs must exit 1 and emit both deprecation + unknown errors
  const partialRes = spawnSync(process.execPath, [CLI_PATH, "retrieve", "server-authority-beta,nonexistent", "--inline"], {
    encoding: "utf8"
  });
  assert.equal(partialRes.status, 1);
  assert.match(partialRes.stderr, /\[deprecated\]/);
  assert.match(partialRes.stderr, /Unknown guide id\(s\): nonexistent/);

  // Spill >9.5 KB via alias returns valid JSON spill envelope on stdout and deprecation warning on stderr
  const aliasSpill = spawnSync(
    process.execPath,
    [CLI_PATH, "retrieve", "server-authority-beta,luau,engine-core,networking-security"],
    { encoding: "utf8" }
  );
  assert.equal(aliasSpill.status, 0);
  assert.match(aliasSpill.stderr, /\[deprecated\]/);
  const spillJson = JSON.parse(aliasSpill.stdout);
  assert.ok(spillJson.spilledToFile && fs.existsSync(spillJson.spilledToFile));
  assert.ok(spillJson.guides.includes("server-authority"));
  fs.unlinkSync(spillJson.spilledToFile);

  // Strict flag validation & list subcommand
  for (const badArgs of [
    ["search", "--limit", "0", "luau"],
    ["search", "--limit", "-1", "luau"],
    ["search", "--unknown", "luau"],
    ["retrieve", "-v", "luau"],
    ["list", "-c"],
    ["list", "--bogus"]
  ]) {
    const r = spawnSync(process.execPath, [CLI_PATH, ...badArgs], { encoding: "utf8" });
    assert.equal(r.status, 1, `Expected exit 1 for CLI args [${badArgs.join(" ")}]`);
  }

  const listNet = spawnSync(process.execPath, [CLI_PATH, "list", "-c", "networking"], { encoding: "utf8" });
  assert.equal(listNet.status, 0);
  assert.deepEqual(
    JSON.parse(listNet.stdout).map((g) => g.id),
    ["blink-and-bytenet", "networking-security", "server-authority"]
  );
});
