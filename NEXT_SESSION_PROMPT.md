<session_handoff version="2.0.0" date="2026-12-23" engine="alchm-crucible">

  <metadata>
    <repository>Pentacles</repository>
    <base_branch commit="ff5ffc4b7fc6000baf33adf0c4d6bc02411c6a63">main</base_branch>
    <baseline_seal sha256="c661cca7c35bc8b50c08e66e68fce9d86bc4d5e427d8ac2cbab0e23fbc1d662e" health="41" />
    <hardware_profile>Apple Silicon M5 / 16 GB Unified Memory</hardware_profile>
    <runtime_policy>Bun-strict (bun run ..., bunx ..., bun --bun run dev). Never invoke npm or npx. Global CLI: alchm (PATH-resolved). Ports monitored: 3000 4173 5173.</runtime_policy>
  </metadata>

  <boot_sequence mandatory="true">
    <step order="1" name="process_hygiene">Inspect active listeners (`lsof -ti:3000 -ti:4173 -ti:5173`; exit 1 means clean) and check `git status -sb`, `git branch --show-current`, and `git worktree list`.</step>
    <step order="2" name="isolated_worktree">Place heavy feature worktrees outside `~/Desktop` under `~/alchm-work/Pentacles/` via `alchm worktree create &lt;slug&gt; --base origin/main` so iCloud Drive never evicts or resurrects files. Protect dirty edits in the shared Desktop checkout.</step>
    <step order="3" name="boot_brief">Run `alchm brief --task &lt;ID&gt;` (&lt;1,200 tokens) instead of reading cold archives in `.alchm/history/completed-tracks.xml`.</step>
    <step order="4" name="preserve_gameplay_specs">Consult all 8 gameplay/architecture docs before changing gameplay, economy, review, Court, or multiplayer code: `docs/DEMO_SITE_FLOW.md`, `docs/DEMO_TRAINING_LOOP.md`, `docs/MELEE_QUANTITIES.md`, `docs/ZONES_AND_LIVE_PLAY.md`, `docs/BOARD_ROUND_REPLAY.md`, `docs/CARD_INSPECTION.md`, `docs/AGENT_COURT.md`, and `docs/HUMAN_MULTIPLAYER.md`. Also see `docs/LEDGER_UNITY_REFRESH.md` for recent SpacetimeDB schema and Unity host updates.</step>
    <step order="5" name="teardown_listeners">Terminate any spawned dev server before finishing so zero background listeners remain.</step>
  </boot_sequence>

  <hard_invariants>
    <invariant id="static_ratchets" mandatory="true" tscErrors="0" eslintErrors="532" eslintWarnings="256" asAnyProduction="198" asUnknownAsProduction="2" singleAsProduction="189" nonNullBangProduction="151" wireJsonCastsProduction="2" jsonParseCastsProduction="3" unvalidatedRequestBodies="0" deadModules="12" untrackedSourceFiles="0">
      Committed baseline .alchm/baselines/crucible-baseline.json is machine-owned truth (seal c661cca7c35bc8b5...). Never hand-edit it; lock improvements exclusively via alchm crucible ratchet.
      Live baseline snapshot: health=41/100, tscErrors=0, eslintErrors=532, eslintWarnings=256, asAnyProd=198, asUnknownAsProd=2, singleAsProd=189, nonNullBangProd=151, wireJsonProd=2, jsonParseProd=3, unvalidatedReqBodies=0, deadModules=12, untrackedSource=0.
    </invariant>
    <invariant id="pentacle_ledger_sovereignty" mandatory="true">Pentacle balances (⛤) live ONLY in Pentacles SpacetimeDB (`server/src/**`). Every debit is a one-shot reducer call per `(sink, reference)`. Preserve Pentacle ledger invariants I1–I7 (single authoritative 18-decimal SpacetimeDB ledger, exact `× 10^14` Solana 4-decimal atom bridge, one-shot `(sink, reference)` idempotency, infallible saturating checkpoints, Vessel/Pentacles ledger separation, and CAIP-2 chain boundaries).</invariant>
    <invariant id="high_risk_game_and_chain_escalation" mandatory="true">`.alchm/config.json` MUST escalate external council review on `server/src/**`, `contracts/**`, `programs/**`, `Anchor.toml`, `Cargo.toml`, `**/Cargo.toml`, `.env*`, `**/*.sql`, `src/idl/**`, `src/lib/solana*`, `src/web3/solana*`, `src/web3/esms*`, and `src/crucible/**`.</invariant>
    <invariant id="cache_gitignore" mandatory="true">Ignore `.alchm/cache/`, `.alchm/runs/`, and `.alchm/workspaces.json`; commit `.alchm/baselines/`, `.alchm/history/`, and `.alchm/config.json`.</invariant>
    <invariant id="machine_owned_baseline" mandatory="true">Never hand-edit `.alchm/baselines/crucible-baseline.json` or `.alchm/history/completed-tracks.xml`. Lock improvements exclusively via `alchm seal --agent` or `alchm ratchet`.</invariant>
    <invariant id="secret_isolation" mandatory="true">Never expose API keys, auth tokens, or signing secrets to the browser bundle or commit artifacts.</invariant>
  </hard_invariants>

  <completed_state do_not_reaudit="true">
    <track id="pr-77-demo-first-melee-exploration" name="PR #77: Demo-First Melee, Match Review &amp; Card Exploration">
      <item>Context migrated from `docs/NEXT_SESSION_PROMPT.md` (PR #77, `codex/demo-first-melee-review`). Playable 12-trick demo-first melee with chart-distributed demo E/S/M/S, explicit 0.25 Demo Pentacles default wager, five simulated opponents, Explore Pentacles same-page parking, explicit reload recovery, and other-tab ownership invalidation.</item>
      <item>Shared 7-day completed-match replay and reward module published 2026-11-27 (`docs/BOARD_ROUND_REPLAY.md`), superseding older local-only wording in `docs/HUMAN_MULTIPLAYER.md`. Frontend deployment `dpl_51TPnSZzyu9LPq8FBocSE7gP5S25` verified on `pentacles.alchm.kitchen` and `pentacles.vercel.app` (HTML SHA-256 `0026c16d8e84f65bad623f32516911e28454d66df6ed37bf51328c6986ae8b79`).</item>
      <item>Variable-page card inspector (`docs/CARD_INSPECTION.md`): 450ms hold or `I`/`F2` inspects without playing, uses current referee and frozen round ladder, Fool is Excuse, face-down cards hide readings. `test:court:isolation` guards against `liveWalletSync` cache leaks.</item>
      <item>All 8 gameplay/architecture docs present on `main`: `docs/DEMO_SITE_FLOW.md`, `docs/DEMO_TRAINING_LOOP.md`, `docs/MELEE_QUANTITIES.md`, `docs/ZONES_AND_LIVE_PLAY.md`, `docs/BOARD_ROUND_REPLAY.md`, `docs/CARD_INSPECTION.md`, `docs/AGENT_COURT.md`, and `docs/HUMAN_MULTIPLAYER.md`.</item>
    </track>
    <track id="pr-79-82-ledger-and-unity" name="PR #79 &amp; PR #82: Ledger Refresh, Pinned Codegen &amp; Unity Android Host">
      <item>`main` at `ff5ffc4b` includes PR #79 (`codex/ledger-and-unity`) and PR #82 (`codex/unity-player-host`). Added nullable `secondary_cost_esms` and `claim_requested_at` with claim nonce retention, pinned SpacetimeDB 2.10.0 TypeScript/C# binding drift checks, and verified first Android player builds (`docs/LEDGER_UNITY_REFRESH.md`, `docs/UNITY_ANDROID_HOST.md`, `docs/UNITY_BUILD_TRACKER.md`, `docs/UNITY_IOS_ROADMAP.md`).</item>
      <item>Restored production `asol` export rehearsal passed 214,946 rows across 82 tables with `--delete-data=never`; production `asol` restarted 2026-12-01.</item>
    </track>
    <track id="pentacles-crucible-v1-rollout" name="Alchm Crucible v1.1 Rollout">
      <item>Configured `.gitignore` (removed `next_session_prompt.md` so macOS APFS does not ignore `NEXT_SESSION_PROMPT.md`; ignored `.alchm/cache/`, `.alchm/runs/`, `.alchm/workspaces.json`), added `.alchm/config.json` high-risk escalation policy, initialized sealed `.alchm/baselines/crucible-baseline.json` (seal `c661cca7c35bc8b5...`, health 41/100), promoted this verified root XML `NEXT_SESSION_PROMPT.md`, added XML `AGENTS.md` and `CLAUDE.md`, and installed managed pre-push hooks via `alchm hooks install`.</item>
    </track>
  </completed_state>

  <next_horizon_backlog priority_ordered="true">
    <objective id="PENTACLES-NAV-ADAPTERS" priority="P0" order="1" name="Finish &amp; Integrate Navigation Adapters (Pools &amp; Meld Map)">
      <target_files>
        src/web3/pools-ui.js
        public/app.js
        public/meld-map.js
        src/alchm-chart/index.js
        docs/NEXT_SESSION_PROMPT.md
      </target_files>
      <worker_slice>nav-adapters</worker_slice>
      <specification>Ensure Pool Swap/Seed carries `constId` (including 0) and intent into `AlchmChart.selectPool()`, expose a stable `Pentacles.dex` lazy-load bridge, and route Meld Map through a read-only detached practice-hand adapter instead of legacy `window.melee`. Reconcile remaining legacy Meld Rules &amp; Pools copy with current gameplay while preserving the parked practice deal and E/S/M/S wallet.</specification>
      <acceptance_command>bun --no-env-file run test:client &amp;&amp; bun --no-env-file run build</acceptance_command>
    </objective>

    <objective id="PENTACLES-MULTIPLAYER-ACCEPT" priority="P1" order="2" name="Production Human Multiplayer &amp; Device Acceptance">
      <target_files>
        server/src/reducers.rs
        server/src/tables.rs
        src/net/live-standings.js
        src/lib/agents/spacetimedb-bridge.ts
        docs/AGENT_COURT.md
      </target_files>
      <worker_slice>multiplayer-acceptance</worker_slice>
      <specification>Complete end-to-end production human multiplayer acceptance with designated test identities (explicit queue/deal, private hand visibility, human turn grace, reconnect, result recording, requeue) and device/accessibility checks (hold vs. scroll/drag, keyboard card paging, focus return, small-height screens) while upholding Pentacle ledger invariants I1–I7. Measure startup and rendering before optimizing.</specification>
      <acceptance_command>bun --no-env-file run test:all &amp;&amp; cargo test --locked --offline --manifest-path server/Cargo.toml</acceptance_command>
    </objective>

    <objective id="PENTACLES-STATIC-RATCHET" priority="P2" order="3" name="Burn Down Baselined Static Debt Monotonically">
      <target_files>
        src/lib/agents/
        src/web3/
        src/alchm-chart/
        eslint.config.js
      </target_files>
      <worker_slice>static-debt-ratchet</worker_slice>
      <specification>Burn down baselined ESLint errors/warnings (`eslintErrors=532`, `eslintWarnings=256`), unsafe casts (`asAnyProduction=198`, `asUnknownAsProduction=2`), wire boundaries (`wireJsonCastsProduction=2`, `jsonParseCastsProduction=3`), and unreachable modules (`deadModules=12`) monotonically via `alchm check --agent` and `alchm seal --agent` without regressing zero-gates (`migrationCollisions`, `tscErrors`, `untrackedSourceFiles`, `unvalidatedRequestBodies`).</specification>
      <acceptance_command>alchm seal --agent</acceptance_command>
    </objective>
  </next_horizon_backlog>

  <verification_gates mandatory_before_commit="true">
    <gate order="1" name="handoff_verify">alchm handoff verify</gate>
    <gate order="2" name="crucible_check">alchm check --agent</gate>
    <gate order="3" name="crucible_seal">alchm seal --agent</gate>
    <gate order="4" name="pre_push_verify">alchm verify --pre-push --agent</gate>
  </verification_gates>

</session_handoff>
