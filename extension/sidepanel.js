const MAX_SUBTITLES = 12;
const AUDIO_TRANSCRIBE_API_URL = "http://127.0.0.1:8765/audio/transcribe";
const CHUNK_MS = 2500;
const TARGET_SAMPLE_RATE = 16000;
const MIC_MIN_RMS = 0.01;
const PEER_MIN_RMS = 0.012;
const MIC_FRAME_SPEECH_RMS = 0.012;
const PEER_FRAME_SPEECH_RMS = 0.014;
const MIN_SPEECH_FRAMES = 4;
const MIN_SPEECH_RATIO = 0.18;
const AUTO_RETRY_MS = 4000;

const backendStatusEl = document.getElementById("backendStatus");
const panelStatusEl = document.getElementById("panelStatus");
const modeChipEl = document.getElementById("modeChip");
const streamChipEl = document.getElementById("streamChip");
const micPermChipEl = document.getElementById("micPermChip");
const micChipEl = document.getElementById("micChip");
const peerChipEl = document.getElementById("peerChip");
const transcriptListEl = document.getElementById("transcriptList");
const suggestionsEl = document.getElementById("suggestions");

let latestAdviceItems = [];
let streamingEnabled = true;
let currentMode = "meeting";
let autoRetryTimer = null;
let micPromptAttempted = false;

const micCapture = newCaptureState("mic");
const peerCapture = newCaptureState("peer");
const micThresholds = {
  minRms: MIC_MIN_RMS,
  frameSpeechRms: MIC_FRAME_SPEECH_RMS,
  minSpeechFrames: MIN_SPEECH_FRAMES,
  minSpeechRatio: MIN_SPEECH_RATIO
};
const peerThresholds = {
  minRms: PEER_MIN_RMS,
  frameSpeechRms: PEER_FRAME_SPEECH_RMS,
  minSpeechFrames: MIN_SPEECH_FRAMES,
  minSpeechRatio: MIN_SPEECH_RATIO
};

function newCaptureState(source) {
  return {
    source,
    wanted: false,
    running: false,
    stream: null,
    context: null,
    sourceNode: null,
    processorNode: null,
    gainNode: null,
    flushTimer: null,
    chunks: [],
    rmsMax: 0,
    totalFrames: 0,
    speechFrames: 0,
    inFlight: false
  };
}

function modeLabel(mode) {
  const map = {
    meeting: "\u4f1a\u8b70",
    casual: "\u96d1\u8ac7",
    interview: "\u9762\u63a5"
  };
  return map[String(mode)] || String(mode || "");
}

function kindLabel(kind) {
  const map = {
    short: "\u5373\u7b54",
    confirm: "\u78ba\u8a8d",
    probe: "\u6df1\u6398\u308a"
  };
  return map[String(kind)] || String(kind || "");
}

function setBackendStatus(connected) {
  backendStatusEl.textContent = connected
    ? "\u30d0\u30c3\u30af\u30a8\u30f3\u30c9: \u63a5\u7d9a\u6e08\u307f"
    : "\u30d0\u30c3\u30af\u30a8\u30f3\u30c9: \u5207\u65ad";
  backendStatusEl.classList.toggle("ok", connected);
  backendStatusEl.classList.toggle("ng", !connected);
}

function setPanelStatus(text) {
  panelStatusEl.textContent = text;
}

function setMode(mode) {
  currentMode = String(mode || "meeting");
  modeChipEl.textContent = `\u30e2\u30fc\u30c9: ${modeLabel(currentMode)}`;
}

function setStreamEnabled(enabled) {
  if (enabled === false) {
    setPanelStatus("\u3053\u306e\u30a2\u30d7\u30ea\u306f\u5e38\u6642ON\u3067\u3059\u3002\u81ea\u52d5\u3067\u518d\u958b\u3057\u307e\u3059");
  }
  streamingEnabled = true;
  streamChipEl.textContent = "\u914d\u4fe1: ON";
  ensureAutoCaptureSoon(100);
}

function setMicPermission(status) {
  micPermChipEl.textContent = `\u30de\u30a4\u30af\u6a29\u9650: ${status}`;
}

function setMicState(active) {
  micCapture.running = active;
  micChipEl.textContent = `\u30de\u30a4\u30af: ${active ? "ON" : "OFF"}`;
}

function setPeerState(active) {
  peerCapture.running = active;
  peerChipEl.textContent = `\u76f8\u624b\u97f3\u58f0: ${active ? "ON" : "OFF"}`;
}

function appendTranscript(payload) {
  const row = document.createElement("div");
  row.className = "line";
  row.classList.add(payload.source === "mic" ? "me" : "peer");
  if (payload.is_final === false) {
    row.classList.add("partial");
  }
  const speaker = payload.source === "mic" ? "\u81ea\u5206" : "\u76f8\u624b";
  row.textContent = `${speaker}: ${payload.text}`;

  transcriptListEl.prepend(row);
  while (transcriptListEl.childElementCount > MAX_SUBTITLES) {
    transcriptListEl.removeChild(transcriptListEl.lastElementChild);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text || "");
    setPanelStatus("\u30b3\u30d4\u30fc\u3057\u307e\u3057\u305f");
  } catch (_) {
    setPanelStatus("\u30b3\u30d4\u30fc\u306b\u5931\u6557\u3057\u307e\u3057\u305f");
  }
}

function renderSuggestions(payload) {
  latestAdviceItems = payload.candidates || [];
  suggestionsEl.innerHTML = "";

  for (const item of latestAdviceItems) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sbtn";

    const kind = document.createElement("span");
    kind.className = "k";
    kind.textContent = kindLabel(item.kind);

    const text = document.createElement("span");
    text.className = "t";
    text.textContent = item.text || "";

    btn.appendChild(kind);
    btn.appendChild(text);
    btn.onclick = () => copyText(item.text || "");
    suggestionsEl.appendChild(btn);
  }
}

async function refreshMicPermissionChip() {
  if (!navigator.permissions || !navigator.permissions.query) {
    setMicPermission("\u672a\u78ba\u8a8d");
    return;
  }
  try {
    const status = await navigator.permissions.query({ name: "microphone" });
    applyMicPermissionStatus(status.state);
    status.onchange = () => {
      applyMicPermissionStatus(status.state);
      if (status.state === "granted") {
        ensureAutoCaptureSoon(100);
      }
    };
  } catch (_) {
    setMicPermission("\u672a\u78ba\u8a8d");
  }
}

function applyMicPermissionStatus(state) {
  if (state === "granted") {
    setMicPermission("\u8a31\u53ef\u6e08\u307f");
    return;
  }
  if (state === "denied") {
    setMicPermission("\u62d2\u5426");
    return;
  }
  setMicPermission("\u672a\u78ba\u8a8d");
}

async function getMicPermissionState() {
  if (!navigator.permissions || !navigator.permissions.query) {
    return "unknown";
  }
  try {
    const status = await navigator.permissions.query({ name: "microphone" });
    return status.state;
  } catch (_) {
    return "unknown";
  }
}

function mapMicError(error) {
  const reason = String(error?.name || "");
  const map = {
    NotAllowedError: "\u30de\u30a4\u30af\u6a29\u9650\u304c\u5fc5\u8981\u3067\u3059\uff08Chrome\u306e\u8a2d\u5b9a\u304b\u3089\u8a31\u53ef\u3057\u3066\u304f\u3060\u3055\u3044\uff09",
    SecurityError: "\u30de\u30a4\u30af\u6a29\u9650\u304c\u5fc5\u8981\u3067\u3059",
    NotFoundError: "\u30de\u30a4\u30af\u304c\u898b\u3064\u304b\u308a\u307e\u305b\u3093",
    NotReadableError: "\u30de\u30a4\u30af\u3092\u4f7f\u7528\u3067\u304d\u307e\u305b\u3093"
  };
  return map[reason] || `\u30de\u30a4\u30af\u3067\u30a8\u30e9\u30fc\u304c\u767a\u751f\u3057\u307e\u3057\u305f: ${reason || "unknown"}`;
}

async function ensureMicCapture() {
  if (!streamingEnabled || micCapture.running || micCapture.wanted) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setMicPermission("\u672a\u5bfe\u5fdc");
    setPanelStatus("\u3053\u306e\u74b0\u5883\u3067\u306f\u30de\u30a4\u30af\u53d6\u5f97\u3092\u4f7f\u3048\u307e\u305b\u3093");
    return;
  }

  const permissionState = await getMicPermissionState();
  if (permissionState === "denied") {
    setMicPermission("\u62d2\u5426");
    return;
  }
  if ((permissionState === "prompt" || permissionState === "unknown") && micPromptAttempted) {
    return;
  }
  if (permissionState === "prompt" || permissionState === "unknown") {
    micPromptAttempted = true;
  }

  await startMicCapture();
}

function ensurePeerCapture() {
  if (!streamingEnabled || peerCapture.running || peerCapture.wanted) return;
  startPeerCapture();
}

async function ensureAlwaysOnCapture() {
  if (!streamingEnabled) return;
  await ensureMicCapture();
  ensurePeerCapture();
}

function ensureAutoCaptureSoon(delayMs = 0) {
  window.setTimeout(() => {
    ensureAlwaysOnCapture().catch(() => {});
  }, delayMs);
}

function startAutoRetryLoop() {
  if (autoRetryTimer) return;
  autoRetryTimer = window.setInterval(() => {
    ensureAlwaysOnCapture().catch(() => {});
  }, AUTO_RETRY_MS);
}

function stopAutoRetryLoop() {
  if (!autoRetryTimer) return;
  clearInterval(autoRetryTimer);
  autoRetryTimer = null;
}

async function startMicCapture() {
  if (micCapture.running || micCapture.wanted) return;
  if (!streamingEnabled) return;

  micCapture.wanted = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
    });
    setMicPermission("\u8a31\u53ef\u6e08\u307f");
    attachCaptureStream(micCapture, stream, micThresholds);
    setMicState(true);
    setPanelStatus("\u30de\u30a4\u30af\u5b57\u5e55\u3092\u81ea\u52d5\u958b\u59cb");
  } catch (error) {
    micCapture.wanted = false;
    setMicState(false);
    setPanelStatus(mapMicError(error));
  }
}

function startPeerCapture() {
  if (peerCapture.running || peerCapture.wanted) return;
  if (!streamingEnabled) return;
  if (!(chrome.tabCapture && chrome.tabCapture.capture)) {
    setPanelStatus("\u3053\u306e\u74b0\u5883\u3067\u306f\u76f8\u624b\u97f3\u58f0\u53d6\u5f97\u306b\u672a\u5bfe\u5fdc\u3067\u3059");
    return;
  }

  peerCapture.wanted = true;
  chrome.tabCapture.capture({ audio: true, video: false }, (stream) => {
    if (!peerCapture.wanted) {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
      return;
    }
    if (chrome.runtime.lastError || !stream) {
      peerCapture.wanted = false;
      setPeerState(false);
      setPanelStatus(
        "\u76f8\u624b\u97f3\u58f0\u53d6\u5f97\u306b\u5931\u6557\u3057\u307e\u3057\u305f\u3002\u30bf\u30d6\u3067\u97f3\u58f0\u518d\u751f\u4e2d\u304b\u78ba\u8a8d\u3057\u3066\u304f\u3060\u3055\u3044"
      );
      return;
    }
    attachCaptureStream(peerCapture, stream, peerThresholds);
    setPeerState(true);
    setPanelStatus("\u76f8\u624b\u97f3\u58f0\u5b57\u5e55\u3092\u81ea\u52d5\u958b\u59cb");
  });
}

function attachCaptureStream(capture, stream, thresholds) {
  cleanupCapture(capture);

  capture.stream = stream;
  capture.context = new AudioContext();
  capture.sourceNode = capture.context.createMediaStreamSource(stream);
  capture.processorNode = capture.context.createScriptProcessor(4096, 1, 1);
  capture.gainNode = capture.context.createGain();
  capture.gainNode.gain.value = 0;
  capture.chunks = [];
  capture.rmsMax = 0;
  capture.totalFrames = 0;
  capture.speechFrames = 0;

  capture.processorNode.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    if (!input || input.length === 0) return;
    const copied = new Float32Array(input.length);
    copied.set(input);
    capture.chunks.push(copied);
    const rms = calcRms(copied);
    capture.totalFrames += 1;
    if (rms >= thresholds.frameSpeechRms) {
      capture.speechFrames += 1;
    }
    if (rms > capture.rmsMax) {
      capture.rmsMax = rms;
    }
  };

  capture.sourceNode.connect(capture.processorNode);
  capture.processorNode.connect(capture.gainNode);
  capture.gainNode.connect(capture.context.destination);

  const sourceType = capture.source;
  capture.flushTimer = window.setInterval(() => {
    flushCaptureChunk(capture, sourceType, thresholds);
  }, CHUNK_MS);

  const track = stream.getAudioTracks()[0];
  if (track) {
    track.onended = () => {
      capture.running = false;
      if (capture === micCapture) {
        setMicState(false);
      } else {
        setPeerState(false);
      }
      cleanupCapture(capture);
      if (streamingEnabled) {
        setPanelStatus(
          capture === micCapture
            ? "\u30de\u30a4\u30af\u304c\u505c\u6b62\u3057\u307e\u3057\u305f\u3002\u518d\u53d6\u5f97\u3092\u8a66\u884c\u3057\u307e\u3059"
            : "\u76f8\u624b\u97f3\u58f0\u304c\u505c\u6b62\u3057\u307e\u3057\u305f\u3002\u518d\u53d6\u5f97\u3092\u8a66\u884c\u3057\u307e\u3059"
        );
        ensureAutoCaptureSoon(600);
      }
    };
  }
}

async function flushCaptureChunk(capture, source, thresholds) {
  if (!capture.running && !capture.wanted) return;
  if (capture.inFlight) return;
  if (!capture.chunks.length) return;

  const localChunks = capture.chunks;
  const localRms = capture.rmsMax;
  const localTotalFrames = capture.totalFrames;
  const localSpeechFrames = capture.speechFrames;
  capture.chunks = [];
  capture.rmsMax = 0;
  capture.totalFrames = 0;
  capture.speechFrames = 0;

  const speechRatio = localTotalFrames > 0 ? localSpeechFrames / localTotalFrames : 0;
  if (localRms < thresholds.minRms) {
    return;
  }
  if (localSpeechFrames < thresholds.minSpeechFrames) {
    return;
  }
  if (speechRatio < thresholds.minSpeechRatio) {
    return;
  }

  const combined = concatFloat32(localChunks);
  const inputRate = capture.context ? capture.context.sampleRate : TARGET_SAMPLE_RATE;
  const resampled = downsampleBuffer(combined, inputRate, TARGET_SAMPLE_RATE);
  if (!resampled.length) return;

  const wavBytes = encodeWavPcm16(resampled, TARGET_SAMPLE_RATE);
  const b64 = bytesToBase64(wavBytes);

  capture.inFlight = true;
  try {
    const response = await fetch(AUDIO_TRANSCRIBE_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        audio_b64: b64,
        mime_type: "audio/wav",
        mode: currentMode,
        is_final: true
      })
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const result = await response.json();
    if (result?.transcribed === true) {
      setPanelStatus(
        source === "mic"
          ? "\u30de\u30a4\u30af\u97f3\u58f0\u3092\u6587\u5b57\u8d77\u3053\u3057"
          : "\u76f8\u624b\u97f3\u58f0\u3092\u6587\u5b57\u8d77\u3053\u3057"
      );
    }
  } catch (_) {
    setPanelStatus(
      source === "mic"
        ? "\u30de\u30a4\u30af\u97f3\u58f0\u9001\u4fe1\u306b\u5931\u6557\u3057\u307e\u3057\u305f"
        : "\u76f8\u624b\u97f3\u58f0\u9001\u4fe1\u306b\u5931\u6557\u3057\u307e\u3057\u305f"
    );
  } finally {
    capture.inFlight = false;
  }
}

function stopCapture(capture) {
  capture.wanted = false;
  cleanupCapture(capture);
  if (capture === micCapture) {
    setMicState(false);
  } else {
    setPeerState(false);
  }
}

function cleanupCapture(capture) {
  if (capture.flushTimer) {
    clearInterval(capture.flushTimer);
    capture.flushTimer = null;
  }
  if (capture.processorNode) {
    try {
      capture.processorNode.disconnect();
    } catch (_) {}
    capture.processorNode.onaudioprocess = null;
    capture.processorNode = null;
  }
  if (capture.sourceNode) {
    try {
      capture.sourceNode.disconnect();
    } catch (_) {}
    capture.sourceNode = null;
  }
  if (capture.gainNode) {
    try {
      capture.gainNode.disconnect();
    } catch (_) {}
    capture.gainNode = null;
  }
  if (capture.context) {
    try {
      capture.context.close();
    } catch (_) {}
    capture.context = null;
  }
  if (capture.stream) {
    capture.stream.getTracks().forEach((track) => track.stop());
    capture.stream = null;
  }
  capture.chunks = [];
  capture.rmsMax = 0;
  capture.totalFrames = 0;
  capture.speechFrames = 0;
  capture.inFlight = false;
  capture.running = false;
}

function calcRms(floatData) {
  if (!floatData.length) return 0;
  let sum = 0;
  for (let i = 0; i < floatData.length; i += 1) {
    const x = floatData[i];
    sum += x * x;
  }
  return Math.sqrt(sum / floatData.length);
}

function concatFloat32(chunks) {
  let length = 0;
  for (const chunk of chunks) {
    length += chunk.length;
  }
  const out = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function downsampleBuffer(buffer, inputRate, outputRate) {
  if (!buffer.length) return new Float32Array(0);
  if (outputRate >= inputRate) return buffer;
  const ratio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i += 1) {
      accum += buffer[i];
      count += 1;
    }
    result[offsetResult] = count ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWavPcm16(samples, sampleRate) {
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

function handleMessage(message) {
  if (!message || typeof message !== "object") return;

  if (message.type === "backend_status") {
    setBackendStatus(Boolean(message.connected));
    return;
  }
  if (message.type === "mode_updated") {
    setMode(message.mode);
    setPanelStatus(`\u30e2\u30fc\u30c9\u3092${modeLabel(message.mode)}\u306b\u5909\u66f4`);
    return;
  }
  if (message.type === "stream_toggle") {
    setStreamEnabled(Boolean(message.enabled));
    return;
  }
  if (message.type === "status") {
    setPanelStatus(message.text || "\u63a5\u7d9a\u6e08\u307f");
    return;
  }
  if (!streamingEnabled) return;

  if (message.type === "transcript") {
    appendTranscript(message);
    setPanelStatus(
      message.is_final === false ? "\u5b57\u5e55\u751f\u6210\u4e2d..." : "\u5b57\u5e55\u3092\u66f4\u65b0"
    );
    return;
  }
  if (message.type === "advisor_suggestions") {
    renderSuggestions(message);
    if (message.mode) {
      setMode(message.mode);
    }
    setPanelStatus("\u5019\u88dc\u3092\u66f4\u65b0");
  }
}

chrome.runtime.onMessage.addListener((message) => {
  handleMessage(message);
});

document.addEventListener("keydown", (event) => {
  if (!event.altKey) return;
  if (!["1", "2", "3"].includes(event.key)) return;
  const idx = Number(event.key) - 1;
  const item = latestAdviceItems[idx];
  if (!item || !item.text) return;
  copyText(item.text);
});

function syncInitialState() {
  chrome.runtime.sendMessage({ type: "popup_ping" }, (res) => {
    if (chrome.runtime.lastError || !res) {
      setBackendStatus(false);
      setPanelStatus("\u30b5\u30fc\u30d3\u30b9\u30ef\u30fc\u30ab\u30fc\u3078\u63a5\u7d9a\u3067\u304d\u307e\u305b\u3093");
      return;
    }
    setBackendStatus(res.wsState === 1);
    setMode(res.mode || "meeting");
    setStreamEnabled(Boolean(res.enabled));
    setMicState(false);
    setPeerState(false);
    setPanelStatus("\u97f3\u58f0\u53d6\u5f97\u3092\u81ea\u52d5\u958b\u59cb\u3057\u307e\u3059");
    refreshMicPermissionChip();
    ensureAutoCaptureSoon(200);
    startAutoRetryLoop();
  });
}

window.addEventListener("beforeunload", () => {
  stopAutoRetryLoop();
  stopCapture(micCapture);
  stopCapture(peerCapture);
});

syncInitialState();
