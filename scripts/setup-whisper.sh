#!/usr/bin/env bash
# Build the bundled whisper.cpp CLI + fetch the English model into vendor/whisper/.
# These artifacts are gitignored (binary + ~142MB model); run this once after
# cloning, and again to update. Requires: cmake, a C/C++ toolchain (Xcode CLT),
# git, curl.  Self-contained CPU build (Metal off) → no runtime .metallib dep.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/vendor/whisper"
MODEL="ggml-base.en.bin"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MODEL"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$DEST"

if ! command -v cmake >/dev/null 2>&1; then
  echo "error: cmake not found. Install it (e.g. 'brew install cmake') and re-run." >&2
  exit 1
fi

echo "==> Cloning whisper.cpp"
git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git "$WORK/whisper.cpp" >/dev/null 2>&1

echo "==> Building whisper-cli (CPU, static)"
cmake -S "$WORK/whisper.cpp" -B "$WORK/build" \
  -DGGML_METAL=OFF -DGGML_ACCELERATE=ON -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
  -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$WORK/build" -j --config Release --target whisper-cli >/dev/null

cp "$WORK/build/bin/whisper-cli" "$DEST/whisper-cli"
chmod +x "$DEST/whisper-cli"
echo "==> Installed $DEST/whisper-cli"

if [ ! -f "$DEST/$MODEL" ]; then
  echo "==> Downloading $MODEL (~142MB)"
  curl -L --fail -o "$DEST/$MODEL" "$MODEL_URL"
else
  echo "==> Model already present: $DEST/$MODEL"
fi

echo "==> Done. whisper.cpp ready in vendor/whisper/"
