// What an agent reads of a page (site_read.rs), run in a world of its own: the
// page sees neither this script nor its variables. It looks and changes nothing.
// `innerText` leaves out what is not on the page for a person (hidden text) and
// what is written in its fields, passwords included.
((from, most, mostLinks) => {
  // A cut can leave half an emoji, and half of one is no text: JSON refuses it.
  const cut = (text, start, length) => text.slice(start, start + length).toWellFormed();
  const trim = (text, length) => cut(text.replace(/\s+/g, " ").trim(), 0, length);
  const text = (document.body ? document.body.innerText : "").replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n(?: ?\n)+ ?/g, "\n\n").trim();
  const links = new Map();
  if (from === 0) {
    for (const link of document.links) {
      if (links.size === mostLinks) break;
      const name = trim(link.innerText || link.getAttribute("aria-label") || "", 80);
      // What follows the path can be a key of the user's.
      if (!name || !/^https?:$/.test(link.protocol) || !link.getClientRects().length) continue;
      const address = link.origin + link.pathname;
      if (!links.has(address)) links.set(address, name);
    }
  }
  const others = new Set();
  for (const frame of document.querySelectorAll("iframe, frame")) {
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
    title: trim(document.title, 120),
    text: cut(text, from, most),
    length: text.length,
    links: [...links].map(([address, name]) => ({ name, address })),
    frames: [...others].slice(0, 10),
  });
})
