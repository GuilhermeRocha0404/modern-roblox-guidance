// Deterministic legacy scanner rules + Luau comment/string masker.
// Zero external dependencies.

/**
 * Masks Luau comments (-- and --[=[...]=]) and string literals ("...", '...', `...`, [=[...]=])
 * with spaces while preserving newline positions 1:1 so regex scans never false-positive
 * on comments or string contents and always report exact line/column numbers.
 * Expressions inside interpolated strings (`{wait()}`) are code and stay visible.
 * With keepStrings, only comments are masked.
 */
export function maskLuauNonCode(source, { keepStrings = false } = {}) {
  const len = source.length;
  const out = source.split("");

  const blank = (from, to, isString) => {
    if (isString && keepStrings) return;
    for (let k = from; k < to && k < len; k++) {
      if (out[k] !== "\n") out[k] = " ";
    }
  };

  // Returns the end index of the long bracket that opens at pos, or -1 when there is none.
  const longBracketEnd = (pos) => {
    if (source[pos] !== "[") return -1;
    let j = pos + 1;
    while (source[j] === "=") j++;
    if (source[j] !== "[") return -1;
    const closeToken = "]" + "=".repeat(j - pos - 1) + "]";
    const close = source.indexOf(closeToken, j + 1);
    return close === -1 ? len : close + closeToken.length;
  };

  // Scans code from i. Inside an interpolated string, stops at the "}" that closes the expression.
  const scanCode = (i, insideInterpolation) => {
    let depth = 0;
    while (i < len) {
      const ch = source[i];
      if (ch === "-" && source[i + 1] === "-") {
        let end = longBracketEnd(i + 2);
        if (end === -1) {
          end = source.indexOf("\n", i);
          if (end === -1) end = len;
        }
        blank(i, end, false);
        i = end;
      } else if (ch === "[" && longBracketEnd(i) !== -1) {
        const end = longBracketEnd(i);
        blank(i, end, true);
        i = end;
      } else if (ch === '"' || ch === "'") {
        let end = i + 1;
        while (end < len && source[end] !== ch) end += source[end] === "\\" ? 2 : 1;
        blank(i, end + 1, true);
        i = end + 1;
      } else if (ch === "`") {
        i = scanInterpolatedString(i);
      } else {
        if (ch === "{") depth++;
        else if (ch === "}") {
          if (insideInterpolation && depth === 0) return i;
          depth--;
        }
        i++;
      }
    }
    return len;
  };

  const scanInterpolatedString = (start) => {
    let i = start + 1;
    let textStart = start;
    while (i < len && source[i] !== "`") {
      if (source[i] === "\\") {
        i += 2;
      } else if (source[i] === "{") {
        blank(textStart, i + 1, true);
        i = scanCode(i + 1, true);
        textStart = i;
        i++;
      } else {
        i++;
      }
    }
    blank(textStart, i + 1, true);
    return i + 1;
  };

  scanCode(0, false);
  return out.join("");
}

// Comments before the first line of code, the only place where Luau reads directives such as --!strict.
function readHeaderComments(source) {
  const comments = [];
  let pos = 0;
  while (true) {
    pos += source.slice(pos).match(/^\s*/)[0].length;
    if (!source.startsWith("--", pos)) return comments;
    const long = source.slice(pos).match(/^--\[(=*)\[/);
    const closeToken = long ? `]${long[1]}]` : "\n";
    const close = source.indexOf(closeToken, pos);
    const end = close === -1 ? source.length : close + closeToken.length;
    comments.push({ text: source.slice(pos, end), line: source.slice(0, pos).split("\n").length });
    pos = end;
  }
}

export const LEGACY_RULES = [
  {
    ruleId: "legacy-wait-spawn-delay",
    guideId: "luau",
    severity: "high",
    fileScope: "luau",
    pattern: /(?<![.\w:])\b(wait|spawn|delay)\s*\(/g,
    message: "Legacy global scheduler call ($1). Use task.wait / task.spawn / task.delay instead.",
    keepWhen: "Used for yielding, spawning, or scheduling Luau threads in Roblox gameplay or system scripts.",
    dropWhen: "Defined as a local helper function or inside a legacy compatibility shim/vendor package."
  },
  {
    ruleId: "legacy-tick-global",
    guideId: "luau",
    severity: "medium",
    fileScope: "luau",
    pattern: /(?<![.\w:])\btick\s*\(\s*\)/g,
    message: "tick() reads the device clock and can differ across time zones and operating systems. Use os.clock() for deltas/profiling, workspace:GetServerTimeNow() for timestamps synced with the server, or DateTime.now() for wall time from the device clock.",
    keepWhen: "Measuring elapsed durations, cooldowns, or server-client timestamps.",
    dropWhen: "Calling a local variable/method named tick or maintaining a legacy DataStore key format that explicitly requires old epoch math."
  },
  {
    ruleId: "legacy-deprecated-globals",
    guideId: "luau",
    severity: "high",
    fileScope: "luau",
    pattern: /(?<![.\w:])\b(ypcall|elapsedTime|LoadLibrary)\s*\(/g,
    message: "Deprecated Roblox global ($1). Replace ypcall with pcall, elapsedTime with os.clock/time, and remove LoadLibrary.",
    keepWhen: "Appears in any active game script.",
    dropWhen: "Explicitly guarded inside an archival migration or compatibility test fixture."
  },
  {
    ruleId: "legacy-while-wait-loop",
    guideId: "luau",
    severity: "medium",
    fileScope: "luau",
    pattern: /\bwhile\s+(?:task\.)?wait\s*\([^)]*\)\s+do\b/g,
    message: "Avoid 'while wait() do' loops. Use event-driven connections, RunService phases, or explicit 'while condition do task.wait(n) end'.",
    keepWhen: "Polling state repeatedly on a timer when an event or RunService phase is cleaner, or relying on wait()'s truthy return value.",
    dropWhen: "Short throwaway studio debug command not shipped in game scripts."
  },
  {
    ruleId: "legacy-pairs-ipairs",
    guideId: "luau",
    severity: "low",
    fileScope: "luau",
    pattern: /\bfor\b[^=\n]+?\bin\s+(?:i?pairs)\s*\(/g,
    message: "Unneeded pairs()/ipairs() iteration (neither is deprecated). Prefer Luau generalized iteration: 'for k, v in tbl do'.",
    keepWhen: "Iterating over standard arrays or dictionaries in modern Luau.",
    dropWhen: "Code that must also run on vanilla Lua, or ipairs() that intentionally stops at the first nil or iterates only the array part of a mixed table."
  },
  {
    ruleId: "legacy-missing-strict",
    guideId: "luau",
    severity: "low",
    fileScope: "luau-file-check",
    checkFile(rawSource, filePath) {
      if (!filePath.endsWith(".luau")) return [];
      // Require-alias configuration, not a gameplay module.
      if (/(?:^|[\\/])\.config\.luau$/.test(filePath)) return [];
      const header = readHeaderComments(rawSource);
      if (header.some((comment) => /Generated by Blink/i.test(comment.text))) return [];
      if (header.some((comment) => /^--!\s*strict\b/.test(comment.text))) return [];
      const weak = header.find((comment) => /^--!\s*(nonstrict|nocheck)\b/.test(comment.text));
      const mode = weak ? weak.text.match(/^--!\s*(nonstrict|nocheck)\b/)[1] : null;
      const line = weak ? weak.line : 1;
      return [
        {
          line,
          column: 1,
          snippet: rawSource.split(/\r?\n/)[line - 1]?.slice(0, 100) || "",
          message: mode
            ? `File uses '--!${mode}', which hides type errors that '--!strict' reports. Switch to '--!strict' and fix them.`
            : "Missing '--!strict' type-checking directive at the top of .luau file."
        }
      ];
    },
    keepWhen: "First-party .luau source file authored for the project.",
    dropWhen: "Auto-generated code (e.g., Blink output), third-party vendor module, or a file whose weaker mode has a documented reason."
  },
  {
    ruleId: "legacy-instance-new-parent",
    guideId: "engine-core",
    severity: "medium",
    fileScope: "luau-raw-check",
    checkFile(rawSource, _filePath, maskedSource) {
      const results = [];
      const re = /\bInstance\.new\s*\(/g;
      let m;
      while ((m = re.exec(maskedSource)) !== null) {
        const start = m.index + m[0].length;
        let depth = 1;
        let hasTopLevelComma = false;
        for (let i = start; i < maskedSource.length && depth > 0; i++) {
          const c = maskedSource[i];
          if (c === "(") depth++;
          else if (c === ")") depth--;
          else if (c === "," && depth === 1) {
            hasTopLevelComma = true;
            break;
          }
        }
        if (hasTopLevelComma) {
          const before = rawSource.slice(0, m.index);
          const lines = before.split(/\r?\n/);
          const line = lines.length;
          const column = lines[lines.length - 1].length + 1;
          const snippet = rawSource.split(/\r?\n/)[line - 1]?.trim().slice(0, 120) || "";
          results.push({
            line,
            column,
            snippet,
            message: "Avoid the 2-argument Instance.new(className, parent) overload. Set all properties first, then assign .Parent last."
          });
        }
      }
      return results;
    },
    keepWhen: "Creating an Instance and then configuring its properties after parenting.",
    dropWhen: "Zero properties are modified on the created Instance and immediate parenting is intentional (still prefer setting .Parent explicitly)."
  },
  {
    ruleId: "legacy-runservice-stepped",
    guideId: "engine-core",
    severity: "medium",
    fileScope: "luau",
    pattern: /\.(RenderStepped|Stepped)\b/g,
    message: "Legacy RunService event ($1). Prefer PreRender (for RenderStepped) and PreSimulation (for Stepped).",
    keepWhen: "Connected directly to RunService in modern gameplay, camera, or physics systems.",
    dropWhen: "Property on a custom user signal unrelated to RunService, or vendored third-party library."
  },
  {
    ruleId: "legacy-body-movers",
    guideId: "constraint-movers",
    severity: "high",
    fileScope: "luau-with-strings",
    pattern: /Instance\.new\s*\(\s*["'](BodyVelocity|BodyPosition|BodyGyro|BodyForce|BodyThrust|BodyAngularVelocity|RocketPropulsion)["']/g,
    message: "Deprecated legacy BodyMover ($1). Use Constraint Movers (LinearVelocity, AlignPosition, AlignOrientation, VectorForce, AngularVelocity).",
    keepWhen: "Spawning physics movers for movement, dashes, projectiles, or hovering.",
    dropWhen: "Defensive cleanup script scanning legacy maps to destroy old BodyMover instances."
  },
  {
    ruleId: "legacy-ray-findpart",
    guideId: "spatial-queries-shapecast",
    severity: "high",
    fileScope: "luau",
    pattern: /:(?:FindPartOnRay(?:WithIgnoreList|WithWhitelist)?|FindPartsInRegion3(?:WithIgnoreList|WithWhiteList)?)\s*\(/g,
    message: "Deprecated ray/region spatial query. Use Workspace:Raycast(), Blockcast(), Spherecast(), Shapecast(), or GetPartBoundsInBox() with RaycastParams/OverlapParams.",
    keepWhen: "Performing hitscan, ground checks, line-of-sight, or volume overlap queries.",
    dropWhen: "Explicitly guarded fallback wrapper for legacy third-party module."
  },
  {
    ruleId: "legacy-findpath-async",
    guideId: "pathfinding-navigation",
    severity: "high",
    fileScope: "luau",
    pattern: /:(?:FindPathAsync|ComputeRawPathAsync|ComputeSmoothPathAsync)\s*\(/g,
    message: "Deprecated or superseded PathfindingService method. Use PathfindingService:CreatePath(agentParams) followed by path:ComputeAsync(start, goal).",
    keepWhen: "Computing NPC navigation paths.",
    dropWhen: "Only inside an automated migration/compatibility test fixture."
  },
  {
    ruleId: "legacy-humanoid-load-animation",
    guideId: "physics-animation",
    severity: "high",
    fileScope: "luau-with-strings",
    pattern: /(?:\b(?!\w*[aA]nimator)(?:[hH]um|\w*[hH]umanoid|\w*[aA]nimationController)\w*|(?:FindFirstChildOfClass|FindFirstChildWhichIsA|FindFirstChild|WaitForChild)\s*\(\s*["'](?:Humanoid|AnimationController)["'][^()]*\))\s*:\s*LoadAnimation\s*\(/g,
    message: "Deprecated LoadAnimation() on a Humanoid or AnimationController. Load tracks through its Animator, for example humanoid:FindFirstChildOfClass('Animator'):LoadAnimation(animation) instead.",
    keepWhen: "Playing animations on player or NPC rigs.",
    dropWhen: "Explicit fallback only after checking that Animator is absent (prefer creating Animator instead)."
  },
  {
    ruleId: "legacy-set-primary-part-cframe",
    guideId: "physics-animation",
    severity: "medium",
    fileScope: "luau",
    pattern: /:SetPrimaryPartCFrame\s*\(/g,
    message: "Deprecated Model:SetPrimaryPartCFrame(). Use Model:PivotTo(cframe), which does not accumulate floating-point drift.",
    keepWhen: "Moving or teleporting a Model.",
    dropWhen: "Vendored third-party code that is not maintained in this project."
  },
  {
    ruleId: "legacy-make-joints",
    guideId: "modular-kits-and-attachments",
    severity: "medium",
    fileScope: "luau",
    pattern: /:MakeJoints\s*\(/g,
    message: "Deprecated surface-based joining (MakeJoints). Use WeldConstraint for rigid parts or HingeConstraint for hinges.",
    keepWhen: "Joining parts or models from code.",
    dropWhen: "A custom method with the same name on an object that is not a BasePart, Model, or Workspace."
  },
  {
    ruleId: "legacy-part-velocity",
    guideId: "physics-animation",
    severity: "medium",
    fileScope: "luau",
    pattern: /\b\w*(?:[pP]art|[rR]oot|HRP|hrp|[hH]andle)\.(Velocity|RotVelocity)\b/g,
    message: "Deprecated BasePart.$1. Use AssemblyLinearVelocity (for Velocity) or AssemblyAngularVelocity (for RotVelocity).",
    keepWhen: "Reading or setting the velocity of a BasePart.",
    dropWhen: "The object is a custom table, or an instance with its own Velocity property such as BodyVelocity."
  },
  {
    ruleId: "legacy-collision-group-id",
    guideId: "physics-animation",
    severity: "high",
    fileScope: "luau",
    pattern: /(?::(?:CreateCollisionGroup|SetPartCollisionGroup|GetCollisionGroupId)\s*\(|\.CollisionGroupId\b)/g,
    message: "Deprecated collision group API. Use workspace:RegisterCollisionGroup(name) and BasePart.CollisionGroup = name.",
    keepWhen: "Configuring physics collision filtering.",
    dropWhen: "One-off migration tool converting an older Roblox place file."
  },
  {
    ruleId: "legacy-remote-invoke-client",
    guideId: "networking-security",
    severity: "high",
    fileScope: "luau",
    pattern: /:InvokeClient\s*\(/g,
    message: "Dangerous RemoteFunction:InvokeClient() call. A malicious or disconnecting client can yield or error the server thread indefinitely.",
    keepWhen: "Server requesting data or confirmation from a client.",
    dropWhen: "The project knowingly accepts the risk, and the call runs in its own thread with errors handled, so a client that never replies blocks nothing else. Otherwise use server-authoritative state or two RemoteEvents with a server-side timeout."
  },
  {
    ruleId: "legacy-datastore-setasync",
    guideId: "persistence",
    severity: "medium",
    fileScope: "luau",
    pattern: /:SetAsync\s*\(/g,
    message: "Potential data-overwrite risk with :SetAsync(). For mutable player/session data use :UpdateAsync() or ProfileStore session locking.",
    keepWhen: "Saving mutable player profiles, inventories, currencies, or shared counters to DataStoreService.",
    dropWhen: "Writing immutable snapshot keys, MemoryStoreService ephemeral cache entries, or write-once audit logs."
  },
  {
    ruleId: "legacy-profileservice",
    guideId: "profilestore-session-locking",
    severity: "medium",
    fileScope: "luau",
    pattern: /\b(?:ProfileService|:(?:LoadProfileAsync|ListenToRelease)\s*\()/g,
    message: "Legacy ProfileService API detected. New projects should use MadStudioRoblox/ProfileStore (StartSessionAsync / EndSession / OnSessionEnd).",
    keepWhen: "Starting a new game or refactoring persistence architecture.",
    dropWhen: "Live production game with active player data that has not yet scheduled a ProfileService-to-ProfileStore migration."
  },
  {
    ruleId: "legacy-prompt-product-purchase-finished",
    guideId: "marketplace-process-receipt",
    severity: "high",
    fileScope: "luau",
    pattern: /\.PromptProductPurchaseFinished\b/g,
    message: "PromptProductPurchaseFinished only says the purchase prompt closed; do not use it to grant Developer Products. Grant them exclusively inside MarketplaceService.ProcessReceipt.",
    keepWhen: "Granting Robux Developer Product rewards or handling server monetization logic.",
    dropWhen: "Strictly non-authoritative client UI feedback (e.g., closing a loading spinner) where rewards are still granted exclusively in ProcessReceipt."
  },
  {
    ruleId: "legacy-chat-service",
    guideId: "ui",
    severity: "high",
    fileScope: "luau-with-strings",
    pattern: /\b(?:LegacyChatService|DefaultChatSystemChatEvents)\b|(?:FindFirstChild|WaitForChild)\s*\(\s*["']DefaultChatSystemChatEvents["']|(?:\b\w*[cC]hat(?:Service)?|GetService\s*\(\s*["']Chat["']\s*\))\s*:\s*Chat\s*\(/g,
    message: "Deprecated legacy chat API. Use TextChatService (TextChannel, TextSource, DisplayBubble) instead.",
    keepWhen: "Any active Roblox experience (the legacy chat system is deprecated and Roblox auto-migrates experiences to TextChatService).",
    dropWhen: "Historical documentation or test fixture verifying legacy detection."
  },
  {
    ruleId: "legacy-context-action-service",
    guideId: "input-action-system",
    severity: "low",
    fileScope: "luau",
    pattern: /(?:\bContextActionService\s*)?:\s*BindAction(?:AtPriority)?\s*\(/g,
    message: "Legacy ContextActionService:BindAction detected. Consider Roblox's Input Action System (InputContext, InputAction, InputBinding) for new cross-platform controls.",
    keepWhen: "Building new gameplay control schemes in modern Roblox places.",
    dropWhen: "Maintaining a legacy place that has not migrated to Input Action System yet, overriding a single core default action temporarily, or calling a custom method with the same name."
  },
  {
    ruleId: "legacy-studio-rust-mcp",
    guideId: "rojo-studio-mcp",
    severity: "medium",
    fileScope: "config-or-doc",
    pattern: /studio-rust-mcp-server/gi,
    message: "Archived Roblox/studio-rust-mcp-server reference (no longer actively developed). Use Roblox Studio's built-in MCP Server (Assistant -> Manage MCP Servers -> Enable Studio as MCP server).",
    keepWhen: "Configuring MCP servers for AI coding agents in a Roblox project.",
    dropWhen: "Changelog or documentation explicitly explaining why studio-rust-mcp-server was archived."
  }
];
