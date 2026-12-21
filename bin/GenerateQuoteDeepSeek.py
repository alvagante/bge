#!/usr/bin/env python3
import sys
import os
import httpx
from openai import APIConnectionError, APIStatusError, OpenAI

source_dir = sys.argv[1]
episode = sys.argv[2]

file_paths = [
    f"{source_dir}/{episode}_youtube.yaml",
    f"{source_dir}/{episode}_points.txt",
    f"{source_dir}/{episode}_manual.yaml"
]

content = ""
for file_path in file_paths:
    if os.path.exists(file_path):
        with open(file_path, 'r') as file:
            content += file.read() + "\n"

messages = [
    {"role": "system", "content": "Sei un arguto osservatore del mondo, un poeta moderno, profondo, essenziale e un po' punk. Devi scrivere una brevissima citazione inventata (massimo 150 caratteri), sulla base del testo fornito. Qualcosa di memorabile ed ad effetto, non inventarti l'autore, scrivi solo il testo della citazione, senza commentarla. Rispondi in italiano."},
    {"role": "user", "content": content},
]


timeout = httpx.Timeout(120, connect=5)


def deepseek(key):
    with OpenAI(base_url="https://api.deepseek.com", api_key=key,
                timeout=timeout, max_retries=0) as client:
        completion = client.chat.completions.create(
            model="deepseek-reasoner", messages=messages,
            temperature=0.6, top_p=0.7, max_tokens=4096,
        )
    choice = completion.choices[0] if completion.choices else None
    if not choice or choice.finish_reason != "stop":
        raise ValueError("incomplete response")
    return getattr(choice.message, "reasoning_content", None), choice.message.content


def ollama(key):
    response = httpx.post(
        "https://ollama.com/api/chat",
        headers={"Authorization": f"Bearer {key}"},
        json={
            "model": "deepseek-v4.1-flash", "messages": messages,
            "stream": False, "think": True,
            "options": {"temperature": 0.6, "top_p": 0.7, "num_predict": 4096},
        },
        timeout=timeout,
    )
    response.raise_for_status()
    data = response.json()
    if not data.get("done") or data.get("done_reason") != "stop":
        raise ValueError("incomplete response")
    message = data.get("message") or {}
    return message.get("thinking"), message.get("content")


for provider, variable, generate in (
    ("DeepSeek", "DEEPSEEK_API_KEY", deepseek),
    ("Ollama Cloud", "OLLAMA_API_KEY", ollama),
):
    key = os.getenv(variable)
    if not key:
        print(f"Skipping {provider}: {variable} is unset.", file=sys.stderr)
        continue
    print(f"Episode {episode}: trying {provider}.", file=sys.stderr)
    try:
        reasoning, quote = generate(key)
        if not isinstance(quote, str) or not quote.strip():
            raise ValueError("empty quote")
    except (APIStatusError, httpx.HTTPStatusError) as exc:
        print(f"{provider} returned HTTP {exc.response.status_code}.", file=sys.stderr)
    except (APIConnectionError, httpx.RequestError) as exc:
        print(f"{provider} connection failed ({type(exc).__name__}).", file=sys.stderr)
    except ValueError:
        print(f"{provider} returned no complete quote.", file=sys.stderr)
    else:
        print(reasoning or "")
        print("</think>")
        print(quote.strip())
        break
else:
    sys.exit(f"Episode {episode}: no quote generated. Check API keys and connectivity.")
