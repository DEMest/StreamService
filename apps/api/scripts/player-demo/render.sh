#!/bin/sh
set -eu
cd /out
# Один и тот же кадр во всех вариантах качества. Разные цвета и частоты позволяют
# заметить неверное кадрирование и одновременный звук нескольких плееров.
panel() {
  printf "drawbox=x=%s:y=%s:w=%s:h=%s:color=%s:t=fill,drawtext=fontfile=/font.ttf:text='MAT %s':x=%s:y=%s:fontsize=62:fontcolor=white" \
    "$1" "$2" "$3" "$4" "$5" "$6" "$(($1+32))" "$(($2+26))"
}
for mat in 1 2 3 4 composite; do
  case "$mat" in
    1) color=0x9E2131; height=1080; tone=330 ;;
    2) color=0x145CA3; height=720; tone=440 ;;
    3) color=0x187052; height=720; tone=554 ;;
    4) color=0x904411; height=480; tone=660 ;;
    composite) height=1080; tone=392 ;;
  esac
  if [ "$mat" = composite ]; then
    filter="$(panel 0 0 960 540 0x9E2131 1),$(panel 960 0 960 540 0x145CA3 2),$(panel 0 540 960 540 0x187052 3),$(panel 960 540 960 540 0x904411 4)"
  else
    filter="$(panel 0 0 1920 1080 "$color" "$mat")"
  fi
  # Бегущие полосы на всех четырёх четвертях видны даже в миниатюре.
  filter="$filter,drawgrid=w=240:h=135:t=2:c=white@0.14"
  for x in 0 960; do
    for y in 0 540; do
      filter="$filter,drawtext=fontfile=/font.ttf:text='%{pts\\:hms}':x=$((x+180)):y=$((y+210)):fontsize=78:fontcolor=white"
      filter="$filter,drawtext=fontfile=/font.ttf:text='>>>':x=$x+mod(t*210\\,760):y=$((y+370)):fontsize=72:fontcolor=yellow"
    done
  done
  mkdir -p "$mat"
  for size in "$height" 360; do
    dir="$mat/$size"
    mkdir -p "$dir"
    ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i color=size=1920x1080:rate=15 \
      -f lavfi -i "sine=frequency=$tone:sample_rate=48000" -t 32 \
      -vf "$filter,scale=-2:$size" -af 'volume=0.25' -c:a aac -b:a 64k \
      -c:v libx264 -threads 3 -preset ultrafast -crf 24 -pix_fmt yuv420p -g 30 -sc_threshold 0 \
      -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_filename "$dir/%02d.ts" "$dir/vod.m3u8"
  done
done
