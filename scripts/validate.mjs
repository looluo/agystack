#!/usr/bin/env node
/**
 * Strict validation suite for agystack (Antigravity plugin v1 schema, skill/agent frontmatter,
 * directory depth, link integrity, and Cursor residual path audit).
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
}

function warn(msg) {
  warnings.push(msg);
}

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === ".DS_Store" || name === "node_modules") return [];
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function parseSimpleFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return null;
  const raw = m[1];
  const fields = new Map();
  let currentKey = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1];
      const val = kv[2].trim();
      if (val === "") {
        fields.set(currentKey, []);
      } else {
        fields.set(currentKey, val.replace(/^(["'])(.*)\1$/, "$2"));
      }
    } else if (currentKey && /^\s+-\s+(.+)$/.test(line)) {
      const item = line.match(/^\s+-\s+(.+)$/)[1].trim().replace(/^(["'])(.*)\1$/, "$2");
      const prev = fields.get(currentKey);
      if (Array.isArray(prev)) prev.push(item);
    } else if (currentKey && /^\s+/.test(line) && typeof fields.get(currentKey) === "string") {
      fields.set(currentKey, `${fields.get(currentKey)} ${line.trim()}`.trim());
    }
  }
  return fields;
}

// 1. Validate forbidden/shadowed root files & excluded Cursor directories.
const forbiddenPaths = [
  "plugin.json",
  ".cursor-plugin",
  "automations",
  "skills/make-bot-ui",
  "AGENTS.md",
  "GEMINI.md",
  ".mcp.json",
  "mcp.json",
];
for (const rel of forbiddenPaths) {
  if (existsSync(join(ROOT, rel))) {
    fail(`Forbidden or shadowed path exists in plugin root: ${rel}`);
  }
}

// 2. Validate .antigravity-plugin/plugin.json against official v1 JSON schema.
const manifestPath = join(ROOT, ".antigravity-plugin", "plugin.json");
if (!existsSync(manifestPath)) {
  fail("Missing .antigravity-plugin/plugin.json");
} else {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (e) {
    fail(`Invalid JSON in .antigravity-plugin/plugin.json: ${e.message}`);
  }
  if (manifest && typeof manifest === "object") {
    const allowedKeys = new Set([
      "$schema",
      "name",
      "displayName",
      "description",
      "version",
      "disabled",
      "logo",
      "suggestedPrompts",
      "skills",
      "author",
      "homepage",
      "repository",
      "license",
      "keywords",
      "extensions",
    ]);
    for (const key of Object.keys(manifest)) {
      if (!allowedKeys.has(key)) fail(`plugin.json has unknown top-level field: ${key}`);
    }
    if (manifest.$schema !== "https://antigravity.google/schemas/v1/plugin.json") {
      fail(`plugin.json $schema must be https://antigravity.google/schemas/v1/plugin.json`);
    }
    if (typeof manifest.name !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.name)) {
      fail(`plugin.json name is missing or not lowercase kebab-case: ${JSON.stringify(manifest.name)}`);
    }
    for (const req of ["displayName", "version", "description", "logo"]) {
      if (typeof manifest[req] !== "string" || !manifest[req].trim()) {
        fail(`plugin.json missing recommended/required string field: ${req}`);
      }
    }
    if (manifest.logo && !existsSync(join(ROOT, manifest.logo))) {
      fail(`plugin.json logo path does not exist: ${manifest.logo}`);
    }
    if (manifest.suggestedPrompts) {
      if (!Array.isArray(manifest.suggestedPrompts) || manifest.suggestedPrompts.length > 3) {
        fail("plugin.json suggestedPrompts must be an array of at most 3 strings");
      } else if (manifest.suggestedPrompts.some((s) => typeof s !== "string" || !/\S/.test(s))) {
        fail("plugin.json suggestedPrompts contains an empty or non-string item");
      }
    }
    if (manifest.author && typeof manifest.author === "object") {
      const allowedAuthor = new Set(["name", "email", "url"]);
      for (const k of Object.keys(manifest.author)) {
        if (!allowedAuthor.has(k)) fail(`plugin.json author has unknown field: ${k}`);
      }
      if (manifest.author.url && !manifest.author.url.startsWith("https://")) {
        fail(`plugin.json author.url must start with https://`);
      }
    }
    for (const urlField of ["homepage", "repository"]) {
      if (manifest[urlField] && !String(manifest[urlField]).startsWith("https://")) {
        fail(`plugin.json ${urlField} must start with https://`);
      }
    }
  }
}

// 3. Validate all skills (1-level depth, allowed frontmatter keys, name === folder, description bounds).
const skillsRoot = join(ROOT, "skills");
const allowedSkillKeys = new Set(["name", "description", "disable-model-invocation", "license", "compatibility"]);
const skillDirs = readdirSync(skillsRoot).filter((n) => statSync(join(skillsRoot, n)).isDirectory()).sort();
if (skillDirs.length !== 59) {
  warn(`Expected 59 skills (60 upstream minus make-bot-ui), found ${skillDirs.length}`);
}

for (const dir of skillDirs) {
  const skillMd = join(skillsRoot, dir, "SKILL.md");
  if (!existsSync(skillMd)) {
    fail(`skills/${dir} is missing SKILL.md`);
    continue;
  }
  const text = readFileSync(skillMd, "utf8");
  const fm = parseSimpleFrontmatter(text);
  if (!fm) {
    fail(`skills/${dir}/SKILL.md is missing YAML frontmatter`);
    continue;
  }
  for (const key of fm.keys()) {
    if (!allowedSkillKeys.has(key)) {
      fail(`skills/${dir}/SKILL.md has disallowed frontmatter key: ${key}`);
    }
  }
  const name = fm.get("name");
  if (name !== dir) {
    fail(`skills/${dir}/SKILL.md name ${JSON.stringify(name)} does not match directory ${dir}`);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(dir) || dir.length > 64) {
    fail(`skills/${dir} violates kebab-case / 64-char limit`);
  }
  const desc = fm.get("description");
  if (typeof desc !== "string" || desc.length < 1 || desc.length > 1024) {
    fail(`skills/${dir}/SKILL.md description length invalid (${desc ? desc.length : 0})`);
  }

  // Ensure no nested skills/*/something/SKILL.md (violates 1-level depth).
  for (const sub of walk(join(skillsRoot, dir))) {
    const subRel = toPosix(relative(join(skillsRoot, dir), sub));
    if (subRel !== "SKILL.md" && subRel.endsWith("/SKILL.md")) {
      fail(`Nested SKILL.md found at skills/${dir}/${subRel} (Antigravity scans skills/ at 1-level depth)`);
    }
  }
}

// 4. Validate custom agents.
const agentsRoot = join(ROOT, "agents");
const allowedAgentKeys = new Set([
  "name",
  "description",
  "mainAgent",
  "subagent",
  "model",
  "tools",
  "commandExecutionPolicy",
  "skills",
  "inheritMcp",
  "inheritCustomizations",
]);
const validModels = new Set(["inherit", "flash_lite", "flash", "pro"]);
const validPolicies = new Set(["off", "auto", "eager", "sandbox"]);
const agentFiles = readdirSync(agentsRoot).filter((n) => n.endsWith(".md")).sort();
if (agentFiles.length !== 2) {
  fail(`Expected 2 custom agents in agents/, found ${agentFiles.length}`);
}

for (const file of agentFiles) {
  const full = join(agentsRoot, file);
  const text = readFileSync(full, "utf8");
  const fm = parseSimpleFrontmatter(text);
  if (!fm) {
    fail(`agents/${file} missing YAML frontmatter`);
    continue;
  }
  for (const key of fm.keys()) {
    if (!allowedAgentKeys.has(key)) {
      fail(`agents/${file} has disallowed frontmatter key: ${key}`);
    }
  }
  const stem = file.replace(/\.md$/, "");
  if (fm.get("name") !== stem) {
    fail(`agents/${file} name ${JSON.stringify(fm.get("name"))} !== ${stem}`);
  }
  if (!validModels.has(fm.get("model"))) {
    fail(`agents/${file} has invalid model: ${JSON.stringify(fm.get("model"))}`);
  }
  if (fm.has("commandExecutionPolicy") && !validPolicies.has(fm.get("commandExecutionPolicy"))) {
    fail(`agents/${file} has invalid commandExecutionPolicy: ${JSON.stringify(fm.get("commandExecutionPolicy"))}`);
  }
  if (/claude-|grok-|gpt-|is_background|~\/\.cursor\/plugins/i.test(text)) {
    fail(`agents/${file} still contains Cursor-only slug/field/path`);
  }
  const declaredTools = fm.get("tools");
  if (!Array.isArray(declaredTools) || declaredTools.length === 0) {
    fail(`agents/${file} must explicitly declare a non-empty tools list`);
  } else if (stem === "poteto-agent") {
    for (const reqTool of ["read_file", "edit_file", "write_file", "run_command"]) {
      if (!declaredTools.includes(reqTool)) {
        fail(`agents/poteto-agent.md must explicitly include ${reqTool} in tools`);
      }
    }
  } else if (stem === "comment-sicko") {
    for (const forbiddenTool of ["edit_file", "write_file"]) {
      if (declaredTools.includes(forbiddenTool)) {
        fail(`agents/comment-sicko.md must stay read-only and omit ${forbiddenTool}`);
      }
    }
    if (fm.get("inheritMcp") !== "false") {
      fail("agents/comment-sicko.md must set inheritMcp: false so it cannot inherit write-capable MCP tools");
    }
  }
}

// 5. Audit statically patched files for zero unpatched Cursor write paths.
const strictNoCursorPaths = [
  "agents/poteto-agent.md",
  "agents/comment-sicko.md",
  "skills/setup-pstack/SKILL.md",
  "skills/create-verification-skill/SKILL.md",
  "skills/maintain-verification-skill/SKILL.md",
  "skills/automate-me/SKILL.md",
  "skills/recall/SKILL.md",
  "skills/reflect/SKILL.md",
  "skills/show-me-your-work/SKILL.md",
  "skills/poteto-mode/playbooks/worktree-cleanup.md",
  "skills/poteto-mode/playbooks/session-pickup.md",
  "skills/poteto-mode/playbooks/eval.md",
  "skills/poteto-mode/playbooks/authoring-a-skill.md",
  "skills/poteto-mode/scripts/worktree-audit.sh",
  "skills/poteto-mode/scripts/worktree-audit.mjs",
  "skills/poteto-help/SKILL.md",
  "skills/no-prose/SKILL.md",
];
const forbiddenInPatched = [
  /~\/\.cursor\//,
  /\.cursor\/skills\//,
  /\.cursor-plugin\//,
  /^alwaysApply:/m,
  /Application Support\/Cursor/,
  /agent-transcripts/,
  /\.cursor\/projects\//,
];
for (const rel of strictNoCursorPaths) {
  const full = join(ROOT, rel);
  if (!existsSync(full)) {
    fail(`Missing patched file: ${rel}`);
    continue;
  }
  const text = readFileSync(full, "utf8");
  for (const re of forbiddenInPatched) {
    if (re.test(text)) {
      fail(`Patched file ${rel} still matches forbidden Cursor pattern ${re}`);
    }
  }
}

// 6. Verify every skill referencing Cursor terms points to docs/harness/antigravity.md,
//    and no skill/agent contains YAML frontmatter alwaysApply:.
const cursorReferenceRe =
  /~\/\.cursor\/|\.cursor\/skills\/|\.cursor-plugin\/|pstack-models\.mdc|AskQuestion|generalPurpose|agent-transcripts|\bclaude-[a-z]+-\d|\bgrok-\d|\bgpt-\d/;
for (const dir of skillDirs) {
  const skillMdText = readFileSync(join(skillsRoot, dir, "SKILL.md"), "utf8");
  let referencesCursor = false;
  for (const full of walk(join(skillsRoot, dir)).filter((f) => f.endsWith(".md"))) {
    const t = readFileSync(full, "utf8");
    if (/^alwaysApply:/m.test(t)) {
      fail(`Disallowed YAML key alwaysApply: in ${toPosix(relative(ROOT, full))}`);
    }
    if (cursorReferenceRe.test(t)) referencesCursor = true;
  }
  if (referencesCursor && !skillMdText.includes("docs/harness/antigravity.md")) {
    fail(`skills/${dir}/SKILL.md references Cursor primitives without linking docs/harness/antigravity.md`);
  }
}

// 7. Verify all relative markdown links resolve inside the repo.
const mdRoots = ["agents", "docs/guide", "docs/harness", "skills"];
const mdFiles = [
  join(ROOT, "README.md"),
  ...mdRoots.flatMap((d) => walk(join(ROOT, d)).filter((f) => f.endsWith(".md"))),
];
const linkRe = /\]\(([^)\s]+)\)/g;
for (const full of mdFiles) {
  const rel = toPosix(relative(ROOT, full));
  const text = readFileSync(full, "utf8");
  for (const [, href] of text.matchAll(linkRe)) {
    const clean = href.replace(/[#?].*/, "");
    if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("#")) continue;
    const resolved = posix.join(posix.dirname(rel), clean);
    if (!existsSync(join(ROOT, resolved))) {
      fail(`Broken relative link in ${rel}: ${href} -> ${resolved}`);
    }
  }
}

// 7. Syntax check cross-platform Node scripts.
try {
  execFileSync(process.execPath, ["--check", join(ROOT, "skills/poteto-mode/scripts/worktree-audit.mjs")], {
    stdio: "pipe",
  });
} catch (e) {
  fail(`Syntax error in worktree-audit.mjs: ${e.message}`);
}

for (const w of warnings) console.warn(`WARN ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);

if (errors.length > 0) {
  console.error(`\nValidation FAILED with ${errors.length} error(s) and ${warnings.length} warning(s).`);
  process.exit(1);
}
console.log(
  `Validation PASSED: 0 errors, ${warnings.length} warnings (${skillDirs.length} skills, ${agentFiles.length} agents, manifest valid).`
);
