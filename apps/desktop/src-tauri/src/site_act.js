// What an agent needs to use a page (site_act.rs), run in a world of its own:
// the page sees neither this script nor its variables. It says what is there,
// and prepares a field; the clicks and the keys come from the view.
//
// Fields that hold a secret are the user's: they are listed, without a value,
// and nothing is written, copied or pasted in them.
((what, args) => {
  const make = () => {
    class Refused extends Error {}
    const refuse = (text) => {
      throw new Refused(text);
    };

    // A field named "childNodes" hides the property of its form.
    const getter = (type, name) => {
      const { get } = Object.getOwnPropertyDescriptor(type.prototype, name);
      return (of) => get.call(of);
    };
    const childNodes = getter(Node, "childNodes");
    const shadowRoot = getter(Element, "shadowRoot");
    const attribute = (element, name) => Element.prototype.getAttribute.call(element, name);
    const matches = (element, selector) => Element.prototype.matches.call(element, selector);

    // A cut can leave half an emoji, and half of one is no text: JSON refuses it.
    const cut = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text).toWellFormed();
    const oneLine = (text, length) => cut((text ?? "").replace(/\s+/g, " ").trim(), length);
    const styleOf = (element) => element.ownerDocument.defaultView.getComputedStyle(element);

    /** The page inside a frame, when it is of the same site. */
    const inside = (element) => {
      if (element.localName !== "iframe" && element.localName !== "frame") return null;
      try {
        return element.contentDocument;
      } catch {
        return null;
      }
    };
    /** A part of another site: nothing says what a click or a key does in it. */
    const isForeign = (element) => ["iframe", "frame", "object", "embed"].includes(element.localName) && !inside(element);
    const OTHERS = "is part of another site, inside this page: only the user can use that.";
    /** What is drawn inside an element: components and frames of the site too. */
    const drawnIn = (element) => {
      const page = inside(element);
      if (page) {
        watch(page);
        return page.body ? [page.body] : [];
      }
      if (element.localName === "slot") {
        const given = element.assignedNodes({ flatten: true });
        if (given.length) return given;
      }
      const root = shadowRoot(element);
      if (root) watch(root);
      return childNodes(root ?? element);
    };
    const parentOf = (node) => {
      if (node.assignedSlot) return node.assignedSlot;
      if (node.parentElement) return node.parentElement;
      const root = node.getRootNode();
      return root.host ?? root.defaultView?.frameElement ?? null;
    };
    const isIn = (outer, node) => {
      for (let at = node; at; at = parentOf(at)) if (at === outer) return true;
      return false;
    };

    // --- What an element is -------------------------------------------------

    const EDITOR = ".CodeMirror, .monaco-editor, .ace_editor";
    const BUTTONS = new Set(["button", "submit", "reset", "image"]);
    const CHOICES = new Set(["checkbox", "radio"]);
    /** Written whole, not a key at a time: the view would open a menu. */
    const PICKED = new Set(["date", "time", "datetime-local", "month", "week", "color", "range"]);
    const ROLES = new Set([
      "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox", "slider", "spinbutton",
      "treeitem", "gridcell",
    ]);
    const typeOf = (element) => (element.localName === "input" ? element.type : "");
    const isEditable = (element) => element.isContentEditable || ["textbox", "searchbox"].includes(attribute(element, "role"));
    const isWritten = (element) => {
      const name = element.localName;
      if (name === "textarea") return true;
      if (name === "input") return !BUTTONS.has(element.type) && !CHOICES.has(element.type) && !PICKED.has(element.type) && element.type !== "file" && element.type !== "hidden";
      return element.isContentEditable;
    };
    const isField = (element) => ["input", "textarea", "select"].includes(element.localName) && !BUTTONS.has(typeOf(element));

    const SECRET = new RegExp(
      [
        "passw|passcode|passphrase|secret|pwd|kennwort|mot de passe|contrase[nñ]a|\\bsenha\\b",
        "cvv|cvc|\\b(csc|cvn|pin|otp|totp|2fa|mfa)\\b",
        "one.?time|\\b(security|verification|authentication|auth|access|login|sms|confirmation).?code|\\b\\d+.?digit.?code",
        "(codice|c[oó]digo|code) ((di|de) )?(verifica|sicurezza|accesso|autenticazione|conferma|v[eé]rification|s[eé]curit|seguridad|seguran)",
        "codice a \\d+ cifre",
        "\\bcc.?(num|no\\b)|\\bcard.?(num|no\\b|exp)|\\bnum(ero)?\\W*(della |di )?carta|scadenza\\W*(della )?carta",
      ].join("|"),
      "i",
    );
    const SECRET_FOR = /(^|\s)((current|new)-password|one-time-code|cc-\S+)(\s|$)/i;
    /** Once a password, always one: a page can show what is written in it. */
    const passwords = new WeakSet();
    const changes = new MutationObserver((seen) => {
      for (const { target, oldValue } of seen) if (oldValue?.toLowerCase() === "password") passwords.add(target);
    });
    const watched = new WeakSet();
    /** A component and a frame are each a root of their own: seen once met. */
    const watch = (root) => {
      if (watched.has(root)) return;
      watched.add(root);
      changes.observe(root, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true });
    };
    watch(document);
    const isSecret = (element) => {
      if (typeOf(element) === "password") passwords.add(element);
      if (passwords.has(element)) return true;
      // The month of a card can be a list or a date.
      if (!isWritten(element) && (!isField(element) || CHOICES.has(typeOf(element)))) return false;
      if (SECRET_FOR.test(attribute(element, "autocomplete") ?? "")) return true;
      if ((styleOf(element).webkitTextSecurity ?? "none") !== "none") return true;
      const words = ["name", "id", "aria-label", "placeholder", "title"].map((name) => attribute(element, name) ?? "");
      // "userPin", "user_pin" and "user-pin" are three words the same way.
      return [...words, labelledBy(element), ...labelsOf(element)].some((text) => SECRET.test(text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ")));
    };
    const labelledBy = (element) => {
      const root = element.getRootNode();
      const by = (attribute(element, "aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
      return by.map((id) => root.getElementById?.(id)).filter(Boolean).map(textOf).join(" ");
    };
    const labelsOf = (element) => [...(element.labels ?? [])].map((label) => textOf(label));

    // --- Text ---------------------------------------------------------------

    const SILENT = new Set([
      "script", "style", "noscript", "template", "head", "textarea", "select", "input", "svg", "canvas", "video", "audio", "object", "embed", "datalist",
    ]);
    const MOST_NODES = 60_000;
    /** What can be seen in `element`, without what is written in fields and editors. */
    const read = (element, budget) => {
      if (SILENT.has(element.localName) || isEditable(element)) return "";
      const { visibility, whiteSpace } = styleOf(element);
      let text = "";
      for (const node of drawnIn(element)) {
        if (budget.left-- <= 0) break;
        if (node.nodeType === Node.TEXT_NODE) {
          if (visibility === "visible") text += whiteSpace.startsWith("pre") ? node.data : node.data.replace(/\s+/g, " ");
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.localName === "br") {
            text += "\n";
            continue;
          }
          const { display } = styleOf(node);
          if (display === "none") continue;
          const said = read(node, budget);
          if (!said) continue;
          if (/^(inline|contents|ruby)$/.test(display)) text += said;
          else if (display.startsWith("inline")) text += ` ${said} `;
          else if (display === "table-cell") text += `${said.trim().replace(/\n+/g, " ")}\t`;
          else text += `\n${said}\n`;
        }
      }
      return text;
    };
    const textOf = (element) => oneLine(read(element, { left: 2_000 }), 80);
    const linesOf = (page) => {
      if (!page.body) return [];
      return read(page.body, { left: MOST_NODES })
        .split("\n")
        .map((line) => cut(line.replace(/[ \u00a0]+/g, " ").replace(/ ?\t ?/g, "\t").trim(), 2_000))
        .filter(Boolean)
        .slice(0, 5_000);
    };

    // --- The elements, and the references to them ---------------------------

    const stamp = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
    const refs = new WeakMap();
    const byRef = new Map();
    let count = 0;
    const refOf = (element) => {
      let ref = refs.get(element);
      if (!ref) {
        ref = `${stamp}-${++count}`;
        refs.set(element, ref);
        byRef.set(ref, new WeakRef(element));
      }
      return ref;
    };
    const elementOf = (ref) => {
      const element = byRef.get(ref)?.deref();
      if (!element?.isConnected) refuse(`There is no ${ref} on this page now: it changed since that reference was given. List the elements again.`);
      return element;
    };

    const nameOf = (element) => {
      const written = isField(element) || isEditable(element);
      const image = written ? null : Element.prototype.querySelector.call(element, "img[alt], svg title");
      const said = [
        labelledBy(element),
        attribute(element, "aria-label"),
        labelsOf(element).join(" "),
        BUTTONS.has(typeOf(element)) ? element.value : "",
        written ? "" : textOf(element),
        attribute(element, "placeholder"),
        attribute(element, "title"),
        attribute(element, "alt"),
        image && (attribute(image, "alt") ?? image.textContent),
        Element.prototype.closest.call(element, `${EDITOR}, .cm-editor`) ? "code editor" : "",
        written ? attribute(element, "name") : "",
      ];
      return oneLine(said.find((text) => text?.trim()) ?? "", 80);
    };
    const kindOf = (element) => {
      const role = attribute(element, "role");
      if (role && ROLES.has(role)) return role;
      const type = typeOf(element);
      if (BUTTONS.has(type) || element.localName === "button" || element.localName === "summary") return "button";
      if (CHOICES.has(type)) return type;
      if (type) return ["text", "password"].includes(type) ? "field" : `${type} field`;
      if (element.localName === "textarea") return "field";
      if (element.localName === "select") return "list";
      if (element.localName === "a") return "link";
      return isEditable(element) ? "editor" : "clickable";
    };
    const on = (element, name) => attribute(element, `aria-${name}`) === "true";
    const stateOf = (element) => {
      const state = [];
      if (element.disabled || on(element, "disabled")) state.push("disabled");
      if ((CHOICES.has(typeOf(element)) && element.checked) || on(element, "checked")) state.push("checked");
      for (const name of ["selected", "pressed", "expanded"]) if (on(element, name)) state.push(name);
      if (attribute(element, "aria-expanded") === "false") state.push("collapsed");
      if (isSecret(element)) return [...state, "the user writes this one"];
      if (element.readOnly) state.push("read only");
      if (typeOf(element) === "file") state.push("the user chooses the file");
      else if (element.localName === "select") {
        const options = [...element.options].filter((option) => !option.disabled);
        const quoted = (option) => JSON.stringify(oneLine(option.label, 40));
        const chosen = [...element.selectedOptions].map(quoted).join(", ");
        const more = options.length > 20 ? ` and ${options.length - 20} more` : "";
        state.push(`chosen: ${chosen || "none"}`, `choices: ${options.slice(0, 20).map(quoted).join(", ")}${more}`);
      } else if (isWritten(element) && !Element.prototype.closest.call(element, EDITOR)) {
        state.push((element.isContentEditable ? element.textContent : element.value) ? "filled" : "empty");
      }
      return state;
    };
    const lineOf = (element) => {
      const state = stateOf(element);
      return `[${refOf(element)}] ${kindOf(element)} ${JSON.stringify(nameOf(element))}${state.length ? ` (${state.join("; ")})` : ""}`;
    };

    const hasSize = (element) => [...element.getClientRects()].some(({ width, height }) => width > 0 && height > 0);
    const isUsed = (element, style, within) => {
      const type = typeOf(element);
      if (type === "hidden" || isForeign(element)) return false;
      if (isField(element)) return true;
      if (element.isContentEditable) return !parentOf(element)?.isContentEditable;
      if (within) return element.localName === "button" || (element.localName === "a" && element.href);
      if (type || element.localName === "button" || element.localName === "summary" || (element.localName === "a" && element.href)) return true;
      const role = attribute(element, "role");
      if (ROLES.has(role) || isEditable(element)) return true;
      if (element.localName === "label" && element.control) return false;
      if (attribute(element, "onclick") !== null || (attribute(element, "tabindex") !== null && element.tabIndex >= 0)) return true;
      const parent = parentOf(element);
      return style.cursor === "pointer" && !(parent && styleOf(parent).cursor === "pointer");
    };
    const used = () => {
      const found = [];
      let left = MOST_NODES;
      const walk = (element, within) => {
        if (left-- <= 0 || element.inert) return;
        const style = styleOf(element);
        if (style.display === "none") return;
        const mine = isUsed(element, style, within);
        // A box drawn by the page over the real one is reached by its label.
        const seen = (hasSize(element) && style.visibility === "visible") || (CHOICES.has(typeOf(element)) && [...(element.labels ?? [])].some(hasSize));
        if (mine && seen) found.push(element);
        if (element.isContentEditable || SILENT.has(element.localName)) return;
        for (const node of drawnIn(element)) if (node.nodeType === Node.ELEMENT_NODE) walk(node, within || (mine && !isField(element)));
      };
      const body = Object.getOwnPropertyDescriptor(Document.prototype, "body").get.call(document);
      if (body) walk(body, false);
      return found;
    };
    const about = () => ({ path: location.pathname, title: oneLine(Object.getOwnPropertyDescriptor(Document.prototype, "title").get.call(document), 120) });

    // --- Where to click -----------------------------------------------------

    /** Where the page of `element` begins in the view. */
    const cornerOf = (element) => {
      let [x, y] = [0, 0];
      for (let frame = element.ownerDocument.defaultView.frameElement; frame; frame = frame.ownerDocument.defaultView.frameElement) {
        const [left, top] = contentOf(frame);
        x += left;
        y += top;
      }
      return [x, y];
    };
    const contentOf = (frame) => {
      const { left, top } = frame.getBoundingClientRect();
      const { paddingLeft, paddingTop } = styleOf(frame);
      return [left + frame.clientLeft + parseFloat(paddingLeft), top + frame.clientTop + parseFloat(paddingTop)];
    };
    const drawnAt = (x, y) => {
      let from = document;
      let element = null;
      for (;;) {
        const next = from.elementFromPoint(x, y);
        if (!next || next === element) return element;
        element = next;
        const page = inside(element);
        if (page) {
          const [left, top] = contentOf(element);
          [x, y, from] = [x - left, y - top, page];
        } else if (shadowRoot(element)) from = shadowRoot(element);
        else return element;
      }
    };
    const spotOf = (element) => {
      const targets = [element, ...(CHOICES.has(typeOf(element)) ? element.labels ?? [] : [])];
      let over = null;
      for (const target of targets) {
        const [left, top] = cornerOf(target);
        for (const rect of target.getClientRects()) {
          if (rect.width < 1 || rect.height < 1) continue;
          for (const [across, down] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
            const [x, y] = [left + rect.left + rect.width * across, top + rect.top + rect.height * down];
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
            const hit = drawnAt(x, y);
            if (hit && !isForeign(hit) && targets.some((each) => isIn(each, hit))) return { x, y };
            over = hit ?? over;
          }
        }
      }
      return { over };
    };
    /** The ring that shows the user what is being used. */
    const ring = (element) => {
      element.animate(
        [
          { outline: "3px solid #7c5cff", outlineOffset: "2px" },
          { outline: "3px solid #7c5cff", outlineOffset: "2px", offset: 0.6 },
          { outline: "3px solid transparent", outlineOffset: "2px" },
        ],
        { duration: 1_200 },
      );
    };
    const usable = (ref) => {
      const element = elementOf(ref);
      if (element.disabled || on(element, "disabled")) refuse(`${ref} is disabled now.`);
      if (typeOf(element) === "file") refuse("Choosing a file is for the user: tell them.");
      return element;
    };
    /** As the view has it, whatever the pinch zoom. */
    const inView = (x, y) => {
      const seen = window.visualViewport;
      return { x: (x - (seen?.offsetLeft ?? 0)) * (seen?.scale ?? 1), y: (y - (seen?.offsetTop ?? 0)) * (seen?.scale ?? 1), across: innerWidth };
    };
    const show = (element) => element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });

    // --- What has the focus -------------------------------------------------

    const focused = () => {
      let from = document;
      let element = null;
      for (;;) {
        const next = from.activeElement;
        if (!next || next === element) return element;
        element = next;
        const page = inside(element);
        if (page) from = page;
        else if (shadowRoot(element)) from = shadowRoot(element);
        else return element;
      }
    };
    const mayWrite = () => {
      const element = focused();
      if (element && isForeign(element)) refuse(`What has the focus ${OTHERS}`);
      if (element && isSecret(element)) refuse("That field is for the user to write in: a password, a code or a card. Tell them, and go on when they have done it.");
      return element;
    };
    /** The field `ref` is, or the only one inside it. */
    const fieldOf = (ref) => {
      const element = usable(ref);
      if (isField(element) || isWritten(element)) return element;
      const fields = [];
      const look = (at) => {
        for (const node of drawnIn(at)) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (isWritten(node)) fields.push(node);
          else look(node);
        }
      };
      look(element);
      if (fields.length !== 1) refuse(`${ref} is not a field to write in.`);
      return fields[0];
    };
    const setterOf = (element) => {
      const { HTMLInputElement, HTMLSelectElement } = element.ownerDocument.defaultView;
      const type = element.localName === "select" ? HTMLSelectElement : HTMLInputElement;
      return Object.getOwnPropertyDescriptor(type.prototype, "value").set;
    };
    const tellOfChange = (element) => {
      for (const name of ["input", "change"]) element.dispatchEvent(new Event(name, { bubbles: true, composed: true }));
    };
    const squash = (text) => text.replace(/[\s\u200b\ufeff]+/g, "");

    const scrolls = (element, across) => {
      const room = across ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
      if (room <= 1) return false;
      const style = styleOf(element);
      return element === element.ownerDocument.scrollingElement || /auto|scroll|overlay/.test(across ? style.overflowX : style.overflowY);
    };

    let copied = null;
    let pressed = null;
    addEventListener("keydown", (event) => {
      pressed = event;
    });

    const hand = {
      elements({ find, from, most }) {
        const all = used().map(lineOf);
        const wanted = find ? all.filter((line) => line.toLowerCase().includes(find.toLowerCase())) : all;
        return { ...about(), list: wanted.slice(from, from + most), all: wanted.length };
      },
      look: () => ({ ...about(), lines: linesOf(document) }),
      has({ text, ref }) {
        const there = ref ? Boolean(byRef.get(ref)?.deref()?.isConnected && hasSize(byRef.get(ref).deref())) : true;
        const said = text ? oneLine(read(document.body ?? document.documentElement, { left: MOST_NODES }), Infinity).toLowerCase().includes(oneLine(text, Infinity).toLowerCase()) : true;
        return there && said;
      },
      /** Where to click `ref`, in view and with nothing over it. */
      aim({ ref, first }) {
        const element = usable(ref);
        if (element.localName === "select" || PICKED.has(typeOf(element))) refuse(`${ref} opens a menu of the system: use "type" with the choice or the value instead.`);
        let spot = spotOf(element);
        if (spot.over !== undefined) {
          show(element);
          spot = spotOf(element);
        }
        if (spot.over && isForeign(spot.over)) refuse(`What is drawn at ${ref} ${OTHERS}`);
        if (spot.over) refuse(`${ref} is covered by something else (${refOf(spot.over)}): close or scroll that first.`);
        if (spot.over === null) refuse(`${ref} cannot be brought into view.`);
        if (first) ring(element);
        return inView(spot.x, spot.y);
      },
      /** The middle of what is seen of `ref`; null when none of it is. */
      point({ ref, bring }) {
        const element = usable(ref);
        if (bring) show(element);
        const [left, top] = cornerOf(element);
        const rect = element.getBoundingClientRect();
        const [from, to] = [Math.max(left + rect.left, 0), Math.min(left + rect.right, innerWidth)];
        const [above, below] = [Math.max(top + rect.top, 0), Math.min(top + rect.bottom, innerHeight)];
        return from < to && above < below ? inView((from + to) / 2, (above + below) / 2) : null;
      },
      /** Puts the focus in the field, or writes at once in one that is picked. */
      field({ ref, text, add }) {
        const element = fieldOf(ref);
        if (CHOICES.has(typeOf(element))) refuse(`${ref} is ticked with a click.`);
        if (isSecret(element)) refuse(`${ref} is for the user to write in: a password, a code or a card. Tell them, and go on when they have done it.`);
        if (element.readOnly) refuse(`${ref} is read only.`);
        show(element);
        ring(element);
        if (element.localName === "select") {
          const same = (one) => oneLine(one, Infinity).toLowerCase() === oneLine(text, Infinity).toLowerCase();
          const option = [...element.options].find((each) => !each.disabled && (same(each.label) || same(each.value)));
          if (!option) refuse(`${ref} has no such choice.`);
          element.selectedIndex = option.index;
          tellOfChange(element);
          return { done: true };
        }
        if (PICKED.has(typeOf(element))) {
          setterOf(element).call(element, text);
          if (text && element.value !== text) refuse(`${ref} does not take that value: dates are 2026-01-31, times 09:30, colours #rrggbb.`);
          tellOfChange(element);
          return { done: true };
        }
        element.focus({ preventScroll: true });
        const at = focused();
        if (at !== element && !(at && isIn(element, at))) refuse(`${ref} does not take the focus.`);
        mayWrite();
        const code = Boolean(Element.prototype.closest.call(element, EDITOR));
        const plain = !element.isContentEditable && !code;
        if (plain && !add) element.select();
        // Editors draw a selection of their own: they get the keys for it.
        return { done: false, keys: !plain };
      },
      /** Whether the field holds what was written: true, false or not known. */
      holds({ ref, text }) {
        const element = fieldOf(ref);
        if (Element.prototype.closest.call(element, EDITOR)) return null;
        if (!element.isContentEditable) return element.value === text || element.value === text.replace(/\r\n?/g, "\n");
        // An editor draws only the part of a long text that is in view.
        return squash(element.textContent) === squash(text) || null;
      },
      /** Before a key: may it be pressed, where the focus is. */
      ready({ ref, quiet }) {
        if (ref) {
          const element = usable(ref);
          show(element);
          ring(element);
          const target = isField(element) || isWritten(element) || element.tabIndex >= 0 ? element : fieldOf(ref);
          target.focus({ preventScroll: true });
        }
        pressed = null;
        const element = focused();
        // Enter, Tab and Escape write nothing.
        if (!quiet) mayWrite();
        else if (element && isForeign(element)) mayWrite();
        return true;
      },
      /** Whether the page kept the last key for itself. */
      kept: () => pressed?.defaultPrevented === true,
      /** Copies the selection for the next "paste": never to the user's clipboard. */
      copy({ cutting }) {
        const element = mayWrite();
        const data = new DataTransfer();
        const event = new ClipboardEvent(cutting ? "cut" : "copy", { clipboardData: data, bubbles: true, cancelable: true, composed: true });
        const taken = !(element ?? document).dispatchEvent(event);
        let text = data.getData("text/plain");
        if (!taken) {
          const plain = element && isWritten(element) && !element.isContentEditable;
          text = plain ? element.value.slice(element.selectionStart ?? 0, element.selectionEnd ?? 0) : String((element ?? document.documentElement).ownerDocument.getSelection() ?? "");
        }
        if (!text) refuse("Nothing is selected.");
        copied = text;
        return { taken };
      },
      /** True when the page took the text by itself; else it is still to insert. */
      paste({ text }) {
        const element = mayWrite();
        const given = text ?? copied;
        if (given === null) refuse('Nothing was copied on this page: give the text to paste as "text".');
        const data = new DataTransfer();
        data.setData("text/plain", given);
        const taken = !(element ?? document).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
        return { taken, text: taken ? "" : given };
      },
      scroll({ ref, to }) {
        if (ref && !to) {
          show(elementOf(ref));
          return null;
        }
        const across = to === "left" || to === "right";
        const page = document.scrollingElement ?? document.documentElement;
        let element = null;
        for (let at = ref ? elementOf(ref) : null; at && !element; at = parentOf(at)) if (scrolls(at, across)) element = at;
        if (!element && scrolls(page, across)) element = page;
        if (!element) {
          // An app that scrolls inside itself: its largest part in view.
          let largest = 0;
          for (const each of Document.prototype.querySelectorAll.call(document, "*")) {
            if (!scrolls(each, across) || styleOf(each).visibility !== "visible") continue;
            const rect = each.getBoundingClientRect();
            const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
            const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
            if (width > 0 && height > 0 && width * height > largest) {
              largest = width * height;
              element = each;
            }
          }
        }
        if (!element) refuse("Nothing here scrolls that way.");
        const step = (across ? element.clientWidth : element.clientHeight) * 0.8;
        const far = { down: [0, step], up: [0, -step], right: [step, 0], left: [-step, 0], top: [0, -element.scrollHeight], bottom: [0, element.scrollHeight] };
        const [left, top] = far[to];
        element.scrollBy({ left, top, behavior: "instant" });
        const [at, room] = across
          ? [element.scrollLeft, element.scrollWidth - element.clientWidth]
          : [element.scrollTop, element.scrollHeight - element.clientHeight];
        return Math.round((Math.abs(at) / Math.max(room, 1)) * 100);
      },
      /** Whether something the user wrote in secret can be read on screen. */
      revealed() {
        const shown = (element) =>
          isWritten(element) && isSecret(element) && (element.isContentEditable ? element.textContent : element.value) !== "" &&
          typeOf(element) !== "password" && (styleOf(element).webkitTextSecurity ?? "none") === "none" && hasSize(element);
        return used().some(shown);
      },
    };
    return (name, given) => {
      try {
        return { origin: location.origin, said: hand[name](given) ?? null };
      } catch (error) {
        return { origin: location.origin, refused: error instanceof Refused ? error.message : `The page could not be used: ${error}` };
      }
    };
  };
  globalThis.ikoHand ??= make();
  return JSON.stringify(globalThis.ikoHand(what, args));
})
