// ============================================================
// CodeRun - JavaScript + Python IDE
// JS   -> runs natively in browser (instant)
// Python -> runs via Pyodide (WebAssembly, no server needed)
//           supports: numpy, pandas, matplotlib, scikit-learn,
//                     scipy, sympy, and more
// ============================================================

// ── DOM Refs ──────────────────────────────────────────────
const langSelect     = document.getElementById("langSelect");
const runBtn         = document.getElementById("runBtn");
const themeBtn       = document.getElementById("themeBtn");
const themeIcon      = document.getElementById("themeIcon");
const clearBtn       = document.getElementById("clearBtn");
const outputArea     = document.getElementById("outputArea");
const plotsArea      = document.getElementById("plotsArea");
const stdinArea      = document.getElementById("stdinArea");
const statusLang     = document.getElementById("statusLang");
const statusCursor   = document.getElementById("statusCursor");
const statusMsg      = document.getElementById("statusMsg");
const statusEngine   = document.getElementById("statusEngine");
const panelLabel     = document.getElementById("panelLabel");
const pyodideStatus  = document.getElementById("pyodideStatus");
const pyodideMsg     = document.getElementById("pyodideMsg");
const tabs           = document.querySelectorAll(".tab");
const tabContents    = document.querySelectorAll(".tab-content");
const editorPanel    = document.getElementById("editorPanel");
const bottomPanel    = document.getElementById("bottomPanel");
const resizer        = document.getElementById("resizer");

// ── State ─────────────────────────────────────────────────
let monacoEditor = null;
let pyodide      = null;
let pyodideReady = false;
let pyodideLoading = false;
let currentLang  = "javascript";
let isDark       = true;
let isRunning    = false;

// ── Language Defaults ──────────────────────────────────────
const DEFAULTS = {
  javascript: [
    "// JavaScript — runs in your browser",
    "// No internet needed!",
    "",
    "function greet(name) {",
    "  return `Hello, ${name}!`;",
    "}",
    "",
    "console.log(greet(\"World\"));",
    "",
    "// Array operations",
    "const nums = [1, 2, 3, 4, 5];",
    "const doubled = nums.map(n => n * 2);",
    "console.log(\"Doubled:\", doubled);",
    "console.log(\"Sum:\", nums.reduce((a, b) => a + b, 0));",
  ].join("\n"),

  python: [
    "# Python — runs in your browser via Pyodide",
    "# Supports numpy, pandas, matplotlib, scikit-learn and more!",
    "",
    "print(\"Hello, World!\")",
    "",
    "# Basic Python",
    "nums = [1, 2, 3, 4, 5]",
    "print(f\"Sum: {sum(nums)}\")",
    "print(f\"Squares: {[n**2 for n in nums]}\")",
    "",
    "# Try uncommenting below to use ML libraries:",
    "# import numpy as np",
    "# arr = np.array([1, 2, 3, 4, 5])",
    "# print(\"Mean:\", arr.mean())",
    "# print(\"Std:\", arr.std())",
  ].join("\n"),
};

// ── Pyodide package detection ──────────────────────────────
// Maps import names to Pyodide package names
const PYODIDE_PACKAGES = {
  "numpy":        "numpy",
  "np":           "numpy",
  "pandas":       "pandas",
  "pd":           "pandas",
  "matplotlib":   "matplotlib",
  "plt":          "matplotlib",
  "sklearn":      "scikit-learn",
  "scipy":        "scipy",
  "sympy":        "sympy",
  "PIL":          "Pillow",
  "cv2":          "opencv-python",
  "seaborn":      "seaborn",
  "sns":          "seaborn",
  "plotly":       "plotly",
  "statsmodels":  "statsmodels",
};

function detectPackages(code) {
  const needed = new Set();
  // Match: import X, import X as Y, from X import Y
  const patterns = [
    /^import\s+([\w]+)/gm,
    /^import\s+[\w]+\s+as\s+([\w]+)/gm,
    /^from\s+([\w]+)\s+import/gm,
  ];
  patterns.forEach(re => {
    let m;
    while ((m = re.exec(code)) !== null) {
      const name = m[1];
      if (PYODIDE_PACKAGES[name]) {
        needed.add(PYODIDE_PACKAGES[name]);
      }
    }
  });
  return [...needed];
}

// ── Load Pyodide ───────────────────────────────────────────
async function loadPyodideIfNeeded() {
  if (pyodideReady) return true;
  if (pyodideLoading) {
    // Wait for it to finish
    while (pyodideLoading) {
      await new Promise(r => setTimeout(r, 100));
    }
    return pyodideReady;
  }

  pyodideLoading = true;
  pyodideStatus.style.display = "flex";
  pyodideMsg.textContent = "Loading Python runtime...";
  setStatus("Loading Pyodide...");

  try {
    pyodide = await loadPyodide({
      indexURL: "https://cdn.jsdelivr.net/pyodide/v0.25.1/full/",
    });

    // Pre-load micropip so we can install packages
    await pyodide.loadPackage("micropip");

    // Setup matplotlib to use non-interactive backend
    // and capture plots as base64 images
    await pyodide.runPythonAsync(`
import sys
import io

# Setup matplotlib non-interactive backend
try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt

    # Capture plt.show() calls and convert to base64 PNG
    _plots_captured = []

    def _capture_show(*args, **kwargs):
        buf = io.BytesIO()
        plt.savefig(buf, format='png', bbox_inches='tight', dpi=100)
        buf.seek(0)
        import base64
        img_b64 = base64.b64encode(buf.read()).decode('utf-8')
        _plots_captured.append(img_b64)
        plt.clf()

    plt.show = _capture_show
except Exception:
    pass
`);

    pyodideReady = true;
    pyodideLoading = false;
    pyodideStatus.style.display = "none";
    setStatus("Python ready");
    return true;

  } catch (err) {
    pyodideLoading = false;
    pyodideStatus.style.display = "none";
    console.error("Pyodide failed to load:", err);
    return false;
  }
}

// ── Run JavaScript locally ─────────────────────────────────
function runJSLocally(code, stdin) {
  return new Promise((resolve) => {
    const logs   = [];
    const errors = [];
    const stdinLines = (stdin || "").split("\n");
    let lineIdx = 0;

    const origLog   = console.log;
    const origWarn  = console.warn;
    const origError = console.error;

    const fmt = (...args) => args.map(a => {
      if (a === null) return "null";
      if (a === undefined) return "undefined";
      if (typeof a === "object") {
        try { return JSON.stringify(a, null, 2); } catch { return String(a); }
      }
      return String(a);
    }).join(" ");

    console.log   = (...a) => { logs.push(fmt(...a)); origLog(...a); };
    console.warn  = (...a) => { logs.push("! " + fmt(...a)); origWarn(...a); };
    console.error = (...a) => { errors.push(fmt(...a)); origError(...a); };

    let exitCode = 0;
    try {
      const readline = () => stdinLines[lineIdx++] ?? "";
      // eslint-disable-next-line no-new-func
      new Function("readline", code)(readline);
    } catch (e) {
      errors.push(e.toString());
      exitCode = 1;
    } finally {
      console.log   = origLog;
      console.warn  = origWarn;
      console.error = origError;
    }

    resolve({
      stdout:  logs.join("\n"),
      stderr:  errors.join("\n"),
      exitCode,
      plots: [],
    });
  });
}

// ── Run Python via Pyodide ─────────────────────────────────
async function runPython(code, stdin) {
  const ready = await loadPyodideIfNeeded();
  if (!ready) {
    return {
      stdout: "",
      stderr: "Failed to load Python runtime. Check your internet connection.",
      exitCode: 1,
      plots: [],
    };
  }

  // Detect and load required packages
  const packages = detectPackages(code);
  if (packages.length > 0) {
    setStatus("Installing " + packages.join(", ") + "...");
    pyodideStatus.style.display = "flex";
    pyodideMsg.textContent = "Installing " + packages.join(", ") + "...";
    try {
      await pyodide.loadPackage(packages.filter(p =>
        ["numpy", "pandas", "matplotlib", "scipy", "sympy", "Pillow", "seaborn"].includes(p)
      ));
      // Use micropip for others
      const micropip = pyodide.pyimport("micropip");
      for (const pkg of packages) {
        if (!["numpy", "pandas", "matplotlib", "scipy", "sympy", "Pillow", "seaborn"].includes(pkg)) {
          try { await micropip.install(pkg); } catch {}
        }
      }
    } catch (e) {
      console.warn("Package install warning:", e);
    }
    pyodideStatus.style.display = "none";
  }

  // Set up stdin
  const stdinLines = (stdin || "").split("\n");
  let lineIdx = 0;
  pyodide.globals.set("_stdin_lines", pyodide.toPy(stdinLines));

  // Capture stdout and stderr
  let stdout = "";
  let stderr = "";
  pyodide.setStdout({ batched: (s) => { stdout += s + "\n"; } });
  pyodide.setStderr({ batched: (s) => { stderr += s + "\n"; } });

  let exitCode = 0;

  try {
    // Inject stdin helper and reset plot capture
    await pyodide.runPythonAsync(`
_stdin_idx = 0
_plots_captured = []

def input(prompt=""):
    global _stdin_idx
    if _stdin_idx < len(_stdin_lines):
        val = _stdin_lines[_stdin_idx]
        _stdin_idx += 1
        return val
    return ""

# Reset matplotlib state if available
try:
    import matplotlib.pyplot as plt
    plt.clf()
    plt.close('all')
except:
    pass
`);

    await pyodide.runPythonAsync(code);

  } catch (e) {
    stderr += e.toString();
    exitCode = 1;
  }

  // Collect any matplotlib plots
  let plots = [];
  try {
    // Auto-save any open figures that weren't explicitly shown
    await pyodide.runPythonAsync(`
try:
    import matplotlib.pyplot as plt
    import io, base64
    figs = [plt.figure(n) for n in plt.get_fignums()]
    for fig in figs:
        buf = io.BytesIO()
        fig.savefig(buf, format='png', bbox_inches='tight', dpi=100)
        buf.seek(0)
        _plots_captured.append(base64.b64encode(buf.read()).decode('utf-8'))
    plt.close('all')
except:
    pass
`);
    const captured = pyodide.globals.get("_plots_captured");
    if (captured) {
      plots = captured.toJs() || [];
      captured.destroy();
    }
  } catch {}

  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode, plots };
}

// ── Main run handler ───────────────────────────────────────
runBtn.addEventListener("click", runCode);

async function runCode() {
  if (isRunning || !monacoEditor) return;

  const code  = monacoEditor.getValue().trim();
  const stdin = stdinArea.value;

  if (!code) {
    appendOutput([{ type: "system", text: "Nothing to run. Write some code first!" }]);
    return;
  }

  setRunning(true);
  switchTab("output");
  clearOutputArea();
  plotsArea.innerHTML = "<span class=\"output-placeholder\">Running...</span>";

  const startTime = Date.now();
  appendOutput([{ type: "system", text: "> Running " + (currentLang === "javascript" ? "JavaScript" : "Python") + "..." }]);

  try {
    let result;

    if (currentLang === "javascript") {
      result = await runJSLocally(code, stdin);
    } else {
      result = await runPython(code, stdin);
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    const lines   = [];

    if (result.stdout) {
      result.stdout.split("\n").forEach(line => lines.push({ type: "stdout", text: line }));
    }
    if (result.stderr) {
      result.stderr.split("\n").filter(l => l.trim()).forEach(line => lines.push({ type: "stderr", text: line }));
    }
    if (!result.stdout && !result.stderr) {
      lines.push({ type: "system", text: "(no output)" });
    }

    lines.push({ type: "time", text: "\n  exited with code " + result.exitCode + "  |  " + elapsed + "s" });
    appendOutput(lines);

    // Show plots
    if (result.plots && result.plots.length > 0) {
      plotsArea.innerHTML = "";
      result.plots.forEach((b64, i) => {
        const img = document.createElement("img");
        img.src = "data:image/png;base64," + b64;
        img.className = "plot-img";
        img.alt = "Plot " + (i + 1);
        plotsArea.appendChild(img);
      });
      switchTab("plots");
    } else {
      plotsArea.innerHTML = "<span class=\"output-placeholder\">No plots generated. Use plt.show() or plt.savefig() in Python.</span>";
    }

    setStatus(result.exitCode === 0 ? "Done in " + elapsed + "s" : "Exited with code " + result.exitCode);

  } catch (err) {
    appendOutput([{ type: "stderr", text: "Unexpected error: " + err.message }]);
    setStatus("Error");
  } finally {
    setRunning(false);
  }
}

// ── Output helpers ─────────────────────────────────────────
function clearOutputArea() {
  outputArea.innerHTML = "";
}

function appendOutput(lines) {
  // Remove placeholder if present
  const ph = outputArea.querySelector(".output-placeholder");
  if (ph) ph.remove();

  lines.forEach(function(item) {
    const span = document.createElement("span");
    span.classList.add("out-line");
    if      (item.type === "stdout") span.classList.add("out-stdout");
    else if (item.type === "stderr") span.classList.add("out-stderr");
    else if (item.type === "system") span.classList.add("out-system");
    else if (item.type === "warn")   span.classList.add("out-warn");
    else if (item.type === "time")   span.classList.add("out-time");
    span.textContent = item.text;
    outputArea.appendChild(span);
  });
  outputArea.scrollTop = outputArea.scrollHeight;
}

// ── Language switch ────────────────────────────────────────
langSelect.addEventListener("change", function() {
  currentLang = langSelect.value;

  const labels = {
    javascript: "EDITOR — JAVASCRIPT — runs in browser",
    python:     "EDITOR — PYTHON — runs in browser via Pyodide",
  };
  const engines = {
    javascript: "Browser (native)",
    python:     pyodideReady ? "Pyodide (WebAssembly)" : "Pyodide (loads on first run)",
  };

  panelLabel.textContent    = labels[currentLang];
  statusLang.textContent    = currentLang === "javascript" ? "JavaScript" : "Python";
  statusEngine.textContent  = engines[currentLang];

  if (monacoEditor) {
    monaco.editor.setModelLanguage(monacoEditor.getModel(), currentLang);
    monacoEditor.setValue(DEFAULTS[currentLang]);
  }

  // Pre-load Pyodide in background when Python is selected
  if (currentLang === "python" && !pyodideReady && !pyodideLoading) {
    loadPyodideIfNeeded();
  }

  setStatus("Switched to " + statusLang.textContent);
});

// ── Monaco setup ───────────────────────────────────────────
require.config({
  paths: { vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs" }
});

require(["vs/editor/editor.main"], function() {
  monacoEditor = monaco.editor.create(document.getElementById("monacoEditor"), {
    value:    DEFAULTS[currentLang],
    language: currentLang,
    theme:    "vs-dark",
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

  monacoEditor.onDidChangeCursorPosition(function(e) {
    statusCursor.textContent = "Ln " + e.position.lineNumber + ", Col " + e.position.column;
  });

  // Ctrl+Enter / Cmd+Enter to run
  monacoEditor.addCommand(
    monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
    function() { runCode(); }
  );

  setStatus("Ctrl+Enter to run  |  JS and Python run offline");
});

// ── UI helpers ─────────────────────────────────────────────
clearBtn.addEventListener("click", function() {
  outputArea.innerHTML  = "<span class=\"output-placeholder\">Hit Run to see output here...</span>";
  plotsArea.innerHTML   = "<span class=\"output-placeholder\">Matplotlib plots will appear here...</span>";
  setStatus("Cleared");
});

function setRunning(state) {
  isRunning = state;
  runBtn.classList.toggle("running", state);
  runBtn.disabled = state;
  runBtn.innerHTML = state
    ? "<span class=\"spinner\"></span><span>Running...</span>"
    : "<span class=\"run-icon\">&#9654;</span><span>Run</span>";
}

function setStatus(msg) {
  statusMsg.textContent = msg;
  setTimeout(function() {
    if (statusMsg.textContent === msg) statusMsg.textContent = "Ready";
  }, 5000);
}

// ── Theme toggle ───────────────────────────────────────────
themeBtn.addEventListener("click", function() {
  isDark = !isDark;
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  themeIcon.textContent = isDark ? "\u2600" : "\u263E";
  if (monacoEditor) monaco.editor.setTheme(isDark ? "vs-dark" : "vs");
});

// ── Tabs ───────────────────────────────────────────────────
tabs.forEach(function(tab) {
  tab.addEventListener("click", function() { switchTab(tab.dataset.tab); });
});

function switchTab(name) {
  tabs.forEach(function(t) { t.classList.toggle("active", t.dataset.tab === name); });
  tabContents.forEach(function(c) { c.classList.toggle("active", c.id === "tab-" + name); });
}

// ── Drag resizer ───────────────────────────────────────────
var isResizing = false, rStartY, rStartEditorH, rStartBottomH;

resizer.addEventListener("mousedown", function(e) {
  isResizing    = true;
  rStartY       = e.clientY;
  rStartEditorH = editorPanel.offsetHeight;
  rStartBottomH = bottomPanel.offsetHeight;
  document.body.style.cursor     = "ns-resize";
  document.body.style.userSelect = "none";
});

document.addEventListener("mousemove", function(e) {
  if (!isResizing) return;
  var dy = e.clientY - rStartY;
  editorPanel.style.flex   = "none";
  editorPanel.style.height = Math.max(120, rStartEditorH + dy) + "px";
  bottomPanel.style.height = Math.max(80,  rStartBottomH - dy) + "px";
  if (monacoEditor) monacoEditor.layout();
});

document.addEventListener("mouseup", function() {
  if (!isResizing) return;
  isResizing = false;
  document.body.style.cursor     = "";
  document.body.style.userSelect = "";
});