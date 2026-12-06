using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text.Json;
using SpacetimeDB;
using SpacetimeDB.Types;

// Accept only a port. Every request goes to the disposable loopback server.
int port = int.Parse(args[0]);
string server = $"ws://127.0.0.1:{port}";
string database = $"pentacles-unity-{Guid.NewGuid():N}";
using var http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
{
    BaseAddress = new Uri($"http://127.0.0.1:{port}"),
};
using var identityResponse = await http.PostAsync("/v1/identity", null);
identityResponse.EnsureSuccessStatusCode();
using var owner = JsonDocument.Parse(await identityResponse.Content.ReadAsStringAsync());
string ownerToken = owner.RootElement.GetProperty("token").GetString();
http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ownerToken);
using var wasm = File.OpenRead(args[1]);
using var module = new StreamContent(wasm);
using var published = await http.PutAsync($"/v1/database/{database}", module);
published.EnsureSuccessStatusCode();

var birth = new DateTime(2000, 7, 12, 12, 0, 0, DateTimeKind.Utc);
foreach (bool timed in new[] { true, false })
{
    var chart = ChartCalculator.Build(birth, 40.7, -74.0, timed);
    var choices = ChartCalculator.TopFactions(chart);
    Check(choices.Length == 3 && choices.Distinct().Count() == 3, "three distinct faction choices");
    foreach (int choice in choices)
    {
        using var player = new TestClient(server, database);
        string handle = $"Fixture-{timed}-{choice}";
        player.Conn.Reducers.CreatePlayer(handle, chart, (Planet)choice);
        player.Until(() => player.Conn.Db.MyNatalChart.Identity.Find(player.Identity) != null, "chart registration");
        Check(player.Conn.Db.Player.Identity.Find(player.Identity)?.Faction == (Planet)choice, "selected faction");
        Check(player.Conn.Db.MyNatalChart.Identity.Find(player.Identity).TimeKnown == timed, "private natal chart");
    }
    Console.WriteLine($"Server accepted all three {(timed ? "timed" : "untimed")} chart choices.");
}

using var asker = new TestClient(server, database);
Check(asker.Conn.Db.StarNode.Count > 0 && asker.Conn.Db.Zone.Count == 11, "initial sky snapshot");
Console.WriteLine($"Full subscription applied: {asker.Conn.Db.StarNode.Count} stars, {asker.Conn.Db.Zone.Count} zones.");
var natal = ChartCalculator.Build(birth, 40.7, -74.0, true);
asker.Conn.Reducers.CreatePlayer("Returning Seeker", natal, (Planet)ChartCalculator.TopFactions(natal)[0]);
asker.Until(() => asker.Conn.Db.Player.Identity.Find(asker.Identity) != null, "returning player registration");
var guest = asker.Identity;
string savedToken = asker.Token;
asker.Dispose();

using var returning = new TestClient(server, database, savedToken);
Check(returning.Identity.Equals(guest) && returning.Conn.Db.Player.Identity.Find(guest)?.Handle == "Returning Seeker", "token resume");
using var observer = new TestClient(server, database);
Check(!observer.Identity.Equals(guest) && observer.Conn.Db.MyNatalChart.Count == 0, "independent observer");
// Compare the enum lookups with the same table snapshots after loading the deck.
var db = returning.Conn.Db;
Check(db.DeckSlot.Count > 0, "seeded deck slots");
foreach (var loadout in Enum.GetValues<Loadout>())
    Check(db.DeckSlot.Loadout.Filter(loadout).Count() == db.DeckSlot.Iter().Count(row => row.Loadout == loadout), "deck loadout index");
foreach (var body in Enum.GetValues<Planet>())
    Check(db.Ephemeris.Body.Find(body) == db.Ephemeris.Iter().SingleOrDefault(row => row.Body == body), "ephemeris index");
foreach (var state in Enum.GetValues<MeleeState>())
    Check(db.MeleeTable.State.Filter(state).Count() == db.MeleeTable.Iter().Count(row => row.State == state), "melee state index");
Console.WriteLine("Token resume restored the same player. Private natal data stayed with its owner.");

using var responder = new TestClient(server, database, ownerToken);
foreach (var (client, question) in new[] { (returning, "Which star is rising?"), (observer, "Where is the crown?") })
{
    client.Conn.Reducers.AskOracle(question, "synthetic device rehearsal", false);
    client.Until(() => client.Conn.Db.MyOracleRequest.Iter().Any(row => row.Question == question), "private request");
    var request = client.Conn.Db.MyOracleRequest.Iter().Single();
    string answer = $"Fixture answer to {question}";
    responder.Conn.Reducers.AnswerOracle(request.RequestId, answer, "fixture");
    client.Until(() => client.Conn.Db.MyOracleReply.RequestId.Find(request.RequestId)?.Text == answer
        && client.Conn.Db.MyOracleRequest.RequestId.Find(request.RequestId)?.Answered == true, "private reply", responder);
}

// Check fresh snapshots after both replies exist as well as the live insert callbacks.
foreach (var client in new[] { returning, observer })
{
    using var replay = new TestClient(server, database, client.Token);
    Check(replay.Conn.Db.MyOracleRequest.Iter().Single().Asker.Equals(replay.Identity), "request isolation");
    Check(replay.Conn.Db.MyOracleReply.Iter().Single().Asker.Equals(replay.Identity), "reply isolation");
    client.Tick();
}
Console.WriteLine("Two ordinary identities each received exactly their own Oracle request and reply.");

static void Check(bool ok, string description)
{
    if (!ok) throw new InvalidOperationException($"Failed: {description}");
}

sealed class TestClient : IDisposable
{
    public DbConnection Conn { get; }
    public Identity Identity => Conn.Identity.Value;
    public string Token { get; private set; }
    Exception failure;
    bool applied;
    bool disposed;

    public TestClient(string server, string database, string token = null)
    {
        Conn = DbConnection.Builder().WithUri(server).WithDatabaseName(database).WithToken(token)
            .OnConnect((connection, _, issued) =>
            {
                Token = issued;
                connection.Db.MyOracleRequest.OnInsert += (_, row) => CheckAsker(row.Asker);
                connection.Db.MyOracleReply.OnInsert += (_, row) => CheckAsker(row.Asker);
                connection.SubscriptionBuilder().OnApplied(_ => applied = true)
                    .OnError((_, error) => failure = error).SubscribeToAllTables();
            })
            .OnConnectError(error => failure = error)
            .OnDisconnect((_, error) => { if (!disposed) failure = error ?? new Exception("Unexpected disconnect"); })
            .Build();
        Conn.OnUnhandledReducerError += (_, error) => failure = error;
        Until(() => applied, "initial subscription");
    }

    void CheckAsker(Identity asker)
    {
        if (!asker.Equals(Identity)) failure = new Exception("Received a different identity's private Oracle row");
    }

    public void Tick()
    {
        Conn.FrameTick();
        if (failure != null) throw new InvalidOperationException("SpacetimeDB client failed", failure);
    }

    public void Until(Func<bool> ready, string operation, TestClient peer = null)
    {
        var timer = Stopwatch.StartNew();
        while (!ready())
        {
            Tick();
            peer?.Tick();
            if (timer.Elapsed > TimeSpan.FromSeconds(30)) throw new TimeoutException(operation);
            Thread.Sleep(10);
        }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        Conn.Disconnect();
    }
}
