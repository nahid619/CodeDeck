// ============================================================
// workers/python.js — runs Python with Pyodide (WebAssembly)
//
// This worker stays alive between runs, because loading Python takes a few
// seconds. Every run still gets fresh variables. Files that a program writes stay
// until the page is refreshed or a program is stopped.
// ============================================================

importScripts("shared.js");

(() => {
  const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.25.1/full/";
  const { send, print, flush, start, ask } = self.CodeDeck;

  let pyodide, python;
  const status = (text) => send({ type: "status", text });

  const loading = (async () => {
    status("Loading Python...");
    importScripts(PYODIDE + "pyodide.js");
    pyodide = await loadPyodide({ indexURL: PYODIDE });

    // Plain bytes, so text appears exactly as printed: no lost spaces or line ends
    const channel = (kind) => {
      const decoder = new TextDecoder();
      return { write(bytes) { print(kind, decoder.decode(bytes, { stream: true })); return bytes.length; } };
    };
    pyodide.setStdout(channel("out"));
    pyodide.setStderr(channel("err"));
    pyodide.setStdin({ stdin: ask });

    pyodide.registerJsModule("_codedeck_js", {
      ask, flush,
      plot: (png) => send({ type: "plot", png }),
    });
    pyodide.FS.writeFile("/lib/python3.11/site-packages/_codedeck.py",       HELPER);
    pyodide.FS.writeFile("/lib/python3.11/site-packages/_codedeck_plots.py", PLOTS);
    python = pyodide.pyimport("_codedeck");
    send({ type: "ready" });
  })();
  loading.catch(() => send({ type: "failed" }));

  // Python prints its own details to the browser console; nobody needs them there
  const quiet = { messageCallback: (m) => { if (/^Loading /.test(m)) status(m + "..."); }, errorCallback() {} };

  /** Load what the program imports: from Pyodide first, then from PyPI. */
  async function loadPackages(code) {
    const names = python.imports(code).toJs();
    if (!names.length) return names;

    await pyodide.loadPackagesFromImports(code, quiet);
    if (names.some(n => ["requests", "urllib", "urllib3"].includes(n))) {
      await pyodide.loadPackage("pyodide-http", quiet);
      python.allow_web();
    }
    const missing = python.missing(names).toJs();
    if (missing.length) {
      await pyodide.loadPackage("micropip", quiet);
      const micropip = pyodide.pyimport("micropip");
      for (const name of missing) {
        status("Installing " + name + "...");
        try { await micropip.install(name); } catch { /* the program then says it is missing */ }
      }
    }
    return names;
  }

  self.onmessage = async ({ data }) => {
    try { await loading; } catch { return; } // "failed" was already sent
    start(data.input);
    try {
      let names = [];
      try { names = await loadPackages(data.code); }
      catch { print("note", "A library could not be downloaded. Check the internet connection.\n"); }

      send({ type: "start" });
      const exitCode = await python.run(data.code);
      const hint = exitCode ? python.hint(names) : "";
      flush();
      send({ type: "done", exitCode, hint });
    } catch (e) {
      // Python itself broke down, for example out of memory. Only a restart helps.
      flush();
      send({ type: "done", exitCode: 1, hint: "", broken: String(e.message || e).split("\n")[0] });
    }
  };

  // ── The Python side ───────────────────────────────────────
  const HELPER = String.raw`
import ast, builtins, importlib.util, inspect, io, linecache, os, sys, time, traceback, types
import _codedeck_js as js

FILE = "main.py"
os.environ["MPLBACKEND"] = "module://_codedeck_plots"

def _screen(fd):
    # Without a buffer: everything shows up at once and in the right order
    return io.TextIOWrapper(io.FileIO(fd, "w", closefd=False), encoding="utf-8", errors="replace", write_through=True)


# ── Replacements for functions that behave differently in a browser ──

def _input(prompt=""):
    sys.stdout.write(str(prompt))
    line = js.ask()
    if line is None:
        raise EOFError("The program asks for input. Type the answers in the Input tab, one per line, and run it again.")
    return line

def _exit(code=None):
    # Python's own exit() also closes the input, which would break the next run
    raise SystemExit(code)

_real_sleep = time.sleep
def _sleep(seconds):
    js.flush()  # show what was printed before the pause
    _real_sleep(seconds)

builtins.input = _input
builtins.exit = builtins.quit = _exit
time.sleep = _sleep


# ── Libraries ──

def imports(code):
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return []
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(a.name.split(".")[0] for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            names.add(node.module.split(".")[0])
    return sorted(names)

def missing(names):
    def known(name):
        try:
            return name in sys.modules or importlib.util.find_spec(name) is not None
        except (ImportError, ValueError):
            return True
    return [n for n in names if n not in NEEDS_COMPUTER and n not in sys.stdlib_module_names and not known(n)]

def allow_web():
    import pyodide_http
    pyodide_http.patch_all()

# These open windows or servers, which a browser does not allow
NEEDS_COMPUTER = {"tkinter", "customtkinter", "turtle", "pygame", "flask", "django", "fastapi", "uvicorn",
                  "streamlit", "socket", "socketserver", "multiprocessing", "subprocess", "selenium", "pyautogui"}

def hint(names):
    blocked = [n for n in names if n in NEEDS_COMPUTER]
    if blocked:
        return ", ".join(blocked) + " does not work inside a browser. Run this program on your computer, for example with VS Code."
    if "requests" in names or "urllib" in names:
        return "If this was a connection error: many websites do not allow requests from a browser. The same code can work on your computer."
    return ""


# ── Running a program ──

class _AwaitRun(ast.NodeTransformer):
    """The browser already runs an event loop, so asyncio.run(x) becomes "await x".
    Only outside functions, where await is allowed."""
    def visit_FunctionDef(self, node): return node
    visit_AsyncFunctionDef = visit_ClassDef = visit_Lambda = visit_FunctionDef

    def visit_Call(self, node):
        self.generic_visit(node)
        f = node.func
        if (isinstance(f, ast.Attribute) and f.attr == "run" and isinstance(f.value, ast.Name)
                and f.value.id == "asyncio" and len(node.args) == 1):
            return ast.copy_location(ast.Await(node.args[0]), node)
        return node

def _show_error(e):
    # Start at the program's own code. What comes before is this file.
    tb = e.__traceback__
    while tb and tb.tb_frame.f_code.co_filename != FILE:
        tb = tb.tb_next
    sys.stderr.write("".join(traceback.format_exception(type(e), e, tb)))

async def run(code):
    sys.stdout = sys.__stdout__ = _screen(1)
    sys.stderr = sys.__stderr__ = _screen(2)
    main = types.ModuleType("__main__")  # fresh variables for every run
    main.__file__ = FILE
    sys.modules["__main__"] = main
    linecache.cache[FILE] = (len(code), None, [line + "\n" for line in code.split("\n")], FILE)

    exit_code = 0
    try:
        tree = ast.fix_missing_locations(_AwaitRun().visit(ast.parse(code, FILE)))
        program = compile(tree, FILE, "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)
        if program.co_flags & inspect.CO_COROUTINE:
            await eval(program, main.__dict__)
        else:
            exec(program, main.__dict__)
    except SystemExit as e:
        if isinstance(e.code, int):
            exit_code = e.code
        elif e.code is not None:
            print(e.code, file=sys.stderr)
            exit_code = 1
    except BaseException as e:
        _show_error(e)
        exit_code = 1

    # Charts that were drawn without plt.show()
    if "matplotlib.pyplot" in sys.modules:
        try:
            sys.modules["matplotlib.pyplot"].show()
        except Exception as e:
            _show_error(e)
            exit_code = exit_code or 1
    return exit_code
`;

  // matplotlib loads this by itself (see MPLBACKEND) and calls show()
  const PLOTS = String.raw`
import base64, io
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase as FigureManager
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas
import _codedeck_js as js

def show(*args, **kwargs):
    managers = Gcf.get_all_fig_managers()
    try:
        for manager in managers:
            png = io.BytesIO()
            manager.canvas.figure.savefig(png, format="png", bbox_inches="tight", dpi=100)
            js.plot(base64.b64encode(png.getvalue()).decode())
    finally:
        Gcf.destroy_all()  # the next chart starts empty
`;
})();
