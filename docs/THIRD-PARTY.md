# Third-party models and libraries

SpectreKit's own code is MIT. It downloads or ships the following third-party parts. Licenses were checked on 2026-11-30 (Whisper: 2026-12-04) on the model card and in the original repository; links point to the sources.

## Models (downloaded once from huggingface.co, then cached in the browser)

| Block | Model (ONNX build) | Original | License | Size used |
|---|---|---|---|---|
| see, basic mode | [onnx-community/dfine_s_coco-ONNX](https://huggingface.co/onnx-community/dfine_s_coco-ONNX) (D-FINE small, default) · alternative for slow devices: [onnx-community/dfine_n_coco-ONNX](https://huggingface.co/onnx-community/dfine_n_coco-ONNX) (D-FINE nano), one line in `kit/config.js` | [ustc-community/dfine-small-coco](https://huggingface.co/ustc-community/dfine-small-coco), [ustc-community/dfine-nano-coco](https://huggingface.co/ustc-community/dfine-nano-coco), code [Peterande/D-FINE](https://github.com/Peterande/D-FINE) | Apache-2.0 | 11.2 MB (small, q8) · 15.3 MB (nano, fp32) |
| see, detail mode (WebGPU only, loads on the "Detail" button) | [onnx-community/Florence-2-base-ft](https://huggingface.co/onnx-community/Florence-2-base-ft) | [microsoft/Florence-2-base-ft](https://huggingface.co/microsoft/Florence-2-base-ft) | MIT | ≈ 357 MB (the fp16/q4 mix in `kit/config.js`; sum of the four files on Hugging Face) |
| hear, fallback (loads only if Whisper fails) | [onnx-community/moonshine-tiny-ONNX](https://huggingface.co/onnx-community/moonshine-tiny-ONNX) | [UsefulSensors/moonshine-tiny](https://huggingface.co/UsefulSensors/moonshine-tiny), [moonshine-ai/moonshine](https://github.com/moonshine-ai/moonshine) | MIT | 28.2 MB (q8) |
| hear (default since 4 Dec) | [onnx-community/whisper-tiny.en](https://huggingface.co/onnx-community/whisper-tiny.en) | [openai/whisper-tiny.en](https://huggingface.co/openai/whisper-tiny.en) | Apache-2.0 (both model pages, checked 4 Dec) | 40.8 MB (q8) |

Speech output uses only the voices installed on the device (`speechSynthesis`, local voices only). A Kokoro-82M fallback was planned and then removed in Kiro run 74 because no app used it; no speech model is downloaded for speaking.

**Rejected for licensing:** YOLOv10n ([onnx-community/yolov10n](https://huggingface.co/onnx-community/yolov10n), [THU-MIG/yolov10](https://github.com/THU-MIG/yolov10)) is AGPL-3.0. It was the fastest candidate in our measurement but is not compatible with shipping as the default of an MIT kit.

## Libraries (self-hosted, no CDN)

| Library | Version | License |
|---|---|---|
| [@huggingface/transformers](https://github.com/huggingface/transformers.js) (transformers.js) | 4.3.2 | Apache-2.0 |
| [onnxruntime-web](https://github.com/microsoft/onnxruntime) (WASM files) | 1.31.0-dev | MIT |
| [fast-check](https://github.com/dubzzz/fast-check) (tests only, devDependency) | 3.23.2 | MIT |

## Why D-FINE small (measured 2026-11-30 on a 4-core Intel Core i5 MacBook Pro, Chrome, WASM, 10 test images)

| Candidate | License | Size | Median per image | Right of 10 |
|---|---|---|---|---|
| yolos-tiny q8 | Apache-2.0 | 9.7 MB | 13.4 s | 9 |
| YOLOv10n fp32 | **AGPL-3.0, rejected** | 9.4 MB | 0.26 s | 8 |
| **D-FINE small q8 (chosen)** | Apache-2.0 | 11.2 MB | 1.34 s | 8 |
| D-FINE nano fp32, threshold 0.3 | Apache-2.0 | 15.3 MB | 0.74 s | 7 |
| RT-DETRv2 r18 q8 | Apache-2.0 | 21.0 MB | 2.14 s | 6 |

COCO-SSD lite and EfficientDet-Lite0, named in the first spec, are not published as ONNX for transformers.js. The target was ≤ 1 s and ≥ 8 of 10; D-FINE small misses the time by 0.34 s on this older Intel machine and is to be re-measured on Apple Silicon.
