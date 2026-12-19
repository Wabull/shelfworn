#!/bin/sh
# web/tools/sheet.sh out.jpg height file...: pictures side by side, to look at many at once.
out=$1; h=$2; shift 2; n=$#
[ "$n" = 1 ] && { ffmpeg -v error -y -i "$1" -vf "scale=-2:$h" "$out"; exit; }
in=""; f=""; k=0; l=""
for p in "$@"; do in="$in -i $p"; f="$f[$k]scale=-2:$h[a$k];"; l="$l[a$k]"; k=$((k+1)); done
ffmpeg -v error -y $in -filter_complex "$f${l}hstack=inputs=$n" "$out"
