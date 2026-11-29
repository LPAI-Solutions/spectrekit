#!/usr/bin/env node
/**
 * net-guard.js — preToolUse hook (matcher: write)
 *
 * Reads the tool event from STDIN. When the write target is inside kit/ or
 * apps/, scans the content being written for network calls to any origin that
 * is NOT on the allowlist from .kiro/steering/privacy.md.
 *
 * Exit 0  → allow
 * Exit 2  → block (STDERR is returned to the LLM)
 */

"use strict";

const ALLOWED_ORIGIN_PATTERNS = [
  // Hugging Face model CDN (one-time model downloads)
  /huggingface\.co/,
  /hf\.co/,
  // Site's own relative paths are fine (no origin at all)
  // Self-hosted WASM / assets on own origin covered by relative URLs
];

// Patterns that indicate a suspicious external network call
const SUSPICIOUS_PATTERNS = [
  // fetch() / XMLHttpRequest with an http/https URL
  /\bfetch\s*\(\s*['"`]https?:\/\/([^'"`\s]+)/g,
  /new\s+XMLHttpRequest/g,
  /xhr\.open\s*\(\s*['"`]\w+['"`]\s*,\s*['"`]https?:\/\//g,
  // dynamic import from an http URL
  /\bimport\s*\(\s*['"`]https?:\/\//g,
  // static import from http URL
  /\bimport\s+.*?\s+from\s+['"`]https?:\/\//g,
  // <script src="https://...">  — catches HTML files
  /<script[^>]+src\s*=\s*['"]https?:\/\/([^'"]+)/g,
  // known CDN hostnames regardless of full URL
  /\bjsdelivr\.net\b/g,
  /\bunpkg\.com\b/g,
  /\bcdnjs\.cloudflare\.com\b/g,
  /\bcdn\.jsdelivr\.net\b/g,
  /\bstackpath\.bootstrapcdn\.com\b/g,
  /\bfonts\.googleapis\.com\b/g,
  /\bfonts\.gstatic\.com\b/g,
  /\bcode\.jquery\.com\b/g,
  /\buse\.fontawesome\.com\b/g,
];

function isAllowed(url) {
  return ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(url));
}

function findViolations(content) {
  const violations = [];
  for (const re of SUSPICIOUS_PATTERNS) {
    // reset lastIndex for global regexes
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(content)) !== null) {
      const snippet = match[0].slice(0, 120);
      if (!isAllowed(match[0])) {
        violations.push(snippet);
      }
    }
  }
  // Deduplicate
  return [...new Set(violations)];
}

function isKitOrApps(path) {
  // Normalise: strip leading ./ or /
  const normalised = path.replace(/^\.\//, "").replace(/^\/[^/].*spectrekit\//, "");
  return /^(kit|apps)\//.test(normalised) || /\/(kit|apps)\//.test(path);
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    // Can't parse input — allow and warn
    process.stderr.write("[net-guard] WARNING: could not parse hook event JSON\n");
    process.exit(0);
  }

  // Only inspect write-tool events
  const toolInput = event.tool_input || {};

  // Collect (path, content) pairs from the write tool's operations
  const targets = [];

  // write tool uses { path, content } or { path, oldStr/newStr } or { operations:[...] }
  if (toolInput.path) {
    const content = toolInput.content || toolInput.newStr || "";
    targets.push({ path: toolInput.path, content });
  }
  if (Array.isArray(toolInput.operations)) {
    for (const op of toolInput.operations) {
      if (op.path) {
        const content = op.content || op.newStr || "";
        targets.push({ path: op.path, content });
      }
    }
  }

  const violations = [];
  for (const { path, content } of targets) {
    if (!isKitOrApps(path)) continue;
    const found = findViolations(content);
    if (found.length > 0) {
      violations.push({ path, found });
    }
  }

  if (violations.length === 0) {
    process.exit(0);
  }

  // Build a clear message for the LLM
  const lines = [
    "🚫 net-guard BLOCKED: code being written calls a network origin not on the SpectreKit allowlist.",
    "Allowed origins: huggingface.co, hf.co, and the site's own origin (relative URLs).",
    "Violations found:",
  ];
  for (const { path, found } of violations) {
    lines.push(`  File: ${path}`);
    for (const v of found) lines.push(`    • ${v}`);
  }
  lines.push(
    "",
    "Fix: use only relative paths or self-hosted assets.",
    "If this origin must be added, update .kiro/steering/privacy.md and the allowlist in scripts/hooks/net-guard.js first."
  );

  process.stderr.write(lines.join("\n") + "\n");
  process.exit(2);
}

main();
