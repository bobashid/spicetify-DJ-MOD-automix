// DJ Mix AI: a companion extension for DJ Mix (djmix.js).
//
// DJ Mix knows how to blend; it does not know *what* to blend. This adds the
// missing half: a Surplus Intelligence tool-calling brain that reads the queue,
// asks Spotify's own mixer which pairs can actually be beat-matched, picks three
// next tracks (album art, BPM, key-free but real tempo deltas), and enqueues the
// one you choose — or the top pick when the countdown runs out.
//
// Load alongside djmix.js:
//   spicetify config extensions djmix.js djmix-ai.js
//   spicetify apply
//
// Everything is optional: without an API key the local planner ranks the same
// candidates by recipe quality, so the picks still work offline.

/* global Spicetify */
var djmixAI = (function boot() {
  const S = window.Spicetify;
  if (window.DJAi) return window.DJAi; // installed twice
  const P = S?.Platform;
  const A = P?.PlayerAPI;
  // Extensions load alphabetically, so this one runs *before* djmix.js, and often
  // before the playbar exists. Wait for the pieces we build on, like djmix.js does.
  if (!S?.Playbar?.Button || !S.LocalStorage || !A) {
    boot.waited = (boot.waited || 0) + 1;
    if (boot.waited < 100) setTimeout(boot, 300);
    return { pending: true };
  }

  // ---------------------------------------------------------------- settings

  const KEY = "djmixai:v1";
  const DEFAULTS = {
    enabled: false,
    apiKey: "",
    models: "gpt-6-luna, deepseek-v4.1-flash, glm-5.3-flash",
    baseUrl: "https://api.surplusintelligence.ai/v1",
    expectClean: false,     // tell the model to avoid explicit tracks
    picks: 3,
    lookahead: 45,          // seconds before the end to ask for picks
    window: 20,             // seconds you get to choose before the top pick is queued
    tuneMixer: false,       // let the model adjust DJ Mix's filters
  };
  const loadJSON = (k, f) => {
    try {
      const v = JSON.parse(S.LocalStorage.get(k) || "null");
      return v && typeof v === "object" ? v : f;
    } catch {
      return f;
    }
  };
  const saveJSON = (k, v) => {
    try {
      S.LocalStorage.set(k, JSON.stringify(v));
    } catch {}
  };
  const settings = { ...DEFAULTS, ...loadJSON(KEY, {}) };
  const saveSettings = () => saveJSON(KEY, settings);

  const TOOLS = [
    {
      type: "function",
      function: {
        name: "choose_next_track",
        description:
          "Pick the single best next track from `candidates`. Prefer a pair Spotify can beat-match with the smallest tempo change.",
        parameters: {
          type: "object",
          properties: {
            uri: { type: "string", description: "Exact spotify:track: URI from candidates" },
            reason: { type: "string", description: "One short sentence, DJ voice" },
            runner_up_uris: {
              type: "array",
              items: { type: "string" },
              description: "Up to two backups, best first",
            },
          },
          required: ["uri", "reason"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "tune_mixer",
        description:
          "Optional: loosen or tighten DJ Mix's filters for this handover.",
        parameters: {
          type: "object",
          properties: {
            only_when_beatmatchable: { type: "boolean" },
            max_tempo_pct: { type: "number", description: "0 = any, else 2-8" },
          },
        },
      },
    },
  ];

  const SYSTEM = `You are a veteran club DJ with ten years behind the CDJs, choosing the next record for a continuous mix.
Rules:
1. Pick ONLY from the supplied candidates, by exact uri.
2. "will_beat_mix" means this pair gets a real beat-matched overlap. Prefer those.
   Only a candidate with "next" gets one without being re-queued; picking anything
   else means it is queued and DJ Mix fades into it (still on the beat, just not blended).
3. Keep the tempo change small. Above 3% needs a real reason (big energy lift, key lift, known crowd moment).
4. Never repeat the now-playing track. Never pick a track already queued later in the list.
5. Respect explicit_ok: when false, avoid tracks marked explicit.
6. Call choose_next_track exactly once. Optionally call tune_mixer if the mix needs different limits.`;

  // ---------------------------------------------------------------- helpers

  const log = (...a) => console.log("%c[DJ Mix AI]", "color:#1ed760;font-weight:bold", ...a);
  const note = (t) => {
    try {
      S.showNotification?.(t, false);
    } catch {}
    log(t);
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isTrack = (u) => typeof u === "string" && u.startsWith("spotify:track:");
  const state = () => {
    try {
      return A.getState();
    } catch {
      return null;
    }
  };
  const posOf = (st) =>
    !st ? 0 : st.positionAsOfTimestamp + (st.isPaused ? 0 : (Date.now() - st.timestamp) * (st.speed || 1));
  const artistsOf = (item) =>
    (item?.artists || []).map((a) => a.name).filter(Boolean).join(", ") || item?.metadata?.artist_name || "";
  const imageOf = (item) => {
    const list = item?.images || item?.album?.images || [];
    const pick = list.find((i) => /large|xlarge/i.test(i.label || "")) || list[list.length - 1] || list[0];
    const url = pick?.url || item?.metadata?.image_large_url || item?.metadata?.image_url || "";
    return url.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url;
  };
  const ref = (item) =>
    item && isTrack(item.uri)
      ? {
          uri: item.uri,
          name: item.name || item.metadata?.title || "Unknown song",
          artist: artistsOf(item),
          image: imageOf(item),
          explicit: /true|1/.test(String(item.isExplicit ?? item.metadata?.is_explicit ?? "")),
          duration: item.duration?.milliseconds ?? item.duration ?? 0,
          // DJ Mix only beat-matches context tracks; a user-queued track is faded into.
          provider: item.provider || "",
        }
      : null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Where a uri actually sits right now: the user queue plays before the
   * context (album/playlist) remainder, so only `next` means “this plays next”.
   */
  async function placement(uri) {
    try {
      const q = await A.getQueue();
      const queued = q?.queued || [];
      const nextUp = q?.nextUp || [];
      const qi = queued.findIndex((i) => i?.uri === uri);
      if (qi === 0) return { at: "next", depth: 0 };
      if (qi > 0) return { at: "queued", depth: qi };
      if (!queued.length && nextUp[0]?.uri === uri) return { at: "next", depth: 0 };
      const ni = nextUp.findIndex((i) => i?.uri === uri);
      if (ni >= 0) return { at: "context", depth: queued.length + ni };
      return { at: "absent", depth: -1 };
    } catch {
      return null; // some builds hide the queue entirely
    }
  }

  const whereText = (p) =>
    !p ? "queued" : p.at === "next" ? "up next" : `${p.depth} track${p.depth === 1 ? "" : "s"} out`;

  /**
   * Put the pick in line. Queueing is exposed differently across Spotify builds and
   * a call that resolves is not proof it worked, so every attempt is confirmed
   * against the queue itself before we believe it.
   */
  async function queueTrack(uri) {
    const now = await placement(uri);
    if (now?.at === "next") return { api: "queue", where: "already next" };
    if (now?.at === "queued") return { api: "queue", where: whereText(now) };

    const attempts = [
      ["PlayerAPI.addToQueue", A.addToQueue && (() => A.addToQueue([{ uri }]))],
      ["QueueAPI.addToQueue", P?.QueueAPI?.addToQueue && (() => P.QueueAPI.addToQueue([{ uri }]))],
      ["PlayerAPI.insertIntoQueue", A.insertIntoQueue && (() => A.insertIntoQueue([{ uri }], 0))],
      ["Spicetify.addToQueue", S.addToQueue && (() => S.addToQueue(uri))],
    ].filter(([, fn]) => typeof fn === "function");
    if (!attempts.length) return null;

    // A call that resolves is not proof it worked, so require the queue to move.
    const order = { absent: 0, context: 1, queued: 2, next: 3 };
    const rankOf = (p) => (p ? order[p.at] ?? 0 : 0);

    for (const [name, fn] of attempts) {
      try {
        await fn();
      } catch (e) {
        log(name, "rejected", String(e && e.message ? e.message : e));
        continue;
      }
      let after = await placement(uri);
      if (rankOf(after) <= rankOf(now)) {
        await sleep(400); // give the player a beat to apply it
        after = await placement(uri);
      }
      if (after && rankOf(after) <= rankOf(now)) {
        log(name, "resolved but the queue did not change", uri);
        continue;
      }
      log("queued via", name, uri, whereText(after));
      return { api: name, where: whereText(after) };
    }
    return null;
  }

  /** Upcoming tracks, de-duplicated, minus the one playing. */
  async function pool(st) {
    const current = st?.item?.uri;
    let items = [...(st?.nextItems || [])];
    try {
      const q = await A.getQueue();
      const full = [...(q?.queued || []), ...(q?.nextUp || [])];
      if (full.length > items.length) items = full;
    } catch {}
    const seen = new Set([current]);
    const out = [];
    for (const item of items) {
      const t = ref(item);
      if (!t || seen.has(t.uri)) continue;
      seen.add(t.uri);
      out.push(t);
    }
    // The head of the list is what actually plays next, so it is the only track
    // DJ Mix can beat-match without being re-queued first.
    return out.slice(0, 12).map((t, i) => ({ ...t, next: i === 0 }));
  }

  /** Ask Spotify's own mixer how each pair would actually blend. */
  async function enrich(currentUri, candidates) {
    const get = window.DJMix?.getTransition;
    if (typeof get !== "function") return candidates.map((c) => ({ ...c, canMix: null }));
    const limit = 4;
    const out = new Array(candidates.length);
    let next = 0;
    async function worker() {
      while (next < candidates.length) {
        const i = next++;
        const c = candidates[i];
        try {
          const tr = await Promise.race([
            get(currentUri, c.uri),
            new Promise((r) => setTimeout(() => r(null), 2500)),
          ]);
          const ov = tr?.overlap;
          out[i] = {
            ...c,
            canMix: !!ov && ov.startAMs > 0,
            beatmatched: !!ov?.isBeatmatched,
            tempoPct: ov?.isBeatmatched && ov.speedB ? (ov.speedB - 1) * 100 : null,
            bars: ov?.durationBars || 0,
            overlapS: ov?.durationMs ? ov.durationMs / 1000 : null,
            entryS: ov?.startBMs ? ov.startBMs / 1000 : null,
            bpm: ov?.bpmB || c.bpm || null,
          };
        } catch {
          out[i] = { ...c, canMix: null };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, candidates.length) }, worker));
    return out.filter(Boolean);
  }

  /** Deterministic ranking, used with no key and as the model's safety net. */
  const rank = (list) => [...list].sort((a, b) => score(b) - score(a));
  const signedTempo = (p) => `${p > 0 ? "+" : ""}${p.toFixed(1)}% tempo`;
  const inSession = () => {
    try {
      return !!window.DJMix?.status?.().inSession;
    } catch {
      return false;
    }
  };
  /** DJ Mix rejects a pair over its own tempo limit; a rejected pair is not a beat-match. */
  const mixerAllows = (c) => {
    if (!c.beatmatched) return false;
    let s = null;
    try {
      s = window.DJMix?.settings;
    } catch {}
    if (s && s.maxTempo > 0 && c.tempoPct != null && Math.abs(c.tempoPct) > s.maxTempo) return false;
    return true;
  };
  /** Will this pair really get a beat-matched overlap? Only if it is next, or a session is running. */
  const willBeatMix = (c) => mixerAllows(c) && (!!c.next || inSession());
  function score(c) {
    let s = 0;
    if (willBeatMix(c)) s += 100;
    else if (c.canMix) s += 45;
    if (c.tempoPct != null) s += Math.max(0, 18 - Math.abs(c.tempoPct) * 5);
    s += Math.min(12, (c.bars || 0) / 1.5);
    if (c.entryS != null) s += Math.min(4, c.entryS / 4);
    // Queued tracks lose the beat-match, so they need a much better fit to win.
    if (c.provider === "queue") s -= 15;
    if (settings.expectClean && c.explicit) s -= 60;
    return s;
  }

  function payloadFor(current, cands) {
    return {
      now_playing: {
        name: current.name,
        artist: current.artist,
        bpm: current.bpm || null,
        position_s: Math.round(posOf(state()) / 1000),
        duration_s: Math.round((state()?.duration || 0) / 1000),
      },
      explicit_ok: !settings.expectClean,
      candidates: cands.map((c) => ({
        uri: c.uri,
        name: c.name,
        artist: c.artist,
        explicit: !!c.explicit,
        beatmatched: !!c.beatmatched,
        can_mix: c.canMix === null || c.canMix === undefined ? null : !!c.canMix,
        next: !!c.next,
        will_beat_mix: willBeatMix(c),
        tempo_pct: c.tempoPct == null ? null : +c.tempoPct.toFixed(2),
        overlap_bars: c.bars || 0,
        overlap_s: c.overlapS == null ? null : +c.overlapS.toFixed(1),
        entry_s: c.entryS == null ? null : +c.entryS.toFixed(1),
      })),
    };
  }

  async function callModel(current, cands) {
    const models = String(settings.models || DEFAULTS.models)
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean);
    const body = (model) => ({
      model,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify(payloadFor(current, cands)) },
      ],
      tools: TOOLS,
      tool_choice: "required",
      temperature: 0.35,
      max_tokens: 400,
    });

    for (const model of models) {
      const t0 = Date.now();
      try {
        const resp = await fetch(`${String(settings.baseUrl || DEFAULTS.baseUrl).replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${settings.apiKey}`,
          },
          body: JSON.stringify(body(model)),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const calls = data?.choices?.[0]?.message?.tool_calls || [];
        let pick = null;
        let tune = null;
        for (const call of calls) {
          let args = {};
          try {
            args = JSON.parse(call.function?.arguments || "{}");
          } catch {}
          if (call.function?.name === "choose_next_track") pick = args;
          if (call.function?.name === "tune_mixer") tune = args;
        }
        if (!pick?.uri) throw new Error("no tool call");
        return { pick, tune, model, ms: Date.now() - t0 };
      } catch (e) {
        log("model failed", model, String(e && e.message ? e.message : e));
      }
    }
    return null;
  }

  function applyTune(tune) {
    if (!settings.tuneMixer || !tune) return;
    const set = window.DJMix?.set;
    if (typeof set !== "function") return;
    if (typeof tune.only_when_beatmatchable === "boolean") set("beatOnly", tune.only_when_beatmatchable);
    if (typeof tune.max_tempo_pct === "number" && tune.max_tempo_pct > 0) {
      const allowed = [2, 4, 6, 8];
      const nearest = allowed.reduce((a, b) => (Math.abs(b - tune.max_tempo_pct) < Math.abs(a - tune.max_tempo_pct) ? b : a));
      set("maxTempo", nearest);
    }
  }

  // ------------------------------------------------------------------- state

  let picks = [];              // [{uri,name,artist,image,beatmatched,tempoPct,bars,entryS,reason}]
  let picksFor = "";           // current track uri the picks belong to
  let deadline = 0;
  let model = "local planner";
  let inflight = null;
  let queuedFor = "";          // guard: only auto-queue once per song
  let lastError = "";
  const skipped = new Set();   // uris the user passed on this song

  async function refresh(force) {
    const st = state();
    const current = ref(st?.item);
    if (!current) return [];
    if (!force && inflight) return inflight;
    if (!force && picksFor === current.uri && picks.length) return picks;

    picksFor = current.uri;
    picks = [];
    deadline = 0;
    lastError = "";
    inflight = (async () => {
      const base = await pool(st);
      const candidates = await enrich(current.uri, base);
      if (!candidates.length) {
        lastError = "nothing queued after this song";
        picks = [];
        return picks;
      }
      const ranked = rank(candidates);
      let chosen = ranked;
      let usedModel = null;

      if (settings.apiKey) {
        const res = await callModel(current, ranked);
        if (res) {
          usedModel = res.model;
          applyTune(res.tune);
          const byUri = new Map(ranked.map((c) => [c.uri, c]));
          const head = [];
          const want = [res.pick.uri, ...(res.pick.runner_up_uris || [])];
          for (const uri of want) {
            const c = byUri.get(uri);
            if (c && !head.includes(c)) head.push(c);
          }
          if (!head.length) {
            lastError = "model picked a track outside the candidate list";
            head.push(...ranked);
          }
          if (head.length && res.pick.reason) head[0].reason = res.pick.reason;
          chosen = head.concat(ranked.filter((c) => !head.includes(c)));
        } else {
          lastError = "model unreachable — using the local planner";
        }
      }

      picks = chosen.slice(0, clamp(settings.picks, 1, 5)).map((c) => {
        const wb = willBeatMix(c);
        return {
          ...c,
          willBeatMix: wb,
          reason:
            c.reason ||
            (wb
              ? `beat-matched${c.tempoPct != null ? ` (${signedTempo(c.tempoPct)})` : ""}`
              : c.beatmatched
                ? c.next
                  ? "smooth fade — over DJ Mix's tempo limit"
                  : "queued — smooth fade into it"
                : c.canMix
                  ? "crossfade-ready"
                  : "will fade in"),
        };
      });
      model = usedModel || "local planner";
      deadline = Date.now() + clamp(settings.window, 5, 120) * 1000;
      log("picks", picks.map((p) => `${p.name} [${p.willBeatMix ? "beat" : "fade"}]`), "via", model);
      render();
      return picks;
    })();

    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  async function choose(index) {
    const pick = picks[index];
    if (!pick) return false;
    const res = await queueTrack(pick.uri);
    if (!res) {
      lastError = "could not reach the queue API";
      note("AI DJ: Spotify refused the queue call — update Spicetify and retry.");
      render();
      return false;
    }
    queuedFor = picksFor;
    skipped.clear();
    deadline = 0;
    lastError = "";
    note(`🎧 ${pick.name} · ${res.where} — ${pick.reason}`);
    render();
    return true;
  }

  // -------------------------------------------------------------------- loop

  let lastUri = "";
  function tick() {
    if (!settings.enabled) return;
    const st = state();
    const current = ref(st?.item);
    if (!current || st?.isPaused) return;

    if (current.uri !== lastUri) {
      lastUri = current.uri;
      picks = [];
      picksFor = "";
      deadline = 0;
      queuedFor = "";
      skipped.clear();
      render();
    }

    const remaining = (st.duration || 0) - posOf(st);
    const lead = clamp(settings.lookahead, 10, 300) * 1000;
    if (remaining > lead || remaining < 0) return;
    if (picksFor !== current.uri && !inflight) {
      refresh(false).catch((e) => log("refresh failed", e));
      return;
    }
    if (!picks.length || queuedFor === current.uri) return;
    if (deadline && Date.now() >= deadline) {
      queuedFor = current.uri;   // set first so the countdown cannot fire twice
      choose(0);
    }
  }
  const timer = setInterval(tick, 1500);
  if (timer && timer.unref) timer.unref();

  // --------------------------------------------------------------------- UI

  const CSS = `
  #djmixai-modal{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;
    background:rgba(0,0,0,.6);font-family:SpotifyMixUI,CircularSp,sans-serif;color:#f3f3f4}
  #djmixai-modal .card{width:min(560px,92vw);background:#121214;border:1px solid #2a2a2e;border-radius:14px;
    padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
  #djmixai-modal h2{margin:0 0 2px;font-size:20px;font-weight:800}
  #djmixai-modal .sub{color:#a9a9b0;font-size:12px;margin-bottom:14px}
  #djmixai-modal .pick{display:flex;gap:10px;align-items:center;background:#1a1a1d;border:1px solid #2a2a2e;
    border-radius:10px;padding:8px;margin-bottom:8px;cursor:pointer;text-align:left;width:100%}
  #djmixai-modal .pick:hover{border-color:#1ed760;background:#232326}
  #djmixai-modal .pick img,#djmixai-modal .pick .ph{width:52px;height:52px;border-radius:6px;object-fit:cover;
    background:#2a2a2e;display:flex;align-items:center;justify-content:center;font-size:20px;flex:none}
  #djmixai-modal .pick b{display:block;font-size:13px;line-height:1.25}
  #djmixai-modal .pick small{display:block;color:#a9a9b0;font-size:11px;margin-top:2px}
  #djmixai-modal .pick .tag{margin-left:auto;font-size:10px;letter-spacing:.08em;text-transform:uppercase;
    color:#1ed760;white-space:nowrap;padding-left:8px;text-align:right}
  #djmixai-modal .pick .tag.grey{color:#8b8b93}
  #djmixai-modal .bar{display:flex;gap:8px;align-items:center;margin-top:12px}
  #djmixai-modal input{flex:1;min-width:0;background:#1a1a1d;border:1px solid #2a2a2e;border-radius:8px;
    padding:8px 10px;color:#f3f3f4;font-size:12px}
  #djmixai-modal button{background:#232326;border:1px solid #2a2a2e;border-radius:8px;color:#f3f3f4;
    padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer}
  #djmixai-modal button.primary{background:#1ed760;border-color:#1ed760;color:#06140a}
  #djmixai-modal .foot{color:#8b8b93;font-size:11px;margin-top:10px}
  `;

  function style() {
    if (document.getElementById("djmixai-style")) return;
    const el = document.createElement("style");
    el.id = "djmixai-style";
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  function pickCard(p, i) {
    const art = p.image
      ? `<img src="${p.image}" alt="">`
      : `<div class="ph">♪</div>`;
    const tag = p.willBeatMix
      ? `beat-matched${p.tempoPct != null ? `<br>${p.tempoPct > 0 ? "+" : ""}${p.tempoPct.toFixed(1)}%` : ""}`
      : p.beatmatched
        ? "smooth fade"
        : p.canMix === false
          ? "fade"
          : "mix";
    return `<button class="pick" data-i="${i}">${art}<span><b>${esc(p.name)}</b>
      <small>${esc(p.artist || "")} · ${esc(p.reason || "")}</small></span>
      <span class="tag${p.willBeatMix ? "" : " grey"}">${tag}</span></button>`;
  }
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function bodyHTML() {
    const left = deadline ? Math.max(0, Math.round((deadline - Date.now()) / 1000)) : 0;
    const list = picks.length
      ? picks.map(pickCard).join("")
      : `<div class="pick" style="cursor:default"><div class="ph">…</div><span><b>${
          lastError ? esc(lastError) : "Reading the queue…"
        }</b><small>${settings.enabled ? "the AI picks three next tracks" : "turn AI DJ on to start"}</small></span></div>`;
    return `
      <h2>AI DJ</h2>
      <div class="sub">${
        picks.length
          ? `${esc(model)} · ${left ? `auto-queueing the top pick in ${left}s` : "choose one"}`
          : "picks three next tracks, then DJ Mix blends them"
      }</div>
      ${list}
      <div class="bar">
        <input id="djmixai-key" type="password" placeholder="Surplus API key (optional — leave blank for the local planner)"
          value="${esc(settings.apiKey)}">
        <button id="djmixai-save">Save</button>
        <button id="djmixai-on" class="${settings.enabled ? "primary" : ""}">${settings.enabled ? "On" : "Off"}</button>
      </div>
      <div class="bar">
        <input id="djmixai-models" placeholder="models, best first" value="${esc(settings.models)}">
        <button id="djmixai-refresh">Refresh</button>
      </div>
      <div class="foot">Auto-queue is on the countdown; picking a card queues it immediately. Ctrl+Alt+A reopens this.</div>`;
  }

  function render() {
    const host = document.getElementById("djmixai-body");
    if (!host) {
      // Panel may be open but re-created; fall through to a lightweight refresh.
      return;
    }
    host.innerHTML = bodyHTML();
    wire();
  }

  function wire() {
    const host = document.getElementById("djmixai-body");
    if (!host) return;
    host.querySelectorAll(".pick[data-i]").forEach((el) => {
      el.addEventListener("click", () => {
        choose(+el.dataset.i).then((ok) => {
          if (ok) toast("Queued for the next blend");
        });
      });
    });
    const key = host.querySelector("#djmixai-key");
    const models = host.querySelector("#djmixai-models");
    host.querySelector("#djmixai-save")?.addEventListener("click", () => {
      settings.apiKey = key.value.trim();
      settings.models = models.value.trim() || DEFAULTS.models;
      saveSettings();
      picks = [];
      picksFor = "";
      deadline = 0;
      refresh(true);
      toast("Saved");
    });
    host.querySelector("#djmixai-on")?.addEventListener("click", () => {
      setEnabled(!settings.enabled);
      render();
    });
    host.querySelector("#djmixai-refresh")?.addEventListener("click", () => {
      picks = [];
      picksFor = "";
      deadline = 0;
      refresh(true);
    });
  }

  function toast(text) {
    try {
      S.showNotification?.(text, false);
    } catch {}
  }

  let overlay = null;
  function openPanel() {
    style();
    if (overlay) {
      overlay.remove();
      overlay = null;
      return;
    }
    overlay = document.createElement("div");
    overlay.id = "djmixai-modal";
    overlay.innerHTML = `<div class="card"><div id="djmixai-body"></div></div>`;
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closePanel();
    });
    document.body.appendChild(overlay);
    render();
    if (!picks.length && settings.enabled) refresh(true);
  }
  function closePanel() {
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
  }

  function setEnabled(on) {
    settings.enabled = !!on;
    saveSettings();
    if (on) {
      button.active = true;
      refresh(false).catch(() => {});
      toast("AI DJ on — it picks the next three tracks");
    } else {
      button.active = false;
      picks = [];
      picksFor = "";
      deadline = 0;
      note("AI DJ off");
    }
    render();
  }

  const ICON = `<svg role="img" height="16" width="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5a1 1 0 0 1 1 1v1.1a5.4 5.4 0 0 1 4.4 4.4h1.1a1 1 0 1 1 0 2h-1.1a5.4 5.4 0 0 1-4.4 4.4v1.1a1 1 0 1 1-2 0v-1.1a5.4 5.4 0 0 1-4.4-4.4H1.5a1 1 0 1 1 0-2h1.1A5.4 5.4 0 0 1 7 3.6V2.5a1 1 0 0 1 1-1zm0 4.3a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z"/></svg>`;
  const button = new S.Playbar.Button("AI DJ", ICON, openPanel, false, settings.enabled);

  try {
    S.Mousetrap?.bind?.("ctrl+alt+a", () => openPanel());
  } catch {}

  window.DJAi = {
    get settings() {
      return { ...settings };
    },
    set(key, value) {
      if (!(key in DEFAULTS)) return false;
      settings[key] = value;
      saveSettings();
      if (key === "enabled") setEnabled(value);
      return true;
    },
    get picks() {
      return picks;
    },
    get model() {
      return model;
    },
    get deadline() {
      return deadline;
    },
    get error() {
      return lastError;
    },
    refresh,
    choose,
    openPanel,
    closePanel,
    rank,
    score,
    _payload: payloadFor,
    _html: () => bodyHTML(),
    _placement: placement,
  };

  log(`ready · models: ${settings.models}`);
  return window.DJAi;
})();