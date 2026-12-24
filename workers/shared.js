// ============================================================
// workers/shared.js — printing and input for both languages
//
// Everything sits inside a function: a program that forgets "let" creates global
// variables, and those must never overwrite ours.
// ============================================================

self.CodeDeck = (() => {
  const send  = self.postMessage.bind(self);
  const later = self.setTimeout.bind(self);
  const now   = performance.now.bind(performance);
  const Request = self.XMLHttpRequest;

  const INPUT_URL    = new URL("../__input", self.location.href).href;
  const OUTPUT_LIMIT = 500000; // characters; more than this is an endless loop
  const SEND_EVERY   = 40;     // ms

  let parts = [];        // printed but not sent yet: [kind, text], in order
  let lastSent = 0;
  let printed  = 0;
  let waiting  = false;
  let prepared = [];     // lines from the Input tab
  let canAsk   = false;

  function flush() {
    if (parts.length) { send({ type: "out", parts }); parts = []; }
    lastSent = now();
  }

  /** kind: "out" | "err" | "warn" | "in" | "note" */
  function print(kind, text) {
    if (!text || printed > OUTPUT_LIMIT) return;
    printed += text.length;
    const last = parts[parts.length - 1];
    if (last && last[0] === kind) last[1] += text;
    else parts.push([kind, text]);

    if (printed > OUTPUT_LIMIT) { flush(); send({ type: "flood" }); return; }
    if (now() - lastSent > SEND_EVERY) return flush();
    if (!waiting) {
      waiting = true;
      later(() => { waiting = false; flush(); }, SEND_EVERY);
    }
  }

  // The program stands still inside this request until sw.js answers it
  function request(query) {
    const xhr = new Request();
    xhr.open("GET", INPUT_URL + query, false);
    xhr.send();
    return xhr;
  }

  function start(lines) {
    prepared = [...lines];
    printed  = 0;
    if (!canAsk) try { canAsk = request("?check").responseText === "ok"; } catch { canAsk = false; }
  }

  /** One line of input. null when there is none and nobody can be asked. */
  function ask() {
    let line = null;
    if (prepared.length) line = prepared.shift();
    else if (canAsk) {
      flush();
      const id = crypto.randomUUID();
      send({ type: "input", id });
      try {
        for (;;) {
          const reply = request("?id=" + id);
          if (reply.status === 204) continue;
          if (reply.status === 200) line = reply.responseText;
          break;
        }
      } catch { /* connection to the helper lost */ }
    }
    if (line !== null) print("in", line + "\n");
    return line;
  }

  return { send, print, flush, start, ask };
})();
