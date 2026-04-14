// ==========================================================
// EXECUTION ENGINE
// Order of attempts:
//   1. JavaScript -> runs in browser locally (no API, instant)
//   2. Piston emkc.org
//   3. Piston piston.fly.dev
//   4. Wandbox (completely different service)
// ==========================================================

const TIMEOUT_MS = 8000;

// Wandbox compiler names for each language key
const WANDBOX_MAP = {
  python:   "cpython-3.12.0",
  ruby:     "ruby-3.2.2",
  go:       "go-1.20.0",
  cpp:      "gcc-head",
  c:        "gcc-head-c",
  rust:     "rust-1.70.0",
  bash:     "bash",
  php:      "php-8.2.0",
  haskell:  "ghc-9.4.4",
  lua:      "lua-5.4.4",
  elixir:   "elixir-1.15.0",
};

// Piston endpoints to try in order
const PISTON_URLS = [
  "https://emkc.org/api/v2/piston/execute",
  "https://piston.fly.dev/api/v2/piston/execute",
];

// fetch() with a hard timeout
async function timedFetch(url, opts, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    clearTimeout(timer);
    return res;
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

// Run JavaScript locally in the browser - no API needed
function runLocally(code, stdin) {
  return new Promise((resolve) => {
    const logs = [];
    const errs = [];
    const stdinLines = (stdin || "").split("\n");
    let lineIdx = 0;

    const origLog   = console.log;
    const origWarn  = console.warn;
    const origError = console.error;
    const fmt = (...a) => a.map(x => typeof x === "object" ? JSON.stringify(x, null, 2) : String(x)).join(" ");

    console.log   = (...a) => { logs.push(fmt(...a)); origLog(...a); };
    console.warn  = (...a) => { logs.push("! " + fmt(...a)); origWarn(...a); };
    console.error = (...a) => { errs.push(fmt(...a)); origError(...a); };

    let exitCode = 0;
    try {
      const readline = () => stdinLines[lineIdx++] ?? "";
      // eslint-disable-next-line no-new-func
      new Function("readline", code)(readline);
    } catch (e) {
      errs.push(e.toString());
      exitCode = 1;
    } finally {
      console.log   = origLog;
      console.warn  = origWarn;
      console.error = origError;
    }

    resolve({ run: { stdout: logs.join("\n"), stderr: errs.join("\n"), code: exitCode } });
  });
}

// Try one Piston endpoint
async function tryPiston(url, pistonPayload) {
  const res = await timedFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pistonPayload),
  }, TIMEOUT_MS);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

// Try Wandbox
async function tryWandbox(langKey, code, stdin) {
  const compiler = WANDBOX_MAP[langKey];
  if (!compiler) throw new Error("not supported on wandbox");
  const res = await timedFetch("https://wandbox.org/api/compile.json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ compiler, code, stdin: stdin || "" }),
  }, TIMEOUT_MS);
  if (!res.ok) throw new Error("Wandbox HTTP " + res.status);
  const d = await res.json();
  return {
    run: {
      stdout: d.program_output || d.output || "",
      stderr: (d.program_error || "") + (d.compiler_error || ""),
      code:   parseInt(d.status ?? "0"),
    }
  };
}

// Master execute - tries all methods
async function executeCode(langKey, pistonPayload, code, stdin) {
  // JavaScript always runs locally - zero latency, no network
  if (langKey === "javascript" || langKey === "typescript") {
    setStatus("Running locally in browser...");
    return runLocally(code, stdin);
  }

  const totalServers = PISTON_URLS.length + 1;

  // Try each Piston endpoint
  for (let i = 0; i < PISTON_URLS.length; i++) {
    try {
      setStatus("Connecting to server " + (i + 1) + " of " + totalServers + "...");
      return await tryPiston(PISTON_URLS[i], pistonPayload);
    } catch (e) {
      console.warn("Piston[" + i + "] failed:", e.message);
    }
  }

  // Try Wandbox as last resort
  try {
    setStatus("Connecting to backup server " + totalServers + " of " + totalServers + "...");
    return await tryWandbox(langKey, code, stdin);
  } catch (e) {
    console.warn("Wandbox failed:", e.message);
  }

  throw new Error(
    "All 3 execution servers are currently unreachable.\n" +
    "This is a network issue or the free servers are down.\n" +
    "Try again in a few minutes, or check your internet connection."
  );
}


// ==========================================================
// LANGUAGE CONFIG
// ==========================================================

const LANGUAGES = {

  // Popular
  javascript: {
    label: "JavaScript", group: "Popular",
    monaco: "javascript",
    piston: { language: "javascript", version: "18.15.0" },
    default: [
      "// JavaScript - runs locally in your browser (no API needed!)",
      "function greet(name) {",
      "  return `Hello, ${name}!`;",
      "}",
      "console.log(greet(\"World\"));",
      "",
      "const nums = [1, 2, 3, 4, 5];",
      "console.log(\"Sum:\", nums.reduce((a, b) => a + b, 0));",
    ].join("\n"),
  },

  python: {
    label: "Python", group: "Popular",
    monaco: "python",
    piston: { language: "python", version: "3.10.0" },
    default: [
      "# Python",
      "def greet(name):",
      "    return f\"Hello, {name}!\"",
      "",
      "print(greet(\"World\"))",
      "nums = [1, 2, 3, 4, 5]",
      "print(f\"Sum: {sum(nums)}\")",
    ].join("\n"),
  },

  java: {
    label: "Java", group: "Popular",
    monaco: "java",
    piston: { language: "java", version: "15.0.2" },
    default: [
      "public class Main {",
      "    public static void main(String[] args) {",
      "        System.out.println(\"Hello, World!\");",
      "        int[] nums = {1, 2, 3, 4, 5};",
      "        int sum = 0;",
      "        for (int n : nums) sum += n;",
      "        System.out.println(\"Sum: \" + sum);",
      "    }",
      "}",
    ].join("\n"),
  },

  typescript: {
    label: "TypeScript", group: "Popular",
    monaco: "typescript",
    piston: { language: "typescript", version: "5.0.3" },
    default: [
      "// TypeScript - runs locally in your browser",
      "function greet(name: string): string {",
      "  return `Hello, ${name}!`;",
      "}",
      "console.log(greet(\"World\"));",
      "const nums: number[] = [1, 2, 3, 4, 5];",
      "console.log(\"Sum:\", nums.reduce((a, b) => a + b, 0));",
    ].join("\n"),
  },

  csharp: {
    label: "C#", group: "Popular",
    monaco: "csharp",
    piston: { language: "csharp", version: "6.12.0" },
    default: [
      "using System;",
      "using System.Linq;",
      "",
      "class Main {",
      "    static void Main() {",
      "        Console.WriteLine(\"Hello, World!\");",
      "        int[] nums = {1, 2, 3, 4, 5};",
      "        Console.WriteLine(\"Sum: \" + nums.Sum());",
      "    }",
      "}",
    ].join("\n"),
  },

  kotlin: {
    label: "Kotlin", group: "Popular",
    monaco: "kotlin",
    piston: { language: "kotlin", version: "1.8.20" },
    default: [
      "fun main() {",
      "    println(\"Hello, World!\")",
      "    val nums = listOf(1, 2, 3, 4, 5)",
      "    println(\"Sum: ${nums.sum()}\")",
      "}",
    ].join("\n"),
  },

  swift: {
    label: "Swift", group: "Popular",
    monaco: "swift",
    piston: { language: "swift", version: "5.3.3" },
    default: [
      "print(\"Hello, World!\")",
      "let nums = [1, 2, 3, 4, 5]",
      "print(\"Sum: \\(nums.reduce(0, +))\")",
    ].join("\n"),
  },

  // Systems
  c: {
    label: "C", group: "Systems",
    monaco: "c",
    piston: { language: "c", version: "10.2.0" },
    default: [
      "#include <stdio.h>",
      "",
      "int main() {",
      "    printf(\"Hello, World!\\n\");",
      "    int nums[] = {1, 2, 3, 4, 5};",
      "    int sum = 0;",
      "    for (int i = 0; i < 5; i++) sum += nums[i];",
      "    printf(\"Sum: %d\\n\", sum);",
      "    return 0;",
      "}",
    ].join("\n"),
  },

  cpp: {
    label: "C++", group: "Systems",
    monaco: "cpp",
    piston: { language: "c++", version: "10.2.0" },
    default: [
      "#include <iostream>",
      "#include <vector>",
      "#include <numeric>",
      "using namespace std;",
      "",
      "int main() {",
      "    cout << \"Hello, World!\" << endl;",
      "    vector<int> nums = {1, 2, 3, 4, 5};",
      "    cout << \"Sum: \" << accumulate(nums.begin(), nums.end(), 0) << endl;",
      "    return 0;",
      "}",
    ].join("\n"),
  },

  go: {
    label: "Go", group: "Systems",
    monaco: "go",
    piston: { language: "go", version: "1.16.2" },
    default: [
      "package main",
      "import \"fmt\"",
      "",
      "func main() {",
      "    fmt.Println(\"Hello, World!\")",
      "    nums := []int{1, 2, 3, 4, 5}",
      "    sum := 0",
      "    for _, n := range nums { sum += n }",
      "    fmt.Println(\"Sum:\", sum)",
      "}",
    ].join("\n"),
  },

  rust: {
    label: "Rust", group: "Systems",
    monaco: "rust",
    piston: { language: "rust", version: "1.50.0" },
    default: [
      "fn main() {",
      "    println!(\"Hello, World!\");",
      "    let nums = vec![1, 2, 3, 4, 5];",
      "    let sum: i32 = nums.iter().sum();",
      "    println!(\"Sum: {}\", sum);",
      "}",
    ].join("\n"),
  },

  // Web
  php: {
    label: "PHP", group: "Web",
    monaco: "php",
    piston: { language: "php", version: "8.2.3" },
    default: [
      "<?php",
      "function greet($name) {",
      "    return \"Hello, $name!\";",
      "}",
      "echo greet(\"World\") . \"\\n\";",
      "$nums = [1, 2, 3, 4, 5];",
      "echo \"Sum: \" . array_sum($nums) . \"\\n\";",
    ].join("\n"),
  },

  ruby: {
    label: "Ruby", group: "Web",
    monaco: "ruby",
    piston: { language: "ruby", version: "3.0.1" },
    default: [
      "def greet(name)",
      "  \"Hello, #{name}!\"",
      "end",
      "",
      "puts greet(\"World\")",
      "nums = [1, 2, 3, 4, 5]",
      "puts \"Sum: #{nums.sum}\"",
    ].join("\n"),
  },

  // JVM
  scala: {
    label: "Scala", group: "JVM",
    monaco: "scala",
    piston: { language: "scala", version: "3.2.2" },
    default: [
      "@main def hello() =",
      "  println(\"Hello, World!\")",
      "  val nums = List(1, 2, 3, 4, 5)",
      "  println(s\"Sum: ${nums.sum}\")",
    ].join("\n"),
  },

  groovy: {
    label: "Groovy", group: "JVM",
    monaco: "groovy",
    piston: { language: "groovy", version: "3.0.7" },
    default: [
      "println \"Hello, World!\"",
      "def nums = [1, 2, 3, 4, 5]",
      "println \"Sum: ${nums.sum()}\"",
    ].join("\n"),
  },

  // Scripting
  bash: {
    label: "Bash", group: "Scripting",
    monaco: "shell",
    piston: { language: "bash", version: "5.2.0" },
    default: [
      "#!/bin/bash",
      "echo \"Hello, World!\"",
      "",
      "nums=(1 2 3 4 5)",
      "sum=0",
      "for n in \"${nums[@]}\"; do",
      "  sum=$((sum + n))",
      "done",
      "echo \"Sum: $sum\"",
    ].join("\n"),
  },

  lua: {
    label: "Lua", group: "Scripting",
    monaco: "lua",
    piston: { language: "lua", version: "5.4.4" },
    default: [
      "print(\"Hello, World!\")",
      "local nums = {1, 2, 3, 4, 5}",
      "local sum = 0",
      "for _, n in ipairs(nums) do sum = sum + n end",
      "print(\"Sum: \" .. sum)",
    ].join("\n"),
  },

  perl: {
    label: "Perl", group: "Scripting",
    monaco: "perl",
    piston: { language: "perl", version: "5.36.0" },
    default: [
      "#!/usr/bin/perl",
      "use strict;",
      "use warnings;",
      "use List::Util qw(sum);",
      "",
      "print \"Hello, World!\\n\";",
      "my @nums = (1, 2, 3, 4, 5);",
      "print \"Sum: \" . sum(@nums) . \"\\n\";",
    ].join("\n"),
  },

  powershell: {
    label: "PowerShell", group: "Scripting",
    monaco: "powershell",
    piston: { language: "powershell", version: "7.1.7" },
    default: [
      "Write-Output \"Hello, World!\"",
      "$nums = 1, 2, 3, 4, 5",
      "$sum = ($nums | Measure-Object -Sum).Sum",
      "Write-Output \"Sum: $sum\"",
    ].join("\n"),
  },

  // Functional
  haskell: {
    label: "Haskell", group: "Functional",
    monaco: "haskell",
    piston: { language: "haskell", version: "9.0.1" },
    default: [
      "main :: IO ()",
      "main = do",
      "    putStrLn \"Hello, World!\"",
      "    let nums = [1,2,3,4,5] :: [Int]",
      "    putStrLn $ \"Sum: \" ++ show (sum nums)",
    ].join("\n"),
  },

  elixir: {
    label: "Elixir", group: "Functional",
    monaco: "elixir",
    piston: { language: "elixir", version: "1.13.3" },
    default: [
      "IO.puts(\"Hello, World!\")",
      "nums = [1, 2, 3, 4, 5]",
      "IO.puts(\"Sum: #{Enum.sum(nums)}\")",
    ].join("\n"),
  },

  clojure: {
    label: "Clojure", group: "Functional",
    monaco: "clojure",
    piston: { language: "clojure", version: "1.10.3" },
    default: [
      "(println \"Hello, World!\")",
      "(def nums [1 2 3 4 5])",
      "(println \"Sum:\" (reduce + nums))",
    ].join("\n"),
  },

  fsharp: {
    label: "F#", group: "Functional",
    monaco: "fsharp",
    piston: { language: "fsharp", version: "5.0.201" },
    default: [
      "printfn \"Hello, World!\"",
      "let nums = [1;2;3;4;5]",
      "printfn \"Sum: %d\" (List.sum nums)",
    ].join("\n"),
  },

  // Data / ML
  r: {
    label: "R", group: "Data / ML",
    monaco: "r",
    piston: { language: "r", version: "4.1.1" },
    default: [
      "cat(\"Hello, World!\\n\")",
      "nums <- c(1, 2, 3, 4, 5)",
      "cat(\"Sum:\", sum(nums), \"\\n\")",
    ].join("\n"),
  },

  julia: {
    label: "Julia", group: "Data / ML",
    monaco: "julia",
    piston: { language: "julia", version: "1.8.5" },
    default: [
      "println(\"Hello, World!\")",
      "nums = [1, 2, 3, 4, 5]",
      "println(\"Sum: \", sum(nums))",
    ].join("\n"),
  },

  // Other
  dart: {
    label: "Dart", group: "Other",
    monaco: "dart",
    piston: { language: "dart", version: "2.19.6" },
    default: [
      "void main() {",
      "  print(\"Hello, World!\");",
      "  var nums = [1, 2, 3, 4, 5];",
      "  print(\"Sum: ${nums.reduce((a, b) => a + b)}\");",
      "}",
    ].join("\n"),
  },

  sqlite3: {
    label: "SQLite", group: "Other",
    monaco: "sql",
    piston: { language: "sqlite3", version: "3.36.0" },
    default: [
      "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, age INTEGER);",
      "INSERT INTO users VALUES (1, 'Alice', 30);",
      "INSERT INTO users VALUES (2, 'Bob', 25);",
      "INSERT INTO users VALUES (3, 'Charlie', 35);",
      "SELECT name, age FROM users ORDER BY age;",
      "SELECT AVG(age) as avg_age FROM users;",
    ].join("\n"),
  },
};


// ==========================================================
// BUILD GROUPED LANGUAGE SELECT
// ==========================================================

function buildLangSelect() {
  const groups = {};
  Object.entries(LANGUAGES).forEach(([key, cfg]) => {
    if (!groups[cfg.group]) groups[cfg.group] = [];
    groups[cfg.group].push({ key, label: cfg.label });
  });
  langSelect.innerHTML = "";
  Object.entries(groups).forEach(([groupName, langs]) => {
    const og = document.createElement("optgroup");
    og.label = groupName;
    langs.forEach(({ key, label }) => {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = label;
      og.appendChild(opt);
    });
    langSelect.appendChild(og);
  });
}


// ==========================================================
// STATE & DOM
// ==========================================================

let monacoEditor = null;
let currentLang  = "javascript";
let isDark       = true;
let isRunning    = false;

const langSelect   = document.getElementById("langSelect");
const runBtn       = document.getElementById("runBtn");
const themeBtn     = document.getElementById("themeBtn");
const themeIcon    = document.getElementById("themeIcon");
const clearBtn     = document.getElementById("clearBtn");
const outputArea   = document.getElementById("outputArea");
const stdinArea    = document.getElementById("stdinArea");
const statusLang   = document.getElementById("statusLang");
const statusCursor = document.getElementById("statusCursor");
const statusMsg    = document.getElementById("statusMsg");
const tabs         = document.querySelectorAll(".tab");
const tabContents  = document.querySelectorAll(".tab-content");
const editorPanel  = document.getElementById("editorPanel");
const bottomPanel  = document.getElementById("bottomPanel");
const resizer      = document.getElementById("resizer");

buildLangSelect();


// ==========================================================
// MONACO EDITOR SETUP
// ==========================================================

require.config({
  paths: { vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs" }
});

require(["vs/editor/editor.main"], function () {
  monacoEditor = monaco.editor.create(document.getElementById("monacoEditor"), {
    value: LANGUAGES[currentLang].default,
    language: LANGUAGES[currentLang].monaco,
    theme: "vs-dark",
    fontSize: 14,
    fontFamily: "'JetBrains Mono', monospace",
    fontLigatures: true,
    lineNumbers: "on",
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: 2,
    smoothScrolling: true,
    cursorBlinking: "smooth",
    cursorSmoothCaretAnimation: "on",
    padding: { top: 10, bottom: 10 },
    scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
  });

  monacoEditor.onDidChangeCursorPosition((e) => {
    statusCursor.textContent = "Ln " + e.position.lineNumber + ", Col " + e.position.column;
  });

  monacoEditor.addCommand(
    monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
    () => runCode()
  );

  setStatus("Ctrl+Enter to run  |  " + Object.keys(LANGUAGES).length + " languages  |  JS runs locally");
});


// ==========================================================
// LANGUAGE SWITCH
// ==========================================================

langSelect.addEventListener("change", () => {
  currentLang = langSelect.value;
  const config = LANGUAGES[currentLang];
  statusLang.textContent = config.label;
  if (monacoEditor) {
    monaco.editor.setModelLanguage(monacoEditor.getModel(), config.monaco);
    monacoEditor.setValue(config.default);
  }
  setStatus("Switched to " + config.label);
});


// ==========================================================
// RUN CODE
// ==========================================================

runBtn.addEventListener("click", runCode);

async function runCode() {
  if (isRunning || !monacoEditor) return;

  const code  = monacoEditor.getValue().trim();
  const stdin = stdinArea.value;
  const lang  = LANGUAGES[currentLang];

  if (!code) {
    showOutput([{ type: "system", text: "Nothing to run. Write some code first!" }]);
    return;
  }

  setRunning(true);
  switchTab("output");

  const startTime = Date.now();
  showOutput([{ type: "system", text: "> Running " + lang.label + "..." }]);

  const pistonPayload = {
    language: lang.piston.language,
    version:  lang.piston.version,
    files: [{ name: "main", content: code }],
    stdin: stdin || "",
  };

  try {
    const data    = await executeCode(currentLang, pistonPayload, code, stdin);
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    const run     = data.run;
    const lines   = [];

    if (run.stdout) {
      run.stdout.split("\n").forEach(line => lines.push({ type: "stdout", text: line }));
    }
    if (run.stderr) {
      run.stderr.split("\n").filter(l => l.trim()).forEach(line => lines.push({ type: "stderr", text: line }));
    }
    if (!run.stdout && !run.stderr) {
      lines.push({ type: "system", text: "(no output)" });
    }

    lines.push({ type: "time", text: "\n  exited with code " + run.code + "  |  " + elapsed + "s" });

    showOutput(lines);
    setStatus(run.code === 0 ? "Done in " + elapsed + "s" : "Exited with code " + run.code);

  } catch (err) {
    showOutput([
      { type: "stderr", text: "All execution servers are currently unreachable." },
      { type: "system", text: err.message },
      { type: "system", text: "Tip: Switch to JavaScript - it runs entirely in your browser with no API needed." },
    ]);
    setStatus("Network error");
  } finally {
    setRunning(false);
  }
}


// ==========================================================
// OUTPUT RENDERER
// ==========================================================

function showOutput(lines) {
  outputArea.innerHTML = "";
  lines.forEach(function(item) {
    var span = document.createElement("span");
    span.classList.add("out-line");
    if (item.type === "stdout")     span.classList.add("out-stdout");
    else if (item.type === "stderr") span.classList.add("out-stderr");
    else if (item.type === "system") span.classList.add("out-system");
    else if (item.type === "time")   span.classList.add("out-time");
    span.textContent = item.text;
    outputArea.appendChild(span);
  });
  outputArea.scrollTop = outputArea.scrollHeight;
}


// ==========================================================
// UI HELPERS
// ==========================================================

clearBtn.addEventListener("click", function() {
  outputArea.innerHTML = "<span class=\"output-placeholder\">Hit Run to see output here...</span>";
  setStatus("Cleared");
});

function setRunning(state) {
  isRunning = state;
  runBtn.classList.toggle("running", state);
  runBtn.disabled = state;
  if (state) {
    runBtn.innerHTML = "<span class=\"spinner\"></span><span>Running...</span>";
  } else {
    runBtn.innerHTML = "<span class=\"run-icon\">&#9654;</span><span>Run</span>";
  }
}

function setStatus(msg) {
  statusMsg.textContent = msg;
  setTimeout(function() {
    if (statusMsg.textContent === msg) statusMsg.textContent = "Ready";
  }, 5000);
}

themeBtn.addEventListener("click", function() {
  isDark = !isDark;
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  themeIcon.textContent = isDark ? "\u2600" : "\u263E";
  if (monacoEditor) monaco.editor.setTheme(isDark ? "vs-dark" : "vs");
});

tabs.forEach(function(tab) {
  tab.addEventListener("click", function() { switchTab(tab.dataset.tab); });
});

function switchTab(name) {
  tabs.forEach(function(t) { t.classList.toggle("active", t.dataset.tab === name); });
  tabContents.forEach(function(c) { c.classList.toggle("active", c.id === "tab-" + name); });
}


// ==========================================================
// DRAG RESIZER
// ==========================================================

var isResizing = false, startY, startEditorH, startBottomH;

resizer.addEventListener("mousedown", function(e) {
  isResizing  = true;
  startY      = e.clientY;
  startEditorH = editorPanel.offsetHeight;
  startBottomH = bottomPanel.offsetHeight;
  document.body.style.cursor     = "ns-resize";
  document.body.style.userSelect = "none";
});

document.addEventListener("mousemove", function(e) {
  if (!isResizing) return;
  var dy = e.clientY - startY;
  editorPanel.style.flex   = "none";
  editorPanel.style.height = Math.max(120, startEditorH + dy) + "px";
  bottomPanel.style.height = Math.max(80,  startBottomH - dy) + "px";
  if (monacoEditor) monacoEditor.layout();
});

document.addEventListener("mouseup", function() {
  if (!isResizing) return;
  isResizing = false;
  document.body.style.cursor     = "";
  document.body.style.userSelect = "";
});