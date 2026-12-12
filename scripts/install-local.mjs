#!/usr/bin/env node
/**
 * Installs the clean Antigravity plugin payload from this repository into the
 * shared global plugins directory (~/.gemini/config/plugins/pstack on Unix,
 * %USERPROFILE%\.gemini\config\plugins\pstack on Windows).
 *
 * Uses a staging directory and in-place differential sync so `targetDir` and
 * `agents/*.md` never disappear while an active Antigravity session is running.
 *
 * Usage:
 *   node scripts/install-local.mjs [--target <dir>]
 */

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

let targetDir = join(os.homedir(), ".gemini", "config", "plugins", "pstack");
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--target" && argv[i + 1]) {
    targetDir = resolve(argv[++i]);
  }
}

const PAYLOAD_ENTRIES = [
  ".antigravity-plugin",
  "agents",
  "assets",
  "docs/guide",
  "docs/harness",
  "skills",
  "README.md",
  "LICENSE",
];

for (const rel of PAYLOAD_ENTRIES) {
  if (!existsSync(join(ROOT, rel))) {
    console.error(`Missing build artifact: ${rel}. Run \`node scripts/build.mjs\` first.`);
    process.exit(1);
  }
}

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function pruneEmptyDirs(dir, rootDir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      pruneEmptyDirs(full, rootDir);
    }
  }
  if (dir !== rootDir && readdirSync(dir).length === 0) {
    rmSync(dir, { recursive: true, force: true });
  }
}

const parentDir = dirname(targetDir);
mkdirSync(parentDir, { recursive: true });
const stagingDir = join(parentDir, `.pstack-staging-${process.pid}-${Date.now()}`);

let updated = 0;
let unchanged = 0;
let removed = 0;

try {
  mkdirSync(stagingDir, { recursive: true });
  for (const rel of PAYLOAD_ENTRIES) {
    const src = join(ROOT, rel);
    const dst = join(stagingDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst, { recursive: true });
  }

  mkdirSync(targetDir, { recursive: true });

  const stagedFiles = walkFiles(stagingDir);
  const desiredRel = new Set();

  for (const stagedFull of stagedFiles) {
    const rel = relative(stagingDir, stagedFull);
    desiredRel.add(rel);
    const dstFull = join(targetDir, rel);
    const nextBytes = readFileSync(stagedFull);
    const nextMode = statSync(stagedFull).mode;

    if (existsSync(dstFull) && statSync(dstFull).isFile()) {
      const prevBytes = readFileSync(dstFull);
      if (prevBytes.equals(nextBytes)) {
        unchanged++;
        continue;
      }
    }

    mkdirSync(dirname(dstFull), { recursive: true });
    writeFileSync(dstFull, nextBytes);
    if (process.platform !== "win32") {
      chmodSync(dstFull, nextMode & 0o777);
    }
    updated++;
  }

  for (const existingFull of walkFiles(targetDir)) {
    const rel = relative(targetDir, existingFull);
    if (!desiredRel.has(rel)) {
      rmSync(existingFull, { force: true });
      removed++;
    }
  }
  pruneEmptyDirs(targetDir, targetDir);
} finally {
  rmSync(stagingDir, { recursive: true, force: true });
}

console.log(
  `Installed pstack plugin payload to: ${targetDir} (${updated} updated, ${unchanged} unchanged, ${removed} removed)`
);
