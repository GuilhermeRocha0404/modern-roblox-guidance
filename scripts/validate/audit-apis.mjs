#!/usr/bin/env node
// Cross-checks every `roblox-apis` frontmatter entry AND inline prose/table/code API references
// across all guides against official API-Dump.json (Superclass inheritance, Deprecated, NotScriptable,
// ReadOnly, Security, Enums) and globalTypes.d.luau.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DUMP_PATH = path.join(REPO_ROOT, ".cache", "roblox", "API-Dump.json");
const TYPES_PATH = path.join(REPO_ROOT, ".cache", "roblox", "globalTypes.d.luau");

const RESTRICTED_SECURITIES = new Set([
  "RobloxScriptSecurity",
  "RobloxSecurity",
  "LocalUserSecurity",
  "NotAccessibleSecurity"
]);

const FILE_EXT_SKIP = new Set([
  "luau", "lua", "json", "toml", "md", "fbx", "glb", "gltf", "png", "jpg",
  "rbxl", "rbxm", "rbxmx", "mjs", "ts", "js", "txt", "yaml", "yml", "exe", "mp3", "ogg", "wav"
]);

function hasTag(tags, tagName) {
  if (!Array.isArray(tags)) return false;
  return tags.some((t) => t === tagName || (typeof t === "object" && t !== null && t.Name === tagName));
}

function getSecurity(sec) {
  if (typeof sec === "string") return { read: sec, write: sec };
  if (sec && typeof sec === "object") {
    return { read: sec.Read || "None", write: sec.Write || "None" };
  }
  return { read: "None", write: "None" };
}

// Newer API dumps report Studio-only writes as a capability while Security.Write stays "None".
function needsPluginCapability(member) {
  const capabilities = member.Capabilities;
  const write = Array.isArray(capabilities) ? capabilities : (capabilities?.Write ?? []);
  return write.includes("PluginOrOpenCloud");
}

export function isLegacyLineOrCell(line, matchIndex) {
  if (/\b(legacy|deprecated|avoid|never|replace|instead of|don't use|do not use|do not call|do not set|do not rely|obsolete|removed|banned|anti-pattern|migrated from|formerly|read-only|pluginsecurity|notscriptable)\b/i.test(line)) {
    return true;
  }
  // In 3-column "Modern vs Legacy" Markdown tables, the rightmost cell holds legacy/avoid examples.
  const trimmed = line.trim();
  if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
    const before = line.slice(0, matchIndex);
    const pipeCount = (before.match(/\|/g) || []).length;
    const totalPipes = (line.match(/\|/g) || []).length;
    if (totalPipes >= 4 && pipeCount === totalPipes - 1) {
      return true;
    }
  }
  return false;
}

function parseGlobalDataTypes(dLuauText) {
  const classes = new Map();
  let current = null;
  let inBraceBlock = false;
  for (const line of dLuauText.split(/\r?\n/)) {
    const clsMatch = line.match(/^(?:declare\s+(?:extern\s+type|class)|export\s+type)\s+([A-Za-z0-9_]+)/);
    if (clsMatch) {
      current = clsMatch[1];
      inBraceBlock = line.includes("{");
      if (!classes.has(current)) classes.set(current, new Set());
      continue;
    }
    const declTbl = line.match(/^declare\s+([A-Za-z0-9_]+)\s*:\s*\{/);
    if (declTbl) {
      current = declTbl[1];
      inBraceBlock = true;
      if (!classes.has(current)) classes.set(current, new Set());
      continue;
    }
    if (current && ((inBraceBlock && line.trim() === "}") || (!inBraceBlock && line.startsWith("end")))) {
      current = null;
      inBraceBlock = false;
      continue;
    }
    if (current) {
      const fnMatch = line.match(/^\s+function\s+(?:[A-Za-z0-9_]+[:.])?([A-Za-z0-9_]+)\s*\(/);
      if (fnMatch) {
        classes.get(current).add(fnMatch[1]);
        continue;
      }
      const propMatch = line.match(/^\s+(?:read\s+)?([A-Za-z0-9_]+)\s*:/);
      if (propMatch) {
        classes.get(current).add(propMatch[1]);
      }
    }
  }
  return classes;
}

function main() {
  if (!fs.existsSync(DUMP_PATH)) {
    console.error(`Missing ${DUMP_PATH}. Run 'npm run fetch:roblox' first.`);
    process.exit(1);
  }

  const dump = JSON.parse(fs.readFileSync(DUMP_PATH, "utf8"));
  const classMap = new Map();
  for (const cls of dump.Classes) {
    classMap.set(cls.Name, cls);
  }

  const enumMap = new Map();
  for (const en of dump.Enums || []) {
    const items = new Map();
    for (const item of en.Items || []) items.set(item.Name, item);
    enumMap.set(en.Name, { enumObj: en, items });
  }

  const dataTypeMap = fs.existsSync(TYPES_PATH)
    ? parseGlobalDataTypes(fs.readFileSync(TYPES_PATH, "utf8"))
    : new Map();

  const guides = loadAllGuides();
  const errors = [];
  let frontmatterChecked = 0;
  let proseChecked = 0;
  let codeChecked = 0;

  function findMemberInHierarchy(className, memberName) {
    let cur = classMap.get(className);
    const visited = new Set();
    while (cur && !visited.has(cur.Name)) {
      visited.add(cur.Name);
      const member = (cur.Members || []).find((m) => m.Name === memberName);
      if (member) return { ownerClass: cur.Name, member };
      cur = cur.Superclass && cur.Superclass !== "<<<ROOT>>>" ? classMap.get(cur.Superclass) : null;
    }
    return null;
  }

  for (const guide of guides) {
    // 1. Frontmatter `roblox-apis` audit
    for (const apiSpec of guide.robloxApis) {
      frontmatterChecked++;
      const [className, memberName] = apiSpec.split(".");
      const cls = classMap.get(className);

      if (!cls) {
        const dtMembers = dataTypeMap.get(className);
        if (!dtMembers) {
          errors.push(`[${guide.category}/${guide.id}] Unknown Roblox API class/type: ${apiSpec}`);
          continue;
        }
        if (memberName && !dtMembers.has(memberName)) {
          errors.push(`[${guide.category}/${guide.id}] Unknown DataType member: ${apiSpec}`);
        }
        continue;
      }

      if (hasTag(cls.Tags, "Deprecated")) {
        errors.push(`[${guide.category}/${guide.id}] Recommended class is Deprecated: ${className}`);
      }

      if (memberName) {
        const found = findMemberInHierarchy(className, memberName);
        if (!found) {
          errors.push(`[${guide.category}/${guide.id}] Member not found on ${className} hierarchy: ${apiSpec}`);
          continue;
        }
        if (hasTag(found.member.Tags, "Deprecated")) {
          errors.push(`[${guide.category}/${guide.id}] Recommended member is Deprecated: ${apiSpec}`);
        }
        const sec = getSecurity(found.member.Security);
        if (
          RESTRICTED_SECURITIES.has(sec.read) ||
          RESTRICTED_SECURITIES.has(sec.write) ||
          ((sec.read === "PluginSecurity" || sec.write === "PluginSecurity") && guide.category !== "workflow")
        ) {
          errors.push(`[${guide.category}/${guide.id}] Restricted security (read=${sec.read}, write=${sec.write}) on recommended API: ${apiSpec}`);
        }
      }
    }

    // 2. Prose, table, and modern Luau snippet audit
    const lines = guide.body.split(/\r?\n/);
    let inFence = false;
    let fenceIsModernLuau = false;
    const varTypes = new Map();

    for (let idx = 0; idx < lines.length; idx++) {
      const lineNo = idx + 1;
      const line = lines[idx];
      const trimmed = line.trim();

      if (/^```/.test(trimmed)) {
        if (!inFence) {
          inFence = true;
          const info = trimmed.slice(3).trim().toLowerCase();
          fenceIsModernLuau = info.startsWith("luau") && !info.includes("legacy") && !info.includes("bad") && !info.includes("skip");
          varTypes.clear();
        } else {
          inFence = false;
          fenceIsModernLuau = false;
          varTypes.clear();
        }
        continue;
      }

      if (inFence) {
        if (!fenceIsModernLuau) continue;
        // Track `local x = Instance.new("ClassName")` and `local x = game:GetService("ServiceName")`
        const instNew = line.match(/\blocal\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Instance\.new\(\s*"([A-Za-z0-9_]+)"\s*\)/);
        if (instNew && classMap.has(instNew[2])) {
          varTypes.set(instNew[1], instNew[2]);
        }
        const getSvc = line.match(/\blocal\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*game:GetService\(\s*"([A-Za-z0-9_]+)"\s*\)/);
        if (getSvc && classMap.has(getSvc[2])) {
          varTypes.set(getSvc[1], getSvc[2]);
        }

        // Check assignments `obj.Prop = ...` (excluding `==`, `~=`, `<=`, `>=`)
        const assignMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/);
        if (assignMatch) {
          const [, targetVar, propName] = assignMatch;
          const inferredClass = targetVar === "workspace" ? "Workspace" : (varTypes.get(targetVar) || (classMap.has(targetVar) ? targetVar : null));
          if (inferredClass) {
            codeChecked++;
            const found = findMemberInHierarchy(inferredClass, propName);
            if (found) {
              const m = found.member;
              const sec = getSecurity(m.Security);
              if (hasTag(m.Tags, "NotScriptable")) {
                errors.push(`[${guide.category}/${guide.id}] (code body:${lineNo}) Assignment to NotScriptable property: ${inferredClass}.${propName}`);
              }
              if (hasTag(m.Tags, "ReadOnly")) {
                errors.push(`[${guide.category}/${guide.id}] (code body:${lineNo}) Assignment to ReadOnly property: ${inferredClass}.${propName}`);
              }
              if (RESTRICTED_SECURITIES.has(sec.write) || (sec.write === "PluginSecurity" && guide.category !== "workflow")) {
                errors.push(`[${guide.category}/${guide.id}] (code body:${lineNo}) Assignment to ${sec.write} property: ${inferredClass}.${propName}`);
              }
              // Code only: prose often tells the reader to set these properties in Studio.
              if (needsPluginCapability(m) && guide.category !== "workflow") {
                errors.push(`[${guide.category}/${guide.id}] (code body:${lineNo}) Assignment to PluginOrOpenCloud property: ${inferredClass}.${propName}`);
              }
            }
          }
        }
        continue;
      }

      // Prose / table inline backtick checks
      for (const bm of line.matchAll(/`([^`]+)`/g)) {
        const snippet = bm[1].trim();
        const matchPos = bm.index ?? 0;
        const legacyCtx = isLegacyLineOrCell(line, matchPos);

        // 2a. Enum.Name.Item
        for (const em of snippet.matchAll(/\bEnum\.([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?/g)) {
          proseChecked++;
          const [, enumName, itemName] = em;
          const enEntry = enumMap.get(enumName);
          if (!enEntry) {
            errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Unknown Enum: ${em[0]}`);
            continue;
          }
          if (itemName) {
            const item = enEntry.items.get(itemName);
            if (!item) {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Unknown EnumItem: ${em[0]}`);
            } else if (hasTag(item.Tags, "Deprecated") && !legacyCtx) {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Deprecated EnumItem in non-legacy context: ${em[0]}`);
            }
          }
        }

        // 2b. Class.Member / Class:Method
        for (const mm of snippet.matchAll(/\b([A-Z][A-Za-z0-9_]+)([.:])([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
          const [fullSym, owner, sep, member] = mm;
          if (owner === "Enum" || FILE_EXT_SKIP.has(member.toLowerCase())) continue;

          const isClass = classMap.has(owner);
          const isDT = dataTypeMap.has(owner);
          if (!isClass && !isDT) continue;

          proseChecked++;
          if (isClass) {
            const cls = classMap.get(owner);
            const found = findMemberInHierarchy(owner, member);
            if (!found) {
              const dt = dataTypeMap.get(owner);
              if (dt && dt.has(member)) continue;
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Unknown member '${member}' on class ${owner}: ${fullSym}`);
              continue;
            }
            const m = found.member;
            if (hasTag(cls.Tags, "Deprecated") && !legacyCtx) {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Deprecated class in non-legacy context: ${fullSym}`);
            }
            if (hasTag(m.Tags, "Deprecated") && !legacyCtx) {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Deprecated member in non-legacy context: ${fullSym}`);
            }
            if (sep === ":" && m.MemberType !== "Function") {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Used ':' on ${m.MemberType}: ${fullSym}`);
            }
            const hasAssignment = new RegExp(`\\b${owner}\\.${member}\\s*=(?!=)`).test(snippet);
            if (hasAssignment && !legacyCtx) {
              const sec = getSecurity(m.Security);
              if (hasTag(m.Tags, "NotScriptable")) {
                errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Assignment to NotScriptable property in prose: ${fullSym}`);
              }
              if (hasTag(m.Tags, "ReadOnly")) {
                errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Assignment to ReadOnly property in prose: ${fullSym}`);
              }
              if (RESTRICTED_SECURITIES.has(sec.write) || (sec.write === "PluginSecurity" && guide.category !== "workflow")) {
                errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Assignment to ${sec.write} property in prose: ${fullSym}`);
              }
            }
          } else if (isDT) {
            const dt = dataTypeMap.get(owner);
            if (!dt.has(member)) {
              errors.push(`[${guide.category}/${guide.id}] (prose body:${lineNo}) Unknown DataType member '${member}' on ${owner}: ${fullSym}`);
            }
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error(`[fail] API audit failed with ${errors.length} error(s):`);
    for (const err of errors) console.error("  -", err);
    process.exit(1);
  }

  console.log(
    `[ok] Audited ${frontmatterChecked} frontmatter APIs, ${proseChecked} prose/table APIs & Enums, and ${codeChecked} code assignments across ${guides.length} guides (0 errors, 0 deprecated/NotScriptable/PluginSecurity violations).`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
