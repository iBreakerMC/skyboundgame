# SKYBOUND: SOUTHERN CIRCUIT

[![Best Flight Game](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![Rank](https://make.fun/badge/best-flight-game-20261126-0057/iBreakerMC/skyboundgame/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![Reward](https://make.fun/badge/best-flight-game-20261126-0057/iBreakerMC/skyboundgame/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)

> **Find your line. Own the sky.**

An original 3D arcade flight game for the browser: fly the Kestrel-9 through a fictional southern
archipelago, thread illuminated checkpoint gates along the coast, through an alpine range and into a
storm, then land it on the runway. Three missions, graded landings, medals and a local record book.
No engine, no library, no network — one hand-written WebGL2 renderer and its own procedural world.

![Chase view](screenshots/01-hero-chase-view.jpg)

## Play

The game is static files. Any static server over `game/` works, and there is no build step:

```bash
node serve.ts          # this repository's 40-line static server
# open http://localhost:8080
```

Or open `game/index.html` through any static file server (module scripts need `http://`, not
`file://`). Nothing is fetched from the network: every shader, mesh, texture and sound is produced
by the game's own code at load time, so it plays offline.

### Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Pitch up |
| `S` / `↓` | Pitch down |
| `A` / `←` · `D` / `→` | Bank left / right |
| `Q` · `E` | Rudder left / right |
| `Shift` · `Ctrl` | Throttle up / down |
| `C` | Cockpit ⇄ chase camera |
| `M` | Mute |
| `P` / `Esc` | Pause |
| `R` | Restart the sortie |
| `Space` | Wheel brake on the ground |
| Mouse drag | Optional analogue pitch and bank, `Tab` toggles it |

## What is in it

- **Kestrel-9** — an original single-seat turboprop built entirely from generated geometry: lofted
  fuselage, tapered wings with winglets, animated ailerons, elevator, rudder, retracting gear and a
  propeller that blurs into a disc as the revs rise.
- **World** — a height field of coast, islands, cliffs, an alpine range with snow above the
  treeline, lakes, villages, a harbour with ships and a lighthouse, two airports and a runway lit
  for approach, drawn as concentric LOD rings from 8 m cells under the aircraft out to 65 km of
  ridgeline on the horizon.
- **Flight model** — lift, drag, thrust and gravity with a spooling turboprop; an inertial airframe
  (surface lag, rotational inertia, aerodynamic damping) that is heavy at the edge of the envelope;
  pitch and weathervane stability, ground effect, a 9 g lift limit, stall with buffet and a wing
  drop, winds and turbulence, ground handling and ridge lift over terrain.
- **Missions** — *Harbour Departure* (easy), *Alpine Thread* (medium), *Storm Approach* (hard), each
  with timed gates, a landing to fly, a score breakdown and bronze/silver/gold medals.
- **Landing** — threshold, centreline, numbers and edge lights; touchdown is graded on centreline
  error, sink rate, speed and alignment, and a crash is a crash.
- **Cockpit** — a full panel of live instruments (airspeed, attitude, altimeter, heading, VSI,
  engine strip, fuel, annunciators) lit in aviation amber, drawn over the rendered world.
- **Audio** — engine, propeller and wind from the Web Audio API, plus gate, touchdown, warning and
  menu cues. All synthesised, none sampled.

## Repository

```
main.ts                  the entry program (copies game/ + screenshots/, writes dossier.json)
vendor/makefun-game.ts   the kit's library, unchanged
game/                    the game: index.html, styles.css, src/*.js (see DOSSIER.md)
screenshots/             four captures of the game running
shots.json               the query each screenshot was staged with
DOSSIER.md               what the game is and how it works
serve.ts                 a small static server for local play
tools/submit.mjs         builds the entry, then bundles the session for submission
```

`npm run build` (or `MAKEFUN_OUTPUT_DIR=out node main.ts`) writes the entry to `out/`:
`out/game/`, `out/screenshots/` and `out/dossier.json`.

`npm run submit` (or `node tools/submit.mjs <harness-version>`, or double-click `submit.cmd` on
Windows) does both preparation steps in one go: it builds the entry, then writes `transcripts.tar.gz` with the kit's own bundler. Add
`--dry-run` to check the command line without writing the bundle. It never uploads or signs
anything.

## Competition

Entered in [make.fun — Best Flight Game](https://make.fun/bounty/best-flight-game-20261126-0057).
Built in a recorded coding-agent session; the renderer, world, flight model, interface and audio are
original work made for this entry.

## Licence

MIT — see [LICENSE](LICENSE).

<!-- Before submitting: replace iBreakerMC/skyboundgame in the two repository badges above with
     the GitHub owner and repository the entry is pushed to (all three badges must be live make.fun
     badge images, and the README GitHub shows at the entered commit may not keep a placeholder). -->
