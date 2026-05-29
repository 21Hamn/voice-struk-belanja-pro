#!/usr/bin/env bash
set -e

UNAME="$(uname -s)"
PYTHON_CMD="python3"
PIP_CMD="pip"
ACTIVATE_CMD="bin/activate"
case "$UNAME" in
  MINGW*|MSYS*|CYGWIN*) PYTHON_CMD="python"; ACTIVATE_CMD="Scripts/activate" ;;
  Darwin*) PYTHON_CMD="python3"; ACTIVATE_CMD="bin/activate" ;;
  Linux*) PYTHON_CMD="python3"; ACTIVATE_CMD="bin/activate" ;;
esac

PY_VER=$($PYTHON_CMD -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
$PYTHON_CMD -c "import sys; exit(0 if sys.version_info >= (3,9) else 1)" || { echo "Python minimal 3.9, terdeteksi $PY_VER"; exit 1; }
NODE_MAJOR=$(node --version | sed 's/v//' | cut -d. -f1)
[ "$NODE_MAJOR" -ge 16 ] || { echo "Node minimal 16"; exit 1; }

[ -f .env ] && export $(grep -v '^#' .env | xargs)
export HF_HUB_DISABLE_SYMLINKS_WARNING=1

BACKUP_DIR="backups/$(date +%Y-%m-%d_%H-%M)"
mkdir -p "$BACKUP_DIR"
cp data/*.json "$BACKUP_DIR/" 2>/dev/null || true
ls -dt backups/*/ 2>/dev/null | tail -n +8 | xargs rm -rf 2>/dev/null || true

if [ ! -d "local_stt/.venv" ]; then
  $PYTHON_CMD -m venv local_stt/.venv
fi
source local_stt/.venv/$ACTIVATE_CMD
pip install -r local_stt/requirements.txt -q --disable-pip-version-check

[ ! -d node_modules ] && npm install --silent

echo "→ Menjalankan unit tests..."
node tests/test_nominal.js || { echo "GAGAL: test_nominal.js"; exit 1; }
node tests/test_intent.js  || { echo "GAGAL: test_intent.js";  exit 1; }
node tests/test_fuzzy.js   || { echo "GAGAL: test_fuzzy.js";   exit 1; }
node tests/test_order_edit.js || { echo "GAGAL: test_order_edit.js"; exit 1; }
echo "✓ Semua unit test lulus"

MODEL=${WHISPER_MODEL:-"auto"}
echo "Model Whisper: $MODEL"
echo "Estimasi ukuran unduhan:"
echo "  tiny: ~75MB | base: ~145MB | small: ~466MB"
echo "  medium: ~1.5GB | large-v3: ~3GB | distil-large-v3: ~1.5GB"

cd local_stt
nohup $PYTHON_CMD stt_server.py > stt_server.log 2>&1 &
STT_PID=$!
cd ..
echo $STT_PID > .stt_pid

echo "→ Menunggu STT server..."
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8765/health > /dev/null 2>&1; then
    echo "✓ STT server siap (${i}×2s = $((i*2))s)"
    break
  fi
  if [ $i -eq 60 ]; then
    echo "GAGAL: STT server tidak merespon setelah 120 detik"
    echo "=== Log terakhir ==="
    tail -n 60 local_stt/stt_server.log
    kill $STT_PID 2>/dev/null
    exit 1
  fi
  sleep 2
done

echo ""
echo "======================================"
echo "  Voice POS Pro — Siap Digunakan"
echo "======================================"
echo "  POS  : http://localhost:3000"
echo "  STT  : http://127.0.0.1:8765"
echo "  Log  : local_stt/stt_server.log"
echo ""
echo "  Opsi:"
echo "  WHISPER_MODEL=base ./run.sh"
echo "  WHISPER_MODEL=small ./run.sh"
echo "  WHISPER_MODEL=distil-large-v3 ./run.sh"
echo "  WHISPER_DEVICE=cuda WHISPER_COMPUTE=int8_float16 ./run.sh"
echo ""
echo "  Debug:"
echo "  curl http://127.0.0.1:8765/health | python3 -m json.tool"
echo "  tail -f local_stt/stt_server.log"
echo "======================================"

trap 'echo "→ Menghentikan..."; kill $(cat .stt_pid 2>/dev/null) 2>/dev/null; exit 0' INT

node server.js
