const BACKEND_WS_URL = "ws://127.0.0.1:8765/ws";
const RETRY_MS = 1500;
const ALLOWED_MODES = new Set(["meeting", "casual", "interview"]);

let socket = null;
let retryTimer = null;
let currentMode = "meeting";

function clearRetry() {
  if (!retryTimer) return;
  clearTimeout(retryTimer);
  retryTimer = null;
}

function scheduleReconnect() {
  clearRetry();
  retryTimer = setTimeout(connectWebSocket, RETRY_MS);
}

async function loadSettings() {
  const defaults = { advisorMode: "meeting" };
  const values = await chrome.storage.local.get(defaults);
  currentMode = ALLOWED_MODES.has(values.advisorMode) ? values.advisorMode : "meeting";
  await chrome.storage.local.set({ advisorEnabled: true, advisorMode: currentMode });
}

async function saveMode() {
  await chrome.storage.local.set({
    advisorEnabled: true,
    advisorMode: currentMode
  });
}

function relayToViews(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function relayAlwaysOnState() {
  relayToViews({ type: "stream_toggle", enabled: true });
}

async function configureSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (_) {
    // Older Chrome versions may not support this behavior.
  }
}

async function openSidePanelForCurrentWindow() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || typeof tab.windowId !== "number") {
      return false;
    }
    await chrome.sidePanel.open({ windowId: tab.windowId });
    return true;
  } catch (_) {
    return false;
  }
}

function sendModeToBackend() {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }
  socket.send(
    JSON.stringify({
      type: "set_mode",
      mode: currentMode,
      timestamp: new Date().toISOString()
    })
  );
}

function connectWebSocket() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  clearRetry();
  try {
    socket = new WebSocket(BACKEND_WS_URL);
  } catch (_) {
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    relayToViews({
      type: "backend_status",
      connected: true,
      timestamp: new Date().toISOString()
    });
    relayAlwaysOnState();
    socket.send(
      JSON.stringify({
        type: "ping",
        timestamp: new Date().toISOString()
      })
    );
    sendModeToBackend();
  };

  socket.onmessage = (event) => {
    try {
      const payload = JSON.parse(event.data);
      relayToViews(payload);
    } catch (_) {
      // Ignore invalid payloads.
    }
  };

  socket.onclose = () => {
    relayToViews({
      type: "backend_status",
      connected: false,
      timestamp: new Date().toISOString()
    });
    scheduleReconnect();
  };

  socket.onerror = () => {
    if (socket) socket.close();
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  await loadSettings();
  await configureSidePanelBehavior();
  relayAlwaysOnState();
  relayToViews({ type: "mode_updated", mode: currentMode });
  connectWebSocket();
});

chrome.runtime.onStartup.addListener(async () => {
  await loadSettings();
  await configureSidePanelBehavior();
  relayAlwaysOnState();
  relayToViews({ type: "mode_updated", mode: currentMode });
  connectWebSocket();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "popup_toggle") {
    relayAlwaysOnState();
    sendResponse({ ok: true, enabled: true, forced: true, mode: currentMode });
    return true;
  }

  if (message.type === "popup_set_mode") {
    const mode = String(message.mode || "");
    if (!ALLOWED_MODES.has(mode)) {
      sendResponse({ ok: false, error: "\u7121\u52b9\u306a\u30e2\u30fc\u30c9\u3067\u3059" });
      return true;
    }
    currentMode = mode;
    saveMode().then(() => {
      sendModeToBackend();
      relayToViews({ type: "mode_updated", mode: currentMode });
      sendResponse({ ok: true, mode: currentMode });
    });
    return true;
  }

  if (message.type === "popup_ping") {
    sendResponse({
      ok: true,
      enabled: true,
      mode: currentMode,
      wsState: socket ? socket.readyState : -1
    });
    return true;
  }

  if (message.type === "open_side_panel") {
    openSidePanelForCurrentWindow().then((opened) => {
      sendResponse({ ok: opened });
    });
    return true;
  }
});

loadSettings().then(async () => {
  await configureSidePanelBehavior();
  relayAlwaysOnState();
  connectWebSocket();
});
