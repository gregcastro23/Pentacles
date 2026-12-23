<agent_operating_protocol repo="Pentacles" engine="alchm-crucible" version="1.1.0">
  <runtime_policy mandatory="true">
    <package_manager>Bun-strict (`bun run ...`, `bunx ...`, `bun --bun run dev`). Never invoke `npm` or `npx`.</package_manager>
    <port_hygiene>Check and clear ports `3000`, `4173`, and `5173` (`lsof -ti:3000 -ti:4173 -ti:5173`) before starting dev servers; terminate spawned servers before finishing.</port_hygiene>
    <hardware_budget>Apple Silicon M5 / 16 GB unified memory. Avoid concurrent builds or browsers during full scans.</hardware_budget>
  </runtime_policy>

  <crucible_workflow mandatory="true">
    <step order="1" name="boot_brief">Run `alchm brief --task &lt;ID&gt;` (&lt;1,200 tokens) instead of reading cold archives in `.alchm/history/completed-tracks.xml`.</step>
    <step order="2" name="isolate_worktree">For heavy multi-file work, run `alchm worktree create &lt;slug&gt; --base origin/main` (places worktree under `~/alchm-work/Pentacles/`, outside iCloud `~/Desktop`). Never revert dirty edits on the shared checkout.</step>
    <step order="3" name="fast_inner_loop">During edits, run `alchm check --agent` (docs-only fast path, diffGuard, changed-file eslint, incremental tsc, tree-hash receipt cache).</step>
    <step order="4" name="risk_gated_crosscheck">Before sealing, run `alchm crosscheck --agent` (uses `$0.00` local verifier on low-risk diffs; escalates to external council on `.alchm/**`, `server/src/**`, `contracts/**`, `programs/**`, `Anchor.toml`, `Cargo.toml`, `.env*`, `**/*.sql`, `src/idl/**`, `src/lib/solana*`, `src/web3/solana*`, `src/web3/esms*`, or &gt;150 lines).</step>
    <step order="5" name="atomic_seal">Close out with `alchm seal --agent` (enforces clean-tree HEAD receipt, monotonic ratchet, and cold-archiving XML `NEXT_SESSION_PROMPT.md` verification).</step>
    <step order="6" name="pre_push_hook">Keep `.git/hooks/pre-push` managed via `alchm hooks install` so non-interactive clients (Codex, Antigravity, Claude Code) include `PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"` and run `ALCHM_AGENT=1 alchm verify --pre-push --agent`.</step>
  </crucible_workflow>

  <hard_invariants>
    <invariant id="pentacle_ledger_sovereignty" mandatory="true">Pentacle balances (⛤) live ONLY in Pentacles SpacetimeDB (`server/src/**`). Every debit is a one-shot reducer call per `(sink, reference)`. Preserve Pentacle ledger invariants I1–I7 (authoritative 18-decimal ledger, exact `× 10^14` Solana 4-decimal atom bridge, `(sink, reference)` idempotency, infallible saturating checkpoints, Vessel/Pentacles separation, CAIP-2 chain boundaries).</invariant>
    <invariant id="high_risk_game_and_chain_escalation" mandatory="true">`.alchm/config.json` MUST escalate external council review on `server/src/**`, `contracts/**`, `programs/**`, `Anchor.toml`, `Cargo.toml`, `**/Cargo.toml`, `.env*`, `**/*.sql`, `src/idl/**`, `src/lib/solana*`, `src/web3/solana*`, `src/web3/esms*`, and `src/crucible/**`.</invariant>
    <invariant id="preserve_gameplay_specs" mandatory="true">Consult and preserve references to all 8 gameplay/architecture docs: `docs/DEMO_SITE_FLOW.md`, `docs/DEMO_TRAINING_LOOP.md`, `docs/MELEE_QUANTITIES.md`, `docs/ZONES_AND_LIVE_PLAY.md`, `docs/BOARD_ROUND_REPLAY.md`, `docs/CARD_INSPECTION.md`, `docs/AGENT_COURT.md`, and `docs/HUMAN_MULTIPLAYER.md`.</invariant>
    <invariant id="cache_gitignore" mandatory="true">Ignore `.alchm/cache/`, `.alchm/runs/`, and `.alchm/workspaces.json`; commit `.alchm/baselines/`, `.alchm/history/`, and `.alchm/config.json`.</invariant>
    <invariant id="machine_owned_baseline" mandatory="true">Never hand-edit `.alchm/baselines/crucible-baseline.json` or `.alchm/history/completed-tracks.xml`. Lock improvements exclusively via `alchm seal --agent` or `alchm ratchet`.</invariant>
    <invariant id="secret_isolation" mandatory="true">Never expose provider API keys, auth tokens, or signing secrets to the browser bundle or commit artifacts.</invariant>
  </hard_invariants>
</agent_operating_protocol>
