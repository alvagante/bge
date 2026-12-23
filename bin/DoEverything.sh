#!/bin/bash

# Auto-detach so the script survives SSH disconnects.
# Set BGE_NO_DETACH=1 to disable this behavior for debugging.
if [[ -z "${BGE_NO_DETACH:-}" && -t 1 ]]; then
    LOG_DIR="${HOME}/.cache/bge"
    mkdir -p "$LOG_DIR"
    TS="$(date +%F_%H-%M-%S)"
    LOG_FILE="$LOG_DIR/DoEverything_${TS}.log"
    PID_FILE="$LOG_DIR/DoEverything_${TS}.pid"

    export BGE_NO_DETACH=1
    trap '' HUP
    setsid "$0" "$@" >>"$LOG_FILE" 2>&1 < /dev/null &
    echo $! > "$PID_FILE"
    echo "Detached. PID $(cat "$PID_FILE"), log: $LOG_FILE"
    exit 0
fi

#BGE_DIR="/Users/al/Library/CloudStorage/OneDrive-Personal/BGE"
BGE_DIR="/home/al/rclone/onedrive/BGE"
GIT_DIR=$(git rev-parse --show-toplevel) || exit "$?"
EPISODES_DIR="${BGE_DIR}/Episodes"
SCRIPT_DIR="${GIT_DIR}/bin"

if [[ -z "${VIRTUAL_ENV:-}" && -x "$GIT_DIR/.venv/bin/python3" ]]; then
    export PATH="$GIT_DIR/.venv/bin:$PATH"
fi

# Function to highlight text in bold
bold() {
    echo -e "\033[1m$1\033[0m"
}

bold "Converting episode MP4 files to MP3 files in $EPISODES_DIR"
bash "$SCRIPT_DIR/ConvertfromMP4toMP3.sh" "$EPISODES_DIR" "$GIT_DIR/assets/texts" || exit "$?"

bold "Converting MP3 files to TXT files in $EPISODES_DIR"
"$SCRIPT_DIR/ConvertTimeboltedfromMP3toTXT.sh" "$EPISODES_DIR" "$GIT_DIR/assets/texts" || exit "$?"
bash "$SCRIPT_DIR/ConvertfromMP3toTXT.sh" "$EPISODES_DIR" "$GIT_DIR/assets/texts" || exit "$?"

bold "Get YouTube data in $EPISODES_DIR"
$SCRIPT_DIR/GenerateYouTubeData.sh "$EPISODES_DIR" "$GIT_DIR/assets/texts"

bold "Summarising TXT files in ${GIT_DIR}/assets/texts"
$SCRIPT_DIR/GenerateSummaries.sh "${GIT_DIR}/assets/texts"

bold "Extracting hashtags from summary TXT files in ${GIT_DIR}/assets/texts"
$SCRIPT_DIR/GenerateHashtags.sh "${GIT_DIR}/assets/texts"

bold "Generating OpenAI articles in $GIT_DIR/assets/texts/"
"$SCRIPT_DIR/GenerateArticlesOpenAI.sh" "$GIT_DIR/assets/texts" || exit "$?"

bold "Generating Claude articles in $GIT_DIR/assets/texts/"
"$SCRIPT_DIR/GenerateArticlesClaude.sh" "$GIT_DIR/assets/texts" || exit "$?"

bold "Generating quotes in $GIT_DIR/assets/texts/"
"$SCRIPT_DIR/GenerateQuotes.sh" "$GIT_DIR/assets/texts" || exit "$?"

bold "Generating frontmatters in $EPISODES_DIR"
$SCRIPT_DIR/GenerateFrontmatters.sh "$GIT_DIR/assets/texts" "$GIT_DIR/_episodes"

bold "Generating thumbnails in $GIT_DIR/assets/covers/"
$SCRIPT_DIR/GenerateThumbnails.sh "${BGE_DIR}/Copertine" "$GIT_DIR/assets/covers"

bold "Generating data source for AI"
#$SCRIPT_DIR/GenerateDataSource.sh "$EPISODES_DIR"

bold "Generating guests files"
"$SCRIPT_DIR/GenerateGuests.py" "${GIT_DIR}/assets/texts" "$GIT_DIR/_geeks" || exit "$?"

bold "Generating missing geek portraits"
python3 "$SCRIPT_DIR/GenerateGeekPortraits.py" --latest
