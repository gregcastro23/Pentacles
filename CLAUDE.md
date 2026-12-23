<claude_operating_protocol repo="Pentacles" engine="alchm-crucible" version="1.1.0">
  <delegation>Follow `AGENTS.md` in the repository root as the canonical operating contract for Alchm Crucible v1.1 across Codex, Antigravity, and Claude Code.</delegation>
  <quick_commands>
    <cmd order="1">`alchm brief --task &lt;ID&gt;` — Compact &lt;1,200-token session brief with live hygiene, hard invariants, and symbol snippets.</cmd>
    <cmd order="2">`alchm worktree create &lt;slug&gt; --base origin/main` — Isolated worktree under `~/alchm-work/Pentacles/` (iCloud-safe).</cmd>
    <cmd order="3">`alchm check --agent` — Fast change-aware inner loop with tree-hash receipts.</cmd>
    <cmd order="4">`alchm crosscheck --agent` — Risk-gated blind adversarial verification (escalates on `server/src/**`, `contracts/**`, `Anchor.toml`, `Cargo.toml`, `**/*.sql`, `.env*`, `src/idl/**`, `src/lib/solana*`).</cmd>
    <cmd order="5">`alchm seal --agent` — Atomic full verify + monotonic ratchet + XML handoff compile + clean HEAD receipt.</cmd>
    <cmd order="6">`alchm hooks install` — Installs `.git/hooks/pre-push` with `PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"`.</cmd>
  </quick_commands>
  <verify_gates>`alchm handoff verify`, `alchm check --agent`, `alchm seal --agent`, `alchm verify --pre-push --agent`, `bun --no-env-file run test:client`.</verify_gates>
</claude_operating_protocol>
