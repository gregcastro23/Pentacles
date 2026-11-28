# Melee quantities and player terminology

Recorded 2026-11-27 from the current referee, browser engine, demo ledger, and earlier design notes. The interface calls match scoring units **Pentacles** while keeping their established numerical values. This is a presentation mapping, not a new reward conversion or a change to the rules.

## Player wording and stored quantities

| Player wording | Existing field or calculation | Meaning |
| --- | --- | --- |
| **Captured Pentacles** | `counters` | Scoring value collected through tricks, including the final-trick bonus. An Excuse's value stays with its owner. |
| **Meld Pentacles** | `melds_value` / `meldsValue` | Scoring bonuses declared from the original hand. |
| **Pentacle score** | `score` | Captured Pentacles plus meld Pentacles. Highest score wins the melee. |
| **Demo Pentacle stake** | `practiceEntry.stakeUnits` | The local training entry reserved by converting a four-resource basket. |
| **Demo Pentacle prize** | `practiceEntry.pot` / `practiceSettlement.payout` | The simulated entries awarded to the round winner. |
| **Demo Pentacle wallet** | `DemoSession._pentacles`, exposed as `economy.pentacles` | Local prize balance. It does not increase by the match's scoring total. |
| **E/S/M/S award** | Reward `allocated` and `credited` | Separate chart-based Essence, Spirit, Matter, and Substance amounts. |

Retain `counters`, `counterValue`, `excuseCounters`, `melds_value`, `score`, and the corresponding generated bindings and replay fields. Existing records and the Rust/JS parity contract use those names; presentation does not require a schema migration. See [seat fields](../server/src/tables.rs#L317), [browser scoring](../public/arcanaTrickEngine.js#L236), and [referee scoring](../server/src/melee.rs#L298).

The **Pentacles card suit** remains the Earth suit. Captured Pentacles can come from scoring cards in any of the four suits, and from the three Major Honours; they are not restricted to cards of the Pentacles suit.

## Demo interface and verification

The subsequent guided-play release keeps these scoring and wallet quantities unchanged. The hand now explains legality through the referee, and public plays identify the actor and provisional leader. Explicit unfinished-entry recovery replaces automatic reload refunds; stale boards pause, including when a recording fails on the final card. See [the current release evidence](DEMO_TRAINING_LOOP.md#guided-play-and-entry-recovery-release-2026-11-27).

The table now uses a bounded main scroller with the hand as a persistent bottom sibling. Cards measure 124 × 180 on desktop, 112 × 166 on portrait phones, and 104 × 132 in short landscape windows. The tray includes Review, Next trick, and Round results actions; continuing explicitly returns the board to the next trick. Optional Court and Arcana controls live in the Tools menu. Inverted played cards retain their recorded orientation.

Unrelated map updates preserve the actual hand, header, and practice control nodes. Relevant changes—including late public cards that affect legality—refresh the rendered controls. Keyboard focus, horizontal hand position, selected reviews, and native disclosure state are retained. Per-trick toast repetition was removed, and remaining notifications are positioned clear of the hand.

On 2026-11-27, the complete client suite, build, production smoke checks, and 40 focused gameplay/control tests passed. Browser verification covered 1280 × 720 desktop, 390 × 844 portrait, and 844 × 390 landscape. A complete twelve-trick match was verified on production with captured/meld/total Pentacle columns, one final-trick bonus, recorded reviews, and correctly separate wallet settlement. Both production domains served the tested build (`dpl_AuN9sjHBZ1eqxWfoHzN7yngLfVnG`, HTML SHA-256 `31d73dd1d53d68012527e5128158010da793e094bbeeccc0de49bf509cdb8bfb`) with the existing five response security headers. No server or schema rollout was needed.

## Existing scoring values

| Card or event | Pentacles scored |
| --- | ---: |
| Minor Ace, Ten, or King | 10 |
| The Fool (0), Magician (I), or World (XXI) | 10 |
| An inverted scoring card | 5 |
| Other Minor cards or standard Majors | 0 |
| Winning trick twelve | 10 additional |

These values are implemented in [Rust `counter_value`](../server/src/melee.rs#L298) and [JS `counterValue`](../public/arcanaTrickEngine.js#L236). The Fool is the Excuse: it does not compete for the trick or enter the winner's captured pile, and its value is credited to its owner. Inversion still reduces its scoring value to 5. See [trick evaluation](../server/src/melee.rs#L479).

The current settlement equation is:

```text
Pentacle score = captured Pentacles + meld Pentacles
```

The final-trick +10 is **already inside** captured Pentacles. A review may show a separate “Final trick +10” annotation, but must not add it again. For example, 40 captured Pentacles, including that bonus, plus 20 meld Pentacles produces a score of 60. [Live settlement explicitly passes `false` for another climax addition](../server/src/reducers.rs#L3689).

Equal final scores use the earliest dealt seat. Older two-player Guardian notes describe a gate handicap and ties holding the gate; those are not the current multi-seat settlement tiebreak. See [winner selection](../server/src/reducers.rs#L3258).

## Entries, prizes, and E/S/M/S

The training recipe consumes **1.0000 of each E/S/M/S resource per 1 Demo Pentacle**. The default .2500 entry therefore consumes .2500 Essence, .2500 Spirit, .2500 Matter, and .2500 Substance. With six seats matching that entry, the simulated prize is 1.5000 Demo Pentacles. This prize is determined by entries and seat count, not by how many scoring Pentacles were captured. See [training quote](../src/alchm-chart/demo-economy.js#L67) and [entry reservation](../src/alchm-chart/demo-session.js#L237).

The winner receives the prize; a human win credits the local prize wallet once. Its separate chart-based E/S/M/S reward is credited to the local resource wallet. A historical opponent winning does not credit either award to the player's wallet. Unfinished entries refund their original resource basket once; reviewing a completed match awards nothing again. See [demo settlement](../src/alchm-chart/demo-session.js#L281) and the [training lifecycle](DEMO_TRAINING_LOOP.md).

Current live melee instead credits the winner's chart-based E/S/M/S allocation to game pools and records a faucet transaction. Its yield starts from 5 ESMS, scales with score and performance, and may receive a 1.5000 ESMS climax bonus. The performance thresholds currently use **captured value >=120** and **score >=70**; they do not count twelve tricks or seven tricks. The live caller currently supplies favored-zone and neutral-sky inputs. See [live reward settlement](../server/src/reducers.rs#L3724) and [yield calculation](../server/src/faucet.rs#L289).

Nominal allocations use four-decimal precision. Actual live Jing pool credits use tenths and floor smaller remainders; the demo reward preview follows that credit rounding. Preserve “allocated” versus “credited” where they differ. See [pool unit conversion](../server/src/reducers.rs#L7743) and [demo reward](../src/alchm-chart/demo-rewards.js).

The live [Pentacle conversion balance](../server/src/tables.rs#L1537) is another distinct representation: free and bound **four-element atom vectors**, in Spirit/Essence/Matter/Substance order. [Conversion reducers](../server/src/conversion.rs#L262) mirror owner-gated credits and escrows. They do not establish a match-counter-to-wallet exchange or the demo's scalar entry recipe. The [live melee queue](../server/src/reducers.rs#L4611) currently charges no E/S/M/S entry fee.

## Legacy quantities that must not become duplicate rewards

Earlier local Guardian gameplay computes `pentaclesYield` from alchemical card thermodynamics, with a minimum yield of 15. It uses that quantity for synthesized-card output, while separately adding a fixed **500** to `player.tokens` on victory. See [alchemical yield](../public/alchemicalPillars.js#L377) and [legacy victory handling](../public/client.js#L2327). Its [“Yielded +… Pentacles” toast](../public/app.js#L2217) obscures this distinction; it does not prove that the yield itself was added to a Pentacle wallet.

Do not import that legacy 500-token award, the alchemical yield, or the displayed Pentacle score into current demo/live settlement as another wallet credit. Changing scoring labels leaves match quantities, E/S/M/S policy, entry pricing, and all once-only settlement rules intact. The [original melee plan](ZONE_MELEE_ARCANA_TRICK_PLAN.md#L310) also distinguishes the score that decides the winner from the yield that determines rewards.
