# Chaos Cup – Minigame Guide

Every minigame is one ES module `src/minigames/<id>.js` with a default-exported class extending
`Minigame` (`src/game/minigame.js`). `src/minigames/sumo.js` is the reference implementation –
read it first. The id must match the entry in `MINIGAMES` in `src/config.js`.

## 1. Lifecycle

`GameRunner` (`src/game/runner.js`) drives a game:

| phase       | what happens                                                                 |
|-------------|------------------------------------------------------------------------------|
| `loading`   | `initState()` → `build()` → shaders precompiled                              |
| `intro`     | how-to card; camera = `introCamera(t)` (slow orbit around `this.arena`)      |
| `countdown` | 3-2-1; camera driven by your `render()`                                      |
| `play`      | host runs `step(dt, inputs)` at a fixed 60 Hz until `state.over = true`      |
| `finish`    | banner `finishText()`, slow motion, sim frozen                               |
| `results`   | `results()` → places; winners cheer (`resultsCamera`), then next game        |

`render(dt)` runs every frame in every phase on every peer. `this.phase` / `this.playing` tell you
the current phase.

## 2. Skeleton

```js
import * as THREE from 'three';
import { Minigame } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, MOVE_DEFAULTS, BotBrain, steer } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';

const DURATION = 60;
const CFG = { ...MOVE_DEFAULTS, jumpButton: 'a' };

export default class MyGame extends Minigame {
  static meta = {
    id: 'mygame', title: 'Mein Spiel', music: 'mygame', duration: DURATION,
    howto: ['Satz 1 (was tun).', 'Satz 2 (Gefahr / Trick).', 'Satz 3 (wie gewinnt man).'],
    controls: { move: true, a: 'Springen', b: null },   // labels for touch buttons + intro card
  };
  initState() {             // deterministic: only this.rand + this.seed; runs on every peer
    this.layout();          // static layout → stored on `this`, NOT in state
    return { t: 0, over: false, p: this.players.map((_, i) => makeMover(i * 2 - 3, 0, Math.PI)), ev: [] };
  }
  async build() {           // scene, materials, scenery; runs on every peer
    setupStage(this.engine, this.scene, 'day', { radius: 12 });
    this.arena = { x: 0, y: 0, z: 0, r: 10 };
    this.addChars();
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
  }
  step(dt, inputs) { /* host only: mutate this.state, call this.emit(type, data) for one-shot fx */ }
  botInput(i, dt) { /* host only: return {x,y,a,b,aP,bP} */ }
  render(dt) { /* all peers: read this.state, update meshes, syncChar(), camera */ }
  onEvent(type, data) { /* all peers: sounds, particles, shakes, UI feed */ }
  hud() { return { timer: DURATION - this.state.t, scores: [...] }; }
  results() { return Minigame.rankBy(scores); }       // host only, places 1..n (ties share)
  finishText() { return 'Zeit um!'; }                  // optional banner
}
```

## 3. State & networking rules (important!)

The host simulates; clients only receive snapshots (30 Hz, interpolated) of `this.state`.

* `this.state` must be plain JSON (numbers, strings, booleans, arrays, objects). No class
  instances, no THREE objects, no `undefined`, no `NaN`.
* **Static layout is not state.** Build it in `initState()` from `this.rand` (seeded, identical on
  all peers) and store it on `this` (e.g. `this.tiles`, `this.path`). Only things that change go
  into the state.
* **Keys starting with `_` are host-only** – they are stripped from snapshots
  (`src/net/codec.js`). Use them for timers / AI memory / cooldowns that clients do not need.
  `render()`, `onEvent()` and `hud()` must never read `_` keys.
* Keep the snapshot small: **≤ 2500 bytes JSON for 4 players** (the Claude room transport has a
  4 KiB limit). Floats are rounded to 3 decimals automatically. Encode big grids as strings (one
  char per cell, e.g. `'0'..'4'`) and keep them ≤ ~1200 chars. Check `maxSnapBytes` in netsim
  tests.
* Clients replace `this.state` every frame with an interpolated copy: never cache anything inside
  the state on the render side. Render caches live on `this`.
* Interpolation (`deepLerp`): numbers are lerped, keys `yaw/rot/ang/rx/ry/rz/spin` as angles,
  jumps > 25 units snap. Keys `ev, over, phase, ph, rank, out, alive, id, seq, lap, score, gems,
  lives, turn, round` are never lerped. Integers that must not be lerped should live under such
  keys or inside strings/booleans. Override `lerpState(a, b, t)` if needed.
* **One-shot effects** (sounds, particles, shakes, feed messages) are host events:
  `this.emit('hit', { i, j })` in `step()`, handled in `onEvent(type, data)` on every peer
  (the host too). Keep event data tiny. Never play sounds or spawn particles directly in `step()`.
  Continuous visuals (e.g. a fuse spark that is always there) are derived from state in `render()`.
* Randomness: `this.rand` = layout (deterministic), `this.simRand` = host gameplay (bots,
  spawns). Never `Math.random()` in `step()`/`initState()` (fine for purely visual things).
* `state.t` is advanced by the runner after each `step()`. Use it as the game clock.
* Set `state.over = true` to end the game. Players: the game must work for **2, 3 and 4** players
  (`this.n`). Index `i` = `this.players[i]` = `this.chars[i]`.

## 4. Input

`inputs[i] = { x, y, a, b, aP, bP }` per player per tick (bots: from `botInput`). `x, y` stick
in −1..1 (`y` > 0 = stick down = towards the camera = +z for a default camera at yaw 0).
`a`/`b` = held, `aP`/`bP` = pressed this tick (edge, never missed). Sources: keyboard (WASD +
Space/Shift, arrows + `-`/`.`), Xbox controllers, iPad touch (floating stick + big A / B buttons).

* Design for **one main button (A)**, B is optional. Games with `controls.move: false` are
  one-button games: the whole touch screen half acts as A.
* Touch players have no precise analog control → be forgiving (aim assist, generous hitboxes,
  coyote time and jump buffering are built into `stepMover`).

## 5. Movement helpers (`src/game/controller.js`)

* `makeMover(x, z, yaw, y)` → `{x,y,z,vx,vy,vz,yaw,gr,gy,dash,dcd,stun,kb,coy,jb,alive,anim,inv}`
* `stepMover(p, inp, dt, world, cfg, ev)` – run/jump/dash/gravity; `world = { ground(x, z, maxY, p)
  → groundHeight|null, collide?(p, cfg), killY? }`. `ground` returns the highest walkable surface
  ≤ `maxY` under (x, z) or `null` (= falling). Pushes `'jump' | 'land' | 'dash' | 'fall'` into `ev`
  and sets `p.anim`. `p.alive = 0` below `killY`.
* `cfg` = `{ ...MOVE_DEFAULTS, ... }`: `speed, accel, friction, gravity, jumpVel, dashSpeed,
  dashTime, dashCooldown, dashEnd, jumpButton ('a'|'b'|null), dashButton, ice (0..1), knock,
  knockLift, dashKnock, restitution, radius, height, camYaw` (rotate stick by camera yaw).
  Per-player multipliers: `p.speedMul`, `p.jumpMul`.
* `collidePlayers(ps, cfg, onHit)` – body collisions; dash hits knock back (`onHit(i, j, strength,
  attackerIndex|-1)`). `knock(p, nx, nz, force, lift, replace)`.
* Bots: `BotBrain(this.simRand, skill)` – `tick(dt)` returns true when it is time to re-think,
  `reaction()` (seconds), `chance(p)`, `mem` (scratch object). `steer(p, tx, tz, slowRadius)`.
  Skill: 0.25 easy, 0.55 medium, 0.85 hard. Hard bots should be genuinely good, easy bots beatable
  by a child. Bots must not suicide stupidly.

## 6. Characters (`src/game/character.js`)

`this.chars[i]` are persistent `Character`s (the players' "Knubbel" figures with colour, hat, face).
Never dispose them. `this.addChars({ indicator })` adds them to the scene (indicator = coloured
ring at the feet, default on). API: `setVisible`, `setExpression('normal'|'happy'|'dizzy'|'angry'|
'sad'|'surprised'|'focused')`, `setIndicator(bool)`, `root` (THREE.Group, scale ≈ 1.4 units tall,
radius ≈ 0.55), `update(dt, st)` with `st = {x,y,z,yaw,vx,vy,vz,grounded,groundY,anim}`.
Animations: `idle run jump fall dash stun dead win lose cheer hold drive aim push swim duck`.
`this.syncChar(i, mover, dt, animOverride)` feeds a mover into a character (also handles the
win/lose poses in the results phase). Characters can be parented to other objects (e.g. sitting
in a kart: put `c.root` into the kart group and drive `c.update` with local coordinates, anim
`drive`) – restore with `addChars` semantics if you re-parent (the runner removes them from the
scene at the end; `removeFrom()` works for any parent).

## 7. Look & feel – the quality bar

The target look is an **animated-film / premium party-game look**: cute, saturated, soft light,
rounded shapes, lots of juice. Every game must look finished, never like a prototype.

* `setupStage(engine, scene, preset, opts)` gives sky dome + image-based lighting + sun with
  shadows + fog. Presets: `day sunset golden dusk night cave volcano arctic desert space`.
  Useful opts: `radius` (shadow frustum – keep it tight around the play area), `sunDir`
  (light direction override), `sunIntensity`, `envIntensity`, `envSky` (colour overrides for the
  lighting environment only), `fogNear/fogFar`, `fillColor`, `groundColor`, `rimIntensity`.
* Materials: `MeshStandardMaterial` / `MeshPhysicalMaterial` (clearcoat for candy/plastic,
  sheen for fabric), helpers in `src/engine/materials.js` (`toyMaterial, glossyMaterial,
  metalMaterial, glowMaterial, noiseNormalMap, noiseTexture, canvasTexture, checkerTexture,
  stripeTexture, gradientTexture`). Emissive colours > 1 bloom. Rounded geometry
  (`three/addons/RoundedBoxGeometry.js`, bevelled `ExtrudeGeometry`, lathe), no raw sharp boxes
  for hero objects. Use custom shaders (`onBeforeCompile` or `ShaderMaterial` with `fog: true`)
  where they add magic (water, lava, energy, glints).
* Scenery: the arena sits in a world – background props, distant silhouettes, sky. The intro
  camera orbits low around the arena, so the surroundings must look good from a low angle too.
* Juice: particles for every action (`engine.fx`: `burst('spark'|'star'|'smoke', x,y,z, opts)`,
  `dust`, `smokePuff`, `sparkle`, `explosion`, `splash`, `confetti`, `debris`, `ring`), camera
  shake (`engine.rig.shake(0..1)`), screen flash (`engine.flash(amount)`), slow motion
  (`engine.slowMo(scale, seconds)`), squash/stretch, anticipation, telegraphing of hazards
  (blinking, shaking, warning decals, shadows of falling objects).
* Post grading per game via `this.engine.post.params` (reset before every game): `exposure,
  bloomStrength, bloomThreshold, saturation, contrast, vignette, ca` … – tune to the scene.
* Camera: call `this.engine.rig.frame(points, { yaw, pitch, fov, margin, minDist, maxDist })`
  every frame in `render()` (it only sets goals, the rig smooths). Frame all relevant players /
  the arena; the whole action must always be visible on a single screen (shared-screen game!).
  Set `this.arena = {x,y,z,r}` for the default intro/results cameras, or override
  `introCamera(t)` / `resultsCamera(t)`. `this.engine.rig.lambda` = follow stiffness.
* Readability first: players must always see where they are (indicator rings, outlines,
  contrasting floor), what is dangerous and what to do.

## 8. Audio (`this.audio`, may be null in tests – always use `?.`)

```js
this.audio?.sfx('jump', { x: p.x, vol: 0.8, pitch: 1 });   // x = world x for stereo pan
const h = this.audio?.loop('engine', { vol: 0.4, pitch: 1 }); h?.set({ pitch: 1.3 }); h?.stop();
this.audio?.songIntensity(1);   // extra music layer for a tense ending
```

Music is started by the runner (`meta.music` = the game id). Song ids: `menu sumo bodenlos
farbschlacht juwelen bombe laser turmbau schnellzieher kart lava podium`.

SFX catalogue (use only these names – the audio module implements exactly this list):

| group     | names |
|-----------|-------|
| UI/flow   | `click hover back join leave ready count go whistle win lose fanfare drumroll applause cheer point tick roulette pop swoosh error` |
| movement  | `jump land dash step bump boing whoosh slide` |
| world     | `crack crumble shatter splash splashBig fallout explosion fuse beep pickup gem coin powerup zap laser shoot paint splat thud stack perfect wobble collapse engine boost skid item lava sizzle bubble gong bang tension wind rise` |

Loopable (for `audio.loop`): `fuse engine laser lava tension wind drumroll`.

## 9. UI hooks

* `hud()` → `{ timer?: seconds left, scores?: [string|number per player], status?: ['out'|''
  per player], info?: string (centre line), bars?: [0..1 per player] }`. Shown at the top.
* `finishText()` → banner text when the game ends (e.g. `'Rot gewinnt!'`, `'Zeit um!'`).
* `this.ctx.app?.ui?.feed(text, colorIdOrCss)` – small event feed line ("Blau ist raus!").
* `this.ctx.app?.ui?.floatText(x, y, z, text, colorIdOrCss)` – floating text at a world position
  (e.g. `+1`, `PERFEKT!`).
* `this.ctx.app?.input?.rumble?.(this.players[i].device, strength, ms)` – controller rumble.
* Player names: `this.players[i].name`, colour id `this.players[i].color` (see `COLORS` in
  config for hex values).

## 10. Results

`results()` (host) returns places per player (1 = best, ties share a place). Helpers:
`Minigame.rankBy(scores, higherIsBetter)`, `Minigame.rankByElimination(n, outOrder, survivors)`.
Party points: 1st = 3, 2nd = 2, 3rd = 1.

## 11. Performance budget (iPad Air M1/M2 must hold 60 fps)

* ≤ 300 draw calls incl. the shadow pass (`renderer.post.stats.calls`), ≤ 400k triangles.
* Use `InstancedMesh` for repeated things, merge static scenery
  (`three/addons/BufferGeometryUtils.js` `mergeGeometries`), share materials and geometries.
* Only important objects cast shadows. One shadow light (the stage sun).
* No per-frame allocations in hot loops (reuse vectors), no per-frame material creation, no
  `new` geometry during play. Pre-create pools.
* Respect `this.engine.tier.particles` (0.4..1) for particle-heavy decoration.
* Transparent overdraw is expensive on iPad: keep big transparent surfaces few.

## 12. Testing

The dev harness runs a game with bots without menus (`src/dev/game.js`):

```
http://localhost:8080/index.html?dev=game&id=<id>&n=4&fast=1&speed=3&seed=7
   &humans=1 (keyboard player)  &netsim=1 (host+client with latency, renders the client)
   &skill=0.85  &loop=1 (restart forever)
node tools/play.mjs "<url>" /path/prefix 150 5,20,40 1280 800
```

`play.mjs` takes screenshots at the given game times (+ an end shot), prints console errors,
sfx counts, results, fps, draw calls and snapshot sizes. Check:

1. no errors, game ends by itself with sensible places for n = 2, 3, 4;
2. netsim run: identical-looking behaviour, `maxSnapBytes` ≤ 2500, no errors;
3. screenshots at 1280×800 and an iPad portrait-ish 820×1180 viewport look great;
4. bots at skill 0.25 / 0.85 behave plausibly; round length fits `duration`.
