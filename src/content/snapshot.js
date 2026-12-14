/* Web Feedback – "annotated page" export.
 * Serialises the live page (with the reviewer's edits applied and text highlights in place) into one HTML
 * file, strips the page's own scripts, and embeds a small viewer that shows numbered pins, the feedback list
 * and an original/changed toggle. Classic script: exposes globalThis.WFSnapshot. */
(() => {
  if (globalThis.WFSnapshot) return;

  /* ---------- viewer: runs inside the exported file, so it must be self-contained ---------- */
  function viewer(data) {
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const find = (sel) => { try { return sel ? document.querySelector(sel) : null; } catch { return null; } };
    const A = data.annotations;
    const changes = data.changes.map((c) => ({ ...c, el: find(c.selector) }));

    const host = document.createElement("wf-annotations");
    host.style.cssText = "all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "open" });
    const when = new Date(data.generatedAt).toLocaleString();
    root.innerHTML = `<style>
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.w{--accent:#e8492b;--edit:#6d4aff;--ink:#1c1c1e;--muted:#6b6b70;--line:#e4e4e7;font-size:13px;line-height:1.45;color:var(--ink)}
button{font:inherit;cursor:pointer;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:7px;padding:5px 10px}
.pin{position:absolute;margin:-13px 0 0 -13px;min-width:26px;height:26px;padding:0 6px;border-radius:13px 13px 13px 3px;background:var(--accent);color:#fff;border:2px solid #fff;font-size:12px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,.3);display:grid;place-items:center}
.pin.k-text{background:#c98a00;margin:-30px 0 0 -13px}.pin.k-edit{background:var(--edit);margin:-13px 0 0 -4px}.pin.resolved{background:#8e8e93}.pin.lost{opacity:.6;border-style:dashed}
.pin.flash,li.flash{animation:f 1.4s}@keyframes f{0%,50%{box-shadow:0 0 0 7px rgba(232,73,43,.45)}100%{box-shadow:0 0 0 0 transparent}}
.bar{position:fixed;right:18px;bottom:18px;display:flex;gap:2px;align-items:center;padding:4px;background:#1c1c1e;color:#f4f4f5;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.28)}
.bar button{background:transparent;border:0;color:#f4f4f5;padding:7px 10px;border-radius:8px}.bar button:hover{background:#2f2f33}.bar button.on{background:#3a3a40;box-shadow:inset 0 -2px 0 var(--accent)}
.bar .count{display:inline-block;min-width:18px;padding:0 5px;margin-left:4px;border-radius:9px;background:var(--accent);font-size:11px;font-weight:600;text-align:center}
.panel{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;background:#fafafa;border-left:1px solid var(--line);box-shadow:-8px 0 28px rgba(0,0,0,.12);display:flex;flex-direction:column}
.panel[hidden]{display:none}.panel:not([hidden]) ~ .bar{right:378px}
header{padding:14px 16px 10px;border-bottom:1px solid var(--line)}h2{margin:0;font-size:16px}h2 small{color:var(--muted);font-weight:500}
header p{margin:4px 0 0;color:var(--muted);font-size:12px;word-break:break-all}header a{color:inherit}
ol{list-style:none;margin:0;padding:10px 12px 80px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:8px}
li{background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:6px}li.resolved{opacity:.55}
li p{margin:0;white-space:pre-wrap}.row{display:flex;gap:6px;align-items:center}
.n{background:var(--accent);color:#fff;border-radius:50%;min-width:20px;height:20px;display:grid;place-items:center;font-size:11px;font-weight:700}.n.k-text{background:#c98a00}.n.k-edit{background:var(--edit)}
.tag{font-size:11px;padding:1px 7px;border-radius:99px;background:#eee}.tag.bug{background:#fde2dd;color:#a3260f}.tag.suggestion{background:#dde9fd;color:#1d4ea3}.tag.question{background:#fbf0cf;color:#7a5a00}.tag.praise{background:#daf5e2;color:#16683a}
.kind{font-size:11px;color:var(--muted)}
blockquote{margin:0;padding:4px 8px;border-left:3px solid #f5c542;background:#fffbea;white-space:pre-wrap}
.chg{font-size:12px}.chg s{color:var(--muted)}pre{margin:0;background:#f4f4f5;border-radius:6px;padding:6px 8px;font:11px ui-monospace,Menlo,monospace;white-space:pre-wrap}
</style>
<div class="w">
  <div class="pins"></div>
  <aside class="panel" ${innerWidth < 1000 ? "hidden" : ""}>
    <header><h2>Feedback <small>${A.length}</small></h2>
      <p>${data.reviewer ? `From ${esc(data.reviewer)} · ` : ""}${esc(when)}</p>
      <p><a href="${esc(data.url)}" target="_blank" rel="noopener">${esc(data.url)}</a></p></header>
    <ol>${A.map((a, i) => `<li data-i="${i}" class="${a.status === "resolved" ? "resolved" : ""}">
      <div class="row"><span class="n k-${a.kind}">${i + 1}</span><span class="tag ${esc(a.category)}">${esc(data.categories[a.category] || "Note")}</span><span class="kind">${esc(data.kinds[a.kind] || "")}${a.status === "resolved" ? " · resolved" : ""}</span></div>
      ${a.comment ? `<p>${esc(a.comment)}</p>` : ""}
      ${a.quote?.exact ? `<blockquote>${esc(a.quote.exact)}</blockquote>` : ""}
      ${a.text ? `<div class="chg"><b>Text:</b> <s>${esc(a.text.before)}</s> → ${esc(a.text.after)}</div>` : ""}
      ${a.css ? `<pre>${esc(a.css)}</pre>` : ""}
    </li>`).join("")}</ol>
  </aside>
  <div class="bar">
    <button data-act="list" class="on">Feedback<span class="count">${A.length}</span></button>
    ${changes.length ? `<button data-act="changes" class="on" title="Show the page with or without the suggested changes">With changes</button>` : ""}
  </div>
</div>`;
    document.documentElement.appendChild(host);
    const $ = (s) => root.querySelector(s);
    const pins = $(".pins"), panel = $(".panel");

    function pos(a) {
      if (a.kind === "text") {
        const m = document.querySelector(`mark[data-wf-id="${a.id}"]`);
        if (m && m.getClientRects().length) { const r = m.getClientRects()[0]; return { x: r.left + scrollX, y: r.top + scrollY }; }
      } else {
        const el = find(a.anchor?.selector);
        const r = el?.getBoundingClientRect();
        if (r && (r.width || r.height)) {
          if (a.kind === "edit") {
            const rg = document.createRange();
            rg.selectNodeContents(el);
            const tr = rg.getBoundingClientRect();
            return { x: (tr.width ? Math.min(r.right, tr.right + 6) : r.right) + scrollX, y: r.top + scrollY };
          }
          return { x: r.left + (a.anchor.relX ?? 0) * r.width + scrollX, y: r.top + (a.anchor.relY ?? 0) * r.height + scrollY };
        }
      }
      return { x: a.anchor?.docX ?? 20, y: a.anchor?.docY ?? 20, lost: true };
    }

    pins.innerHTML = A.map((a, i) => `<button class="pin k-${a.kind} ${a.status === "resolved" ? "resolved" : ""}" data-i="${i}" title="${esc(a.comment)}">${a.kind === "edit" ? "✎" : ""}${i + 1}</button>`).join("");
    function layout() {
      A.forEach((a, i) => {
        const p = pos(a), pin = pins.children[i];
        pin.style.left = Math.max(14, Math.round(p.x)) + "px";
        pin.style.top = Math.max(14, Math.round(p.y)) + "px";
        pin.classList.toggle("lost", !!p.lost);
      });
    }

    const flash = (el) => { el?.classList.remove("flash"); void el?.offsetWidth; el?.classList.add("flash"); };
    pins.addEventListener("click", (e) => {
      const pin = e.target.closest(".pin");
      if (!pin) return;
      panel.hidden = false;
      $('[data-act="list"]').classList.add("on");
      const li = panel.querySelector(`li[data-i="${pin.dataset.i}"]`);
      li.scrollIntoView({ block: "nearest" });
      flash(li);
    });
    panel.addEventListener("click", (e) => {
      const li = e.target.closest("li");
      if (!li) return;
      const pin = pins.children[li.dataset.i];
      scrollTo({ top: parseFloat(pin.style.top) - innerHeight / 3, behavior: "smooth" });
      setTimeout(() => flash(pin), 400);
    });
    let showing = true;
    $(".bar").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b?.dataset.act === "list") { panel.hidden = !panel.hidden; b.classList.toggle("on", !panel.hidden); }
      if (b?.dataset.act === "changes") {
        showing = !showing;
        for (const c of changes) {
          if (!c.el) continue;
          const st = showing ? c.after : c.before;
          if (st.style == null) c.el.removeAttribute("style"); else c.el.setAttribute("style", st.style);
          if (st.html != null) c.el.innerHTML = st.html;
        }
        b.textContent = showing ? "With changes" : "Original";
        b.classList.toggle("on", showing);
        layout();
      }
    });

    layout();
    addEventListener("load", layout);
    addEventListener("resize", layout);
    document.fonts?.ready.then(layout);
    let n = 0;
    const t = setInterval(() => { layout(); if (++n > 10) clearInterval(t); }, 1000);
  }

  /* ---------- builder: runs in the content script ---------- */

  const URL_ATTRS = /^(href|src|action|formaction|xlink:href|poster|data)$/i;

  /**
   * @param {object} o
   * @param {object[]} o.annotations  annotations as stored, plus `css` (suggested CSS) for edits
   * @param {object[]} o.changes      [{ selector, before:{style,html}, after:{style,html} }] per edited element
   * @param {object}   o.meta         { reviewer, categories, kinds }
   */
  function build({ annotations, changes, meta }) {
    const live = document.documentElement;
    const clone = live.cloneNode(true);

    // things the clone loses: form state, canvases, styles that only exist in the CSSOM
    const pair = (sel, fn) => {
      const a = live.querySelectorAll(sel), b = clone.querySelectorAll(sel);
      a.forEach((el, i) => b[i] && fn(el, b[i]));
    };
    pair("input, textarea, select", (src, dst) => {
      const type = (src.type || "").toLowerCase();
      if (type === "password" || /cc-|one-time-code/.test(src.autocomplete || "")) { dst.removeAttribute("value"); return; }
      if (type === "hidden") { dst.removeAttribute("value"); return; } // often CSRF tokens
      if (src.localName === "textarea") dst.textContent = src.value;
      else if (src.localName === "select") [...dst.options].forEach((o, i) => o.toggleAttribute("selected", src.options[i]?.selected));
      else if (type === "checkbox" || type === "radio") dst.toggleAttribute("checked", src.checked);
      else if (type !== "file") dst.setAttribute("value", src.value);
    });
    pair("canvas", (src, dst) => {
      try {
        const img = document.createElement("img");
        img.src = src.toDataURL();
        img.width = src.width; img.height = src.height;
        img.setAttribute("style", src.getAttribute("style") || "");
        img.className = src.className;
        dst.replaceWith(img);
      } catch { /* tainted canvas */ }
    });
    pair("style", (src, dst) => {
      try {
        if (src.textContent.trim() || !src.sheet?.cssRules.length) return;
        dst.textContent = [...src.sheet.cssRules].map((r) => r.cssText).join("\n"); // CSS-in-JS via insertRule
      } catch { /* cross-origin */ }
    });

    clone.querySelectorAll(
      'script, noscript, web-feedback-ui, base, meta[http-equiv], link[rel~="preload"], link[rel~="modulepreload"], link[rel~="prefetch"], link[rel~="manifest"], link[rel~="serviceworker"]'
    ).forEach((n) => n.remove());
    clone.querySelectorAll('meta[name*="csrf" i], meta[name*="token" i]').forEach((n) => n.remove());
    for (const el of [clone, ...clone.querySelectorAll("*")]) {
      for (const a of [...el.attributes]) {
        if (/^on/i.test(a.name) || (URL_ATTRS.test(a.name) && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
      }
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-wf-editing");
    }
    clone.style.removeProperty("cursor");
    if (!clone.getAttribute("style")) clone.removeAttribute("style");

    let head = clone.querySelector("head");
    if (!head) { head = document.createElement("head"); clone.prepend(head); }
    const base = document.createElement("base");
    base.href = document.baseURI; // keep the site's stylesheets, images and fonts loading from it
    head.prepend(base);
    clone.querySelectorAll("meta[charset]").forEach((m) => m.remove());
    const charset = document.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    head.prepend(charset);
    let title = head.querySelector("title");
    if (!title) { title = document.createElement("title"); head.append(title); }
    title.textContent = `[Feedback] ${document.title}`;

    try {
      const adopted = document.adoptedStyleSheets || [];
      if (adopted.length) {
        const s = document.createElement("style");
        s.textContent = adopted.map((sh) => [...sh.cssRules].map((r) => r.cssText).join("\n")).join("\n");
        head.append(s);
      }
    } catch { /* ignore */ }

    const data = {
      url: location.href,
      generatedAt: new Date().toISOString(),
      reviewer: meta.reviewer || "",
      categories: meta.categories,
      kinds: meta.kinds,
      annotations: annotations.map((a) => ({
        id: a.id, kind: a.kind, category: a.category, status: a.status, comment: a.comment,
        quote: a.quote, anchor: a.anchor, text: a.edit?.text, css: a.css || undefined,
      })),
      changes,
    };
    const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
    const body = clone.querySelector("body") || clone;
    const dataEl = document.createElement("script");
    dataEl.type = "application/json";
    dataEl.id = "wf-annotations-data";
    dataEl.textContent = json;
    const run = document.createElement("script");
    run.textContent = `/* Web Feedback annotation viewer */\n(${viewer})(JSON.parse(document.getElementById("wf-annotations-data").textContent));`;
    body.append(dataEl, run);

    const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) + "\n" : "";
    const note = `<!-- Annotated with Web Feedback from ${location.href.replace(/--/g, "-\\-")} on ${data.generatedAt}. The page's own scripts were removed. -->\n`;
    return doctype + note + clone.outerHTML;
  }

  globalThis.WFSnapshot = { build, viewer };
})();
