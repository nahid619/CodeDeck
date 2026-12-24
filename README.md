# ▶ CodeDeck — JavaScript & Python in the browser

Write and run **JavaScript and Python** without installing anything. All code runs in your own browser; there is no server.

Live: <https://codedeck-phi.vercel.app/>. It also opens beside the coding cards in [DayDeck](https://day-deck.vercel.app/).

---

## ✨ Features

- **Monaco Editor**, the editor of VS Code
- **Run and Stop.** Programs run in the background, so an endless loop never freezes the page
- **Real input.** `input()` in Python and `prompt()` in JavaScript ask in the output and wait for your answer
- **Your code is saved** in the browser while you type, separately for JavaScript and Python
- **Python libraries load by themselves** when you import them: numpy, pandas, matplotlib, scikit-learn, scipy, sympy, requests, sqlite3, beautifulsoup4, seaborn and many more
- **Charts** from matplotlib appear in the Plots tab
- **JavaScript output like Node.js**, including `async`, timers, `fetch` and `console.table`
- **Short error messages** with the right line number
- **Dark and light theme**, and a layout that also fits a phone

| Shortcut | Action |
|---|---|
| `Ctrl+Enter` / `Cmd+Enter` | Run |

---

## Good to know

- **Internet** is needed to load the editor, and Python the first time. After that the browser keeps most of it.
- **Every run starts fresh**: variables from the last run are gone. Files that a Python program writes stay until you refresh the page or press Stop.
- **Saved code stays in this browser.** It does not sync between devices, and clearing the browser's data removes it. Inside DayDeck, the browser keeps a separate storage, so code written there does not show up on the CodeDeck site itself.
- **Not possible in a browser**: programs that open windows or servers (tkinter, turtle, pygame, Flask, sockets) and Node.js modules such as `fs`. Use VS Code for those.
- **Web requests** from Python or `fetch` only work with websites that allow it.

---

## 📁 Files

```
index.html              The page
style.css               Look, dark and light
script.js               Editor, output, saved code, layout
sw.js                   Lets a running program wait for typed input
workers/python.js       Runs Python (Pyodide)
workers/javascript.js   Runs JavaScript
workers/shared.js       Printing and input for both
favicon.svg             Tab icon
update.bat              Windows helper: commit and push
```

No build step and no packages: plain HTML, CSS and JavaScript. Monaco 0.44 and Pyodide 0.25.1 (Python 3.11) come from a CDN.

---

## Opening it from another page

The address can say how to start:

```
https://codedeck-phi.vercel.app/?lang=python&theme=light&card=my-id&title=My%20exercise
```

| Name | Meaning |
|---|---|
| `lang` | `javascript` or `python` |
| `theme` | `dark` or `light` |
| `card` | An id. Each one has its own saved code |
| `title` | Name shown above the editor |

A page that shows CodeDeck in a frame can switch cards without loading it again:

```js
frame.contentWindow.postMessage({ type: "codedeck:open", card, title, lang, theme }, "https://codedeck-phi.vercel.app");
```

---

## 🚀 Run it on your computer

It needs a small web server; opening `index.html` directly does not work, because browsers block background programs there.

```bash
python -m http.server 8080
```

Then open <http://localhost:8080>.

---

## 📄 License

MIT
