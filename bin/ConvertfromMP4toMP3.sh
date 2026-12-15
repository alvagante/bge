#!/bin/bash
export TMPDIR=/tmp

# Check if the directory is provided
if [ -z "$1" ]; then
    echo "Usage: $0 <directory> [transcript_directory]"
    exit 1
fi

# Assign the directory to a variable
DIR=$1
TRANSCRIPT_DIR=${2:-}

# Loop through each file in the directory
for FILE in "$DIR"/*.mp4; do
    # Check if the file is a regular file
    if [ -f "$FILE" ]; then
        if [[ -n "$TRANSCRIPT_DIR" ]]; then
            EPISODE=${FILE##*/}
            EPISODE=${EPISODE%.mp4}
            EPISODE=${EPISODE%_timebolted}
            if [[ -s "$TRANSCRIPT_DIR/${EPISODE}_timebolted.txt" ||
                  -s "$TRANSCRIPT_DIR/${EPISODE}_transcript.txt" ]]; then
                continue
            fi
            if [[ "$FILE" != *_timebolted.mp4 &&
                  ( -f "${FILE%.mp4}_timebolted.mp4" || -f "${FILE%.mp4}_timebolted.mp3" ) ]]; then
                continue
            fi
        fi

        # Construct the name of the mp3 file
        MP3_FILE="${FILE%.mp4}.mp3"

        # Check if the mp3 file already exists
        if [ ! -e "$MP3_FILE" ]; then
            TEMP_FILE=$(mktemp "${MP3_FILE}.XXXXXX") || exit "$?"
            if ffmpeg -y -i "$FILE" -vn -ab 256k -f mp3 "$TEMP_FILE" &&
                mv -f -- "$TEMP_FILE" "$MP3_FILE"; then
                continue
            fi
            rm -f -- "$TEMP_FILE"
            exit 1
        fi
    fi
done
