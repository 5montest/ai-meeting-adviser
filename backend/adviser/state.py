from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import time
from typing import Deque

from .models import Mode, Source


@dataclass(slots=True)
class Turn:
    source: Source
    text: str
    ts: float

    @property
    def speaker(self) -> str:
        return "USER" if self.source == "mic" else "OTHER"


class DialogueState:
    def __init__(self, max_turns: int = 40, max_age_seconds: int = 90) -> None:
        self._turns: Deque[Turn] = deque(maxlen=max_turns)
        self._max_age_seconds = max_age_seconds

    def append(self, source: Source, text: str, ts: float) -> bool:
        clean = text.strip()
        if not clean:
            return False
        if self._turns and self._turns[-1].source == source and self._turns[-1].text == clean:
            return False
        self._turns.append(Turn(source=source, text=clean, ts=ts))
        self._prune()
        return True

    def recent(self, n: int = 12) -> list[Turn]:
        self._prune()
        if n <= 0:
            return []
        return list(self._turns)[-n:]

    def build_prompt_context(self, mode: Mode = "meeting", max_lines: int = 8) -> str:
        lines = [f"{turn.speaker}: {turn.text}" for turn in self.recent(max_lines)]
        transcript = "\n".join(lines) if lines else "（まだ会話なし）"
        return (
            "あなたは日本語の会話アシスタントです。次に話す一言を提案します。\n"
            f"モード: {mode}\n"
            "出力は必ず3件: short, confirm, probe。\n"
            "- short: 即答（短く）\n"
            "- confirm: 認識合わせ\n"
            "- probe: 深掘り質問\n"
            "各1文、30〜60文字、日本語。\n"
            "直近会話:\n"
            f"{transcript}"
        )

    def _prune(self) -> None:
        now = time.time()
        while self._turns and now - self._turns[0].ts > self._max_age_seconds:
            self._turns.popleft()
