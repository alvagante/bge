#!/bin/bash

# Check if the directory is provided
if [ -z "$1" ]; then
    echo "Usage: $0 <directory>"
    exit 1
fi

# Assign the directory to a variable
DIR=$1
status=0
SCRIPT_DIR=$(dirname "$(realpath "$BASH_SOURCE")")

# Loop through each file in the directory
for FILE in "$DIR"/*_points.txt; do
    # Check if the file is a regular file
    if [ -f "$FILE" ]; then
  
        ## CLAUDE
        # Construct the name of the Claude txt file
        CLAUDE_TXT_FILE="${FILE%_points.txt}_quote_claude.txt"
        EPISODE=$(basename "$FILE" | grep -oE '[0-9]+')

        # Check if the txt file already exists
        if [ ! -e "$CLAUDE_TXT_FILE" ]; then
            # Run the summarise script
            echo "Generating a quote for episode $EPISODE to $CLAUDE_TXT_FILE"
            $SCRIPT_DIR/GenerateQuoteClaude.py "$DIR" "$EPISODE" > "$CLAUDE_TXT_FILE"
#        else
#            echo "Skipping, $CLAUDE_TXT_FILE already exists."
        fi

        ## OPENAI
        # Construct the name of the openai txt file
        OPENAI_TXT_FILE="${FILE%_points.txt}_quote_openai.txt"
        EPISODE=$(basename "$FILE" | grep -oE '[0-9]+')

        # Check if the txt file already exists
        if [ ! -e "$OPENAI_TXT_FILE" ]; then
            # Run the summarise script
            echo "Generating a quote for episode $EPISODE to $OPENAI_TXT_FILE"
            $SCRIPT_DIR/GenerateQuoteOpenAI.py "$DIR" "$EPISODE" > "$OPENAI_TXT_FILE"
#        else
#            echo "Skipping, $OPENAI_TXT_FILE already exists."
        fi

        ## DEEPSEEK
        # Construct the name of the deepseek txt file
        DEEPSEEK_TXT_FILE="${FILE%_points.txt}_quote_deepseek_reasoning.txt"
        EPISODE=$(basename "$FILE" | grep -oE '[0-9]+')

        # A failed request can leave an empty file from an earlier run.
        if [ ! -s "$DEEPSEEK_TXT_FILE" ]; then
            echo "Generating a quote with reasoning for episode $EPISODE to $DEEPSEEK_TXT_FILE"
            if ! tmp=$(mktemp "$DEEPSEEK_TXT_FILE.XXXXXX") ||
               ! "$SCRIPT_DIR/GenerateQuoteDeepSeek.py" "$DIR" "$EPISODE" > "$tmp" ||
               [ ! -s "$tmp" ] || ! mv -- "$tmp" "$DEEPSEEK_TXT_FILE"; then
                [ -z "$tmp" ] || rm -f -- "$tmp"
                status=1
            fi
        fi

        DEEPSEEK_QUOTE_FILE="${FILE%_points.txt}_quote_deepseek.txt"
        if [ ! -s "$DEEPSEEK_QUOTE_FILE" ] && [ -s "$DEEPSEEK_TXT_FILE" ]; then
            echo "Generating quote only file for episode $EPISODE to $DEEPSEEK_QUOTE_FILE"
            if quote=$(sed '1,/^<\/think>$/d' "$DEEPSEEK_TXT_FILE") && [[ "$quote" =~ [^[:space:]] ]]; then
                printf '%s\n' "$quote" > "$DEEPSEEK_QUOTE_FILE" || status=1
            else
                echo "No quote found in $DEEPSEEK_TXT_FILE" >&2
                status=1
            fi
        fi

        ## LLAMA
        # Construct the name of the llama txt file
        LLAMA_TXT_FILE="${FILE%_points.txt}_quote_llama.txt"
        EPISODE=$(basename "$FILE" | grep -oE '[0-9]+')

        # Generate when file is missing or empty (e.g. previous failed run)
        if [ ! -s "$LLAMA_TXT_FILE" ]; then
            # Run the summarise script
            echo "Generating a quote for episode $EPISODE to $LLAMA_TXT_FILE"
            $SCRIPT_DIR/GenerateQuoteLLama.py "$DIR" "$EPISODE" > "$LLAMA_TXT_FILE"
#        else
#            echo "Skipping, $OPENAI_TXT_FILE already exists."
        fi



    fi
done
exit "$status"
