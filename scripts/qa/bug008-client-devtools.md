# BUG-008 client per-frame cost: static evidence + manual DevTools A/B procedure

No browser automation exists in this repo, so client frame time must be captured
on the playtest machine with the procedure below. Server/network and headless
simulation numbers come from `scripts/qa/bug008-world-bench.ts` and
`scripts/qa/bug008-baseline.mjs`.

## A. Static per-frame / per-patch work (current code, baseline)

| # | Work item | Where (file:line) | Frequency | Notes |
| :-- | :--- | :--- | :--- | :--- |
| 1 | Ticker callback: accumulator loop can call `fixedTick()` 0..N times, then `renderFrame()` | `packages/client/src/main.ts:1221-1229` | every rAF frame | `deltaSeconds` capped at 0.25 s; a 100 ms frame runs ~3 `fixedTick()` calls (input sends) at once. |
| 2 | `fixedTick()`: builds/sends input frame, `renderer.screenToWorld()` | `packages/client/src/main.ts:1068-1109` (1078), `packages/client/src/render/scene.ts:270-278` | 30 Hz (accumulator) | `screenToWorld` calls `canvas.getBoundingClientRect()` every tick (layout read). |
| 3 | `renderFrame()` orchestrates update, minimap, HUD, ground tooltip | `packages/client/src/main.ts:1164-1219` | every rAF frame | Calls below all run unconditionally each frame. |
| 4 | `renderer.update()` -> `updatePlayers` clears/redraws each player `Graphics` (circle+stroke + 2 HP-bar rects) | `packages/client/src/render/scene.ts:150-166`, `306-347` (317-337) | every rAF frame | Per player: 1 `clear()` + 4 draw ops; creates/destroys `Graphics` on enter/leave. |
| 5 | `renderer.update()` -> `updateProjectiles` clears/redraws every pooled projectile `Graphics` (circle+stroke) | `packages/client/src/render/scene.ts:349-376` (362-366) | every rAF frame | Per visible projectile: 1 `clear()` + 2 draw ops. |
| 6 | `renderer.update()` -> `drawExtras` clears one shared `Graphics` and redraws all puddles/walls/drops/stones/mobs (telegraph + body + 2 HP rects)/mobProjectiles/hooks/fuses | `packages/client/src/render/scene.ts:168-268` (170) | every rAF frame | Re-tessellates every extra each frame even when unchanged. Static map drawn once (`280-304`). |
| 7 | `drawMinimap()` clears a 180x180 2D canvas and redraws bounds + all mobs/stones/players | `packages/client/src/main.ts:1111-1162` (1118), `packages/client/index.html:21`, `packages/client/src/style.css:430-441` | every rAF frame | Canvas is 180x180 backing pixels (not DPR-scaled). |
| 8 | `updateSpellBoxes()` writes DOM classes/style/text for LMB+RMB boxes | `packages/client/src/main.ts:564-648` (581-615, 617-648) | every rAF frame | `classList.remove/add`, `style.height`, `timer.hidden`, `textContent` runs even when no cooldown/unchanged. |
| 9 | Ground tooltip: `document.elementFromPoint(x, y)` hit-test | `packages/client/src/main.ts:1193-1218` (1200) | every rAF frame (when alive/spawned and overlay hidden) | Forces style/layout hit testing; additionally `screenToWorld` (`1203`) does another `getBoundingClientRect`. |
| 10 | HUD updates on each state patch: status/hp/stamina/spell/runes/stone pips/overlay/banner text & classes; `.bar__fill` width transition 80 ms | `packages/client/src/main.ts:737-786`, `788-818`, `861-928`, `976-980`; `packages/client/src/style.css:352-357` | 20 Hz patches (observed ~16 Hz, see baseline) | Width transition keeps bars animating between patches. |
| 11 | `backdrop-filter: blur` over the WebGL canvas | `packages/client/src/style.css:89` (`.vitals-card`), `100-116` (`.rune-box`, `.spell-box`: 4 rune + 2 spell boxes), `475` (`.overlay` when visible), `640` (`.test-panel`) | always while visible | Each blurred layer over a continuously repainting canvas forces backdrop readback/blur compositing every frame on top of WebGL drawing. |
| 12 | WebGL renderer init | `packages/client/src/render/scene.ts:139-148` | once | `antialias: true`, `resizeTo: window`, no explicit `resolution`/`autoDensity`; Pixi v8 default `resolution: 1` (`node_modules/pixi.js/lib/rendering/renderers/shared/system/AbstractRenderer.mjs:321`), so canvas backing size follows CSS pixels, not DPR (verify in browser). |
| 13 | Presentation cadence (not per-frame cost): interpolation buffer + extras from latest snapshot | `packages/client/src/net/state.ts:15`, `286-396` (322, 394) | per patch | Remote players/projectiles sampled at latest tick - 100 ms; extras jump at latest snapshot; no local cast/explosion prediction. |

## B. Manual DevTools A/B procedure (run on the playtest machine)

Record for every run: browser + version, OS, CPU/GPU (if known), window size,
`devicePixelRatio`, URL (localhost vs LAN), `/test` vs `/`, player count, dev
(`npm run dev`) vs built preview (`npm run deploy`).

1. Start the game (`npm run dev`, or `npm run deploy` for the built client) and
   open `/test` (or `/` with 2+ tabs/clients). Enter the arena so the HUD,
   minimap, and game canvas are active.
2. Open DevTools (F12) -> Console. Paste the snippet below and call
   `window.__bug008Run('baseline')`. Keep the game in a repeatable input routine
   during the 10 s sample (e.g., hold W + LMB and sweep the mouse).
3. Repeat the same input routine for each A/B condition, applying the listed
   Console command before the run:
   - `backdrop-off`: disable all `backdrop-filter` layers (removes blur compositing).
   - `minimap-hidden`: `document.querySelector('#minimap').style.display='none'`
     (removes minimap paint/composite; JS `drawMinimap` still runs, so also check
     the Performance panel flame chart).
   - `no-antialias`: cannot be toggled live without code change; use
     `chrome://flags` GPU rasterization / DevTools Rendering settings or record
     with hardware acceleration disabled as a coarse proxy.
   - `dpr-res`: Device toolbar (Ctrl+Shift+M) at DPR 1 vs DPR 2, and viewport
     1280x720 vs 1920x1080 (note Pixi default resolution may stay 1).
   - `dev-vs-preview`: same scenario on `npm run dev` (Vite dev) vs
     `npm run deploy` (built preview).
4. For each condition also record a 10 s Performance panel profile
   (Scripting vs Rendering vs Painting, long tasks, frame rate) and note flame
   chart entries `renderFrame`, `drawMinimap`, `updateSpellBoxes`,
   `SceneRenderer.update`, `document.elementFromPoint`.

Console snippet (self-contained, ~10 s sample; prints JSON):

```js
window.__bug008Run = (label, durationMs = 10000) =>
  new Promise((resolve) => {
    const longTasks = [];
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longTasks.push(e.duration);
    });
    try { obs.observe({ type: 'longtask', buffered: false }); } catch {}
    const deltas = [];
    let last = performance.now();
    const start = last;
    const step = (t) => {
      deltas.push(t - last);
      last = t;
      if (t - start < durationMs) requestAnimationFrame(step);
      else {
        obs.disconnect();
        const q = (arr, p) => {
          const s = [...arr].sort((a, b) => a - b);
          return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : 0;
        };
        const r = (v) => Math.round(v * 100) / 100;
        const mean = deltas.reduce((a, v) => a + v, 0) / Math.max(1, deltas.length);
        const out = {
          label,
          frames: deltas.length,
          fps: r(1000 / mean),
          frameMs: { mean: r(mean), p50: r(q(deltas, 0.5)), p95: r(q(deltas, 0.95)), p99: r(q(deltas, 0.99)), max: r(Math.max(...deltas)) },
          longTasks: { count: longTasks.length, p50: r(q(longTasks, 0.5)), p95: r(q(longTasks, 0.95)), max: r(longTasks.length ? Math.max(...longTasks) : 0) },
          dpr: devicePixelRatio,
          viewport: [innerWidth, innerHeight],
          canvas: (() => { const c = document.querySelector('#app canvas'); return c ? [c.width, c.height] : null; })(),
        };
        console.log(JSON.stringify(out));
        resolve(out);
      }
    };
    requestAnimationFrame(step);
  });
```

A/B helpers:

```js
// Disable every backdrop-filter layer:
document.querySelectorAll('*').forEach((el) => {
  if (getComputedStyle(el).backdropFilter && getComputedStyle(el).backdropFilter !== 'none') el.style.backdropFilter = 'none';
});
// Hide minimap (reload page to restore):
document.querySelector('#minimap').style.display = 'none';
```

Interpretation guide:
- If `frameMs.p95` drops sharply with `backdrop-off` and Performance shows
  Rendering/Compositing dominating -> blur layers are the bottleneck.
- If `frameMs` stays high while `drawMinimap`/`SceneRenderer.update` dominate
  Scripting -> per-frame Graphics re-tessellation / minimap / HUD writes.
- If frame time is fine but casts still feel late -> presentation latency
  (patch cadence ~16 Hz observed on Windows + 100 ms interpolation + no local
  cast VFX), not client frame rate.
