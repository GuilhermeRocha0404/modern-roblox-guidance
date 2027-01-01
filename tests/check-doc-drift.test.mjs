import test from "node:test";
import assert from "node:assert/strict";
import {
  apiToPageName,
  deprecationFor,
  fetchWithRetry,
  latestChange,
  mapLimit,
  parseDeprecations,
  recommendedApis
} from "../scripts/validate/check-doc-drift.mjs";

// Replaces the network: routes maps a URL fragment to a JSON value or text; anything else is a 404.
async function withFetch(routes, fn) {
  const original = globalThis.fetch;
  const originalToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "test-token";
  globalThis.fetch = async (url) => {
    const key = Object.keys(routes).find((fragment) => decodeURIComponent(String(url)).includes(fragment));
    if (key === undefined) return new Response("", { status: 404 });
    const value = routes[key];
    if (typeof value === "number") return new Response("", { status: value });
    return new Response(typeof value === "string" ? value : JSON.stringify(value), { status: 200 });
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
  }
}

const PAGE = `name: OldPart
type: class
inherits:
  - OldBase
tags: []
deprecation_message: ''
properties:
  - name: OldPart.Speed
    tags:
      - Deprecated
    deprecation_message: |
      Use \`Fast\` instead.

      It is better.
    security: None
  - name: OldPart.Fine
    tags: []
    deprecation_message: ''
methods:
  - name: OldPart:Tagged
    tags:
      - Yields
      - Deprecated
    deprecation_message: ''
`;

test("apiToPageName maps classes, members, and enums to reference pages", () => {
  assert.equal(apiToPageName("Workspace.Raycast").name, "Workspace");
  assert.deepEqual(apiToPageName("Enum.KeyCode.E"), { name: "KeyCode", kinds: ["enums"] });
});

test("parseDeprecations reads page and member notices, with CRLF too", () => {
  for (const yaml of [PAGE, PAGE.replace(/\n/g, "\r\n")]) {
    const page = parseDeprecations(yaml);
    assert.equal(page.message, null);
    assert.deepEqual(page.inherits, ["OldBase"]);
    assert.match(page.members.get("Speed"), /^Use `Fast` instead\..*It is better\.$/);
    assert.equal(page.members.get("Tagged"), "tagged Deprecated");
    assert.ok(!page.members.has("Fine"));
  }
  assert.equal(parseDeprecations("name: X\ntags:\n  - Deprecated\ndeprecation_message: ''\n").message, "tagged Deprecated");
  assert.equal(parseDeprecations("name: X\ntags: []\ndeprecation_message: Use Y.\n").message, "Use Y.");
});

test("recommendedApis keeps recommendations and skips legacy mentions and sources", () => {
  const classNames = new Set(["Good", "Listed", "Bad", "Old", "Linked", "Gone", "Service", "LegacyService", "After"]);
  const body = [
    "Use `Good.Member` and `Enum.KeyCode.E`.",
    "Never use `Bad.Member`.",
    "If the old mover used torque, as in `Old`, combine constraints.",
    "- [ ] Zero `Gone` instances anywhere.",
    "| Need | Modern | Legacy |",
    "| :--- | :--- | :--- |",
    "| x | `Good:Call()` | `Bad` |",
    "```luau",
    'local s = game:GetService("Service")',
    "```",
    "```luau legacy",
    'local s = game:GetService("LegacyService")',
    "```",
    "## Sources",
    "- [`Linked`](https://example.com)",
    "## Notes",
    "`After` counts again."
  ].join("\n");
  const apis = recommendedApis({ robloxApis: ["Listed"], body }, classNames);
  assert.deepEqual(apis.sort(), ["After", "Enum.KeyCode.E", "Good.Call", "Good.Member", "Listed", "Service"]);
});

test("deprecationFor finds notices on the page, the member, and the superclass", async () => {
  const routes = {
    "/classes/OldPart.yaml": PAGE,
    "/classes/OldBase.yaml": "name: OldBase\ninherits: []\nproperties:\n  - name: OldBase.Inherited\n    deprecation_message: Gone.\n",
    "/classes/OldThing.yaml": "name: OldThing\ntags:\n  - Deprecated\ndeprecation_message: ''\n"
  };
  await withFetch(routes, async () => {
    assert.match((await deprecationFor("OldPart.Speed")).message, /Use `Fast`/);
    assert.deepEqual(await deprecationFor("OldPart.Inherited"), { api: "OldPart.Inherited", message: "Gone." });
    assert.equal((await deprecationFor("OldThing.Anything")).api, "OldThing");
    assert.equal(await deprecationFor("OldPart.Fine"), null);
    assert.equal(await deprecationFor("OldPart"), null);
    assert.equal(await deprecationFor("DoesNotExist.Member"), null);
  });
});

test("latestChange tells changed, unchanged, and missing pages apart", async () => {
  const commit = { sha: "abc", commit: { committer: { date: "2027-01-02T10:00:00Z" }, message: "update docs\n\nbody" } };
  const since = "2027-01-01T00:00:00Z";
  await withFetch({ "classes/Changed.yaml": [commit] }, async () => {
    const change = await latestChange(["classes"], "Changed", since);
    assert.equal(change.count, 1);
    assert.equal(change.newest, "2027-01-02");
    assert.equal(change.subject, "update docs");
  });
  // No commit since the date, but the file has history.
  await withFetch({ [`classes/Same.yaml&since=${since}`]: [], "classes/Same.yaml&per_page=1": [commit] }, async () => {
    assert.equal((await latestChange(["classes"], "Same", since)).count, 0);
  });
  await withFetch({ "commits?path=": [] }, async () => {
    assert.equal(await latestChange(["classes", "enums"], "Missing", since), null);
  });
  await withFetch({ "commits?path=": 403 }, async () => {
    await assert.rejects(latestChange(["classes"], "Limited", since), /rate limit/);
  });
});

test("fetchWithRetry recovers from dropped connections and server errors, and gives up in the end", async () => {
  const original = globalThis.fetch;
  const run = async (steps) => {
    let calls = 0;
    globalThis.fetch = async () => {
      const step = steps[Math.min(calls++, steps.length - 1)];
      if (step === "drop") throw new TypeError("fetch failed");
      return new Response("", { status: step });
    };
    const result = await fetchWithRetry("https://example.com", {}, { attempts: 3, delayMs: 1 }).then(
      (res) => res.status,
      (err) => err.message
    );
    return [result, calls];
  };
  try {
    assert.deepEqual(await run(["drop", 502, 200]), [200, 3]);
    assert.deepEqual(await run([404]), [404, 1]);
    assert.deepEqual(await run([403]), [403, 1]);
    assert.deepEqual(await run([503]), [503, 3]);
    const [message, calls] = await run(["drop"]);
    assert.match(message, /fetch failed after 3 attempts/);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test("mapLimit keeps the order and never exceeds the limit", async () => {
  let running = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, n));
    running--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
  assert.deepEqual(await mapLimit([], 2, async () => 1), []);
});
