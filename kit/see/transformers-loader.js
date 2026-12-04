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
 * @param {Function} [opts.RawImage] - the transformers.js RawImage class;
 *   needed on the browser path to convert a camera <video> frame.
 * @param {Function} [opts.createCanvas] - canvas factory (tests); defaults
 *   to OffscreenCanvas, then document.createElement('canvas').
 * @returns {Function} loadFlorence(modelId, { dtype, device, onProgress })
 *   → Promise<{ caption(imageLike) → Promise<string> }>
 */
export function createFlorenceLoader({
  Florence2ForConditionalGeneration,
  AutoProcessor,
  RawImage,
  createCanvas,
}) {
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
  if (RawImage !== undefined
      && (typeof RawImage !== 'function'
          || typeof RawImage.fromCanvas !== 'function')) {
    throw new TypeError(
      'createFlorenceLoader: RawImage must be the transformers.js RawImage '
        + 'class (with a static fromCanvas)',
    );
  }

  /** Reused scratch canvas for video frames, created lazily. */
  let _canvas = null;

  /**
   * Draw a video / canvas / ImageData frame onto the scratch canvas and
   * wrap it in a RawImage (the processor does not accept a <video>).
   * Same approach as the basic loader (F1); the frame lives only inside
   * caption().
   *
   * @param {object} image
   * @returns {RawImage}
   */
  function toRawImage(image) {
    const width = Number(image?.videoWidth) || Number(image?.width) || 0;
    const height = Number(image?.videoHeight) || Number(image?.height) || 0;
    if (!(width > 0) || !(height > 0)) {
      throw new Error(
        'createFlorenceLoader: cannot determine the frame size of the input '
          + '(expected videoWidth/videoHeight or width/height > 0)',
      );
    }
    if (!_canvas) {
      if (typeof createCanvas === 'function') _canvas = createCanvas();
      else if (typeof globalThis.OffscreenCanvas === 'function') {
        _canvas = new globalThis.OffscreenCanvas(1, 1);
      } else if (globalThis.document?.createElement) {
        _canvas = globalThis.document.createElement('canvas');
      }
    }
    if (!_canvas || typeof _canvas.getContext !== 'function') {
      throw new Error(
        'createFlorenceLoader: no canvas available to convert the video frame',
      );
    }
    _canvas.width = width;   // resizing also clears previous content
    _canvas.height = height;
    _canvas.getContext('2d').drawImage(image, 0, 0);
    return RawImage.fromCanvas(_canvas);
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

    // Load model — this triggers the large (~357 MB) download.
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
        // The processor needs a RawImage; a <video> frame is converted
        // first. Without the RawImage class (Node stubs) other inputs pass
        // through unchanged, but a video element fails loudly.
        let image = imageLike;
        if (RawImage) {
          if (!(imageLike instanceof RawImage)) image = toRawImage(imageLike);
        } else if (Number(imageLike?.videoWidth) > 0) {
          throw new Error(
            'createFlorenceLoader: a video frame needs a RawImage; pass the '
              + 'transformers.js RawImage class to createFlorenceLoader',
          );
        }
        const inputs = await processor(image, processor.construct_prompts(TASK));
        const ids    = await model.generate({ ...inputs, max_new_tokens: 60 });
        const text   = processor.batch_decode(ids, { skip_special_tokens: false })[0];
        return processor.post_process_generation(text, TASK, image.size)[TASK];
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
 * @param {Object} [deps] - browser dependencies (F1 fix):
 * @param {Function} [deps.RawImage] - the transformers.js `RawImage`
 *   class. Required to convert video/canvas frames: the pipeline
 *   rejects HTMLVideoElement ("Unsupported input type: object").
 *   When absent (Node stub path) non-video inputs are passed through
 *   unchanged, but a video-like input throws a clear Error — the raw
 *   element is never silently handed to the pipeline.
 * @param {Function} [deps.createCanvas] - canvas factory for tests.
 *   Defaults to OffscreenCanvas, then document.createElement('canvas').
 * @returns {Function} loadModel(modelId, { wasmPaths, onProgress, dtype })
 */
export function createTransformersLoader(pipeline, { RawImage, createCanvas } = {}) {
  if (typeof pipeline !== 'function') {
    throw new TypeError(
      'transformers-loader: pipeline must be a function',
    );
  }
  if (RawImage !== undefined
      && (typeof RawImage !== 'function'
          || typeof RawImage.fromCanvas !== 'function')) {
    throw new TypeError(
      'transformers-loader: RawImage must be the transformers.js RawImage '
        + 'class (with a static fromCanvas), so video frames can be '
        + 'converted before the pipeline call',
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

    // ── F1 fix: frame → RawImage conversion ────────────────────────────────
    //
    // transformers.js pipelines reject an HTMLVideoElement
    // ("Unsupported input type: object"), so every frame must arrive as a
    // RawImage. Video/canvas/ImageData frames are drawn onto ONE reused
    // scratch canvas; nothing is stored after the detect() call returns
    // (privacy: no frame is kept).

    /** Reused scratch canvas, created lazily. @type {HTMLCanvasElement|OffscreenCanvas|null} */
    let _canvas = null;

    /**
     * Create the scratch canvas (injected factory, OffscreenCanvas, or
     * document canvas).
     * @returns {object} canvas with width/height and getContext('2d')
     */
    function _getCanvas() {
      if (_canvas) return _canvas;
      if (typeof createCanvas === 'function') {
        _canvas = createCanvas();
      } else if (typeof globalThis.OffscreenCanvas === 'function') {
        _canvas = new globalThis.OffscreenCanvas(1, 1);
      } else if (globalThis.document?.createElement) {
        _canvas = globalThis.document.createElement('canvas');
      }
      if (!_canvas || typeof _canvas.getContext !== 'function') {
        throw new Error(
          'transformers-loader: no canvas available to convert the video '
            + 'frame; inject createCanvas via '
            + 'createTransformersLoader(pipeline, { RawImage, createCanvas })',
        );
      }
      return _canvas;
    }

    /**
     * Frame dimensions: video.videoWidth/videoHeight, else canvas /
     * ImageData width/height.
     * @param {object} image
     * @returns {{width: number, height: number}}
     */
    function _frameSize(image) {
      const width =
        Number(image?.videoWidth) || Number(image?.width) || 0;
      const height =
        Number(image?.videoHeight) || Number(image?.height) || 0;
      if (!(width > 0) || !(height > 0)) {
        throw new Error(
          'transformers-loader: cannot determine the frame size of the '
            + 'input (expected videoWidth/videoHeight or width/height > 0)',
        );
      }
      return { width, height };
    }

    /**
     * Draw the current frame onto the scratch canvas and wrap it in a
     * RawImage. The canvas is reused; only the returned RawImage holds
     * the frame data, and it lives only inside detect().
     *
     * @param {object} image - video element, canvas or ImageData
     * @returns {RawImage}
     */
    function _toRawImage(image) {
      const { width, height } = _frameSize(image);
      const canvas = _getCanvas();
      canvas.width = width;   // resizing also clears previous content
      canvas.height = height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return RawImage.fromCanvas(canvas);
    }

    return {
      /**
       * Run detection on one frame.
       *
       * The pipeline is called with threshold 0 so basic.js applies the
       * configured model threshold (kit/config.js) itself; percentage:
       * true yields box coordinates as fractions of frame size.
       *
       * @param {RawImage|ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} image
       * @returns {Promise<RawDetection[]>}
       */
      async detect(image) {
        // F1: the pipeline only accepts a RawImage. Convert video /
        // canvas / ImageData frames; never pass a raw element through.
        let input = image;
        if (RawImage) {
          if (!(image instanceof RawImage)) {
            input = _toRawImage(image);
          }
        } else if (Number(image?.videoWidth) > 0) {
          // Browser path without the injected RawImage class: fail
          // loudly instead of handing the element to the pipeline.
          throw new Error(
            'transformers-loader: a video frame needs a RawImage; pass '
              + 'the transformers.js RawImage class via '
              + 'createTransformersLoader(pipeline, { RawImage }) '
              + '(F1, "Unsupported input type: object")',
          );
        }

        const raws = await detector(input, {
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
