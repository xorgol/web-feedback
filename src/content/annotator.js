/* Web Feedback – in-page annotator. Injected on demand (activeTab) by the background script.
 * Modes:  none  – page works normally; selecting text offers "Comment"
 *         pin   – click any element to attach a comment to it
 *         edit  – click any element to change its text / styles live; saved as a suggested change */
(() => {
  if (globalThis.__webFeedback) return;

  const api = globalThis.browser ?? globalThis.chrome;
  const R = globalThis.WFReport;
  const esc = R.esc;
  const pageKey = () => "page:" + location.origin + location.pathname + location.search;

  const STYLE_FIELDS = [
    { prop: "color", label: "Text colour", type: "color" },
    { prop: "background-color", label: "Background", type: "color" },
    { prop: "font-size", label: "Font size" },
    { prop: "font-weight", label: "Weight", options: ["", "300", "400", "500", "600", "700", "800"] },
    { prop: "text-align", label: "Align", options: ["", "left", "center", "right", "justify"] },
    { prop: "padding", label: "Padding" },
    { prop: "margin", label: "Margin" },
    { prop: "width", label: "Width" },
    { prop: "border-radius", label: "Radius" },
  ];

  const S = {
    open: false,
    mode: null, // null | "pin" | "edit"
    key: pageKey(),
    annotations: [],
    settings: {},
    showChanges: true,
    panel: false,
    draft: null, // composer state
    selection: null, // { range, rect }
    lastSaved: "",
  };
  const originals = new Map(); // edit annotation id -> { el, style, html }

  /* ---------- helpers ---------- */

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const send = (msg) =>
    api.runtime.sendMessage(msg).then((r) => {
      if (!r?.ok) throw new Error(r?.error || "No response from extension");
      return r.result;
    });
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))));

  function cssPath(el) {
    if (!(el instanceof Element)) return "";
    const unique = (sel) => {
      try { return document.querySelectorAll(sel).length === 1; } catch { return false; }
    };
    if (el.id && unique("#" + CSS.escape(el.id))) return "#" + CSS.escape(el.id);
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      const tag = node.localName;
      let part = tag;
      const testAttr = ["data-testid", "data-test", "data-qa", "data-cy"].find((a) => node.hasAttribute(a));
      if (node !== el && node.id && unique("#" + CSS.escape(node.id))) {
        parts.unshift("#" + CSS.escape(node.id));
        break;
      }
      if (testAttr) part = `${tag}[${testAttr}="${CSS.escape(node.getAttribute(testAttr))}"]`;
      else if (node.parentElement) {
        const same = [...node.parentElement.children].filter((c) => c.localName === tag);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (unique(parts.join(" > "))) break;
    }
    return parts.join(" > ");
  }

  const find = (sel) => {
    if (!sel) return null;
    try { return document.querySelector(sel); } catch { return null; }
  };

  function sanitize(html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    t.content.querySelectorAll("script,iframe,object,embed,link,meta,base").forEach((n) => n.remove());
    t.content.querySelectorAll("*").forEach((n) => {
      for (const a of [...n.attributes]) {
        if (/^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value)))
          n.removeAttribute(a.name);
      }
    });
    return t.innerHTML;
  }

  function parseCSS(text) {
    const out = {};
    for (const decl of String(text || "").split(";")) {
      const i = decl.indexOf(":");
      if (i < 0) continue;
      const p = decl.slice(0, i).trim().toLowerCase();
      const v = decl.slice(i + 1).replace(/!important/i, "").trim();
      if (/^-{0,2}[a-z][a-z0-9-]*$/.test(p) && v) out[p] = v;
    }
    return out;
  }

  function rgbToHex(c) {
    const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return m ? "#" + m.slice(1, 4).map((n) => (+n).toString(16).padStart(2, "0")).join("") : "#000000";
  }

  /* ---------- text index for highlights ---------- */

  function textIndex() {
    const nodes = [];
    let text = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || p.closest("script,style,noscript,textarea,template") || p === host) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let n; (n = walker.nextNode()); ) {
      nodes.push({ node: n, start: text.length });
      text += n.data;
    }
    return { nodes, text };
  }

  function pointToOffset(idx, container, offset) {
    if (container.nodeType === 3) {
      const e = idx.nodes.find((x) => x.node === container);
      return e ? e.start + offset : -1;
    }
    const child = container.childNodes[offset];
    if (!child) {
      // after last child: first text node following container
      for (const e of idx.nodes) if (container.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING && !container.contains(e.node)) return e.start;
      return idx.text.length;
    }
    for (const e of idx.nodes)
      if (child === e.node || child.contains(e.node) || child.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING) return e.start;
    return idx.text.length;
  }

  function quoteFromRange(range) {
    const idx = textIndex();
    const start = pointToOffset(idx, range.startContainer, range.startOffset);
    const end = pointToOffset(idx, range.endContainer, range.endOffset);
    if (start < 0 || end <= start) return null;
    return {
      exact: idx.text.slice(start, end),
      prefix: idx.text.slice(Math.max(0, start - 32), start),
      suffix: idx.text.slice(end, end + 32),
    };
  }

  function highlight(a) {
    const q = a.quote;
    if (!q?.exact || document.querySelector(`mark[data-wf-id="${a.id}"]`)) return;
    const idx = textIndex();
    let start = idx.text.indexOf(q.prefix + q.exact + q.suffix);
    start = start >= 0 ? start + q.prefix.length : idx.text.indexOf(q.exact);
    if (start < 0) return;
    const end = start + q.exact.length;
    const segs = [];
    for (const e of idx.nodes) {
      const s = Math.max(start, e.start), t = Math.min(end, e.start + e.node.data.length);
      if (s < t && e.node.data.slice(s - e.start, t - e.start).trim()) segs.push([e.node, s - e.start, t - e.start]);
    }
    for (const [node, s, t] of segs.reverse()) {
      const r = document.createRange();
      r.setStart(node, s);
      r.setEnd(node, t);
      const m = document.createElement("mark");
      m.dataset.wfId = a.id;
      m.style.cssText = "background:rgba(255,196,0,.45)!important;color:inherit!important;padding:0!important;border-radius:2px!important;";
      try { r.surroundContents(m); } catch { /* range crosses element boundary */ }
    }
  }

  function unhighlight(id) {
    document.querySelectorAll(id ? `mark[data-wf-id="${id}"]` : "mark[data-wf-id]").forEach((m) => {
      const p = m.parentNode;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      m.remove();
      p.normalize();
    });
  }

  /* ---------- page edits ---------- */

  function snapshot(el) {
    return { el, style: el.getAttribute("style"), html: el.innerHTML };
  }

  function restore(snap, withHtml = true) {
    const { el } = snap;
    if (snap.style == null) el.removeAttribute("style");
    else el.setAttribute("style", snap.style);
    if (withHtml && el.innerHTML !== snap.html) el.innerHTML = snap.html;
  }

  function setStyles(el, styles) {
    for (const [p, v] of Object.entries(styles)) el.style.setProperty(p, v, "important");
  }

  function applyEdit(a) {
    if (originals.has(a.id)) return;
    const el = find(a.anchor?.selector);
    if (!el) return;
    originals.set(a.id, snapshot(el));
    if (a.edit.html != null) el.innerHTML = sanitize(a.edit.html);
    setStyles(el, Object.fromEntries(Object.entries(a.edit.styles || {}).map(([p, v]) => [p, v.after])));
  }

  function revertEdit(id) {
    const snap = originals.get(id);
    if (!snap) return;
    restore(snap);
    originals.delete(id);
  }

  const edits = () => S.annotations.filter((a) => a.kind === "edit");
  function applyAllEdits() { if (S.showChanges) edits().forEach(applyEdit); }
  function revertAllEdits() { [...edits()].reverse().forEach((a) => revertEdit(a.id)); }

  /* ---------- storage ---------- */

  function record() {
    return {
      url: location.origin + location.pathname + location.search,
      title: document.title,
      annotations: S.annotations,
      updatedAt: Date.now(),
    };
  }

  async function save() {
    if (!S.annotations.length) {
      S.lastSaved = "";
      await api.storage.local.remove(S.key);
    } else {
      const rec = record();
      S.lastSaved = JSON.stringify(rec.annotations);
      await api.storage.local.set({ [S.key]: rec });
    }
    render();
  }

  async function load() {
    const data = await api.storage.local.get([S.key, "settings"]);
    S.settings = data.settings || {};
    S.annotations = data[S.key]?.annotations || [];
    S.lastSaved = JSON.stringify(S.annotations);
  }

  function attachPage() {
    S.annotations.filter((a) => a.kind === "text").forEach(highlight);
    applyAllEdits();
  }
  function detachPage() {
    revertAllEdits();
    unhighlight();
  }

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !S.open) return;
    if (changes.settings) S.settings = changes.settings.newValue || {};
    if (changes[S.key]) {
      const next = changes[S.key].newValue?.annotations || [];
      if (JSON.stringify(next) !== S.lastSaved) {
        detachPage();
        S.annotations = next;
        S.lastSaved = JSON.stringify(next);
        attachPage();
      }
    }
    render();
  });

  /* ---------- UI ---------- */

  const host = document.createElement("web-feedback-ui");
  host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  let inlineStyle = "";
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT());
    root.adoptedStyleSheets = [sheet]; // not subject to the page's CSP
  } catch {
    inlineStyle = `<style>${CSS_TEXT()}</style>`;
  }
  root.innerHTML = `${inlineStyle}
<div class="wrap">
  <div class="hover" hidden></div>
  <div class="pins"></div>
  <button class="selbtn" hidden title="Comment on the selected text">💬 Comment</button>
  <aside class="panel" hidden></aside>
  <form class="composer" hidden></form>
  <div class="toolbar" role="toolbar" aria-label="Web Feedback">
    <button data-act="pin" title="Comment on an element (C)">📍<span>Comment</span></button>
    <button data-act="edit" title="Edit the page: text and styles (E)">✏️<span>Edit</span></button>
    <button data-act="changes" title="Show the page with or without your changes">👁<span>Changes</span></button>
    <button data-act="list" title="All feedback on this page (L)">☰<span class="count">0</span></button>
    <button data-act="close" title="Close Web Feedback (Esc twice)">✕</button>
  </div>
  <div class="toast" hidden></div>
</div>`;
  const $ = (s) => root.querySelector(s);
  const wrap = $(".wrap"), hoverBox = $(".hover"), pinsEl = $(".pins"), selBtn = $(".selbtn"),
    panel = $(".panel"), composer = $(".composer"), toolbar = $(".toolbar"), toastEl = $(".toast");

  // keep page shortcuts from swallowing typing inside our UI
  for (const t of ["keydown", "keyup", "keypress", "input", "focusin"]) host.addEventListener(t, (e) => e.stopPropagation());

  let toastTimer;
  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.classList.toggle("err", !!err);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 3200);
  }

  function setMode(mode) {
    S.mode = S.mode === mode ? null : mode;
    hoverBox.hidden = true;
    selBtn.hidden = true;
    render();
    if (S.mode) toast(S.mode === "pin" ? "Click any element to comment on it. Esc to stop." : "Click any element to change its text or style. Esc to stop.");
  }

  function pinPosition(a, i) {
    let el, x, y;
    if (a.kind === "text") {
      el = document.querySelector(`mark[data-wf-id="${a.id}"]`);
      if (el) { const r = el.getClientRects()[0] || el.getBoundingClientRect(); return { x: r.left, y: r.top }; }
    } else {
      el = find(a.anchor?.selector);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width || r.height) {
          if (a.kind === "edit") {
            // block elements are often much wider than their text: sit at the end of the content
            const rg = document.createRange();
            rg.selectNodeContents(el);
            const tr = rg.getBoundingClientRect();
            return { x: tr.width ? Math.min(r.right, tr.right + 6) : r.right, y: r.top };
          }
          return { x: r.left + a.anchor.relX * r.width, y: r.top + a.anchor.relY * r.height };
        }
      }
    }
    x = (a.anchor?.docX ?? 20 + i * 4) - scrollX;
    y = (a.anchor?.docY ?? 20) - scrollY;
    return { x, y, lost: true };
  }

  function positionPins() {
    if (!S.open) return;
    const pins = pinsEl.children;
    S.annotations.forEach((a, i) => {
      const p = pinPosition(a, i);
      const pin = pins[i];
      if (!pin) return;
      const x = Math.min(Math.max(p.x, 14), innerWidth - 34);
      const y = Math.min(Math.max(p.y, 14), innerHeight - 14);
      pin.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      pin.classList.toggle("lost", !!p.lost);
    });
    if (S.draft?.el) outline(S.draft.el);
  }

  function outline(el) {
    const r = el.getBoundingClientRect();
    Object.assign(hoverBox.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    hoverBox.dataset.label = el.localName + (el.id ? "#" + el.id : el.classList[0] ? "." + el.classList[0] : "");
    hoverBox.classList.toggle("editing", S.mode === "edit" || S.draft?.kind === "edit");
    hoverBox.hidden = false;
  }

  function render() {
    if (!S.open) return;
    wrap.classList.toggle("mode-pin", S.mode === "pin");
    wrap.classList.toggle("mode-edit", S.mode === "edit");
    toolbar.querySelector('[data-act="pin"]').classList.toggle("on", S.mode === "pin");
    toolbar.querySelector('[data-act="edit"]').classList.toggle("on", S.mode === "edit");
    const ch = toolbar.querySelector('[data-act="changes"]');
    ch.classList.toggle("on", S.showChanges);
    ch.hidden = !edits().length;
    toolbar.querySelector('[data-act="list"]').classList.toggle("on", S.panel);
    toolbar.querySelector(".count").textContent = S.annotations.length;
    document.documentElement.style.cursor = S.mode ? "crosshair" : "";

    pinsEl.innerHTML = S.annotations
      .map((a, i) => `<button class="pin k-${a.kind} ${a.status === "resolved" ? "resolved" : ""}" data-id="${a.id}" title="${esc(a.comment || R.KIND_LABEL[a.kind])}">${a.kind === "edit" ? "✎" : ""}${i + 1}</button>`)
      .join("");
    positionPins();
    renderPanel();
  }

  function renderPanel() {
    panel.hidden = !S.panel;
    if (!S.panel) return;
    const has = S.annotations.length > 0;
    panel.innerHTML = `<header>
  <h2>Feedback <small>${S.annotations.length}</small></h2>
  <button class="icon" data-act="panel-close" title="Close list">✕</button>
</header>
<div class="exports">
  <button data-act="copy-md" ${has ? "" : "disabled"}>Copy Markdown</button>
  <button data-act="dl-html" ${has ? "" : "disabled"}>HTML report</button>
  <button data-act="dl-md" ${has ? "" : "disabled"}>.md</button>
  <button data-act="dl-json" ${has ? "" : "disabled"}>.json</button>
  <button data-act="dl-page" ${has ? "" : "disabled"} title="This page as one HTML file, with your changes and numbered notes built in">Annotated page</button>
  ${S.settings.webhookUrl ? `<button class="primary" data-act="send" ${has ? "" : "disabled"}>Send to developer</button>` : ""}
</div>
<ol class="list">${
      has
        ? S.annotations
            .map((a, i) => {
              const ed = a.edit;
              const detail =
                a.kind === "text"
                  ? `<blockquote>${esc(a.quote?.exact)}</blockquote>`
                  : a.kind === "edit"
                  ? `<div class="chg">${ed.text ? `<div><b>Text:</b> <s>${esc(trunc(ed.text.before))}</s> → ${esc(trunc(ed.text.after))}</div>` : ""}${Object.entries(ed.styles || {}).map(([p, v]) => `<div><code>${esc(p)}: ${esc(v.after)}</code></div>`).join("")}</div>`
                  : `<div class="el"><code>${esc(trunc(a.anchor?.selector, 60))}</code></div>`;
              return `<li data-id="${a.id}" class="${a.status === "resolved" ? "resolved" : ""}">
  <div class="row"><span class="n k-${a.kind}">${i + 1}</span><span class="tag ${a.category}">${R.CATEGORIES[a.category] || "Note"}</span><span class="kind">${R.KIND_LABEL[a.kind]}</span>${a.screenshot ? '<span title="Has screenshot">📷</span>' : ""}</div>
  ${a.comment ? `<p>${esc(a.comment)}</p>` : ""}${detail}
  <div class="actions"><button data-act="item-edit">Edit</button><button data-act="item-resolve">${a.status === "resolved" ? "Reopen" : "Resolve"}</button><button data-act="item-delete" class="danger">Delete</button></div>
</li>`;
            })
            .join("")
        : `<li class="empty">No feedback yet.<br>Use <b>📍 Comment</b> to pin a note to an element, select text to comment on it, or <b>✏️ Edit</b> to change the page and suggest the result.</li>`
    }</ol>
<footer>
  ${has ? `<button data-act="clear" class="danger">Delete all on this page</button>` : ""}
</footer>`;
  }

  const trunc = (s, n = 80) => ((s = String(s ?? "")).length > n ? s.slice(0, n - 1) + "…" : s);

  /* ---------- composer ---------- */

  function openComposer(draft, at) {
    S.draft = draft;
    selBtn.hidden = true;
    const a = draft.existing;
    const cat = a?.category || (draft.kind === "edit" ? "suggestion" : "bug");
    const catOpts = Object.entries(R.CATEGORIES).map(([k, v]) => `<option value="${k}" ${k === cat ? "selected" : ""}>${v}</option>`).join("");
    let editHtml = "";
    if (draft.kind === "edit") {
      const cur = a?.edit?.styles || {};
      const known = new Set(STYLE_FIELDS.map((f) => f.prop).concat("display"));
      const custom = Object.entries(cur).filter(([p]) => !known.has(p)).map(([p, v]) => `${p}: ${v.after};`).join("\n");
      editHtml = `<fieldset class="edit">
  <button type="button" class="wide" data-act="edit-text">✍️ ${draft.el.isContentEditable ? "Done editing text" : "Edit text in place"}</button>
  <div class="grid">${STYLE_FIELDS.map((f) => {
        const val = cur[f.prop]?.after || "";
        const ph = draft.computed[f.prop] || "";
        if (f.options)
          return `<label>${f.label}<select data-prop="${f.prop}">${f.options.map((o) => `<option value="${o}" ${o === val ? "selected" : ""}>${o || `— (${esc(ph)})`}</option>`).join("")}</select></label>`;
        return `<label>${f.label}<span class="inp">${f.type === "color" ? `<input type="color" data-swatch="${f.prop}" value="${rgbToHex(val || ph)}">` : ""}<input type="text" data-prop="${f.prop}" value="${esc(val)}" placeholder="${esc(ph)}"></span></label>`;
      }).join("")}</div>
  <label class="check"><input type="checkbox" data-prop="hide" ${cur.display?.after === "none" ? "checked" : ""}> Hide this element</label>
  <label>More CSS <textarea data-prop="custom" rows="2" placeholder="line-height: 1.6;&#10;letter-spacing: .02em;">${esc(custom)}</textarea></label>
</fieldset>`;
    }
    composer.innerHTML = `<header><b>${draft.kind === "edit" ? "Suggest a change" : draft.kind === "text" ? "Comment on text" : "Comment on element"}</b><code>${esc(trunc(draft.selector, 48))}</code></header>
${draft.quote ? `<blockquote>${esc(trunc(draft.quote.exact, 160))}</blockquote>` : ""}
${editHtml}
<textarea name="comment" rows="3" placeholder="${draft.kind === "edit" ? "Why this change? (optional)" : "What should the developer know?"}">${esc(a?.comment || "")}</textarea>
<div class="row">
  <select name="category">${catOpts}</select>
  <label class="check"><input type="checkbox" name="shot" ${a?.screenshot || (!a && S.settings.autoScreenshot) ? "checked" : ""}> Screenshot</label>
</div>
<div class="row end"><button type="button" data-act="cancel">Cancel</button><button type="submit" class="primary">${a ? "Update" : "Save"}</button></div>`;
    composer.hidden = false;
    placeComposer(at, draft.el?.getBoundingClientRect());
    if (draft.el) outline(draft.el);
    (draft.kind === "edit" ? composer.querySelector('[data-act="edit-text"]') : composer.querySelector('[name="comment"]')).focus();
  }

  /** Put the composer next to the point, avoiding the target's box when there's room. */
  function placeComposer(at, box) {
    const w = composer.offsetWidth, h = composer.offsetHeight, m = 8;
    let x = at.x + 12, y = at.y + 12;
    if (box) {
      if (box.bottom + m + h <= innerHeight) { x = box.left; y = box.bottom + m; }
      else if (box.top - m - h >= 0) { x = box.left; y = box.top - m - h; }
      else if (box.right + m + w <= innerWidth) { x = box.right + m; y = box.top; }
      else if (box.left - m - w >= 0) { x = box.left - m - w; y = box.top; }
    }
    composer.style.left = Math.max(m, Math.min(innerWidth - w - m, x)) + "px";
    composer.style.top = Math.max(m, Math.min(innerHeight - h - m, y)) + "px";
  }

  composer.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("header") || e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX - composer.offsetLeft, sy = e.clientY - composer.offsetTop;
    const move = (ev) => {
      composer.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - sx)) + "px";
      composer.style.top = Math.max(0, Math.min(innerHeight - 30, ev.clientY - sy)) + "px";
    };
    const up = () => { removeEventListener("pointermove", move, true); removeEventListener("pointerup", up, true); };
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", up, true);
  });

  function draftStyles() {
    const styles = {};
    composer.querySelectorAll("[data-prop]").forEach((inp) => {
      const p = inp.dataset.prop;
      if (p === "hide") { if (inp.checked) styles.display = "none"; }
      else if (p === "custom") Object.assign(styles, parseCSS(inp.value));
      else if (inp.value.trim()) styles[p] = inp.value.trim();
    });
    return styles;
  }

  function livePreview() {
    const d = S.draft;
    if (d?.kind !== "edit") return;
    restore(d.base, false);
    setStyles(d.el, draftStyles());
    positionPins();
  }

  function stopTextEditing() {
    const el = S.draft?.el;
    if (el?.isContentEditable && el.hasAttribute("data-wf-editing")) {
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-wf-editing");
    }
  }

  function closeComposer(cancelled) {
    const d = S.draft;
    if (!d) return;
    stopTextEditing();
    if (cancelled && d.kind === "edit") {
      restore(d.base);
      if (d.existing) { originals.delete(d.existing.id); applyEdit(d.existing); }
    }
    S.draft = null;
    composer.hidden = true;
    hoverBox.hidden = true;
    render();
  }

  async function submitComposer() {
    const d = S.draft;
    const fd = new FormData(composer);
    const comment = String(fd.get("comment") || "").trim();
    const wantShot = fd.get("shot") === "on";
    const now = Date.now();
    const a = d.existing || {
      id: uid(),
      kind: d.kind,
      status: "open",
      createdAt: now,
      anchor: d.anchor,
      quote: d.quote,
      viewport: { w: innerWidth, h: innerHeight },
    };
    a.comment = comment;
    a.category = fd.get("category");
    a.updatedAt = now;

    if (d.kind === "edit") {
      stopTextEditing();
      const styles = draftStyles();
      const html = d.el.innerHTML;
      const textChanged = html !== d.base.html;
      if (!textChanged && !Object.keys(styles).length) return toast("Nothing changed yet: edit the text or set a style first.", true);
      a.edit = {
        styles: Object.fromEntries(Object.entries(styles).map(([p, v]) => [p, { before: d.computed[p] ?? "", after: v }])),
        text: textChanged ? { before: d.baseText, after: d.el.innerText } : undefined,
        html: textChanged ? sanitize(html) : undefined,
      };
      if (textChanged) d.el.innerHTML = a.edit.html;
      originals.set(a.id, d.base); // the change is now applied over this snapshot
      if (!S.showChanges) { S.showChanges = true; applyAllEdits(); }
    }

    if (!d.existing) S.annotations.push(a);
    if (d.kind === "text") highlight(a);
    S.draft = null;
    composer.hidden = true;
    hoverBox.hidden = true;
    if (!wantShot) delete a.screenshot;
    await save();
    if (wantShot) {
      a.screenshot = await screenshot();
      if (a.screenshot) await save();
    }
    toast(d.existing ? "Updated." : "Saved.");
  }

  async function screenshot() {
    wrap.classList.add("capturing");
    try {
      await raf2();
      return await send({ type: "capture" });
    } catch (e) {
      toast("Screenshot failed: " + e.message, true);
      return null;
    } finally {
      wrap.classList.remove("capturing");
    }
  }

  function startDraft(kind, el, point, existing) {
    const selector = existing?.anchor?.selector || cssPath(el);
    if (kind === "edit") {
      if (existing) revertEdit(existing.id); // look at the element as it was, to read its original values
      const base = snapshot(el);
      const cs = getComputedStyle(el);
      const computed = {};
      for (let i = 0; i < cs.length; i++) computed[cs[i]] = cs.getPropertyValue(cs[i]);
      const baseText = el.innerText;
      if (existing) { // show the saved change again while editing it
        if (existing.edit.html != null) el.innerHTML = sanitize(existing.edit.html);
        setStyles(el, Object.fromEntries(Object.entries(existing.edit.styles || {}).map(([p, v]) => [p, v.after])));
      }
      const r = el.getBoundingClientRect();
      openComposer({ kind, el, selector, base, baseText, computed, existing,
        anchor: existing?.anchor || { selector, tag: el.localName, docX: r.right + scrollX, docY: r.top + scrollY, text: trunc(el.innerText, 120) } },
        point);
      return;
    }
    const r = el.getBoundingClientRect();
    const anchor = existing?.anchor || {
      selector, tag: el.localName, text: trunc(el.innerText, 120),
      relX: r.width ? (point.x - r.left) / r.width : 0, relY: r.height ? (point.y - r.top) / r.height : 0,
      docX: point.x + scrollX, docY: point.y + scrollY,
    };
    openComposer({ kind, el: kind === "pin" ? el : null, selector, anchor, existing, quote: existing?.quote }, point);
  }

  /* ---------- events ---------- */

  const isOurs = (e) => e.composedPath().includes(host);
  const editingTarget = (e) => S.draft?.el?.isContentEditable && S.draft.el.contains(e.target);

  function blockPage(e) {
    if (!S.open || isOurs(e) || editingTarget(e)) return;
    if (!S.mode && !S.draft) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== "click" || S.draft) return;
    const el = e.target instanceof Element ? e.target : e.target.parentElement;
    if (!el || el === document.documentElement || el === document.body) return toast("Pick a more specific element.", true);
    startDraft(S.mode, el, { x: e.clientX, y: e.clientY });
  }
  const BLOCKED = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "auxclick", "submit"];

  function onMove(e) {
    if (!S.mode || S.draft || isOurs(e)) return;
    const el = e.target;
    if (el instanceof Element && el !== document.documentElement && el !== document.body) outline(el);
    else hoverBox.hidden = true;
  }

  function onSelectionEnd(e) {
    if (!S.open || S.mode || S.draft || isOurs(e)) return;
    setTimeout(() => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) { selBtn.hidden = true; return; }
      const range = sel.getRangeAt(0);
      const rects = range.getClientRects();
      const rect = rects[rects.length - 1] || range.getBoundingClientRect();
      S.selection = { range: range.cloneRange(), rect };
      selBtn.hidden = false;
      selBtn.style.left = Math.min(innerWidth - 120, rect.right + 4) + "px";
      selBtn.style.top = Math.max(4, rect.bottom + 6) + "px";
    }, 0);
  }

  function onKey(e) {
    if (!S.open || isOurs(e) || editingTarget(e)) return;
    const t = e.target;
    if (e.key === "Escape") {
      if (S.draft) closeComposer(true);
      else if (S.mode) setMode(S.mode);
      else if (S.panel) { S.panel = false; render(); }
      else return;
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || t?.isContentEditable || /^(input|textarea|select)$/i.test(t?.localName)) return;
    const k = e.key.toLowerCase();
    if (k === "c") setMode("pin");
    else if (k === "e") setMode("edit");
    else if (k === "l") { S.panel = !S.panel; render(); }
  }

  selBtn.addEventListener("mousedown", (e) => e.preventDefault()); // keep the page selection
  selBtn.addEventListener("click", () => {
    const s = S.selection;
    if (!s) return;
    const quote = quoteFromRange(s.range);
    if (!quote) return toast("Could not anchor that selection.", true);
    const el = s.range.commonAncestorContainer.nodeType === 1 ? s.range.commonAncestorContainer : s.range.commonAncestorContainer.parentElement;
    const r = s.rect;
    openComposer({ kind: "text", el: null, selector: cssPath(el), quote,
      anchor: { selector: cssPath(el), tag: el.localName, docX: r.left + scrollX, docY: r.top + scrollY } },
      { x: r.left, y: r.bottom });
    getSelection().removeAllRanges();
  });

  composer.addEventListener("submit", (e) => { e.preventDefault(); submitComposer(); });
  composer.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitComposer(); }
    if (e.key === "Escape") { e.preventDefault(); closeComposer(true); }
  });
  composer.addEventListener("input", (e) => {
    const sw = e.target.dataset?.swatch;
    if (sw) composer.querySelector(`input[data-prop="${sw}"]`).value = e.target.value;
    const swatch = composer.querySelector(`input[data-swatch="${e.target.dataset?.prop}"]`);
    if (swatch && /^#[0-9a-f]{6}$/i.test(e.target.value.trim())) swatch.value = e.target.value.trim();
    if (e.target.dataset?.prop || sw) livePreview();
  });
  composer.addEventListener("change", (e) => { if (e.target.dataset?.prop) livePreview(); });
  composer.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "cancel") closeComposer(true);
    if (act === "edit-text") {
      const el = S.draft.el;
      if (el.isContentEditable) {
        stopTextEditing();
        e.target.textContent = "✍️ Edit text in place";
      } else {
        el.setAttribute("contenteditable", "true");
        el.setAttribute("data-wf-editing", "");
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        e.target.textContent = "✍️ Done editing text";
        toast("Type on the page to replace the text, or click to place the cursor. Then press Save.");
      }
    }
  });

  toolbar.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (S.draft && act !== "close") closeComposer(true);
    if (act === "pin" || act === "edit") setMode(act);
    else if (act === "list") { S.panel = !S.panel; render(); }
    else if (act === "changes") {
      S.showChanges = !S.showChanges;
      S.showChanges ? applyAllEdits() : revertAllEdits();
      toast(S.showChanges ? "Showing your changes." : "Showing the original page.");
      render();
    } else if (act === "close") toggle(false);
  });

  pinsEl.addEventListener("click", (e) => {
    const id = e.target.closest(".pin")?.dataset.id;
    if (!id) return;
    S.panel = true;
    render();
    const li = panel.querySelector(`li[data-id="${id}"]`);
    li?.scrollIntoView({ block: "nearest" });
    li?.classList.add("flash");
    setTimeout(() => li?.classList.remove("flash"), 1200);
  });

  panel.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    const li = e.target.closest("li[data-id]");
    const a = li && S.annotations.find((x) => x.id === li.dataset.id);
    if (!btn) {
      if (a) jumpTo(a);
      return;
    }
    const act = btn.dataset.act;
    const pages = [record()];
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const base = `feedback-${location.hostname || "page"}-${stamp}`;
    try {
      switch (act) {
        case "panel-close": S.panel = false; render(); break;
        case "copy-md": await copy(R.toMarkdown(pages, S.settings)); toast("Markdown copied: paste it into an issue or chat."); break;
        case "dl-html": await send({ type: "download", filename: base + ".html", mime: "text/html", content: R.toHTML(pages, S.settings) }); toast("Report downloaded."); break;
        case "dl-md": await send({ type: "download", filename: base + ".md", mime: "text/markdown", content: R.toMarkdown(pages, S.settings) }); toast("Markdown downloaded."); break;
        case "dl-json": await send({ type: "download", filename: base + ".json", mime: "application/json", content: R.toJSON(pages, S.settings) }); toast("JSON downloaded."); break;
        case "dl-page":
          btn.disabled = true;
          await send({ type: "download", filename: base + "-annotated.html", mime: "text/html", content: annotatedPage() });
          btn.disabled = false;
          toast("Annotated page downloaded: open it in any browser.");
          break;
        case "send": btn.disabled = true; await send({ type: "send", body: R.toJSON(pages, S.settings) }); toast("Sent to the developer."); btn.disabled = false; break;
        case "clear":
          if (!confirm(`Delete all ${S.annotations.length} feedback item(s) on this page?`)) break;
          detachPage(); S.annotations = []; await save(); break;
        case "item-delete":
          if (!confirm("Delete this item?")) break;
          if (a.kind === "edit") { revertAllEdits(); S.annotations = S.annotations.filter((x) => x !== a); applyAllEdits(); }
          else { unhighlight(a.id); S.annotations = S.annotations.filter((x) => x !== a); }
          await save(); break;
        case "item-resolve": a.status = a.status === "resolved" ? "open" : "resolved"; a.updatedAt = Date.now(); await save(); break;
        case "item-edit": editItem(a); break;
      }
    } catch (err) {
      btn.disabled = false;
      toast(err.message, true);
    }
  });

  /** One HTML file: this page with the edits applied, plus pins and the feedback list. */
  function annotatedPage() {
    if (S.draft) closeComposer(true);
    const wasShowing = S.showChanges;
    if (!wasShowing) { S.showChanges = true; applyAllEdits(); }
    try {
      const byEl = new Map();
      for (const a of edits()) {
        const snap = originals.get(a.id);
        if (snap && !byEl.has(snap.el)) byEl.set(snap.el, { selector: a.anchor.selector, before: { style: snap.style, html: snap.html } });
      }
      const changes = [...byEl].map(([el, c]) => {
        const after = { style: el.getAttribute("style"), html: el.innerHTML };
        if (after.html === c.before.html) after.html = c.before.html = null; // style-only change
        return { ...c, after };
      });
      return globalThis.WFSnapshot.build({
        annotations: S.annotations.map((a) => ({ ...a, css: R.cssFor(a) })),
        changes,
        meta: { reviewer: S.settings.reviewer, categories: R.CATEGORIES, kinds: R.KIND_LABEL },
      });
    } finally {
      if (!wasShowing) { S.showChanges = false; revertAllEdits(); }
    }
  }

  function jumpTo(a) {
    const el = a.kind === "text" ? document.querySelector(`mark[data-wf-id="${a.id}"]`) : find(a.anchor?.selector);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    else scrollTo({ top: (a.anchor?.docY ?? 0) - innerHeight / 3, behavior: "smooth" });
    setTimeout(() => {
      const pin = pinsEl.querySelector(`[data-id="${a.id}"]`);
      pin?.classList.add("flash");
      setTimeout(() => pin?.classList.remove("flash"), 1400);
    }, 450);
  }

  function editItem(a) {
    if (S.draft) closeComposer(true);
    if (a.kind === "edit") {
      if (!S.showChanges) { S.showChanges = true; applyAllEdits(); }
      const el = originals.get(a.id)?.el || find(a.anchor.selector);
      if (!el) return toast("That element is no longer on the page.", true);
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      startDraft("edit", el, { x: r.left, y: r.bottom }, a);
    } else {
      const p = pinPosition(a, S.annotations.indexOf(a));
      openComposer({ kind: a.kind, el: null, selector: a.anchor?.selector, anchor: a.anchor, quote: a.quote, existing: a }, p);
    }
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement("textarea");
      t.value = text;
      root.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
  }

  let ticking = false;
  const schedule = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; positionPins(); });
  };
  let urlTimer;

  async function checkUrl() {
    if (pageKey() === S.key) return;
    closeComposer(true);
    detachPage();
    S.key = pageKey();
    await load();
    attachPage();
    render();
  }

  /* ---------- open / close ---------- */

  async function toggle(force) {
    const open = force == null ? !S.open : !!force;
    if (open === S.open) return S.open;
    if (open) {
      S.open = true;
      S.key = pageKey();
      await load();
      document.documentElement.appendChild(host);
      attachPage();
      for (const t of BLOCKED) addEventListener(t, blockPage, true);
      addEventListener("mousemove", onMove, true);
      addEventListener("mouseup", onSelectionEnd, true);
      addEventListener("keydown", onKey, true);
      addEventListener("scroll", schedule, { capture: true, passive: true });
      addEventListener("resize", schedule);
      urlTimer = setInterval(() => { checkUrl(); positionPins(); }, 800);
      render();
      if (!S.annotations.length) toast("Web Feedback is on: 📍 comment, ✏️ edit, or select text.");
    } else {
      closeComposer(true);
      S.mode = null;
      S.panel = false;
      detachPage();
      for (const t of BLOCKED) removeEventListener(t, blockPage, true);
      removeEventListener("mousemove", onMove, true);
      removeEventListener("mouseup", onSelectionEnd, true);
      removeEventListener("keydown", onKey, true);
      removeEventListener("scroll", schedule, { capture: true });
      removeEventListener("resize", schedule);
      clearInterval(urlTimer);
      document.documentElement.style.cursor = "";
      host.remove();
      S.open = false;
    }
    return S.open;
  }

  globalThis.__webFeedback = { toggle, isOpen: () => S.open };

  /* ---------- styles ---------- */

  function CSS_TEXT() {
    return `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
[hidden]{display:none!important}
.wrap{--accent:#e8492b;--edit:#6d4aff;--ink:#1c1c1e;--muted:#6b6b70;--line:#e4e4e7;--paper:#fff;font-size:13px;line-height:1.45;color:var(--ink)}
button{font:inherit;cursor:pointer;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:7px;padding:5px 10px}
button:hover{background:#f4f4f5}button:disabled{opacity:.45;cursor:default}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.primary:hover{filter:brightness(.95)}
button.danger{color:#b42318}
.toolbar{position:fixed;right:18px;bottom:18px;display:flex;gap:2px;padding:4px;background:#1c1c1e;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.28);pointer-events:auto}
.toolbar button{background:transparent;border:0;color:#f4f4f5;padding:7px 10px;border-radius:8px;display:flex;gap:6px;align-items:center;font-size:13px}
.toolbar button:hover{background:#2f2f33}.toolbar button.on{background:#3a3a40;box-shadow:inset 0 -2px 0 var(--accent)}
.toolbar [data-act="edit"].on{box-shadow:inset 0 -2px 0 var(--edit)}
.toolbar .count{min-width:18px;padding:0 5px;border-radius:9px;background:var(--accent);font-size:11px;font-weight:600;text-align:center}
.hover{position:fixed;border:2px solid var(--accent);background:rgba(232,73,43,.07);border-radius:3px;pointer-events:none;transition:all .05s}
.hover.editing{border-color:var(--edit);background:rgba(109,74,255,.07)}
.hover::after{content:attr(data-label);position:absolute;left:-2px;top:-20px;background:var(--accent);color:#fff;font:11px/1 ui-monospace,Menlo,monospace;padding:3px 5px;border-radius:3px;white-space:nowrap}
.hover.editing::after{background:var(--edit)}
.pin{position:fixed;left:0;top:0;margin:-13px 0 0 -13px;min-width:26px;height:26px;padding:0 6px;border-radius:13px 13px 13px 3px;background:var(--accent);color:#fff;border:2px solid #fff;font-size:12px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,.3);pointer-events:auto;display:grid;place-items:center}
.pin:hover{background:var(--accent);transform-origin:center;filter:brightness(1.1)}
.pin.k-text{background:#c98a00;margin:-30px 0 0 -13px}.pin.k-edit{background:var(--edit);margin:-13px 0 0 -4px}.pin.resolved{background:#8e8e93}.pin.lost{opacity:.6;border-style:dashed}
.pin.flash,li.flash{animation:flash 1.2s}
@keyframes flash{0%,50%{box-shadow:0 0 0 6px rgba(232,73,43,.45)}100%{box-shadow:0 0 0 0 transparent}}
.selbtn{position:fixed;pointer-events:auto;background:#1c1c1e;color:#fff;border:0;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.selbtn:hover{background:#333}
.composer{position:fixed;width:340px;max-height:calc(100vh - 16px);overflow:auto;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:12px;box-shadow:0 14px 40px rgba(0,0,0,.25);pointer-events:auto;display:flex;flex-direction:column;gap:8px}
.composer header{display:flex;flex-direction:column;gap:2px;cursor:move;user-select:none}
code{font:11px ui-monospace,Menlo,monospace;color:var(--muted);word-break:break-all}
blockquote{margin:0;padding:4px 8px;border-left:3px solid #f5c542;background:#fffbea;white-space:pre-wrap;max-height:90px;overflow:auto}
textarea,input[type=text],select{font:inherit;width:100%;border:1px solid var(--line);border-radius:7px;padding:6px 8px;background:#fff;color:var(--ink)}
textarea{resize:vertical}textarea:focus,input:focus,select:focus{outline:2px solid rgba(232,73,43,.35);border-color:var(--accent)}
.row{display:flex;gap:8px;align-items:center}.row select{flex:1}.row.end{justify-content:flex-end}
label{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--muted)}
label.check{flex-direction:row;align-items:center;gap:6px;font-size:12px;color:var(--ink);white-space:nowrap}
fieldset.edit{border:1px solid #e3dcff;background:#faf8ff;border-radius:9px;padding:8px;margin:0;display:flex;flex-direction:column;gap:8px}
.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
.inp{display:flex;gap:3px}.inp input[type=text]{padding:4px 6px;font-size:12px;min-width:0}
input[type=color]{width:26px;height:28px;padding:0;border:1px solid var(--line);border-radius:6px;background:none;flex:none}
.grid select{padding:4px;font-size:12px}
button.wide{width:100%;background:#fff;border-color:#cfc4ff;color:#4a2fd1}
.panel{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;background:#fafafa;border-left:1px solid var(--line);box-shadow:-8px 0 28px rgba(0,0,0,.12);pointer-events:auto;display:flex;flex-direction:column}
.panel:not([hidden]) ~ .toolbar{right:378px}
.panel header{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 8px}
.panel h2{margin:0;font-size:16px}.panel h2 small{color:var(--muted);font-weight:500}
button.icon{border:0;background:none;font-size:15px}
.exports{display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 12px;border-bottom:1px solid var(--line)}
.exports button{font-size:12px;padding:4px 8px}
.list{list-style:none;margin:0;padding:10px 12px 80px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:8px}
.list li{background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:6px}
.list li.resolved{opacity:.55}.list li.empty{cursor:default;color:var(--muted);text-align:center;padding:24px 16px}
.list p{margin:0;white-space:pre-wrap}.list .row{gap:6px}
.n{background:var(--accent);color:#fff;border-radius:50%;min-width:20px;height:20px;display:grid;place-items:center;font-size:11px;font-weight:700}
.n.k-text{background:#c98a00}.n.k-edit{background:var(--edit)}
.tag{font-size:11px;padding:1px 7px;border-radius:99px;background:#eee}.tag.bug{background:#fde2dd;color:#a3260f}.tag.suggestion{background:#dde9fd;color:#1d4ea3}.tag.question{background:#fbf0cf;color:#7a5a00}.tag.praise{background:#daf5e2;color:#16683a}
.kind{font-size:11px;color:var(--muted)}
.chg{font-size:12px;display:flex;flex-direction:column;gap:2px}.chg s{color:var(--muted)}
.actions{display:flex;gap:4px}.actions button{font-size:11px;padding:2px 8px}
.panel footer{padding:10px 16px;border-top:1px solid var(--line)}.panel footer:empty{display:none}
.toast{position:fixed;left:50%;top:16px;transform:translateX(-50%);background:#1c1c1e;color:#fff;padding:8px 14px;border-radius:9px;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:80vw}
.toast.err{background:#b42318}
.capturing .toolbar,.capturing .panel,.capturing .composer,.capturing .selbtn,.capturing .hover,.capturing .toast{display:none!important}
`;
  }
})();
