const api = globalThis.browser ?? globalThis.chrome;
const FIELDS = ["reviewer", "webhookUrl", "webhookToken", "autoScreenshot"];
const $ = (id) => document.getElementById(id);

function status(msg, err) {
  $("status").textContent = msg;
  $("status").className = err ? "err" : "";
}

api.storage.local.get("settings").then(({ settings = {} }) => {
  for (const f of FIELDS) {
    const el = $(f);
    if (el.type === "checkbox") el.checked = !!settings[f];
    else el.value = settings[f] || "";
  }
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const settings = {};
  for (const f of FIELDS) {
    const el = $(f);
    settings[f] = el.type === "checkbox" ? el.checked : el.value.trim();
  }
  if (settings.webhookUrl) {
    let origin;
    try {
      const u = new URL(settings.webhookUrl);
      if (!/^https?:$/.test(u.protocol)) throw new Error();
      origin = `${u.protocol}//${u.hostname}/*`;
    } catch {
      return status("That webhook URL isn't a valid http(s) address.", true);
    }
    // must run inside the click: browsers only allow permission prompts from a user gesture
    const granted = await api.permissions.request({ origins: [origin] }).catch(() => false);
    if (!granted) return status("Without permission to reach that site the Send button can't work.", true);
  }
  await api.storage.local.set({ settings });
  status("Saved.");
});
