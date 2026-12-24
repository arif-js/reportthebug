#!/usr/bin/env bash
# Joins the demo videos from demo-out/ into docs/media/demo.gif with ffmpeg.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p docs/media
list="$(mktemp)"
for f in demo-out/*.webm; do echo "file '$PWD/$f'" >> "$list"; done
ffmpeg -y -loglevel error -f concat -safe 0 -i "$list" -c:v libvpx-vp9 -b:v 2M demo-out/joined.webm
ffmpeg -y -loglevel error -i demo-out/joined.webm -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" docs/media/demo.gif
rm -f "$list"
ls -la docs/media/demo.gif
