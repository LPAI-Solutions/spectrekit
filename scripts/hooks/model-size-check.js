#!/usr/bin/env node
/**
 * model-size-check.js — userPromptSubmit hook (manual trigger emulation)
 *
 * The Kiro CLI v3 has no "manual trigger" for hooks; the closest is
 * userPromptSubmit.  This script runs on every user prompt but only
 * produces output when the prompt contains "model size" / "model-size" /
 * "modelsize" (case-insensitive), so the user can invoke it by typing a
 * prompt like "run model size check".
 *
 * Scans kit/ for any references to model files/URLs, lists local files
 * (if downloaded into cache dirs) or the models referenced in source
 * code, and reports the total against the 250 MB budget from the spec.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const BUDGET_BYTES = 250 * 1024 * 1024; // 250 MB from .kiro/specs/spectrekit-core

const MODEL_URL_RE =
  /https?:\/\/[^\s'"`]+?(?:huggingface\.co|hf\.co)\/[^\s'"`)]+/gi;

const KNOWN_MODELS = [
  { name: "Florence-2-base-ft (q4f16, detail mode, WebGPU only)", est: 110 * 1024 * 1024, src: "kit/see (planned)" },
  { name: "COCO-SSD lite or EfficientDet-Lite0 (basic mode, WASM)", est: 20 * 1024 * 1024, src: "kit/see (planned)" },
  { name: "Moonshine tiny int8 (hear)", est: 30 * 1024 * 1024, src: "kit/hear (planned)" },
  { name: "Whisper tiny.en (hear fallback)", est: 40 * 1024 * 1024, src: "kit/hear (planned)" },
  { name: "Kokoro-82M (speak fallback, mandatory without local voice)", est: 82 * 1024 * 1024, src: "kit/speak (planned)" },
];

function fmt(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / 1024).toFixed(1) + " KB";
}

function walk(dir, acc) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  const prompt = (event.prompt || "").toLowerCase();
  const isTrigger =
    /model[- ]?size/.test(prompt) ||
    /modelsize/.test(prompt) ||
    /size check/.test(prompt) ||
    /model budget/.test(prompt);

  if (!isTrigger) process.exit(0);

  const cwd = event.cwd || process.cwd();

  // 1) Scan kit/ source for any model references (URLs or filenames)
  const kitFiles = walk(path.join(cwd, "kit"), []).filter(
    (f) => /\.(js|mjs|html|json|md)$/.test(f)
  );

  const urlRefs = new Set();
  for (const f of kitFiles) {
    try {
      const content = fs.readFileSync(f, "utf8");
      MODEL_URL_RE.lastIndex = 0;
      let m;
      while ((m = MODEL_URL_RE.exec(content)) !== null) urlRefs.add(m[0]);
    } catch {}
  }

  // 2) Check for any actual local model files (cache, .onnx, .bin)
  const localModelFiles = kitFiles.concat(
    walk(path.join(cwd, "kit"), []).filter(
      (f) => /\.(onnx|bin|gguf|safetensors|tflite)$/i.test(f)
    )
  ).filter((f) => /\.(onnx|bin|gguf|safetensors|tflite)$/i.test(f));

  const lines = [];
  lines.push("📊 model-size-check (250 MB budget from .kiro/specs/spectrekit-core)");
  lines.push("");

  let totalBytes = 0;
  let foundAny = false;

  // Local model files on disk
  if (localModelFiles.length > 0) {
    foundAny = true;
    lines.push("Local model files (kit/):");
    for (const f of localModelFiles) {
      const st = fs.statSync(f);
      totalBytes += st.size;
      lines.push(`  ${fmt(st.size).padStart(9)}  ${path.relative(cwd, f)}`);
    }
    lines.push("");
  }

  // Model URL references found in source
  if (urlRefs.size > 0) {
    foundAny = true;
    lines.push("Model URLs referenced in kit/ source (size not yet on disk):");
    for (const url of urlRefs) {
      lines.push(`  • ${url}`);
    }
    lines.push("");
  }

  // Known (spec'd) models, with estimated sizes
  lines.push("Models per steering (see tech.md):");
  for (const m of KNOWN_MODELS) {
    totalBytes += m.est;
    lines.push(`  ${fmt(m.est).padStart(9)}  ${m.name}`);
  }
  lines.push("");

  const totalMB = totalBytes / (1024 * 1024);
  const pct = ((totalBytes / BUDGET_BYTES) * 100).toFixed(0);

  lines.push(`Total (est.): ${fmt(totalBytes)} of ${fmt(BUDGET_BYTES)} (${pct}%)`);

  if (totalBytes > BUDGET_BYTES) {
    lines.push("❌ OVER BUDGET — spec's 250 MB limit exceeded. Consider removing the Whisper fallback or switching to a smaller hear model.");
  } else if (pct > 80) {
    lines.push("⚠️ Close to budget — little room for fallback models.");
  } else {
    lines.push("✅ Within the 250 MB budget.");
  }

  if (!foundAny && localModelFiles.length === 0 && urlRefs.size === 0) {
    lines.push(
      "NOTE: kit/ is not implemented yet — listing spec'd model sizes only."
    );
  }

  process.stdout.write(lines.join("\n") + "\n");
  process.exit(0);
}

main();
