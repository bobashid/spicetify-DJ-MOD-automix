// NAME: AI DJ
// DESCRIPTION: Standalone AI DJ. Reads the queue, asks Spotify's own beat-match engine how
//              each pair would blend, picks the next track (with art and a reason), and fires
//              Spotify's native transition into it. It never touches the volume, so it cannot
//              leave your player quiet the way the crossfade engine can.
// VERSION: 1.1.0
//
// Standalone: no other extension is required. If this Spotify build has no beat-match engine
// it still works as an AI queue picker; it just won't blend.
//
// Settings live in localStorage under "djai:v1". Without an API key a local planner ranks the
// candidates, so the picks work offline.

/* global Spicetify */
var djai = (function boot() {
  const S = window.Spicetify;
  if (window.DJAi) return window.DJAi; // installed twice
  const P = S?.Platform;
  const A = P?.PlayerAPI;
  // Extensions load alphabetically and early; wait for the pieces this builds on.
  if (!S?.Playbar?.Button || !S.LocalStorage || !A) {
    boot.waited = (boot.waited || 0) + 1;
    if (boot.waited < 100) setTimeout(boot, 300);
    return { pending: true };
  }

  const VERSION = "1.1.0";
  const M = P?.PlaylistMixingAPI;
  const previewPlayer = M?._transitionAPI?._previewPlayer;
  const canBlend =
    typeof M?.getAutoTransitionForTrackPair === "function" &&
    typeof M?.playTransitionPreview === "function" &&
    !!previewPlayer;
  // Undocumented: the automix client ranks several transitions per pair, including longer
  // 8- and 16-bar blends (up to getMaxTransitionLength() ~35s). We use it to pick a real,
  // sustained DJ mix instead of the engine's default 4-bar handover when we can.
  const mixClient = M?._automixClient;
  const canRank = typeof mixClient?.getComputedTransitions === "function";

  // ---------------------------------------------------------------- settings

  const KEY = "djai:v1";
  const DEFAULTS = {
    enabled: false,
    apiKey: "",
    models: "gpt-6-luna, deepseek-v4.1-flash, glm-5.3-flash",
    baseUrl: "https://api.surplusintelligence.ai/v1",
    expectClean: false, // tell the model to avoid explicit tracks
    picks: 3,
    lookahead: 45, // seconds before the end to ask for picks
    window: 20, // seconds you get to choose before the top pick is used
    autoMix: true, // fire Spotify's native blend into the pick
    mixBars: 0, // target blend length in bars (0 = Auto: longest blend Spotify still rates highly)
    insane: false, // stretch every handover to the longest blend Spotify will render, not the top-scored one
    maxTempo: 0, // 0 = any tempo change; else reject pairs over this %
    returnToContext: false, // leave Spotify in automix mode after a blend (hand-back is unreliable)
    xfadeAssist: true, // when there is no blend, turn on Spotify's own crossfade for a soft handover
    tightHandover: true, // when there is no blend, jump in at the entry point instead of waiting out the song
    wideDiscovery: true, // beyond the queue, draw from Spotify's recommender and liked songs
    cleanMode: false, // mute swears using synced lyrics; fall back to a clean release when untimed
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

  // ---------------------------------------------------------------- helpers

  const log = (...a) => console.log("%c[AI DJ]", "color:#1ed760;font-weight:bold", ...a);
  const note = (t) => {
    try {
      if (settings.notify !== false) S.showNotification?.(t, false);
    } catch {}
    log(t);
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isTrack = (u) => typeof u === "string" && u.startsWith("spotify:track:");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------- account type + crossfade
  // Blending is Spotify's own automix engine and it is not Premium-gated in this build, but
  // Spotify's crossfade is what makes a handover soft when no transition exists. Both are
  // engine-side, so neither touches the volume.

  let productType = "";
  async function refreshProduct() {
    try {
      const v = await P?.ProductStateAPI?.getValues?.();
      productType = String(v?.product || "");
    } catch {}
  }

  const playbackSettings = P?.SettingsAPI?.playback;
  const XFADE_KEY = "djai:xfade";
  async function xfadeGet() {
    try {
      return {
        on: !!(await playbackSettings.audioCrossfade.getValue()),
        ms: Number(await playbackSettings.audioCrossfadeMs.getValue()) || 0,
      };
    } catch {
      return null;
    }
  }
  async function xfadeSet(on, ms) {
    try {
      await playbackSettings.audioCrossfade.setValue(!!on);
      if (ms) await playbackSettings.audioCrossfadeMs.setValue(ms);
    } catch (e) {
      log("crossfade set failed", e);
    }
  }
  /** Turn Spotify's crossfade on for the assist, remembering what it was. */
  async function assistOn() {
    if (!settings.xfadeAssist || !playbackSettings || S.LocalStorage.get(XFADE_KEY)) return;
    try {
      const prev = await xfadeGet();
      if (!prev) return;
      S.LocalStorage.set(XFADE_KEY, JSON.stringify(prev));
      if (!prev.on) await xfadeSet(true, 6000);
    } catch {}
  }
  /** Put the crossfade back the way it was before the assist. */
  async function assistOff() {
    const raw = S.LocalStorage.get(XFADE_KEY);
    if (!raw) return;
    S.LocalStorage.remove(XFADE_KEY);
    try {
      const p = JSON.parse(raw);
      if (p && !p.on) await xfadeSet(false, p.ms);
    } catch {}
  }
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
    const url =
      pick?.url ||
      item?.album?.largeImageUrl ||
      item?.album?.imageUrl ||
      item?.metadata?.image_large_url ||
      item?.metadata?.image_url ||
      "";
    return url.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url;
  };
  const ref = (item) =>
    item && isTrack(item.uri)
      ? {
          uri: item.uri,
          uid: item.uid || "",
          name: item.name || item.metadata?.title || "Unknown song",
          artist: artistsOf(item),
          image: imageOf(item),
          explicit: /true|1/.test(String(item.isExplicit ?? item.metadata?.is_explicit ?? "")),
          provider: item.provider || "",
        }
      : null;

  // ---------------------------------------------------------------- recent history
  // A picker that only looks forward loops: the same best-scoring track wins again as soon as
  // the song changes. Remember what has played and keep it out of the pool for a while.
  const RECENT_KEY = "djai:recent";
  const RECENT_MAX = 24; // remembered uris...
  const RECENT_SKIP = 12; // ...and how many of the newest to keep out of the pool
  let recent = (() => {
    try {
      const v = JSON.parse(S.LocalStorage.get(RECENT_KEY) || "[]");
      return Array.isArray(v) ? v.filter(isTrack) : [];
    } catch {
      return [];
    }
  })();
  function remember(uri) {
    if (!isTrack(uri) || recent[0] === uri) return;
    recent = [uri, ...recent.filter((u) => u !== uri)].slice(0, RECENT_MAX);
    try {
      S.LocalStorage.set(RECENT_KEY, JSON.stringify(recent));
    } catch {}
  }

  // ------------------------------------------------------------------- clean mode
  // Censor swears by ducking the volume during the exact words, timed from Spotify's own
  // synced lyrics. When a track has no synced lyrics, the AI's top pick falls back to a clean
  // (non-explicit) release. This is the ONLY code path that touches the volume: it is opt-in,
  // it never runs while the feature is off, and it always puts the slider back where it found it.

  const LYRICS_URL = "https://spclient.wg.spotify.com/color-lyrics/v2/track/";
  // Common swears and slurs, tolerant of stretched spellings and suffixes (fuckin', bitches, sh1t).
  // Anchored on word boundaries so "class", "pass", "bass" and "cocktail" don't trip it.
  const SWEAR_RE =
    /\b(f+u+c+k(?:s|ed|ing|er|ers|in'?|y)?|sh[i1]+t+(?:s|ty|tin'?)?|b[i1]+tch(?:es|ing|in'?|y)?|a+s+s(?:hole|es|ed)?|d[i1]+ck(?:s|head)?|c+o+c+k(?:s)?|p+u+s+s+y|s+l+u+t(?:s|ty)?|wh[o0]+re(?:s)?|c+u+n+t(?:s)?|n[i1]+gg(?:a|er|ers|as|az)?|moth?erf+u+c+k(?:er|ers|in'?)?|d[a@]+mn(?:ed|it)?)\b/i;

  const lyricsCache = new Map(); // uri -> Promise<lines|null>
  const cleanCache = new Map(); // uri -> Promise<{uri,name}|null>
  const trackId = (uri) => (isTrack(uri) ? uri.split(":").pop() : null);

  function fetchLyrics(uri) {
    const id = trackId(uri);
    if (!id || typeof S?.CosmosAsync?.get !== "function") return Promise.resolve(null);
    if (lyricsCache.has(uri)) return lyricsCache.get(uri);
    const p = Promise.race([
      Promise.resolve()
        .then(() => S.CosmosAsync.get(`${LYRICS_URL}${id}?format=json&vocalRemoval=false&market=from_token`))
        .then((r) => {
          const lyr = r?.lyrics;
          if (!lyr || !Array.isArray(lyr.lines)) return null;
          if (lyr.syncType && lyr.syncType !== "LINE_SYNCED") return null; // no timings → can't mute
          // Keep instrumental / symbol lines (♪) as well: they mark where the previous sung line
          // ends, so a short line isn't stretched across a long gap and over-muted into its
          // neighbours. They simply never produce a swear window themselves.
          return lyr.lines.map((l) => ({
            t: Number(l.startTimeMs) || 0,
            e: Number(l.endTimeMs) || 0,
            w: String(l.words || ""),
          }));
        })
        .catch(() => null),
      sleep(4000).then(() => null),
    ]);
    lyricsCache.set(uri, p);
    if (lyricsCache.size > 40) lyricsCache.delete(lyricsCache.keys().next().value);
    return p;
  }

  // Word-level mute windows from line-synced lyrics. Each line's duration is shared across its
  // words by syllable count (a closer proxy for sung length than characters).
  //
  // Word onsets here are only estimates, so two rules keep a mute from stealing a neighbour:
  //  - a run of adjacent swears becomes one span, so clean words *between* two swears stay audible
  //    instead of being swallowed by a single first-word-to-last-word window;
  //  - each span is pulled inward by a few ms rather than padded outward; padding outward is
  //    exactly what clips the word before and after it, and 30 ms off the swear is inaudible.
  function muteWindows(lines) {
    const syl = (s) => Math.max(1, (String(s).toLowerCase().match(/[aeiouy]+/g) || []).length);
    const raw = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const w = String(line.w || "");
      if (!w || !SWEAR_RE.test(w)) continue;
      const start = line.t;
      const nextStart = lines[i + 1]?.t;
      const end = line.e > start ? line.e : nextStart > start ? nextStart : start + 2500;
      if (!(end > start)) continue;
      const words = w.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const total = words.reduce((n, x) => n + syl(x), 0) || words.length;
      const dur = end - start;
      let cursor = start;
      let runLo = null; // start of the current adjacent run of swears
      let runHi = null; // end of the last swear in that run
      const spans = [];
      for (const word of words) {
        const share = (syl(word) / total) * dur;
        if (SWEAR_RE.test(word)) {
          if (runLo === null) runLo = cursor;
          runHi = cursor + share;
        } else if (runLo !== null) {
          spans.push([runLo, runHi]);
          runLo = runHi = null;
        }
        cursor += share;
      }
      if (runLo !== null) spans.push([runLo, runHi]);
      for (const [lo, hi] of spans) {
        // Trim each edge inward, never outward. The guard keeps a very short swear from collapsing.
        const inset = hi - lo > 120 ? 30 : 0;
        const s = Math.max(start, lo + inset);
        const e = Math.min(end, hi - inset);
        if (e > s) raw.push({ s, e });
      }
    }
    raw.sort((a, b) => a.s - b.s);
    const merged = [];
    for (const w of raw) {
      const last = merged[merged.length - 1];
      if (last && w.s <= last.e) last.e = Math.max(last.e, w.e);
      else merged.push({ ...w });
    }
    return merged;
  }

  const VOL_GUARD = "djai:ducked"; // survives a crash so we never come back to a muted player
  const cens = { uri: "", windows: [], muted: false, saved: 0.8 };
  const userVolume = () => {
    try {
      const v = S?.Player?.getVolume?.();
      return typeof v === "number" ? v : null;
    } catch {
      return null;
    }
  };
  const setVolume = (v) => {
    try {
      S?.Player?.setVolume?.(v);
    } catch {}
  };
  function duck() {
    if (cens.muted) return;
    const v = userVolume();
    cens.saved = v == null ? cens.saved : v;
    try {
      S.LocalStorage.set(VOL_GUARD, String(cens.saved));
    } catch {}
    setVolume(0);
    cens.muted = true;
  }
  function restoreVolume() {
    if (!cens.muted) return;
    cens.muted = false;
    setVolume(cens.saved);
    try {
      S.LocalStorage.remove(VOL_GUARD);
    } catch {}
  }
  // If a previous session died mid-censor, put the volume back before doing anything else.
  (() => {
    try {
      const g = S.LocalStorage.get(VOL_GUARD);
      if (g != null) {
        const v = Number(g);
        if (Number.isFinite(v) && v > 0) setVolume(v);
        S.LocalStorage.remove(VOL_GUARD);
      }
    } catch {}
  })();

  async function censorTick() {
    try {
      if (!settings.cleanMode) {
        restoreVolume();
        return;
      }
      const st = state();
      const uri = st?.item?.uri;
      if (!uri) {
        restoreVolume();
        return;
      }
      if (uri !== cens.uri) {
        restoreVolume();
        cens.uri = uri;
        cens.windows = [];
        const lines = await fetchLyrics(uri);
        if (cens.uri === uri) cens.windows = lines ? muteWindows(lines) : [];
      }
      if (st.isPaused || !cens.windows.length) {
        restoreVolume();
        return;
      }
      const ms = posOf(st);
      if (cens.windows.some((w) => ms >= w.s && ms <= w.e)) duck();
      else restoreVolume();
    } catch {
      restoreVolume();
    }
  }

  // A clean (non-explicit) release of the same song, or null. Used when lyrics can't be timed.
  async function trackRating(uri) {
    try {
      const G = S?.GraphQL;
      if (!G?.Request || !G.Definitions?.getTrack || !isTrack(uri)) return null;
      const r = await G.Request(G.Definitions.getTrack, { uri });
      const t = r?.data?.trackUnion || r?.data?.track;
      if (!t) return null;
      const label = t.contentRating?.label || (t.contentRatingV2?.labels || [])[0] || "";
      return { explicit: /explicit/i.test(label), name: t.name };
    } catch {
      return null;
    }
  }

  async function findCleanVersion(uri, name, artist) {
    if (!isTrack(uri)) return null;
    if (cleanCache.has(uri)) return cleanCache.get(uri);
    const p = (async () => {
      try {
        const meta = await trackRating(uri);
        if (!meta || meta.explicit !== true) return null; // already clean, or unknown → leave it
        const G = S?.GraphQL;
        if (!G?.Request || !G.Definitions?.searchModalResults) return null;
        const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const target = norm(name);
        const priArt = norm((artist || "").split(",")[0]);
        const q = [name, (artist || "").split(",")[0]].filter(Boolean).join(" ");
        const res = await G.Request(G.Definitions.searchModalResults, {
          searchTerm: q,
          offset: 0,
          limit: 20,
          numberOfTopResults: 15,
          includeAudiobooks: false,
          includePreReleases: false,
          includeArtistHasConcertsField: false,
          includeLocalConcertsField: false,
          includeAuthors: false,
          includeEpisodeContentRatingsV2: false,
        });
        const items = res?.data?.searchV2?.topResultsV2?.itemsV2 || [];
        const cands = items
          .map((x) => x?.item)
          .filter((it) => it?.__typename === "TrackResponseWrapper")
          .map((it) => it.data)
          .filter((d) => {
            if (!d?.uri || d.uri === uri) return false;
            const n = norm(d.name);
            if (!(n === target || (target && n.includes(target)))) return false;
            const arts = (d.artists?.items || []).map((a) => norm(a.profile?.name));
            if (priArt && arts.length && !arts.some((a) => a.includes(priArt) || priArt.includes(a))) return false;
            return true;
          });
        for (const d of cands.slice(0, 6)) {
          const r = await trackRating(d.uri);
          if (r && r.explicit === false) return { uri: d.uri, name: d.name || name };
        }
        return null;
      } catch (e) {
        log("clean lookup failed", String(e && e.message ? e.message : e));
        return null;
      }
    })();
    cleanCache.set(uri, p);
    if (cleanCache.size > 60) cleanCache.delete(cleanCache.keys().next().value);
    return p;
  }

  // ------------------------------------------------------- Spotify's own engine

  const previewActive = () => {
    try {
      // The preview flag lives on _transitionAPI in the client build; older builds expose it
      // on PlaylistMixingAPI directly. Either way, a false answer means the engine is quiet.
      const api = M?._transitionAPI || M;
      return !!(api?.isTransitionPreviewActive?.() ?? false);
    } catch {
      return false;
    }
  };

  const recipeCache = new Map();
  /** Spotify's transition recipe for a → b ({ overlap }), or null. Cached. */
  async function getRecipe(aUri, bUri) {
    if (!canBlend || !isTrack(aUri) || !isTrack(bUri) || aUri === bUri) return null;
    const key = `${aUri}|${bUri}`;
    if (!recipeCache.has(key)) {
      const pr = Promise.resolve()
        .then(() => M.getAutoTransitionForTrackPair(aUri, bUri))
        .catch((e) => {
          recipeCache.delete(key);
          log("transition lookup failed", e);
          return null;
        });
      recipeCache.set(key, pr);
      if (recipeCache.size > 300) recipeCache.delete(recipeCache.keys().next().value);
    }
    return recipeCache.get(key);
  }

  const rankedCache = new Map();
  /** The engine's ranked transitions for a → b (each { overlap, rankedPresets, computedScore }). */
  async function getRanked(aUri, bUri) {
    if (!canRank || !isTrack(aUri) || !isTrack(bUri) || aUri === bUri) return null;
    const key = `${aUri}|${bUri}`;
    if (!rankedCache.has(key)) {
      const pr = Promise.resolve()
        .then(() => mixClient.getComputedTransitions({ trackPairs: [{ trackAUri: aUri, trackBUri: bUri }] }))
        .then((r) => (r?.computedTransitions?.[0]?.rankedTransitions || []).filter((x) => x?.overlap?.startAMs > 0))
        .catch((e) => {
          rankedCache.delete(key);
          log("ranked transitions failed", e);
          return null;
        });
      rankedCache.set(key, pr);
      if (rankedCache.size > 300) rankedCache.delete(rankedCache.keys().next().value);
    }
    return rankedCache.get(key);
  }

  // Spotify scores shorter handovers higher, so ranking purely by score always lands on 4 bars.
  // For Auto we stretch to the longest blend that still keeps most of that score: the same pair,
  // but a sustained mix instead of song-after-song. 0.6 rejects a pair whose long blend is clearly
  // poor (e.g. 2.0 vs a 3.8 top) while taking the 16-bar version when it is merely a bit lower.
  const AUTO_KEEP = 0.6;

  function rankRows(ranked) {
    return (Array.isArray(ranked) ? ranked : [])
      .filter((rt) => rt?.overlap?.startAMs > 0)
      .map((rt) => ({
        rt,
        bars: rt.overlap.durationBars || 0,
        score: Number(rt.computedScore) || 0,
        durMs: rt.overlap.durationMs || 0,
      }));
  }

  /**
   * Choose one ranked transition as a preview recipe.
   * `wantBars` > 0 targets that bar count (nearest below, else nearest above); `wantBars` = 0
   * (Auto) takes the longest blend that clears AUTO_KEEP of the best score.
   */
  function pickRecipeFromRanked(ranked, wantBars) {
    const rows = rankRows(ranked);
    if (!rows.length) return null;
    const bestScore = Math.max(...rows.map((r) => r.score));
    const longestBars = Math.max(...rows.map((r) => r.bars));
    let chosen;
    if (wantBars > 0) {
      const fit = rows.filter((r) => r.bars === wantBars);
      if (fit.length) chosen = fit.sort((a, b) => b.score - a.score)[0];
      else {
        const below = rows.filter((r) => r.bars < wantBars).sort((a, b) => b.bars - a.bars || b.score - a.score)[0];
        const above = rows.filter((r) => r.bars > wantBars).sort((a, b) => a.bars - b.bars || b.score - a.score)[0];
        chosen = below || above;
      }
    } else {
      // Insane: take the single longest blend Spotify will render, even if its score is lower.
      // That is what turns a handover into a real, overlapping mash-up.
      if (settings.insane) {
        chosen = rows.filter((r) => r.bars === longestBars).sort((a, b) => b.score - a.score)[0];
      } else {
        const keep = rows.filter((r) => r.score >= bestScore * AUTO_KEEP);
        const stretch = Math.max(...keep.map((r) => r.bars));
        chosen = keep.filter((r) => r.bars === stretch).sort((a, b) => b.score - a.score)[0];
      }
    }
    if (!chosen) return null;
    const preset = chosen.rt.rankedPresets?.[0]?.preset || { id: 0, type: 0 };
    return { overlap: chosen.rt.overlap, preset, bars: chosen.bars, score: chosen.score, durMs: chosen.durMs, longestBars };
  }

  // The engine sends the outgoing song's start position as a protobuf field. Rewrite it to an
  // absolute position = where the song is right now, so nothing audibly jumps.
  function readVarint(bytes, i) {
    let v = 0,
      mul = 1,
      b;
    do {
      b = bytes[i++];
      v += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return [v, i];
  }
  function writeVarint(v) {
    const out = [];
    v = Math.max(0, Math.floor(v));
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(v);
    return out;
  }
  function patchStartPosition(b64, absMs) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const out = [];
    let i = 0,
      patched5 = false,
      patched6 = false;
    while (i < bytes.length) {
      const start = i;
      const [key, afterKey] = readVarint(bytes, i);
      const field = Math.floor(key / 8),
        wire = key & 7;
      i = afterKey;
      if (wire === 0) {
        const [, end] = readVarint(bytes, i);
        if (field === 5) {
          out.push(...bytes.slice(start, afterKey), ...writeVarint(absMs));
          patched5 = true;
        } else if (field === 6) {
          out.push(...bytes.slice(start, afterKey), 0);
          patched6 = true;
        } else out.push(...bytes.slice(start, end));
        i = end;
      } else if (wire === 2) {
        const [len, afterLen] = readVarint(bytes, i);
        i = afterLen + len;
        out.push(...bytes.slice(start, i));
      } else if (wire === 1) {
        i += 8;
        out.push(...bytes.slice(start, i));
      } else if (wire === 5) {
        i += 4;
        out.push(...bytes.slice(start, i));
      } else return null; // unknown layout: don't touch it
    }
    if (!patched5 || !patched6) return null;
    let s = "";
    for (const b of out) s += String.fromCharCode(b);
    return btoa(s);
  }

  /** Fire Spotify's native transition from a → b, with a continuing from `startMs`. */
  async function fireNative(tr, ctxUri, aUri, bUri, startMs) {
    const realSend = A.sendSignal;
    const realPause = A.pause;
    const realActive = previewPlayer.isTransitionPreviewActive;
    A.pause = async () => {}; // the editor pauses first; the music should keep going
    previewPlayer.isTransitionPreviewActive = () => false; // ...and it stops a preview first
    A.sendSignal = function (sig, payload, ...rest) {
      if (sig === "automix-preview") {
        const patched = patchStartPosition(payload, startMs);
        if (patched) payload = patched;
        else log("could not patch start position");
      }
      return realSend.call(this, sig, payload, ...rest);
    };
    try {
      await M.playTransitionPreview(tr, ctxUri, aUri, bUri);
    } finally {
      A.sendSignal = realSend;
      A.pause = realPause;
      previewPlayer.isTransitionPreviewActive = realActive;
    }
  }

  /** Leave automix mode by restarting the real context at the track that is playing now. */
  async function returnToContext(ctxUri, item) {
    const st = state();
    const seekTo = Math.max(0, Math.round(posOf(st)));
    try {
      // Skip by uri, not uid: inside automix the item's uid is a preview uid the context does
      // not know, so a uid-based skip silently falls back to the top of the playlist.
      await A.play(
        { uri: ctxUri },
        { featureIdentifier: "playlist", referrerIdentifier: "other" },
        { skipTo: { uri: item.uri }, seekTo },
      );
      log("back on the context", item.name);
    } catch (e) {
      log("hand-back failed", e);
      try {
        await M?.cleanupTransitionPreview?.();
      } catch {}
    }
  }

  // ---------------------------------------------------------------- queue

  /**
   * Where a uri sits right now. The user queue plays before the context remainder, so only
   * "next" means this plays next.
   */
  async function placement(uri) {
    try {
      const q = await A.getQueue();
      const queued = q?.queued || [];
      const nextUp = q?.nextUp || [];
      const qi = queued.findIndex((i) => i?.uri === uri);
      if (qi >= 0) return { at: qi === 0 ? "next" : "queued", depth: qi, uid: queued[qi]?.uid || "" };
      if (!queued.length && nextUp[0]?.uri === uri) return { at: "next", depth: 0, uid: nextUp[0]?.uid || "" };
      const ni = nextUp.findIndex((i) => i?.uri === uri);
      if (ni >= 0) return { at: "context", depth: queued.length + ni, uid: nextUp[ni]?.uid || "" };
      return { at: "absent", depth: -1, uid: "" };
    } catch {
      return null; // some builds hide the queue
    }
  }
  const whereText = (p) =>
    !p ? "queued" : p.at === "next" ? "up next" : p.depth > 0 ? `${p.depth} track${p.depth === 1 ? "" : "s"} out` : "queued";

  /**
   * Put the pick in line. Queueing is exposed differently across builds and a call that
   * resolves is not proof it worked, so every attempt is confirmed against the queue.
   */
  async function queueTrack(uri) {
    const now = await placement(uri);
    if (now?.at === "next") return { api: "queue", where: "already next", uid: now.uid };
    if (now?.at === "queued") return { api: "queue", where: whereText(now), uid: now.uid };

    const attempts = [
      ["PlayerAPI.addToQueue", A.addToQueue && (() => A.addToQueue([{ uri }]))],
      ["QueueAPI.addToQueue", P?.QueueAPI?.addToQueue && (() => P.QueueAPI.addToQueue([{ uri }]))],
      ["PlayerAPI.insertIntoQueue", A.insertIntoQueue && (() => A.insertIntoQueue([{ uri }], 0))],
      ["Spicetify.addToQueue", S.addToQueue && (() => S.addToQueue(uri))],
    ].filter(([, fn]) => typeof fn === "function");
    if (!attempts.length) return null;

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
        await sleep(400);
        after = await placement(uri);
      }
      if (after && rankOf(after) <= rankOf(now)) {
        log(name, "resolved but the queue did not change", uri);
        continue;
      }
      log("queued via", name, uri, whereText(after));
      return { api: name, where: whereText(after), uid: after?.uid || "" };
    }
    return null;
  }

  // ---------------------------------------------------------------- selection

  const TOOLS = [
    {
      type: "function",
      function: {
        name: "choose_next_track",
        description:
          "Pick the single best next track from `candidates`. Prefer a pair Spotify can blend with the smallest tempo change.",
        parameters: {
          type: "object",
          properties: {
            uri: { type: "string", description: "Exact spotify:track: URI from candidates" },
            reason: { type: "string", description: "One short sentence, DJ voice" },
            runner_up_uris: { type: "array", items: { type: "string" }, description: "Up to two backups, best first" },
          },
          required: ["uri", "reason"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "tune_mixer",
        description: "Optional: tighten or loosen how far the tempo may move for this handover.",
        parameters: {
          type: "object",
          properties: {
            max_tempo_pct: { type: "number", description: "0 = any, else 2-8" },
          },
        },
      },
    },
  ];

  const SYSTEM = `You are a veteran club DJ with ten years behind the CDJs, choosing the next record for a continuous mix.
Rules:
1. Pick ONLY from the supplied candidates, by exact uri.
2. "beatmatched" means Spotify can blend this pair on the beat. Prefer those.
3. Keep the tempo change small. Above 3% needs a real reason (energy lift, key lift, known crowd moment).
4. Never repeat the now-playing track.
5. Respect explicit_ok: when false, avoid tracks marked explicit.
6. Call choose_next_track exactly once. Optionally call tune_mixer if this handover needs different limits.
7. Program for flow: keep bpm close to now_playing (a clean half or double is fine), prefer a harmonically compatible key (same Camelot number, or \u00b11, or the relative major/minor), and let energy rise gently rather than jump. Weigh bpm, key, energy and overall vibe, not just whether the pair beat-matches.
8. Mix, don't hand over: overlap_bars is the blend length Spotify will actually render for that pair (up to max_bars, ~16 bars = 30s). A longer overlap is a real sustained mix; all else close, prefer the pair with the bigger overlap_bars. A pair with can_mix=false plays next song-after-song — avoid it unless nothing else works.`;

  /** Upcoming tracks, de-duplicated, minus the one playing and anything played recently. */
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
      out.push({ ...t, fromQueue: true });
    }
    // Keep the newest picks out of the pool so a deterministic planner can't loop on them.
    const skip = Math.min(RECENT_SKIP, recent.length);
    const blocked = new Set(recent.slice(0, skip));
    let list = out.filter((t) => !blocked.has(t.uri));
    if (!list.length) list = out.filter((t) => !recent.slice(0, 2).includes(t.uri));
    if (!list.length) list = out; // never dead-end on a tiny queue
    return list.slice(0, 12).map((t, i) => ({ ...t, next: i === 0 }));
  }

  // Below this many queued tracks, discovery may fill the remaining cards. At or above it the
  // queue alone can fill the panel, so the recommender is not consulted at all.
  const MIN_QUEUE = 6;

  // Wider than the queue: Spotify's recommender for the current context plus a shuffle through
  // liked songs. This is a fallback, not a source: refresh() only asks for it when the queue is
  // too thin to fill the cards. Cached briefly per context so the auto-tick doesn't hammer the
  // API; a forced refresh (the Refresh button or a toggle) bypasses the cache for fresh picks.
  const wideCache = { at: 0, ctx: "", items: [] };
  async function wideCandidates(st, current, force) {
    if (!settings.wideDiscovery) return [];
    const ctx = st?.context?.uri || current.uri;
    if (!force && wideCache.ctx === ctx && Date.now() - wideCache.at < 45000) return wideCache.items;

    const seen = new Set([current.uri, ...recent]);
    const found = [];
    const push = (it) => {
      const t = ref(it);
      if (!t || seen.has(t.uri)) return;
      seen.add(t.uri);
      found.push({ ...t, wide: true });
    };

    try {
      if (typeof P?.PlaylistAPI?.getRecommendedTracks === "function") {
        const rec = await Promise.race([
          P.PlaylistAPI.getRecommendedTracks(ctx, null, 20),
          sleep(2500).then(() => null),
        ]);
        for (const it of rec || []) push(it);
      }
    } catch (e) {
      log("recommender unavailable", String(e && e.message ? e.message : e));
    }

    if (found.length < 8) {
      try {
        if (typeof P?.LibraryAPI?.getTracks === "function") {
          const offset = Math.floor(Math.random() * 150);
          let page = await Promise.race([
            P.LibraryAPI.getTracks({ offset, limit: 20 }),
            sleep(2500).then(() => null),
          ]);
          if (!page?.items?.length && offset) {
            page = await Promise.race([
              P.LibraryAPI.getTracks({ offset: 0, limit: 20 }),
              sleep(2500).then(() => null),
            ]);
          }
          for (const it of page?.items || []) push(it.track || it);
        }
      } catch (e) {
        log("liked songs unavailable", String(e && e.message ? e.message : e));
      }
    }

    wideCache.at = Date.now();
    wideCache.ctx = ctx;
    wideCache.items = found.slice(0, 10);
    return wideCache.items;
  }

  /** Ask Spotify's own engine how each pair would actually blend. */
  async function enrich(currentUri, candidates) {
    const cur = await featuresFor(currentUri);
    if (!canBlend) {
      // No beat-match engine, but BPM/key/energy still rank the local planner's picks.
      return Promise.all(
        candidates.map(async (c) => {
          const mf = musicalFields(await featuresFor(c.uri), cur);
          mf.bpmScore = bpmCompat(mf.bpmNow, mf.bpm);
          return { ...c, ...mf, canMix: null };
        }),
      );
    }
    const limit = 4;
    const out = new Array(candidates.length);
    let next = 0;
    async function worker() {
      while (next < candidates.length) {
        const i = next++;
        const c = candidates[i];
        try {
          let tr = null;
          if (canRank) {
            const ranked = await Promise.race([getRanked(currentUri, c.uri), sleep(2500).then(() => null)]);
            tr = pickRecipeFromRanked(ranked, settings.mixBars);
          }
          if (!tr) tr = await Promise.race([getRecipe(currentUri, c.uri), sleep(2500).then(() => null)]);
          const ov = tr?.overlap;
          const mf = musicalFields(await featuresFor(c.uri), cur);
          if (mf.bpm == null && ov?.bpmB > 0) mf.bpm = ov.bpmB;
          if (mf.bpmNow == null && ov?.bpmA > 0) mf.bpmNow = ov.bpmA;
          mf.bpmScore = bpmCompat(mf.bpmNow, mf.bpm);
          out[i] = {
            ...c,
            ...mf,
            canMix: !!ov && ov.startAMs > 0,
            beatmatched: !!ov?.isBeatmatched,
            tempoPct: ov?.isBeatmatched && ov.speedB ? (ov.speedB - 1) * 100 : null,
            bars: ov?.durationBars || 0,
            // Longest blend this pair can do at all, and Spotify's own score for the chosen one.
            // The planner uses both so a real mix beats a plain handover.
            maxBars: tr?.longestBars || ov?.durationBars || 0,
            mixScore: tr?.score == null ? null : Math.round(tr.score * 100) / 100,
            overlapS: ov?.durationMs ? ov.durationMs / 1000 : null,
            entryS: ov?.startBMs ? ov.startBMs / 1000 : null,
            // Absolute position in the current track where Spotify starts the overlap.
            // Without this the auto-blend trigger has no mix point to fire at.
            overlapStartMs: ov?.startAMs > 0 ? ov.startAMs : null,
            entryMs: ov?.startBMs > 0 ? ov.startBMs : null,
          };
        } catch {
          out[i] = { ...c, canMix: null };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, candidates.length) }, worker));
    return out.filter(Boolean);
  }

  const tempoOk = (c) => !settings.maxTempo || c.tempoPct == null || Math.abs(c.tempoPct) <= settings.maxTempo;
  /** Will this pair really blend? Needs the engine, auto-mix on, a beat-match and a legal tempo. */
  const willBlend = (c) => !!canBlend && !!settings.autoMix && !!c.beatmatched && tempoOk(c);
  const signedTempo = (p) => `${p > 0 ? "+" : ""}${p.toFixed(1)}% tempo`;

  // ------------------------------------------------ musical features (bpm/key/energy)
  // Spotify's own audio analysis is reachable for any track through Spicetify. It carries
  // tempo, musical key, mode and loudness. We cache a small summary and turn it into the
  // signals a DJ actually mixes on: BPM proximity, harmonic (Camelot) key match, energy.
  const featureCache = new Map(); // uri -> Promise<{bpm,key,mode,energy} | null>
  function summarizeAudio(t) {
    const loud = typeof t.loudness === "number" ? t.loudness : null;
    return {
      bpm: t.tempo > 0 ? t.tempo : null,
      key: typeof t.key === "number" ? t.key : null, // 0..11 pitch class
      mode: typeof t.mode === "number" ? t.mode : null, // 0 minor, 1 major
      energy: loud == null ? null : clamp((loud + 30) / 27, 0, 1), // -30dB..-3dB -> 0..1
    };
  }
  function featuresFor(uri) {
    if (!isTrack(uri) || typeof S.getAudioData !== "function") return Promise.resolve(null);
    if (featureCache.has(uri)) return featureCache.get(uri);
    // getAudioData is sync for the now-playing track but a fetch (Promise) for others; adopt either.
    const p = Promise.race([
      Promise.resolve()
        .then(() => S.getAudioData(uri))
        .then((ad) => (ad && ad.track ? summarizeAudio(ad.track) : null))
        .catch(() => null),
      sleep(3000).then(() => null),
    ]);
    featureCache.set(uri, p);
    return p;
  }
  // Camelot wheel: pitch class + mode -> {num, letter}. Harmonic mixing lives here.
  const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10]; // letter A
  const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // letter B
  function camelot(key, mode) {
    if (key == null || mode == null || key < 0 || key > 11) return null;
    return { num: (mode === 1 ? CAMELOT_MAJOR : CAMELOT_MINOR)[key], letter: mode === 1 ? "B" : "A" };
  }
  function keyCompat(a, b) {
    if (!a || !b) return null;
    const dn = Math.min(Math.abs(a.num - b.num), 12 - Math.abs(a.num - b.num));
    if (dn === 0) return a.letter === b.letter ? 1 : 0.82; // same key, or relative major/minor
    if (dn === 1) return a.letter === b.letter ? 0.9 : 0.6; // one step on the wheel
    if (dn === 2 && a.letter === b.letter) return 0.45;
    return Math.max(0, 0.3 - dn * 0.05);
  }
  function bpmCompat(a, b) {
    if (!a || !b) return null;
    let r = b / a;
    while (r > 1.5) r /= 2; // fold half/double-time so 80 and 160 read as the same groove
    while (r < 0.67) r *= 2;
    return Math.max(0, 1 - Math.abs(1 - r) * 2);
  }
  function musicalFields(cf, cur) {
    const kc = camelot(cf?.key, cf?.mode);
    const kn = camelot(cur?.key, cur?.mode);
    return {
      bpm: cf?.bpm ?? null,
      bpmNow: cur?.bpm ?? null,
      energy: cf?.energy ?? null,
      energyNow: cur?.energy ?? null,
      mode: cf?.mode ?? null,
      modeNow: cur?.mode ?? null,
      keyCand: kc,
      keyNow: kn,
      keyScore: keyCompat(kn, kc),
    };
  }
  function factsOf(c) {
    const bits = [];
    if (c.bpm) bits.push(`${Math.round(c.bpm)} BPM`);
    if (c.keyCand) bits.push(`${c.keyCand.num}${c.keyCand.letter}`);
    if (c.energy != null) bits.push(`E${Math.round(c.energy * 100)}%`);
    return bits.join(" \u00b7 ");
  }

  function score(c) {
    let s = 0;
    if (willBlend(c)) s += 100;
    else if (c.canMix) s += 45;
    if (c.tempoPct != null) s += Math.max(0, 18 - Math.abs(c.tempoPct) * 5);
    // Mix-first: a long blend outranks a short one, a pair that could stretch further gets a
    // nudge, and a pair Spotify can't mix at all is a last resort when auto-mix is on.
    s += Math.min(20, (c.bars || 0) / 1.2);
    if (c.maxBars && c.maxBars > c.bars) s += Math.min(4, (c.maxBars - c.bars) / 4);
    if (settings.autoMix && c.canMix === false) s -= 30;
    if (c.wide) s -= 1; // tie-break: prefer what you explicitly queued over discovery
    if (c.entryS != null) s += Math.min(4, c.entryS / 4);
    // Musicality: BPM proximity, harmonic key match, a gentle energy arc, matching vibe (mode).
    if (c.bpmScore != null) s += c.bpmScore * 12;
    if (c.keyScore != null) s += c.keyScore * 16;
    if (c.energy != null) {
      const lift = c.energyNow != null ? c.energy - c.energyNow : 0;
      s += Math.max(0, 12 - Math.abs(lift - 0.05) * 40); // nudge energy up, not a jump
      s += c.energy * 2;
    }
    if (c.mode != null && c.modeNow != null && c.mode === c.modeNow) s += 3;
    if (settings.expectClean && c.explicit) s -= 60;
    return s;
  }
  const rank = (list) => [...list].sort((a, b) => score(b) - score(a));

  function payloadFor(current, cands) {
    // Candidates already carry their BPM/key/energy from enrichment, and each records the
    // now-playing track's values as *Now — so this stays synchronous for the model call.
    const c0 = cands[0] || {};
    const kn = c0.keyNow;
    return {
      now_playing: {
        name: current.name,
        artist: current.artist,
        bpm: c0.bpmNow ? Math.round(c0.bpmNow) : current.bpm || null,
        key: kn ? `${kn.num}${kn.letter}` : null,
        energy: c0.energyNow != null ? +c0.energyNow.toFixed(2) : null,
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
        tempo_pct: c.tempoPct == null ? null : +c.tempoPct.toFixed(2),
        bpm: c.bpm ? Math.round(c.bpm) : null,
        key: c.keyCand ? `${c.keyCand.num}${c.keyCand.letter}` : null,
        mode: c.mode === 1 ? "major" : c.mode === 0 ? "minor" : null,
        energy: c.energy != null ? +c.energy.toFixed(2) : null,
        overlap_bars: c.bars || 0,
        max_bars: c.maxBars || 0,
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
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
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
    if (!tune || typeof tune.max_tempo_pct !== "number" || tune.max_tempo_pct <= 0) return;
    const allowed = [2, 4, 6, 8];
    const nearest = allowed.reduce((a, b) => (Math.abs(b - tune.max_tempo_pct) < Math.abs(a - tune.max_tempo_pct) ? b : a));
    if (nearest !== settings.maxTempo) {
      settings.maxTempo = nearest;
      saveSettings();
      log("model tightened the tempo limit to", nearest + "%");
    }
  }

  // ------------------------------------------------------------------- state

  let picks = []; // [{uri,name,artist,image,beatmatched,tempoPct,bars,willBlend,reason}]
  let picksFor = ""; // current track uri the picks belong to
  let deadline = 0;
  let model = "local planner";
  let inflight = null;
  let chosen = null; // the pick that will be blended into
  let firedFor = ""; // guard: one blend per song
  let landing = null; // the poll watching for the blend to land
  let lastError = "";

  async function refresh(force) {
    const st = state();
    const current = ref(st?.item);
    if (!current) return [];
    if (!force && inflight) return inflight;
    if (!force && picksFor === current.uri && picks.length) return picks;

    picksFor = current.uri;
    picks = [];
    chosen = null;
    deadline = 0;
    lastError = "";
    render(); // repaint at once: drop the stale cards and mirror the current toggles
    inflight = (async () => {
      const base = await pool(st);
      // The queue is the plan: whatever you queued comes first, and the DJ mixes into it. Only
      // reach past it when the queue is too thin to fill the cards, and then just a few, so the
      // recommender can't drown out a queue you set on purpose.
      const wide = base.length < MIN_QUEUE ? await wideCandidates(st, current, force) : [];
      const seen = new Set(base.map((t) => t.uri));
      const merged = base.concat(wide.filter((t) => !seen.has(t.uri)).slice(0, 4)).slice(0, 16);
      const candidates = await enrich(current.uri, merged);
      if (!candidates.length) {
        lastError = base.length ? "nothing blendable from the queue" : "nothing queued after this song";
        picks = [];
        return picks;
      }
      const ranked = rank(candidates);
      let list = ranked;
      let usedModel = null;

      if (settings.apiKey) {
        const res = await callModel(current, ranked);
        if (res) {
          usedModel = res.model;
          applyTune(res.tune);
          const byUri = new Map(ranked.map((c) => [c.uri, c]));
          const head = [];
          for (const uri of [res.pick.uri, ...(res.pick.runner_up_uris || [])]) {
            const c = byUri.get(uri);
            if (c && !head.includes(c)) head.push(c);
          }
          if (!head.length) {
            lastError = "model picked a track outside the candidate list";
            head.push(...ranked);
          }
          if (head.length && res.pick.reason) head[0].reason = res.pick.reason;
          list = head.concat(ranked.filter((c) => !head.includes(c)));
        } else {
          lastError = "model unreachable — using the local planner";
        }
      }

      picks = list.slice(0, clamp(settings.picks, 1, 5)).map((c) => {
        const wb = willBlend(c);
        const facts = factsOf(c);
        const base = wb
          ? `${c.bars ? `${c.bars}-bar ` : ""}beat-matched${c.tempoPct != null ? ` (${signedTempo(c.tempoPct)})` : ""}`
          : c.beatmatched
            ? settings.autoMix
              ? "over your tempo limit \u2014 will fade in"
              : "auto-mix off \u2014 will fade in"
            : c.canMix
              ? "no beat-match \u2014 will fade in"
              : "no blend for this pair";
        return {
          ...c,
          willBlend: wb,
          reason: c.reason ? c.reason : facts ? `${base} \u00b7 ${facts}` : base,
        };
      });
      // Clean mode: if the top pick has no synced lyrics to mute, swap it for a clean release so
      // the swear words are never played at all. Songs with lyrics are censored by ducking instead.
      if (settings.cleanMode && picks[0]) {
        try {
          const top = picks[0];
          const lines = await fetchLyrics(top.uri);
          if (!lines || !lines.length) {
            const clean = await findCleanVersion(top.uri, top.name, top.artist);
            if (clean && clean.uri && clean.uri !== top.uri) {
              top.cleanSwapFrom = top.uri;
              top.uri = clean.uri;
              if (clean.name) top.name = clean.name;
              top.cleanSwap = true;
              log("clean swap", top.name, "→", clean.uri);
            }
          }
        } catch (e) {
          log("clean swap failed", String(e && e.message ? e.message : e));
        }
      }
      model = usedModel || "local planner";
      deadline = Date.now() + clamp(settings.window, 5, 120) * 1000;
      log("picks", picks.map((p) => `${p.name} [${p.willBlend ? "blend" : "fade"}]`), "via", model);
      render();
      return picks;
    })();

    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  // --------------------------------------------------------------- the blend

  function watchLanding(pick, ctxUri, waitMs) {
    if (landing) clearInterval(landing);
    const t0 = Date.now();
    const maxWait = waitMs || 12000;
    // A real preview keeps rendering past the nominal length on long blends; only call it
    // ignored once the engine has gone quiet, never while it is still playing track_b.
    const hardCap = t0 + maxWait + 90000;
    landing = setInterval(async () => {
      const st = state();
      if (st?.item?.uri === pick.uri) {
        clearInterval(landing);
        landing = null;
        remember(pick.uri);
        if (settings.returnToContext) await sleep(2500); // let the overlap finish
        if (settings.returnToContext) await returnToContext(ctxUri, ref(st?.item) || pick);
        note(`🎧 ${pick.name} is up`);
        return;
      }
      if (!st) {
        clearInterval(landing);
        landing = null;
        return;
      }
      if (previewActive() && Date.now() < hardCap) return; // still blending
      if (Date.now() - t0 <= maxWait) return;
      clearInterval(landing);
      landing = null;
      lastError = "Spotify ignored the blend";
      firedFor = "";
      note("AI DJ: Spotify ignored that blend — the track still plays next.");
      render();
    }, 500);
  }

  /**
   * No blend for the pair: queue the pick, then jump straight into it and skip its intro. With
   * Spotify's crossfade on this is a soft handover; without it, a tight cut on the phrase.
   */
  async function handOver(pick) {
    const res = await queueTrack(pick.uri);
    if (!res) {
      lastError = "could not reach the queue API";
      note("AI DJ: Spotify refused the queue call — update Spicetify and retry.");
      render();
      return false;
    }
    chosen = pick;
    remember(pick.uri);
    if (settings.tightHandover) {
      try {
        await A.skipToNext();
        const t0 = Date.now();
        while (Date.now() - t0 < 2500 && state()?.item?.uri !== pick.uri) await sleep(120);
        if (state()?.item?.uri === pick.uri && pick.entryMs > 0) await A.seekTo(pick.entryMs);
      } catch (e) {
        log("tight handover failed", e);
      }
    }
    note(`🎧 ${pick.name}`);
    render();
    return true;
  }

  /** Queue the pick, then fire Spotify's native blend into it. */
  async function blend(pick, prepared) {
    const st = state();
    const current = ref(st?.item);
    if (!pick || !current || firedFor === current.uri) return false;
    if (!canBlend) {
      lastError = "this Spotify build has no beat-match engine";
      note("AI DJ: no beat-match engine in this Spotify build — handing over tightly.");
      return handOver(pick);
    }
    let ranked = null;
    if (!prepared && canRank) ranked = await getRanked(current.uri, pick.uri);
    const picked = prepared || pickRecipeFromRanked(ranked, settings.mixBars);
    // Hand the engine only the fields it encodes; the rest of `picked` is planner metadata.
    const tr = (picked && { overlap: picked.overlap, preset: picked.preset }) || (await getRecipe(current.uri, pick.uri));
    const ov = tr?.overlap;
    if (!ov || !(ov.startAMs > 0)) {
      lastError = "Spotify has no blend for this pair";
      note(`AI DJ: no blend from ${current.name} — handing over tightly.`);
      return handOver(pick);
    }

    firedFor = current.uri;
    chosen = pick;
    lastError = "";
    try {
      await fireNative(tr, st.context?.uri || current.uri, current.uri, pick.uri, Math.round(posOf(state()) + 120));
    } catch (e) {
      firedFor = "";
      lastError = "the blend call failed";
      log("blend failed", e);
      render();
      return false;
    }
    note(`🎧 Mixing into ${pick.name}`);
    // A long blend commits around when it ends, so give landing more room than the short default.
    watchLanding(pick, st.context?.uri || current.uri, (ov.durationMs || 8000) + 10000);
    render();
    return true;
  }

  /** Queue a pick. `silent` skips the "will blend" toast used by the auto path. */
  async function choose(index, silent) {
    const pick = picks[index];
    if (!pick) return false;
    const res = await queueTrack(pick.uri);
    if (!res) {
      lastError = "could not reach the queue API";
      note("AI DJ: Spotify refused the queue call — update Spicetify and retry.");
      render();
      return false;
    }
    chosen = pick;
    if (!silent) note(`🎧 ${pick.name} · ${res.where}`);
    render();
    return true;
  }

  /** Blend into a pick right now, wherever the song is. */
  async function mixNow() {
    const pick = chosen || picks[0];
    if (!pick) {
      lastError = "no pick yet";
      render();
      return false;
    }
    firedFor = ""; // allow an explicit override
    const st = state();
    const current = ref(st?.item);
    if (!current || !canBlend) return blend(pick);

    // Resolve the transition first so we know the real mix point (a 16-bar blend starts well
    // before the engine's default 4-bar one), then jump to it. Firing from the top of a long
    // track would otherwise start a preview that runs for the rest of the song.
    let prepared = null;
    if (canRank) prepared = pickRecipeFromRanked(await getRanked(current.uri, pick.uri), settings.mixBars);
    const tr = prepared || (await getRecipe(current.uri, pick.uri));
    const at = (tr?.overlap?.startAMs || pick.overlapStartMs || 0) - 1500;
    if (at > 0 && posOf(st) < at - 1000) {
      try {
        await A.seekTo(Math.round(at));
        await sleep(300);
      } catch (e) {
        log("mix-now seek failed", e);
      }
    }
    return blend(pick, prepared);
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
      // Every track that reaches the decks is history now, so it drops out of the pool for a
      // while. This is what stops the planner from circling back to a song it just played.
      remember(current.uri);
      picks = [];
      picksFor = "";
      deadline = 0;
      chosen = null;
      firedFor = "";
      render();
    }

    const remaining = (st.duration || 0) - posOf(st);
    // Long blends start earlier, so ask for picks early enough to reach the mix point in time.
    const lead = clamp(Math.max(settings.lookahead, 20 + (settings.mixBars || 0) * 2), 10, 300) * 1000;
    if (remaining > lead || remaining < 0) return;
    if (picksFor !== current.uri && !inflight) {
      refresh(false).catch((e) => log("refresh failed", e));
      return;
    }
    if (!picks.length) return;

    if (!chosen && deadline && Date.now() >= deadline) {
      chosen = picks[0];
      deadline = 0;
      log("countdown expired:", chosen.name);
      if (!settings.autoMix) choose(0, true);
    }
    // Fall back to the top pick if the mix point arrives before the user chooses, so playback
    // never stops waiting on a countdown.
    const target = chosen || (settings.autoMix ? picks[0] : null);
    if (!target || !settings.autoMix || !canBlend || firedFor === current.uri) return;
    if (!chosen) chosen = target;

    // Fire just before the point Spotify wants to mix, so the blend lands on time.
    const at = (target.overlapStartMs || 0) - 1500;
    if (!(at > 0)) return;
    const now = posOf(st);
    if (now < at || now > at + 4000) return; // fire window: never blend late
    blend(target).catch((e) => log("blend failed", e));
  }
  const timer = setInterval(tick, 1000);
  if (timer && timer.unref) timer.unref();
  // Clean-mode censoring runs on its own fast tick so a short swear word can't slip through.
  const censorTimer = setInterval(censorTick, 100);
  if (censorTimer && censorTimer.unref) censorTimer.unref();

  // --------------------------------------------------------------------- UI

  const CSS = `
  #djai-modal{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;
    background:rgba(0,0,0,.6);font-family:SpotifyMixUI,CircularSp,sans-serif;color:#f3f3f4}
  #djai-modal .card{width:min(560px,92vw);background:#121214;border:1px solid #2a2a2e;border-radius:14px;
    padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
  #djai-modal h2{margin:0 0 2px;font-size:20px;font-weight:800}
  #djai-modal .sub{color:#a9a9b0;font-size:12px;margin-bottom:14px}
  #djai-modal .pick{display:flex;gap:10px;align-items:center;background:#1a1a1d;border:1px solid #2a2a2e;
    border-radius:10px;padding:8px;margin-bottom:8px;cursor:pointer;text-align:left;width:100%}
  #djai-modal .pick:hover{border-color:#1ed760;background:#232326}
  #djai-modal .pick.chosen{border-color:#1ed760}
  #djai-modal .pick img,#djai-modal .pick .ph{width:52px;height:52px;border-radius:6px;object-fit:cover;
    background:#2a2a2e;display:flex;align-items:center;justify-content:center;font-size:20px;flex:none}
  #djai-modal .pick b{display:block;font-size:13px;line-height:1.25}
  #djai-modal .pick small{display:block;color:#a9a9b0;font-size:11px;margin-top:2px}
  #djai-modal .pick .tag{margin-left:auto;font-size:10px;letter-spacing:.08em;text-transform:uppercase;
    color:#1ed760;white-space:nowrap;padding-left:8px;text-align:right}
  #djai-modal .pick .tag.grey{color:#8b8b93}
  #djai-modal .bar{display:flex;gap:8px;align-items:center;margin-top:12px}
  #djai-modal input{flex:1;min-width:0;background:#1a1a1d;border:1px solid #2a2a2e;border-radius:8px;
    padding:8px 10px;color:#f3f3f4;font-size:12px}
  #djai-modal select{flex:none;background:#1a1a1d;border:1px solid #2a2a2e;border-radius:8px;
    padding:8px 8px;color:#f3f3f4;font-size:12px;cursor:pointer}
  #djai-modal button{background:#232326;border:1px solid #2a2a2e;border-radius:8px;color:#f3f3f4;
    padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer}
  #djai-modal button.primary{background:#1ed760;border-color:#1ed760;color:#06140a}
  #djai-modal .chk{display:flex;gap:7px;align-items:center;color:#a9a9b0;font-size:11px;cursor:pointer}
  #djai-modal .chk input{flex:none;margin:0}
  #djai-modal .foot{color:#8b8b93;font-size:11px;margin-top:10px}
  `;

  function style() {
    if (document.getElementById("djai-style")) return;
    const el = document.createElement("style");
    el.id = "djai-style";
    el.textContent = CSS;
    document.head.appendChild(el);
  }
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function pickCard(p, i) {
    const art = p.image ? `<img src="${p.image}" alt="">` : `<div class="ph">♪</div>`;
    const tag = p.willBlend
      ? `mix${p.bars ? `<br>${p.bars} bars` : ""}${p.tempoPct != null ? `<br>${p.tempoPct > 0 ? "+" : ""}${p.tempoPct.toFixed(1)}%` : ""}`
      : "fade";
    return `<button class="pick${chosen === p ? " chosen" : ""}" data-i="${i}">${art}<span><b>${esc(p.name)}</b>
      <small>${esc(p.artist || "")} · ${esc(p.reason || "")}</small></span>
      <span class="tag${p.willBlend ? "" : " grey"}">${tag}</span></button>`;
  }

  function bodyHTML() {
    const left = deadline ? Math.max(0, Math.round((deadline - Date.now()) / 1000)) : 0;
    const list = picks.length
      ? picks.map(pickCard).join("")
      : `<div class="pick" style="cursor:default"><div class="ph">…</div><span><b>${
          lastError ? esc(lastError) : "Reading the queue…"
        }</b><small>${settings.enabled ? "the AI picks three next tracks" : "turn AI DJ on to start"}</small></span></div>`;
    const status = !settings.enabled
      ? "off"
      : picks.length
        ? `${esc(model)} · ${left ? `auto-mixing the top pick in ${left}s` : chosen ? `mixing into ${esc(chosen.name)}` : "choose one"}`
        : "picks three next tracks, then blends them";
    return `
      <h2>AI DJ</h2>
      <div class="sub">${status}${canBlend ? "" : " · this Spotify build has no beat-match engine"}</div>
      ${productType === "free" ? `<div class="foot" style="margin:-9px 0 8px">Free account — blending still works, it runs in Spotify's own mixer.</div>` : ""}
      ${list}
      <div class="bar">
        <input id="djai-key" type="password" placeholder="API key (blank = local planner)"
          value="${esc(settings.apiKey)}">
        <button id="djai-save">Save</button>
        <button id="djai-on" class="${settings.enabled ? "primary" : ""}">${settings.enabled ? "On" : "Off"}</button>
      </div>
      <div class="bar">
        <input id="djai-base" list="djai-providers" placeholder="Provider base URL (OpenAI-compatible)"
          value="${esc(settings.baseUrl)}">
      </div>
      <datalist id="djai-providers">
        <option value="https://api.surplusintelligence.ai/v1">Surplus Intelligence</option>
        <option value="https://openrouter.ai/api/v1">OpenRouter</option>
        <option value="https://api.openai.com/v1">OpenAI</option>
        <option value="https://generativelanguage.googleapis.com/v1beta/openai">Google Gemini</option>
      </datalist>
      <div class="bar">
        <input id="djai-models" placeholder="models, best first" value="${esc(settings.models)}">
        <select id="djai-bars" title="Blend length">
          <option value="0"${settings.mixBars === 0 ? " selected" : ""}>Auto (longest)</option>
          <option value="4"${settings.mixBars === 4 ? " selected" : ""}>4 bars</option>
          <option value="8"${settings.mixBars === 8 ? " selected" : ""}>8 bars</option>
          <option value="16"${settings.mixBars === 16 ? " selected" : ""}>16 bars</option>
        </select>
        <button id="djai-refresh">Refresh</button>
        <button id="djai-mix" class="primary" title="Jump to the mix point and blend now">Blend now</button>
      </div>
      <div class="bar">
        <label class="chk"><input id="djai-xfade" type="checkbox"${settings.xfadeAssist ? " checked" : ""}>
          crossfade assist for pairs Spotify can't mix</label>
        <label class="chk"><input id="djai-wide" type="checkbox"${settings.wideDiscovery ? " checked" : ""}>
          pull picks from Spotify, not just the queue</label>
      </div>
      <div class="bar">
        <label class="chk"><input id="djai-clean" type="checkbox"${settings.cleanMode ? " checked" : ""}>
          mute swears using synced lyrics</label>
        <label class="chk"><input id="djai-insane" type="checkbox"${settings.insane ? " checked" : ""}>
          insane mixes (always the longest blend)</label>
      </div>
      <div class="foot">Picking a card queues it. Auto-mix blends the top pick on the countdown. Blend length pins the handover: Auto stretches to the longest blend Spotify still rates highly (up to 16 bars \u2248 30s). Insane mixes makes every handover the longest blend Spotify will render, even when a shorter one scores a little better. Clean mode mutes swears from synced lyrics, swapping to a clean release when a song has no timings — it briefly lowers the volume and always restores it.${
        canBlend ? "" : " Blending needs Spotify's beat-match engine."
      } Ctrl+Alt+A reopens this.</div>`;
  }

  function render() {
    const host = document.getElementById("djai-body");
    if (!host) return;
    host.innerHTML = bodyHTML();
    wire();
  }

  function wire() {
    const host = document.getElementById("djai-body");
    if (!host) return;
    host.querySelectorAll(".pick[data-i]").forEach((el) => {
      el.addEventListener("click", () => {
        choose(+el.dataset.i).then((ok) => {
          if (ok) toast("Queued for the next blend");
        });
      });
    });
    const key = host.querySelector("#djai-key");
    const models = host.querySelector("#djai-models");
    const base = host.querySelector("#djai-base");
    const bars = host.querySelector("#djai-bars");
    bars?.addEventListener("change", () => {
      settings.mixBars = clamp(parseInt(bars.value, 10) || 0, 0, 16);
      saveSettings();
      picks = [];
      picksFor = "";
      deadline = 0;
      chosen = null;
      firedFor = "";
      render();
      refresh(true);
      toast(`Blend: ${settings.mixBars ? settings.mixBars + " bars" : "auto"}`);
    });
    host.querySelector("#djai-xfade")?.addEventListener("change", (e) => {
      settings.xfadeAssist = !!e.target.checked;
      saveSettings();
      if (settings.enabled) (settings.xfadeAssist ? assistOn() : assistOff());
      render();
      refresh(true);
    });
    host.querySelector("#djai-wide")?.addEventListener("change", (e) => {
      settings.wideDiscovery = !!e.target.checked;
      saveSettings();
      wideCache.at = 0; // drop the cache so the change takes effect immediately
      render();
      refresh(true);
      toast(settings.wideDiscovery ? "Discovering beyond the queue" : "Queue only");
    });
    host.querySelector("#djai-clean")?.addEventListener("change", (e) => {
      settings.cleanMode = !!e.target.checked;
      saveSettings();
      if (!settings.cleanMode) restoreVolume();
      lyricsCache.clear();
      cleanCache.clear();
      render();
      toast(settings.cleanMode ? "Clean mode on — muting swears" : "Clean mode off");
    });
    host.querySelector("#djai-insane")?.addEventListener("change", (e) => {
      settings.insane = !!e.target.checked;
      saveSettings();
      picks = [];
      picksFor = "";
      deadline = 0;
      chosen = null;
      firedFor = "";
      render();
      refresh(true);
      toast(settings.insane ? "Insane mixes \u2014 stretching every handover" : "Normal mixes");
    });
    host.querySelector("#djai-save")?.addEventListener("click", () => {
      settings.apiKey = key.value.trim();
      settings.models = models.value.trim() || DEFAULTS.models;
      settings.baseUrl = (base?.value || "").trim() || DEFAULTS.baseUrl;
      saveSettings();
      picks = [];
      picksFor = "";
      deadline = 0;
      render();
      refresh(true);
      toast("Saved");
    });
    host.querySelector("#djai-on")?.addEventListener("click", () => {
      setEnabled(!settings.enabled);
      render();
    });
    host.querySelector("#djai-refresh")?.addEventListener("click", () => {
      picks = [];
      picksFor = "";
      deadline = 0;
      chosen = null;
      firedFor = "";
      refresh(true);
    });
    host.querySelector("#djai-mix")?.addEventListener("click", () => mixNow());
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
    overlay.id = "djai-modal";
    overlay.innerHTML = `<div class="card"><div id="djai-body"></div></div>`;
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
      assistOn();
      refresh(false).catch(() => {});
      toast("AI DJ on — it picks the next three tracks");
    } else {
      button.active = false;
      picks = [];
      picksFor = "";
      deadline = 0;
      chosen = null;
      restoreVolume(); // never leave the player muted when turning off
      assistOff();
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
    version: VERSION,
    get settings() {
      return { ...settings };
    },
    set(key, value) {
      if (!(key in DEFAULTS)) return false;
      settings[key] = value;
      saveSettings();
      if (key === "enabled") setEnabled(value);
      if (key === "cleanMode" && !value) restoreVolume();
      return true;
    },
    get picks() {
      return picks;
    },
    get chosen() {
      return chosen;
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
    get canBlend() {
      return canBlend;
    },
    refresh,
    choose,
    mixNow,
    blend,
    openPanel,
    closePanel,
    rank,
    score,
    _payload: payloadFor,
    _html: () => bodyHTML(),
    _placement: placement,
    _recipe: getRecipe,
    _ranked: getRanked,
    _pickRecipe: pickRecipeFromRanked,
    _handOver: handOver,
    remember,
    get _recent() {
      return [...recent];
    },
    _product: () => productType,
    _censor: { tick: censorTick, windows: () => [...cens.windows], muted: () => cens.muted },
    _muteWindows: muteWindows,
    _fetchLyrics: fetchLyrics,
    _cleanVersion: findCleanVersion,
    _xfade: xfadeGet,
    _assist: { on: assistOn, off: assistOff },
  };

  refreshProduct();
  if (settings.enabled) assistOn();
  log(`ready · v${VERSION} · engine: ${canBlend ? "beat-match available" : "none (queue picks only)"}`);
  return window.DJAi;
})();