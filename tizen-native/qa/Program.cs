using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using Newtonsoft.Json.Linq;
using Krida;

// Drives the TV app's own remote and layout code against the local QA backend, the way a person would with the
// remote. Besides checking that each screen works, it counts the presses each everyday task takes and how long
// each screen takes to show, and fails when either goes over its budget (journeys.md has the table).
Pump.Run(async () => {

Func<IEnumerable<string>> onScreen = () => new string[0];
void Check(bool ok, string name)
{
    if (!ok) throw new Exception("Failed " + name + "\n  on screen: " + string.Join(" | ", onScreen()));
    Console.WriteLine("PASS " + name);
}

var session = JObject.Parse(File.ReadAllText(".qa/session.json"));
string Local(string key)
{
    var url = new Uri((string)session[key]);
    if (url.Host != "127.0.0.1" && url.Host != "localhost") throw new Exception("Only local QA allowed");
    return url.GetLeftPart(UriPartial.Authority);
}
const string root = ".artifacts/native";
Directory.CreateDirectory(root);
foreach (var dir in new[] { root + "/data", root + "/cache/frames" })
    if (Directory.Exists(dir)) Directory.Delete(dir, true);
var prefs = new Dictionary<string,string>();
if (args.Contains("--remote")) prefs["room-name"] = "Test TV " + Guid.NewGuid().ToString("N")[..6];
var decoder = new TestDecoder();
Api api = null;
App Launch()
{
    api = new Api(Local("convexUrl"), Local("url"), Local("siteUrl"));
    var next = new App(api, decoder, root + "/data", root + "/cache") {
        QrDir = Path.GetFullPath(root),
        ReportError = ex => throw new InvalidOperationException("Remote input", ex),
        Recall = key => prefs.TryGetValue(key, out var value) ? value : null,
        Remember = (key, value) => { if (value == null) prefs.Remove(key); else prefs[key] = value; },
    };
    // The local provider maps its single shared MKV to this size, regardless of the source label.
    next.Frames = _ => new Storyboard(api, 1_200_000_000, root + "/cache/frames");
    next.Redraw = next.SyncPreview;
    return next;
}
var app = Launch();
onScreen = () => app.Draw().Where(l => l.Size > 0).Select(l => l.Value.Length > 40 ? l.Value[..40] : l.Value);

var rated = JObject.Parse(@"{'id':'tt1234567','scores':{'letterboxd':4,'tomatoes':88},
    'facts':{'ratings':{'imdb':7.8}},'imdbRating':'7,7'}");
Check(app.PublicScore(rated) == "Letterboxd 4.0/5", "catalog Letterboxd wins even after IMDb arrives");
rated["scores"]["letterboxd"] = null;
Check(app.PublicScore(rated) == "Rotten Tomatoes 88%", "Rotten Tomatoes comes before IMDb");
rated["scores"]["tomatoes"] = 0;
Check(app.PublicScore(rated) == "IMDb 7.8/10", "IMDb fills in when neither preferred score is available");
rated["facts"]["ratings"] = JObject.Parse("{'letterboxd':3.7,'tomatoes':74}");
Check(app.PublicScore(rated) == "Letterboxd 3.7/5", "title details can supply the Letterboxd score");
rated.Remove("facts");
Check(app.PublicScore(rated) == "IMDb 7.7/10", "Cinemeta can supply IMDb with a decimal comma");
Check(app.PublicScore(JObject.Parse("{'id':'tt1234567','rating':8,'ratingSource':'tmdb'}")) == null &&
    app.PublicScore(JObject.Parse("{'imdbId':'tt1234567','rating':8}")) == null, "neither TMDB nor a personal score is IMDb");

// Every press goes through here, so a task's cost in presses is counted, not estimated.
int presses = 0;
var journeys = new List<(string task, int presses, int budget, double ms, double limit)>();
async Task Press(params string[] keys) { foreach (var key in keys) { presses++; await app.Key(key); } }
var watch = Stopwatch.StartNew();
void Begin() { presses = 0; watch.Restart(); }
void Journey(string task, int budget, double limit = 0)
{
    double ms = watch.Elapsed.TotalMilliseconds;
    journeys.Add((task, presses, budget, ms, limit));
    Check(presses <= budget, $"{task}: {presses} press{(presses == 1 ? "" : "es")} (budget {budget})");
    if (limit > 0) Check(ms <= limit, $"{task}: on screen in {ms:F0} ms (budget {limit:F0})");
}
bool Has(string text) => app.Draw().Any(l => l.Value == text);
bool Shows(string part) => app.Draw().Any(l => l.Kind != "poster" && l.Value.Contains(part));
Layer Find(string text) => app.Draw().First(l => l.Value == text);
async Task Until(Func<bool> done, string what, int ms = 8000)
{
    var limit = Stopwatch.StartNew();
    while (!done()) { if (limit.ElapsedMilliseconds > ms) throw new Exception("Timed out: " + what); await Task.Delay(20); }
}

void Snapshot(string name)
{
    var scene = app.Draw().Where(l => l.Kind != "video").ToList();
    // Words must be on the screen. Pictures may run off an edge on purpose (the next row, the timeline's outer tiles).
    var off = scene.Where(l => l.Size > 0 && !(l.X >= 0 && l.X + l.W*l.Scale <= 1921 && l.Y >= 0 && l.Y + l.H <= 1081)).ToList();
    foreach (var l in off) Console.WriteLine($"  off screen: \"{l.Value}\" at {l.X},{l.Y} {l.W}x{l.H}");
    Check(off.Count == 0, "words fit the screen: " + name);
    Check(!scene.Any(l => Regex.IsMatch(l.Value, @"^\d+ / \d+$")), "no item counter: " + name);
    var snapshot = JArray.FromObject(scene);
    foreach (var layer in snapshot.Where(l => (string)l["Kind"] == "frame" && (name == "pair" || name == "login")))
    {
        var file = root + "/" + name + "-code.png";
        File.Copy((string)layer["Value"], file, true);
        layer["Value"] = file;
    }
    File.WriteAllText(root + "/" + name + ".json", snapshot.ToString());
}

// ---- Motion: the arithmetic the TV's glides follow (Motion.cs), played here the way Program.cs plays it.
{
    var slide = new Motion.RowSlide();
    Check(slide.Next(-1,0) == (0,0) && slide.Next(0,500) == (32,190) && slide.Next(0,525) == (0,0),
        "Down moves the whole row once, even if artwork arrives mid-slide");
    Check(slide.Next(1,600) == (12,120) && slide.Next(0,700) == (-12,120),
        "held presses and reversals take the shorter step in the new direction");
    const double frame = 1000/60.0;
    Check(Motion.At(0,frame/Motion.Travel).progress is > 0 and < .06f, "a move from rest starts with a small step, not a jump");
    Check(Motion.At(0,100.0/Motion.Travel).progress > .55f && Motion.At(0,200.0/Motion.Travel).progress > .85f,
        "and is most of the way in a tenth of a second");
    // A held button: a press every 100 ms, each sending the row one card further, for a second and a half.
    const float card = 342;
    float from = 0, to = 0, speed = 0;
    double began = -1000;
    int pressed = 0;
    var places = new List<float>();
    for (double t = 0; t < 2400; t += frame)
    {
        for (; pressed < 16 && pressed*100 <= t; pressed++)
        {
            speed = Motion.Carry(speed,(pressed*100-began)/Motion.Travel,from,0,to,0,to+card,0,out from,out _);
            speed = (float)Math.Round(speed*8)/8;
            to += card;
            began = pressed*100;
        }
        places.Add(from + (to-from)*Motion.At(speed,(t-began)/Motion.Travel).progress);
    }
    var steps = places.Zip(places.Skip(1),(a,b) => b-a).ToList();
    // While it is held and up to speed, from the sixth press to the last.
    var held = steps.Skip((int)(600/frame)).Take((int)(850/frame)).ToList();
    Console.WriteLine($"  held: {held.Min():F1} to {held.Max():F1} px a frame, {to-places[(int)(1500/frame)]:F0} px behind at the last press, " +
        $"{to-places[(int)((1500+Motion.Travel)/frame)]:F1} px to go {Motion.Travel} ms after it");
    Check(steps.All(s => s >= 0), "a held button never moves a row backwards");
    Check(held.Min() > held.Max()*.8f, "a held button keeps a row moving: its slowest frame is over 0.8 of its fastest");
    Check(to-places[(int)((1500+Motion.Travel)/frame)] < 2, "and the row is home when the last move is over");
    // Turning back mid-move starts by slowing down, where a move from rest would lurch the other way.
    Check(Motion.Carry(0,.25,0,0,card,0,0,0,out _,out _) < 0, "turning back mid-move carries the old speed");
}

// ---- A weak connection: every request takes 700 ms. What does each screen show while it waits, and for how long?
if (args.Contains("--slow"))
{
    const int lag = 700;
    Api.Http = new HttpClient(new Lag(lag)) { Timeout = TimeSpan.FromSeconds(35) };
    Art.Http = new HttpClient(new Lag(lag)) { Timeout = TimeSpan.FromSeconds(20) };
    var waits = new List<(string what, long ms, string meanwhile)>();
    var timer = Stopwatch.StartNew();
    var first = app.Load();
    Snapshot("slow-launch");
    await first;
    waits.Add(("First launch: sign in", timer.ElapsedMilliseconds, "name and password are available immediately"));
    await TypeCredentials();
    // A person takes longer to type a password than Home's public rows take to arrive; the script doesn't.
    await app.CatalogReady;
    timer.Restart();
    var signIn = app.Key("OK");
    await Task.Delay(120);
    Snapshot("slow-signin");
    await signIn;
    Check(app.Page == Screen.Profiles, "sign-in reaches profiles on a weak connection");
    await app.Key("OK");
    Check(app.Page == Screen.Browse, "signed in on a weak connection");
    Snapshot("slow-home-empty");
    await Until(() => app.Shelves.Count > 2 && app.Featured && Has("Play"), "Home on a weak connection", 30000);
    waits.Add(("First sign-in: Home with its rows", timer.ElapsedMilliseconds, "the menu and three dots"));
    await Task.WhenAll(app.SyncReady, app.CatalogReady);
    await Task.Delay(2500);
    timer.Restart();
    await app.Key("Right");
    await app.Key("OK");
    Check(app.Page == Screen.Title && (Has("Play") || Has("Resume")), "the title page is there before its details");
    waits.Add(("More info: the title page", timer.ElapsedMilliseconds, "nothing to wait for"));
    Snapshot("slow-title");
    await app.TitleReady;
    waits.Add(("…and its description, cast and scores", timer.ElapsedMilliseconds, "the page, with three dots beside the buttons"));
    while (!Find("Sources").Ink) await app.Key("Right");
    timer.Restart();
    await app.Key("OK");
    Check(app.Page == Screen.Sources, "the copies panel is there before the copies");
    Snapshot("slow-sources");
    await app.SourcesReady;
    waits.Add(("Sources: the list of copies", timer.ElapsedMilliseconds, "the panel, with grey rows where the copies will be"));
    await app.Key("Back");
    await app.Key("Back");
    await app.Key("Left");
    await app.Key("Down");
    timer.Restart();
    var play = app.Key("OK");
    await Task.Delay(900);
    Snapshot("slow-opening");
    await play;
    await Until(() => app.Page == Screen.Video, "the picture on a weak connection", 60000);
    waits.Add(("Continue watching: the picture", timer.ElapsedMilliseconds, "the title's art, what is happening in words, and three dots"));
    timer.Restart();
    await app.Key("Back");
    Check(app.Page == Screen.Title, "leaving the picture doesn't wait for the save");
    waits.Add(("Back from the picture", timer.ElapsedMilliseconds, "nothing to wait for"));
    await app.Closed;
    await app.SyncReady;
    await Task.Delay(300);
    app = Launch();
    timer.Restart();
    var again = app.Load();
    await app.Key("OK");
    // After the main run this profile has a PIN; checking it is the one thing that has to ask the server.
    bool locked = app.Page == Screen.Keyboard;
    if (locked) foreach (char c in "2345") await app.Key(c.ToString());
    Check(app.Page == Screen.Browse && app.Shelves.Count > 2 && Has("Play"), "the second launch shows Home from this TV's own copy");
    waits.Add((locked ? "Second launch: profiles, the PIN, then Home with its rows" : "Second launch: profiles, then Home with its rows",
        timer.ElapsedMilliseconds, locked ? "the PIN pad, while the PIN is checked" : "nothing to wait for"));
    Snapshot("slow-relaunch");
    await again;
    var lines = new List<string> { $"Every request delayed by {lag} ms.", "", "| What | Wait | What the screen shows meanwhile |", "| --- | --- | --- |" };
    foreach (var w in waits) lines.Add($"| {w.what} | {(w.ms < 50 ? "none" : (w.ms/1000.0).ToString("F1") + " s")} | {w.meanwhile} |");
    File.WriteAllLines(root + "/slow.md", lines);
    Console.WriteLine(string.Join("\n", lines));
    return;
}

// ---- Scrubbing a wide film whose pictures arrive slowly: what the strip shows, and how long each picture takes.
if (args.Contains("--scrub"))
{
    var wide = new WideFrames(root + "/cache/wide");
    // What render.mjs puts behind these screens: a wide film's frame, with its black bars.
    await TestDecoder.Command("ffmpeg", $"-v error -y -f lavfi -i testsrc2=size=1920x800:rate=1 -frames:v 1 -vf pad=1920:1080:0:140:black {root}/frame-wide.png");
    decoder.Pretend = 7200;
    app.Frames = _ => wide;
    await app.Load();
    await TypeCredentials();
    await Press("OK", "OK");
    await Until(() => app.Page == Screen.Browse && app.Featured && Has("Play"), "Home", 30000);
    await app.Key("OK");
    await Until(() => app.Page == Screen.Video, "the picture", 60000);
    await decoder.Seek(3200, true);

    var failed = new List<string>();
    void Expect(bool ok, string name)
    {
        Console.WriteLine((ok ? "PASS " : "FAIL ") + name);
        if (!ok) failed.Add(name);
    }
    var rows = new List<(string what, string result)>();
    List<Layer> Pictures() => app.Draw().Where(l => l.Kind == "frame").ToList();
    string Stamp(int s) => (s >= 3600 ? s/3600 + ":" : "") + $"{s/60%60:00}:{s%60:00}";
    var timer = Stopwatch.StartNew();
    // Waits for the picture under the marker (the one OK would play from) and says how long it took.
    async Task<long> Middle(long second, int limit = 9000)
    {
        while (!app.Draw().Any(l => l.Key == "tile@" + second))
        {
            if (timer.ElapsedMilliseconds > limit) return -1;
            await Task.Delay(10);
        }
        return timer.ElapsedMilliseconds;
    }

    // 1. One press. Every picture takes 600 ms to arrive.
    wide.Delay = _ => 600;
    timer.Restart();
    await app.Key("Right");
    var waiting = app.Draw();
    Expect(new[] { 3190, 3200, 3210, 3220, 3230 }.All(s => waiting.Any(l => l.Size > 0 && l.Value == Stamp(s))),
        "a slot waiting for its picture shows the time it stands for");
    Snapshot("scrub-waiting");
    long oneMs = await Middle(3210);
    rows.Add(("One press: the picture under the marker", oneMs + " ms"));
    await app.SamplesReady;
    var shown = Pictures();
    Expect(shown.Count(l => new[] { 3190, 3200, 3210, 3220, 3230 }.Contains(int.Parse(l.Key[5..]))) == 5, "five pictures around the marker");
    Expect(shown.All(l => Math.Abs(l.W / (double)l.H - WideFrames.Aspect(l.Value)) < .02),
        "each picture is drawn in its own shape, so none of it is cut off: " + string.Join(", ", shown.Select(l => $"{l.W}x{l.H}").Distinct()));
    Snapshot("scrub-wide");

    // 2. The next press, once those have landed.
    await Task.Delay(500);
    var sizes = shown.ToDictionary(l => l.Key);
    timer.Restart();
    await app.Key("Right");
    var moved = Pictures();
    Expect(moved.Count(l => new[] { 3200, 3210, 3220, 3230, 3240 }.Contains(int.Parse(l.Key[5..]))) == 5,
        "the next press already has all five pictures");
    Expect(moved.Where(l => sizes.ContainsKey(l.Key)).All(l => l.W == sizes[l.Key].W && l.H == sizes[l.Key].H),
        "a picture on screen keeps its size when the marker moves (it is scaled, not resized)");
    rows.Add(("The next press: pictures already there", moved.Count(l => new[] { 3200, 3210, 3220, 3230, 3240 }.Contains(int.Parse(l.Key[5..]))) + " of 5"));
    await app.SamplesReady;
    await app.Key("Back");

    // 3. One picture is stuck for five seconds. The presses after it must not wait for it.
    await decoder.Seek(4200, true);
    wide.Delay = at => Math.Round(at) == 4230 ? 5000 : 300;
    await app.Key("Right");
    for (int i = 0; i < 2; i++) { await Task.Delay(450); await app.Key("Left"); }
    await Task.Delay(450);
    timer.Restart();
    await app.Key("Left");
    // Now at 4180, which was never on screen, and nor were 4160 and 4170 to its left.
    long stuckMs = await Middle(4180);
    while (!new[] { 4160, 4170 }.All(s => app.Draw().Any(l => l.Key == "tile@" + s)) && timer.ElapsedMilliseconds < 9000) await Task.Delay(10);
    long outerMs = timer.ElapsedMilliseconds;
    Expect(stuckMs >= 0 && stuckMs < 700, $"a stuck picture doesn't hold up the one under the marker ({stuckMs} ms)");
    Expect(outerMs < 900, $"or its new neighbours ({outerMs} ms)");
    rows.Add(("A press while one earlier picture is stuck: the picture under the marker", stuckMs < 0 ? "never" : stuckMs + " ms"));
    rows.Add(("…and the whole strip", outerMs + " ms"));
    await app.SamplesReady;
    await app.Key("Back");

    // 4. Holding Right for two seconds, then letting go.
    await decoder.Seek(1000, true);
    wide.Delay = _ => 400;
    wide.Asked.Clear();
    for (int i = 0; i < 18; i++) { _ = app.Key("Right"); await Task.Delay(110); }
    timer.Restart();
    int asked = wide.Asked.Count;
    await Task.Delay(200);
    var ring = app.Draw().Single(l => l.Key == "tilering");
    long releaseMs = -1;
    while (timer.ElapsedMilliseconds < 9000)
    {
        var mid = Pictures().FirstOrDefault(l => Math.Abs(l.X + l.W*l.Scale/2 - (ring.X + ring.W/2.0)) < 3);
        if (mid.Key != null) { releaseMs = timer.ElapsedMilliseconds; break; }
        await Task.Delay(10);
    }
    await app.SamplesReady;
    Expect(releaseMs >= 0 && releaseMs < 800, $"letting go of a held button shows the picture under the marker ({releaseMs} ms)");
    Expect(asked <= 40, $"holding asks for a bounded number of pictures ({asked} in two seconds)");
    Expect(Pictures().Count == 5, "and the strip fills in around it");
    rows.Add(("Holding Right for 2 s: pictures asked for meanwhile", asked.ToString()));
    rows.Add(("…and after letting go: the picture under the marker", releaseMs < 0 ? "never" : releaseMs + " ms"));
    await app.Key("Back");

    await decoder.Seek(5100, true);
    wide.Delay = _ => 300;
    await app.Key("Pause");
    await app.SamplesReady;
    await app.Key("Right");
    Expect(Pictures().Any(l => l.Key == "tile@5110"), "first Right after pausing already has the picture");
    await app.Key("Back");
    await app.Key("Left");
    Expect(Pictures().Any(l => l.Key == "tile@5090"), "first Left after pausing already has the picture");
    await app.Key("Back");

    var lines = new List<string> { "A film in 2.4:1. Pictures take 600 ms each (300 or 400 ms where noted), simulated on this Mac.", "", "| What | Result |", "| --- | --- |" };
    foreach (var r in rows) lines.Add($"| {r.what} | {r.result} |");
    File.WriteAllLines(root + "/scrub.md", lines);
    Console.WriteLine(string.Join("\n", lines));
    if (failed.Count > 0) throw new Exception(failed.Count + " failed:\n  " + string.Join("\n  ", failed));
    return;
}

async Task TypeCredentials()
{
    var who = session["profiles"][0];
    Check(app.Page == Screen.SignIn && Has("Sign in to Krida") && !Shows("Who’s watching?"), "sign in before profiles");
    await Press("OK");
    Check(Has("Enter your email"), "manual sign-in starts with the account email");
    foreach (char c in ((string)(who["email"] ?? who["name"])).ToLowerInvariant()) await app.Key(c.ToString());
    Snapshot("login-name");
    await Press("OK");
    Check(Has("Enter your password"), "Next asks for a password");
    foreach (char c in (string)who["password"]) await app.Key(c.ToString());
    Check(!Shows((string)who["password"]), "the password stays hidden");
    Snapshot("login-password");
}

// ---- First launch: nothing saved on this TV yet.
await app.Load();
if (args.Contains("--accounts"))
{
    var account = session["profiles"][0];
    var friend = session["profiles"][1];
    Check(!Has((string)account["name"]) && !Has((string)friend["name"]), "new TV hides names");
    await app.PairReady;
    if (args.Contains("--pair"))
    {
        Snapshot("pair");
        using var phone = Process.Start("node", "tizen-native/qa/phone.mjs --account");
        await phone.WaitForExitAsync();
        Check(phone.ExitCode == 0, "phone approves the account");
        for (int i = 0; i < 20 && app.Page == Screen.SignIn; i++) { await app.Tick(); await Task.Delay(250); }
    }
    else
    {
        await TypeCredentials();
        await Press("OK");
    }
    Check(app.Page == Screen.Profiles && api.Token == null && app.Device != null, "account login stops at the picker");
    Check(Has((string)account["name"]) && !Has((string)friend["name"]), "only this household appears");
    await Press("OK");
    Check(api.Token != null && app.Page == Screen.Browse, "choosing a profile opens Home");
    await app.CatalogReady;
    return;
}
var profiles = (JArray)await api.Call("profiles:list");
Check(profiles.Count == 4 && profiles.Count(p => p["sharedViewer"] != null) == 2, "four profiles");
Check(app.Page == Screen.SignIn && profiles.All(p => !Has((string)p["name"])), "no profiles on a new TV");
Check(!Shows("Sign out of this TV"), "nothing to sign out of on a new TV");
var user = session["profiles"][0];
int mine = profiles.ToList().FindIndex(p => (string)p["name"] == (string)user["name"]);
string myId = (string)profiles[mine]["_id"];
var pairing = args.Contains("--pair");
await app.PairReady;
var abandoned = app.Draw().Single(l => l.Kind == "frame");
await Press("OK");
Check(!File.Exists(abandoned.Value) && Has("Enter your email"), "manual login discards pairing");
await Press("Back");
Check(app.Page == Screen.SignIn, "Back from name entry returns to sign-in");
await app.PairReady;
Snapshot("login");
if (pairing)
{
    async Task Approve(string option)
    {
        var qr = app.Draw().Single(l => l.Kind == "frame");
        using var phone = Process.Start("node", "tizen-native/qa/phone.mjs" + option);
        await phone.WaitForExitAsync();
        Check(phone.ExitCode == 0, "phone approval");
        for (int i = 0; i < 20 && File.Exists(qr.Value); i++) { await app.Tick(); await Task.Delay(250); }
        Check(!File.Exists(qr.Value), "QR removed after login");
    }
    Snapshot("pair");
    await Approve(" --device");
    Check(app.Page == Screen.Profiles && api.Token == null && app.Device != null && !app.SignedIn(myId),
        "phone login shows profiles without opening Home");
    string otherName = (string)session["profiles"][1]["name"];
    Check(Has(otherName) && app.SignedIn((string)profiles.First(p => (string)p["name"] == otherName)["_id"]),
        "the approving phone's profile is signed in");
    await Press("Up");
    Check(Shows("Sign in with your phone or password"), "another personal profile still requires sign-in");
    await Press("OK");
    await app.PairReady;
    Snapshot("pair");
    await Approve("");
    Check(app.Page == Screen.Browse && app.SignedIn(myId), "the matching phone opens the chosen profile");
    await app.CatalogReady;
    return;
}
await Press("OK", "Down", "OK", "Right", "OK", "Left", "Up", "OK");
Check(Has("Enter your password") && Has("ab"), "remote keys enter the name");
await Press("Down", "OK", "Up", "OK");
Check(Has("Check your name and password") && app.Device == null, "unknown names stay signed out");
await Press("Back");
Check(Has("Enter your email") && Has("ab"), "Back from password restores the name");
await Press("Back");
await TypeCredentials();
await Press("OK");
Check(app.Page == Screen.Profiles && api.Token == null && app.Device != null && app.SignedIn(myId),
    "account login stops at the picker, with the personal sign-in saved");
await app.PicksReady;
await Task.Delay(600);
Check(profiles.All(p => app.Draw().Any(l => l.Kind == "center" && l.Value == ((string)p["name"])[..1].ToUpperInvariant())), "profile initials");
var big = app.Draw().Single(l => l.Key == "profile" + mine);
Check(big.W == 172 && app.Draw().Where(l => l.Key?.StartsWith("profile") == true && !l.Key.Contains(":") && l.Key != big.Key).All(l => l.W == 118),
    "the chosen profile is the big one");
Check(!app.Draw().Any(l => l.Key == "selection" || l.Key == "ring"), "no box travels between profiles");
Snapshot("profiles");
await Press("OK");
Check(api.Token != null && app.Device != null && app.Page == Screen.Browse, "choosing a profile opens Home");
if (args.Contains("--remote"))
{
    // The browser drives the phone. Only a physical key on this side can approve a guest.
    using var mobile = Process.Start("node", "tizen-native/qa/remote.mjs \"" + prefs["room-name"] + "\"");
    bool invited = false, allowed = false;
    while (!mobile.HasExited)
    {
        await app.Tick();
        if (!invited && app.Page == Screen.Video && !decoder.Playing && decoder.Position >= 10)
        {
            await Press("Down","Right","OK");
            for (int i=0; i<7; i++) await Press("Down");
            await Press("OK");
            Check(Shows("Scan or enter"),"TV shows the sharing code");
            Snapshot("share-remote");
            invited = true;
        }
        if (!allowed && Shows("OK to allow"))
        {
            Snapshot("approve-remote");
            await Press("OK");
            allowed = true;
        }
        await Task.Delay(100);
    }
    Check(mobile.ExitCode == 0 && allowed && app.Page == Screen.Video && decoder.Playing && decoder.Position >= 9,
        "casting back from the phone keeps the position and disconnect leaves playback running");
    app.DisconnectPhone();
    return;
}
await Task.WhenAll(app.CatalogReady, app.SyncReady);
await Until(() => app.Draw().Any(l => l.Kind == "backdrop" && l.W == 1728), "featured picture");
await Task.Delay(900);

if (args.Contains("--previews"))
{
    var probe = new PreviewProbe();
    Api.Http = new HttpClient(probe);
    // A fixed set of cold titles, none previously warmed by the profile picker or featured picture.
    app.Shelves.Insert(0, new Shelf("Preview test", Enumerable.Range(0, 9).Select(i => new JObject {
        ["id"] = "tt99999999" + i, ["name"] = "Title " + i, ["type"] = "movie"
    })));
    await app.Key("Down");
    var selected = Api.Id(app.Selected);
    bool Showing(string id) => app.Draw().SingleOrDefault(l => l.Kind == "video").Value == "https://preview.invalid/" + id;
    await Task.Delay(950);
    Check(Showing(selected), "a slow synopsis does not hold up the trailer");
    Check(Has("Rotten Tomatoes 82%") && !Shows("IMDb "), "the Home card gets the critics score before the synopsis");
    await app.Key("Right");
    var adjacent = Api.Id(app.Selected);
    await Task.Delay(950);
    Check(adjacent != selected && Showing(adjacent), "a nearby trailer is ready on focus");
    Check(Has("Letterboxd 3.9/5") && !Shows("Rotten Tomatoes "), "the next card shows only its preferred score");
    await app.Key("Left");
    await Task.Delay(950);
    Check(Showing(selected) && probe.Calls == 1, "returning uses the same batch of preview links");
    for (int i = 0; i < 6; i++) { await app.Key("Right"); await Task.Delay(60); }
    Check(probe.Calls == 1 && !app.Draw().Any(l => l.Kind == "video"), "racing past titles starts no trailers");
    await Task.Delay(950);
    Check(Showing(Api.Id(app.Selected)), "only the settled card plays");
    return;
}

// ---- Motion can't be seen in a picture. --motion walks Home, a title and the menu at a person's pace, with a
// held button in the middle, and saves every scene the TV would draw with the moment it drew it. motion.mjs
// plays that back in a browser under the TV's rules for moving things.
if (args.Contains("--motion"))
{
    var takes = new JArray();
    var walked = Stopwatch.StartNew();
    var rows = new Motion.RowSlide();
    string last = null;
    void Take(string key)
    {
        var scene = JArray.FromObject(app.Draw().Where(l => l.Kind != "video")).ToString(Newtonsoft.Json.Formatting.None);
        if (key == null && scene == last) return;
        last = scene;
        long now = walked.ElapsedMilliseconds;
        var slide = rows.Next(app,now);
        takes.Add(new JObject { ["at"] = now, ["key"] = key, ["stage"] = app.Stage, ["scene"] = JArray.Parse(scene),
            ["slide"] = JObject.FromObject(slide) });
    }
    // The press, then whatever arrives on its own before the next one (a picture, the dots).
    async Task Step(string key, int rest)
    {
        long until = walked.ElapsedMilliseconds + rest;
        if (key != null) await app.Key(key);
        Take(key);
        while (walked.ElapsedMilliseconds < until) { await Task.Delay(40); Take(null); }
    }
    await Step(null, 1200);
    await Step("Down", 1000);
    // Crossing rows, reversing while they are moving, and returning to the featured title.
    await Step("Down", 600);
    await Step("Down", 100);
    await Step("Down", 100);
    await Step("Up", 100);
    await Step("Up", 500);
    await Step("Back", 500);
    await Step("Down", 600);
    var longRow = app.Shelves.FindIndex(s => s.Items.Length >= 18);
    Check(longRow >= 0, "the measured row has room for the entire hold");
    for (int i = 0; i < longRow; i++) await Step("Down", 500);
    foreach (var _ in Enumerable.Range(0,3)) await Step("Right", 700);
    foreach (var _ in Enumerable.Range(0,10)) await Step("Right", 100);
    await Step(null, 1000);
    await Step("Left", 250);
    await Step("Left", 250);
    await Step("Left", 1000);
    if (longRow > 0)
    {
        await Step("Back", 450);
        await Step("Back", 450);
        await Step("Down", 700);
    }
    await Step("Down", 800);
    await Step("Down", 800);
    await Step("Up", 1000);
    await Step("OK", 1600);
    await Step("Right", 450);
    await Step("Right", 450);
    await Step("Left", 600);
    await Step("Back", 1300);
    foreach (var _ in Enumerable.Range(0,4)) await Step("Up", 600);
    await Step("Right", 1200);
    // Library: move across the wall, scroll past the last full row, then switch lists.
    await Step("Down", 450);
    await Step("Right", 450);
    await Step("Down", 450);
    await Step("Down", 500);
    Check(app.Stage == "library" && app.Current.Top > 0, "the Library wall scrolled");
    await Step("Up", 100);
    await Step("Up", 500);
    await Step("Left", 400);
    await Step("Left", 400);
    await Step("Down", 500);
    await Step("Up", 450);
    await Step("Back", 450);
    await Step("Left", 1000);
    await Step("Left", 1200);
    // Search: leave the keys and scroll the recommendations in both directions.
    await Step("Down", 400);
    for (int i = 0; i < 6; i++) await Step("Right", 180);
    await Step("Right", 450);
    await Step("Down", 450);
    await Step("Down", 500);
    Check(app.Stage == "search" && app.Current.Top > 0, "the Search results scrolled");
    await Step("Up", 100);
    await Step("Up", 450);
    await Step("Up", 400);
    await Step("Right", 1000);
    await Step("Down", 1200);
    Check(takes.Select(t => (string)t["stage"]).Distinct().Count() >= 4, "the walk passes through Home, a title, the Library and Search");
    File.WriteAllText(root + "/motion.json", takes.ToString(Newtonsoft.Json.Formatting.None));
    Console.WriteLine($"motion.json: {takes.Count} scenes over {walked.ElapsedMilliseconds/1000.0:F1} s");
    return;
}

// ---- Home
Check(app.Draw().Single(l => l.Value == "Home").X > Find("Search").X && Find("Library").X > Find("Home").X, "Search, Home, Library");
Check(app.Featured && Has("Play") && Has("More info"), "featured title with Play and More info");
var featuredId = Api.Id(app.Selected);
Check(app.Shelves[0].Name == "Continue watching" && app.Shelves[0].Items.All(i => Api.Id(i) != featuredId),
    "the featured title is its own pick, not Continue watching");
Check(Find("Play").Ink && !Find("More info").Ink, "Play is under the remote");
Snapshot("featured");
bool trailer = false;
for (int i = 0; i < 40 && !trailer; i++) { await Task.Delay(100); trailer = app.Draw().Any(l => l.Kind == "video"); }
Console.WriteLine("Featured trailer: " + (trailer ? "plays in the featured box" : "none for this title"));
await Press("Right");
Check(Find("More info").Ink && !Find("Play").Ink, "Right moves to More info");
await Press("OK");
Check(app.Page == Screen.Title && Api.Id(app.Selected) == featuredId, "More info opens the title at once");
await app.TitleReady;
await Press("Back", "Left", "Down");
Check(app.Shelves.Count > 2, "catalog rows");
Check(app.Current.Name == "Continue watching" && !app.Featured, "Down reaches the first row");
await Task.Delay(700);
Snapshot("continue");
var rowCards = app.Draw().Where(l => l.Kind == "poster" && l.Key.StartsWith("card:")).ToList();
Check(rowCards.Select(l => l.H).Distinct().Count() == 2 && rowCards.All(l => Math.Abs(l.W*3 - l.H*2) <= 2),
    "a row's cards have a poster's shape in the row in use and the row waiting, so one grows into the other whole");
await Press("Down", "Right", "Right");
var chosen = Api.Id(app.Selected);
await Press("Down", "Up");
Check(chosen == Api.Id(app.Selected) && app.Current.Column == 2, "remember focus");
await Until(() => app.Draw().Any(l => l.Kind == "backdrop" && l.W*9 == l.H*16), "wide selection");
await Task.Delay(1500);
Snapshot("discover");
var about = app.Draw().Single(l => l.Kind == "para");
Check(about.Size == T.Body && about.H == T.Body*3, "a row's description has room for two whole lines");

// ---- Adjacent pictures stay in the scene on both sides of the press, ready to show without a reload.
bool Lit(Layer l) => l.Alpha > 0 && l.X < 1920 && l.X + l.W > 0 && l.Y < 1080 && l.Y + l.H > 0;
List<string> Keyed(bool lit, bool cards)
{
    var scene = app.Draw();
    var keys = scene.Where(l => l.Key != null).Select(l => l.Key).ToHashSet();
    // The poster's picture kept under a backdrop is covered by it, so it is not something a person sees go.
    return scene.Where(l => l.Key != null && (l.Kind == "backdrop" || l.Kind == "logo" || cards && l.Kind == "poster") &&
        !(l.Key.EndsWith(":poster") && keys.Contains(l.Key.Substring(0,l.Key.Length-7))) && (!lit || Lit(l)))
        .Select(l => l.Kind + " " + l.Key).ToList();
}
async Task Glides(string key, bool cards, string name)
{
    // Long enough since the last press for the pictures either side to be in, and for the remote not to count as racing.
    await Task.Delay(900);
    var seen = Keyed(true,cards);
    var held = Keyed(false,cards);
    await Press(key);
    var holds = Keyed(false,cards);
    var sees = Keyed(true,cards);
    foreach (var gone in seen.Except(holds)) Console.WriteLine("  dropped in one frame: " + gone);
    foreach (var born in sees.Except(held)) Console.WriteLine("  appeared in one frame: " + born);
    Check(seen.Count > 1 && seen.All(holds.Contains) && sees.All(held.Contains), name);
}
await Glides("Right", true, "Right along a row: every card and the wide picture slide, none is dropped or appears");
await Glides("Left", true, "Left along a row: the same, the other way");
await Glides("Down", false, "Down a row keeps the previous and next wide pictures ready");
await Glides("Up", false, "Up a row reuses the previous wide picture");
Check(chosen == Api.Id(app.Selected) && app.Current.Column == 2, "and the row is where it was");
var clock = Stopwatch.StartNew();
for (int i = 0; i < 200; i++)
{
    await app.Key(i % 2 == 0 ? "Right" : "Left");
    if (app.Draw().Count(l => l.Kind == "poster") > 14) throw new Exception("Unbounded shelf");
}
double perInput = clock.Elapsed.TotalMilliseconds/200;
Console.WriteLine($"200 inputs and layouts on host in {clock.Elapsed.TotalMilliseconds:F1} ms");
Check(perInput < 4, "a press and its layout cost under 4 ms on the host");

// ---- The menu follows the remote
await Press("Back", "Back", "Back");
Check(app.Featured, "Back returns to the featured title");
await Glides("Down", false, "Down from the featured title reuses the first row's picture");
await Glides("Up", false, "Up to the featured title reuses its picture");
Check(app.Featured, "and the featured title is under the remote again");
Begin();
await Press("Up", "Right");
Check(Has("Library") && app.Draw().Any(l => l.Value == "Library" && l.Size == T.Display), "moving onto Library opens it without OK");
Journey("Home to the Library", 2, 50);
Begin();
await Press("Left", "Left");
Check(Has("Recommended for you") || Has("Search"), "moving onto Search opens it without OK");
await Press("Down");
Check(app.Page == Screen.Keyboard && app.Draw().Any(l => l.Value == "a" && l.Ink), "search starts on a");
Journey("Library to typing in Search", 3, 50);
Snapshot("keyboard");
foreach (var key in new[] { "OK","Up","OK","Right","OK" }) await Press(key);
Check(app.Draw().Any(l => l.Value == "a" && l.Y == 131), "wide Space and Backspace");
foreach (var key in new[] { "OK","Left","Down" }) await Press(key);
Check(app.Draw().Any(l => l.Value == "a" && l.Ink), "return from space to original column");
for (int i = 0; i < 6; i++) await Press("Down");
Check(app.Draw().Any(l => l.Value == "Comedy" && l.Ink), "Down reaches search suggestions");
for (int i = 0; i < 6; i++) await Press("Up");

// ---- A grid: the outline goes to the card, and the cards scroll only when it would leave them.
for (int i = 0; i < 6; i++) await Press("Right");
Check(app.Page == Screen.Browse && app.Current.Items.Length >= 12, "three rows of recommendations to move through");
Layer Outline() => app.Draw().Single(l => l.Key == "ring");
Layer Result(int i) => app.Draw().Single(l => l.Kind == "poster" && l.Key == "result" + Api.Id(app.Current.Items[i]));
int ringY = Outline().Y, cardY = Result(0).Y;
Layer Slot(int i) => app.Draw().Single(l => l.Key == "result" + Api.Id(app.Current.Items[i]) + ":slot");
Check(app.Current.Items.Length > 12 && Slot(12).Y == cardY + 3*408 && Slot(12).Y >= 1080,
    "the row below the screen is in the scene, so it slides up into view when the cards scroll");
await Press("Down");
Check(Outline().Y == ringY + 408 && Result(0).Y == cardY, "Down moves the outline to the next row and the cards stay where they are");
await Press("Down");
Check(Outline().Y == ringY + 408 && Result(4).Y == cardY && Result(0).Alpha == 0 && Result(0).Y == cardY - 408,
    "from the last whole row the cards scroll up one row, and the row that left fades out above");
await Press("Up");
Check(Outline().Y == ringY && Result(4).Y == cardY, "Up moves the outline back first");
await Press("Up");
Check(Outline().Y == ringY && Result(0).Y == cardY && Result(0).Alpha == 1, "and then the first row scrolls back");
await Press("Left");
Check(app.Page == Screen.Keyboard, "Left from the first column returns to the keys");
while (!app.Draw().Any(l => l.Value == "a" && l.Ink)) await Press("Left");

foreach (var letter in "dune")
{
    int target = Array.IndexOf(app.Keys, letter.ToString());
    for (int row = 0; row < target / 6; row++) await Press("Down");
    for (int col = 0; col < target % 6; col++) await Press("Right");
    await Press("OK");
    for (int col = 0; col < target % 6; col++) await Press("Left");
    for (int row = 0; row < target / 6; row++) await Press("Up");
}
await app.SearchReady;
Check(Has("dune"), "D-pad typing");
for (int i = 0; i < 6; i++) await Press("Right");
Check(app.Page == Screen.Browse && app.Shelves[0].Name.Contains("dune"), "search data");
await Task.Delay(1200);
Snapshot("search");
Check(Has("res:Space"), "keyboard remains beside results");
var match = app.Shelves[0].Items.TakeWhile(i => Api.Id(i) != "tt1160419").Count();
for (int i = 0; i < match; i++) await Press("Right");
Check(Api.Id(app.Selected) == "tt1160419", "Dune found");

// ---- Title page
Begin();
await Press("OK");
Check(app.Page == Screen.Title && (Has("Play") || Has("Resume")) && Has("Sources") && Shows("Rate"), "the title page is there on the press, before its details");
Journey("A card to its title page", 1, 50);
await app.TitleReady;
await app.PreviewReady;
Check(app.Draw().Count(l => l.Kind == "video") == 1, "one muted trailer source for Dune");
await Task.Delay(700);
Snapshot("details");
await Press("Right");
bool had = Has("In Plan to watch");
if (!had) { await Press("OK"); Check(Has("In Plan to watch"), "Plan to watch changes on the press"); }
int was = (int?)(await api.Call("ratings:details", new { id = "tt1160419" }))["rating"] ?? 7;
int now = Math.Min(10, was + 1);
Begin();
await Press("Right", "OK");
Check(Shows("How was Dune"), "Rate opens the score sheet");
Snapshot("rate");
await Press("Right", "OK");
Journey("Scoring a title from its page", 4);
Check(Shows($"Rated {now}/10") && Has("Rated " + now), "the score shows at once");
for (int i = 0; i < 40; i++)
{
    if ((int?)(await api.Call("ratings:details", new { id = "tt1160419" }))["rating"] == now) break;
    await Task.Delay(100);
}
Check((int?)(await api.Call("ratings:details", new { id = "tt1160419" }))["rating"] == now, "the score reached the server");
await Press("Right", "OK");
Check(app.Page == Screen.Sources, "Sources opens as a panel straight away");
await app.SourcesReady;
Check(app.Draw().Any(l => l.Key == "src0") && app.Draw().All(l => l.Kind != "video"), "ranked copies, and the trailer stops");
Snapshot("sources");
Begin();
await Press("OK");
Check(app.Page == Screen.Video, "remote plays source");
Journey("A chosen copy to the picture", 1);

// ---- Player
await decoder.Seek(21,true);
Snapshot("player");
Check(Has("Audio and subtitles") && Has("Settings") && !Has("Restart"), "a short row of player controls");
var controls = app.Draw().Where(l => l.Key?.StartsWith("btn:play") == true).ToList();
Check(controls.Single(l => l.Key == "btn:playpause").X == 96 && controls.Max(l => l.X + l.W) == 1824 && controls.Where(l => l.Key != "btn:playpause").Min(l => l.X) > 960,
    "play stays on the left, the other controls sit together on the right");
Begin();
await Press("Down", "OK");
Check(Has("Audio") && Has("Subtitles") && Has("English") && Has("Japanese") && Has("Off"), "audio and subtitles in one panel, by language name");
Snapshot("tracks");
await Press("Down", "OK");
Check(decoder.Subtitle == 0, "subtitles change from the panel");
Journey("Turning subtitles on while watching", 4);
await Press("Left", "Down", "OK");
Check(decoder.Audio == 1, "audio changes from the same panel");
await Press("Back");
Check(app.Page == Screen.Video && !Has("Subtitles"), "Back closes the panel");
// Settings: the profile's own switches, the same ones the site has.
Begin();
await Press("Down", "Right", "OK");
Check(Has("Settings") && Has("Skip intros") && Has("Skip recaps") && Has("Play next episode") && Has("Subtitle size") && Has("Picture"), "Settings lists what can change while watching");
Check(decoder.Playing, "the film keeps playing behind Settings");
Snapshot("settings");
await Press("Down", "OK");
Check(Has("Large"), "subtitle size changes on OK");
await Press("Down", "OK");
Check(app.Draw().SkipWhile(l => l.Value != "Skip intros").Skip(1).First().Value == "Off", "Skip intros switches off on the press");
Journey("Turning off Skip intros while watching", 7);
for (int i = 0; i < 40; i++)
{
    if ((bool?)(await api.Call("profiles:me"))["prefs"]?["skipIntro"] == false) break;
    await Task.Delay(100);
}
Check((bool?)(await api.Call("profiles:me"))["prefs"]?["skipIntro"] == false, "the switch is saved to the profile, so the site and phone follow it");
await Press("OK");
await Task.Delay(300);
Check((bool?)(await api.Call("profiles:me"))["prefs"]?["skipIntro"] == true, "and switches back on");
for (int i = 0; i < 3; i++) await Press("Down");
await Press("OK");
Check(decoder.Filled && Has("Fill the screen"), "Picture fills the screen");
await Press("OK");
Check(!decoder.Filled && Has("Fit"), "and fits it again");
for (int i = 0; i < 5; i++) await Press("Up");
await Press("Up", "OK");
Check(app.Page == Screen.Sources && !decoder.Playing, "the copies open over the paused picture");
await app.SourcesReady;
Check(Has("Playing"), "the copy in use is marked");
Snapshot("sources-live");
await Press("Back");
Check(app.Page == Screen.Video && decoder.Position == 21 && decoder.Playing, "back from sources keeps the decoder and position");
await decoder.Seek(19,true);
await Press("Down", "Right", "OK", "OK");
await app.SourcesReady;
await Press("Down", "OK");
Check(app.Page == Screen.Video && decoder.Playing && decoder.Position == 19, "another file keeps the position");
await Press("Down", "Right", "OK");
for (int i = 0; i < 6; i++) await Press("Down");
await Press("OK");
Check(decoder.Position == 0 && app.Page == Screen.Video && !Has("Skip intros"), "Start from the beginning, from Settings");
await decoder.Seek(11, true);
Begin();
await Press("Right");
Check(decoder.Position == 21 && !decoder.Playing, "one Right on the picture previews 10 s ahead");
Check(!app.Draw().Any(l => l.Key?.StartsWith("btn:player") == true), "nothing has to be selected to scrub");
await app.SamplesReady;
var tiles = app.Draw().Where(l => l.Kind == "frame").ToList();
Check(tiles.Select(l => l.Value).Distinct().Count() == 5, "five timeline pictures, each its own frame");
Check(tiles.All(l => { var b = File.ReadAllBytes(l.Value); return b[0] == 0xff && b[1] == 0xd8; }), "timeline pictures are JPEGs made by the server");
Check(tiles.All(l => Math.Abs(l.W / (double)l.H - WideFrames.Aspect(l.Value)) < .02), "each timeline picture is drawn in the film's own shape");
Snapshot("seek");
// Separate presses, as a thumb makes them. Presses closer than 370 ms count as holding and speed up.
await Task.Delay(400);
await Press("Right");
await Task.Delay(400);
await Press("Right");
await app.SamplesReady;
// 41 s into a one-minute film: the tile 20 s ahead would be past the end, so four remain.
Check(app.Draw().Count(l => l.Kind == "frame") == 4 && app.Draw().Any(l => l.Key == "tile@41"), "the strip follows the target");
await Press("OK");
Check(decoder.Position == 41 && decoder.Playing, "OK plays from the chosen frame");
Journey("Skipping 30 s ahead", 4);
var seekBurst = new[] {app.Key("Left"),app.Key("Right"),app.Key("Left"),app.Key("Right")};
await Task.WhenAll(seekBurst);
await app.SamplesReady;
await Press("Back");
Check(decoder.Position == 41 && decoder.Playing, "Back cancels a preview and keeps the place");
Begin();
await Press("Back");
Check(app.Page == Screen.Title, "leave video");
Journey("Leaving the picture", 1, 60);
await app.Closed;
await app.SyncReady;

// ---- Playing again. On the TV the first press after a film had played said "That didn’t work. Try again." and
// the second press played: the player of the film before was still listening to the cancelled request.
await Press("Play");
await Until(() => app.Page == Screen.Video || Shows("That didn’t work"), "the film again", 60000);
Check(app.Page == Screen.Video && decoder.LateCancels == 0, "Play works on the first press after a film has played");
Check(decoder.Audio == 1 && decoder.Subtitle == 0, "a title keeps the audio and subtitles chosen for it on this TV");
// The profile's languages, as Settings on the site saves them. The TV reads them when it next syncs.
await api.Write("profiles:update", new JObject { ["prefsPatch"] = new JObject { ["audioLang"] = "jpn", ["subLang"] = "eng" } });
await Press("Back");
Check(app.Page == Screen.Title, "and leaves again");
await app.Closed;
await app.SyncReady;

// ---- Library
await Press("Back", "Back", "Back");
await Until(() => app.Page == Screen.Browse, "back at search");
await Press("Up");
Begin();
await Press("Right", "Right");
Check(app.Shelves.Any(s => s.Name == "Plan to watch" && s.Items.Any(i => Api.Id(i) == "tt1160419")), "library save and read");
Check(app.Draw().Any(l => l.Key == "librail"), "the Library lists its sections");
await Press("Down");
Check(app.Draw().Any(l => l.Key == "ring"), "Down enters the wall of posters");
await Task.Delay(900);
Snapshot("library");
await Press("Left", "Down");
var second = app.Current.Name;
Check(app.Current != app.Shelves[0] && app.Draw().Any(l => l.Value == second && l.Bold), "moving through the lists shows each one at once");
await Press("Up", "Right", "OK");
Check(app.Page == Screen.Title, "a Library card opens its title");
await Press("Back");

// ---- A series, from Continue watching
await Press("Home", "Down");
Check(app.Featured && app.Shelves[0].Name == "Continue watching", "Home opens on the featured title, above Continue watching");
Check((string)app.Shelves[0].Items[0]["name"] == "Dune", "what was just watched is first in Continue watching");
var show = Array.FindIndex(app.Shelves[0].Items, item => (string)item["name"] == "Yellowstone");
Check(show >= 0, "seeded series");
Begin();
await Press("Down");
for (int i = 0; i < show; i++) await app.Key("Right");
await Press("OK");
Check(app.Page == Screen.Video, "series resume");
Journey("Home to carrying on with a show", 2);
Check(decoder.Audio == 1 && decoder.Subtitle == 0, "a title new to this TV starts in the profile's audio and subtitle languages");
await api.Write("profiles:update", new JObject { ["prefsPatch"] = new JObject { ["audioLang"] = "eng", ["subLang"] = JValue.CreateNull() } });
await app.TitleReady;
await Press("Back");
await app.Closed;
await app.TitleReady;
await Task.Delay(700);
Snapshot("series");
Check(Has("Play S1 E2") && !Has("S1 E2"), "the Play button names the episode it will start");
Check(Has("Sources for S1 E2"), "sources belong to the same episode as Play");
await Press("Right", "OK");
Check(app.Page == Screen.Episodes, "episode list");
await Press("Left");
for (int i = 0; i < 5; i++) await Press("Up");
await Press("Down", "Right");
Check(Has("S2 E1") && app.Draw().Any(l => l.Key == "episode-focus"), "season jump");
await Task.Delay(600);
Snapshot("episodes");
await Press("OK");
Check(app.Page == Screen.Video, "play season 2");
await Press("Pause");
Snapshot("paused");
Check(Has("Audio and subtitles"), "controls stay up while paused");
double origin = decoder.Position;
await Press("Right", "Back");
Check(!decoder.Playing && decoder.Position == origin,"cancel while paused stays paused");
await Press("Right", "OK");
Check(decoder.Playing && decoder.Position == origin+10, "OK while paused plays from frame");
// The intro skips itself, because the profile has Skip intros on.
await decoder.Seek(5, true);
Check(!Shows("Skip intro"), "an intro that will skip itself shows no button");
await app.Tick();
Check(decoder.Position == 12 && Has("Skipped the intro"), "the intro skips itself");
// Going back into it is a choice: now it waits for OK.
await decoder.Seek(5, true);
await app.Tick();
Check(decoder.Position == 5 && Shows("Skip intro"), "going back into the intro shows Skip intro instead");
await Press("OK");
Check(decoder.Position == 12, "OK skips the intro");
// The credits count the next episode in; Back stays for them.
await decoder.Seek(52, true);
await app.Tick();
Check(Shows("Next episode in "), "the credits count down to the next episode");
Snapshot("credits");
await Press("Back");
Check(app.Page == Screen.Video && Has("Staying for the credits") && Has("Next episode") && !Shows("Next episode in "), "Back stays for the credits");
await Press("OK");
Check(app.Page == Screen.Video && decoder.Playing, "next episode plays");
await app.TitleReady;
await decoder.Seek(52, true);
await app.Tick();
Check(Shows("S2 E2") && Shows("Next episode in "), "the next episode counts down too");
await Task.Delay(10200);
await app.Tick();
await Until(() => app.Page == Screen.Video && Shows("S2 E3"), "the countdown moves on by itself");
Check(decoder.Playing, "the countdown plays the episode after");
await Press("Pause", "Back");
Check(Shows("S2 E3"), "the title page follows the episode");
await app.Closed;
await Press("Back", "Home", "OK", "OK");
Check(Has("nigga"), "three taps");

// ---- Switching profiles keeps this TV signed in
await Press("Left", "Left");
Check(Has("Switch profile"), "the profile is at the left of the menu");
await Press("OK");
Check(app.Page == Screen.Profiles && app.SignedIn(myId), "switching profiles keeps the sign-in");
Check(Shows("Sign out of this TV"), "the TV can be signed out");
await app.SyncReady;
Begin();
await Press("OK");
Check(app.Page == Screen.Browse && app.Shelves.Count > 2 && app.Featured && Has("Play"), "a signed-in profile opens on the press, with its rows");
Journey("Choosing a profile to a full Home", 1, 80);

// ---- Second launch: the TV was off, everything comes from what was saved
await app.SyncReady;
await Task.Delay(300);
app = Launch();
Begin();
var loading = app.Load();
Check(profiles.All(p => Has((string)p["name"])), "profiles show before the network answers");
await Press("OK");
Check(app.Page == Screen.Browse && app.Shelves.Count > 2 && Has("Play"), "Home is drawn from last time, before the network answers");
Journey("Opening the app to a full Home", 1, 250);
await loading;
await Task.WhenAll(app.SyncReady, app.CatalogReady);
Check(app.Page == Screen.Browse && app.Featured, "fresh data leaves the screen where it was");
int before = app.Downloads;
await Press("Down", "Down", "Up", "Up");
await Task.Delay(300);
Console.WriteLine($"Pictures downloaded after relaunch: {app.Downloads - before}");

// ---- A profile's PIN
await api.Write("profiles:setPin", new { pin = "2345" });
await Press("Up", "Left", "Left", "OK");
await app.Load();
Check(Shows("Locked with a PIN"), "a locked profile says so");
await Press("OK");
Check(app.Keys.Length == 12 && app.Keys.Contains("Password") && !app.Draw().Any(l => l.Kind == "frame"), "the lock is only a PIN pad");
Snapshot("pin");
foreach (char c in "0000") await app.Key(c.ToString());
Check(app.Page == Screen.Keyboard && api.Token == null, "wrong PIN stays locked");
Begin();
foreach (char c in "2345") await Press(c.ToString());
Check(app.Page == Screen.Browse && api.Token != null && app.Shelves.Count > 2, "the fourth digit opens the profile");
Journey("A PIN to a full Home", 4);
await app.SyncReady;

// ---- Signing the TV out
await Press("Up", "Left", "Left", "OK");
for (int i = 0; i < 6; i++) await Press("Down");
await Press("OK");
Check(!app.SignedIn(myId) && app.Device == null, "Sign out of this TV forgets every sign-in");
Check(app.Page == Screen.SignIn && !Has((string)user["name"]), "sign-out hides the picker");
await TypeCredentials();
await Press("OK");
Check(app.Page == Screen.Profiles && Shows("Locked with a PIN"), "account login keeps PIN locks");
await Press("OK");
foreach (char c in "2345") await Press(c.ToString());
Check(app.Page == Screen.Browse, "signed back in");

// ---- The seek rules, on their own
var movie = JObject.Parse(@"{'imdbId':'tt1160419','videoId':'tt1160419','type':'movie','name':'Dune','year':'2021'}");
await api.Write("progress:save", new { media = movie, position = 12, duration = 90, final = true });
var playback = new Playback(api, decoder);
var options = await api.Sources(movie, default);
Check(options["options"].Count() > 0, "ranked sources");
await playback.Start(movie, 1, null, default);
Check(playback.Mode == "Original file" && decoder.Position == 1, "original file and resume");
var time = playback.Time;
await time.Move(1, 0);
Check(time.Target == 11 && time.Position == 1 && decoder.Position == 11, "preview keeps origin");
await time.Finish(false);
Check(decoder.Position == 1 && time.Playing, "cancel restore");
await time.Move(1, 1000);
await time.Finish(true);
Check(decoder.Position == 11 && time.Playing, "commit exact target");
time.Duration = 5400;
var burst = Enumerable.Range(0, 19).Select(i => time.Move(1, 2000 + i*135)).ToArray();
Check(time.Target - time.Origin >= 600, "long seek acceleration");
double turn = time.Target;
await time.Move(-1, 4600);
Check(time.Target == turn - 10, "reversal precise");
await time.Finish(false);
await Task.WhenAll(burst);
Check(decoder.Position == 11, "no stale preview");
time.Duration = 90;
await playback.Save(true);
var saved = await api.Call("progress:forTitle", new { imdbId = "tt1160419" });
Check((double)saved[0]["position"] == 11, "progress read back");
await playback.Close();
var isolated = new Api(Local("convexUrl"), Local("url"), Local("siteUrl"));
var viewer = profiles.First(p => p["sharedViewer"] != null);
isolated.Token = (string)(await isolated.Write("profiles:signIn", new { profileId = viewer["_id"], password = "", deviceToken = app.Device }))["token"];
Check(isolated.Token != null && !(await isolated.Call("progress:forTitle", new { imdbId = "tt1160419" })).Any(), "shared viewer isolated");
await isolated.Write("profiles:signOut");

// ---- The table a person can read
var table = new List<string> { "| Task | Presses | Budget | On screen in | Budget |", "| --- | --- | --- | --- | --- |" };
foreach (var j in journeys)
    table.Add($"| {j.task} | {j.presses} | {j.budget} | {(j.limit > 0 ? j.ms.ToString("F0") + " ms" : "")} | {(j.limit > 0 ? j.limit.ToString("F0") + " ms" : "")} |");
table.Add("");
table.Add($"A press and its layout cost {perInput:F2} ms on this Mac (200 presses along a row).");
File.WriteAllLines(root + "/journeys.md", table);
Console.WriteLine(string.Join("\n", table));
});

// The TV runs the app on one thread: everything after an await comes back to it. The test does the same,
// so a download finishing can never touch the screen's data while a press is being handled.
sealed class Pump : SynchronizationContext
{
    readonly BlockingCollection<(SendOrPostCallback, object)> queue = new BlockingCollection<(SendOrPostCallback, object)>();
    // Work that comes back after the test has ended (a download, a late answer) has nowhere to go.
    public override void Post(SendOrPostCallback d, object state)
    {
        try { queue.Add((d, state)); } catch (InvalidOperationException) { }
    }
    public static void Run(Func<Task> main)
    {
        var pump = new Pump();
        SetSynchronizationContext(pump);
        var task = main();
        task.ContinueWith(_ => pump.queue.CompleteAdding(), TaskScheduler.Default);
        foreach (var (d, state) in pump.queue.GetConsumingEnumerable()) d(state);
        task.GetAwaiter().GetResult();
    }
}

sealed class PreviewProbe : DelegatingHandler
{
    public int Calls;
    public PreviewProbe() : base(new HttpClientHandler()) { }
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var uri = request.RequestUri;
        if (uri.AbsolutePath.EndsWith("/title"))
        {
            var scores = new JObject { ["tomatoes"] = 82, ["imdb"] = 7.1 };
            if (uri.Query.Contains("tt999999991")) scores["letterboxd"] = 3.9;
            return new HttpResponseMessage { Content = new StringContent(new JObject { ["ratings"] = scores }.ToString()) };
        }
        if (uri.AbsolutePath.EndsWith("/trailers"))
        {
            Calls++;
            var ids = Uri.UnescapeDataString(uri.Query.Substring(5)).Split(',');
            var clips = JArray.FromObject(ids.Select(id => new { id, files = new[] { new { height = 720, url = "https://preview.invalid/" + id } } }));
            return new HttpResponseMessage { Content = new StringContent(clips.ToString()) };
        }
        if (uri.AbsolutePath.Contains("/meta/"))
        {
            await Task.Delay(2200, ct);
            return new HttpResponseMessage { Content = new StringContent("{\"meta\":{}}") };
        }
        return await base.SendAsync(request, ct);
    }
}

sealed class Lag : DelegatingHandler
{
    readonly int ms;
    public Lag(int ms) : base(new HttpClientHandler()) { this.ms = ms; }
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        await Task.Delay(ms, ct);
        return await base.SendAsync(request, ct);
    }
}

// Pictures for a two-hour film in 2.4:1, each arriving after a delay the test chooses. The real ones come from
// the server (Storyboard); these stand in so a test can make one slow or stuck.
sealed class WideFrames : IFrames
{
    readonly string dir;
    readonly Stopwatch clock = Stopwatch.StartNew();
    public Func<double,int> Delay = _ => 0;
    public readonly List<(long second, long at)> Asked = new List<(long, long)>();
    public string Unsupported => null;
    public double Shape => 384/160.0;
    public Task Warm() => Task.CompletedTask;
    public WideFrames(string dir) { this.dir = dir; Directory.CreateDirectory(dir); }

    public async Task<string> ReadFrame(double at, CancellationToken ct)
    {
        long second = (long)Math.Round(at);
        Asked.Add((second, clock.ElapsedMilliseconds));
        string file = Path.Combine(dir, second + ".jpg");
        if (!File.Exists(file))
            await TestDecoder.Command("ffmpeg", $"-v error -y -f lavfi -i testsrc2=size=384x160:rate=1 -ss {second % 500} -frames:v 1 -q:v 5 {file}");
        // The token isn't passed on: a request that has left the TV takes its time whether or not it is still wanted.
        await Task.Delay(Delay(at));
        return file;
    }

    /// A JPEG's width over its height, from its frame header.
    public static double Aspect(string file)
    {
        var b = File.ReadAllBytes(file);
        for (int i = 2; i + 9 < b.Length; i += 2 + (b[i+2] << 8 | b[i+3]))
            if (b[i] == 0xff && b[i+1] >= 0xc0 && b[i+1] <= 0xc2) return (b[i+7] << 8 | b[i+8]) / (double)(b[i+5] << 8 | b[i+6]);
        throw new Exception("Not a JPEG: " + file);
    }
}

class TestDecoder : IDecoder, ITracks
{
    public double Position { get; private set; }
    /// A length to report instead of the file's own, for tests that need a long film.
    public double Pretend;
    // As Samsung's player does: it keeps listening to the token it was opened with, and can stop an opening only
    // while it is opening. A cancel that reaches it later, when the film plays or the player is gone, throws.
    bool opening;
    public int LateCancels;
    public async Task<double> Open(string url, CancellationToken ct)
    {
        if (!new Uri(url).IsLoopback) throw new Exception("Local QA video only");
        ct.Register(() => {
            if (opening) return;
            LateCancels++;
            throw new InvalidOperationException("The player is not in a valid state. Current State : Paused, Valid State : Preparing.");
        });
        opening = true;
        // A file starts on its own first audio track with subtitles off, whatever the one before it was left on.
        Audio = 0;
        Subtitle = -1;
        try
        {
            using var http = new HttpClient();
            var bytes = await http.GetByteArrayAsync(url, ct);
            await File.WriteAllBytesAsync(".artifacts/native/play.mkv", bytes, ct);
            if (Pretend > 0) return Pretend;
            return double.Parse(await Command("ffprobe", "-v error -show_entries format=duration -of csv=p=0 .artifacts/native/play.mkv"));
        }
        finally { opening = false; }
    }

    public static async Task<string> Command(string file, string args)
    {
        using var proc = Process.Start(new ProcessStartInfo(file,args) { RedirectStandardOutput = true });
        string result = await proc.StandardOutput.ReadToEndAsync();
        await proc.WaitForExitAsync();
        if (proc.ExitCode != 0) throw new Exception("Decoder failed");
        return result;
    }

    // Track lists stand in for the hardware track API. File seek tests use ffmpeg.
    public string Format => "QA video";
    public string Caption => null;
    public int Audio, Subtitle = -1;
    public string[] Languages(bool subtitle) => new[] { "eng", "jpn" };
    public int Selected(bool subtitle) => subtitle ? Subtitle : Audio;
    public void Select(bool subtitle, int index) { if (subtitle) Subtitle = index; else Audio = index; }
    public bool Playing;
    public void Play(bool play) { Playing = play; }
    public void Stop() { Playing = false; Position = 0; }
    public bool Filled;
    public void Fill(bool fill) { Filled = fill; }
    public async Task Seek(double position, bool exact)
    {
        if (position < 90) await Command("ffmpeg", $"-v error -y -ss {position} -i .artifacts/native/play.mkv -frames:v 1 -vf scale=960:-2 .artifacts/native/frame-{position}.png");
        Position = position;
    }
}
