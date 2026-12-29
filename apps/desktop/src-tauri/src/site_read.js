// What an agent reads of a page (site_read.rs), run in a world of its own: the
// page sees neither this script nor its variables. It looks and changes nothing.
// It takes the text a person can see, without what is written in fields:
// `innerText` leaves out those of forms, passwords included, but not the
// editors a page makes of its own text.
((from, most, mostLinks) => {
  // An element named "title" or "links" hides the property of the document.
  const ofDocument = (name) => Object.getOwnPropertyDescriptor(Document.prototype, name).get.call(document);
  const all = (selector) => [...Document.prototype.querySelectorAll.call(document, selector)];
  const childrenOf = (node) => Object.getOwnPropertyDescriptor(Node.prototype, "childNodes").get.call(node);
  // A cut can leave half an emoji, and half of one is no text: JSON refuses it.
  const cut = (text, start, length) => text.slice(start, start + length).toWellFormed();
  const trim = (text, length) => cut(text.replace(/\s+/g, " ").trim(), 0, length);

  const editors = new Set(all("[contenteditable], [role=textbox], [role=searchbox]").filter((element) => element.isContentEditable || element.matches("[role]")));
  const around = new Set();
  for (const editor of editors) {
    for (let parent = editor.parentElement; parent && !around.has(parent); parent = parent.parentElement) around.add(parent);
  }
  const inEditor = (element) => {
    for (let node = element; node; node = node.parentElement) if (editors.has(node)) return true;
    return false;
  };
  // Only what is around an editor is taken piece by piece.
  const textOf = (element) => {
    if (editors.has(element)) return "";
    if (!around.has(element)) return element.innerText ?? "";
    let text = "";
    for (const child of childrenOf(element)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const { visibility, whiteSpace } = getComputedStyle(element);
        if (visibility === "visible") text += whiteSpace.startsWith("pre") ? child.data : child.data.replace(/\s+/g, " ");
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const { display } = getComputedStyle(child);
        // What is not drawn has an `innerText` too: all of its text.
        if (display !== "contents" && !child.checkVisibility()) continue;
        const apart = /^(inline|contents)/.test(display) ? (child.localName === "br" ? "\n" : "") : "\n";
        text += apart + textOf(child) + apart;
      }
    }
    return text;
  };

  const body = ofDocument("body");
  const text = (body && !body.isContentEditable ? textOf(body) : "").replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n(?: ?\n)+ ?/g, "\n\n").trim();
  const links = new Map();
  if (from === 0) {
    for (const link of ofDocument("links")) {
      if (links.size === mostLinks) break;
      if (inEditor(link)) continue;
      const name = trim(link.innerText || link.getAttribute("aria-label") || "", 80);
      // What follows the path can be a key of the user's.
      if (!name || !/^https?:$/.test(link.protocol) || !link.getClientRects().length) continue;
      const address = link.origin + link.pathname;
      if (!links.has(address)) links.set(address, name);
    }
  }
  const others = new Set();
  for (const frame of all("iframe, frame")) {
    if (!frame.getClientRects().length) continue;
    try {
      const { origin, protocol } = new URL(frame.src, location.href);
      if (/^https?:$/.test(protocol)) others.add(origin);
    } catch {
      // Not an address: nothing to name.
    }
  }
  return JSON.stringify({
    origin: location.origin,
    path: location.pathname,
    title: trim(ofDocument("title"), 120),
    text: cut(text, from, most),
    length: text.length,
    links: [...links].map(([address, name]) => ({ name, address })),
    frames: [...others].slice(0, 10),
  });
})
