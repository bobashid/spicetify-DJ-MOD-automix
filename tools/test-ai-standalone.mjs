// Headless tests for djai.js — the standalone AI DJ. It loads with nothing but Spicetify:
// no djmix.js, no window.DJMix. No browser, no Spotify account, no network:
//   node tools/test-ai-standalone.mjs
//
// The fake player mirrors tools/preview.html's songs and transition recipe so the ranking,
// payload, model, queue, native-blend and hand-back paths are exercised end to end.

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
  images: [{ url: `https://picsum.photos/seed/djai${i}/300/300`, label: "large" }],
}));

function makeEnv({ store = {}, fetchImpl, noEngine = false, pos = 150000, withRanked = false, product = "premium", wide = null, lyricsFor = null, graphql = null } = {}) {
  const ctx = {
    console,
    setTimeout,
    setInterval,
    clearInterval,
    clearTimeout,
    Promise,
    Date,
    Math,
    JSON,
    Blob,
    URL,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
  };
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
    pos,
    paused: false,
    mode: "full", // "full" | "empty"
    order: null, // optional per-test reordering of SONGS
    userQueue: [],
    queueWorks: true,
    insertWorks: true,
    addToQueueCalls: 0,
    transitions: [], // native blends that fired
    seeks: [], // seekTo calls (mix-now jump, handover intro skip)
    playCalls: [], // A.play() calls carrying a skipTo (the hand-back)
    volumeCalls: 0, // the whole point: must stay 0 unless clean mode is on
    volumes: [], // every setVolume() value, in order
    volume: 0.8, // the current player volume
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

  const xfade = { on: false, ms: 12000, sets: [] };
  const setting = (read, write) => ({ getValue: async () => read(), setValue: async (v) => write(v) });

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
    CosmosAsync: {
      get: async (url) => {
        const m = lyricsFor && /color-lyrics\/v2\/track\/([^?]+)/.exec(String(url));
        if (m) {
          const lines = lyricsFor(m[1]);
          return lines ? { lyrics: { syncType: "LINE_SYNCED", lines } } : {};
        }
        return {};
      },
      post: async () => ({}),
    },
    Player: {
      getVolume: () => {
        play.volumeCalls += 1;
        return play.volume;
      },
      setVolume: (v) => {
        play.volumeCalls += 1;
        play.volume = v;
        play.volumes.push(v);
      },
      addEventListener() {},
      removeEventListener() {},
    },
    ...(graphql
      ? {
          GraphQL: {
            Definitions: {
              getTrack: { name: "getTrack", operation: "query" },
              searchModalResults: { name: "searchModalResults", operation: "query" },
            },
            Request: async (def, vars) => {
              const op = def?.name || def?.operationName;
              if (op === "getTrack") {
                const label = (graphql.ratings || {})[vars.uri] || "NONE";
                const nm = (graphql.names || {})[vars.uri] || "";
                return { data: { trackUnion: { name: nm, uri: vars.uri, contentRating: { label } } } };
              }
              if (op === "searchModalResults") {
                const itemsV2 = (graphql.search || []).map((t) => ({
                  item: { __typename: "TrackResponseWrapper", data: t },
                }));
                return { data: { searchV2: { topResultsV2: { itemsV2 } } } };
              }
              return {};
            },
          },
        }
      : {}),
    Platform: {
      History: { push() {} },
      ProductStateAPI: { getValues: async () => ({ type: product, product }) },
      // Spotify-wide discovery. `wide.recommended` mirrors PlaylistAPI.getRecommendedTracks and
      // `wide.liked` mirrors LibraryAPI.getTracks — both carry album.largeImageUrl (no images[]).
      PlaylistAPI: {
        getRecommendedTracks: async () => (wide?.recommended || []).map((t) => ({ ...t, artists: t.artists || [] })),
      },
      LibraryAPI: {
        getTracks: async ({ offset = 0, limit = 20 } = {}) => {
          const all = wide?.liked || [];
          return { items: all.slice(offset, offset + limit), offset, limit, totalLength: all.length };
        },
      },
      SettingsAPI: {
        playback: {
          audioCrossfade: setting(
            () => xfade.on,
            (v) => {
              xfade.on = !!v;
              xfade.sets.push(["on", !!v]);
            },
          ),
          audioCrossfadeMs: setting(
            () => xfade.ms,
            (v) => {
              xfade.ms = Number(v) || 0;
              xfade.sets.push(["ms", Number(v) || 0]);
            },
          ),
        },
      },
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
          if (opts?.skipTo) play.playCalls.push({ ctx: c?.uri, uri: opts.skipTo.uri, seekTo: opts.seekTo });
          const i = order().findIndex((s) => s.uri === (opts?.skipTo?.uri ?? c?.uri));
          if (i >= 0) play.idx = i;
          play.pos = opts?.seekTo || 0;
          play.paused = false;
        },
        pause: async () => (play.paused = true),
        seekTo: async (ms) => {
          play.seeks.push(ms);
          play.pos = ms;
        },
        skipToNext: async () => {
          play.idx = (play.idx + 1) % order().length;
          play.pos = 0;
        },
        skipToPrevious: async () => (play.pos = 0),
        sendSignal: async () => {},
        getEvents: () => ({ emit() {}, on() {}, off() {} }),
      },
      PlaylistMixingAPI: noEngine
        ? {} // a build without the beat-match engine: canBlend must be false
        : {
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
            // Opt-in: the ranked-transition surface, mirroring the real engine's 2/4/8/16-bar
            // candidates whose score falls as the blend gets longer.
            ...(withRanked
              ? {
                  _automixClient: {
                    getComputedTransitions: async ({ trackPairs }) => {
                      const [{ trackAUri: a, trackBUri: b } = {}] = trackPairs || [];
                      const A = SONGS.find((s) => s.uri === a);
                      const B = SONGS.find((s) => s.uri === b);
                      if (!A || !B || A.name.startsWith("Paper")) {
                        return { computedTransitions: [{ rankedTransitions: [], beatmatchOverrideAllowed: false }] };
                      }
                      const beat = Math.abs(A.bpm - B.bpm) < 10;
                      const base = A.duration.milliseconds - 22000;
                      const rankedTransitions = (beat ? [2, 4, 8, 16] : [0]).map((bars) => ({
                        overlap: {
                          startAMs: base,
                          startBMs: 4200,
                          durationMs: Math.round((60000 / A.bpm) * 4 * Math.max(1, bars)),
                          durationBars: bars,
                          isBeatmatched: beat,
                          bpmA: A.bpm,
                          bpmB: B.bpm,
                          speedB: beat ? A.bpm / B.bpm : 1,
                        },
                        computedScore: beat ? 4 - bars / 16 : 1,
                        beatmatchOverrideAllowed: beat,
                        rankedPresets: [
                          { preset: { id: 3, type: 3 }, computedScore: 1 },
                          { preset: { id: 0, type: 0 }, computedScore: 0.5 },
                        ],
                      }));
                      return { computedTransitions: [{ rankedTransitions, beatmatchOverrideAllowed: beat }] };
                    },
                  },
                }
              : {}),
            // The real engine takes over playback and lands on bUri. Mirror that so the
            // landing watcher and the hand-back path can be tested.
            playTransitionPreview: async (_tr, _ctx, _a, b) => {
              play.transitions.push({ from: _a, to: b });
              const i = order().findIndex((s) => s.uri === b);
              if (i >= 0) play.idx = i;
              play.pos = 0;
              play.paused = false;
            },
          },
    },
  };

  const fetchCalls = [];
  ctx.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (!fetchImpl) throw new Error("network disabled in tests");
    return fetchImpl(url, init, fetchCalls.length);
  };

  // Standalone: only djai.js. No djmix.js, no window.DJMix.
  vm.runInContext(read("djai.js"), ctx, { filename: "djai.js" });

  return { ctx, play, notes, store, fetchCalls, DJAi: ctx.DJAi, xfade };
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
// A discovery track in the shape PlaylistAPI.getRecommendedTracks / LibraryAPI.getTracks return:
// no images[] array, just album.largeImageUrl (which ref()/imageOf must fall back to).
const wideTrack = (slug, name, artist) => ({
  uri: `spotify:track:wide${slug}`,
  name,
  artists: [{ name: artist }],
  album: { largeImageUrl: `https://picsum.photos/seed/djai-${slug}/300/300` },
  duration: { milliseconds: 200000 },
});
const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const toolCall = (args, name = "choose_next_track") => ({
  choices: [{ message: { tool_calls: [{ type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ----------------------------------------------------------------------- tests

await test("loads with only Spicetify — no djmix.js, no window.DJMix", () => {
  const env = makeEnv();
  assert.equal(env.ctx.DJMix, undefined, "standalone must not depend on the upstream DJMix");
  assert.ok(env.DJAi, "DJAi missing — extension returned disabled");
  assert.equal(env.DJAi.settings.enabled, false, "should start off");
  assert.equal(env.DJAi.settings.returnToContext, false, "hand-back must be off by default");
  assert.equal(env.DJAi.canBlend, true, "fake build exposes the engine");
});

await test("local planner: three picks, best tempo match first, no API key needed", async () => {
  const env = makeEnv();
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.equal(env.DJAi.model, "local planner");
  assert.equal(env.fetchCalls.length, 0, "made a network call with no key");
  assert.equal(env.play.idx, 0, "picks must not change the track");
  for (const p of picks) {
    assert.ok(p.uri.startsWith("spotify:track:"));
    assert.ok(p.name && p.artist, "pick needs name + artist for the card");
    assert.ok(p.image.startsWith("https://"), "pick needs album art");
    assert.ok(p.reason, "pick needs a reason");
    assert.equal(typeof p.overlapStartMs, "number", "pick must carry the mix point");
    assert.ok(p.overlapStartMs > 0, "the mix point must be a real position");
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
  const payload = env.DJAi._payload({ name: st.item.name, artist: "Neon Avenue", bpm: 122 }, cands);
  assert.equal(payload.now_playing.name, "Midnight Drive");
  assert.equal(typeof payload.explicit_ok, "boolean");
  assert.ok(payload.candidates.length >= 3);
  const c = payload.candidates[0];
  for (const k of ["uri", "name", "artist", "explicit", "beatmatched", "can_mix", "tempo_pct", "overlap_bars", "overlap_s", "entry_s"]) {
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
  const chosenUri = uriOf("Night Swim");
  const env = makeEnv({
    fetchImpl: () => json(toolCall({ uri: chosenUri, reason: "same warm bassline", runner_up_uris: [uriOf("Golden Hour")] })),
  });
  env.DJAi.set("apiKey", "test-key");
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks[0].uri, chosenUri, "model's choice was not honoured");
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
  assert.ok(body.messages[1].content.includes(chosenUri), "payload did not reach the model");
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

await test("a beat-matched pick is promised a blend even when it must be queued", async () => {
  const env = makeEnv();
  const picks = await env.DJAi.refresh(true);
  assert.ok(picks.every((p) => p.beatmatched), "mock pairs all beat-match from Midnight Drive");
  assert.ok(
    picks.every((p) => p.willBlend),
    "standalone blends into any beat-matched pair, not just the one already next",
  );
  assert.ok(picks.some((p) => /beat-matched/.test(p.reason)));
});

await test("respects the tempo limit before promising a blend", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  assert.equal(env.DJAi.picks[0].willBlend, true, "default limit is any tempo");
  env.DJAi.set("maxTempo", 0.5); // every mock pair is more than 0.5% apart
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.ok(
    picks.every((p) => p.willBlend === false),
    "nothing should claim a blend when the tempo change is over the limit",
  );
  assert.ok(
    picks.some((p) => p.beatmatched && /tempo limit|fade in/.test(p.reason)),
    "filtered pairs should say why they are fading",
  );
});

await test("queues the pick and reports where it landed", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  const idx = env.DJAi.picks.findIndex((p) => !p.next);
  assert.ok(idx >= 0, "expected a pick that must be queued");
  const ok = await env.DJAi.choose(idx);
  assert.equal(ok, true);
  assert.equal(env.play.addToQueueCalls, 1);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[idx].uri);
  assert.match(env.notes.at(-1), /up next|already next/);
});

await test("does not queue again when the pick is already next", async () => {
  const env = makeEnv();
  await env.DJAi.refresh(true);
  const idx = env.DJAi.picks.findIndex((p) => p.next);
  assert.ok(idx >= 0, "expected the pool's immediate next track among the picks");
  const calls = env.play.addToQueueCalls;
  assert.equal(await env.DJAi.choose(idx), true);
  assert.equal(env.play.addToQueueCalls, calls, "queued a track that was already next");
});

await test("a queue call that resolves but does nothing is not trusted", async () => {
  const env = makeEnv();
  env.play.queueWorks = false; // addToQueue lies
  await env.DJAi.refresh(true);
  const idx = env.DJAi.picks.findIndex((p) => !p.next);
  assert.ok(idx >= 0, "expected a pick that must be queued");
  assert.equal(await env.DJAi.choose(idx), true);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[idx].uri, "insertIntoQueue fallback did not run");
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

await test("the countdown auto-queues the top pick exactly once when auto-mix is off", async () => {
  const env = makeEnv();
  // Put the one track Spotify has no beat-match for next, so the best pick is
  // further down the queue and the countdown has to queue it.
  const paper = SONGS.find((s) => s.name === "Paper Planes Tonight");
  env.play.order = [SONGS[0], paper, ...SONGS.slice(1).filter((s) => s !== paper)];
  env.DJAi.set("autoMix", false);
  env.DJAi.set("enabled", true);
  env.DJAi.set("window", 5);
  env.DJAi.set("lookahead", 300); // playhead is inside the lookahead window
  await wait(8200);
  assert.equal(env.DJAi.picks[0].next, false, "expected a pick that must be queued");
  assert.equal(env.play.addToQueueCalls, 1, `queued ${env.play.addToQueueCalls} times`);
  assert.equal(env.play.userQueue[0].uri, env.DJAi.picks[0].uri);
  assert.equal(env.DJAi.deadline, 0, "countdown should be consumed");
  env.DJAi.set("enabled", false);
});

await test("a blend lands and keeps playing without a hand-back by default", async () => {
  const env = makeEnv();
  env.play.pos = 191000; // just before the 192000 mix point
  env.DJAi.set("enabled", true);
  env.DJAi.set("lookahead", 300);
  await wait(6500);

  assert.equal(env.play.transitions.length, 1, "the native blend never fired");
  assert.equal(env.play.playCalls.length, 0, "must not replay the context by default");
  // The engine advanced to the pick and left it playing: no revert to the outgoing track.
  assert.equal(env.ctx.Spicetify.Platform.PlayerAPI.getState().item.uri, env.play.transitions[0].to);
  assert.equal(env.play.volumeCalls, 0, "touched the player volume");
  env.DJAi.set("enabled", false);
});

await test("auto-mix fires the native blend at the mix point, lands, and hands back without touching volume", async () => {
  const env = makeEnv();
  // Park the playhead just before the point Spotify wants to mix, so the trigger fires quickly.
  env.play.pos = 191000; // mix point is 214000 - 22000 = 192000 → window [190500, 194500]
  env.DJAi.set("returnToContext", true);
  env.DJAi.set("enabled", true);
  env.DJAi.set("lookahead", 300);
  await wait(6500);

  assert.equal(env.play.transitions.length, 1, "the native blend never fired");
  const landed = env.play.transitions[0].to;
  assert.ok(landed.startsWith("spotify:track:"), "blend target was not a track");

  // The landing watcher restarts the real context at the track that is now playing.
  assert.ok(env.play.playCalls.length >= 1, "returnToContext was never called");
  const handback = env.play.playCalls.at(-1);
  assert.equal(handback.uri, landed, "handed back to the wrong track");
  assert.equal(handback.ctx, "spotify:playlist:mock", "hand-back lost the playlist context");
  assert.ok(typeof handback.seekTo === "number" && handback.seekTo >= 0, "hand-back did not seek");

  // The entire point of the standalone build: no volume calls, ever.
  assert.equal(env.play.volumeCalls, 0, "touched the player volume");
  env.DJAi.set("enabled", false);
});

await test("Blend now jumps to the mix point before firing, not the top of the track", async () => {
  const env = makeEnv(); // playhead parked at 150000, mix point at 192000
  await env.DJAi.refresh(true);
  const pick = env.DJAi.picks[0];
  assert.ok(pick.overlapStartMs > env.play.pos, "pick should have a mix point ahead of the playhead");

  assert.equal(await env.DJAi.mixNow(), true);

  assert.ok(env.play.seeks.length >= 1, "Blend now never sought to the mix point");
  const jump = env.play.seeks[0];
  assert.ok(
    Math.abs(jump - (pick.overlapStartMs - 1500)) < 200,
    `Blend now sought to ${jump}, expected just before ${pick.overlapStartMs}`,
  );
  assert.equal(env.play.transitions.length, 1, "the blend did not fire after the jump");
  assert.equal(env.play.volumeCalls, 0, "touched the player volume");
});

await test("Blend now at the mix point fires without seeking backwards", async () => {
  const env = makeEnv({ pos: 192000 });
  await env.DJAi.refresh(true);
  assert.equal(await env.DJAi.mixNow(), true);
  assert.equal(env.play.seeks.length, 0, "should not seek when already at the mix point");
  assert.equal(env.play.transitions.length, 1, "the blend did not fire");
});

await test("degrades to queueing when the build has no beat-match engine", async () => {
  const env = makeEnv({ noEngine: true });
  assert.equal(env.DJAi.canBlend, false);
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3);
  assert.ok(picks.every((p) => p.willBlend === false), "cannot promise a blend without an engine");
  assert.ok(picks.every((p) => p.canMix === null), "no recipe lookup should be attempted");

  // "Blend now" must not pretend: it never fires a native transition.
  const ok = await env.DJAi.mixNow();
  assert.equal(ok, true, "mixNow should not fail without an engine");
  assert.equal(env.play.transitions.length, 0, "fired a native blend with no engine");
  assert.equal(env.play.idx, 1, "a handover should jump straight into the pick");

  // Choosing a pick that is not already next still queues it.
  await env.DJAi.refresh(true);
  const idx = env.DJAi.picks.findIndex((p) => !p.next);
  assert.ok(idx >= 0, "expected a pick that must be queued");
  assert.equal(await env.DJAi.choose(idx), true);
  assert.equal(env.play.userQueue[0]?.uri, env.DJAi.picks[idx].uri, "should have queued the pick instead");
});

await test("settings and the panel markup", async () => {
  const store = {};
  const a = makeEnv({ store });
  a.DJAi.set("enabled", true);
  a.DJAi.set("window", 45);
  const html = a.DJAi._html();
  assert.ok(html.includes("AI DJ"));
  assert.ok(html.includes("djai-key"), "key field missing from the panel");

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

await test("auto blend length stretches to the longest mix Spotify still rates", () => {
  const env = makeEnv();
  const row = (bars, score, start = 100000) => ({
    overlap: { startAMs: start, startBMs: 4000, durationMs: bars * 1908, durationBars: bars, isBeatmatched: true },
    computedScore: score,
    rankedPresets: [{ preset: { id: 3, type: 3 }, computedScore: 1 }],
  });
  // The engine's real pattern: score falls as the blend lengthens.
  const rows = [row(2, 3.8), row(4, 3.8), row(8, 3.17), row(16, 2.52)];
  const auto = env.DJAi._pickRecipe(rows, 0);
  assert.equal(auto.bars, 16, "Auto should take the 16-bar mix when it still scores well");
  assert.equal(auto.longestBars, 16);
  assert.ok(auto.overlap.startAMs === 100000, "must keep the engine's own mix point");
  assert.equal(auto.preset.type, 3, "must keep the engine's top preset");

  // If the long blend is clearly worse, don't stretch into it.
  const bad = [row(4, 3.8), row(8, 2.0), row(16, 1.2)];
  assert.equal(env.DJAi._pickRecipe(bad, 0).bars, 4, "Auto must reject a poor long blend");
  assert.equal(env.DJAi._pickRecipe(bad, 0).longestBars, 16, "still report the ceiling");
});

await test("pinning a bar count picks that overlap, nearest when absent", () => {
  const env = makeEnv();
  const row = (bars, score) => ({
    overlap: { startAMs: 100000, startBMs: 4000, durationMs: bars * 1908, durationBars: bars, isBeatmatched: true },
    computedScore: score,
    rankedPresets: [{ preset: { id: 3, type: 3 }, computedScore: 1 }],
  });
  const rows = [row(2, 3.8), row(4, 3.7), row(8, 3.1)]; // no 16-bar option
  assert.equal(env.DJAi._pickRecipe(rows, 8).bars, 8);
  assert.equal(env.DJAi._pickRecipe(rows, 16).bars, 8, "fall back to the longest available");
  assert.equal(env.DJAi._pickRecipe(rows, 3).bars, 2, "nearest below");
  assert.equal(env.DJAi._pickRecipe([], 8), null);
});

await test("ranked transitions drive the auto blend and are reported", async () => {
  const env = makeEnv({ withRanked: true });
  env.DJAi.set("mixBars", 0); // Auto
  const picks = await env.DJAi.refresh(true);
  const p = picks.find((x) => x.willBlend);
  assert.ok(p, "expected a blendable pick");
  assert.equal(p.bars, 16, "auto should have chosen the 16-bar ranked transition");
  assert.equal(p.maxBars, 16, "maxBars must report the engine's ceiling for the pair");
  assert.equal(typeof p.mixScore, "number", "mixScore should carry the engine's score");
  assert.ok(p.overlapS > 20, `expected a long blend, got ${p.overlapS}s`);

  // A pinned length must be honoured by the same ranked path.
  env.DJAi.set("mixBars", 4);
  const pinned = await env.DJAi.refresh(true);
  const q = pinned.find((x) => x.willBlend);
  assert.equal(q.bars, 4, "mixBars should pin the ranked overlap");
  assert.equal(q.maxBars, 16, "ceiling is still reported while pinned");
});

await test("mix-first ranking demotes a pair Spotify cannot blend", () => {
  const env = makeEnv();
  const base = { beatmatched: false, tempoPct: null, bars: 8, maxBars: 8, entryS: 4 };
  const canMix = { ...base, canMix: true };
  const noMix = { ...base, canMix: false };
  env.DJAi.set("autoMix", true);
  assert.equal(env.DJAi.score(canMix) - env.DJAi.score(noMix), 75, "auto-mix should penalise a plain handover");
  env.DJAi.set("autoMix", false);
  assert.equal(env.DJAi.score(canMix) - env.DJAi.score(noMix), 45, "without auto-mix, only the mix bonus applies");
  env.DJAi.set("autoMix", true);
});

await test("a free account still blends — automix is not premium-gated here", async () => {
  const env = makeEnv({ product: "free" });
  await wait(20);
  assert.equal(env.DJAi._product(), "free");
  const picks = await env.DJAi.refresh(true);
  assert.ok(picks.every((p) => p.willBlend), "free accounts must still be promised blends");
});

await test("no blend: the handover queues, jumps in and skips the intro", async () => {
  const env = makeEnv();
  const pick = { uri: SONGS[1].uri, name: SONGS[1].name, entryMs: 4200, overlapStartMs: null };
  assert.equal(await env.DJAi._handOver(pick), true);
  assert.equal(env.play.idx, 1, "should have moved to the pick");
  assert.equal(env.play.pos, 4200, "should skip the pick's intro");
  assert.equal(env.play.transitions.length, 0, "a handover is not a native blend");
  assert.equal(env.notes.at(-1), `🎧 ${SONGS[1].name}`);
});

await test("crossfade assist turns Spotify's crossfade on and restores it", async () => {
  const env = makeEnv();
  env.DJAi.set("enabled", true);
  await wait(60);
  assert.equal(env.xfade.on, true, "assist should enable crossfade");
  assert.equal(env.xfade.ms, 6000, "assist should use a short crossfade");

  env.DJAi.set("enabled", false);
  await wait(60);
  assert.equal(env.xfade.on, false, "crossfade should be restored to off");
  assert.equal(env.xfade.ms, 12000, "crossfade length should be restored");
  assert.equal(env.store["djai:xfade"], undefined, "saved state should be cleared");
});

await test("assist leaves an already-on crossfade on when disabled", async () => {
  const env = makeEnv();
  env.xfade.on = true;
  env.DJAi.set("enabled", true);
  await wait(60);
  assert.equal(env.xfade.on, true);
  env.DJAi.set("enabled", false);
  await wait(60);
  assert.equal(env.xfade.on, true, "a crossfade the user already had must survive");
});

await test("recent history keeps just-played tracks out of the pool", async () => {
  // Everything after the now-playing song has already played except Golden Hour.
  const blocked = SONGS.slice(1, 7).map((s) => s.uri); // Glass Hearts .. Night Swim
  const env = makeEnv({ store: { "djai:recent": JSON.stringify(blocked) } });
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 1, `expected only the one un-played track, got ${picks.length}`);
  assert.equal(picks[0].uri, uriOf("Golden Hour"));
  assert.ok(!picks.some((p) => blocked.includes(p.uri)), "a recently played track was re-picked");
});

await test("wide discovery fills picks from Spotify when the queue is short", async () => {
  const wide = {
    recommended: [
      wideTrack("r1", "Comet Tail", "Sable"),
      wideTrack("r2", "Low Tide", "Marlowe"),
      wideTrack("r3", "Static Bloom", "Vesper"),
    ],
  };
  const env = makeEnv({ wide });
  env.play.mode = "empty"; // nothing queued after this song
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 3, `expected 3 discovery picks, got ${picks.length}`);
  assert.ok(picks.every((p) => p.wide), "discovery picks should be flagged wide");
  assert.ok(picks.every((p) => p.image.startsWith("https://")), "album.largeImageUrl should become the art");
});

await test("turn discovery off and it stays queue-only", async () => {
  const wide = { recommended: [wideTrack("r1", "Comet Tail", "Sable")] };
  const env = makeEnv({ wide });
  env.DJAi.set("wideDiscovery", false);
  env.play.mode = "empty";
  const picks = await env.DJAi.refresh(true);
  assert.equal(picks.length, 0, "no queue and discovery off means nothing to pick");
  assert.equal(env.DJAi.error, "nothing queued after this song");
});

await test("no loop: a freshly played track drops out of the next refresh", async () => {
  const env = makeEnv({ withRanked: true });
  const first = await env.DJAi.refresh(true);
  const repeat = first[0]; // the planner's top pick
  env.DJAi.remember(repeat.uri); // simulate it landing and being recorded as played
  const again = await env.DJAi.refresh(true);
  assert.ok(!again.some((p) => p.uri === repeat.uri), "the same song was suggested twice in a row");
  assert.ok(env.DJAi._recent.includes(repeat.uri), "history should contain the played track");
});

await test("the swear matcher ignores look-alike words", () => {
  const env = makeEnv();
  assert.equal(env.DJAi._muteWindows([{ t: 0, e: 1000, w: "first class, pass the bass" }]).length, 0);
  assert.ok(env.DJAi._muteWindows([{ t: 0, e: 1000, w: "what the fuck" }]).length >= 1);
  assert.ok(env.DJAi._muteWindows([{ t: 0, e: 1000, w: "all my bitches" }]).length >= 1);
});

await test("clean mode mutes the swear line and always restores the volume", async () => {
  const cur = SONGS[0];
  const curId = cur.uri.split(":").pop();
  const env = makeEnv({
    lyricsFor: (id) => (id === curId ? [{ startTimeMs: "1000", endTimeMs: "3000", words: "all my bitches" }] : []),
  });
  env.DJAi.set("cleanMode", true);
  const wins = env.DJAi._muteWindows([{ t: 1000, e: 3000, w: "all my bitches" }]);
  assert.equal(wins.length, 1, "the swear line should produce one mute window");
  const mid = Math.round((wins[0].s + wins[0].e) / 2);

  await env.DJAi._censor.tick(); // load the windows for the current track
  assert.ok(env.DJAi._censor.windows().length >= 1, "windows should load for the current track");

  env.play.pos = mid;
  await env.DJAi._censor.tick();
  assert.ok(env.DJAi._censor.muted(), "should be muted during the swear");
  assert.equal(env.play.volume, 0, "volume should be ducked to 0");

  env.play.pos = wins[0].e + 500;
  await env.DJAi._censor.tick();
  assert.equal(env.DJAi._censor.muted(), false, "should unmute after the word");
  assert.equal(env.play.volume, 0.8, "volume should be restored to the saved level");
});

await test("clean mode off leaves the volume untouched", async () => {
  const env = makeEnv({ lyricsFor: () => [{ startTimeMs: "0", endTimeMs: "4000", words: "fuck shit" }] });
  env.play.pos = 1000;
  await env.DJAi._censor.tick();
  assert.equal(env.play.volumeCalls, 0, "no volume calls when clean mode is off");
});

await test("clean mode swaps an explicit pick with no lyrics to a clean release", async () => {
  const graphql = { ratings: {}, names: {}, search: [] };
  const env = makeEnv({ graphql, lyricsFor: () => [] }); // no synced lyrics anywhere
  const first = await env.DJAi.refresh(true);
  const pick = first[0];
  const cleanUri = "spotify:track:clean000000000000000000";
  graphql.names[pick.uri] = pick.name;
  graphql.ratings[pick.uri] = "EXPLICIT";
  graphql.ratings[cleanUri] = "NONE";
  graphql.search = [
    { uri: cleanUri, name: pick.name, artists: { items: [{ profile: { name: pick.artist.split(",")[0] } }] } },
  ];
  env.DJAi.set("cleanMode", true);
  const second = await env.DJAi.refresh(true);
  assert.equal(second[0].uri, cleanUri, "explicit pick with no lyrics should swap to the clean release");
  assert.equal(second[0].cleanSwap, true);
});

await test("mute windows stay inside their line and don't bleed onto neighbours", () => {
  const env = makeEnv();
  // A sung line with a swear, then an instrumental marker (♪) that ends it, then the next sung
  // line. The `♪` line must be kept as the anchor: without it the swear line would stretch all
  // the way to 5000 and the mute would spill across the gap.
  const lines = [
    { t: 0, e: 0, w: "all my bitches" },
    { t: 2000, e: 0, w: "♪" },
    { t: 5000, e: 0, w: "a clean line with no swears" },
  ];
  const wins = env.DJAi._muteWindows(lines);
  assert.equal(wins.length, 1, "expected exactly one mute window");
  assert.ok(wins[0].s >= 0, `window started before the line: ${wins[0].s}`);
  assert.ok(wins[0].e <= 2000, `window bled past the line end into the next line: ${wins[0].e}`);
});

await test("a mute window never covers the clean words around the swear", () => {
  const env = makeEnv();
  // Seven one-syllable words over 900 ms => 900/7 ≈ 128.6 ms each, so "fuck" (index 3) is
  // estimated to occupy [385.7, 514.3]. "then" ends at 385.7 and "and" starts at 514.3, so the
  // window has to sit strictly between them or one of those words gets muted.
  const lines = [
    { t: 0, e: 0, w: "intro and then fuck and then outro" },
    { t: 900, e: 0, w: "and" },
  ];
  const wins = env.DJAi._muteWindows(lines);
  assert.equal(wins.length, 1, "expected one window for the single swear");
  const share = 900 / 7; // one syllable per word
  const swearStart = 3 * share; // "then" ends here
  const swearEnd = 4 * share; // "and" starts here
  assert.ok(wins[0].s >= swearStart - 0.001, `window crept into "then": ${wins[0].s}`);
  assert.ok(wins[0].e <= swearEnd + 0.001, `window crept into "and": ${wins[0].e}`);
});

await test("a clean word between two swears stays audible", () => {
  const env = makeEnv();
  // Three one-syllable words over 300 ms => 100 ms each. "fuck" is [0,100], the clean "and" is
  // [100,200], "shit" is [200,300]. One first-to-last window would swallow "and" entirely.
  const lines = [{ t: 0, e: 0, w: "fuck and shit" }, { t: 300, e: 0, w: "outro" }];
  const wins = env.DJAi._muteWindows(lines);
  assert.equal(wins.length, 2, "each swear run should get its own window");
  assert.ok(wins[0].e <= 100.001, `first window covered "and": ${wins[0].e}`);
  assert.ok(wins[1].s >= 199.999, `second window covered "and": ${wins[1].s}`);
});

await test("the queue is the source — discovery is skipped while the queue can fill the cards", async () => {
  const wide = { recommended: [wideTrack("r1", "Comet Tail", "Sable"), wideTrack("r2", "Low Tide", "Marlowe")] };
  const env = makeEnv({ wide });
  let calls = 0;
  env.ctx.Spicetify.Platform.PlaylistAPI.getRecommendedTracks = async () => {
    calls += 1;
    return wide.recommended;
  };
  // Default queue: seven tracks after the one playing — more than enough for three cards.
  const picks = await env.DJAi.refresh(true);
  assert.equal(calls, 0, "the recommender was consulted even though the queue was full");
  assert.ok(picks.every((p) => p.fromQueue), "a pick did not come from the queue");
  assert.ok(picks.every((p) => !p.wide), "a discovery track leaked into a full queue");
});

await test("insane mixes stretch Auto to the longest blend even when it scores lower", () => {
  const env = makeEnv();
  const row = (bars, score) => ({
    overlap: { startAMs: 100000, startBMs: 4000, durationMs: bars * 1908, durationBars: bars, isBeatmatched: true },
    computedScore: score,
    rankedPresets: [{ preset: { id: 3, type: 3 }, computedScore: 1 }],
  });
  const rows = [row(4, 3.8), row(8, 2.0), row(16, 1.2)];
  assert.equal(env.DJAi._pickRecipe(rows, 0).bars, 4, "normal Auto must reject a poor long blend");
  env.DJAi.set("insane", true);
  const insane = env.DJAi._pickRecipe(rows, 0);
  assert.equal(insane.bars, 16, "insane should take the longest blend regardless of score");
  assert.equal(insane.longestBars, 16);
  assert.equal(env.DJAi._pickRecipe(rows, 8).bars, 8, "insane must not override a pinned blend length");
});

await test("the panel repaints immediately instead of waiting for the network", async () => {
  const env = makeEnv();
  const body = fakeEl();
  env.ctx.document.getElementById = (id) => (id === "djai-body" ? body : null);
  body.innerHTML = "<div>stale</div>";
  const pending = env.DJAi.refresh(true); // do NOT await: the repaint must already have happened
  assert.ok(body.innerHTML.includes("Reading the queue"), `panel still stale: ${body.innerHTML.slice(0, 80)}`);
  await pending;
  assert.ok(!body.innerHTML.includes("stale"), "the stale list survived the refresh");
});

await test("toggles keep their state and repaint after a refresh", async () => {
  const env = makeEnv();
  const body = fakeEl();
  env.ctx.document.getElementById = (id) => (id === "djai-body" ? body : null);
  env.DJAi.set("insane", true);
  env.DJAi.set("wideDiscovery", false);
  await env.DJAi.refresh(true);
  assert.ok(/id="djai-insane"[^>]*checked/.test(body.innerHTML), "insane toggle did not stay on after refresh");
  assert.ok(!/id="djai-wide"[^>]*checked/.test(body.innerHTML), "wide toggle did not stay off after refresh");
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