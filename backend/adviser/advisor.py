from __future__ import annotations

import os
from typing import Sequence

from .gemini_live_client import GeminiLiveClient
from .models import Mode, Source, SuggestionItem
from .state import Turn


class Advisor:
    def __init__(self) -> None:
        self.model = os.getenv("GEMINI_MODEL", "gemini-3-flash-preview")
        self.client = GeminiLiveClient(api_key=os.getenv("GOOGLE_API_KEY", ""), model=self.model)

    @property
    def provider_name(self) -> str:
        return self.client.provider_name

    async def suggest(
        self, history: Sequence[Turn], latest_source: Source, context_text: str, mode: Mode
    ) -> list[SuggestionItem]:
        out = await self.client.generate_text_suggestions(context_text=context_text, mode=mode)
        if out:
            return [
                SuggestionItem(kind="short", text=out.short),
                SuggestionItem(kind="confirm", text=out.confirm),
                SuggestionItem(kind="probe", text=out.probe),
            ]
        return self._template_suggestions(history=history, latest_source=latest_source, mode=mode)

    async def shutdown(self) -> None:
        await self.client.close()

    def _template_suggestions(
        self, history: Sequence[Turn], latest_source: Source, mode: Mode
    ) -> list[SuggestionItem]:
        last_other = next((turn.text for turn in reversed(history) if turn.source == "peer"), "")

        if mode == "interview":
            short = "結論からお伝えすると、成果と役割を先に簡潔に説明します。"
            confirm = "確認ですが、今回重視されるのは再現性と主体性のどちらですか？"
            probe = "最初の90日で期待される成果を具体的に教えてください。"
        elif mode == "casual":
            short = "それいいですね。自分も同じ視点で考えていました。"
            confirm = "つまり今は、まず気軽に試してみる段階という理解で合っていますか？"
            probe = "その中で一番面白かったポイントはどこでしたか？"
        else:
            if latest_source == "peer":
                short = "結論から言うと、先に優先順位を決めてから詳細に入るのが良いです。"
                confirm = "認識合わせですが、今週中に方針だけ確定する進め方で合っていますか？"
                probe = "判断に必要な前提で、まだ不足している情報は何ですか？"
            else:
                short = "補足として、ここで決定事項と担当者を明確にしたいです。"
                confirm = "いまの整理で、目的と制約は共通認識になっているでしょうか？"
                probe = "優先順位の基準を、納期・品質・工数で比較しませんか？"

        if last_other and mode == "meeting":
            short = f"結論から言うと、「{_clip(last_other)}」は低リスク案から進めるのが良いです。"

        return [
            SuggestionItem(kind="short", text=short),
            SuggestionItem(kind="confirm", text=confirm),
            SuggestionItem(kind="probe", text=probe),
        ]


def _clip(text: str, limit: int = 40) -> str:
    if len(text) <= limit:
        return text
    return text[: limit - 3] + "..."
