// Every reactive feed must find its table in the generated bindings. The oracle
// feed reads `oracle_request`, a PRIVATE table, so the bindings must be generated
// with --include-private; without it the feed used to crash-loop (and, after a
// "safe lookup" patch, connect and silently handle nothing).
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import { logError } from "../feeder/log-error";
import { pipePrefixed } from "../feeder/all";
import { feedTableAccessor, startFeed } from "../feeder/stdb-feed";

const FEEDER_DIR = new URL("../feeder/", import.meta.url);

/** `table:` of every startFeed({...}) call in feeder/*.ts. */
function feedTables(): { file: string; table: string }[] {
  const out: { file: string; table: string }[] = [];
  for (const file of fs.readdirSync(FEEDER_DIR).filter((f) => f.endsWith(".ts"))) {
    const src = fs.readFileSync(new URL(file, FEEDER_DIR), "utf8");
    for (const m of src.matchAll(/startFeed\(\{[\s\S]*?table:\s*"([a-z0-9_]+)"/g)) out.push({ file, table: m[1] });
  }
  return out;
}

describe("feed tables resolve against src/module_bindings", () => {
  test("every startFeed table has a generated accessor", () => {
    const found = feedTables();
    expect(found.map((f) => f.table).sort()).toEqual(expect.arrayContaining(["duel_challenge", "jing_duel", "oracle_request", "pillar_duel"]));
    for (const { file, table } of found) {
      expect({ file, table, accessor: feedTableAccessor(table) }).not.toMatchObject({ accessor: null });
    }
  });

  test("private tables are generated (bun run gen passes --include-private)", () => {
    expect(feedTableAccessor("oracle_request")).toBe("oracleRequest");
    expect(feedTableAccessor("oracle_reply")).toBe("oracleReply");
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.scripts.gen).toContain("--include-private");
  });
});

describe("feedTableAccessor", () => {
  const known = { oracleRequest: {}, legacy_name: {} };
  test("prefers the camelCase accessor, falls back to the raw name", () => {
    expect(feedTableAccessor("oracle_request", known)).toBe("oracleRequest");
    expect(feedTableAccessor("legacy_name", known)).toBe("legacy_name");
    expect(feedTableAccessor("missing_table", known)).toBe(null);
    expect(feedTableAccessor("constructor", known)).toBe(null);
  });
});

describe("startFeed", () => {
  test("a table missing from the bindings fails at startup, before connecting", () => {
    expect(() => startFeed({
      uri: "http://127.0.0.1:1", db: "none", table: "no_such_table", query: "SELECT * FROM no_such_table",
      idField: "id", onRow: async () => {}, label: "Test", resweepMs: 0,
    })).toThrow(/table "no_such_table" is not in src\/module_bindings/);
  });
});


describe("nextReconnectDelayMs", () => {
  test("follows [3000, 6000, 12000, 30000, 60000] ladder and caps jitter at 60_000ms", async () => {
    const { nextReconnectDelayMs, RECONNECT_DELAYS_MS } = await import("../feeder/stdb-feed");
    expect([...RECONNECT_DELAYS_MS]).toEqual([3000, 6000, 12000, 30000, 60000]);

    expect([0, 1, 2, 3, 4, 5, 99].map((attempt) => nextReconnectDelayMs(attempt, () => 0))).toEqual([
      3000, 6000, 12000, 30000, 60000, 60000, 60000,
    ]);
    expect(nextReconnectDelayMs(-2, () => 0)).toBe(3000);

    for (let attempt = 0; attempt <= 6; attempt++) {
      const min = nextReconnectDelayMs(attempt, () => 0);
      const max = nextReconnectDelayMs(attempt, () => 1);
      expect(max).toBeGreaterThanOrEqual(min);
      expect(max).toBeLessThanOrEqual(60_000);
    }
  });
});

describe("connection error logging", () => {
  test("retains diagnostics without WebSocket tokens or bearer credentials", () => {
    const message = logError(new Error("503 database paused wss://host/db/subscribe?token=secret.jwt.value&compression=None"));
    expect(message).toBe("503 database paused wss://host/db/subscribe?token=[redacted]&compression=None");
    expect(logError({ message: "Authorization: Bearer abc+/==" })).toBe("Authorization: Bearer [redacted]");
    expect(logError({ token: "private" })).toBe("Unknown error");
    expect(logError("auth rejected eyJhcg.eyJzdWI.example")).toBe("auth rejected [redacted JWT]");
  });

  test("supervisor sanitizes SDK output across chunks and the final partial line", async () => {
    const chunks = ["connection wss://host?access_token=pri", "vate&compression=none\nAuthorization: Bear", "er second"];
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    const lines: string[] = [];
    await pipePrefixed(stream, "oracle", line => lines.push(line));
    expect(lines).toEqual([
      "[oracle] connection wss://host?access_token=[redacted]&compression=none",
      "[oracle] Authorization: Bearer [redacted]",
    ]);
  });
});
