from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, model_validator


Source = Literal["mic", "peer"]
LegacySpeaker = Literal["me", "other", "system"]
Mode = Literal["meeting", "casual", "interview"]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class TranscriptIn(BaseModel):
    source: Source | None = None
    speaker: LegacySpeaker | None = None
    text: str = Field(min_length=1, max_length=2000)
    is_final: bool = True
    ts: float | None = None
    timestamp: str | None = None
    mode: Mode | None = None

    @model_validator(mode="after")
    def ensure_source(self) -> "TranscriptIn":
        if self.source is not None:
            return self
        if self.speaker == "me":
            self.source = "mic"
        else:
            self.source = "peer"
        return self


class TranscriptAck(BaseModel):
    ok: bool = True


class AudioTranscribeIn(BaseModel):
    source: Source = "peer"
    audio_b64: str = Field(min_length=16, max_length=12_000_000)
    mime_type: str = Field(min_length=3, max_length=128)
    mode: Mode | None = None
    is_final: bool = True


class AudioTranscribeAck(BaseModel):
    ok: bool = True
    transcribed: bool = False
    text: str = ""


class TranscriptEvent(BaseModel):
    type: Literal["transcript"] = "transcript"
    source: Source
    text: str
    is_final: bool = True
    ts: float = Field(default_factory=lambda: time.time())


class SuggestionItem(BaseModel):
    kind: Literal["short", "confirm", "probe"]
    text: str = Field(min_length=1, max_length=300)


class AdvisorSuggestionsEvent(BaseModel):
    type: Literal["advisor_suggestions"] = "advisor_suggestions"
    mode: Mode = "meeting"
    candidates: list[SuggestionItem]
    ts: float = Field(default_factory=lambda: time.time())


class BackendStatusEvent(BaseModel):
    type: Literal["backend_status"] = "backend_status"
    connected: bool
    timestamp: str = Field(default_factory=utc_now_iso)


class HealthOut(BaseModel):
    status: Literal["ok"] = "ok"
    provider: str
