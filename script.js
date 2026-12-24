// ============================================================
// CodeDeck — JavaScript + Python IDE
//
// This file is the page: editor, output, saved code, layout.
// Programs run in workers/, in the background, so the page never freezes and a
// program can always be stopped.
// ============================================================

const $ = (id) => document.getElementById(id);

const langSelect  = $("langSelect");
const runBtn      = $("runBtn");
const stopBtn     = $("stopBtn");
const outputArea  = $("outputArea");
const plotsArea   = $("plotsArea");
const stdinArea   = $("stdinArea");
const bottomPanel = $("bottomPanel");

const LANGUAGES = { javascript: "JavaScript", python: "Python" };

// ── Storage ────────────────────────────────────────────────
// Everything is kept in this browser only. Inside another website (DayDeck) the
// browser gives CodeDeck a separate storage from the one it has on its own.

const store = {
  get(key)        { try { return localStorage.getItem("codedeck:" + key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem("codedeck:" + key, value); return true; } catch { return false; } },
};

// ── State ──────────────────────────────────────────────────

let editor = null;
let lang   = "javascript";
let file   = { id: "main", title: "" }; // "main" is the scratchpad; DayDeck uses one file per card
let run    = null;                      // the running program: { worker, lang, startTime, plots, printed }

// ── Starting code ──────────────────────────────────────────

const SAMPLES = {
  javascript: `// JavaScript — runs in your browser

function greet(name) {
  return \`Hello, \${name}!\`;
}

console.log(greet("World"));

// Array operations
const nums = [1, 2, 3, 4, 5];
const doubled = nums.map(n => n * 2);
console.log("Doubled:", doubled);
console.log("Sum:", nums.reduce((a, b) => a + b, 0));
`,
  python: `# Python — runs in your browser
# numpy, pandas, matplotlib, scikit-learn and more load when you import them

print("Hello, World!")

nums = [1, 2, 3, 4, 5]
print(f"Sum: {sum(nums)}")
print(f"Squares: {[n**2 for n in nums]}")
`,
};

function startingCode() {
  if (file.id === "main") return SAMPLES[lang];
  return file.title ? `${lang === "python" ? "#" : "//"} ${file.title}\n\n` : "";
}

// ── Files ──────────────────────────────────────────────────

const codeKey = () => `code:${file.id}:${lang}`;

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
}
function save() {
  if (saveTimer === null) return; // nothing changed
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!store.set(codeKey(), editor.getValue())) setStatus("This browser does not allow saving your code");
}

/** Show the code of the current file and language. */
function showCode() {
  langSelect.value = lang;
  $("fileName").textContent   = file.title || (lang === "python" ? "main.py" : "main.js");
  $("statusLang").textContent = LANGUAGES[lang];
  if (editor) {
    const old   = editor.getModel();
    const model = monaco.editor.createModel(store.get(codeKey()) ?? startingCode(), lang);
    editor.setModel(model);
    old?.dispose();
    const end = model.getFullModelRange();
    if (file.id !== "main") editor.setPosition({ lineNumber: end.endLineNumber, column: end.endColumn });
  }
  if (lang === "python") getPython(); // takes a few seconds, so begin now
}

function setLanguage(next) {
  save();
  lang = next;
  store.set("lang", lang);
  store.set(`lang:${file.id}`, lang);
  showCode();
}

/** id: which code to show. preferred: language for a file that was never opened. */
function openFile(id, title, preferred) {
  if (id === file.id && editor) {
    file.title = title;
    return;
  }
  if (editor) save();
  file = { id, title };
  // A card remembers its own language. For the scratchpad, the address decides.
  const remembered = store.get(`lang:${id}`);
  const wishes = id === "main" ? [preferred, remembered] : [remembered, preferred];
  lang = [...wishes, store.get("lang")].find(l => Object.hasOwn(LANGUAGES, l)) || "javascript";
  showCode();
  if (!run) clearOutput();
}

langSelect.addEventListener("change", () => setLanguage(langSelect.value));

$("resetBtn").addEventListener("click", () => {
  if (!editor) return;
  // As an edit rather than a new text, so Ctrl+Z can undo it
  editor.pushUndoStop();
  editor.executeEdits("reset", [{ range: editor.getModel().getFullModelRange(), text: startingCode() }]);
  editor.pushUndoStop();
  editor.focus();
  setStatus("Started over. Ctrl+Z brings your code back");
});

// Leaving within the 300 ms before a save
window.addEventListener("pagehide", () => { if (editor) save(); });
document.addEventListener("visibilitychange", () => { if (editor && document.hidden) save(); });

// ── Messages from DayDeck ──────────────────────────────────
// { type: "codedeck:open", card, title, lang, theme } — the same names work in
// the address: ?card=…&title=…&lang=python&theme=light

function openRequest({ card, title, lang: preferred, theme }) {
  if (theme === "light" || theme === "dark") setTheme(theme);
  const valid = typeof card === "string" && /^[\w-]{1,64}$/.test(card);
  if (valid || !editor) {
    openFile(valid ? card : "main", valid && typeof title === "string" ? title.replace(/\s+/g, " ").slice(0, 120) : "", preferred);
  }
}

window.addEventListener("message", (e) => {
  if (window.parent === window || e.source !== window.parent) return;
  if (e.data?.type === "codedeck:open") openRequest(e.data);
});

// ── Typed input ────────────────────────────────────────────
// The program waits inside sw.js (see there). Both sides can be first: the
// question on the page, or the helper asking for the answer.

const answers = new Map(); // id → text
const askers  = new Map(); // id → port of the helper

function answer(id, text) {
  answers.set(id, text);
  askers.get(id)?.postMessage(text);
}

const helperReady = (async () => {
  if (!navigator.serviceWorker) return;
  try {
    navigator.serviceWorker.addEventListener("message", ({ data, ports }) => {
      if (data?.type !== "codedeck:input") return;
      if (answers.has(data.id)) ports[0].postMessage(answers.get(data.id));
      else askers.set(data.id, ports[0]);
    });
    navigator.serviceWorker.startMessages();
    const controlled = new Promise(resolve => {
      if (navigator.serviceWorker.controller) resolve();
      else navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
    });
    await navigator.serviceWorker.register("sw.js");
    navigator.serviceWorker.ready.then(reg => reg.active.postMessage("claim"));
    await Promise.race([controlled, new Promise(r => setTimeout(r, 3000))]);
  } catch { /* not available: programs then use the Input tab */ }
})();

function askInOutput(id) {
  const form  = document.createElement("form");
  const input = document.createElement("input");
  form.className = "ask";
  input.className = "ask-input";
  input.placeholder = "type here, then Enter";
  input.setAttribute("aria-label", "Input for the program");
  input.autocomplete = "off";
  input.spellcheck = false;
  form.append(input);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    form.remove();
    setStatus("Running...", true);
    answer(id, input.value);
  });
  outputArea.append(form);
  switchTab("output");
  outputArea.scrollTop = outputArea.scrollHeight;
  input.focus();
  setStatus("Waiting for your input", true);
}

// ── Workers ────────────────────────────────────────────────

let python = null; // Promise of the Python worker, kept between runs

function newWorker(name) {
  const worker = new Worker(`workers/${name}.js`);
  worker.onmessage = ({ data }) => onWorkerMessage(worker, data);
  worker.onerror   = (e) => { e.preventDefault(); onWorkerMessage(worker, { type: "failed" }); };
  return worker;
}

function getPython() {
  // The helper must be there first, or this worker could never ask for input
  return python ??= helperReady.then(() => newWorker("python"));
}

function dropPython() {
  python?.then(worker => worker.terminate());
  python = null;
}

function onWorkerMessage(worker, message) {
  const mine = run?.worker === worker;
  switch (message.type) {
    case "status": return setLoading(message.text);
    case "ready":  return setLoading("");

    case "failed":
      setLoading("");
      if (run && (mine || run.lang === "python")) {
        addOutput("err", `${LANGUAGES[run.lang]} could not be loaded. Check the internet connection and run it again.\n`);
        finish(1);
      }
      python?.then(w => { if (w === worker) dropPython(); });
      return;
  }
  if (!mine) return; // left over from a stopped program

  switch (message.type) {
    case "start":
      setLoading("");
      run.startTime = performance.now();
      return;
    case "out":
      for (const [kind, text] of message.parts) addOutput(kind, text);
      return;
    case "clear": outputArea.replaceChildren(); return;
    case "input": askInOutput(message.id); return;
    case "plot":  addPlot(message.png); return;
    case "flood":
      addOutput("note", "\nStopped: this program prints without end. Check the condition of your loop.\n");
      return stop(true);
    case "done": return onDone(message);
  }
}

// ── Run and stop ───────────────────────────────────────────

runBtn.addEventListener("click", runCode);
stopBtn.addEventListener("click", () => stop());

async function runCode() {
  if (run || !editor) return;
  save();
  const code = editor.getValue();
  outputArea.replaceChildren();
  plotsArea.replaceChildren(placeholder("No charts yet. Draw one with matplotlib in Python."));
  $("plotsTab").textContent = "Plots";
  switchTab("output");
  if (!code.trim()) {
    addOutput("note", "Nothing to run. Write some code first!\n");
    return;
  }

  const current = run = { worker: null, lang, startTime: performance.now(), plots: 0, printed: false };
  setRunning(true);
  setStatus("Running...", true);

  let worker;
  if (lang === "python") worker = await getPython();
  else { await helperReady; worker = run === current ? newWorker("javascript") : null; }
  if (run !== current) return worker && current.lang === "javascript" && worker.terminate(); // stopped meanwhile

  run.worker = worker;
  const lines = stdinArea.value.replace(/\n$/, "");
  worker.postMessage({ code, input: lines ? lines.split("\n") : [] });
}

function stop(silent) {
  if (!run) return;
  if (run.lang === "python") {
    dropPython();
    getPython(); // ready again for the next run
  } else run.worker?.terminate();
  if (!silent) addOutput("note", "\nStopped.\n");
  finish(null);
}

async function onDone({ exitCode, hint, syntax, broken }) {
  const current = run;
  if (current.lang === "javascript") current.worker.terminate();
  if (syntax) {
    const line = await syntaxErrorLine();
    if (run !== current) return;
    if (line) addOutput("err", `    at main.js:${line}\n`);
  }
  if (broken) {
    addOutput("err", `Python stopped working and was restarted: ${broken}\n`);
    dropPython();
    getPython();
  }
  if (hint) addOutput("note", `\n${hint}\n`);
  finish(exitCode);
}

/** exitCode null: the program was stopped. */
function finish(exitCode) {
  const seconds = ((performance.now() - run.startTime) / 1000).toFixed(2);
  outputArea.querySelector(".ask")?.remove();
  if (exitCode !== null) {
    if (!run.printed && !run.plots) addOutput("note", "(no output)\n");
    addOutput("time", `exited with code ${exitCode}  |  ${seconds}s`);
  }
  if (run.plots) switchTab("plots");
  run = null;
  answers.clear();
  askers.clear();
  setRunning(false);
  setStatus(exitCode === null ? "Stopped" : exitCode === 0 ? `Done in ${seconds}s` : `Exited with code ${exitCode}`);
}

/** The browser does not say where a syntax error is, but the editor knows. */
async function syntaxErrorLine() {
  try {
    const model  = editor.getModel();
    const getter = await monaco.languages.typescript.getJavaScriptWorker();
    const client = await getter(model.uri);
    const [first] = await Promise.race([
      client.getSyntacticDiagnostics(model.uri.toString()),
      new Promise(resolve => setTimeout(resolve, 2000, [])),
    ]);
    return first && model.getPositionAt(first.start).lineNumber;
  } catch { return null; }
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.defaultPrevented) { e.preventDefault(); runCode(); }
});

// ── Output ─────────────────────────────────────────────────

function placeholder(text) {
  const span = document.createElement("span");
  span.className = "output-placeholder";
  span.textContent = text;
  return span;
}

function addOutput(kind, text) {
  const atEnd = outputArea.scrollHeight - outputArea.scrollTop - outputArea.clientHeight < 40;
  const last  = outputArea.lastElementChild;
  if (last?.dataset.kind === kind) last.append(text);
  else {
    const span = document.createElement("span");
    span.className = "out-" + kind;
    span.dataset.kind = kind;
    span.textContent = text;
    outputArea.append(span);
  }
  if (run && kind !== "note" && kind !== "time") run.printed = true;
  if (atEnd) outputArea.scrollTop = outputArea.scrollHeight;
}

function addPlot(png) {
  if (!run.plots) plotsArea.replaceChildren();
  run.plots++;
  const img = document.createElement("img");
  img.src = "data:image/png;base64," + png;
  img.className = "plot-img";
  img.alt = `Chart ${run.plots}`;
  plotsArea.append(img);
  $("plotsTab").textContent = `Plots (${run.plots})`;
}

function clearOutput() {
  outputArea.replaceChildren(placeholder("Hit Run to see output here..."));
  plotsArea.replaceChildren(placeholder("Matplotlib charts will appear here..."));
  $("plotsTab").textContent = "Plots";
}

$("clearBtn").addEventListener("click", () => {
  if (run) outputArea.querySelectorAll(":scope > :not(.ask)").forEach(e => e.remove());
  else clearOutput();
});

// ── Small helpers for the page ─────────────────────────────

function setRunning(running) {
  runBtn.hidden  = running;
  stopBtn.hidden = !running;
}

function setLoading(text) {
  $("loading").hidden = !text;
  $("loadingText").textContent = text;
}

let statusTimer = null;
function setStatus(text, stay) {
  clearTimeout(statusTimer);
  $("statusMsg").textContent = text;
  if (!stay) statusTimer = setTimeout(() => { $("statusMsg").textContent = "Ready"; }, 5000);
}

document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => switchTab(tab.dataset.tab)));

function switchTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-content").forEach(c => c.classList.toggle("active", c.id === "tab-" + name));
}

// ── Theme ──────────────────────────────────────────────────

const isLight = () => document.documentElement.getAttribute("data-theme") === "light";

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  $("themeIcon").textContent = theme === "light" ? "\u263E" : "\u2600";
  if (editor) monaco.editor.setTheme(theme === "light" ? "vs" : "vs-dark");
}

$("themeBtn").addEventListener("click", () => {
  const next = isLight() ? "dark" : "light";
  setTheme(next);
  store.set("theme", next);
});

// ── Divider ────────────────────────────────────────────────
// The height is a share of the space, so it stays right when the window changes.
// The smallest sizes are in style.css.

const resizer = $("resizer");

function setSplit(percent) {
  bottomPanel.style.height = Math.min(85, Math.max(10, percent)) + "%";
}
function splitAt(y) {
  const area = $("main").getBoundingClientRect();
  return ((area.bottom - y) / area.height) * 100;
}
const saveSplit = () => store.set("split", parseFloat(bottomPanel.style.height));

resizer.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  resizer.setPointerCapture(e.pointerId);
});
resizer.addEventListener("pointermove", (e) => {
  if (resizer.hasPointerCapture(e.pointerId)) setSplit(splitAt(e.clientY));
});
resizer.addEventListener("lostpointercapture", saveSplit);
resizer.addEventListener("keydown", (e) => {
  const step = { ArrowUp: -20, ArrowDown: 20 }[e.key];
  if (!step) return;
  e.preventDefault();
  setSplit(splitAt(resizer.getBoundingClientRect().bottom + step));
  saveSplit();
});

// ── Start ──────────────────────────────────────────────────

setTheme(isLight() ? "light" : "dark");
if (Number(store.get("split"))) setSplit(Number(store.get("split")));
clearOutput();
openRequest(Object.fromEntries(new URLSearchParams(location.search)));

const editorFailed = () => {
  $("monacoEditor").replaceChildren(placeholder("The editor could not be loaded. Check the internet connection and refresh the page."));
};

if (!window.require) editorFailed();
else {
  require.config({ paths: { vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs" } });
  require(["vs/editor/editor.main"], () => {
    const js = monaco.languages.typescript.javascriptDefaults;
    js.setCompilerOptions({
      ...js.getCompilerOptions(),
      target: monaco.languages.typescript.ScriptTarget.ESNext,
      module: monaco.languages.typescript.ModuleKind.ESNext,
      moduleDetection: 3, // treat the code as its own file: allows await, and "name" as a variable
    });
    js.setDiagnosticsOptions({ ...js.getDiagnosticsOptions(), diagnosticCodesToIgnore: [1108] }); // "return" outside a function works here

    editor = monaco.editor.create($("monacoEditor"), {
      model: null,
      theme: isLight() ? "vs" : "vs-dark",
      fontSize: 14,
      fontFamily: "'JetBrains Mono', monospace",
      fontLigatures: true,
      lineNumbers: "on",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      tabSize: 4,
      insertSpaces: true,
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      padding: { top: 12, bottom: 12 },
      scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
    });
    showCode();
    editor.onDidChangeModelContent(saveSoon);
    editor.onDidChangeCursorPosition(({ position }) => {
      $("statusCursor").textContent = `Ln ${position.lineNumber}, Col ${position.column}`;
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, runCode);
    setStatus("Ctrl+Enter to run");
  }, editorFailed);
}
