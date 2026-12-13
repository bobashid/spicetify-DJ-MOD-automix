// Minimal CDP helper: node tools/_cdp.mjs "<js expression>" [timeoutMs]
// Connects to the Spotify page target and evals the expression, printing the JSON result.
// Returns an object so a bare-valued expression (e.g. location.reload()) still reports.
const expr = process.argv[2];
const timeoutMs = Number(process.argv[3] || 30000);

const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const page = targets.find((t) => t.type === "page" && /xpui\.app\.spotify\.com/.test(t.url));
if (!page) {
  console.log(JSON.stringify({ error: "no spotify page target" }));
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params) =>
  new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

const timer = setTimeout(() => {
  console.log(JSON.stringify({ error: "timeout", after: timeoutMs }));
  try { ws.close(); } catch {}
  process.exit(1);
}, timeoutMs);

ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id).resolve(msg);
    pending.delete(msg.id);
  }
});

await new Promise((r) => ws.addEventListener("open", r));

const res = await send("Runtime.evaluate", {
  expression: `(async () => { try { return await (${expr}); } catch (e) { return { error: String(e) }; } })()`,
  awaitPromise: true,
  returnByValue: true,
});
const out = res.result?.result?.value ?? res.result?.exceptionDetails ?? res;
console.log(JSON.stringify(out));
clearTimeout(timer);
try { ws.close(); } catch {}
process.exit(0);
