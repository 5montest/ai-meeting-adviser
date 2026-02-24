const enabledEl = document.getElementById("enabled");
const modeEl = document.getElementById("mode");
const openSidePanelEl = document.getElementById("openSidePanel");
const refreshEl = document.getElementById("refresh");
const statusEl = document.getElementById("status");

function wsLabel(state) {
  const labels = {
    "-1": "\u672a\u751f\u6210",
    0: "\u63a5\u7d9a\u4e2d",
    1: "\u63a5\u7d9a",
    2: "\u5207\u65ad\u4e2d",
    3: "\u5207\u65ad"
  };
  return labels[String(state)] || String(state);
}

function modeLabel(mode) {
  const labels = {
    meeting: "\u4f1a\u8b70",
    casual: "\u96d1\u8ac7",
    interview: "\u9762\u63a5"
  };
  return labels[String(mode)] || String(mode);
}

function ping() {
  chrome.runtime.sendMessage({ type: "popup_ping" }, (res) => {
    if (chrome.runtime.lastError) {
      statusEl.textContent =
        "\u30b5\u30fc\u30d3\u30b9\u30ef\u30fc\u30ab\u30fc\u306b\u63a5\u7d9a\u3067\u304d\u307e\u305b\u3093";
      return;
    }
    enabledEl.checked = Boolean(res?.enabled);
    modeEl.value = res?.mode || "meeting";
    statusEl.textContent = `\u8868\u793a: ${res?.enabled ? "ON" : "OFF"} / \u30e2\u30fc\u30c9: ${modeLabel(
      res?.mode
    )} / WS: ${wsLabel(res?.wsState)}`;
  });
}

enabledEl.addEventListener("change", () => {
  chrome.runtime.sendMessage(
    { type: "popup_toggle", enabled: enabledEl.checked },
    (res) => {
      if (chrome.runtime.lastError) {
        statusEl.textContent = "\u914d\u4fe1\u5207\u308a\u66ff\u3048\u306b\u5931\u6557\u3057\u307e\u3057\u305f";
        return;
      }
      statusEl.textContent = res?.enabled
        ? "\u914d\u4fe1\u3092\u6709\u52b9\u5316\u3057\u307e\u3057\u305f"
        : "\u914d\u4fe1\u3092\u7121\u52b9\u5316\u3057\u307e\u3057\u305f";
      setTimeout(ping, 300);
    }
  );
});

modeEl.addEventListener("change", () => {
  chrome.runtime.sendMessage(
    { type: "popup_set_mode", mode: modeEl.value },
    (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        statusEl.textContent = "\u30e2\u30fc\u30c9\u66f4\u65b0\u306b\u5931\u6557\u3057\u307e\u3057\u305f";
        return;
      }
      statusEl.textContent = `\u30e2\u30fc\u30c9\u3092\u5909\u66f4\u3057\u307e\u3057\u305f: ${modeLabel(res.mode)}`;
      setTimeout(ping, 300);
    }
  );
});

openSidePanelEl.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "open_side_panel" }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      statusEl.textContent = "\u30b5\u30a4\u30c9\u30d1\u30cd\u30eb\u3092\u958b\u3051\u307e\u305b\u3093";
      return;
    }
    statusEl.textContent = "\u30b5\u30a4\u30c9\u30d1\u30cd\u30eb\u3092\u958b\u304d\u307e\u3057\u305f";
    setTimeout(ping, 300);
  });
});

refreshEl.addEventListener("click", ping);
ping();
