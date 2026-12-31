// These two functions run inside the page (every frame), injected with
// chrome.scripting.executeScript({ func, args }). They are serialized, so each must be
// fully self-contained: no imports and no references to outer variables. That is why
// the visibility check appears in both.
//
// The collected elements are kept in the extension's isolated world (a JavaScript scope
// the page can't see or change, which lasts between injections), keyed by a random
// per-run token. Nothing is written into the page's DOM, so a page can't redirect a fill
// by moving or copying markers onto a decoy field.

/**
 * Describes the visible, fillable form controls in this frame (labels, nearby text,
 * attributes, select options). Card data is never read. Remembers the elements for
 * fillFields under `runToken`.
 * @param {string} runToken random id for this run
 * @returns {{ host: string, secure: boolean, fields: object[] }}
 */
export function collectFields(runToken) {
  const MAX_FIELDS = 200;
  const MAX_OPTIONS = 15;
  const MIN_SIZE_PX = 4;
  const TEXT_LIMIT = { label: 80, short: 60, container: 150, option: 20 };
  const SKIP_TYPES = new Set([
    "hidden", "submit", "button", "checkbox", "radio", "file", "image", "reset", "range", "color",
  ]);

  const clean = (s, n) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);

  // True if the field sits in a collapsed box that hides its contents, or where no scrolling
  // can reach. Being scrolled out of view doesn't count: the person can scroll to it.
  const isCutAway = (el) => {
    const containsFixed = (s) =>
      [s.transform, s.translate, s.rotate, s.scale, s.perspective, s.filter, s.backdropFilter].some((v) => v && v !== "none")
      || /transform|translate|rotate|scale|perspective|filter/.test(s.willChange);
    let position = "static"; // of the box whose containing block we are looking for
    let sizesKnown = true;
    let { left, right, top, bottom } = el.getBoundingClientRect();
    for (let node = el; node; node = node.assignedSlot || node.parentElement || node.parentNode?.host) {
      const s = getComputedStyle(node);
      if (s.display === "contents") continue; // has no box
      if (node === el) {
        position = s.position;
        continue;
      }
      // Off-screen content-visibility:auto boxes measure 0 until scrolled near, and so may their parents.
      if (s.contentVisibility === "auto" && !el.checkVisibility({ contentVisibilityAuto: true })) sizesKnown = false;

      // Overflow only clips what the box contains; fixed and absolute boxes can escape it.
      const isInline = s.display === "inline"; // overflow and transforms don't apply
      const escapes = (position === "fixed" || (position === "absolute" && s.position === "static"))
        && (isInline || !containsFixed(s));
      if (!escapes) {
        position = s.position;
        // The overflow of <html> goes to the viewport, or <body>'s if <html> has none, so their
        // own size says nothing.
        const isRoot = node === document.documentElement
          || (node === document.body && getComputedStyle(document.documentElement).overflowX === "visible");
        if (!isInline && !isRoot && sizesKnown) {
          if (s.overflowX !== "visible" && node.clientWidth < MIN_SIZE_PX) return true;
          if (s.overflowY !== "visible" && node.clientHeight < MIN_SIZE_PX) return true;
        }
        // A scroll box can bring in what lies in its scroll area. From there on, its own place
        // counts. overflow:hidden doesn't: only scripts can scroll it.
        if (!isInline && !isRoot) {
          const box = node.getBoundingClientRect();
          const isFlex = s.display.endsWith("flex");
          if (/auto|scroll/.test(s.overflowX)) {
            const view = box.left + node.clientLeft;
            // Right-to-left and reversed boxes start at the far end and scroll backwards.
            const isBackwards = (s.direction === "rtl") !== (isFlex && s.flexDirection === "row-reverse");
            const start = view - node.scrollLeft - (isBackwards ? node.scrollWidth - node.clientWidth : 0);
            if (right <= start || (sizesKnown && left >= start + node.scrollWidth)) return true;
            left = view;
            right = view + node.clientWidth;
          }
          if (/auto|scroll/.test(s.overflowY)) {
            const view = box.top + node.clientTop;
            const isBackwards = isFlex && s.flexDirection === "column-reverse";
            const start = view - node.scrollTop - (isBackwards ? node.scrollHeight - node.clientHeight : 0);
            if (bottom <= start || (sizesKnown && top >= start + node.scrollHeight)) return true;
            top = view;
            bottom = view + node.clientHeight;
          }
        }
      }
      // Open modals and popovers are drawn above the page, outside their ancestors.
      if (node.matches(":modal, :popover-open")) break;
    }
    const docW = Math.max(document.documentElement.scrollWidth, innerWidth);
    const docH = Math.max(document.documentElement.scrollHeight, innerHeight);
    return right + scrollX <= 0 || bottom + scrollY <= 0 || left + scrollX >= docW || top + scrollY >= docH;
  };

  // Anything a person can't see is skipped: hidden (also through a parent), see-through,
  // tiny, cut away, or pushed off the page. Pages sometimes plant such fields to harvest autofill.
  const isVisible = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width >= MIN_SIZE_PX && r.height >= MIN_SIZE_PX && !isCutAway(el);
  };

  // Text of the sibling nodes right before / after the element (e.g. "-", "/20", "(月 / 年)").
  const siblingText = (el, direction) => {
    const step = (node) => (direction === "before" ? node.previousSibling : node.nextSibling);
    let text = "";
    let node = step(el);
    for (let i = 0; node && i < 3 && text.length < TEXT_LIMIT.short; i++) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        // Stop at other controls or big blocks (tables, divs) so only nearby text is kept.
        if (node.matches("input, select, textarea") || node.querySelector("input, select, textarea")) break;
        if (node.textContent.length > 40) break;
      }
      const piece = clean(node.textContent, TEXT_LIMIT.short);
      if (piece) text = direction === "before" ? `${piece} ${text}` : `${text} ${piece}`;
      node = step(node);
    }
    return clean(text, TEXT_LIMIT.short);
  };

  // Heading for table and definition-list layouts: <th>カード番号</th><td><input></td>
  const rowLabel = (el) => {
    const cell = el.closest("td, dd");
    if (!cell) return "";
    if (cell.tagName === "DD") return clean(cell.previousElementSibling?.innerText, TEXT_LIMIT.short);
    const row = cell.closest("tr");
    const head = row?.querySelector("th") || (row && row.cells[0] !== cell ? row.cells[0] : null);
    return head && head !== cell ? clean(head.innerText, TEXT_LIMIT.short) : "";
  };

  // innerText is slow on big pages, and many fields can share a parent: read each parent once.
  const containerTexts = new Map();
  const containerText = (parent) => {
    if (!containerTexts.has(parent)) containerTexts.set(parent, clean(parent?.innerText, TEXT_LIMIT.container));
    return containerTexts.get(parent);
  };

  const controls = [...document.querySelectorAll("input, select")].filter((el) => {
    if (el.closest("#ccfill-overlay")) return false; // Card Fill's own form, not the shop's
    if (el instanceof HTMLInputElement && SKIP_TYPES.has(el.type)) return false;
    if (el.disabled || el.readOnly) return false;
    return isVisible(el);
  }).slice(0, MAX_FIELDS);

  globalThis.cardFillRun = { token: runToken, elements: controls };

  const fields = controls.map((el, index) => {
    const localId = String(index);

    const labelledBy = (el.getAttribute("aria-labelledby") || "")
      .split(/\s+/).map((id) => document.getElementById(id)?.innerText).filter(Boolean);

    const field = {
      localId,
      tag: el.tagName.toLowerCase(),
      type: el instanceof HTMLInputElement ? el.type : undefined,
      name: clean(el.name, TEXT_LIMIT.label),
      id: clean(el.id, TEXT_LIMIT.label),
      autocomplete: el.getAttribute("autocomplete") || "",
      placeholder: clean(el.getAttribute("placeholder"), TEXT_LIMIT.short),
      maxLength: el instanceof HTMLInputElement && el.maxLength > 0 ? el.maxLength : undefined,
      ariaLabel: clean(el.getAttribute("aria-label"), TEXT_LIMIT.label),
      labels: [...(el.labels || [])].map((l) => l.innerText).concat(labelledBy)
        .map((t) => clean(t, TEXT_LIMIT.label)),
      rowLabel: rowLabel(el),
      textBefore: siblingText(el, "before"),
      textAfter: siblingText(el, "after"),
      containerText: containerText(el.parentElement),
    };
    if (el instanceof HTMLSelectElement) {
      field.optionCount = el.options.length;
      field.options = [...el.options].slice(0, MAX_OPTIONS)
        .map((o) => `${o.value}|${clean(o.text, TEXT_LIMIT.option)}`);
    }
    // Drop empty properties to keep the prompt small.
    for (const key of Object.keys(field)) {
      const v = field[key];
      if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) delete field[key];
    }
    return field;
  });

  return { host: location.host, secure: location.protocol === "https:", fields };
}

/**
 * Fills fields that collectFields found in the same run (same `runToken`).
 * Empty values are reported, not written.
 * Each item: { localId, role, value } plus { month, year } for the expiry roles.
 * @returns {Array<{ localId: string, role: string, ok: boolean, reason?: string }>}
 */
export function fillFields(runToken, items) {
  const result = (item, ok, reason) => ({ localId: item.localId, role: item.role, ok, ...(reason && { reason }) });

  // Never put card data into a page that isn't served over https.
  if (location.protocol !== "https:") return items.map((item) => result(item, false, "insecure"));

  const MIN_SIZE_PX = 4;
  // Same checks as in collectFields: the form may have changed since.
  const isCutAway = (el) => {
    const containsFixed = (s) =>
      [s.transform, s.translate, s.rotate, s.scale, s.perspective, s.filter, s.backdropFilter].some((v) => v && v !== "none")
      || /transform|translate|rotate|scale|perspective|filter/.test(s.willChange);
    let position = "static"; // of the box whose containing block we are looking for
    let sizesKnown = true;
    let { left, right, top, bottom } = el.getBoundingClientRect();
    for (let node = el; node; node = node.assignedSlot || node.parentElement || node.parentNode?.host) {
      const s = getComputedStyle(node);
      if (s.display === "contents") continue; // has no box
      if (node === el) {
        position = s.position;
        continue;
      }
      // Off-screen content-visibility:auto boxes measure 0 until scrolled near, and so may their parents.
      if (s.contentVisibility === "auto" && !el.checkVisibility({ contentVisibilityAuto: true })) sizesKnown = false;

      // Overflow only clips what the box contains; fixed and absolute boxes can escape it.
      const isInline = s.display === "inline"; // overflow and transforms don't apply
      const escapes = (position === "fixed" || (position === "absolute" && s.position === "static"))
        && (isInline || !containsFixed(s));
      if (!escapes) {
        position = s.position;
        // The overflow of <html> goes to the viewport, or <body>'s if <html> has none, so their
        // own size says nothing.
        const isRoot = node === document.documentElement
          || (node === document.body && getComputedStyle(document.documentElement).overflowX === "visible");
        if (!isInline && !isRoot && sizesKnown) {
          if (s.overflowX !== "visible" && node.clientWidth < MIN_SIZE_PX) return true;
          if (s.overflowY !== "visible" && node.clientHeight < MIN_SIZE_PX) return true;
        }
        // A scroll box can bring in what lies in its scroll area. From there on, its own place
        // counts. overflow:hidden doesn't: only scripts can scroll it.
        if (!isInline && !isRoot) {
          const box = node.getBoundingClientRect();
          const isFlex = s.display.endsWith("flex");
          if (/auto|scroll/.test(s.overflowX)) {
            const view = box.left + node.clientLeft;
            // Right-to-left and reversed boxes start at the far end and scroll backwards.
            const isBackwards = (s.direction === "rtl") !== (isFlex && s.flexDirection === "row-reverse");
            const start = view - node.scrollLeft - (isBackwards ? node.scrollWidth - node.clientWidth : 0);
            if (right <= start || (sizesKnown && left >= start + node.scrollWidth)) return true;
            left = view;
            right = view + node.clientWidth;
          }
          if (/auto|scroll/.test(s.overflowY)) {
            const view = box.top + node.clientTop;
            const isBackwards = isFlex && s.flexDirection === "column-reverse";
            const start = view - node.scrollTop - (isBackwards ? node.scrollHeight - node.clientHeight : 0);
            if (bottom <= start || (sizesKnown && top >= start + node.scrollHeight)) return true;
            top = view;
            bottom = view + node.clientHeight;
          }
        }
      }
      // Open modals and popovers are drawn above the page, outside their ancestors.
      if (node.matches(":modal, :popover-open")) break;
    }
    const docW = Math.max(document.documentElement.scrollWidth, innerWidth);
    const docH = Math.max(document.documentElement.scrollHeight, innerHeight);
    return right + scrollX <= 0 || bottom + scrollY <= 0 || left + scrollX >= docW || top + scrollY >= docH;
  };
  const isVisible = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width >= MIN_SIZE_PX && r.height >= MIN_SIZE_PX && !isCutAway(el);
  };
  const digitsOf = (s) => parseInt(String(s).replace(/\D/g, ""), 10);
  const pad2 = (n) => String(n).padStart(2, "0");

  const setValue = (el, value) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    // The native setter lets React/Vue-controlled inputs notice the change.
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  // The number a text shows, if all numbers in it agree: "3月", "03 - March", "1月 (1)", "1: 1".
  const soleNumber = (s) => {
    const numbers = (s.normalize("NFKC").match(/\d+/g) || []).map(Number);
    return numbers.length > 0 && numbers.every((n) => n === numbers[0]) ? numbers[0] : NaN;
  };

  const pickMonth = (options, month) => {
    // Text first: it is what the person sees, while values may count from 0. Options with
    // an empty value are placeholders, whose text can hold a number too ("全12か月").
    const byText = options.find((o) => o.value !== "" && soleNumber(o.text) === month);
    if (byText) return byText;
    const values = options.map((o) => (o.value.trim().startsWith("-") ? NaN : soleNumber(o.value)));
    // Without a 12 the values count from 0, so they would give the wrong month.
    if (!values.includes(12)) return undefined;
    return options[values.indexOf(month)];
  };

  const pickOption = (select, item) => {
    const options = [...select.options];
    if (item.role === "exp_month") return pickMonth(options, item.month);
    const firstMatch = (matches) => options.find((o) => matches(o.value)) || options.find((o) => matches(o.text));
    if (item.role === "exp_year") return firstMatch((s) => digitsOf(s) === item.year || digitsOf(s) === item.year % 100);
    return options.find((o) => o.value === item.value || o.text.trim() === item.value);
  };

  const textValue = (input, item) => {
    if (item.role === "exp_month") return pad2(item.month);
    if (item.role === "exp_year") {
      const placeholder = (input.getAttribute("placeholder") || "").toUpperCase();
      const twoDigit = input.maxLength === 2 || (/YY/.test(placeholder) && !/YYYY/.test(placeholder));
      return twoDigit ? pad2(item.year % 100) : String(item.year);
    }
    // <input type="month"> takes only this format, whatever it displays.
    if (input.type === "month" && (item.role === "exp_mmyy" || item.role === "exp_mmyyyy")) {
      return `${item.year}-${pad2(item.month)}`;
    }
    // "MM/YY" in a 4-character box: drop the slash.
    if (item.role === "exp_mmyy" && input.maxLength === 4) return item.value.replace("/", "");
    // Likewise "MM/YYYY" in 6 characters, but only where the box says the month comes first.
    if (item.role === "exp_mmyyyy" && input.maxLength === 6) {
      const placeholder = (input.getAttribute("placeholder") || "").normalize("NFKC").trim();
      if (/^(MM|月)/i.test(placeholder)) return item.value.replace("/", "");
    }
    return item.value;
  };

  return items.map((item) => {
    const run = globalThis.cardFillRun;
    const el = run?.token === runToken ? run.elements[Number(item.localId)] : undefined;
    if (!el?.isConnected) return result(item, false, "not found");
    if (el.disabled || !isVisible(el)) return result(item, false, "hidden or disabled");

    if (el instanceof HTMLSelectElement) {
      const option = pickOption(el, item);
      if (!option) return result(item, false, "no matching option");
      el.focus();
      setValue(el, option.value);
      return result(item, true);
    }

    const value = textValue(el, item);
    if (value === "") return result(item, false, "empty");
    if (el.maxLength > 0 && value.length > el.maxLength) return result(item, false, "too long");
    el.focus();
    setValue(el, value);
    el.dispatchEvent(new Event("blur"));
    // Some inputs drop what they can't hold (type=number and "03/26"). A reformatted value is fine.
    if (el.value === "") return result(item, false, "rejected");
    return result(item, true);
  });
}
