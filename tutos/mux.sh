#!/usr/bin/env bash
# Assemble l'image (build/out/<slug>.video.mp4, 60 i/s) et le son (audio.py) en tutos/videos/<slug>.mp4.
# Usage : tutos/mux.sh <slug>...
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p videos
for slug in "$@"; do
  python3 audio.py "$slug"
  ffmpeg -y -loglevel error -i "build/out/$slug.video.mp4" -i "build/out/$slug.wav" \
    -map 0:v -map 1:a -c:v copy -af "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000" -c:a aac -b:a 160k \
    -movflags +faststart -shortest "videos/$slug.mp4"
  ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate:format=duration,size -of compact "videos/$slug.mp4"
done
