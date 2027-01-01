// Deterministic legacy scanner rules + Luau comment/string masker.
// Zero external dependencies.

/**
 * Masks Luau comments (-- and --[=[...]=]) and string literals ("...", '...', `...`, [=[...]=])
 * with spaces while preserving newline positions 1:1 so regex scans never false-positive
 * on comments or string contents and always report exact line/column numbers.
 */
export function maskLuauNonCode(source) {
  const len = source.length;
  const out = new Array(len);
  let i = 0;

  const matchLongBracket = (pos) => {
    if (source[pos] !== "[") return -1;
    let j = pos + 1;
    while (j < len && source[j] === "=") j++;
    if (j < len && source[j] === "[") return j - pos - 1;
    return -1;
  };

  const skipLongBracket = (startPos, eqCount) => {
    const closeToken = "]" + "=".repeat(eqCount) + "]";
    let j = startPos;
    while (j < len) {
      if (source.startsWith(closeToken, j)) {
        for (let k = 0; k < closeToken.length; k++) out[j + k] = " ";
        return j + closeToken.length;
      }
      out[j] = source[j] === "\n" ? "\n" : " ";
      j++;
    }
    return len;
  };

  while (i < len) {
    const ch = source[i];

    // Comments: --[[...]] or --...
    if (ch === "-" && source[i + 1] === "-") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      const eqCount = matchLongBracket(i);
      if (eqCount >= 0) {
        const openLen = eqCount + 2;
        for (let k = 0; k < openLen; k++) out[i + k] = " ";
        i = skipLongBracket(i + openLen, eqCount);
      } else {
        while (i < len && source[i] !== "\n") {
          out[i] = " ";
          i++;
        }
      }
      continue;
    }

    // Long string: [[...]] or [=[...]=]
    if (ch === "[") {
      const eqCount = matchLongBracket(i);
      if (eqCount >= 0) {
        const openLen = eqCount + 2;
        for (let k = 0; k < openLen; k++) out[i + k] = " ";
        i = skipLongBracket(i + openLen, eqCount);
        continue;
      }
    }

    // Quoted strings: "...", '...', and interpolated `...`
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out[i] = " ";
      i++;
      while (i < len) {
        const c = source[i];
        if (c === "\\" && i + 1 < len) {
          out[i] = " ";
          out[i + 1] = source[i + 1] === "\n" ? "\n" : " ";
          i += 2;
          continue;
        }
        if (c === quote) {
          out[i] = " ";
          i++;
          break;
        }
        out[i] = c === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }

    out[i] = ch;
    i++;
  }

  return out.join("");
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
      const firstLines = rawSource.split(/\r?\n/).slice(0, 3).join("\n");
      if (/--!\s*(strict|nonstrict|nocheck)\b/.test(firstLines)) return [];
      if (/Generated by Blink/i.test(firstLines)) return [];
      return [
        {
          line: 1,
          column: 1,
          snippet: rawSource.split(/\r?\n/)[0]?.slice(0, 100) || "",
          message: "Missing '--!strict' type-checking directive at the top of .luau file."
        }
      ];
    },
    keepWhen: "First-party .luau source file authored for the project.",
    dropWhen: "Auto-generated code (e.g., Blink output) or third-party vendor module."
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
    fileScope: "luau-raw-string-aware",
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
    fileScope: "luau",
    pattern: /\b[hH]umanoid\s*:\s*LoadAnimation\s*\(/g,
    message: "Deprecated Humanoid:LoadAnimation(). Load tracks through Humanoid:FindFirstChildOfClass('Animator'):LoadAnimation(animation) instead.",
    keepWhen: "Playing animations on player or NPC rigs.",
    dropWhen: "Explicit fallback only after checking that Animator is absent (prefer creating Animator instead)."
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
    fileScope: "luau",
    pattern: /\b(?:LegacyChatService|DefaultChatSystemChatEvents)\b|Chat\s*:\s*Chat\s*\(/g,
    message: "Deprecated legacy chat API. Use TextChatService (TextChannel, TextSource, DisplayBubble) instead.",
    keepWhen: "Any active Roblox experience (the legacy chat system is deprecated and Roblox auto-migrates experiences to TextChatService).",
    dropWhen: "Historical documentation or test fixture verifying legacy detection."
  },
  {
    ruleId: "legacy-context-action-service",
    guideId: "input-action-system",
    severity: "low",
    fileScope: "luau",
    pattern: /ContextActionService\s*:\s*BindAction(?:AtPriority)?\s*\(/g,
    message: "Legacy ContextActionService:BindAction detected. Consider Roblox's Input Action System (InputContext, InputAction, InputBinding) for new cross-platform controls.",
    keepWhen: "Building new gameplay control schemes in modern Roblox places.",
    dropWhen: "Maintaining a legacy place that has not migrated to Input Action System yet, or overriding a single core default action temporarily."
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
