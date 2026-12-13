// Headless tests for djmix-ai.js, run against the same fake Spicetify that
// tools/preview.html uses. No browser, no Spotify account, no network:
//   node tools/test-ai.mjs
//
// The fake player copies preview.html's songs and transition recipe so the
// ranking, payload, model and queueing paths are exercised end to end.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const read = (f) => fs.readFileSync(path.join(repo, f), "utf8");

// ------------------------------------------------------------------ fake DOM
const fakeStyle = () => ({ setProperty() {}, removeProperty() {} });
function fakeEl() {
  const el = {
    id: "",
    className: "",
    title: "",
    textContent: "",
    innerHTML: "",
    style: fakeStyle(),
    children: [],
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) {
      this.children.push(c);
      return c;
    },
    removeChild() {},
    remove() {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    parentElement: null,
  };
  return el;
}
function fakeDocument() {
  return {
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: fakeEl(),
    createElement: () => fakeEl(),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
}

// --------------------------------------------------------------- fake player
const SONGS = [
  ["Midnight Drive", "Neon Avenue", 214000, 122],
  ["Glass Hearts", "Lumen", 198000, 124],
  ["Afterglow", "Kite Theory", 241000, 120],
  ["Solar Wind", "Odessa Park", 187000, 128],
  ["Paper Planes Tonight", "Mira Vale", 226000, 96],
  ["Echo Chamber", "The Lowlights", 203000, 126],
  ["Night Swim", "Coastal", 232000, 118],
  ["Golden Hour", "Ava Rune", 209000, 123],
].map(([name, artist, dur, bpm], i) => ({
  uri: `spotify:track:${String(i).padStart(22, "x")}`,
  uid: `uid${i}`,
  name,
  provider: "context",
  artists: [{ name: artist }],
  duration: { milliseconds: dur },
  bpm,
  images: [{ url: `https://picsum.photos/seed/djmix${i}/300/300`, label: "large" }],
}));

function makeEnv({ store = {}, fetchImpl } = {}) {
  const ctx = { console, setTimeout, setInterval, clearInterval, clearTimeout, Promise, Date, Math, JSON, Blob, URL };
  ctx.window = ctx;
  ctx.document = fakeDocument();
  ctx.getComputedStyle = () => ({ position: "static" });
  ctx.performance = { now: () => Date.now() };
  ctx.Worker = class {
    constructor() {}
    terminate() {}
  };
  ctx.addEventListener = () => {};
  vm.createContext(ctx);

  const play = {
    idx: 0,
    pos: 150000,
    paused: false,
    mode: "full", // "full" | "empty"
    order: null,  // optional per-test reordering of SONGS
    userQueue: [],
    queueWorks: true,
    insertWorks: true,
    addToQueueCalls: 0,
  };
  const order = () => play.order || SONGS;
  const notes = [];
  const song = () => order()[play.idx];
  const nextUp = () => (play.mode === "empty" ? [] : order().slice(play.idx + 1));
  const state = () => ({
    item: song(),
    nextItems: nextUp(),
    context: { uri: "spotify:playlist:mock" },
    isPaused: play.paused,
    repeat: 0,
    duration: song().duration.milliseconds,
    positionAsOfTimestamp: play.pos,
    timestamp: Date.now(),
    speed: 1,
  });

  ctx.Spicetify = {
    LocalStorage: {
      get: (k) => (k in store ? store[k] : null),
      set: (k, v) => (store[k] = v),
      remove: (k) => delete store[k],
    },
    Playbar: {
      Button: function (a, b, onClick, c, active) {
        this.label = a;
        this.onClick = onClick;
        this.active = active;
      },
    },
    PopupModal: { display() {}, hide() {} },
    showNotification: (t) => notes.push(String(t)),
    Mousetrap: { bind() {} },
    CosmosAsync: { get: async () => ({}), post: async () => ({}) },
    Player: { getVolume: () => 0.8, setVolume() {}, addEventListener() {}, removeEventListener() {} },
    Platform: {
      History: { push() {} },
      ProductStateAPI: { getValues: async () => ({ type: "premium" }) },
      PlayerAPI: {
        getState: state,
        getQueue: async () => ({ queued: [...play.userQueue], nextUp: nextUp() }),
        addToQueue: async (items) => {
          play.addToQueueCalls += 1;
          const uri = items?.[0]?.uri;
          if (play.queueWorks && uri) play.userQueue.push({ uri });
        },
        insertIntoQueue: async (items, at) => {
          const uri = items?.[0]?.uri;
          if (play.insertWorks && uri) play.userQueue.splice(at || 0, 0, { uri });
        },
        play: async (c, _o, opts) => {
          const i = order().findIndex((s) => s.uri === (opts?.skipTo?.uri ?? c?.uri));
          if (i >= 0) play.idx = i;
          play.pos = opts?.seekTo || 0;
          play.paused = false;
        },
        pause: async () => (play.paused = true),
        seekTo: async (ms) => (play.pos = ms),
        skipToNext: async () => {
          play.idx = (play.idx + 1) % order().length;
          play.pos = 0;
        },
        skipToPrevious: async () => (play.pos = 0),
        sendSignal: async () => {},
        getEvents: () => ({ emit() {}, on() {}, off() {} }),
      },
      PlaylistMixingAPI: {
        _transitionAPI: { _previewPlayer: { isTransitionPreviewActive: () => false } },
        isTransitionPreviewActive: () => false,
        cleanupTransitionPreview: async () => {},
        getAutoTransitionForTrackPair: async (a, b) => {
          await new Promise((r) => setTimeout(r, 20));
          const A = SONGS.find((s) => s.uri === a);
          const B = SONGS.find((s) => s.uri === b);
          if (!A || !B || A.name.startsWith("Paper")) return null;
          const beat = Math.abs(A.bpm - B.bpm) < 10;
          const durationMs = beat ? 15000 : 8000;
          return {
            overlap: {
              startAMs: A.duration.milliseconds - 22000,
              startBMs: 4200,
              durationMs,
              durationBars: beat ? 8 : 0,
              isBeatmatched: beat,
              bpmA: A.bpm,
              bpmB: B.bpm,
              speedB: beat ? A.bpm / B.bpm : 1,
            },
          };
        },
        playTransitionPreview: async () => {},
      },
    },
  };

  const fetchCalls = [];
  ctx.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (!fetchImpl) throw new Error("network disabled in tests");
    return fetchImpl(url, init, fetchCalls.length);
  };

  vm.runInContext(read("djmix.js"), ctx, { filename: "djmix.js" });
  vm.runInContext(read("djmix-ai.js"), ctx, { filename: "djmix-ai.js" });

  return { ctx, play, notes, store, fetchCalls, DJAi: ctx.DJAi, DJMix: ctx.DJMix, ext: ctx.djmixAI };
}

// ---------------------------------------------------------------- test runner
let pass = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`ok   ${name}`);
  } catch (e) {
    failures.push([name, e]);
    console.log(`FAIL ${name}\n     ${String(e?.message || e).split("\n")[0]}`);
  }
}
const uriOf = (name) => SONGS.find((s) => s.name === name).uri;
const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const toolCall = (args, name = "choose_next_track") => ({
  choices: [{ message: { tool_calls: [{ type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
});

// ----------------------------------------------------------------------- tests

await test("loads next to djmix.js without touching its globals", () => {
  const env = makeEnv();
  assert.equal(typeof env.DJMix?.getTransition, "function", "upstream DJMix did not load");
  assert.ok(env.DJAi, "DJAi missing — extension returned disabled");
  assert.notEqual(env.ext?.disabled, true);
  assert.equal(env.DJAi.settings.enabled, false, "should start off");
});

await test("local planner: three picks, best tempo match first, no API key needed", async () => {
  const env = makeEnv();
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.equal(env.DJAi.model, "local planner");
  assert.equal(env.fetchCalls.length, 0, "made a network call with no key");
  // Glass Hearts is already next and beat-matches (+25), so it beats a smaller tempo delta.
  assert.equal(picks[0].name, "Glass Hearts", `got ${picks[0].name}`);
  assert.equal(picks[0].next, true);
  assert.equal(picks[0].willBeatMix, true);
  assert.equal(env.play.idx, 0, "picks must not change the track");
  for (const p of picks) {
    assert.ok(p.uri.startsWith("spotify:track:"));
    assert.ok(p.name && p.artist, "pick needs name + artist for the card");
    assert.ok(p.image.startsWith("https://"), "pick needs album art");
    assert.ok(p.reason, "pick needs a reason");
  }
  assert.equal(new Set(picks.map((p) => p.uri)).size, 3, "duplicate picks");
});

await test("ranking rejects the now-playing track and knows what cannot mix", async () => {
  const env = makeEnv();
  const picks = await env.DJAi.refresh(true);
  const uris = picks.map((p) => p.uri);
  assert.ok(!uris.includes(SONGS[0].uri), "picked the song already playing");
  assert.ok(!uris.includes(uriOf("Paper Planes Tonight")), "picked a track Spotify has no recipe for");
  assert.ok(picks.some((p) => p.tempoPct !== null), "expected a real tempo delta");
});

await test("payload given to the model has the shape the prompt describes", async () => {
  const env = makeEnv();
  const st = env.ctx.Spicetify.Platform.PlayerAPI.getState();
  const cands = (await env.DJAi.refresh(true)).map((p) => p);
  const payload = env.DJAi._payload(
    { name: st.item.name, artist: "Neon Avenue", bpm: 122, position: 150, duration: 214 },
    cands,
  );
  assert.equal(payload.now_playing.name, "Midnight Drive");
  assert.equal(typeof payload.explicit_ok, "boolean");
  assert.ok(payload.candidates.length >= 3);
  const c = payload.candidates[0];
  for (const k of ["uri", "name", "artist", "explicit", "beatmatched", "can_mix", "next", "will_beat_mix", "tempo_pct", "overlap_bars", "overlap_s", "entry_s"]) {
    assert.ok(k in c, `candidate missing ${k}`);
  }
});

await test("expectClean pushes explicit tracks down the ranking", () => {
  const env = makeEnv();
  const base = { beatmatched: true, tempoPct: 1, canMix: true, bars: 8, entryS: 4 };
  env.DJAi.set("expectClean", false);
  const clean = env.DJAi.score({ ...base, explicit: false });
  const dirty = env.DJAi.score({ ...base, explicit: true });
  assert.equal(clean, dirty, "explicit should not matter when expectClean is off");
  env.DJAi.set("expectClean", true);
  assert.ok(env.DJAi.score({ ...base, explicit: true }) < env.DJAi.score({ ...base, explicit: false }));
});

await test("model tool call wins, with its reason and the model name reported", async () => {
  const chosen = uriOf("Night Swim");
  const env = makeEnv({
    fetchImpl: () => json(toolCall({ uri: chosen, reason: "same warm bassline", runner_up_uris: [uriOf("Golden Hour")] })),
  });
  env.DJAi.set("apiKey", "test-key");
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks[0].uri, chosen, "model's choice was not honoured");
  assert.equal(picks[0].reason, "same warm bassline");
  assert.equal(picks[1].uri, uriOf("Golden Hour"), "runner-up was not second");
  assert.equal(env.DJAi.model, "gpt-6-luna");
  assert.equal(picks.length, 3);

  const [call] = env.fetchCalls;
  assert.ok(call.url.endsWith("/chat/completions"), call.url);
  assert.equal(call.init.headers.Authorization, "Bearer test-key");
  const body = JSON.parse(call.init.body);
  assert.equal(body.tool_choice, "required");
  assert.equal(body.temperature, 0.35);
  assert.equal(body.tools.length, 2);
  assert.equal(body.messages[0].role, "system");
  assert.ok(body.messages[1].content.includes(chosen), "payload did not reach the model");
});

await test("model chain falls through on HTTP errors", async () => {
  const env = makeEnv({
    fetchImpl: (url, init, n) =>
      n === 1 ? json({ error: "nope" }, 402) : json(toolCall({ uri: uriOf("Night Swim"), reason: "second model answered" })),
  });
  env.DJAi.set("apiKey", "test-key");
  env.DJAi.set("models", "gpt-6-luna, deepseek-v4.1-flash");
  const picks = await env.DJAi.refresh(true);
  assert.equal(env.DJAi.model, "deepseek-v4.1-flash");
  assert.equal(picks[0].reason, "second model answered");
  assert.equal(env.fetchCalls.length, 2);
});

await test("a broken model degrades to the local planner instead of breaking", async () => {
  const env = makeEnv({ fetchImpl: () => json({ choices: [{ message: { content: "I refuse" } }] }) });
  env.DJAi.set("apiKey", "test-key");
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.equal(env.DJAi.model, "local planner");
  assert.match(env.DJAi.error, /unreachable/);
});

await test("a model pick outside the candidate list is rejected", async () => {
  const env = makeEnv({
    fetchImpl: () => json(toolCall({ uri: "spotify:track:notreal", reason: "made it up" })),
  });
  env.DJAi.set("apiKey", "test-key");
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.match(env.DJAi.error, /outside the candidate list/);
  assert.ok(!picks.some((p) => p.uri === "spotify:track:notreal"));
});

await test("only a pick that is already next keeps the beat-match badge", async () => {
  const env = makeEnv();
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks[0].willBeatMix, true, "the next track should beat-match");
  const later = picks.find((p) => !p.next);
  assert.ok(later, "expected a pick that has to be queued");
  assert.equal(later.beatmatched, true, "mock says the pair is beat-matchable");
  assert.equal(later.willBeatMix, false, "but queueing it turns the blend into a fade");
  assert.match(later.reason, /smooth fade/);
});

await test("respects DJ Mix's own tempo limit before promising a beat-match", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  assert.equal(env.DJAi.picks[0].willBeatMix, true, "default limit is any tempo");
  env.DJMix.set("maxTempo", 1); // every mock pair is more than 1% apart
  const picks = await env.DJAi.refresh(true);
  assert.ok(picks.length === 3);
  assert.ok(
    picks.every((p) => p.willBeatMix === false),
    "nothing should claim a beat-match when DJ Mix would refuse the pair",
  );
  assert.ok(
    picks.some((p) => p.beatmatched && /smooth fade|tempo limit/.test(p.reason)),
    "filtered pairs should say why they are fading",
  );
});

await test("queues the pick and reports where it landed", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  const ok = await env.DJAi.choose(1); // not the track that is already next
  assert.equal(ok, true);
  assert.equal(env.play.addToQueueCalls, 1);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[1].uri);
  assert.match(env.notes.at(-1), /up next|already next/);
});

await test("does not queue again when the pick is already next", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  assert.equal(env.DJAi.picks[0].next, true);
  const calls = env.play.addToQueueCalls;
  assert.equal(await env.DJAi.choose(0), true);
  assert.equal(env.play.addToQueueCalls, calls, "queued a track that was already next");
});

await test("a queue call that resolves but does nothing is not trusted", async () => {
  const env = makeEnv();
  env.play.queueWorks = false; // addToQueue lies
  await env.DJAi.refresh(true);
  assert.equal(await env.DJAi.choose(1), true);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[1].uri, "insertIntoQueue fallback did not run");
});

await test("gets by when the build hides the queue entirely", async () => {
  const env = makeEnv();
  env.ctx.Spicetify.Platform.PlayerAPI.getQueue = async () => {
    throw new Error("no queue here");
  };
  await env.DJAi.refresh(true);
  assert.equal(env.DJAi.picks.length, 3);
  assert.equal(await env.DJAi.choose(1), true);
});

await test("refuses to claim success when every queue API is missing", async () => {
  const env = makeEnv();
  const A = env.ctx.Spicetify.Platform.PlayerAPI;
  delete A.addToQueue;
  delete A.insertIntoQueue;
  delete A.getQueue;
  await env.DJAi.refresh(true);
  assert.equal(await env.DJAi.choose(0), false);
  assert.match(env.DJAi.error, /queue API/);
});

await test("the countdown auto-queues the top pick exactly once", async () => {
  const env = makeEnv();
  // Put the one track Spotify has no beat-match for next, so the best pick is
  // further down the queue and the countdown has to queue it.
  const paper = SONGS.find((s) => s.name === "Paper Planes Tonight");
  env.play.order = [SONGS[0], paper, ...SONGS.slice(1).filter((s) => s !== paper)];
  env.DJAi.set("enabled", true);
  env.DJAi.set("window", 5);
  env.DJAi.set("lookahead", 300); // playhead is inside the lookahead window
  await new Promise((r) => setTimeout(r, 9500));
  assert.equal(env.DJAi.picks[0].next, false, "expected a pick that must be queued");
  assert.equal(env.play.addToQueueCalls, 1, `queued ${env.play.addToQueueCalls} times`);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[0].uri);
  assert.equal(env.DJAi.deadline, 0, "countdown should be consumed");
  env.DJAi.set("enabled", false);
});

await test("settings and the panel markup", async () => {
  const store = {};
  const a = makeEnv({ store });
  a.DJAi.set("enabled", true);
  a.DJAi.set("window", 45);
  const html = a.DJAi._html();
  assert.ok(html.includes("AI DJ"));
  assert.ok(html.includes("djmixai-key"), "key field missing from the panel");

  const b = makeEnv({ store }); // fresh load, same local storage
  assert.equal(b.DJAi.settings.enabled, true, "enabled did not persist");
  assert.equal(b.DJAi.settings.window, 45, "window did not persist");
});

await test("pick cards escape titles so a hostile track name cannot inject markup", async () => {
  const env = makeEnv({
    fetchImpl: () => json(toolCall({ uri: SONGS[6].uri, reason: `<img src=x onerror=alert(1)>` })),
  });
  env.DJAi.set("apiKey", "k");
  await env.DJAi.refresh(true);
  const html = env.DJAi._html();
  assert.ok(!html.includes("<img src=x"), "reason was not escaped");
  assert.ok(html.includes("&lt;img src=x"), "expected escaped angle brackets");
});

// ---------------------------------------------------------------------- report
console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const [name, e] of failures) {
    console.log(`\n--- ${name}\n${e?.stack || e}`);
  }
  process.exitCode = 1;
}
setTimeout(() => process.exit(process.exitCode || 0), 50);