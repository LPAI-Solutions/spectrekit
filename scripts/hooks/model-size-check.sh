#!/bin/sh
# model-size-check.sh — userPromptSubmit hook, POSIX sh port of model-size-check.js
#
# Fires on every user prompt but only produces output when the prompt
# contains a trigger phrase (model size / model-size / size check /
# model budget), so the user can invoke it by typing e.g. "run model size check".
#
# Non-blocking: exit 0 always.  STDOUT added to agent context.

raw=$(cat)

# --- extract prompt text ---------------------------------------------------
prompt=$(printf '%s' "$raw" | sed -n 's/.*"prompt"[[:space:]]*:[[:space:]]*"//p' \
         | sed -e 's/".*//' -e 'y/ABCDEFGHIJKLMNOPQRSTUVWXYZ/abcdefghijklmnopqrstuvwxyz/' \
         || true)

# Check for trigger keywords.
triggered=0
printf '%s' "$prompt" | grep -qiE 'model[- ]?size|modelsize|size check|model budget' && triggered=1

if [ "$triggered" -eq 0 ]; then
    exit 0
fi

# Budget: 250 MB = 262144000 bytes
BUDGET_MB=250

# --- model inventory from kit/config.js ------------------------------------
# Sizes: D-FINE small q8 from kit/config.js; Moonshine and Florence-2 as
# stated in README.md (measured download of the speech model: 32.1 MB).
{
    echo "📊 model-size-check (${BUDGET_MB} MB budget from .kiro/specs/spectrekit-core)"
    echo ""
    echo "Models in use (kit/config.js):"
    echo "    11.2 MB  D-FINE small q8, onnx-community/dfine_s_coco-ONNX (basic mode, WASM)"
    echo "    32.1 MB  moonshine-tiny q8, onnx-community/moonshine-tiny-ONNX (Find by Voice)"
    echo "   223.0 MB  Florence-2-base-ft, onnx-community/Florence-2-base-ft (detail mode, WebGPU only, loads on the Detail button)"
    echo "             dtype mix: embed_tokens fp16, vision_encoder fp16, encoder_model q4, decoder_model_merged q4"
    echo "       n/a   whisper-tiny.en q8, onnx-community/whisper-tiny.en (loads only if Moonshine fails; size not measured, not in the total)"

    # Check for actual local model files in kit/ or any cache subdirectory.
    local_models=$(find kit/ -type f \( -name '*.onnx' -o -name '*.bin' -o -name '*.gguf' \
                    -o -name '*.safetensors' -o -name '*.tflite' \) 2>/dev/null || true)

    if [ -n "$local_models" ]; then
        echo ""
        echo "Local model files (kit/):"
        # du -k gives KiB; convert to MB for display.
        printf '%s\n' "$local_models" | while IFS= read -r f; do
            kb=$(du -k "$f" 2>/dev/null | cut -f1)
            mb=$(printf '%s' "$kb" | awk '{printf "%.1f MB", $1/1024}')
            printf '  %s  %s\n' "$mb" "$f"
        done
    fi

    echo ""
    echo "Basic mode + speech: 43.3 MB. With Detail: 266.3 MB of ${BUDGET_MB}.0 MB (107%)."
    echo "⚠️  The three models together are over the budget by 16.3 MB; Detail is optional and loads only on request."
}
exit 0
