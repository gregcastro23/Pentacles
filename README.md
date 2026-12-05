# Pentacles

**Location-based AR MMO — claim the night sky.**

Your real birth chart decides your planetary faction, the Tarot is your arsenal,
and the visible heavens are the contested map: a sky-spanning Pentacle of eleven
capturable zones, fought over star-by-star.

> **Post-hackathon:** see [`docs/MORNING_AFTER.md`](docs/MORNING_AFTER.md) — a field guide for
> hardening the SpacetimeDB integration, the Claude/AI calls, and the database situation, grounded
> in the code as it shipped (indexing, deployable owner-token auth, fail-safe Oracle calls, prompt-
> cache verification, and wiring the web client to the live module).
>
> **Testnet operations:** [`docs/TESTNET_DEPLOYMENT.md`](docs/TESTNET_DEPLOYMENT.md)
> records the July 24, 2026 Solana Devnet, SpacetimeDB Maincloud, and Railway
> feeder deployment. For Android build evidence and the remaining device checks,
> see the [Unity build tracker](docs/UNITY_BUILD_TRACKER.md).

```
Pentacles/
├── index.html                  # Vite web client entry
├── public/
│   ├── Pentacles_GDD.html      # Game Design Document
│   ├── pentacles.css           # GDD stylesheet
│   ├── star-catalog.js         # web copy of the 8,870-star catalogue
│   └── sky.js                  # celestial math and Pentacle partition
├── docs/
│   ├── UNITY_BUILD_TRACKER.md  # Android build attempts and device checks
│   └── TESTNET_DEPLOYMENT.md   # July 2026 deployment record
├── scripts/
│   └── make_catalog.py         # regenerates both star catalogues from HYG
├── server/                     # SpacetimeDB module — Rust (authoritative state)
│   ├── Cargo.toml
│   └── src/{lib,types,tables,chart,combat,reducers,catalog}.rs
├── unity/                      # Unity client
│   ├── Assets/Scenes/Launch.unity  # onboarding and AR sky entry point
│   ├── Assets/Scripts/             # connection, GPS, sky, cards and Oracle
│   ├── Assets/Autogen/             # SpacetimeDB 2.10 public C# bindings
│   ├── Packages/                   # Unity SDK and AR package manifest
│   └── ProjectSettings/            # Android player and launch scene settings
└── feeder/                     # supervised Bun side-service network
    ├── push-ephemeris.ts           # real ephemeris → SpacetimeDB
    ├── solana-sync-service.ts      # Token-2022 logs → idempotent Maincloud sync
    └── Dockerfile                  # Railway worker image (repo-root build context)
```

## Playable Web App Client

A standalone, lightweight 2D/AR-toggleable Web Client is now available in the project root to support playing the game directly in any standard desktop or mobile web browser.

### Key Features:
*   **Onboarding & Placements**: Enter date/time/location data to calculate chart placements, evaluate recommended factions by dignity score, and deterministically mint your starting deck of 40 cards.
*   **The Real Sky, Fully Mapped**: Each star in the HYG catalogue (8,870 entries through magnitude 6.5) above your observer's horizon is computed live — alt/az from your lat/lon and the sidereal clock — and projected onto the Pentacle disk (zenith at the centre, the horizon at the rim). The pentagram partitions the visible hemisphere into the 11 zones, so every star from the rising **Ascendant** (marked live on the rim, with a compass rose) to the edge of the sky belongs to exactly one zone. The sky drifts through the zones in real time; stars below the 10° engagement band render dimmed and unstrikeable, mirroring the server gate.
*   **The Wanderers — Planetary Agents in the Same Sky**: The ten bodies (real geocentric positions, the same low-precision ephemeris as `feeder/ephemeris.ts`) share the stars' plane — one projection, one disk — but at honest scale: they are far **closer** than any star, so they render much larger (faction-coloured glyph medallions with halos vs pinprick stars, which stay small until hovered and bloom under the cursor). Each planet is the **planetary agent of its associated degree** — the same agents from the `planetary-agents` project that answer in Word Duels. Its rack is seeded by its real ecliptic position, its tooltip gives sign/degree/altitude/transiting zone, and tapping its medallion opens the ✦ Words tab with that agent targeted. The dashed ecliptic is the road the agents walk.
*   **Victory Spoils**: A won siege makes the conquered star yield a fresh Arcana — suit from the star's zone, pip rank from its sky position, stats scaled by its brightness, and a Scrabble **Letter** for your Word-Duel rack (capped at 100 cards with weakest-bench replacement, like the server economy).
*   **Multi-Faction Auto-Siege Combat**: Star battles support up to all 10 factions contesting a single star simultaneously. Turn order is driven by card speeds, and bot cards automatically focus-fire on the strongest remaining faction.
*   **Astral Sign In & Profiles**: Switch between different Seeker profiles, discard characters, or export/import base64-encoded Astral Keys to transfer saves across browsers and devices.
*   **Web Audio Synth Engine**: Creates sound effects and music entirely inside the browser's native audio engine (no heavy audio files to load):
    *   Detuned low oscillators synthesize a deep space ambient drone.
    *   Sine-wave frequencies make clean chimes when selecting and fusing cards.
    *   Low pass filters and noise generators simulate combat strikes.
*   **Persistence & Bot Activity**: Saves all state (profile, deck, levels, map captures) in `localStorage`. Runs a background loop that decays controlled zones and triggers periodic bot attacks to simulate an active sky.

### Run Locally (Vite)

The web client is a Vite app. The entry is `index.html`; the celestial data + math
(`public/star-catalog.js`, `public/constellations.js`, `public/sky.js`), the game
logic (`public/client.js`) and the UI bindings (`public/app.js`) load as classic
global scripts, while the npm-backed layer (`src/`) is bundled by Vite.
```bash
bun install --frozen-lockfile
bun run dev          # Vite dev server with HMR (prints the local URL)
bun run build        # Production build → ./dist
bun --bun run serve.ts   # Serves the ./dist build at http://localhost:8080/
```

### Deploy to Vercel

The web client deploys as a Vite project (`vercel.json` sets `framework: vite`,
`buildCommand: vite build`, `outputDirectory: dist`; `index.html` is the SPA root
and the design doc stays at `/Pentacles_GDD.html`):
```bash
# Deploy to Vercel production
vercel --prod
```

---

## SpacetimeDB — Maincloud

| Connection | Repository configuration |
| --- | --- |
| Unity launch scene and local APK | `ws://127.0.0.1:3000` / `pentacles-local` |
| Unity staging APK | Explicit `PENTACLES_SERVER_URI` and `PENTACLES_DATABASE` at build time |
| Unity production APK | `wss://maincloud.spacetimedb.com` / `asol` |
| Web client | `VITE_SPACETIMEDB_DB`, with a source default of `pentacles` |
| Cutover script | `SPACETIMEDB_DB`, with a default of `pentacles` |
| C# generator and client SDK | SpacetimeDB 2.10.0 |

### 1 · Deploy the backend

Backend deployment belongs to the release train. To build or rehearse the Unity
client, start with [the Android host guide](docs/UNITY_ANDROID_HOST.md).
For an approved backend release, set the target variables in the operator shell
from the release record before using the cutover script.

```bash
: "${SPACETIMEDB_DB:?Set the approved database}" "${SPACETIMEDB_SERVER:?Set the approved server}"
: "${SPACETIMEDB_URI:?Set the matching HTTP endpoint}"
export SPACETIMEDB_DB SPACETIMEDB_SERVER SPACETIMEDB_URI
./scripts/prod-cutover.sh preflight
./scripts/prod-cutover.sh backup
./scripts/prod-cutover.sh publish
./scripts/prod-cutover.sh verify
```

The cutover script uses the module WASM, backs up readable tables,
and refuses a migration that requires data deletion. Do not use
`--delete-data=on-conflict` without a reviewed backup and explicit acceptance of
the possible wipe. See the [testnet runbook](docs/TESTNET_DEPLOYMENT.md) for the
release that was verified on 2026-07-24.

**Star catalogue.** The embedded HYG catalogue contains 8,870 stars through
magnitude 6.5. A fresh module seeds the brightest 512 in `init`. Each
`tick_sky` can add another 512, resuming from `star_seed_cursor`. The Unity
renderer has a separate magnitude limit of 5.0 by default. To regenerate the
Rust and web catalogues from HYG:

```bash
curl -sL -o /tmp/hygdata.csv \
  https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv
python3 scripts/make_catalog.py /tmp/hygdata.csv
```

### 2 · Open and build the Unity client

Open **`unity/`** in Unity Hub using **6000.3.30f1** with Android Build Support
(SDK, NDK and OpenJDK). The repository now contains the host project, pinned
AR Foundation/ARCore 6.3.5 packages, SpacetimeDB C# SDK 2.10.0, and the single
launch scene **`Assets/Scenes/Launch.unity`**. For the current candidate, APK
status, and next action, see the [Unity build tracker](docs/UNITY_BUILD_TRACKER.md).
For Editor setup and device commands, see the [Android host guide](docs/UNITY_ANDROID_HOST.md).
The planned Apple port is outlined in the [iPhone AR roadmap](docs/UNITY_IOS_ROADMAP.md).

```bash
# Run from the repository root; generation builds the local module, never publishes it.
bun run gen:unity       # SpacetimeDB CLI 2.10.0; keeps Assets/Autogen and its GUIDs
bun run check:unity     # source/asset integrity checks (not an Editor compile)
bun run build:unity:android local
```

Handwritten scripts have one canonical home in `unity/Assets/Scripts/`; generated
bindings remain in `unity/Assets/Autogen/`. Do not copy another set into Assets.
The launch scene composes the existing components below. It defaults to loopback
`pentacles-local`; explicit `production` builds select Maincloud **`asol`**.

- **`CelestialPentacleConn`** on the bootstrap object calls `FrameTick` every
  `Update`, waits for subscription readiness, and stores tokens per host/database.
- **`PentaclesLaunch`** creates an XR Origin, tracked AR camera and AR session,
  then wires `OnboardingUI.arSceneRoot` to the initially hidden sky/gameplay root.
  Existing players resume after their cached player row arrives. `NorthAlignment`
  aligns the Android sky to true north using the rotation-vector sensor,
  location and AR tracking.
- **`ChartCalculator.Build(birthUtc, lat, lon, timeKnown)`** turns real birth
  input into the `NatalChart` you pass to `CreatePlayer`. `TopFactions(chart)`
  gives the three choices to surface (server re-validates the pick).
- **`SkyRenderer`** shares the gameplay root with the panels. Its origin follows
  the tracked camera. The stars and Pentacle translate with the camera while
  their bearings stay fixed to the horizon.
- **`OnboardingUI`** builds the birth form and offers three factions. The launch
  scene wires `arSceneRoot` automatically. Registration or a returning player's
  subscribed row opens the sky.
- **`DeckPanel`** shows the hand from `deck_slot` and `card`. Tapping a star
  opens **`BattlePanel`** to preview the strike. Confirming calls
  `ResolveStarBattle` and the battle row supplies the result.
- **`DuelPanel`** — the "⚔ Duel" button on a star queues a live
  duel for its zone; when a second player queues the same zone the server spawns
  a `duel`, both phones open this panel, assign one card per lane, and
  `commit_duel` resolves best-of-3 to swing the zone.
- **`Oracle`** — the in-world advisor. It surfaces cadence-capped
  nudges (a planet entering a favorable zone, the weather turning to your suit, a
  held zone slipping, a fresh reachable target) as toasts, with a Mute toggle —
  pure client-side heuristics, no service required. The top-right "✦ Oracle"
  button opens:
- **`OraclePanel`** + the static **`OracleLore`** library — tips + chat + codex. An
  instant heuristic tip, a free-text chat with Claude (a question → `ask_oracle`
  with a derived context summary, never birth data; the reply streams back via
  `my_oracle_reply`), and the browsable "Book of the Sky". Tips + codex work offline;
  chat needs the companion service running to answer.
- **`Tutorial`** — an Oracle-narrated first-run walkthrough (the
  board → your chart-deck → the rotating weather → your first strike), shown once
  and replayable from the codex. **`LongPress`** + **`Tooltip`** add contextual
  help: long-press a card — or a star in the sky — to read what it is (and, for a
  star, why you can or can't strike it yet), with an "Ask the Oracle ›" escalation
  to chat.
- **`CollectionPanel`** — a "✦ Cards" launcher opens your whole
  collection; tap a card then a matching copy to **fuse** them (`combine_cards`),
  leveling it up. Card widgets show a card's `✦ Lv`. A "Trade ⇄" button opens:
- **`TradePanel`** — confirmed two-way trades. See your open trades
  (you give / you get) with Confirm + Cancel, or propose one: pick a partner,
  stake some of your cards and tap some of theirs (cards are public), and
  `propose_trade`; the swap commits only when both sides confirm.

### 3 · Run the feeder supervisor

```bash
cd feeder
bun install
bun run all
```

`all.ts` supervises the long-running side services: Oracle, Word Duel, Jing,
ephemeris, and Solana Token-2022 synchronization. It restarts crashed children
with bounded backoff and reports feeder health. Run one worker directly when
debugging:

```bash
cd feeder
bun run solana-sync-service.ts
bun run push-ephemeris.ts --once
```

Hosted deployments require the owner bearer token and service-specific signer
keys in server-only environment variables. Never use a `VITE_` prefix for a
private key or token. Railway must build `feeder/Dockerfile` with the repository
root as its build context; the exact CLI configuration is in the
[testnet runbook](docs/TESTNET_DEPLOYMENT.md#railway-feeder-release).

### 4 · Run the Oracle service

Use an owner identity for the selected local or staging database in the feeder
environment. The Unity player subscribes to its own `MyOracleRequest` and
`MyOracleReply` views. For a loopback rehearsal with synthetic replies, use the
[C# client rehearsal](docs/UNITY_ANDROID_HOST.md#c-client-rehearsal).

```bash
cd feeder
bun install --frozen-lockfile
SPACETIMEDB_URI=http://127.0.0.1:3000 SPACETIMEDB_DB=pentacles-local \
  SPACETIME_TOKEN="${SPACETIME_TOKEN:?Set the local database owner token}" bun run oracle
```

The worker subscribes to unanswered requests and periodically checks for missed
rows. It tries the shared brain first and can use a direct Anthropic fallback
when `ANTHROPIC_API_KEY` is configured. The worker writes replies through the
owner-gated `answer_oracle` reducer. The in-game tips, codex and tutorial run
on the client. [Oracle worker](feeder/oracle-service.ts)

## How the pieces map to the GDD

| GDD section | Where it lives |
| --- | --- |
| §02 Natal chart → faction | `unity/Assets/Scripts/ChartCalculator.cs` + server `chart::faction_scores` (top-3 dignity check) |
| §04 Deck generation | `chart::mint_deck` — decan→pip (cardinal 2–4 / fixed 5–7 / mutable 8–10), chart-ruler→Ace, angular/ruling→court by dignity, plus each planet's Major Arcana; stats from degree/minute/dignity |
| §05 Eleven zones | `unity/Assets/Scripts/PentacleGrid.cs` (geometry) + server `init` (5 houses / 5 spires / 1 crown) |
| §06 Suits (environmental) | `combat::element_weather` — a zone's element favors its suit (×1.35 / opposite ×0.75); no card-vs-card counters |
| Round weather (the Great Wheel) | `tick_sky` → `advance_round_clock` advances the world Ascendant (NYC) in `game_config.season_degree`; `zone_favored_suit` rotates the 12 signs through the 11 zones so each carries its own live element |
| §07 Star → zone tug-of-war | `resolve_star_battle` + `strike_star_single` + `apply_control` (signed meter, flip at ±600; instant single-card Drag & Drop progressive strikes) |
| §08 AR & ephemeris | `unity/Assets/Scripts/SkyMath.cs` + `SkyRenderer.cs` · `feeder/` + `push_ephemeris` · the full naked-eye star catalogue `server/src/catalog.rs` (8,870 stars, HYG-derived, regenerate with `scripts/make_catalog.py`), mirrored in `public/star-catalog.js` and projected by `public/sky.js` |
| GPS engagement | `unity/Assets/Scripts/GpsService.cs` (single GPS authority, with editor fallback) → `set_location` (private `player_location`); `resolve_star_battle` & `strike_star_single` gate on `altitude_deg ≥ 10°`. `SkyRenderer` dims the 0–10° band and `BattlePanel` disables Strike with the reason, so the AR view matches the gate |
| Deck curation | `set_loadout` (Active capped at 8) via a per-card loadout chip in `DeckPanel`/`CardView` (Active → Defense → Bench); `deploy_card` converts cards into `Loadout::Defense` sentinel garrisons to defend held stars against rival raids |
| Zodiac seals (territory) | `sealed_suits` — a faction masters the elements of the signs sitting in the zones it holds; its cards of those suits fight at `combat::SEAL_BONUS` (×1.15) in sieges & duels. Derived from zone ownership + the rotating sky, so it shifts as the wheel turns |
| Card individuality & economy | Every `card` is a unique instance, gained **exactly two ways**: the onboarding deck minted from your natal placements (`mint_deck`), and **one auto-drafted card at the end of a successful round** (the Ascendant clock, below). There is no independent capture Sky-Drop — a won battle feeds the round's success tally, not an instant mint. Copies of the same card **combine** to `level` up with gentle-plateau diminishing returns (`combat::level_mult`, ×1.0→×1.5 ceiling, applied in every siege & duel); cards move between players by **confirmed two-way trades** (`propose_trade` / `confirm_trade` / `cancel_trade`, both sides stake & re-validated at commit) |
| Blend (natal × transits) | `chart::compute_house_cusps` lays Placidus house cusps (Whole-Sign fallback above the polar circle / for a timeless chart), `house_of` / `house_salience` weight them; `chart::transit_modulation` lifts each transiting body's faction (and its house ruler) by that house's salience, and `chart::blend` folds it into the natal `faction_scores` at a fixed 70 / 30 split (`blended_faction_vector`) — so a transit crossing onto an angle can open or close a faction round to round without ever overriding the chart. `equatorial_to_ecliptic_min` recovers each transit's zodiac λ from its stored RA/Dec; `synastry` reuses the same houses for matchmaking telemetry |
| Per-round re-draft (Ascendant clock) | A scheduled per-player reducer `resolve_round` (table `round_timer`) paces rounds — ~1 min real, lengthening in 25-card bands past 25 (`round_interval_secs`). A round is **successful** if you won ≥1 battle (`round_state` tally); offline/idle rounds auto-battle the blended active deck vs the round's challenge. On success it drafts one card via `chart::draft_card`: leading body of the blended vector → its transit sign's suit, a **pip rank only** (never court/hero), power = transit_strength × natal dignity clamped strictly below the hero Major, **inverted with reversed stats** if the source is retrograde, deterministic on `drop_seed(identity, round, body)`. Lands on the Bench; at `COLLECTION_CAP` (100) it replaces only the weakest **Bench** card if stronger (Active/Sentinel/Major untouched). Keeps pacing server-side while away, catch-up capped at one cap's worth |
| Bots (always-on war) | `tick_sky` → `agent_war` for unmanned/transiting factions (executes Auto-Siege combat against defender sentinel garrisons via `sentinel_for`, gated on `can_access_zone`) |
| Oracle (advisor) | client-side heuristic `OracleAdvisor` + `Oracle` — proactive nudges (Toast, cadence-capped + mutable) on transits / favorable weather / a slipping zone / a fresh target, and an on-demand tip. In-world oracle voice; reads only public tables + your local chart |
| Oracle (chat agent) | `ask_oracle` (per-player cooldown; instant answer from `oracle_cache` on a repeat rules question, else queued) → a `feeder/`-style companion service reads `oracle_request`, asks Claude (tiered Haiku/Sonnet), and returns it via owner-gated `answer_oracle` → `oracle_reply` (caching generic answers for everyone). Only a derived chart/state summary is sent — never birth data. Built end-to-end: `feeder/oracle-service.ts` is the companion service (tiered Haiku/Sonnet, prompt-cached) |
| The Lettered Arcana / Word Duels | Every `card` carries a `letter` drawn from the real 98-tile Scrabble bag by its id (`words::letter_for`), stamped at every mint (onboarding deck + the per-round draft — so a tile accrues every match). Your collection is your rack. `cast_word(word, opponent)` validates a Word of Power against the embedded Codex (`words.rs`; curated `wordlist.txt`, swap in full ENABLE at deploy) and your letters, the chosen **planetary agent** answers with its best word from a sky-seeded rack (`best_word` — the scrabblebot `chooseWord` solver), and you win `word_score × 50` tokens (+500 for beating it) into `player.tokens`. Recorded in `word_duel`; cooldown via `word_rate`. Ported from `clockworklabs/scrabblebot`; `agent_letters` is the seam to drive opponents from the `planetary-agents` project |

## Playable Web Client (Non-AR & AR Gyroscope)

A lightweight Vite web client (entry `index.html`) is provided to play and test the game's core loops in any standard desktop or mobile web browser.

### How to Run:
1. Install deps and start the dev server from the project root:
   ```bash
   npm install && npm run dev
   ```
2. Navigate to the URL Vite prints (e.g. **http://localhost:5173/**).
3. Complete the onboarding screen with your birth details to generate deterministic local chart placements, recommended factions, and the 20-card starter deck shape used by the server.

### Key Features:
- **Interactive 2D Pentacle Map**: A clickable vector representation of the 11 houses, spires, and zenith crown containing magnitude-weighted stars.
- **Instant Drag & Drop Progressive Raids**: Drag any card from your active hand directly onto a star node or zone to chip away at its control threshold in real time (`strike_star_single` / `strikeStarSingleLive`). Features suit weather alignment (+35% affinity bonus) and magnitude resistance scaling.
- **Auto-Siege Resolver**: JS client-side mirror of the shipped auto-resolve loop using environmental suit weather, zodiac seal bonuses, cups healing, and the same gentle card-level curve.
- **Word Duels of the Spheres (✦ Words tab)**: The Lettered Arcana — every card carries a Scrabble letter, so your collection is your rack. Spell a Word of Power and a planetary agent answers with its best word (the ported scrabblebot solver) over the shared `wordlist.txt` Codex; match or beat it for massive tokens. A JS mirror of the server `cast_word` reducer (same scoring, same dictionary), so it plays offline today and can call the reducer once the web client is wired to the live module.
- **AR View Mode**: Integrates `navigator.mediaDevices.getUserMedia` for a camera backdrop and `deviceorientation` to rotate the celestial grid in real-time.
- **Synthesized Audio**: Leverages the browser Web Audio API to play ambient cosmic drones, card flip chimes, and combat explosion sfx.
- **Local Persistence & Bots**: Syncs state directly to browser `localStorage`. Runs a background simulation that decays controlled zones and triggers periodic bot attacks to keep the map contested.

## ESMS Economy (Staking & Duels)

The ESMS (Spirit 🜂, Essence 🜄, Matter 🜃, Substance 🜁) elements serve as the fuel and rewards of the Pentacles economy. The game runs a dual-layer ESMS structure:

### 1. On-Chain Soulbound Tokens (ERC-1155)
*   **Purpose**: Used to seed liquidity and swap in the 12 constellation pools on the `ConstellationAMM` contract on Circle Arc / Base Sepolia.
*   **Staking USDC**: Players stake USDC on individual stars via `StarVault.sol`.
*   **Horizon-Gated Yield**: Yield only accrues when the staked star is above the player's horizon (`altitude_deg > 0`). The rate is multiplicative: $\text{BASE\_DAILY\_RATE (0.0006)} \times \text{Zone Dominance} \times \text{Chart Affinity} \times \text{Planet Dignity}$.
*   **Shooting-Star Burst**: If a player claims their yield during the narrow ~16-second window when a star is rising on the **Ascendant** (within a $\pm 2$ arc-minute orb), it triggers a burst-boost, awarding an **extra 0.5 days of yield**.
*   **Claiming**: Handled via `POST /api/staking/claim-attestation` which verifies visibility, clamps to the on-chain yield cap, signs an EIP-712 payload, and triggers an on-chain mint through `claimYield`. The attestor then synchronizes with SpacetimeDB via `mark_star_yield_claimed`.

### 2. In-Game Consciousness Pools (JingPool)
*   **Purpose**: Mirrored database representations in SpacetimeDB used to cast/counter spells ("Jings") in the Arena.
*   **Units**: `jing_pool.esms` counts tenths of an ESMS, so 10 units is 1.0 ESMS. A new pool starts at 80 units (8.0 ESMS) per element, whichever reducer creates it.
*   **Casting Jings**: Each cast drains 10 units (1.0 ESMS) of the move's element and 15 of its Sacred-7 stat. Erode, the slow wear, drains 10 units each of Essence and Matter and 10 of intuition. `tests/fixtures/jing-costs.json` is the table the module and the client are both tested against.
*   **Pillar pools**: `pillar_pool.esms` uses the same unit as f64, starting from the player's jing pool (or 80 units). A pillar cast charges 10 units, and the daily faucet credits 10 units per 1.0 ESMS granted, keeping the fraction that the jing credit floors.
*   **Earning Rewards**: Duel rounds resolve every 3 plays. Upon resolution, a pot of 100 units (10.0 ESMS, `ROUND_POT_POOL_UNITS`) per element is divided among participants of that element pro-rata by their play weight: $\text{share} = \lfloor \text{weight} \times 100 / \text{total\_weight} \rfloor$, and added to their `JingPool` balance.

## Notes & accuracy

- **The chart is computed client-side** (`ChartCalculator`) and committed once;
  the server stores it immutably and never runs heavy astronomy in the module.
- Ephemeris is **game-grade** (JPL low-precision Keplerian + truncated Sun/Moon
  series) — sub-degree for the Sun/planets, ~a degree for the Moon. Plenty for
  sign/zone placement; swap in SwissEphNet / Swiss Ephemeris for production.
- The Pentacle is **fixed to the local horizon**; stars and planets drift through
  it (their alt/az is recomputed every frame). The feeder seeds each planet's
  latest RA/Dec, and `tick_sky` maps those bodies into the shared rotating zone
  frame for transit buffs and bot raids; each player's AR overlay is observer-local.
- **Clients never write state** — they call reducers, which validate and mutate
  transactionally. `natal_chart` is the one private table.
