#!/usr/bin/env bash
# Schneidet eine eigene Audio-Datei zu und entfernt ALLE ID3/Metadaten!
# Aufruf: ./scripts/prepare_audio.sh <eingabe.mp3> <ausgabe_name.mp3> [start_sekunden] [dauer_sekunden]
# Beispiel: ./scripts/prepare_audio.sh ~/musik/song.mp3 track_001.mp3 30 40

set -euo pipefail

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg ist nicht installiert. Installieren mit: sudo apt update && sudo apt install -y ffmpeg"
  exit 1
fi

if [ "$#" -lt 2 ]; then
  echo "Aufruf: $0 <eingabe_datei> <zielname_in_media_audio.mp3> [start_sek=30] [dauer_sek=40]"
  exit 1
fi

INPUT="$1"
OUTPUT="media/audio/$(basename "$2")"
START="${3:-30}"
DURATION="${4:-40}"

mkdir -p media/audio
ffmpeg -y -ss "$START" -t "$DURATION" -i "$INPUT"   -map_metadata -1 -vn -acodec libmp3lame -q:a 4   "$OUTPUT"

echo "Fertig (ohne Metadaten): $OUTPUT"
