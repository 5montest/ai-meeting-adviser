from __future__ import annotations

import argparse
import time

import httpx


API_URL = "http://127.0.0.1:8765/transcript"


SAMPLE_TURNS = [
    ("peer", "今週中にリリース方針を決めたいです。"),
    ("mic", "結論から言うと、段階導入で進めるのが安全です。"),
    ("peer", "最初のリスクはどこですか？"),
    ("mic", "API依存が高いので、まず限定公開で検証します。"),
    ("peer", "担当者と評価指標も決められますか？"),
    ("mic", "はい。担当は私で、失敗率と利用率を追います。"),
]


def main(mode: str) -> None:
    with httpx.Client(timeout=3.0) as client:
        for source, text in SAMPLE_TURNS:
            payload = {"source": source, "text": text, "is_final": True, "mode": mode}
            response = client.post(API_URL, json=payload)
            response.raise_for_status()
            print(f"sent: {source}: {text}")
            time.sleep(1.5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", default="meeting", choices=["meeting", "casual", "interview"])
    args = parser.parse_args()
    main(mode=args.mode)
