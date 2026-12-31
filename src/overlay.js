// Card Fill overlay. Injected into the shop page as a content script when the toolbar
// button is pressed (chrome.scripting.executeScript({ files: ["overlay.js"] })).
//
// It lives in the page DOM on purpose: browsers don't offer saved cards on extension
// pages, or in iframes of them. No iframe and no shadow DOM for the same reason.
// Built with createElement (never innerHTML) so pages enforcing Trusted Types work.
// UI rule: labels only, no helper text.

(() => {
  const ROOT_ID = "ccfill-overlay";
  const STYLE_ID = "ccfill-overlay-style";
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Opened again: focus our form if it's still there. The reference lives in the
  // extension's isolated world, which the page can't touch and which starts empty after
  // the extension is updated or reloaded. Anything else using our ids (a stale form from
  // an earlier copy, or a page imitating it) is removed and the form is rebuilt.
  const current = globalThis.cardFillOverlay;
  if (current?.isConnected) {
    current.querySelector('[autocomplete="cc-number"]')?.focus();
    return;
  }
  for (const id of [ROOT_ID, STYLE_ID]) document.getElementById(id)?.remove();

  const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;
  const ROLE_KEY = {
    cc_number: "cardNumber", cc_number_part: "cardNumber", exp_month: "roleExpMonth",
    exp_year: "roleExpYear", exp_mmyy: "expiry", exp_mmyyyy: "expiry",
    cvc: "securityCode", cardholder_name: "cardholder", cardholder_first_name: "cardholder",
    cardholder_last_name: "cardholder",
  };

  // ---------- styles ----------
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
/* Reset the page's CSS, but not inside our SVG icons (x/y/width/fill are CSS properties there). */
#ccfill-overlay, #ccfill-overlay *:not(svg, svg *) { all: revert; }
#ccfill-overlay {
  --cf-bg: #ffffff; --cf-fg: #18201c; --cf-muted: #66726b; --cf-line: #d5ddd8; --cf-field: #f5f8f6;
  --cf-accent: #237a51; --cf-accent-fg: #ffffff; --cf-focus: rgba(35, 122, 81, 0.28); --cf-bad: #c62b3b;
  position: fixed; top: 16px; right: 16px; z-index: 2147483647;
  width: 316px; max-width: calc(100vw - 32px); box-sizing: border-box;
  background: var(--cf-bg); color: var(--cf-fg);
  border: 1px solid var(--cf-line); border-radius: 14px;
  box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 12px 32px rgba(0,0,0,.18);
  padding: 14px 16px 16px; text-align: left; direction: ltr;
  font: 13px/1.4 "Segoe UI Variable Text", "Segoe UI", system-ui, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif;
  animation: ccfill-in .16s ease-out;
}
@media (prefers-color-scheme: dark) {
  #ccfill-overlay {
    --cf-bg: #1b211e; --cf-fg: #e6ece8; --cf-muted: #98a59e; --cf-line: #303a35; --cf-field: #232b27;
    --cf-accent: #4cb985; --cf-accent-fg: #0c1a12; --cf-focus: rgba(76, 185, 133, 0.32); --cf-bad: #ff7a86;
  }
}
@keyframes ccfill-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { #ccfill-overlay { animation: none; } }
#ccfill-overlay *:not(svg, svg *) { box-sizing: border-box; font: inherit; color: inherit; margin: 0; }
#ccfill-overlay .cf-head { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
#ccfill-overlay .cf-logo { width: 20px; height: 20px; display: block; flex: none; }
#ccfill-overlay .cf-title { font-weight: 600; font-size: 14px; flex: 1; }
#ccfill-overlay .cf-icon-btn {
  display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--cf-muted); cursor: pointer;
}
#ccfill-overlay .cf-icon-btn:hover { background: var(--cf-field); color: var(--cf-fg); }
#ccfill-overlay .cf-icon-btn svg { width: 16px; height: 16px; display: block; }
#ccfill-overlay form { display: grid; gap: 10px; }
#ccfill-overlay .cf-field { display: grid; gap: 4px; min-width: 0; }
#ccfill-overlay .cf-label { font-size: 11.5px; font-weight: 600; color: var(--cf-muted); letter-spacing: .02em; white-space: nowrap; }
#ccfill-overlay input:not([type="checkbox"]), #ccfill-overlay select {
  display: block; width: 100%; height: 36px; padding: 0 10px;
  border: 1px solid var(--cf-line); border-radius: 8px; background: var(--cf-field); color: var(--cf-fg);
  font-size: 14px; outline: none; appearance: auto;
}
#ccfill-overlay input:focus, #ccfill-overlay select:focus { border-color: var(--cf-accent); box-shadow: 0 0 0 3px var(--cf-focus); background: var(--cf-bg); }
#ccfill-overlay [aria-invalid="true"] { border-color: var(--cf-bad) !important; box-shadow: 0 0 0 3px color-mix(in srgb, var(--cf-bad) 22%, transparent) !important; }
#ccfill-overlay .cf-number { font-variant-numeric: tabular-nums; letter-spacing: .06em; font-size: 15px; }
#ccfill-overlay .cf-row { display: grid; grid-template-columns: minmax(0, 1fr) 108px; gap: 10px; }
#ccfill-overlay .cf-exp { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.2fr); align-items: center; gap: 4px; }
#ccfill-overlay .cf-slash { color: var(--cf-muted); }
#ccfill-overlay .cf-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
#ccfill-overlay .cf-check { display: flex; align-items: center; gap: 6px; color: var(--cf-muted); cursor: pointer; user-select: none; }
#ccfill-overlay .cf-check input { width: 15px; height: 15px; accent-color: var(--cf-accent); cursor: pointer; }
#ccfill-overlay .cf-submit {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-width: 104px; height: 36px; padding: 0 18px;
  border: 0; border-radius: 8px; background: var(--cf-accent); color: var(--cf-accent-fg);
  font-weight: 600; font-size: 14px; cursor: pointer;
}
#ccfill-overlay .cf-submit:hover { filter: brightness(1.07); }
#ccfill-overlay .cf-submit:disabled { cursor: default; filter: none; opacity: .85; }
#ccfill-overlay .cf-spin {
  width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent;
  animation: ccfill-spin .7s linear infinite;
}
@keyframes ccfill-spin { to { transform: rotate(360deg); } }
#ccfill-overlay button:focus-visible { outline: 2px solid var(--cf-accent); outline-offset: 2px; }
#ccfill-overlay .cf-msg { margin-top: 12px; padding: 8px 10px; border-radius: 8px; font-size: 12.5px;
  background: color-mix(in srgb, var(--cf-bad) 12%, transparent); color: var(--cf-bad); }
#ccfill-overlay .cf-msg:empty { display: none; }
`;

  // ---------- DOM helpers ----------
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else node.setAttribute(k, v);
    }
    node.append(...children);
    return node;
  };
  const svg = (viewBox, shapes) => {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", viewBox);
    s.setAttribute("aria-hidden", "true");
    for (const [tag, attrs] of shapes) {
      const n = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      s.append(n);
    }
    return s;
  };
  // A labelled field. `labelFor` is the control the label points at, when `content`
  // wraps more than one control (the expiry month and year).
  const field = (labelText, content, labelFor = content) =>
    el("div", { class: "cf-field" }, el("label", { class: "cf-label", for: labelFor.id, text: labelText }), content);

  // Logo: same drawing as the toolbar icon.
  const logo = svg("0 0 128 128", [
    ["rect", { x: 4, y: 4, width: 120, height: 120, rx: 28, fill: "#237a51" }],
    ["rect", { x: 18, y: 30, width: 92, height: 68, rx: 10, fill: "#fff" }],
    ["rect", { x: 28, y: 42, width: 18, height: 13, rx: 3, fill: "#d9b45a" }],
    ...[27, 47, 67].map((x) => ["rect", { x, y: 68, width: 16, height: 12, rx: 2.5, fill: "#1d6544" }]),
    ["rect", { x: 87, y: 68, width: 16, height: 12, rx: 2.5, fill: "none", stroke: "#1d6544", "stroke-width": 3 }],
  ]);
  logo.setAttribute("class", "cf-logo");

  // Gear: eight teeth around a ring.
  const gear = svg("0 0 24 24", [
    ...Array.from({ length: 8 }, (_, i) => ["rect", {
      x: 10.5, y: 1.8, width: 3, height: 4.4, rx: 1, fill: "currentColor", transform: `rotate(${i * 45} 12 12)`,
    }]),
    ["circle", { cx: 12, cy: 12, r: 6.4, fill: "none", stroke: "currentColor", "stroke-width": 2.6 }],
    ["circle", { cx: 12, cy: 12, r: 2.2, fill: "currentColor" }],
  ]);
  const cross = svg("0 0 24 24", [
    ["path", { d: "M6 6l12 12M18 6L6 18", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", fill: "none" }],
  ]);

  // ---------- form ----------
  const number = el("input", { id: "ccfill-number", class: "cf-number", name: "cardnumber", inputmode: "numeric", autocomplete: "cc-number" });
  const month = el("select", { id: "ccfill-month", name: "exp-month", autocomplete: "cc-exp-month", "aria-label": t("expMonth") });
  month.add(new Option("MM", ""));
  for (let m = 1; m <= 12; m++) month.add(new Option(String(m).padStart(2, "0"), String(m)));
  const year = el("input", { id: "ccfill-year", name: "exp-year", inputmode: "numeric", maxlength: "4", placeholder: "YYYY", autocomplete: "cc-exp-year", "aria-label": t("expYear") });
  const cvc = el("input", { id: "ccfill-cvc", name: "cvc", inputmode: "numeric", maxlength: "4", autocomplete: "cc-csc" });
  const name = el("input", { id: "ccfill-name", name: "ccname", autocomplete: "cc-name", autocapitalize: "characters" });
  const remember = el("input", { id: "ccfill-remember", type: "checkbox" });
  const submitText = el("span", { text: t("fill") });
  const submit = el("button", { type: "submit", class: "cf-submit" }, submitText);
  const msg = el("div", { class: "cf-msg", role: "alert" });
  const settingsBtn = el("button", { type: "button", class: "cf-icon-btn", title: t("settings"), "aria-label": t("settings") }, gear);
  const closeBtn = el("button", { type: "button", class: "cf-icon-btn", title: t("close"), "aria-label": t("close") }, cross);

  const expiry = el("div", { class: "cf-exp" }, month, el("span", { class: "cf-slash", text: "/" }), year);
  const form = el("form", { autocomplete: "on", novalidate: "" },
    field(t("cardNumber"), number),
    el("div", { class: "cf-row" },
      field(t("expiry"), expiry, month),
      field(t("securityCode"), cvc)),
    field(t("cardholder"), name),
    el("div", { class: "cf-foot" },
      el("label", { class: "cf-check" }, remember, t("remember")),
      submit),
  );

  // Ask session-replay and analytics tools on the page not to record this widget
  // (Hotjar, FullStory, LogRocket, Microsoft Clarity, Datadog, Sentry, PostHog, mouseflow).
  const NO_RECORD = {
    class: "fs-exclude ph-no-capture sentry-mask mouseflow-hidden",
    "data-hj-suppress": "", "data-private": "", "data-clarity-mask": "True",
    "data-dd-privacy": "mask", "data-sentry-mask": "",
  };
  const root = el("div", { id: ROOT_ID, role: "dialog", "aria-label": "Card Fill", ...NO_RECORD },
    el("div", { class: "cf-head" }, logo, el("span", { class: "cf-title", text: "Card Fill" }), settingsBtn, closeBtn),
    form, msg);

  (document.head || document.documentElement).append(style);
  document.body.append(root);
  globalThis.cardFillOverlay = root;

  // ---------- behaviour ----------
  const removeOverlay = () => { root.remove(); style.remove(); };
  const send = (message) => chrome.runtime.sendMessage(message);

  // Keep the shop's keyboard shortcuts and form handlers away from our fields.
  for (const type of ["keydown", "keyup", "keypress", "input", "change", "submit"]) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }
  root.addEventListener("keydown", (e) => { if (e.key === "Escape") removeOverlay(); });

  const showMsg = (text) => { msg.textContent = text; };
  // Looked up now: chrome.i18n throws once the extension is updated or reloaded.
  const busyText = t("busy");
  const failedText = t("errGeneric");
  const setBusy = (busy) => {
    submit.disabled = busy;
    remember.disabled = busy; // the fill in progress already acts on it
    submit.replaceChildren(...(busy ? [el("span", { class: "cf-spin" }), el("span", { text: busyText })] : [submitText]));
  };

  // Show the number in groups of four (autofill and typing both land here).
  const groupDigits = () => {
    const atEnd = number.selectionStart === number.value.length;
    const digits = number.value.replace(/\D/g, "").slice(0, 19);
    const grouped = digits.replace(/(\d{4})(?=\d)/g, "$1 ");
    if (grouped !== number.value && atEnd) number.value = grouped;
  };
  number.addEventListener("input", groupDigits);
  for (const f of [number, month, year, cvc, name]) {
    f.addEventListener("input", () => f.removeAttribute("aria-invalid"));
    f.addEventListener("change", () => f.removeAttribute("aria-invalid"));
  }

  closeBtn.addEventListener("click", removeOverlay);
  settingsBtn.addEventListener("click", () => send({ type: "openOptions" }));

  // A remembered card stays in the background; the form only learns its last four digits.
  // Leaving the number empty then means "use the remembered card".
  let remembered = null;
  send({ type: "getRemembered" }).then((res) => {
    remembered = res?.remembered ?? null;
    if (!remembered) return;
    number.placeholder = `•••• ${remembered.last4}`;
    remember.checked = true;
  }).catch(() => {});
  number.focus();

  const MIN_DIGITS = 13;
  const MAX_DIGITS = 19;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    showMsg("");
    const digits = number.value.replace(/\D/g, "");
    const useRemembered = digits === "" && remembered !== null;
    let expYear = year.value.trim();
    if (/^\d{2}$/.test(expYear)) expYear = `20${expYear}`;

    // Mark bad fields instead of explaining. A remembered card has its own expiry, but once
    // part of a new one is typed, the rest is needed too.
    for (const control of [number, month, year]) control.removeAttribute("aria-invalid");
    const bad = [];
    if (!useRemembered && (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS)) bad.push(number);
    if (!useRemembered || month.value || expYear) {
      if (!month.value) bad.push(month);
      if (!/^\d{4}$/.test(expYear)) bad.push(year);
    }
    for (const control of bad) control.setAttribute("aria-invalid", "true");
    if (bad.length) {
      bad[0].focus();
      return;
    }

    // With a remembered card, anything typed here (a newer expiry, the CVC, the name)
    // takes precedence over what was remembered.
    const typedExpiry = month.value ? { expMonth: Number(month.value), expYear: Number(expYear) } : {};
    const card = useRemembered
      ? { ...typedExpiry, cvc: cvc.value.trim(), name: name.value.trim() }
      : { number: digits, ...typedExpiry, cvc: cvc.value.trim(), name: name.value.trim() };

    setBusy(true);
    let res;
    try {
      res = await send({ type: "fill", card, useRemembered, forget: !remember.checked });
    } catch (err) {
      // The background worker was stopped before it answered: a failed fill like any other.
      console.error("Card Fill: no answer to fill", String(err?.message || err));
    }
    try {
      if (!remember.checked) {
        // An answered fill has forgotten the card already. Asking again could remove one that
        // another tab has saved since.
        const forgot = res ? { ok: true } : await send({ type: "forget" });
        // The form may stay open, so stop offering a card that is gone.
        if (forgot?.ok) {
          remembered = null;
          number.placeholder = "";
        }
      } else if (!useRemembered) await send({ type: "remember", card });
    } catch (err) {
      console.error("Card Fill: could not update the remembered card", String(err?.message || err));
      res = undefined;
    }
    setBusy(false);

    if (!res?.ok) return showMsg(res?.error || failedText);
    if (res.results.some((r) => r.reason === "insecure")) return showMsg(t("errNotSecure"));
    const missed = [...new Set(res.results.filter((r) => !r.ok).map((r) => t(ROLE_KEY[r.role])))];
    if (missed.length === 0) return removeOverlay();
    showMsg(t("notFilled", [missed.join(t("listSep"))]));
  });
})();
