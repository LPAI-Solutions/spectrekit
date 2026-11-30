/**
 * kit/see/transformers-loader.js
 *
 * Bridges kit/see/basic.js to the transformers.js object-detection
 * pipeline without importing transformers.js. The app injects the
 * pipeline function (from @huggingface/transformers), so this module
 * stays framework-free and testable with a stub.
 *
 * Why a loader indirection: basic.js expects a
 * `loadModel(modelId, { wasmPaths, onProgress })` function returning a
 * handle with `detect(image)`. transformers.js pipelines have a
 * different call shape; this module adapts it and normalises output to
 * RawDetection (box as frame fractions).
 *
 * References: REQ-4, design.md §2.1, tech.md (see basic model row)
 */

/**
 * Create a loadFlorence function bound to real transformers.js Florence-2
 * classes (Florence2ForConditionalGeneration and AutoProcessor).
 *
 * This factory keeps detail.js free of any transformers.js import while
 * still giving tests a clean stub injection point.
 *
 * Caption call sequence (team-validated):
 *   processor = await AutoProcessor.from_pretrained(id)
 *   model     = await Florence2ForConditionalGeneration.from_pretrained(
 *                 id, { dtype, device, progress_callback })
 *   inputs    = await processor(image, processor.construct_prompts(task))
 *   ids       = await model.generate({ ...inputs, max_new_tokens: 60 })
 *   text      = processor.batch_decode(ids, { skip_special_tokens: false })[0]
 *   result    = processor.post_process_generation(text, task, image.size)[task]
 *
 * @param {Object} opts
 * @param {Function} opts.Florence2ForConditionalGeneration - class with
 *   static from_pretrained(id, options) → Promise<model>
 * @param {Function} opts.AutoProcessor - class with
 *   static from_pretrained(id) → Promise<processor>
 * @returns {Function} loadFlorence(modelId, { dtype, device, onProgress })
 *   → Promise<{ caption(imageLike) → Promise<string> }>
 */
export function createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor }) {
  if (typeof Florence2ForConditionalGeneration !== 'function') {
    throw new TypeError(
      'createFlorenceLoader: Florence2ForConditionalGeneration must be a function/class',
    );
  }
  if (typeof AutoProcessor !== 'function') {
    throw new TypeError(
      'createFlorenceLoader: AutoProcessor must be a function/class',
    );
  }

  /**
   * Load Florence-2 and return a caption handle.
   *
   * @param {string} modelId - Hugging Face model id
   * @param {Object} [options]
   * @param {Object}   [options.dtype]      - per-component dtype map (team-validated mix)
   * @param {string}   [options.device]     - 'webgpu'
   * @param {Function} [options.onProgress] - receives { phase, loaded, total }
   * @returns {Promise<{ caption(imageLike): Promise<string> }>}
   */
  return async function loadFlorence(modelId, options = {}) {
    const { dtype, device = 'webgpu', onProgress } = options;

    if (typeof modelId !== 'string' || modelId === '') {
      throw new TypeError('loadFlorence: modelId must be a non-empty string');
    }

    /**
     * Forward a transformers.js progress_callback payload to onProgress.
     *
     * @param {{ status?: string, loaded?: number, total?: number }} data
     */
    function progress_callback(data) {
      if (typeof onProgress !== 'function') return;
      const status = data && data.status ? String(data.status) : 'progress';
      const phase =
        status === 'progress'  ? 'download' :
        status === 'done'      ? 'model-init' :
        status === 'initiate'  ? 'wasm-init' :
        'download';
      onProgress({
        phase,
        loaded: Number(data && data.loaded) || 0,
        total:  Number(data && data.total)  || 0,
      });
    }

    const TASK = '<CAPTION>';

    // Load processor first (no progress; smaller, metadata only).
    const processor = await AutoProcessor.from_pretrained(modelId);

    // Load model — this triggers the large (~400 MB) download.
    const model = await Florence2ForConditionalGeneration.from_pretrained(modelId, {
      dtype,
      device,
      progress_callback,
    });

    return {
      /**
       * Generate a caption for a single image.
       *
       * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} imageLike
       * @returns {Promise<string>}
       */
      async caption(imageLike) {
        const inputs = await processor(imageLike, processor.construct_prompts(TASK));
        const ids    = await model.generate({ ...inputs, max_new_tokens: 60 });
        const text   = processor.batch_decode(ids, { skip_special_tokens: false })[0];
        return processor.post_process_generation(text, TASK, imageLike.size)[TASK];
      },
    };
  };
}

/**
 * Create a loadModel function bound to a transformers.js pipeline.
 *
 * @param {Function} pipeline - transformers.js `pipeline` function,
 *   injected by the app. Signature:
 *   pipeline(task, modelId, options) → Promise<detector>
 *   The detector is called as detector(image, options) → Promise<raw[]>.
 * @returns {Function} loadModel(modelId, { wasmPaths, onProgress, dtype })
 */
export function createTransformersLoader(pipeline) {
  if (typeof pipeline !== 'function') {
    throw new TypeError(
      'transformers-loader: pipeline must be a function',
    );
  }

  /**
   * Load a D-FINE object-detection model.
   *
   * @param {string} modelId - Hugging Face id, e.g. BASIC_MODEL.id
   * @param {Object}  [options]
   * @param {string}  [options.wasmPaths]  - base URL for self-hosted ONNX
   *   Runtime WASM files (passed to the runtime before load)
   * @param {Function} [options.onProgress] - receives
   *   { phase, loaded, total } progress events from the pipeline
   * @param {string}  [options.dtype='q8'] - quantisation, 'q8' or 'fp32'
   * @returns {Promise<{ detect: Function }>} handle for basic.js
   */
  return async function loadModel(modelId, options = {}) {
    const { wasmPaths, onProgress, dtype = 'q8' } = options;

    if (typeof modelId !== 'string' || modelId === '') {
      throw new TypeError('transformers-loader: modelId must be a non-empty string');
    }

    // wasmPaths: the app sets env.backends.onnx.wasm.wasmPaths on the
    // transformers.js import it injects, before calling loadModel. The
    // parameter is kept in the signature so the same call shape works
    // for both browser and Node (stub) environments.
    if (wasmPaths !== undefined && typeof wasmPaths !== 'string') {
      throw new TypeError('transformers-loader: wasmPaths must be a string when provided');
    }

    /**
     * Forward a transformers.js progress_callback payload to onProgress
     * as a { phase, loaded, total } event.
     *
     * @param {{ status?: string, file?: string,
     *           progress?: number, loaded?: number, total?: number }} data
     */
    function progress_callback(data) {
      if (typeof onProgress !== 'function') return;
      const status = data && data.status ? String(data.status) : 'download';
      const phase =
        status === 'progress' ? 'download' :
        status === 'done'    ? 'model-init' :
        status === 'initiate' ? 'wasm-init' :
        'download';
      onProgress({
        phase,
        loaded: Number(data && data.loaded) || 0,
        total: Number(data && data.total) || 0,
      });
    }

    const detector = await pipeline('object-detection', modelId, {
      device: 'wasm',
      dtype,
      progress_callback,
    });

    if (!detector || typeof detector !== 'function') {
      throw new TypeError(
        'transformers-loader: pipeline() must return a callable detector',
      );
    }

    return {
      /**
       * Run detection on one frame.
       *
       * The pipeline is called with threshold 0 so basic.js applies the
       * configured model threshold (kit/config.js) itself; percentage:
       * true yields box coordinates as fractions of frame size.
       *
       * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} image
       * @returns {Promise<RawDetection[]>}
       */
      async detect(image) {
        const raws = await detector(image, {
          threshold: 0,
          percentage: true,
        });

        if (!Array.isArray(raws)) {
          throw new TypeError(
            'transformers-loader: detector must return an array',
          );
        }

        // Map {label, score, box:{xmin,ymin,xmax,ymax}} (fractions)
        // → {label, score, box:{x,y,w,h}} (fractions).
        return raws.map((raw) => {
          const b = raw && raw.box ? raw.box : { xmin: 0, ymin: 0, xmax: 0, ymax: 0 };
          const xmin = Number(b.xmin) || 0;
          const ymin = Number(b.ymin) || 0;
          const xmax = Number(b.xmax) || 0;
          const ymax = Number(b.ymax) || 0;
          return {
            label: String(raw && raw.label),
            score: Number(raw && raw.score) || 0,
            box: {
              x: xmin,
              y: ymin,
              w: xmax - xmin,
              h: ymax - ymin,
            },
          };
        });
      },
    };
  };
}
