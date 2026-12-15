using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

enum Screen { SignIn, Profiles, Keyboard, Browse, Title, Episodes, Sources, Video }

sealed class Shelf
{
    public string Name;
    public JToken[] Items;
    public int Column;
    /// In a grid: the first row of cards on screen.
    public int Top;
    public Shelf(string name, IEnumerable<JToken> items)
    {
        Name = name;
        Items = items.Where(x => Api.Id(x) != null && x["name"] != null).ToArray();
    }
}

// One profile's Home and Library as last seen. It is drawn first and replaced when the server answers.
sealed class HomeData
{
    public JToken[] Continue = Array.Empty<JToken>(), Recs = Array.Empty<JToken>(), ToRate = Array.Empty<JToken>();
    public JObject Library = new JObject();
    /// The profile's own settings (skip intros, play the next episode…), the same ones the site reads.
    public JObject Prefs = new JObject();
    public long SyncedAt = long.MinValue/2;
    public bool Loaded, Syncing;
    public JObject Pack() => new JObject {
        ["continue"] = new JArray(Continue), ["recs"] = new JArray(Recs), ["toRate"] = new JArray(ToRate), ["library"] = Library,
        ["prefs"] = Prefs
    };
    public static HomeData From(JToken data)
    {
        var home = new HomeData();
        if (!(data is JObject saved)) return home;
        home.Continue = (saved["continue"] as JArray ?? new JArray()).ToArray();
        home.Recs = (saved["recs"] as JArray ?? new JArray()).ToArray();
        home.ToRate = (saved["toRate"] as JArray ?? new JArray()).ToArray();
        home.Library = saved["library"] as JObject ?? new JObject();
        home.Prefs = saved["prefs"] as JObject ?? new JObject();
        home.Loaded = true;
        return home;
    }
}

sealed partial class App
{
    readonly Api api;
    readonly Playback player;
    readonly Disk disk;
    readonly Art art;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly List<Shelf>[] tabs = { new List<Shelf>(), new List<Shelf>(), new List<Shelf>() };
    readonly int[] rows = new int[3];
    readonly HashSet<string> saved = new HashSet<string>();
    readonly Dictionary<string,JToken> resumes = new Dictionary<string,JToken>();
    readonly Dictionary<string,string> tokens = new Dictionary<string,string>();
    readonly Dictionary<string,HomeData> homes = new Dictionary<string,HomeData>();
    static readonly int[] navOrder = { 3,1,0,2 }; // Profile, Search, Home, Library
    readonly string[] names = { "Home", "Search", "Library", "Profiles" };
    CancellationTokenSource request = new CancellationTokenSource();
    CancellationTokenSource warming;
    HomeData home = new HomeData();
    JToken[] catalog = Array.Empty<JToken>();
    JToken hero;
    string heroNote, activeId;
    bool heroPersonal, catalogAsked;
    public Task CatalogReady { get; private set; } = Task.CompletedTask;
    public Task SyncReady { get; private set; } = Task.CompletedTask;
    JArray profiles = new JArray();
    int profile, tab, nav, keyIndex, keyboard, heroAction;
    bool top, signing, pin, busy, rail;
    string entry = "", message, query = "", loginName;
    long dismiss, lastHome = -2000, entered;
    int presses;
    public string Device;
    public Action Redraw = () => {};
    public Action Exit = () => {};
    public Action<Exception> ReportError = ex => {};
    public Screen Page { get; private set; }
    public List<Shelf> Shelves => tabs[tab];
    int Row { get => rows[tab]; set => rows[tab] = value; }
    public Shelf Current => Shelves.Count == 0 ? null : Shelves[Bound(Row, Shelves.Count)];
    /// The title under the remote: Home's featured one, else the selected card.
    public JToken Selected => tab == 0 && featured ? hero : Current == null || Current.Items.Length == 0 ? null : Current.Items[Current.Column];
    public bool Featured => featured;
    public int Downloads => art.Downloads;
    public bool SignedIn(string profileId) => tokens.ContainsKey(profileId);

    public App(Api api, IDecoder decoder, string dataDir, string cacheDir)
    {
        this.api = api;
        player = new Playback(api, decoder) { Opened = ChooseTracks };
        picture = decoder;
        disk = new Disk(dataDir);
        art = new Art(System.IO.Path.Combine(cacheDir, "art")) { Changed = () => Redraw() };
        frameDir = System.IO.Path.Combine(cacheDir, "frames");
        Frames = size => new Storyboard(api, size, frameDir);
    }

    void Notify(string text) { message = text; dismiss = clock.ElapsedMilliseconds + 3200; Redraw(); }
    static int Bound(int n, int count) => Math.Max(0, Math.Min(count - 1, n));
    static IEnumerable<JToken> ArrayOf(JToken data) => data as JArray ?? new JArray();
    void Log(string kind, string text, string detail = null) => api.Report(kind, text, detail, Page.ToString());
    /// A timing only the TV's own renderer can take.
    public void Note(string what, string detail) => Log("native-perf", what, detail);
    void Fail(Exception ex) { ReportError(ex); Log("native-error", ex.GetType().Name + ": " + ex.Message, ex.StackTrace); }

    /// Only a TV with a saved sign-in can show the account's cached picker.
    public async Task Load()
    {
        long started = clock.ElapsedMilliseconds;
        Device = Recall("trusted");
        if (catalog.Length == 0 && disk.Read("catalog") is JArray rowsSeen) catalog = rowsSeen.ToArray();
        if (metadata.Count == 0 && disk.Read("titles") is JObject known)
            foreach (var p in known.Properties().Where(p => p.Value is JObject)) metadata[p.Name] = (JObject)p.Value;
        if (!catalogAsked) CatalogReady = LoadCatalog();
        if (Device == null) { ShowSignIn(); return; }
        Page = Screen.Profiles;
        if (profiles.Count == 0 && disk.Read("account-profiles") is JArray last) profiles = last;
        bool cached = profiles.Count > 0;
        if (cached) Ready();
        else { loaded = false; Redraw(); }
        var device = Device;
        try
        {
            // Start both before a cached profile can open and attach its session to later calls.
            var results = await Task.WhenAll(api.Call("profiles:trustedAccount",new { deviceToken = device }), api.Call("profiles:list",new { deviceToken = device }));
            if (Device != device) return;
            if (!(results[0] is JObject account)) { SignOutTv(); return; }
            var all = (JArray)results[1];
            profiles = new JArray(all.Where(p => (bool?)p["temporary"] != true && (string)p["account"] == (string)account["name"]));
            disk.Write("account-profiles", profiles);
        }
        catch (Exception)
        {
            // Offline: the profiles from last time still open their saved Home.
            if (Device != device) return;
            if (!cached) { loaded = true; Redraw(); return; }
        }
        Ready();
        Log("native-perf", "Profiles", $"{clock.ElapsedMilliseconds-started} ms, {(cached ? "shown from last time" : "first launch")}");
    }

    void Ready()
    {
        tokens.Clear();
        foreach (var p in profiles)
        {
            string id = (string)p["_id"], token = Recall("token-" + id);
            if (token != null) tokens[id] = token;
        }
        string last = Recall("profile");
        int index = profiles.ToList().FindIndex(p => (string)p["_id"] == last);
        profile = index >= 0 && Page == Screen.Profiles && !chosen ? index : Bound(profile, profiles.Count);
        loaded = true;
        PicksReady = LoadPicks();
        Warm();
        if (!catalogAsked) CatalogReady = LoadCatalog();
        Redraw();
    }
    bool chosen;

    // While a profile is highlighted, get its Home ready, so OK opens it without a wait.
    void Warm()
    {
        warming?.Cancel();
        warming?.Dispose();
        warming = new CancellationTokenSource();
        SyncReady = WarmSoon(PickerId, warming.Token);
    }

    async Task WarmSoon(string id, CancellationToken ct)
    {
        if (id == null || !tokens.TryGetValue(id, out var token)) return;
        var cached = HomeOf(id);
        foreach (var item in cached.Continue.Select(p => p["media"]).Concat(cached.Recs.SelectMany(r => ArrayOf(r["items"]))).Take(12))
            art.Warm(ArtUrl(item,"poster"));
        try { await Task.Delay(220, ct); }
        catch (OperationCanceledException) { return; }
        await Sync(id, token);
    }

    HomeData HomeOf(string id)
    {
        if (!homes.TryGetValue(id, out var data)) homes[id] = data = HomeData.From(disk.Read("home-" + id));
        return data;
    }

    /// Reads a profile's Home and Library from the server. Each part is shown as it arrives.
    async Task Sync(string id, string token, bool force = false)
    {
        var data = HomeOf(id);
        long now = clock.ElapsedMilliseconds;
        if (data.Syncing || (!force && data.Loaded && now - data.SyncedAt < 45000)) return;
        data.Syncing = true;
        try
        {
            var me = api.Call("profiles:me", new { token });
            int failed = 0;
            async Task Part(string path, object args, Action<JToken> apply)
            {
                try
                {
                    var value = await api.Call(path, args);
                    apply(value);
                    if (activeId == id) { Rebuild(); Redraw(); }
                }
                catch (Exception) { failed++; }
            }
            var parts = Task.WhenAll(
                Part("progress:continueWatching", new { token }, v => data.Continue = ArrayOf(v).ToArray()),
                Part("recs:rows", new { token }, v => { data.Recs = ArrayOf(v["rows"]).ToArray(); KeepPicks(id, data); }),
                Part("library:overview", new { token, separateStatuses = true }, v => data.Library = v as JObject ?? new JObject()),
                Part("library:toRate", new { token }, v => data.ToRate = ArrayOf(v["items"]).ToArray()));
            JToken who = null;
            try { who = await me; } catch (Exception) { who = true; /* Offline is not signed out. */ }
            if (who == null || who.Type == JTokenType.Null)
            {
                // The saved sign-in no longer works on the server: ask for it again.
                Forget(id);
                if (activeId == id) { Leave(); Notify("Sign in again to open this profile"); }
                return;
            }
            if (who["prefs"] is JObject prefs) data.Prefs = prefs;
            await parts;
            if (failed == 4) { if (activeId == id && !data.Loaded) Notify("Krida is offline. Check the TV's network."); return; }
            // How long this TV's network really takes, so slowness on the sofa can be read from here.
            if (activeId == id) Log("native-perf", "Home data", $"{clock.ElapsedMilliseconds-now} ms{(data.Loaded ? "" : ", first visit")}");
            data.Loaded = true;
            data.SyncedAt = clock.ElapsedMilliseconds;
            disk.Write("home-" + id, data.Pack());
        }
        finally { data.Syncing = false; }
    }

    void Resync() { if (activeId != null) SyncReady = Sync(activeId, api.Token, true); }

    void Forget(string id)
    {
        tokens.Remove(id);
        Remember("token-" + id, null);
        homes.Remove(id);
        disk.Remove("home-" + id);
    }

    async Task LoadCatalog()
    {
        catalogAsked = true;
        try
        {
            var data = await api.Catalog("rows", default);
            catalog = ArrayOf(data["rows"]).ToArray();
            disk.Write("catalog", new JArray(catalog));
            if (activeId != null) { Rebuild(); Redraw(); }
        }
        catch (Exception)
        {
            catalogAsked = false;
            if (catalog.Length == 0 && activeId != null) Notify("Discover is offline. Your Library is still available.");
        }
    }

    void Cancel()
    {
        request.Cancel();
        request.Dispose();
        request = new CancellationTokenSource();
        busy = false;
        opening = null;
    }

    async Task Run(Func<CancellationToken,Task> task)
    {
        Cancel();
        var ct = request.Token;
        busy = true;
        Redraw();
        try { await task(ct); }
        catch (Exception) when (ct.IsCancellationRequested) {}
        catch (Exception ex)
        {
            Fail(ex);
            if (player.Room != null) await ClosePlayer();
            if (!ct.IsCancellationRequested) { opening = null; Notify("Couldn’t load this. Press OK to try again."); }
        }
        finally { if (!ct.IsCancellationRequested) { busy = false; opening = null; Redraw(); } }
    }

    /// Opens a profile on this TV. Nothing here waits for the network: Home draws from what was saved.
    void Enter(string id, string token)
    {
        StopPairing();
        entry = "";
        pin = signing = false;
        api.Token = token;
        activeId = id;
        tokens[id] = token;
        Remember("token-" + id, token);
        Remember("profile", id);
        home = HomeOf(id);
        Page = Screen.Browse;
        tab = nav = 0;
        top = rail = false;
        featured = true;
        heroAction = 0;
        hero = null;
        heroPersonal = false;
        Array.Clear(rows, 0, rows.Length);
        foreach (var t in tabs) t.Clear();
        scored.Clear();
        query = entry = pendingText = "";
        entered = clock.ElapsedMilliseconds;
        Rebuild();
        Log("native-perf", "Home", home.Loaded ? "shown from last time" : "first visit, waiting for the server");
        SyncReady = Sync(id, token, true);
        ConnectPhone();
        if (!catalogAsked) CatalogReady = LoadCatalog();
    }

    /// Back to the profiles. Sign-ins stay on this TV, so coming back needs no password.
    void Leave()
    {
        DisconnectPhone();
        Cancel();
        StopSearch();
        api.Token = null;
        activeId = null;
        message = null;
        media = title = null;
        sources = episodes = Array.Empty<JToken>();
        history = null;
        rateItem = null;
        foreach (var t in tabs) t.Clear();
        Array.Clear(rows, 0, rows.Length);
        saved.Clear(); resumes.Clear(); query = entry = pendingText = ""; reel = 0;
        chosen = false;
        Page = Screen.Profiles;
        Warm();
    }

    void SignOutTv()
    {
        if (activeId != null) Leave();
        if (Device != null) _ = api.Write("profiles:forgetDevice", new { deviceToken = Device });
        foreach (var token in tokens.Values) _ = api.Write("profiles:signOut", new { token });
        foreach (var id in tokens.Keys.ToArray()) Forget(id);
        Remember("trusted", null);
        Remember("profile", null);
        Device = null;
        disk.Remove("account-profiles");
        profiles.Clear();
        profile = 0;
        ShowSignIn();
        Notify("Signed out of this TV");
    }

    // Home's rows, the Library's sections and the featured title, from whatever has arrived so far.
    // The row and card under the remote stay where they are when newer data replaces older.
    void Rebuild()
    {
        // A row someone moved along keeps its card. A row still at its start stays at its start, so what was
        // watched or saved a moment ago shows first.
        var keep = tabs.Select(t => t.ToDictionary(s => s.Name, s => s.Items.Length == 0 || s.Column == 0 ? null : Api.Id(s.Items[s.Column]))).ToArray();
        var at = tabs.Select((t,i) => t.Count == 0 ? null : t[Bound(rows[i],t.Count)].Name).ToArray();
        resumes.Clear();
        foreach (var p in home.Continue)
            if (p["media"] != null && Api.Id(p["media"]) != null) resumes[Api.Id(p["media"])] = p;
        var list = new List<Shelf>();
        void Add(List<Shelf> to, string name, IEnumerable<JToken> items)
        {
            var shelf = new Shelf(name, items);
            if (shelf.Items.Length > 0 && to.All(s => s.Name != name)) to.Add(shelf);
        }
        Add(list, "Continue watching", home.Continue.Where(p => p["media"] != null).Select(p => p["media"]));
        foreach (var row in home.Recs) Add(list, (string)row["title"], ArrayOf(row["items"]));
        foreach (var row in catalog) Add(list, (string)row["title"], ArrayOf(row["items"]));
        var library = new List<Shelf>();
        var lib = home.Library;
        Add(library, "Watching", ArrayOf(lib["watching"]));
        Add(library, "Plan to watch", ArrayOf(lib["list"]));
        Add(library, "To rate", home.ToRate);
        Add(library, "Watched", ArrayOf(lib["watched"]));
        Add(library, "Rewatching", ArrayOf(lib["rewatching"]));
        Add(library, "On hold", ArrayOf(lib["hold"]));
        Add(library, "Dropped", ArrayOf(lib["dropped"]));
        saved.Clear();
        foreach (var m in ArrayOf(lib["list"])) saved.Add(Api.Id(m));
        ratings.Clear();
        foreach (var shelf in library)
            foreach (var m in shelf.Items)
                if (m["rating"]?.Type == JTokenType.Integer || m["rating"]?.Type == JTokenType.Float) ratings[Api.Id(m)] = (int)m["rating"];
        tabs[0].Clear(); tabs[0].AddRange(list);
        tabs[2].Clear(); tabs[2].AddRange(library);
        for (int i = 0; i < tabs.Length; i += 2)
        {
            foreach (var s in tabs[i])
                if (keep[i].TryGetValue(s.Name, out var id) && id != null)
                    s.Column = Math.Max(0, Array.FindIndex(s.Items, item => Api.Id(item) == id));
            // Someone on a row stays on it when rows arrive above it. A place still at its top stays at its top:
            // the Library's lists land one at a time, and it should open on the first, not on whichever came first.
            bool inRows = tab == i && !top && !(i == 0 && featured);
            int index = rows[i] > 0 || inRows ? tabs[i].FindIndex(s => s.Name == at[i]) : -1;
            rows[i] = index >= 0 ? index : Bound(rows[i], tabs[i].Count);
        }
        ChooseHero();
        if (tab == 1 && query == "" && entry == "" && tabs[1].Count == 0) Suggestions();
    }

    // The featured title is one of the profile's top picks, a different one each day, and never
    // something already in Continue watching. Until picks exist it is a title people are watching now.
    void ChooseHero()
    {
        bool Fits(JToken i) => Api.Id(i)?.StartsWith("tt") == true && !resumes.ContainsKey(Api.Id(i));
        var picks = home.Recs.Where(r => (string)r["key"] == "picks").SelectMany(r => ArrayOf(r["items"])).Where(Fits).Take(6).ToArray();
        // The public catalog can arrive before the profile's watch history.
        bool settled = hero != null && Fits(hero) && (heroPersonal || picks.Length == 0 || clock.ElapsedMilliseconds - entered > 2500);
        if (settled) return;
        var pool = picks.Length > 0 ? picks : catalog.Where(r => (string)r["style"] == "top10" || (string)r["key"] == "tmdb:trending:movie")
            .Select(r => ArrayOf(r["items"]).FirstOrDefault(Fits)).Where(i => i != null).Take(6).ToArray();
        if (pool.Length == 0) pool = catalog.SelectMany(r => ArrayOf(r["items"])).Where(Fits).Take(1).ToArray();
        if (pool.Length == 0) return;
        hero = pool[DateTime.UtcNow.DayOfYear % pool.Length];
        heroPersonal = picks.Length > 0;
        string reason = (string)hero["reason"];
        heroNote = !heroPersonal ? "Popular right now" :
            reason?.StartsWith("Like ") == true ? "Because you watched " + reason.Substring(5) : "Top pick for you";
    }

    void OpenKeyboard(bool auth)
    {
        signing = auth;
        pin = false;
        Page = Screen.Keyboard;
        entry = auth ? "" : query;
        keyboard = keyIndex = 0;
        suggestion = -1;
        if (!auth) { tab = nav = 1; top = false; if (entry.Length == 0) Suggestions(); }
        else if (Device != null) StartPairing();
    }

    void OpenPin()
    {
        signing = pin = true;
        Page = Screen.Keyboard;
        entry = "";
        keyIndex = 0;
    }

    public string[] Keys
    {
        get
        {
            if (!signing) return SearchKeys;
            if (pin) return new[] { "1","2","3","4","5","6","7","8","9",(bool?)profiles[profile]["managed"] == true ? "Back" : "Password","0","Delete" };
            var letters = keyboard == 2 ? "!@#$%^&*()_+-=[]{};':\",.<>/?\\|~`" : "abcdefghijklmnopqrstuvwxyz0123456789";
            if (keyboard == 1) letters = letters.ToUpperInvariant();
            return new[] { Device == null && loginName == null ? "Next" : "Sign in", "Space", "Delete", "Clear", keyboard == 0 ? "ABC" : "abc", "#+=" }
                .Concat(letters.Select(c => c.ToString())).ToArray();
        }
    }

    async Task Type(string key)
    {
        if (!signing && await SearchNavigation(key)) return;
        var keys = Keys;
        var width = pin ? 3 : 6;
        if (key == "Back")
        {
            if (signing && Device == null)
            {
                if (loginName == null) ShowSignIn();
                else { OpenKeyboard(true); entry = loginName; loginName = null; }
                return;
            }
            entry = "";
            StopPairing();
            Page = signing ? Screen.Profiles : Screen.Browse;
            top = !signing;
            signing = pin = false;
            return;
        }
        if (key == "Left" || key == "Right" || key == "Up" || key == "Down")
        {
            var delta = key == "Up" ? -width : key == "Down" ? width : key == "Left" ? -1 : 1;
            if ((key == "Left" && keyIndex % width == 0) || (key == "Right" && keyIndex % width == width-1)) return;
            if (key == "Up" && keyIndex < width) return;
            keyIndex = Bound(keyIndex + delta, keys.Length);
            return;
        }
        var value = key == "OK" ? keys[keyIndex] : key;
        if (value == "Search" || value == "Next" || value == "Sign in" || value == "Play")
        {
            if (pin) { /* The fourth digit submits a PIN. */ }
            else if (signing && Device == null && loginName == null)
            {
                if (entry.Trim().Length == 0) { Notify("Enter your email"); return; }
                loginName = entry.Trim();
                OpenKeyboard(true);
            }
            else if (signing && Device == null) await Run(SignInByName);
            else if (signing) await Run(Login);
            else await ShowResults();
        }
        else if (value == "Back") { pin = signing = false; entry = ""; Page = Screen.Profiles; }
        else if (value == "Password") OpenKeyboard(true);
        else if (value == "Clear") entry = "";
        else if (value == "Delete") { if (entry.Length > 0) entry = entry.Substring(0, entry.Length - 1); }
        else if (value == "ABC" || value == "abc" || value == "#+=") keyboard = value == "ABC" ? 1 : value == "abc" ? 0 : 2;
        else if (entry.Length < (signing ? 256 : 128) && (value == "Space" || value.Length == 1) && (!pin || char.IsDigit(value[0])))
            entry += value == "Space" ? " " : value;
        if (pin && entry.Length == 4) await Run(Login);
        if (!signing && Page == Screen.Keyboard && entry.Trim() != pendingText) QueueSearch();
    }

    // Password or phone signs this TV in to a profile once. After that the profile opens directly,
    // or behind its 4-digit PIN when it has one. The PIN is checked by the server every time.
    async Task Login(CancellationToken ct)
    {
        var profileId = (string)profiles[profile]["_id"];
        if (pin)
        {
            var check = await api.Write("profiles:signInWithPin", new { profileId, pin = entry, deviceToken = Device });
            ct.ThrowIfCancellationRequested();
            entry = "";
            if ((bool?)check["ok"] != true) { Notify((string)check["message"] ?? "Wrong PIN. Try again."); return; }
            string fresh = (string)check["token"];
            if (tokens.TryGetValue(profileId, out var kept))
            {
                // The saved sign-in carries on (Home was prepared with it); the one the PIN check made isn't needed.
                _ = api.Write("profiles:signOut", new { token = fresh });
                fresh = kept;
            }
            Enter(profileId, fresh);
            return;
        }
        var user = await api.Write("profiles:signIn", new { profileId, password = entry, deviceToken = Device, label = "Samsung TV" });
        ct.ThrowIfCancellationRequested();
        entry = "";
        if ((bool?)user["ok"] != true) { Notify("Check your password"); return; }
        Trusted(user);
        Enter(profileId, (string)user["token"]);
    }

    void Trusted(JToken user)
    {
        if ((string)user["deviceToken"] == null) return;
        Device = (string)user["deviceToken"];
        Remember("trusted", Device);
    }

    async Task ChooseProfile()
    {
        if (profiles.Count == 0) { await Load(); return; }
        if (profile == profiles.Count) { SignOutTv(); return; }
        chosen = true;
        var who = profiles[profile];
        string id = (string)who["_id"];
        bool hasPin = (bool?)who["hasPin"] == true;
        tokens.TryGetValue(id, out var token);
        if (who["sharedViewer"] != null || (Device != null && !hasPin && ((bool?)who["managed"] == true || (bool?)who["oneTap"] == true)))
        {
            if (token != null) Enter(id, token);
            else if (Device == null) Notify("Sign in to a personal profile first");
            else { entry = ""; pin = false; await Run(Login); }
        }
        else if (hasPin && Device != null) OpenPin();
        else if (hasPin || token == null) OpenKeyboard(true);
        else Enter(id, token);
    }

    void SwitchTab(int next)
    {
        tab = next;
        rail = false;
        if (tab == 1 && query == "" && entry == "" && tabs[1].Count == 0) Suggestions();
    }

    async Task Browse(string key)
    {
        if (key == "Home" || (top && nav == 0 && key == "OK"))
        {
            var now = clock.ElapsedMilliseconds;
            presses = now - lastHome <= 650 ? presses + 1 : 1;
            lastHome = now;
            if (presses == 3) { presses = 0; Notify("nigga"); }
            tab = nav = 0; Row = 0; featured = true; heroAction = 0;
            top = true;
            return;
        }
        presses = 0;
        if (top)
        {
            if (key == "Back") { if (nav == 0) Exit(); else { nav = 0; SwitchTab(0); } }
            if (key == "Left" || key == "Right")
            {
                // The menu follows the remote: moving onto a place opens it, with no OK needed.
                nav = navOrder[Bound(Array.IndexOf(navOrder,nav) + (key == "Left" ? -1 : 1),navOrder.Length)];
                if (nav != 3) SwitchTab(nav);
            }
            if (key != "OK" && key != "Down") return;
            if (nav == 3) { if (key == "OK") { Leave(); await Load(); } }
            else if (nav == 1) OpenKeyboard(false);
            else top = Current == null && !(tab == 0 && hero != null);
            return;
        }
        if (tab == 1) { if (Current == null) { top = true; nav = 1; } else await ResultNavigation(key); return; }
        if (tab == 2) { LibraryKey(key); return; }
        if (featured)
        {
            if (hero == null) { if (key == "Up" || key == "Back") top = true; else if (Current != null) featured = false; return; }
            if (key == "Up" || key == "Back") top = true;
            else if (key == "Down") { if (Current != null) featured = false; }
            else if (key == "Left" || key == "Right") heroAction = key == "Right" ? 1 : 0;
            else if (key == "Play" || (key == "OK" && heroAction == 0)) await OpenTitle(hero, true);
            else if (key == "OK") await OpenTitle(hero, false);
            return;
        }
        var shelf = Current;
        if (shelf == null) { featured = true; return; }
        switch (key)
        {
            case "Left": if (shelf.Column == 0) top = true; else shelf.Column--; break;
            case "Right": shelf.Column = Bound(shelf.Column + 1, shelf.Items.Length); break;
            case "Forward": shelf.Column = Bound(shelf.Column + 5, shelf.Items.Length); break;
            case "Rewind": shelf.Column = Bound(shelf.Column - 5, shelf.Items.Length); break;
            case "Up": if (Row > 0) Row--; else featured = true; break;
            case "Down": Row = Bound(Row + 1, Shelves.Count); break;
            case "Back": if (shelf.Column != 0) shelf.Column = 0; else { Row = 0; featured = true; } break;
            case "OK": case "Play": await OpenTitle(Selected, key == "Play" || shelf.Name == "Continue watching"); break;
        }
    }
}
