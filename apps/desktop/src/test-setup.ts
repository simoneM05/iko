const store = new Map<string, string>();

const mockStorage: Storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => {
    store.clear();
  },
  get length() {
    return store.size;
  },
  key: (index: number) => Array.from(store.keys())[index] ?? null,
};

let needsPolyfill = false;
try {
  if (typeof globalThis.localStorage === "undefined" || typeof globalThis.localStorage.getItem !== "function") {
    needsPolyfill = true;
  } else {
    globalThis.localStorage.getItem("test");
  }
} catch {
  needsPolyfill = true;
}

if (needsPolyfill) {
  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage,
    writable: true,
    configurable: true,
  });
  if (typeof window !== "undefined") {
    Object.defineProperty(window, "localStorage", {
      value: mockStorage,
      writable: true,
      configurable: true,
    });
  }
}

if (typeof Element !== "undefined") {
  // Outside Tauri the bridge dials the page's own server and keeps retrying,
  // even after the test environment is gone. No test has a server to reach.
  globalThis.WebSocket = class {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    readyState = 0;
    send() {}
    close() {}
  } as unknown as typeof WebSocket;
  // Radix (shadcn/ui) measures elements and captures pointers: jsdom has none
  // of these.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // CodeMirror measures text on a timer, after the test that mounted it.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  // Menus ask which elements are in the top layer; jsdom's selector engine goes
  // round in circles on these and takes minutes. Nothing is, here.
  const matches = Element.prototype.matches;
  Element.prototype.matches = function (selector: string) {
    return /^:(modal|popover-open|fullscreen)$/.test(selector) ? false : matches.call(this, selector);
  };
}
