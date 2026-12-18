# Card inspection and navigation

Added 2026-11-28. One shared native dialog replaces the two-sided collection card inspector and supports a variable number of information pages.

- In a melee hand, a short click or Enter still plays an eligible card. Hold for 450 ms, or press I/F2 on a focused card, to inspect without playing. Arrow/Home/End hand navigation still reaches locked cards.
- Public played cards in the current trick and local trick reviews open on click, hold, Enter, or Space.
- Training and registered collection cards open on click or hold. Explicit fusion and selected siege-slot workflows retain their short-click behavior; holding only inspects. Equip and loadout changes have separately labeled actions.
- Sky sidebar cards now inspect instead of unexpectedly entering the legacy fusion flow. Their inspector links to My Pentacles for management. Explicit drag-to-zone remains available, and a completed inspection hold cancels the pending touch ritual drop.

The expanded card turns through artwork; current melee readings when a round was supplied; supplied collection stats; Sacred Seven; the eleven stored planetary readings; symbolism and affinities; and meaning/description. Page buttons allow direct access, while clicking the card or using Previous/Next and arrow keys cycles through all available pages. Escape and Back to cards dismiss only the inspector and restore focus. Long content scrolls inside the card while navigation stays visible. Reduced-motion preference removes the entry animation.

Catalog readings come from the existing 78-card registry. They do not replace the live melee referee: frozen Major potency, minor trick rank, captured Pentacles, orientation, and caller-supplied legality are shown separately. The Fool remains the Excuse and cannot win. Missing readings are unavailable rather than invented, and face-down payloads reveal no identity, art, stats, or lore. The inspector never reads opponent hands or submits a card.

`src/shared/card-inspection.js` is the DOM-free read model. `src/ui/card-inspector.js` owns the dialog and pages. `src/ui/card-inspection-gesture.js` separates short activation from holds, cancels on scroll/drag, ignores nested controls, suppresses release clicks, and cleans up listeners. Collection and melee owners close their inspector when the view is destroyed; normal repaint preserves the open dialog and restores focus to a replacement tile when needed.

Tests cover model truthfulness, hidden cards, dialog navigation/dismissal/focus, actions only when explicitly requested, gesture cancellation and suppression, and actual collection/melee controller behavior. Browser acceptance includes a real 650 ms hold with all twelve hand cards and the funded entry retained, phone pages, and returning to gameplay.

The training-deck check also corrected Roman-numeral Major cards that previously appeared as “NaN of …”, including the Fool incorrectly presented as “0 of Swords”. Tiles and inspection now share the canonical read model. Actual generated chart cards remain unchanged. Browser verification found 28 valid names and 28 artwork images, checked the Fool’s seven ratings and lore, and restored focus to its tile after dismissal.

The full client suite passed. After the training-card correction, 50 focused tests passed; the final keyboard regression, training suite, production build, smoke tests, and scoped whitespace checks also passed. Phone verification at 390×844 confirmed no horizontal overflow and fixed navigation outside the scrolling detail page. The existing large-main-chunk build warning remains. No server, schema, or database changes are required.

## Production verification on November 28, 2026

Deployment `dpl_51TPnSZzyu9LPq8FBocSE7gP5S25` served both `pentacles.alchm.kitchen` and `pentacles.vercel.app` during this check. Both returned HTTP 200, all five existing security headers, and the tested HTML SHA-256 `0026c16d8e84f65bad623f32516911e28454d66df6ed37bf51328c6986ae8b79`.

Production browser checks opened The Magician from the sky sidebar with no fusion bar, viewed all seven Sacred ratings, followed the management action into My Pentacles, inspected a collection card with explicit siege/loadout actions, advanced planetary information with keyboard arrows, and returned focus to the same collection card. Browser error logs were empty. No live play, fusion, or loadout action was submitted during verification.
