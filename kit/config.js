/**
 * kit/config.js
 *
 * Shared configuration for SpectreKit kit blocks.
 * Model IDs only — no URLs. Apps resolve URLs via their own wasmPaths
 * config; kit/see reads BASIC_MODEL at init time.
 *
 * To switch to the slow-device alternative, change the one line:
 *   export const BASIC_MODEL = BASIC_MODELS.nano;
 */

/**
 * Available basic-mode detection models (D-FINE family, Apache-2.0,
 * 80 COCO classes). Both run via the transformers.js object-detection
 * pipeline on WASM.
 *
 * @type {{
 *   small: { id: string, dtype: string, threshold: number },
 *   nano:  { id: string, dtype: string, threshold: number },
 * }}
 */
export const BASIC_MODELS = {
  /** Default: D-FINE small, q8 (11.2 MB), threshold 0.5 */
  small: {
    id: 'onnx-community/dfine_s_coco-ONNX',
    dtype: 'q8',
    threshold: 0.5,
  },
  /** Slow-device alternative: D-FINE nano, fp32 (15.3 MB), threshold 0.3 */
  nano: {
    id: 'onnx-community/dfine_n_coco-ONNX',
    dtype: 'fp32',
    threshold: 0.3,
  },
};

/**
 * Active basic-mode model. To switch to the slow-device alternative,
 * change this one line to `BASIC_MODELS.nano`.
 *
 * @type {{ id: string, dtype: string, threshold: number }}
 */
export const BASIC_MODEL = BASIC_MODELS.small;

/**
 * Hearing models (kit/hear block).
 * Both run via the transformers.js automatic-speech-recognition
 * pipeline on WASM. The primary is Moonshine tiny int8; when it fails
 * to load (measured path: load 4.5 s, real-time factor 0.05 in Chrome on
 * an Intel laptop), the block falls back to Whisper tiny.en. The failure
 * reason is logged to the console only.
 *
 * `name` is a readable label for the model (the tests check it against
 * the model that was loaded: AC-21 primary, AC-22 fallback).
 *
 * @type {{
 *   primary:  { id: string, dtype: string, name: string },
 *   fallback: { id: string, dtype: string, name: string },
 * }}
 */
export const HEAR_MODELS = {
  /** Primary: Moonshine tiny int8 */
  primary: {
    id: 'onnx-community/moonshine-tiny-ONNX',
    dtype: 'q8',
    name: 'moonshine-tiny-int8',
  },
  /** Fallback: Whisper tiny.en */
  fallback: {
    id: 'onnx-community/whisper-tiny.en',
    dtype: 'q8',
    name: 'whisper-tiny.en',
  },
};

/**
 * Detail-mode model (Florence-2-base-ft, WebGPU only).
 *
 * dtype breakdown measured 2026-11-30 — the uniform 'q4f16' dtype
 * fails with "invalid model … Subgraph output (logits) is an outer
 * scope value". The working mix below is the team-validated
 * per-component assignment that loads successfully on WebGPU.
 *
 * ~400 MB download; loaded only when the user explicitly clicks
 * "Detail" and gpuReady is true.
 *
 * @type {{
 *   id: string,
 *   dtype: {
 *     embed_tokens: string,
 *     vision_encoder: string,
 *     encoder_model: string,
 *     decoder_model_merged: string,
 *   }
 * }}
 */
export const DETAIL_MODEL = {
  id: 'onnx-community/Florence-2-base-ft',
  dtype: {
    embed_tokens: 'fp16',
    vision_encoder: 'fp16',
    encoder_model: 'q4',
    decoder_model_merged: 'q4',
  },
};
