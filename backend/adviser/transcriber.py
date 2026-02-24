from __future__ import annotations

import asyncio
import base64
import os
from typing import Any


class AudioTranscriber:
    def __init__(self) -> None:
        self.api_key = os.getenv("GOOGLE_API_KEY", "")
        default_model = os.getenv("GEMINI_MODEL", "gemini-3-flash-preview")
        self.model = os.getenv("GEMINI_TRANSCRIBE_MODEL", default_model)
        self.timeout_seconds = float(os.getenv("GEMINI_TRANSCRIBE_TIMEOUT", "8.0"))
        self._sdk = _load_google_genai_sdk()
        self._client: Any | None = None
        self._connected = False

    @property
    def available(self) -> bool:
        return bool(self.api_key and self._sdk)

    async def connect(self) -> None:
        if self._connected:
            return
        if not self.available:
            return
        genai = self._sdk["genai"]
        self._client = genai.Client(api_key=self.api_key)
        self._connected = True

    async def close(self) -> None:
        self._client = None
        self._connected = False

    async def transcribe(self, audio_bytes: bytes, mime_type: str) -> str | None:
        if not audio_bytes:
            return None
        if not self.available:
            return None
        if not self._connected:
            await self.connect()
        if self._client is None:
            return None

        prompt = (
            "You are a strict Japanese ASR transcriber.\n"
            "If there is no clear human speech, return exactly: <NO_SPEECH>\n"
            "Otherwise return only the spoken Japanese text.\n"
            "Do not add explanations or labels."
        )

        try:
            part = _make_audio_part(self._sdk["types"], audio_bytes, mime_type)
            response = await asyncio.wait_for(
                self._client.aio.models.generate_content(  # type: ignore[attr-defined]
                    model=self.model,
                    contents=[prompt, part],
                    config={"temperature": 0.0},
                ),
                timeout=self.timeout_seconds,
            )
            text = _extract_response_text(response)
            normalized = _normalize_transcript(text)
            return normalized or None
        except Exception:
            return None


def _load_google_genai_sdk() -> dict[str, Any] | None:
    try:
        from google import genai
        from google.genai import types
    except Exception:
        return None
    return {"genai": genai, "types": types}


def _make_audio_part(types_module: Any, data: bytes, mime_type: str) -> Any:
    try:
        return types_module.Part.from_bytes(data=data, mime_type=mime_type)
    except Exception:
        return {
            "inline_data": {
                "mime_type": mime_type,
                "data": base64.b64encode(data).decode("ascii"),
            }
        }


def _extract_response_text(response: Any) -> str:
    text = getattr(response, "text", None)
    if text:
        return str(text).strip()
    candidates = getattr(response, "candidates", None)
    if not candidates:
        return ""
    content = getattr(candidates[0], "content", None)
    if not content:
        return ""
    parts = getattr(content, "parts", [])
    merged = "".join(str(getattr(part, "text", "")) for part in parts)
    return merged.strip()


def _normalize_transcript(text: str) -> str:
    normalized = text.strip().strip("`\"' ")
    if not normalized:
        return ""

    lowered = normalized.lower()
    noisy_markers = (
        "<no_speech>",
        "no_speech",
        "no speech",
        "no clear speech",
        "silence",
        "transcript unavailable",
        "cannot transcribe",
        "聞き取れ",
        "不明瞭",
        "無音",
    )
    if any(marker in lowered for marker in noisy_markers):
        return ""

    if len(normalized) <= 1:
        return ""

    return normalized
