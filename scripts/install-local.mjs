#!/usr/bin/env node
/**
 * Installs the clean Antigravity plugin payload from this repository into the
 * shared global plugins directory (~/.gemini/config/plugins/pstack on Unix,
 * %USERPROFILE%\.gemini\config\plugins\pstack on Windows).
 *
 * Usage:
 *   node scripts/install-local.mjs [--target <dir>]
 */

import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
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

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });

for (const rel of PAYLOAD_ENTRIES) {
  const src = join(ROOT, rel);
  const dst = join(targetDir, rel);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true });
}

console.log(`Installed pstack plugin payload to: ${targetDir}`);
