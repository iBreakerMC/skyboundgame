# SKYBOUND: SOUTHERN CIRCUIT — project dossier

## The game

**SKYBOUND: SOUTHERN CIRCUIT** — *Find your line. Own the sky.*

A 3D arcade flight game for desktop browsers. You fly the Kestrel-9, an original single-seat
turboprop, out of a cliff-top island airport, along a southern coastline, through an alpine range
and into a storm front, threading illuminated checkpoint gates and finishing each sortie with a
landing that is graded on how you actually flew it.

Everything is original and made for this entry: the renderer, the world, the aircraft, the flight
model, the interface, the missions and the audio. There is no third-party engine, no vendored
library, no downloaded texture, model or sound, and no network request at any point.

## The loop

1. **Brief.** Pick a sortie from the mission board; each one lists its route, its gates and the
   runway you are expected to land at.
2. **Fly.** Throttle up, roll, rotate off the runway, then work the route. Gates score on how
   centrally you pass and add a time bonus; terrain, overspeed and stall all cost you.
3. **Land.** Line up with the runway, keep the centreline, and touch down gently. The gate grades
   the touchdown on centreline error, sink rate, speed and heading against the runway.
4. **Score.** Gates, time, precision, smoothness and landing combine into a score and a medal
   (bronze / silver / gold). Your best score, medal and time per sortie are kept in local storage,
   so a replay shows what you have to beat. A free-flight mode drops you over the coast with no
   objective at all.

## The aircraft

The Kestrel-9 is built in `game/src/aircraft.js` from lofted and revolved primitives, not a
primitive stand-in: a tapered fuselage lofted through fourteen stations, a cowling and spinner, a
low wing with dihedral and upturned winglets, a swept fin and tailplane, a framed canopy, retracting
main and nose gear, and a three-blade propeller. Ailerons, elevator and rudder are separate meshes
animated from the control deflections, the gear retracts on a timer, and the propeller blurs into a
translucent disc as the revs rise. The livery is cream with a navy cowling and amber trim, in three
paint materials (painted, bare metal, glass) so the sun and canopy read differently on each.

## The world

`game/src/world.js` defines the geography analytically — a signed height field sampled by
`heightAt(x, z)` — and `game/src/terrain.js` triangulates it as four concentric LOD rings: 8 m cells
under the aircraft, 32 m out to 4 km, 128 m out to 16 km and 512 m silhouettes out to 65 km. Each
ring is the square annulus between its own edge and the previous ring's, so the rings tile the world
without overlap, and every ring hangs a short skirt off its inner and outer edges to hide the
T-junctions where a fine grid meets a coarse one. Coarse rings average a 3 × 3 (or 4 × 4) block of
height samples, so a 128 m cell that happens to land on a crest cannot stand up through its
neighbours as a floating plate. A 512² float height texture feeds the water shader for depth.
The field carries:

- **The southern coast** — deep water, rock islands, cliffs, beaches, a harbour with a lighthouse,
  moored ships, a coastal village and the island airport at Harbour Point (1 500 m runway).
- **The alpine range** — ridges to 1 700 m, snow above a moving snow line, glacier lakes, forest
  belts that stop at a treeline, and the shelf airport at Glacier Shelf (1 180 m runway).
- **Airports** — runway slabs with threshold bars, centreline, numbers, edge lights and approach
  lights, taxiways, hangars, a control tower and ground clutter, all levelled into the terrain by
  a rotated rectangular mask.

Scenery is instanced: 3 600 conifers, bushes, rocks, fence posts, runway lights as camera-facing
sprites and the checkpoint gates as torus meshes. The cloud layers are two enormous drifting planes
with a warped fBm coverage function, so the sky is never the same twice.

## Flight model

`game/src/flight.js` integrates a six-degree-of-freedom state with mass behind it:

- Thrust from throttle through a spooling turboprop curve that loses authority with airspeed, drag
  with induced drag from the lift coefficient, lift from angle of attack with a stall break, gravity,
  and ground effect: the wing carries more and drags less within a wingspan of the surface.
- Attitude is inertial rather than rate-commanded. Control surfaces travel to their commanded
  deflection with a lag; each axis has a moment of inertia and an aerodynamic damping that grows with
  dynamic pressure, so the aircraft answers quickly at cruise, heavily near the stall, and keeps
  rotating for a moment after the stick is released.
- Stability: the tail weathervanes into the relative wind (nose-into-sideslip yaw, with aileron
  adverse yaw and dihedral), and pitch is statically stable about a trim angle of attack — so the nose
  drops when the aircraft slows, a turn needs back pressure, and the aircraft seeks its own speed.
- Stall: the wing breaks past about 15.5° angle of attack and loses most of its lift; buffet shakes
  the airframe, the wings rock, and a full back stick cannot pull the nose past the break at any
  speed. Lift is capped at 9 g, where the wing gives up before the airframe does.
- Weather: wind that varies with altitude, turbulence that jolts the attitude, gust response.
- Ground: a rolling model with friction, braking and a rotate-off-the-runway transition at
  rotation speed, plus terrain contact that either lands you or wrecks you.

## Cameras

Two modes, switched with `C`:

- **Chase** — a damped spring behind and above the aircraft that opens up with speed, leans into
  banks (42 % of the aircraft's up vector), looks ahead of the nose so gates stay framed, and is
  pushed out of the terrain if it would clip a ridge.
- **Cockpit** — the eye sits inside the canopy at the pilot's head position, with a full instrument
  panel overlaid: airspeed, attitude indicator, altimeter with a thousand-foot needle, heading
  compass card, vertical speed, engine strip, fuel, annunciator lamps, a route display and a
  throttle quadrant. Every needle is driven by the live flight state.

## HUD

A transparent, bracketed head-up display over the world: an airspeed tape (km/h) on the left, an
altitude tape (m) and vertical speed on the right, a heading ribbon along the bottom, a centred
attitude ladder, a target bracket on the next gate with its range, a mission panel with checkpoint
count, timer and score, a runway panel with distance, glide slope, speed and sink rate, and a
touchdown banner. Warnings change colour: `STALL`, `PULL UP`, `OVERSPEED`, `GEAR`.

## Missions

| # | Sortie | Difficulty | What it asks |
| - | ------ | ---------- | ------------ |
| 01 | Harbour Departure | Easy | Take off, climb out, follow the coast through eight gates, land at Harbour Point. |
| 02 | Alpine Thread | Medium | Thread the alpine range through elevated gates, hold altitude, land at Glacier Shelf. |
| 03 | Storm Approach | Hard | Fly a low-visibility route in a storm with shifting wind and land on the coast runway. |

Scoring: each gate gives accuracy-based points plus a time factor; smoothness rewards a steady
attitude and penalises hard G; the landing adds up to 520 points by grade; medals are thresholds on
the total.

## Landing

`evaluateLanding` measures the aircraft against the runway frame: lateral offset from the
centreline, distance along the strip, sink rate at contact, groundspeed and heading error. In the
strip and gentle is `PERFECT`; a little fast or off-centre is `GOOD`; hard, slow to align or off the
centreline is `ROUGH`; past the runway edges, too fast or too steep is `CRASH`. The touchdown spawns
dust, shakes the camera, plays a thump and prints the grade with its points.

## Rendering

Hand-written WebGL2 (`game/src/gl.js`, `game/src/shaders.js`, `game/src/renderer.js`):

- One scene shader for terrain, aircraft, scenery and buildings (`uColorMode` selects flat colour,
  per-vertex colour, terrain biome or glass), with wrap diffuse, hemispheric ambient, sun specular,
  fresnel environment reflection from the sky gradient, exponential height fog and a shadow map
  sampled with a 3 × 3 PCF kernel.
- A full-screen atmospheric sky shader (zenith-to-horizon gradient, sun disc, golden-hour band), a
  water shader with three scrolling wave octaves, depth-tinted shallows from the height texture,
  sun glitter and shoreline foam.
- Terrain shading is procedural: sand at the waterline, pasture with field patchwork, rock on steep
  faces with strata, scree, snow above the snow line and bare rock above the treeline, each
  modulated by 3D noise so the detail does not stretch on cliffs.
- Post: a bright-pass bloom (threshold 1.18, two-pass blur) composited with vignette, storm tint
  and impact flash.
- A 2048² directional shadow map drawn from the sun's point of view each frame, holding the aircraft
  and the scenery around it.

## Interface

Menus are DOM and CSS (`game/index.html`, `game/styles.css`): a title screen with the aircraft
silhouette over a live render, a mission board with best scores and medals, a settings panel
(volume, mouse flight, quality), a pause menu, a completed/failed card with the score breakdown, and
a controls reference. The flight HUD and the cockpit panel are drawn on a second 2D canvas layered
over the WebGL canvas (`game/src/hud.js`), which keeps the type crisp at any resolution and lets the
cockpit frame stay rigid while the world moves behind it.

## Audio

`game/src/audio.js` synthesises everything with the Web Audio API: a two-oscillator engine whose
pitch and filter follow the throttle and airspeed, propeller and wind noise from filtered white
noise, gate chimes, UI clicks, a stall horn, a gear motor, a touchdown thump scaled by sink rate,
and success/failure stings. Audio starts only after the first user gesture, as browsers require.

## Offline

The game loads `styles.css`, `src/main.js` and the modules that one imports, all relative paths
inside `game/`. No font, image, sound or script comes from anywhere else; there is no `http:` or
`https:` reference in any source file, and no `fetch`, `XMLHttpRequest` or `WebSocket` call. It was
tested with the browser blocked from the network: it loads, renders, plays and lands.

## Testing performed

- Booted in desktop Chrome (headed, real GPU) at 1280 × 720 and 1600 × 900: no console errors, no
  failing requests, 250–500 fps in the chase view on the development machine.
- Flew every mission start to landing with keyboard and with mouse flight; verified throttle,
  pitch, roll, yaw, gear, brakes, pause, restart, camera switch and mute.
- Verified checkpoint detection, terrain contact, landing grading (perfect/good/rough/crash), the
  score breakdown, medals, best-score persistence across reloads, and every menu button.
- Captured the four screenshots from the running game; each is a real frame of the game's own
  render at 1280 × 720.

## Screenshots

1. **`01-hero-chase-view.jpg`** — the cover. The Kestrel-9 banked over the coastal hills with a
   checkpoint gate ahead, the airspeed and altitude tapes live and the mission panel showing gate 7
   of 10.
2. **`02-cockpit-approach.jpg`** — the cockpit on approach to Harbour Point: the panel lit, the
   runway through the windscreen, the heading card at 068.
3. **`03-alpine-checkpoint.jpg`** — the aircraft crossing a gate over the alpine range with Glacier
   Shelf below and snow on the ridgeline.
4. **`04-runway-landing.jpg`** — touchdown on the runway with the `GOOD LANDING` banner, edge lights
   and the tower behind.

## Files

```
main.ts                    entry program: copies game/ and screenshots/, writes dossier.json
shots.json                 the URL query each screenshot was staged with
serve.ts                   small static server for local play
game/index.html            the page: title screen, menus, canvases
game/styles.css            menu, HUD and overlay styling
game/src/main.js           game class: state machine, frame loop, shot staging, HUD assembly
game/src/config.js         tunables: colours, flight constants, camera, scoring
game/src/math.js           vectors, quaternions, matrices, easing
game/src/gl.js             WebGL2 helpers: shaders, meshes, instancing, framebuffers
game/src/shaders.js        all GLSL: scene, sky, clouds, water, particles, bloom, composite
game/src/world.js          geography: height field, airports, lakes, points of interest
game/src/terrain.js        height-field mesh and height texture
game/src/sky.js            sky dome and drifting cloud layers
game/src/water.js          ocean surface
game/src/aircraft.js       the Kestrel-9: geometry, materials, animated control surfaces
game/src/flight.js         flight model, ground handling, landing contact
game/src/camera.js         chase and cockpit cameras
game/src/input.js          keyboard and mouse-to-stick controls
game/src/particles.js      instanced sprites: dust, smoke, spray, rain
game/src/scenery.js        airports, runway markings, lights, village, ships, trees, gates
game/src/renderer.js       frame composition: shadow pass, scene pass, bloom, composite
game/src/hud.js            HUD tapes, attitude ladder, cockpit panel and instruments
game/src/audio.js          procedural Web Audio engine, wind, cues
game/src/missions.js       routes, checkpoint runner, landing grading, scoring, medals
game/src/ui.js             menu screens and transitions
screenshots/               four captures of the running game
vendor/makefun-game.ts     the kit's library, unchanged
```

## Launching

```bash
node serve.ts            # serves game/ at http://localhost:8080
```

`npm run build` writes the entry to `out/`. Requires Node 22.18+ for `main.ts`; the game itself
needs only a desktop browser.
