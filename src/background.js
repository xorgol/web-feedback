/* Web Feedback – background (service worker in Chrome, event page in Firefox). */
const api = globalThis.browser ?? globalThis.chrome;

const INJECT_FILES = ["shared/report.js", "content/snapshot.js", "content/annotator.js"];

async function toggleAnnotator(tabId, open) {
  await api.scripting.executeScript({ target: { tabId }, files: INJECT_FILES });
  const [res] = await api.scripting.executeScript({
    target: { tabId },
    func: (open) => globalThis.__webFeedback?.toggle(open),
    args: [open ?? null],
  });
  return res?.result;
}

/** Download text or a data URL. Firefox refuses data: URLs, Chrome's worker has no createObjectURL. */
async function download({ filename, content, mime, dataUrl }) {
  let url = dataUrl;
  let revoke = null;
  if (typeof URL.createObjectURL === "function") {
    const blob = dataUrl ? await (await fetch(dataUrl)).blob() : new Blob([content], { type: mime });
    url = URL.createObjectURL(blob);
    revoke = () => URL.revokeObjectURL(url);
  } else if (!url) {
    const bytes = new TextEncoder().encode(content);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    url = `data:${mime};base64,${btoa(bin)}`;
  }
  const id = await api.downloads.download({ url, filename, saveAs: false });
  if (revoke) setTimeout(revoke, 60_000);
  return id;
}

async function sendWebhook(body) {
  const { settings = {} } = await api.storage.local.get("settings");
  if (!settings.webhookUrl) throw new Error("No webhook URL set. Add one in the extension options.");
  const headers = { "Content-Type": "application/json" };
  if (settings.webhookToken) headers.Authorization = `Bearer ${settings.webhookToken}`;
  const res = await fetch(settings.webhookUrl, { method: "POST", headers, body });
  if (!res.ok) throw new Error(`Webhook answered ${res.status} ${res.statusText}`);
  return res.status;
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg.type) {
      case "toggle":
        return toggleAnnotator(msg.tabId, msg.open);
      case "capture":
        return api.tabs.captureVisibleTab(sender.tab?.windowId ?? null, { format: "jpeg", quality: 75 });
      case "download":
        return download(msg);
      case "send":
        return sendWebhook(msg.body);
      default:
        throw new Error(`Unknown message ${msg.type}`);
    }
  };
  run().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err?.message || err) })
  );
  return true;
});

api.commands?.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-annotator") return;
  const target = tab ?? (await api.tabs.query({ active: true, currentWindow: true }))[0];
  if (target?.id != null) toggleAnnotator(target.id).catch((e) => console.warn("Web Feedback:", e));
});
