#!/bin/bash

# Check if the directory is provided
if [ -z "$1" ]; then
    echo "Usage: $0 <directory> [transcript_directory]"
    exit 1
fi

# Assign the directory to a variable
DIR=$1
TRANSCRIPT_DIR=${2:-}

# Loop through each file in the directory
for FILE in "$DIR"/*.mp3; do
    # Check if the file is a regular file
    if [[ -f "$FILE" && "${FILE##*/}" != *timebolted* ]]; then
        # Construct the name of the txt file
        TXT_FILE="${FILE%.mp3}.txt"
        if [[ -n "$TRANSCRIPT_DIR" ]]; then
            EPISODE=${FILE##*/}
            EPISODE=${EPISODE%.mp3}
            if [[ -s "$TRANSCRIPT_DIR/${EPISODE}_timebolted.txt" ]]; then
                continue
            fi
            TXT_FILE="$TRANSCRIPT_DIR/${EPISODE}_transcript.txt"
        fi

        # Check if the txt file already exists
        if [ ! -s "$TXT_FILE" ]; then
            TEMP_FILE=$(mktemp "${TXT_FILE}.XXXXXX.txt") || exit "$?"
            if vosk-transcriber -i "$FILE" -o "$TEMP_FILE" --lang it --model-name vosk-model-it-0.22 &&
                [[ -s "$TEMP_FILE" ]] && mv -f -- "$TEMP_FILE" "$TXT_FILE"; then
                continue
            fi
            echo "Transcription failed for $FILE" >&2
            rm -f -- "$TEMP_FILE"
            exit 1
        fi
    fi
done
