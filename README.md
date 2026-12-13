<p align="center">
  <img src="assets/banner.svg" alt="DJ Mix: real DJ transitions in Spotify. Overlapped, beat-matched, tempo-synced." width="100%">
</p>

<p align="center">
  <a href="#install"><img alt="Spicetify extension" src="https://img.shields.io/badge/spicetify-extension-1ed760?style=for-the-badge&labelColor=0a0e0c"></a>
  <a href="https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ranveerthapar025-bit/spicetify-DJ-MOD-automix?style=for-the-badge&labelColor=0a0e0c&color=1ed760&label=release"></a>
  <img alt="Tested on Spotify 1.3.9" src="https://img.shields.io/badge/tested_on-spotify_1.3.9-1ed760?style=for-the-badge&labelColor=0a0e0c">
  <a href="#spotify-free-accounts"><img alt="Works on Spotify Free and Premium" src="https://img.shields.io/badge/works_on-free_%2B_premium-1ed760?style=for-the-badge&labelColor=0a0e0c"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-windows-1ed760?style=for-the-badge&labelColor=0a0e0c">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1ed760?style=for-the-badge&labelColor=0a0e0c"></a>
</p>

<h3 align="center">Your playlists, mixed like a DJ set.</h3>

<p align="center">
  The Spotify desktop app has a beat-matching transition engine hidden inside it.<br>
  <b>DJ Mix</b> switches it on for every song you play: the next track slides in on the beat,<br>
  its tempo locks to the one that's playing, and the two blend like a real DJ mix. No dead air. No hard cuts.<br>
  <sub>The engine plays on Spotify Free too, so the standalone AI DJ blends there. DJ Mix's older path still uses a <b>Smooth fade</b> instead.</sub>
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> &nbsp;·&nbsp;
  <a href="#using-it"><b>Using it</b></a> &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a> &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

> [!TIP]
> **New: works on Spotify Free without Premium.** The automix engine isn't gated behind Premium in this build, so the standalone AI DJ beats the same tracks on a free account that it does on a paid one. For the few pairs Spotify has no transition for, it turns on your own crossfade and jumps in tight instead of hard-cutting. See [AI DJ on Free accounts](#ai-dj-on-free-accounts).

## Crossfade vs DJ Mix

|  | Spotify crossfade | **DJ Mix** |
| :-- | :-- | :-- |
| **When the next song starts** | A fixed number of seconds before the end, for every song | At the mix point Spotify's engine picks for that exact pair of songs |
| **Beats** | Two songs on top of each other, usually off-beat | Lined up bar for bar whenever the engine can beat-match the pair |
| **Tempo** | Untouched | The incoming song is sped up or slowed down a touch to lock in |
| **What you hear** | One song fading out while another fades in | An overlap that sounds like a DJ blend |
| **On Spotify Free** | The same fixed-length fade | ✅ A smooth fade at Spotify's mix point, with the next song starting past its quiet intro (see [Free accounts](#spotify-free-accounts)) |

## The DJ Mix app

<p align="center">
  <img src="assets/app-live.png" alt="The DJ Mix app in Spotify's sidebar: Deck A now playing, Deck B up next, a countdown to the mix, a crossfader and the mix zone on a timeline" width="100%">
</p>

New in v0.6.0: DJ Mix gets its own page in Spotify's sidebar.

- **Live**: two decks (now playing and up next) with BPMs, a countdown to the mix, a crossfader that moves as the blend approaches, and the mix zone on a timeline. Mix now, Skip this mix and the on/off switch are one click away.
- **Setlist**: looks ahead 5, 10 or 20 songs in your queue and asks Spotify for every transition. You get a **set flow score**, how many pairs it can beat-match, the average tempo shift, and a badge per mix.
- **Mix Lab**: pick any two songs from your queue, or paste a Spotify link, and **hear how they'd blend**. It draws the overlap and shows BPMs, tempo change, bars and B's entry point. 🎲 picks a random pair. Includes a **fade shape playground** with four curves to choose from.
- **Settings**: every option, with toggles, sliders and live curve previews.
- **Stats**: all-time totals and your recent mixes with dates.

<p align="center">
  <img src="assets/app-lab.png" alt="The Mix Lab: song A and song B pickers, the transition recipe drawn as two overlapping lanes, and the fade shape playground" width="49%">
  <img src="assets/app-setlist.png" alt="The Setlist tab: flow score, beat-matchable count and every upcoming transition with badges" width="49%">
</p>
<p align="center"><sub>Screenshots from the preview harness. Song names and numbers are examples.</sub></p>

## Features

- 🖥️ **Its own app page** in Spotify's sidebar: live decks, setlist forecast, Mix Lab, settings and stats (see above).
- 🧪 **Mix Lab**: hear the transition between any two songs, not just the next one.
- 〰️ **Fade shapes**: equal-power, linear, S-curve or late-drop, for Smooth fades.
- 💿 **Windows installer**: a proper setup wizard that checks for Spotify, installs Spicetify if you need it, and gives you a one-click **Repair** for after Spotify updates.
- 🎚️ **Beat-matched overlaps** — every transition comes from Spotify's own automix engine, the one built for its playlist Mix feature.
- 🥁 **Tempo sync** — the incoming song is nudged by a percent or two so the beats stay locked through the blend.
- 🆓 **Works on Spotify Free** — the automix engine plays without Premium in this build, so the standalone AI DJ blends on a free account just like a paid one. The older DJ Mix path still switches to a **Smooth fade** on Free.
- 🛟 **No more hard cuts** — pairs Spotify has no transition for get your crossfade turned on and a tight jump-in instead of an abrupt change.
- 🔗 **Seamless chaining** — once the first mix fires, DJ Mix keeps mixing song after song without restarting playback, so there's no stutter between mixes.
- ⏭️ **Your controls still work** — seek, skip and back all work mid-mix and drop you back into your playlist at the right spot.
- 🪟 **Works when minimised** — timing runs on a background Worker clock, so mixes land on time even with Spotify in the tray.
- 📍 **See the mix coming** — a glowing zone on Spotify's seek bar shows exactly where the next blend lands and how long it lasts, with a live countdown in the panel.
- ⏩ **Mix now** — jump straight to the next blend instead of waiting for the end of the song.
- 🙅 **Skip this mix** — let one song end normally, just this once (and undo it if you change your mind).
- 🎛️ **Mix filters** — only mix when Spotify can beat-match, and/or cap how much the tempo is allowed to change.
- 📜 **Mix history and stats** — your last mixes with BPMs and tempo change, plus all-time totals: mixes, % beat-matched, average tempo shift, minutes of blending.
- ⌨️ **Ctrl+Alt+D** — toggle DJ Mix from anywhere in Spotify.
- 🔊 **Volume-safe fades** — touch the volume slider mid-fade and DJ Mix backs off; seek, skip or even a crash puts your volume back.
- 🔔 **Mix notifications** — `🎧 Mixing into <song> · beat-matched (+1.6% tempo)` or `🎚️ Fading into <song>`, if you want them.
- 🪶 **One file** — a single JavaScript file. No servers, no accounts, nothing talks to anything except Spotify.

## Install

**You need**

1. The **Spotify desktop app** from [spotify.com/download](https://www.spotify.com/download). The Microsoft Store version doesn't work with Spicetify.
2. **[Spicetify](https://spicetify.app/docs/getting-started)** installed and applied at least once.

### Easiest — Windows installer (recommended)

1. Download **`DJMix-Setup-<version>.exe`** from the [latest release](https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest).
2. Run it and click through the wizard. It checks for Spotify, offers to install Spicetify if you don't have it, installs the DJ Mix app, swaps out any older DJ Mix, and restarts Spotify.
3. Click **DJ Mix** in Spotify's sidebar.

It installs for your user only (no admin prompt) and keeps your settings, history and stats. If a Spotify update removes DJ Mix, run **Repair DJ Mix** from the Start menu. To uninstall, use **Settings → Apps → DJ Mix for Spotify**.

<sub>Windows SmartScreen may warn about an unsigned installer from a small project. Click <b>More info → Run anyway</b>, or use one of the manual installs below.</sub>

### Spicetify Marketplace (extension only)

Open **Marketplace** in Spotify's sidebar, go to **Extensions**, search **DJ Mix** and click **Install**. You get mixing and the playbar panel, but not the app page.

### AI DJ, standalone extension (`djai.js`)

This is the one-file AI DJ. It runs on its own — no `djmix.js`, no app — and **never changes your volume**; Spotify's own automix engine does the blend. Install it and leave the older `djmix.js` / `djmix-ai.js` pair disabled (the files can stay on disk). Running them alongside re-introduces the volume handling this replaces.

```powershell
$dir = "$env:APPDATA\spicetify\Extensions"
New-Item -ItemType Directory -Force $dir | Out-Null
Invoke-WebRequest "https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest/download/djai.js" -OutFile "$dir\djai.js"
spicetify config extensions djai.js
spicetify apply
```

On macOS/Linux swap in:

```bash
mkdir -p ~/.config/spicetify/Extensions
curl -fsSL https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest/download/djai.js \
  -o ~/.config/spicetify/Extensions/djai.js
spicetify config extensions djai.js
spicetify apply
```

Then reload Spotify. See [AI DJ (standalone)](#ai-dj-standalone) for what it does. Manually installed extensions never appear in the Marketplace's Extensions list — only Marketplace installs are listed there — so manage this one with `spicetify config extensions`.

### App, manual install (any OS)

Download **`DJMix-App-<version>.zip`** from the latest release and unzip it so you have `CustomApps/djmix/` inside your Spicetify folder (`%APPDATA%\spicetify` on Windows, `~/.config/spicetify` on macOS/Linux). Then run:

```bash
spicetify config extensions djmix.js-   # only if you had the old standalone extension
spicetify config custom_apps djmix
spicetify apply
```

The app includes the DJ Mix extension, so you don't need `djmix.js` separately.

<sub>No Marketplace yet? See the <a href="https://spicetify.app/docs/customization/marketplace">Spicetify Marketplace docs</a>, or use the one-paste install below.</sub>

### Quick install — Windows

Paste this into PowerShell:

```powershell
$dir = "$env:APPDATA\spicetify\Extensions"
New-Item -ItemType Directory -Force $dir | Out-Null
Invoke-WebRequest "https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest/download/djmix.js" -OutFile "$dir\djmix.js"
spicetify config extensions djmix.js
spicetify apply
```

Spotify restarts with DJ Mix running. That's it.

<details>
<summary><b>macOS / Linux</b> (untested so far)</summary>

<br>

```bash
mkdir -p ~/.config/spicetify/Extensions
curl -fsSL https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/releases/latest/download/djmix.js \
  -o ~/.config/spicetify/Extensions/djmix.js
spicetify config extensions djmix.js
spicetify apply
```

Nothing in the code is Windows-specific, but it has only been tested on Windows. If your Spotify build lacks the beat-match engine, DJ Mix falls back to Smooth fade instead of breaking anything.

</details>

<details>
<summary><b>From a clone</b> (for hacking on it)</summary>

<br>

```powershell
git clone https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix.git
cd spicetify-DJ-MOD-automix
powershell -ExecutionPolicy Bypass -File .\deploy.ps1
```

`deploy.ps1` copies `djai.js` into Spicetify's Extensions folder, enables it, drops `djmix.js` / `djmix-ai.js` from the enabled list, and runs `spicetify apply`. It finds the Spicetify CLI even in a terminal opened before Spicetify was installed. Run it again after every edit.

**Working on the app?** Serve the repo (`python -m http.server`) and open `tools/preview.html`. It runs the real extension and app against a fake Spotify player, so you don't need to restart Spotify. Add `?free=1` to act as a Free account, or `?speed=4` to fast-forward time.

**Building a release:** `.\build.ps1` writes the app folder, the zip, `djmix.js` and the installer (needs [Inno Setup 6](https://jrsoftware.org/isdl.php)) into `dist\`.

</details>

### Updating

- **Marketplace:** update DJ Mix from Marketplace's Extensions tab.
- **Quick install:** run the `Invoke-WebRequest` line again (or the `curl` line on macOS/Linux), then `spicetify apply`. It always fetches the latest release.

### Uninstall

Installed with the installer? Use **Settings → Apps → DJ Mix for Spotify → Uninstall**. Otherwise:

```powershell
spicetify config custom_apps djmix-
spicetify config extensions djmix.js- djmix-ai.js- djai.js-
spicetify apply
```

(`djai.js` is the standalone AI DJ; drop whichever of these you have enabled.)

## Using it

Play any playlist or album and let it run. A glowing zone appears on Spotify's seek bar where the next mix will land: **green** for a beat-matched mix, **blue** for a smooth fade. When the song reaches it, the next song blends in.

Click the **DJ Mix button** in the playbar to open the panel. It shows the next mix live: when it lands, a countdown, how long the overlap or fade is, both BPMs and the tempo change, plus which engine is running and why.

<p align="center">
  <img src="assets/panel.svg" alt="The DJ Mix panel with a live countdown, the engine status line, Mix now and Skip this mix buttons, engine settings, beat-match filters, recent mixes and all-time stats; next to it the beat-match and smooth-fade notifications, Spotify's seek bar with a green beat-match zone and a blue fade zone, and the Ctrl+Alt+D shortcut" width="100%">
</p>
<p align="center"><sub>Illustration. Song name and numbers are examples.</sub></p>

| Setting | Default | What it does |
| :-- | :-- | :-- |
| **Mix songs like a DJ** | On | Turns mixing on or off. The playbar button lights up while it's on. |
| **Show a notification on each mix** | On | Pops up the song that's mixing in and the tempo change. |
| **Show the next mix on the seek bar** | On | Draws the upcoming mix point and overlap on Spotify's progress bar. |
| **Mix engine** | Auto | **Auto** beat-matches when your account supports it and smooth-fades otherwise. **Beat-match (Premium)** never fades. **Smooth fade** always fades. Picking Auto again retries beat-match after a failure. |
| **Fade songs beat-match can't mix** | On | Queued songs and pairs with no transition get a smooth fade instead of a hard cut. |
| **Fade length** | 6s | How long the smooth fade-out lasts (3/6/9/12s). |
| **Start the next song past its quiet intro** | On | In a smooth fade, start the next song at the entry point Spotify's engine picked. |
| **Only mix when Spotify can beat-match** | Off | Songs Spotify can only crossfade change normally instead (beat-match engine only). |
| **Largest tempo change allowed** | Any | Skip mixes that would speed up or slow down the next song by more than ±2/4/6/8% (beat-match engine only). |

The panel also has **⏩ Mix now** (jump to a few seconds before the next mix point) and **Skip this mix** (let the current song end normally), plus your **recent mixes** and **all-time stats**. <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> turns DJ Mix on or off.

Settings are saved and survive restarts.

### What gets mixed

| When… | DJ Mix… |
| :-- | :-- |
| the next song comes from the playlist or album you're playing | **mixes it** |
| the next song is one you added to the queue | smooth-fades into it (beat-match can't reach the queue) |
| repeat-one is on | stays out of the way |
| it's a podcast or audiobook episode | stays out of the way |
| Spotify has no transition for that pair of songs | smooth-fades over the last few seconds |
| you're on Spotify Free | DJ Mix smooth-fades at Spotify's mix point; the standalone AI DJ still blends |
| Spotify can only crossfade the pair and **Only mix when Spotify can beat-match** is on | changes song normally |
| the tempo change is bigger than your **Largest tempo change allowed** | changes song normally |
| you pressed **Skip this mix** | lets that one song end normally, then carries on mixing |
| **Fade songs beat-match can't mix** is off | queued songs and pairs with no transition change normally |
| you seek, skip or go back mid-session | hands you back to your playlist at that spot and keeps mixing from there |
| you add songs to the queue while it's mixing | picks them up after your next seek or skip |

When a song isn't going to be mixed, the panel tells you why.

### Spotify Free accounts

In this Spotify build the beat-match engine plays on Free accounts too — the standalone AI DJ proves it, so it blends on Free just as it does on Premium. The older DJ Mix path was built around the assumption that it doesn't, and still switches to Smooth fade here:

1. It reads your account type at startup and goes straight to **Smooth fade** on Free.
2. If the account type can't be read, it checks that the player actually entered mix mode after each beat-match. If not, it rescues that same transition with a fade and uses Smooth fade from then on.

**What Smooth fade does:** it still asks Spotify's engine for the transition, fades the outgoing song out with an equal-power curve starting at the mix point, skips, starts the next song at the entry point the engine chose (usually past a quiet intro) and fades it in. Spotify's desktop player only plays one song at a time on Free, so two songs can't truly overlap. This is the closest it gets.

Grab the volume slider during a fade and DJ Mix stops and leaves your volume alone. Seek or skip and the volume goes straight back. If Spotify closes mid-fade, your volume is restored the next time it starts.

## AI DJ (standalone)

`djai.js` is self-contained: no `djmix.js`, no app, no other files. It reads the queue — your up-next list *and* anything you've explicitly queued — and, unless you turn it off, widens the search to Spotify's recommender and your liked songs so a short queue never starves the picker. It asks Spotify's own automix engine how each candidate would really blend with what's playing, and picks the next track. Then it hands the job to that same engine, which does the beat-matched overlap itself.

The rule that matters: **it never changes your volume.** There is no volume call anywhere in it. The earlier DJ Mix crossfade pair adjusted volume during a fade and could leave it stuck low mid-mix; this one leaves the blend entirely to Spotify's engine, so your volume slider is never touched.

**Blend length.** Spotify's engine quietly ranks several transitions for each pair — its default 4-bar handover plus longer **8- and 16-bar** versions, up to its ~35s cap — and it scores the short ones higher. `djai.js` reads that whole ranking and, in **Auto** (the default), takes the *longest* blend that still keeps most of the engine's top score (60% or better). So the default outcome is a real, sustained mix rather than the 4-bar handover the engine would pick on its own. Pin a length with the panel's **blend length** select: Auto (longest good blend), 4 bars (~7s), 8 bars (~15s) or 16 bars (~30s). Not every pair offers 16 bars — some top out at 8, and tracks with no beat grid get no blend at all — so `djai.js` also reports each pair's ceiling and prefers pairs that can actually mix. Longer blends start earlier in the outgoing song and commit later, so the picker is asked for its choice earlier and the landing watch waits for the full overlap.

- **Without an API key** a local planner ranks candidates by **BPM, harmonic key (Camelot), energy and overall vibe** — plus how cleanly Spotify can blend the pair — so the picks work offline. Mixing wins ties: a pair with a long beat-matched overlap outranks a shorter one, and a track Spotify can't blend at all drops to the bottom while auto-mix is on, so "song after another" becomes a last resort rather than the default.
- **With an API key** a tool-calling model makes the call and explains it in one line. The panel takes a key, a model chain and a **provider base URL**, so any OpenAI-compatible endpoint works — [Surplus Intelligence](https://api.surplusintelligence.ai), [OpenRouter](https://openrouter.ai), OpenAI, Gemini's compat endpoint, or your own. Requests go straight from your Spotify client to the provider.
- The playbar gets an **AI DJ** button (`Ctrl+Alt+A`).
- Enable it on its own: `djai.js` should be in `spicetify config extensions`; `djmix.js` and `djmix-ai.js` should **not** be. Leave them disabled — running the DJ Mix pair alongside brings the volume handling back.

### Where picks come from (and why they don't loop)

By default `djai.js` looks wider than the queue: it asks Spotify's recommender for the current playlist/album and shuffles through your liked songs, so a short queue never runs dry. Queue tracks still come first — discovery tracks only fill the rest, and only when the queue doesn't already cover them. Untick **pull picks from Spotify, not just the queue** in the panel to stay queue-only.

To stop the planner circling back on the same handful of songs, every track that reaches the decks is remembered in `localStorage` (`djai:recent`, the last 24) and the most recent 12 are held out of the candidate pool for a while. So the AI keeps moving forward through your music instead of re-picking what it just played, even across a long session or a page reload.

### Clean mode (censor swears)

Tick **mute swears using synced lyrics** and `djai.js` becomes a censor. It reads Spotify's own **time-synced lyrics** for whatever is playing, works out when each swear is actually sung (each line's duration is spread across its words by length, so the mute lands on the word, not the whole line), and **ducks the volume for just those milliseconds** — a hard mute on the swear, then straight back up. Look-alike words ("class", "pass", "bass", "cocktail") are left alone. No AI, no API key: it's just the lyrics Spotify already shows plus the playhead.

When a song has **no synced lyrics** (so the words can't be timed), it falls back to the **clean release**: the AI's next pick is looked up on Spotify and, if a non-explicit version of the same song exists, that is queued instead. Some songs simply have no clean release — only the explicit one is in the catalogue — and those play as-is or get muted, whichever applies. Honest about it either way.

This is the **only** part of `djai.js` that touches your volume. It is **off by default**, it never runs while the feature is off, and it always puts the slider back exactly where it found it — across pauses, track changes and seeking, and even if the app closes mid-mute (the level is written to `localStorage` first and restored on the next start, so a crash can't leave you silent).

**Blend vs. queue, honestly.** Spotify's automix engine only transitions *context* tracks — the ones in the playlist or album you pressed play on. So:

| Next track is… | What `djai.js` does | What you hear |
| :-- | :-- | :-- |
| the literal next playlist track | nothing extra — the engine mixes it at the mix point | a true beat-matched overlap |
| a different pick | queues it, then fires the engine's transition at the chosen mix point | a real beat-timed blend, 16 bars (~30s) in Auto when the pair allows it |
| a track Spotify can't beat-match | queues it, turns your crossfade on and jumps in at the entry point | a soft handover, not a hard cut |

The panel labels each pick `mix` or `fade` instead of promising a blend it can't deliver. **Blend now** jumps to that pair's mix point and fires immediately, so you don't have to wait out the track.

### AI DJ on Free accounts

**No Premium needed.** The automix engine is not gated behind Premium in this build — the same transition path fires on a Free account, so the picks blend there too. Both fallbacks below are engine-side, so **neither touches your volume**.

For the pairs Spotify has no transition for *at all* (some tracks have no beat grid), `djai.js` falls back to a **tight handover**: it queues the pick, then — only if **crossfade assist** is on and your crossfade was off — turns Spotify's own crossfade on for 6 s, skips straight into the pick and seeks past its quiet intro. Your crossfade setting is remembered in `localStorage` and put back exactly as it was when you turn AI DJ off. Untick **crossfade assist** in the panel to leave Spotify's crossfade alone; the handover then jumps in on a hard cut on the phrase. Turn off **tight handover** to let the song run to its end before the pick starts instead.

**`returnToContext` is off by default.** Staying in automix mode after a blend and chaining the next transition from there sounds seamless; handing control back to the normal player on every mix stuttered, and skipping by the preview's internal uid dropped playback back to the old track from position 0. Off is the default, so the blend lands and keeps chaining. Turn it on only if you want control handed back after each mix and can live with seek/skip jumping.

**Marketplace note:** only extensions installed *through* the Marketplace appear in its Extensions list. A hand-installed `djai.js` runs fine but won't show up as installed there — manage it with `spicetify config extensions`.

`node tools/test-ai-standalone.mjs` runs the headless suite (40 checks) against the same fake player as `tools/preview.html`.

## AI DJ (companion extension, superseded)

The older `djmix-ai.js` does the same *picking* job but only as a companion to `djmix.js`, and it shares that extension's fade engine — the one that adjusted volume. It's kept for reference; prefer the standalone `djai.js` above. Install it with `spicetify config extensions djmix.js djmix-ai.js && spicetify apply`.

`node tools/test-ai.mjs` runs the companion's headless suite (19 checks) against the same fake player.

## How it works

<p align="center">
  <img src="assets/how-it-works.svg" alt="How DJ Mix works: 1 ask Spotify for the mix, 2 patch the preview signal, 3 fire right on time, 4 chain the whole queue" width="100%">
</p>

Spotify ships a native transition engine for its playlist **Mix** feature, but doesn't offer that feature on every account. The Mix editor can *preview* a transition between any two tracks, and that preview is played by the real audio engine. `djai.js` drives that preview path during normal listening and it fires on Free as well as Premium. The older DJ Mix extension still guards against Free by timing a smooth fade from the same recipe instead.

<details>
<summary><b>The details</b></summary>

<br>

1. **Ask.** `Spicetify.Platform.PlaylistMixingAPI.getAutoTransitionForTrackPair(current, next)` returns Spotify's recipe for the pair: where the overlap starts in each song, how long it lasts in milliseconds and bars, both BPMs, whether it's beat-matched, and the playback speed for the incoming song.
2. **Patch.** The preview goes to the player as the signal `automix-preview` with a protobuf payload that says *start 3000 ms before the overlap*. DJ Mix rewrites field 5 (start position) to the song's current position and zeroes field 6 (the relative flag), so the outgoing song carries on from exactly where it is. If the payload ever changes shape, it's left untouched.
3. **Fire.** 1.5 s before the mix point, DJ Mix calls `playTransitionPreview`, with the editor's "pause first" and "stop the running preview" steps stubbed out so the music never stops. The clock runs in a Web Worker, because Spotify throttles normal timers to about once a second while it's minimised.
4. **Chain.** Going back to the normal player after each mix caused a ~270 ms stutter, so DJ Mix stays in automix mode and chains each next transition, following a snapshot of your up-next list (up to 150 songs). It hands control back to your real playlist only when you seek or skip, or at a song boundary when a pair has no transition. Spotify greys out seek and back in automix mode; DJ Mix keeps them working by routing them through that hand-back.
5. **Or fade.** When the player doesn't enter automix mode within a few seconds of a fire (Spotify Free), or the account type says Free, DJ Mix uses the Smooth fade engine. It fades the outgoing song out on an equal-power curve from Spotify's mix point, skips, seeks the next song to the recipe's entry point while it's silent, and fades it in. Your original volume is saved first and restored at the end, on any seek or skip, and on the next start if Spotify closed mid-fade.

</details>

## Troubleshooting

<details>
<summary><b>There's no DJ Mix button, or nothing happens</b></summary>

<br>

- Run `spicetify config extensions`. `djmix.js` should be in the list. If it isn't, run the install again.
- Run `spicetify apply` to re-inject it.
- After a Spotify update, Spicetify needs `spicetify backup apply` (see the [Spicetify FAQ](https://spicetify.app/docs/faq)).

</details>

<details>
<summary><b>A song didn't mix</b></summary>

<br>

Open the DJ Mix panel. The status line says why, for example *Next song is from your queue, so it plays normally*, *Repeat-one is on*, *Spotify has no transition for this pair*, *Spotify can't beat-match this pair (beat-matched only is on)* or *Tempo change +6.2% is over your 4% limit*. If a filter is blocking mixes you want, loosen it in the panel.

</details>

<details>
<summary><b>The green or blue zone doesn't show on the seek bar</b></summary>

<br>

Check **Show the next mix on the seek bar** is on in the panel. The zone only appears once a mix is planned for the current song, and it hides while a mix is playing. If Spotify changes its seek bar layout in an update, the zone may stop appearing; mixing itself still works.

</details>

<details>
<summary><b>Seeing what it's doing</b></summary>

<br>

```powershell
spicetify enable-devtools
```

Then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd> in Spotify and filter the console for `[DJ Mix]`. Every planned mix is logged with its recipe, and `__djmix.plan`, `__djmix.session`, `__djmix.settings`, `__djmix.history` and `__djmix.stats` show the live state.

The panel's **Engine** line shows which engine is in use and why. `__djmix.account`, `__djmix.engine` and `__djmix.fade` show the same in the console.

If the console says *This Spotify build has no beat-match engine; using Smooth fade*, your Spotify build doesn't include the engine. DJ Mix still smooth-fades.

</details>

<details>
<summary><b>It says "Mixing into…" but the songs don't overlap (Spotify Free)</b></summary>

<br>

That was the v0.4 behaviour on Free: the older DJ Mix path assumed the engine was Premium-only. It isn't — in this build the engine plays on Free too. The standalone `djai.js` blends on Free with no workaround needed. If you're still on the DJ Mix extension there, update to v0.5 at least; it detects Free and switches to Smooth fade instead of firing a blend that does nothing.

</details>

## Heads up

DJ Mix runs on undocumented parts of the Spotify app. Any Spotify update can change them. If the automix engine disappears, DJ Mix falls back to Smooth fade; smaller changes could stop mixing until the extension is updated.

**Tested with** Spotify 1.3.9.2055 · Spicetify 2.46.7 · Windows 11.

## License

[MIT](LICENSE). Use it, fork it, remix it.

<sub>Not affiliated with or endorsed by Spotify. Spotify is a trademark of Spotify AB.</sub>
