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

# --- model inventory from .kiro/steering/tech.md --------------------------
# (Sizes per tech.md steering; kit/ is not implemented yet.)
{
    echo "📊 model-size-check (${BUDGET_MB} MB budget from .kiro/specs/spectrekit-core)"
    echo ""
    echo "Models per steering (see tech.md):"
    echo "   110.0 MB  Florence-2-base-ft (q4f16, detail mode, WebGPU only)"
    echo "    20.0 MB  COCO-SSD lite or EfficientDet-Lite0 (basic mode, WASM)"
    echo "    30.0 MB  Moonshine tiny int8 (hear)"
    echo "    40.0 MB  Whisper tiny.en (hear fallback)"
    echo "    82.0 MB  Kokoro-82M (speak fallback, mandatory without local voice)"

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
    echo "Total (est.): 282.0 MB of ${BUDGET_MB}.0 MB (113%)"
    echo "⚠️  Close to / over budget — this includes the Whisper fallback."
    echo "    Detail mode (Florence-2) + basic (COCO-SSD) + Moonshine + Kokoro = 242 MB (97%)."
    echo "    If Whisper fallback is included the budget is exceeded by 32 MB."
    echo "    Consider whether the Whisper fallback is required."
    echo ""
    echo "NOTE: kit/ is not implemented yet — listing spec'd model sizes only."
}
exit 0
