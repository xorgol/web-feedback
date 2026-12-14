const api = globalThis.browser ?? globalThis.chrome;
const $ = (s) => document.querySelector(s);
const esc = WFReport.esc;

let tab;
let open = false;

const send = (msg) =>
  api.runtime.sendMessage(msg).then((r) => {
    if (!r?.ok) throw new Error(r?.error || "No response");
    return r.result;
  });

function pageKeyFor(url) {
  try {
    const u = new URL(url);
    return "page:" + u.origin + u.pathname + u.search;
  } catch {
    return null;
  }
}

async function allPages() {
  const data = await api.storage.local.get(null);
  return Object.entries(data)
    .filter(([k]) => k.startsWith("page:"))
    .map(([, v]) => v)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function showError(msg) {
  const el = $("#error");
  el.textContent = msg;
  el.hidden = !msg;
}

async function refresh() {
  const pages = await allPages();
  const { settings = {} } = await api.storage.local.get("settings");
  const key = tab?.url && pageKeyFor(tab.url);
  const here = pages.find((p) => "page:" + p.url === key);
  const n = here?.annotations.length || 0;
  $("#count").textContent = n ? `${n} feedback item${n > 1 ? "s" : ""} on this page` : "No feedback on this page yet";

  const total = pages.reduce((s, p) => s + p.annotations.length, 0);
  $("#total").textContent = total ? `${total} on ${pages.length} page${pages.length > 1 ? "s" : ""}` : "";
  $("#pages").innerHTML = pages.length
    ? pages
        .map(
          (p) => `<li><span class="n">${p.annotations.length}</span><a href="${esc(p.url)}" title="${esc(p.url)}">${esc(p.title || p.url)}</a><button class="del" data-url="${esc(p.url)}" title="Delete feedback for this page">✕</button></li>`
        )
        .join("")
    : `<li class="empty">Nothing yet</li>`;
  $("#exports").hidden = !pages.length;
  $("#send").hidden = !settings.webhookUrl;
  return { pages, settings };
}

async function init() {
  [tab] = await api.tabs.query({ active: true, currentWindow: true });
  $("#page").textContent = tab?.title || tab?.url || "This tab";
  $("#page").title = tab?.url || "";

  const cmds = (await api.commands?.getAll?.()) || [];
  const sc = cmds.find((c) => c.name === "toggle-annotator")?.shortcut;
  $("#shortcut").textContent = sc || "not set";

  try {
    const [res] = await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => globalThis.__webFeedback?.isOpen() ?? false,
    });
    open = !!res?.result;
  } catch {
    $("#toggle").disabled = true;
    showError("The browser doesn't let extensions run on this page (built-in or store pages). Open a regular website.");
  }
  $("#toggle").textContent = open ? "Stop annotating" : "Start annotating";
  await refresh();
}

$("#toggle").addEventListener("click", async () => {
  try {
    await send({ type: "toggle", tabId: tab.id, open: !open });
    window.close();
  } catch (e) {
    showError(e.message);
  }
});

$("#options").addEventListener("click", () => api.runtime.openOptionsPage());

$("#pages").addEventListener("click", async (e) => {
  const del = e.target.closest(".del");
  const link = e.target.closest("a");
  if (del) {
    if (!confirm("Delete all feedback for this page?")) return;
    await api.storage.local.remove("page:" + del.dataset.url);
    refresh();
  } else if (link) {
    e.preventDefault();
    api.tabs.create({ url: link.href });
  }
});

$("#exports").addEventListener("click", async (e) => {
  const fmt = e.target.closest("button")?.dataset.fmt;
  if (!fmt) return;
  const { pages, settings } = await refresh();
  const name = `web-feedback-${new Date().toISOString().slice(0, 10)}`;
  try {
    if (fmt === "send") {
      await send({ type: "send", body: WFReport.toJSON(pages, settings) });
      e.target.textContent = "Sent ✓";
    } else {
      const map = {
        html: ["text/html", WFReport.toHTML],
        md: ["text/markdown", WFReport.toMarkdown],
        json: ["application/json", WFReport.toJSON],
      };
      const [mime, fn] = map[fmt];
      await send({ type: "download", filename: `${name}.${fmt}`, mime, content: fn(pages, settings) });
    }
    showError("");
  } catch (err) {
    showError(err.message);
  }
});

init();
