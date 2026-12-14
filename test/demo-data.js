/* Sample feedback for test/demo.html and scripts/screenshots.mjs. Classic script: sets globalThis.WF_DEMO. */
(() => {
  const t = Date.parse("2026-12-14T10:00:00Z");
  const vp = { w: 1280, h: 800 };
  globalThis.WF_DEMO = {
    annotations: [
      {
        id: "d1", kind: "pin", category: "bug", status: "open", createdAt: t, updatedAt: t, viewport: vp,
        comment: "The button label wraps onto two lines on phones, and the contrast is below AA.",
        anchor: { selector: "#cta", tag: "a", relX: 0.92, relY: 0.1, docX: 300, docY: 420 },
      },
      {
        id: "d2", kind: "text", category: "question", status: "open", createdAt: t + 6e4, updatedAt: t + 6e4, viewport: vp,
        comment: "Is it really every Monday? Ops told me roasting moved to Tuesdays.",
        quote: { exact: "roasted to order every Monday", prefix: "", suffix: "" },
        anchor: { selector: "#hero p", tag: "p", docX: 200, docY: 330 },
      },
      {
        id: "d3", kind: "edit", category: "suggestion", status: "open", createdAt: t + 12e4, updatedAt: t + 12e4, viewport: vp,
        comment: "A shorter headline that names the promise.",
        anchor: { selector: "#hero-title", tag: "h1", docX: 700, docY: 200 },
        edit: {
          text: { before: "Great coffee, from our roastery to your kitchen", after: "Fresh coffee at your door in 48 hours" },
          html: "Fresh coffee at your door in 48 hours",
          styles: { color: { before: "rgb(31, 27, 22)", after: "#7a3e12" } },
        },
      },
      {
        id: "d4", kind: "pin", category: "praise", status: "resolved", createdAt: t + 18e4, updatedAt: t + 18e4, viewport: vp,
        comment: "Love this card, the copy is spot on.",
        anchor: { selector: "#f2", tag: "article", relX: 0.85, relY: 0.15, docX: 640, docY: 560 },
      },
      {
        id: "d5", kind: "edit", category: "suggestion", status: "open", createdAt: t + 24e4, updatedAt: t + 24e4, viewport: vp,
        comment: "Make the subscription plan stand out.",
        anchor: { selector: "#f3", tag: "article", docX: 1180, docY: 520 },
        edit: {
          styles: {
            "background-color": { before: "rgb(255, 255, 255)", after: "#fff4e6" },
            "border-color": { before: "rgb(234, 226, 214)", after: "#d9822b" },
          },
        },
      },
    ],
  };
})();
