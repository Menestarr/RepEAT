#!/usr/bin/env bash
# Planche contact des aperçus d'un tutoriel : tutos/sheet.sh <dossier .preview> [colonnes] [début] [nombre]
set -euo pipefail
dir="$1"; cols="${2:-6}"; start="${3:-0}"; n="${4:-12}"
list=$(ls "$dir"/t*.jpg | sort | tail -n +$((start + 1)) | head -n "$n")
rows=$(( (n + cols - 1) / cols ))
out="$dir/../$(basename "$dir" .preview).sheet-$start.jpg"
args=(); for f in $list; do args+=(-i "$f"); done
k=$(echo "$list" | wc -l)
filter=""; for i in $(seq 0 $((k - 1))); do filter+="[$i:v]scale=360:-1,drawtext=text='$(basename $(echo "$list" | sed -n "$((i+1))p") .jpg)':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.5[v$i];"; done
inputs=""; for i in $(seq 0 $((k - 1))); do inputs+="[v$i]"; done
layout=""; for i in $(seq 0 $((k - 1))); do c=$((i % cols)); r=$((i / cols)); layout+="$((c * 360))_$((r * 640))|"; done
ffmpeg -y -loglevel error "${args[@]}" -filter_complex "${filter}${inputs}xstack=inputs=$k:layout=${layout%|}:fill=black" -frames:v 1 -q:v 3 "$out"
echo "$out"
