// ============================================================
// sw.js — lets a running program wait for typed input
//
// A program runs in a worker, and input() must hold it still until an answer is
// typed. The only thing that can do that everywhere is a request the worker waits
// for. This file answers that request: it asks the page, and replies when the page
// has the answer. It touches no other request.
// ============================================================

const INPUT_PATH = new URL("__input", self.registration.scope).pathname;

self.addEventListener("install",  () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// After a hard refresh (Ctrl+Shift+R) the page starts without this helper
self.addEventListener("message", (e) => {
  if (e.data === "claim") e.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || url.pathname !== INPUT_PATH) return;
  const id = url.searchParams.get("id");
  e.respondWith(id ? waitForAnswer(id) : new Response("ok"));
});

async function waitForAnswer(id) {
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return new Promise((resolve) => {
    // Browsers stop a helper that waits too long. 204 means "ask me again".
    const timer = setTimeout(() => resolve(new Response(null, { status: 204 })), 20000);
    for (const page of pages) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (e) => { clearTimeout(timer); resolve(new Response(e.data)); };
      page.postMessage({ type: "codedeck:input", id }, [port2]);
    }
  });
}
