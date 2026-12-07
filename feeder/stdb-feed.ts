// Pentacles — shared SpacetimeDB 2.x WebSocket feed for the companion services.
//
// Replaces the old 3s HTTP /sql poll loop with a reactive subscription: the SDK
// keeps a client cache and fires onInsert as new rows arrive. Each feeder hands us
// a subscription query (e.g. "SELECT * FROM oracle_request WHERE answered = false")
// and an onRow handler; we deliver the startup backlog (onApplied) plus every later
// insert. Rows are normalized to the snake_case shape the feeders already expect, so
// each service's processX() and its HTTP answer path are unchanged.
//
// An in-flight guard (keyed by idField) prevents the same row from being processed
// twice if a reconnect re-delivers a still-unanswered backlog row. Reads flow over
// the WebSocket; writes (answer_* reducers) stay on the owner-gated HTTP path.
//
// RE-SWEEP: the subscription only fires when a row ARRIVES. A row whose processing
// failed transiently (e.g. a 429/5xx left it unanswered) used to sit until a WS
// reconnect re-delivered the backlog. Every RESWEEP_MS (default 5 min) we therefore
// run the same query as a one-shot HTTP /sql fetch and re-dispatch any row that is
// not already in flight — the same in-flight set guards both paths, and a row a
// service is deliberately holding (e.g. the oracle's rate-limit queue keeps its
// processRequest parked) stays in-flight and is never double-enqueued.
import { logError } from "./log-error";
import { DbConnection, tables } from "../src/module_bindings";
import { normalizeWsRow } from "../src/net/ws-normalize.js";

export interface FeedOptions {
  uri: string;
  db: string;
  token?: string;
  /** Table accessor name, e.g. "oracle_request". */
  table: string;
  /** Subscription SQL, e.g. "SELECT * FROM oracle_request WHERE answered = false".
   *  Also reused verbatim for the periodic one-shot /sql re-sweep. */
  query: string;
  /** Field used to de-dupe in-flight processing, e.g. "request_id". */
  idField: string;
  /** Process one (normalized, snake_case) row. */
  onRow: (row: Record<string, any>) => Promise<void>;
  /** Optional client-side filter (belt-and-suspenders alongside the query WHERE). */
  accept?: (row: Record<string, any>) => boolean;
  /** Log prefix, e.g. "Oracle". */
  label: string;
  /** Re-sweep period in ms; defaults to env RESWEEP_MS (300000). <= 0 disables. */
  resweepMs?: number;
}

export const RECONNECT_DELAYS_MS = [3000, 6000, 12000, 30000, 60000] as const;

/**
 * Exponential WebSocket reconnect delay with bounded +0..20% jitter, capped at 60_000ms.
 */
export function nextReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const index = Math.max(0, Math.min(Math.floor(attempt), RECONNECT_DELAYS_MS.length - 1));
  const base = RECONNECT_DELAYS_MS[index];
  const clampedRandom = Math.max(0, Math.min(1, random()));
  const maxJitter = Math.min(Math.round(base * 0.2), 60_000 - base);
  return Math.min(60_000, base + Math.round(maxJitter * clampedRandom));
}

// ── One-shot HTTP /sql (read-only) ──────────────────────────────────────────
//
// The pre-WebSocket poll transport, kept for point reads (constellation's
// regionCommit) and the re-sweep. Rows come back positional with a SATS schema;
// decodeSats mirrors normalizeWsRow's output shape for the value kinds the
// feeders actually consume: enum → PascalCase variant-name string (e.g. "Open",
// "Mars"), Option → value|null, Identity/ConnectionId → "0x…" hex string,
// Timestamp → micros number. Other products and primitives pass through untouched.

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Special one-field wrapper products the server emits as a positional
// single-element array; unwrapping them matches normalizeWsRow's plain values.
const WRAPPER_FIELDS = new Set(["__identity__", "__connection_id__", "__timestamp_micros_since_unix_epoch__"]);

interface SpacetimeVariant {
  name?: string | { some?: string };
  algebraic_type?: unknown;
}

interface SpacetimeProductElement {
  name?: string | { some?: string };
  algebraic_type?: unknown;
}

interface SpacetimeType {
  Sum?: {
    variants?: SpacetimeVariant[];
  };
  Product?: {
    elements?: SpacetimeProductElement[];
  };
  Array?: SpacetimeType;
}

const elementName = (e: SpacetimeProductElement | undefined): string | undefined =>
  e?.name === undefined ? undefined : typeof e.name === "string" ? e.name : e.name.some;

export function decodeSats(type: SpacetimeType | null | undefined, val: unknown): unknown {
  if (type?.Sum) {
    const variants = type.Sum.variants ?? [];
    if (!Array.isArray(val)) return val;
    const [tag, payload] = val as [number, unknown];
    const variant = variants[tag];
    const vname = (variant && (typeof variant.name === "string" ? variant.name : variant.name?.some)) ?? String(tag);
    const isOption = variants.length === 2 && variants.some((v) => (typeof v?.name === "string" ? v.name : v?.name?.some) === "none");
    if (isOption) return vname === "none" ? null : decodeSats(variant?.algebraic_type as SpacetimeType, payload);
    // /sql schemas name sum variants lowerFirst ("open", "tectonicRoot", "mars");
    // the WS bindings — and every feeder predicate built against them, e.g.
    // jing's row.state === "Open" and COUNTER_OF[opening] — use PascalCase tags.
    // Restore the tag casing so both transports deliver the same shape.
    return upperFirst(vname);
  }
  if (type?.Array && Array.isArray(val)) {
    // Vec<T>: decode each element against T, so a Vec of structs (e.g.
    // agent_chart.placements, melee_result.seats) arrives as an array of
    // objects — the shape the WS bindings deliver — not positional arrays.
    return val.map((v) => decodeSats(type.Array, v));
  }
  if (type?.Product) {
    // Identity et al arrive as a positional single-element product wrapping the
    // value (e.g. ["0xc200…"]); unwrap to the plain hex string / micros number
    // normalizeWsRow delivers (constellation's regionCommit interpolates the
    // trader identity into a /sql WHERE clause, so the wrapper array breaks it).
    const els = type.Product.elements ?? [];
    const ename = elementName(els[0]);
    if (els.length === 1 && ename && WRAPPER_FIELDS.has(ename) && Array.isArray(val) && val.length === 1) {
      return val[0];
    }
    // Any other struct: positional values → { field: decoded value }.
    if (Array.isArray(val) && val.length === els.length && els.length > 0 && els.every((e) => elementName(e))) {
      const out: Record<string, unknown> = {};
      els.forEach((e, i) => {
        out[elementName(e) as string] = decodeSats(e.algebraic_type as SpacetimeType, val[i]);
      });
      return out;
    }
  }
  // Schema-less safety net for the same Identity shape (one-element array
  // holding a 0x-prefixed hex string).
  if (!type && Array.isArray(val) && val.length === 1 && typeof val[0] === "string" && /^0x[0-9a-fA-F]+$/.test(val[0])) {
    return val[0];
  }
  return val;
}

interface SpacetimeSchemaElement {
  name?: string | { some?: string };
  algebraic_type?: SpacetimeType;
}

export async function sqlOneShot(
  uri: string,
  db: string,
  token: string | undefined,
  query: string,
  signal?: AbortSignal,
): Promise<Array<Record<string, any>>> {
  const headers: Record<string, string> = { "Content-Type": "text/plain" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${uri}/v1/database/${db}/sql`, {
    method: "POST",
    headers,
    body: query,
    signal,
  });
  if (!res.ok) throw new Error(`sql ${res.status}: ${await res.text().catch(() => "")}`);
  const json = await res.json() as unknown;
  const stmt = (Array.isArray(json) ? json[json.length - 1] : json) as Record<string, any>;
  const els = (stmt?.schema?.elements ?? []) as SpacetimeSchemaElement[];
  const cols = els.map((e, i: number) => (typeof e?.name === "string" ? e.name : e?.name?.some ?? `col${i}`));
  const types = els.map((e) => e?.algebraic_type);
  return (stmt?.rows ?? []).map((row: unknown[]) => {
    const o: Record<string, any> = {};
    row.forEach((v, i) => (o[cols[i] ?? `col${i}`] = decodeSats(types[i], v)));
    return o;
  });
}

// ── Reactive feed + re-sweep ────────────────────────────────────────────────

/**
 * The generated accessor for a SQL table name (`oracle_request` → `oracleRequest`),
 * or null when the bindings have no such table. Private tables are only present
 * because `bun run gen` passes `--include-private`; without them a feed cannot
 * decode its own rows.
 */
export function feedTableAccessor(table: string, known: Record<string, unknown> = tables): string | null {
  const camel = table.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  if (Object.hasOwn(known, camel)) return camel;
  if (Object.hasOwn(known, table)) return table;
  return null;
}

export function startFeed(opts: FeedOptions): void {
  const { label } = opts;
  // Fail the service at startup rather than connect and handle nothing: the
  // supervisor then reports it down instead of "up".
  const accessor = feedTableAccessor(opts.table);
  if (!accessor) {
    throw new Error(
      `[${label}] table "${opts.table}" is not in src/module_bindings. ` +
      `Regenerate with \`bun run gen\` (it must include private tables).`,
    );
  }
  const inFlight = new Set<string>();

  // Re-sweep TOCTOU guard: a row that completes (answered) DURING the /sql round
  // trip has already left inFlight by the time the stale snapshot row is
  // dispatched, so the in-flight set alone would let it re-run onRow — one
  // duplicate billed brain/Claude call. Recording each id for a short grace
  // window after it finishes closes that gap. 60s comfortably covers the /sql
  // round trip while staying well under RESWEEP_MS (default 5 min), so a row
  // whose processing genuinely failed is still retried on the next sweep.
  const DONE_GRACE_MS = 60_000;
  const recentlyDone = new Map<string, number>(); // id → finished-at ms

  // Route one already-normalized row through accept → in-flight dedupe → onRow.
  // Returns true if the row was actually dispatched (used by the re-sweep to log
  // only when it picked something up). The accept/dedupe/add sequence is fully
  // synchronous, so a WS insert and a re-sweep hit racing on the same id can
  // never both pass the guard.
  const dispatch = (row: Record<string, any>): boolean => {
    if (opts.accept && !opts.accept(row)) return false;
    const id = String(row[opts.idField]);
    if (inFlight.has(id)) return false;
    const doneAt = recentlyDone.get(id);
    if (doneAt !== undefined && Date.now() - doneAt < DONE_GRACE_MS) return false;
    inFlight.add(id);
    (async () => {
      try {
        await opts.onRow(row);
      } catch (err) {
        console.error(`[${label}] onRow error for ${opts.idField}=${id}:`, logError(err));
      } finally {
        inFlight.delete(id);
        recentlyDone.set(id, Date.now());
        // Opportunistic prune so the map can't grow without bound.
        const cutoff = Date.now() - DONE_GRACE_MS;
        for (const [k, t] of recentlyDone) if (t <= cutoff) recentlyDone.delete(k);
      }
    })();
    return true;
  };

  // WS rows arrive in SDK shape (camelCase keys, tagged enums) — normalize first.
  const handle = (raw: unknown) => { dispatch(normalizeWsRow(raw)); };

  let reconnecting = false;
  let reconnectAttempt = 0;
  const scheduleReconnect = () => {
    if (reconnecting) return;
    reconnecting = true;
    const delayMs = nextReconnectDelayMs(reconnectAttempt);
    reconnectAttempt += 1;
    console.warn(`[${label}] Scheduling WebSocket reconnect in ${delayMs}ms (attempt ${reconnectAttempt}).`);
    setTimeout(() => { reconnecting = false; connect(); }, delayMs);
  };

  const connect = () => {
    try {
      let builder = DbConnection.builder()
        .withUri(opts.uri)
        .withDatabaseName(opts.db)
        .onConnect((conn: DbConnection) => {
          console.log(`[${label}] WebSocket connected; subscribing.`);
          const tableObj = (conn.db as any)[accessor];
          // Fire on every new row entering the subscribed (filtered) set.
          tableObj.onInsert((_ctx: unknown, row: unknown) => { handle(row); });
          conn
            .subscriptionBuilder()
            .onApplied(() => {
              reconnectAttempt = 0;
              const rows = [...tableObj.iter()] as unknown[];
              if (rows.length) console.log(`[${label}] backlog: ${rows.length} pending row(s).`);
              for (const r of rows) handle(r);
            })
            .onError((ctx: any) => {
              // A rejected subscription (e.g. a token that is not the owner's,
              // reading a private table) leaves the socket open and the feed
              // idle. Exit, so the supervisor restarts it with backoff and
              // reports it down meanwhile.
              console.error(`[${label}] subscription error:`, logError(ctx?.event), "(exiting; the supervisor restarts this feed)");
              process.exit(1);
            })
            .subscribe([opts.query]);
        })
        .onConnectError((_ctx: unknown, err: any) => {
          console.error(`[${label}] connect error:`, logError(err));
          scheduleReconnect();
        })
        .onDisconnect((_ctx: unknown, err: any) => {
          console.warn(`[${label}] disconnected${err ? ": " + logError(err) : ""}; reconnecting…`);
          scheduleReconnect();
        });
      if (opts.token) builder = builder.withToken(opts.token);
      builder.build();
    } catch (err) {
      console.error(`[${label}] failed to build connection:`, logError(err));
      scheduleReconnect();
    }
  };

  connect();

  // Periodic re-sweep: catch rows a transient failure left behind without waiting
  // for a WS reconnect. One-shot /sql of the SAME query; anything already in
  // flight (including rows a service is holding in its own queue) is skipped.
  const resweepMs = opts.resweepMs ?? Number(process.env.RESWEEP_MS ?? "300000");
  if (resweepMs > 0) {
    setInterval(async () => {
      try {
        const rows = await sqlOneShot(opts.uri, opts.db, opts.token, opts.query);
        let picked = 0;
        for (const row of rows) if (dispatch(row)) picked++;
        if (picked) console.log(`[${label}] re-sweep: re-dispatched ${picked} stale row(s).`);
      } catch (err) {
        // Read-only + retried in RESWEEP_MS anyway — warn, never crash the feed.
        console.warn(`[${label}] re-sweep failed:`, logError(err));
      }
    }, resweepMs);
  }
}
