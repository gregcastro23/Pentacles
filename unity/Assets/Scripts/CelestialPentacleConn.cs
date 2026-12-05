// Pentacles — Unity ↔ SpacetimeDB connection manager.
//
// Generate the bindings this file needs from the module dir:
//   bun run gen:unity (from the repository root)
//
// That emits `DbConnection`, `Reducers`, table row types (Player, Zone,
// StarNode, Card …) and the value types (NatalChart, Placement, Planet,
// Suit, BattleLog) under the `SpacetimeDB.Types` namespace.
//
// Attach to a bootstrap GameObject in your first scene.

using System.Collections.Generic;
using SpacetimeDB;
using SpacetimeDB.Types;
using UnityEngine;

public class CelestialPentacleConn : MonoBehaviour
{
    public const string ProductionHost = "wss://maincloud.spacetimedb.com";
    public const string ProductionDatabase = "asol";
    [SerializeField] string host = ProductionHost;
    [SerializeField] string databaseName = ProductionDatabase;
    string TokenKey => $"stdb.token.{host.TrimEnd('/')}.{databaseName}";

    public static CelestialPentacleConn Instance { get; private set; }
    public DbConnection Conn { get; private set; }
    public Identity LocalIdentity { get; private set; }
    public bool IsConnected { get; private set; }
    public bool IsSubscribed { get; private set; }
    public string ConnectionStatus { get; private set; } = "Connecting to the sky…";

    // Called by the launch scene before Start. Tokens are isolated per target.
    public void Configure(string serverUri, string database)
    {
        if (Conn != null) throw new System.InvalidOperationException("Connection already started.");
        host = serverUri;
        databaseName = database;
    }

    void Awake()
    {
        if (Instance != null && Instance != this) { Destroy(gameObject); return; }
        Instance = this;
        DontDestroyOnLoad(gameObject);
    }

    void Start()
    {
        var builder = DbConnection.Builder()
            .WithUri(host)
            .WithDatabaseName(databaseName)
            .OnConnect(HandleConnect)
            .OnConnectError(HandleConnectError)
            .OnDisconnect(HandleDisconnect);

        var token = PlayerPrefs.GetString(TokenKey, "");
        if (string.IsNullOrEmpty(token) && host == ProductionHost && databaseName == ProductionDatabase)
            token = PlayerPrefs.GetString("stdb.token", ""); // Previous Maincloud-only bootstrap.
        if (!string.IsNullOrEmpty(token))
            builder = builder.WithToken(token);

        Conn = builder.Build();
    }

    // CRITICAL: advance the connection every frame, or no updates/callbacks arrive.
    void Update() => Conn?.FrameTick();

    void HandleConnect(DbConnection conn, Identity identity, string token)
    {
        LocalIdentity = identity;
        IsConnected = true;
        PlayerPrefs.SetString(TokenKey, token);
        PlayerPrefs.Save();
        ConnectionStatus = "Loading the sky…";
        Debug.Log($"[STDB] Connected as {identity}");

        // The whole sky is public state — subscribe and let it cache locally.
        conn.SubscriptionBuilder()
            .OnApplied(_ =>
            {
                IsSubscribed = true;
                ConnectionStatus = "Connected";
                Debug.Log("[STDB] Sky state applied");
            })
            .OnError((_, error) =>
            {
                IsSubscribed = false;
                ConnectionStatus = "Could not load the sky. Restart to retry.";
                Debug.LogError($"[STDB] Subscription error: {error}");
            })
            .SubscribeToAllTables();

        conn.OnUnhandledReducerError += (_, e) =>
        {
            Debug.LogWarning($"[STDB] Reducer rejected: {e.Message}");
            Toast.Show(e.Message, 3.5f);
        };

        // React to the live war.
        conn.Db.StarNode.OnUpdate += (_, oldS, newS) =>
        {
            if (!Equals(oldS.HeldBy, newS.HeldBy))
                SkyRenderer.Instance?.OnStarCaptured(newS);
        };
        conn.Db.Zone.OnUpdate += (_, _, zone) => SkyRenderer.Instance?.OnZoneChanged(zone);
        conn.Db.Card.OnInsert += (_, card) => DeckPanel.Instance?.OnCardGranted(card);
    }

    void HandleConnectError(System.Exception e)
    {
        IsConnected = IsSubscribed = false;
        ConnectionStatus = "Could not connect to the sky. Restart to retry.";
        Debug.LogError($"[STDB] Connect error: {e.Message}");
    }

    void HandleDisconnect(DbConnection _, System.Exception e)
    {
        IsConnected = IsSubscribed = false;
        ConnectionStatus = "Disconnected from the sky. Restart to retry.";
        Debug.LogWarning($"[STDB] Disconnected: {e?.Message}");
    }

    void OnDestroy()
    {
        if (Instance != this) return;
        Conn?.Disconnect();
        Instance = null;
    }

    // ----- Reducer calls (names are PascalCase of the Rust reducer fns) -----

    // The chart is computed client-side from real birth input, then committed.
    public void CreatePlayer(string handle, NatalChart chart, Planet faction) =>
        Conn.Reducers.CreatePlayer(handle, chart, faction);

    public void AttackStar(uint hipId, List<ulong> playedCardIds) =>
        Conn.Reducers.ResolveStarBattle(hipId, new BattleLog
        {
            Model = CombatModel.AutoSiege,
            Plays = playedCardIds,
        });

    public void EnqueueDuel(byte zoneId) => Conn.Reducers.EnqueueDuel(zoneId);

    public void CommitDuel(ulong duelId, ulong lane0, ulong lane1, ulong lane2) =>
        Conn.Reducers.CommitDuel(duelId, lane0, lane1, lane2);

    // Claim a stalled duel whose opponent never committed.
    public void ClaimDuelTimeout(ulong duelId) => Conn.Reducers.ClaimDuelTimeout(duelId);

    // Report your real-world location (private); gates which stars are engageable.
    public void SetLocation(double lat, double lon) => Conn.Reducers.SetLocation(lat, lon);

    // Move a card between loadouts (Active capped at 8, Defense capped at 8).
    public void SetLoadout(ulong cardId, Loadout loadout) => Conn.Reducers.SetLoadout(cardId, loadout);

    // Fuse two copies of the same card; the kept one levels up (diminishing
    // returns).
    public void CombineCards(ulong keepId, ulong consumeId) =>
        Conn.Reducers.CombineCards(keepId, consumeId);

    // Confirmed two-way trades: propose (stake your offer + name what you want
    // from partner), then both confirm.
    public void ProposeTrade(Identity partner, List<ulong> offer, List<ulong> request) =>
        Conn.Reducers.ProposeTrade(partner, offer, request);
    public void ConfirmTrade(ulong tradeId) => Conn.Reducers.ConfirmTrade(tradeId);
    public void CancelTrade(ulong tradeId) => Conn.Reducers.CancelTrade(tradeId);

    // Ask the Oracle a free-text question; the companion service answers via the
    // my_oracle_reply view. `context` is a derived summary (no birth data).
    public void AskOracle(string question, string context, bool cacheable) =>
        Conn.Reducers.AskOracle(question, context, cacheable);
}
