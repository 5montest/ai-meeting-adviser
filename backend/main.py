from __future__ import annotations

import base64
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

from adviser.advisor import Advisor
from adviser.models import (
    AudioTranscribeAck,
    AudioTranscribeIn,
    AdvisorSuggestionsEvent,
    BackendStatusEvent,
    HealthOut,
    Mode,
    Source,
    TranscriptAck,
    TranscriptEvent,
    TranscriptIn,
    utc_now_iso,
)
from adviser.state import DialogueState
from adviser.transcriber import AudioTranscriber

BASE_DIR = Path(__file__).resolve().parent
# Load example first for convenience, then override with .env when present.
load_dotenv(BASE_DIR / ".env.example", override=False)
load_dotenv(BASE_DIR / ".env", override=True)


class ConnectionManager:
    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._clients.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._clients.discard(websocket)

    async def broadcast(self, message: dict) -> None:
        if not self._clients:
            return
        broken: list[WebSocket] = []
        encoded = json.dumps(message, ensure_ascii=False)
        for client in self._clients:
            try:
                await client.send_text(encoded)
            except Exception:
                broken.append(client)
        for client in broken:
            self.disconnect(client)


app = FastAPI(title="ai-meeting-adviser backend", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

manager = ConnectionManager()
state = DialogueState(max_turns=40, max_age_seconds=90)
advisor = Advisor()
transcriber = AudioTranscriber()
current_mode: Mode = "meeting"
advice_cooldown_seconds = float(os.getenv("ADVISOR_COOLDOWN_SECONDS", "2.0"))
_last_advice_at = 0.0
_last_context = ""


@app.get("/health", response_model=HealthOut)
async def health() -> HealthOut:
    return HealthOut(provider=advisor.provider_name)


@app.post("/transcript", response_model=TranscriptAck)
async def ingest_transcript(payload: TranscriptIn) -> TranscriptAck:
    event_ts = _coerce_timestamp(payload.ts, payload.timestamp)
    source = payload.source or "peer"
    mode = payload.mode or current_mode

    await _process_transcript_event(
        source=source,
        text=payload.text,
        is_final=payload.is_final,
        mode=mode,
        event_ts=event_ts,
    )
    return TranscriptAck()


@app.post("/audio/transcribe", response_model=AudioTranscribeAck)
async def transcribe_audio(payload: AudioTranscribeIn) -> AudioTranscribeAck:
    try:
        audio_bytes = base64.b64decode(payload.audio_b64, validate=True)
    except Exception:
        return AudioTranscribeAck(ok=False, transcribed=False, text="")

    transcript_text = await transcriber.transcribe(audio_bytes=audio_bytes, mime_type=payload.mime_type)
    if not transcript_text:
        return AudioTranscribeAck(ok=True, transcribed=False, text="")

    mode = payload.mode or current_mode
    await _process_transcript_event(
        source=payload.source,
        text=transcript_text,
        is_final=payload.is_final,
        mode=mode,
        event_ts=time.time(),
    )
    return AudioTranscribeAck(ok=True, transcribed=True, text=transcript_text)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    global current_mode

    await manager.connect(websocket)
    await websocket.send_text(
        json.dumps(
            BackendStatusEvent(connected=True).model_dump(),
            ensure_ascii=False,
        )
    )
    try:
        while True:
            raw = await websocket.receive_text()
            payload = _safe_parse_json(raw)
            msg_type = str(payload.get("type", ""))
            if msg_type == "ping":
                await websocket.send_text(
                    json.dumps({"type": "pong", "timestamp": utc_now_iso()}, ensure_ascii=False)
                )
                continue
            if msg_type == "set_mode":
                mode_candidate = str(payload.get("mode", "")).strip()
                if mode_candidate in {"meeting", "casual", "interview"}:
                    current_mode = mode_candidate  # type: ignore[assignment]
                    await manager.broadcast(
                        {
                            "type": "mode_updated",
                            "mode": current_mode,
                            "timestamp": utc_now_iso(),
                        }
                    )
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception:
        manager.disconnect(websocket)


@app.on_event("shutdown")
async def on_shutdown() -> None:
    await advisor.shutdown()
    await transcriber.close()


def _safe_parse_json(raw: str) -> dict[str, Any]:
    try:
        value = json.loads(raw)
        if isinstance(value, dict):
            return value
        return {}
    except Exception:
        return {}


def _coerce_timestamp(ts: float | None, timestamp: str | None) -> float:
    if ts is not None:
        return ts
    if timestamp:
        try:
            if timestamp.endswith("Z"):
                timestamp = timestamp.replace("Z", "+00:00")
            return datetime.fromisoformat(timestamp).timestamp()
        except ValueError:
            pass
    return datetime.now(timezone.utc).timestamp()


async def _process_transcript_event(
    *, source: Source, text: str, is_final: bool, mode: Mode, event_ts: float
) -> None:
    global _last_advice_at, _last_context

    clean_text = (text or "").strip()
    if not clean_text:
        return

    appended = state.append(source=source, text=clean_text, ts=event_ts)
    if not appended:
        return

    transcript = TranscriptEvent(
        source=source, text=clean_text, is_final=is_final, ts=event_ts
    )
    await manager.broadcast(transcript.model_dump())

    if not is_final:
        return

    context_text = state.build_prompt_context(mode=mode)
    now = time.time()
    context_changed = context_text != _last_context
    cooldown_elapsed = now - _last_advice_at >= advice_cooldown_seconds
    if not context_changed:
        return
    if not cooldown_elapsed:
        return

    suggestions = await advisor.suggest(
        history=state.recent(12),
        latest_source=source,
        context_text=context_text,
        mode=mode,
    )
    advice = AdvisorSuggestionsEvent(mode=mode, candidates=suggestions)
    await manager.broadcast(advice.model_dump())
    _last_advice_at = now
    _last_context = context_text
