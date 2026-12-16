#!/usr/bin/env bash
# Assemble promo/build/frames (240 i/s) et promo/build/audio.wav en promo/RepEAT-pub.mp4 (60 i/s, flou de mouvement sur 4 sous-images).
# Image finale k = moyenne des sous-images 4k-3..4k : mêmes fenêtres que TQ() dans index.html (valeurs affichées figées).
set -euo pipefail
cd "$(dirname "$0")"
FPS="${FPS:-240}"
BLUR=$((FPS / 60))
WEIGHTS=$(printf '1 %.0s' $(seq "$BLUR"))
ffmpeg -y -loglevel error -framerate "$FPS" -i build/frames/f%05d.jpg -i build/audio.wav \
  -vf "tmix=frames=${BLUR}:weights='${WEIGHTS% }',select='eq(mod(n\,${BLUR})\,0)',setpts=N/(60*TB),format=yuv420p" -r 60 \
  -af "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000" \
  -c:v libx264 -preset slow -crf 16 -profile:v high \
  -c:a aac -b:a 192k -movflags +faststart -shortest RepEAT-pub.mp4
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate:format=duration,size -of compact RepEAT-pub.mp4
