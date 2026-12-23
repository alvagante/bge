#!/bin/bash

# Check if the directory is provided
if [ -z "$1" ]; then
    echo "Usage: $0 <directory>"
    exit 1
fi

# Assign the directory to a variable
DIR=$1
SCRIPT_DIR=$(dirname "$(realpath "$BASH_SOURCE")")

# Loop through each file in the directory
for FILE in "$DIR"/*_points.txt; do
    # Check if the file is a regular file
    if [ -f "$FILE" ]; then
        # Construct the name of the txt file
        TXT_FILE="${FILE%_points.txt}_claude.txt"
        EPISODE=$(basename "$FILE" | grep -oE '[0-9]+')

        # Retry articles left empty by a previous failed run.
        if [ ! -s "$TXT_FILE" ]; then
            echo "Writing Claude article for episode $EPISODE to $TXT_FILE"
            TEMP_FILE=$(mktemp "${TXT_FILE}.XXXXXX") || exit "$?"
            if "$SCRIPT_DIR/GenerateArticleClaude.py" "$DIR" "$EPISODE" > "$TEMP_FILE" &&
                mv -f -- "$TEMP_FILE" "$TXT_FILE"; then
                continue
            fi
            rm -f -- "$TEMP_FILE"
            exit 1
        fi
    fi
done
