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

# Two budgets (MB):
#   always loaded (basic + speech): 60
#   optional on request (detail):   250
ALWAYS_BUDGET_MB=60
OPTIONAL_BUDGET_MB=250
BASIC_MB=11.2
SPEECH_MB=32.1
DETAIL_MB=223.0

# --- model inventory from kit/config.js ------------------------------------
# Sizes: D-FINE small q8 from kit/config.js; Moonshine and Florence-2 as
# stated in README.md (measured download of the speech model: 32.1 MB).
{
    echo "📊 model-size-check (budgets: always loaded ${ALWAYS_BUDGET_MB} MB, optional on request ${OPTIONAL_BUDGET_MB} MB)"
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
    awk -v basic="$BASIC_MB" -v speech="$SPEECH_MB" -v detail="$DETAIL_MB" \
        -v ab="$ALWAYS_BUDGET_MB" -v ob="$OPTIONAL_BUDGET_MB" 'BEGIN {
        always = basic + speech
        printf "Always loaded (basic + speech): %.1f MB of %d MB (%d%%).\n", always, ab, always * 100 / ab
        if (always > ab) printf "⚠️  Always-loaded models are over the budget by %.1f MB.\n", always - ab
        printf "Optional on request (Detail):   %.1f MB of %d MB (%d%%).\n", detail, ob, detail * 100 / ob
        if (detail > ob) printf "⚠️  The detail model is over its budget by %.1f MB.\n", detail - ob
    }'
}
exit 0
