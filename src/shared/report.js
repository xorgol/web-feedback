/* Web Feedback – report formatting shared by the popup and the in-page annotator.
 * Classic script: exposes globalThis.WFReport. */
(() => {
  if (globalThis.WFReport) return;

  const CATEGORIES = {
    bug: "Bug",
    suggestion: "Suggestion",
    question: "Question",
    praise: "Praise",
  };

  const KIND_LABEL = { pin: "Element", text: "Text", edit: "Change" };

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString() : "");

  /** CSS rule a developer can paste for an edit annotation. */
  function cssFor(a) {
    if (a.kind !== "edit" || !a.edit) return "";
    const lines = Object.entries(a.edit.styles || {}).map(([p, v]) => `  ${p}: ${v.after};`);
    if (!lines.length) return "";
    return `${a.anchor?.selector || "/* element */"} {\n${lines.join("\n")}\n}`;
  }

  function summary(pages) {
    let open = 0, resolved = 0, edits = 0;
    for (const p of pages)
      for (const a of p.annotations || []) {
        a.status === "resolved" ? resolved++ : open++;
        if (a.kind === "edit") edits++;
      }
    return { pages: pages.length, open, resolved, edits, total: open + resolved };
  }

  function toJSON(pages, settings = {}) {
    return JSON.stringify(
      {
        format: "web-feedback/1",
        generatedAt: new Date().toISOString(),
        reviewer: settings.reviewer || null,
        summary: summary(pages),
        pages: pages.map((p) => ({
          ...p,
          annotations: (p.annotations || []).map((a) => ({ ...a, css: cssFor(a) || undefined })),
        })),
      },
      null,
      2
    );
  }

  function toMarkdown(pages, settings = {}) {
    const s = summary(pages);
    const out = [`# Web feedback`, ""];
    out.push(`- Generated: ${new Date().toLocaleString()}`);
    if (settings.reviewer) out.push(`- Reviewer: ${settings.reviewer}`);
    out.push(`- ${s.total} item(s) on ${s.pages} page(s): ${s.open} open, ${s.resolved} resolved, ${s.edits} suggested change(s)`, "");
    for (const p of pages) {
      out.push(`## ${p.title || p.url}`, "", `<${p.url}>`, "");
      (p.annotations || []).forEach((a, i) => {
        const done = a.status === "resolved" ? " ✅ resolved" : "";
        out.push(`### ${i + 1}. [${CATEGORIES[a.category] || "Note"}] ${KIND_LABEL[a.kind] || ""}${done}`, "");
        if (a.comment) out.push(a.comment, "");
        if (a.quote?.exact) out.push(`> ${a.quote.exact.replace(/\n+/g, " ")}`, "");
        if (a.anchor?.selector) out.push(`- Element: \`${a.anchor.selector}\``);
        if (a.viewport) out.push(`- Viewport: ${a.viewport.w}×${a.viewport.h}`);
        out.push(`- Created: ${fmtDate(a.createdAt)}`, "");
        if (a.kind === "edit" && a.edit) {
          if (a.edit.text) out.push("**Text change**", "", "Before:", "```", a.edit.text.before, "```", "After:", "```", a.edit.text.after, "```", "");
          const css = cssFor(a);
          if (css) out.push("**Style change**", "", "```css", css, "```", "");
        }
        if (a.screenshot) out.push("_Screenshot attached in the HTML/JSON export._", "");
      });
    }
    return out.join("\n");
  }

  function toHTML(pages, settings = {}) {
    const s = summary(pages);
    const items = pages
      .map((p) => {
        const list = (p.annotations || [])
          .map((a, i) => {
            const css = cssFor(a);
            const text = a.edit?.text;
            return `<article class="item ${a.status === "resolved" ? "resolved" : ""}">
  <header><span class="num">${i + 1}</span><span class="tag ${esc(a.category)}">${esc(CATEGORIES[a.category] || "Note")}</span><span class="kind">${esc(KIND_LABEL[a.kind] || "")}</span>${a.status === "resolved" ? '<span class="tag done">Resolved</span>' : ""}<time>${esc(fmtDate(a.createdAt))}</time></header>
  ${a.comment ? `<p class="comment">${esc(a.comment)}</p>` : ""}
  ${a.quote?.exact ? `<blockquote>${esc(a.quote.exact)}</blockquote>` : ""}
  ${text ? `<div class="diff"><div><h4>Before</h4><pre>${esc(text.before)}</pre></div><div><h4>After</h4><pre>${esc(text.after)}</pre></div></div>` : ""}
  ${css ? `<h4>Suggested CSS</h4><pre class="css">${esc(css)}</pre>` : ""}
  <dl>${a.anchor?.selector ? `<dt>Element</dt><dd><code>${esc(a.anchor.selector)}</code></dd>` : ""}${a.viewport ? `<dt>Viewport</dt><dd>${a.viewport.w}×${a.viewport.h}</dd>` : ""}</dl>
  ${a.screenshot ? `<img src="${esc(a.screenshot)}" alt="Screenshot for item ${i + 1}">` : ""}
</article>`;
          })
          .join("\n");
        return `<section><h2>${esc(p.title || p.url)}</h2><p class="url"><a href="${esc(p.url)}">${esc(p.url)}</a></p>${list}</section>`;
      })
      .join("\n");

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Web feedback report</title>
<style>
:root{--fg:#1c1c1e;--muted:#6b6b70;--line:#e4e4e7;--bg:#fafafa;--accent:#e8492b}
*{box-sizing:border-box}body{font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:var(--fg);background:var(--bg);margin:0;padding:40px 20px}
main{max-width:860px;margin:0 auto}h1{margin:0 0 4px;font-size:28px}h2{font-size:20px;margin:40px 0 0}
.meta,.url{color:var(--muted);margin:0 0 16px}.url a{color:inherit;word-break:break-all}
.item{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:12px 0}
.item.resolved{opacity:.6}.item header{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.num{background:var(--accent);color:#fff;border-radius:50%;width:24px;height:24px;display:inline-grid;place-items:center;font-size:12px;font-weight:600}
.tag{font-size:12px;padding:2px 8px;border-radius:99px;background:#eee}.tag.bug{background:#fde2dd;color:#a3260f}.tag.suggestion{background:#dde9fd;color:#1d4ea3}.tag.question{background:#fbf0cf;color:#7a5a00}.tag.praise{background:#daf5e2;color:#16683a}.tag.done{background:#e5e5e5}
.kind{font-size:12px;color:var(--muted)}time{margin-left:auto;font-size:12px;color:var(--muted)}
.comment{white-space:pre-wrap;margin:10px 0}blockquote{margin:10px 0;padding:6px 12px;border-left:3px solid #f5c542;background:#fffbea;white-space:pre-wrap}
pre{background:#f4f4f5;padding:10px;border-radius:6px;overflow:auto;white-space:pre-wrap;margin:4px 0}h4{margin:10px 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.diff{display:grid;grid-template-columns:1fr 1fr;gap:10px}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:13px;color:var(--muted);margin:10px 0 0}dd{margin:0;word-break:break-all}
img{max-width:100%;border:1px solid var(--line);border-radius:6px;margin-top:10px}
</style></head><body><main>
<h1>Web feedback</h1>
<p class="meta">${settings.reviewer ? `From ${esc(settings.reviewer)} · ` : ""}${esc(new Date().toLocaleString())} · ${s.total} item(s) on ${s.pages} page(s): ${s.open} open, ${s.resolved} resolved, ${s.edits} suggested change(s)</p>
${items}
</main></body></html>`;
  }

  globalThis.WFReport = { CATEGORIES, KIND_LABEL, esc, cssFor, summary, toJSON, toMarkdown, toHTML };
})();
