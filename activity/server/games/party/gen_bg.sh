#!/bin/bash
# 背景畫圖：bash gen_bg.sh dixit 80   或   bash gen_bg.sh doodle 50（輸出到 /tmp/gen_<種類>.log）
cd "$(dirname "$0")"
setsid nohup node genart.mjs "$1" "$2" > "/tmp/gen_$1.log" 2>&1 &
echo "started $1 $2"
