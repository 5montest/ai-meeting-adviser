from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any


@dataclass(slots=True)
class GeminiSuggestion:
    short: str
    confirm: str
    probe: str


class GeminiLiveClient:
    """
    Wrapper around Google Gen AI SDK.
    - Attempts Live API session first only for live-capable models.
    - Falls back to non-live text generation when needed.
    """

    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model
        self.live_requested = _env_bool("GEMINI_USE_LIVE", default=True)
        self.live_capable_model = _is_live_capable_model(self.model)
        self.use_live = self.live_requested and self.live_capable_model
        self.timeout_seconds = float(os.getenv("GEMINI_TIMEOUT", "6.0"))
        self._sdk = _load_google_genai_sdk()
        self._client: Any | None = None
        self._connected = False

    @property
    def provider_name(self) -> str:
        if not self.api_key:
            return "template"
        if self._sdk is None:
            return "template"
        return "gemini-live" if self.use_live else "gemini-generate-content"

    async def connect(self) -> None:
        if self._connected:
            return
        if not self.api_key or self._sdk is None:
            return
        genai = self._sdk["genai"]
        self._client = genai.Client(api_key=self.api_key)
        self._connected = True

    async def close(self) -> None:
        self._connected = False
        self._client = None

    async def generate_text_suggestions(self, context_text: str, mode: str) -> GeminiSuggestion | None:
        if not self.api_key:
            return None
        if self._sdk is None:
            return None
        if not self._connected:
            await self.connect()
        if self._client is None:
            return None

        prompt = _build_suggestion_prompt(context_text=context_text, mode=mode)

        payload_text = None
        if self.use_live:
            payload_text = await self._generate_via_live(prompt)
        if not payload_text:
            payload_text = await self._generate_via_generate_content(prompt)
        if not payload_text:
            return None
        return _parse_json_suggestion(payload_text)

    async def _generate_via_live(self, prompt: str) -> str | None:
        try:
            types = self._sdk["types"]
            config = types.LiveConnectConfig(response_modalities=["TEXT"])
            chunks: list[str] = []
            async with self._client.aio.live.connect(  # type: ignore[attr-defined]
                model=self.model, config=config
            ) as session:
                turns = [{"role": "user", "parts": [{"text": prompt}]}]
                await session.send_client_content(turns=turns, turn_complete=True)
                async for response in session.receive():
                    txt = getattr(response, "text", None)
                    if txt:
                        chunks.append(str(txt))
                    server_content = getattr(response, "server_content", None)
                    if server_content and getattr(server_content, "turn_complete", False):
                        break
                    if getattr(response, "done", False):
                        break
            text = "".join(chunks).strip()
            return text or None
        except Exception:
            return None

    async def _generate_via_generate_content(self, prompt: str) -> str | None:
        try:
            response = await self._client.aio.models.generate_content(  # type: ignore[attr-defined]
                model=self.model,
                contents=prompt,
                config={"response_mime_type": "application/json"},
            )
            text = getattr(response, "text", None)
            if text:
                return str(text).strip()
            candidates = getattr(response, "candidates", None)
            if not candidates:
                return None
            parts = getattr(candidates[0].content, "parts", [])
            merged = "".join(str(getattr(part, "text", "")) for part in parts)
            merged = merged.strip()
            return merged or None
        except Exception:
            return None


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _load_google_genai_sdk() -> dict[str, Any] | None:
    try:
        from google import genai
        from google.genai import types
    except Exception:
        return None
    return {"genai": genai, "types": types}


def _is_live_capable_model(model: str) -> bool:
    name = model.strip().lower()
    if not name:
        return False
    return "live" in name or "native-audio" in name


def _build_suggestion_prompt(context_text: str, mode: str) -> str:
    return (
        "You are a real-time Japanese conversation coach.\n"
        "Return exactly three candidate next utterances.\n"
        "Respond with JSON only using this schema:\n"
        '{"candidates":[{"kind":"short","text":"..."},{"kind":"confirm","text":"..."},{"kind":"probe","text":"..."}]}\n'
        "Rules:\n"
        "- Keep exactly 3 candidates: short, confirm, probe.\n"
        "- Each candidate must be one sentence, 30-60 Japanese characters.\n"
        "- Make each sentence naturally speakable as the next turn.\n"
        f"- mode: {mode}\n\n"
        "Conversation context:\n"
        f"{context_text}"
    )


def _parse_json_suggestion(raw: str) -> GeminiSuggestion | None:
    text = raw.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:].strip()
    try:
        payload = json.loads(text)
    except Exception:
        return None
    candidates = payload.get("candidates")
    if not isinstance(candidates, list):
        return None

    by_kind: dict[str, str] = {"short": "", "confirm": "", "probe": ""}
    for item in candidates:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind", "")).strip()
        suggestion_text = str(item.get("text", "")).strip()
        if kind in by_kind and suggestion_text:
            by_kind[kind] = suggestion_text

    if not all(by_kind.values()):
        return None
    return GeminiSuggestion(
        short=by_kind["short"], confirm=by_kind["confirm"], probe=by_kind["probe"]
    )
