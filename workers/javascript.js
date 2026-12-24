// ============================================================
// workers/javascript.js — runs JavaScript
//
// A new worker is made for every run, so nothing is left over from the last one.
// Output looks like it does in Node.js.
// ============================================================

importScripts("shared.js");

(() => {
  const { send, print, flush, start, ask } = self.CodeDeck;
  const later = self.setTimeout.bind(self);

  // ── Turning values into text ──────────────────────────────

  const WIDTH = 72;
  const quote = (s) => {
    const q = !s.includes("'") ? "'" : !s.includes('"') ? '"' : "`";
    return q + s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n") + q;
  };
  const keyText = (k) => typeof k === "symbol" ? `[${String(k)}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k);

  /** Lines of the program itself in an error, as "at name (main.js:3)" */
  function errorText(e) {
    const title = `${e.name || "Error"}${e.message ? ": " + e.message : ""}`;
    const lines = [];
    for (const line of String(e.stack || "").split("\n")) {
      const at = line.match(/main\.js:(\d+):\d+/);
      if (!at) continue;
      const name = (line.match(/^\s*at (?:async )?([^\s(]+) \(/) || line.match(/^([^@\s]+)@/) || [])[1];
      // The browser puts two lines of its own before the program
      const place = `main.js:${at[1] - 2}`;
      lines.push("    at " + (name && !/(^|\.)(anonymous|eval)$/.test(name) ? `${name} (${place})` : place));
    }
    return [title, ...lines].join("\n");
  }

  function show(value, depth = 0, seen = []) {
    if (typeof value === "string")    return depth ? quote(value) : value;
    if (typeof value === "bigint")    return value + "n";
    if (Object.is(value, -0))         return "-0";
    if (typeof value === "function") {
      const source = Function.prototype.toString.call(value);
      if (/^class\b/.test(source)) {
        const parent = Object.getPrototypeOf(value)?.name;
        return `[class ${value.name || "(anonymous)"}${parent ? " extends " + parent : ""}]`;
      }
      return `[Function${value.name ? ": " + value.name : " (anonymous)"}]`;
    }
    if (typeof value !== "object" || value === null) return String(value);
    if (seen.includes(value)) return "[Circular]";

    const proto = Object.getPrototypeOf(value);
    const type  = proto === null ? "[Object: null prototype]" : proto.constructor?.name || "Object";
    if (value instanceof Error)   return depth ? `[${errorText(value)}]` : errorText(value);
    if (value instanceof Date)    return isNaN(value) ? "Invalid Date" : value.toISOString();
    if (value instanceof RegExp)  return String(value);
    if (value instanceof Promise) return "Promise { ... }";
    if (value instanceof WeakMap || value instanceof WeakSet) return `${type} { <items unknown> }`;
    if (value instanceof Number || value instanceof String || value instanceof Boolean) return `[${type}: ${show(value.valueOf(), 1)}]`;

    const isList = Array.isArray(value) || ArrayBuffer.isView(value) && !(value instanceof DataView);
    if (depth > 2) return isList ? "[Array]" : `[${type}]`;

    const inside = [...seen, value];
    const item   = (v) => show(v, depth + 1, inside);
    const parts  = [];
    let keys = Reflect.ownKeys(value).filter(k => Object.getOwnPropertyDescriptor(value, k)?.enumerable);

    if (isList) {
      let empty = 0;
      const gap = () => { if (empty) parts.push(`<${empty} empty item${empty > 1 ? "s" : ""}>`); empty = 0; };
      const length = Math.min(value.length, 100);
      for (let i = 0; i < length; i++) {
        if (i in value) { gap(); parts.push(item(value[i])); } else empty++;
      }
      gap();
      if (value.length > length) parts.push(`... ${value.length - length} more items`);
      keys = keys.filter(k => typeof k === "symbol" || !/^\d+$/.test(k));
    } else if (value instanceof Map) {
      for (const [k, v] of value) parts.push(`${item(k)} => ${item(v)}`);
    } else if (value instanceof Set) {
      for (const v of value) parts.push(item(v));
    }
    for (const k of keys) {
      const { get, set, value: v } = Object.getOwnPropertyDescriptor(value, k);
      parts.push(`${keyText(k)}: ${get ? (set ? "[Getter/Setter]" : "[Getter]") : set ? "[Setter]" : item(v)}`);
    }

    const size  = value instanceof Map || value instanceof Set ? `(${value.size})` : isList && type !== "Array" ? `(${value.length})` : "";
    const label = type === "Object" || type === "Array" ? "" : type + size + " ";
    const [open, close] = isList ? ["[", "]"] : ["{", "}"];
    if (!parts.length) return label + open + close;

    const line = `${label}${open} ${parts.join(", ")} ${close}`;
    if (line.length <= WIDTH && !line.includes("\n")) return line;

    // Too long for one line. Short list items share lines, everything else gets its own.
    const pad  = "  ";
    const rows = [];
    if (isList && parts.every(p => p.length <= 16)) {
      for (const p of parts) {
        const last = rows.length - 1;
        if (last >= 0 && rows[last].length + p.length + 2 <= WIDTH) rows[last] += ", " + p;
        else rows.push(p);
      }
    } else rows.push(...parts);
    return `${label}${open}\n${rows.map(r => pad + r.replace(/\n/g, "\n" + pad)).join(",\n")}\n${close}`;
  }

  function format(args) {
    const rest = [...args];
    let first = "";
    if (typeof rest[0] === "string" && rest.length > 1 && /%[sdifjoOc%]/.test(rest[0])) {
      first = rest.shift().replace(/%([sdifjoOc%])/g, (match, code) => {
        if (code === "%") return "%";
        if (!rest.length) return match;
        const v = rest.shift();
        if (code === "c") return ""; // colours for the browser console
        if (code === "d") return typeof v === "object" ? "NaN" : String(Number(v));
        if (code === "i") return String(parseInt(v, 10));
        if (code === "f") return String(parseFloat(v));
        if (code === "j") return JSON.stringify(v);
        return code === "s" ? show(v) : show(v, 1);
      });
      return [first, ...rest.map(v => show(v))].join(" ");
    }
    return rest.map(v => show(v)).join(" ");
  }

  function table(data) {
    if (typeof data !== "object" || data === null) return show(data);
    const rows = data instanceof Map ? [...data] : Array.isArray(data) ? data.map((r, i) => [i, r]) : Object.entries(data);
    const columns = [];
    let plain = false;
    for (const [, r] of rows) {
      if (typeof r === "object" && r !== null) Object.keys(r).forEach(k => columns.includes(k) || columns.push(k));
      else plain = true;
    }
    const head = ["(index)", ...columns, ...(plain ? ["Values"] : [])];
    const body = rows.map(([i, r]) => {
      const isRow = typeof r === "object" && r !== null;
      return [String(i), ...columns.map(k => isRow && k in r ? show(r[k], 1) : ""), ...(plain ? [isRow ? "" : show(r, 1)] : [])];
    });
    const widths = head.map((h, c) => Math.max(h.length, ...body.map(r => r[c].length)) + 2);
    const line = (l, m, r) => l + widths.map(w => "─".repeat(w)).join(m) + r;
    const cells = (r) => "│" + r.map((v, c) => (" " + v).padEnd(widths[c])).join("│") + "│";
    return [line("┌", "┬", "┐"), cells(head), line("├", "┼", "┤"), ...body.map(cells), line("└", "┴", "┘")].join("\n");
  }

  // ── console ───────────────────────────────────────────────

  let indent = "";
  const counts = new Map(), timers = new Map();
  const write = (kind, text) => print(kind, (indent ? text.replace(/^/gm, indent) : text) + "\n");
  const log = (kind) => (...args) => write(kind, format(args));
  const elapsed = (name) => `${name}: ${(performance.now() - timers.get(name)).toFixed(2)}ms`;

  Object.assign(console, {
    log: log("out"), info: log("out"), debug: log("out"), warn: log("warn"), error: log("err"), trace: log("err"),
    dir: (v) => write("out", show(v, typeof v === "string" ? 1 : 0)),
    table: (data) => write("out", table(data)),
    assert: (ok, ...args) => { if (!ok) write("err", "Assertion failed" + (args.length ? ": " + format(args) : "")); },
    group: (...args) => { if (args.length) write("out", format(args)); indent += "  "; },
    groupEnd: () => { indent = indent.slice(2); },
    count: (name = "default") => { counts.set(name, (counts.get(name) || 0) + 1); write("out", `${name}: ${counts.get(name)}`); },
    countReset: (name = "default") => { counts.delete(name); },
    time: (name = "default") => { timers.set(name, performance.now()); },
    timeLog: (name = "default", ...args) => { if (timers.has(name)) write("out", [elapsed(name), ...args.map(a => show(a))].join(" ")); },
    timeEnd: (name = "default") => { if (timers.has(name)) { write("out", elapsed(name)); timers.delete(name); } },
    clear: () => { flush(); send({ type: "clear" }); },
  });
  console.groupCollapsed = console.group;

  // ── Knowing when a program has ended ──────────────────────
  // Like Node.js: when its code is done and no timer or download is left.

  let pending = 0, codeDone = false, ended = false;

  function end(exitCode, error) {
    if (ended) return;
    ended = true;
    flush();
    send({ type: "done", exitCode, hint: error ? hint(error) : "", syntax: error instanceof SyntaxError && !/main\.js/.test(error.stack) });
  }
  function release() { pending--; check(); }
  function check() {
    // A moment of patience: a finished download often starts the next step
    if (codeDone && !pending) later(() => { if (!pending) end(0); }, 20);
  }
  function fail(error) {
    if (ended || error === EXIT) return;
    print("err", (error instanceof Error ? errorText(error) : "Uncaught " + show(error, 1)) + "\n");
    end(1, error);
  }
  function track(promise) {
    pending++;
    promise.then(release, release);
    return promise;
  }

  self.addEventListener("error",              (e) => { e.preventDefault(); fail(e.error ?? new Error(e.message)); });
  self.addEventListener("unhandledrejection", (e) => { e.preventDefault(); fail(e.reason); });

  const active = new Set();
  for (const [setName, clearName, repeats] of [["setTimeout", "clearTimeout", false], ["setInterval", "clearInterval", true]]) {
    const set = self[setName].bind(self), clear = self[clearName].bind(self);
    self[setName] = (fn, ms, ...args) => {
      const id = set(() => {
        try { fn(...args); }
        finally { if (!repeats && active.delete(id)) release(); }
      }, ms);
      active.add(id);
      pending++;
      return id;
    };
    self[clearName] = (id) => { clear(id); if (active.delete(id)) release(); };
  }
  const realFetch = self.fetch.bind(self);
  self.fetch = (...args) => track(realFetch(...args));
  for (const name of ["json", "text", "blob", "arrayBuffer", "formData"]) {
    const read = Response.prototype[name];
    Response.prototype[name] = function () { return track(read.call(this)); };
  }

  // ── What programs expect to find ──────────────────────────

  const EXIT = Symbol("exit");
  const onlyNode = (what) => { throw new Error(`${what} only exists in Node.js`); };

  self.prompt  = (text = "") => { print("out", text === "" ? "" : String(text) + " "); return ask(); };
  self.readline = () => ask() ?? "";
  self.confirm = (text = "") => { print("out", `${text} (y/n) `); return /^y/i.test(ask() ?? ""); };
  self.alert   = (text = "") => write("out", String(text));
  self.global  = self;
  self.module  = { exports: {} };
  self.exports = self.module.exports;
  self.require = (name) => onlyNode(`require("${name}")`);
  self.process = {
    argv: ["node", "main.js"], env: {}, platform: "browser",
    stdout: { write: (text) => { print("out", String(text)); return true; } },
    stderr: { write: (text) => { print("err", String(text)); return true; } },
    exit: (code = 0) => { end(code); throw EXIT; },
    // Its order compared to promises cannot be copied here, and a wrong order teaches the wrong thing
    nextTick: () => onlyNode("process.nextTick"),
  };

  function hint(error) {
    const text = String(error?.message);
    if (/only exists in Node|\b(Buffer|setImmediate|__dirname|__filename) is not defined|import statement outside|Unexpected token 'export'/.test(text)) {
      return "This needs real Node.js. Run it on your computer, for example in VS Code.";
    }
    if (/\b(document|window|localStorage) is not defined/.test(text)) {
      return "There is no web page here: only JavaScript itself, without HTML.";
    }
    return "";
  }

  // ── Run ───────────────────────────────────────────────────

  const AsyncFunction = (async () => {}).constructor; // allows await everywhere

  self.onmessage = async ({ data }) => {
    self.onmessage = null;
    start(data.input);
    send({ type: "start" });
    try {
      const program = new AsyncFunction(data.code + "\n//# sourceURL=main.js");
      await program.call(self.module.exports);
      codeDone = true;
      check();
    } catch (e) {
      fail(e);
    }
  };
})();
