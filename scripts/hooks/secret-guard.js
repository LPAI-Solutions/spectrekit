#!/usr/bin/env node
/**
 * secret-guard.js — preToolUse hook (matcher: write)
 *
 * Scans content about to be written for secrets: API keys, tokens,
 * e-mail addresses, and real-looking phone numbers.
 *
 * Also handles git commit events: scans tool_input.message for leakage
 * (the actual staged diff is not available here, so it warns the LLM to
 * run `git diff --cached` before committing if anything looks suspicious).
 *
 * Exit 0  → allow
 * Exit 2  → block (STDERR is returned to the LLM)
 */

"use strict";

const SECRET_PATTERNS = [
  // Generic high-entropy tokens / API keys (≥20 chars, mixed alphanum + special)
  {
    name: "API key / token",
    // Looks for key=VALUE or "token": "VALUE" style assignments
    re: /(?:api[_-]?key|access[_-]?token|secret[_-]?key|auth[_-]?token|bearer|password|passwd|credentials?|private[_-]?key)\s*[:=]\s*['"]?([A-Za-z0-9/+_\-\.]{20,})['"]?/gi,
  },
  {
    name: "AWS access key",
    re: /\b(AKIA|ASIA|AROA|AIDA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b/g,
  },
  {
    name: "AWS secret key",
    re: /(?:aws[_-]?secret|secret[_-]?access[_-]?key)\s*[:=]\s*['"]?([A-Za-z0-9/+=]{40})['"]?/gi,
  },
  {
    name: "GitHub / GitLab token",
    re: /\b(ghp_|gho_|ghu_|ghs_|ghr_|glpat-)[A-Za-z0-9_\-]{20,}\b/g,
  },
  {
    name: "JWT",
    re: /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b/g,
  },
  {
    name: "Private key PEM block",
    re: /-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  },
  {
    name: "E-mail address",
    // Only flag if it looks like a real personal address (not example.com / test.com / spectrekit)
    re: /\b[A-Za-z0-9._%+\-]+@(?!example\.com|test\.com|spectrekit\.)[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    name: "Phone number (E.164 / common formats)",
    re: /(?<!\d)(\+?1[\s.\-]?)?(\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4})(?!\d)/g,
  },
];

// Paths that are allowed to contain e-mail / phone (documentation, licence headers)
const EXEMPT_PATHS = [
  /LICENSE/i,
  /LICENCE/i,
  /AUTHORS/i,
  /CHANGELOG/i,
  /\.md$/i,
];

function isExempt(path, patternName) {
  if (patternName === "E-mail address" || patternName === "Phone number (E.164 / common formats)") {
    return EXEMPT_PATHS.some((re) => re.test(path));
  }
  return false;
}

function scanContent(path, content) {
  const hits = [];
  for (const { name, re } of SECRET_PATTERNS) {
    if (isExempt(path, name)) continue;
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(content)) !== null) {
      // Redact the match in the report to avoid echoing secrets
      const redacted = match[0].slice(0, 6) + "***REDACTED***";
      hits.push({ name, redacted });
    }
  }
  return hits;
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    process.stderr.write("[secret-guard] WARNING: could not parse hook event JSON\n");
    process.exit(0);
  }

  const toolInput = event.tool_input || {};
  const toolName = event.tool_name || "";

  const violations = [];

  // --- git commit: warn to check staged diff ---
  if (/commit/.test(toolName) || /git.*commit/.test(JSON.stringify(toolInput))) {
    // We can't read staged content from here; emit a reminder.
    const msg = toolInput.message || toolInput.args || "";
    const msgHits = scanContent("(commit message)", String(msg));
    if (msgHits.length > 0) {
      violations.push({ path: "(commit message)", hits: msgHits });
    } else {
      process.stderr.write(
        "[secret-guard] REMINDER: about to commit — verify no secrets are staged (`git diff --cached`).\n"
      );
      // exit 0: reminder only, do not block
      process.exit(0);
    }
  }

  // --- write tool ---
  const targets = [];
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

  for (const { path, content } of targets) {
    const hits = scanContent(path, String(content));
    if (hits.length > 0) violations.push({ path, hits });
  }

  if (violations.length === 0) {
    process.exit(0);
  }

  const lines = [
    "🚫 secret-guard BLOCKED: possible secrets detected in content about to be written.",
    "",
  ];
  for (const { path, hits } of violations) {
    lines.push(`  File: ${path}`);
    for (const { name, redacted } of hits) {
      lines.push(`    • ${name}: ${redacted}`);
    }
  }
  lines.push(
    "",
    "If this is a false positive (e.g. example data), replace the value with a",
    "placeholder (e.g. YOUR_API_KEY_HERE) and confirm before rewriting.",
    "Real personal data must not be committed to this repository."
  );

  process.stderr.write(lines.join("\n") + "\n");
  process.exit(2);
}

main();
