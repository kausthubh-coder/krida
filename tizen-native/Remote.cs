using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    JObject title, media;
    JToken[] episodes = Array.Empty<JToken>(), sources = Array.Empty<JToken>();
    JToken history;
    int action, episodeIndex, sourceIndex, transport;
    int? playingIndex, pickIndex;
    bool seasons, sourcePlaying, titleLoading, sourcesLoading, tracks, settings;
    int settingIndex;
    // What already skipped itself in this episode, when the countdown to the next one ends, and whose credits to leave alone.
    string autoSkipped, creditsKept;
    long nextAt;
    IDecoder picture;
    int? captionSize;
    bool? fill;
    int[] Seasons => episodes.Select(ep => (int)ep["season"]).Distinct().ToArray();
    double resume;
    long controlsUntil, lastSave;
    bool saving;
    string opening;
    readonly string[][] trackLists = { Array.Empty<string>(), Array.Empty<string>() };
    readonly int[] trackIndex = new int[2], trackActive = new int[2];
    int trackColumn;
    CancellationTokenSource titleRequest;
    Task titleReady = Task.CompletedTask, closing = Task.CompletedTask;
    public Task TitleReady => titleReady;
    public Task SourcesReady { get; private set; } = Task.CompletedTask;
    public Task Closed => closing;
    readonly Dictionary<string,JObject> seriesMeta = new Dictionary<string,JObject>();
    string[] TitleActions => (string)title["type"] == "series" ? new[] { "play","episodes","list","rate","sources" }
        : new[] { "play","list","rate","sources" };
    bool HasNext => episodeIndex + 1 < episodes.Length;
    Timeline Time => player.Time;

    /// What this profile looked for, which its picks learn from. Nothing waits for it, and nothing shows if it fails.
    async void Note(object what)
    {
        try { await api.Write("interests:note", what); }
        catch (Exception) { /* Only a missing hint. */ }
    }

    /// Opens a title's page at once from what the card already knows. Its history, score and
    /// episodes fill in behind it; Play waits for them only when it needs them.
    async Task OpenTitle(JToken item, bool play)
    {
        if (item == null) return;
        titleRequest?.Cancel();
        titleRequest?.Dispose();
        titleRequest = new CancellationTokenSource();
        title = (JObject)item.DeepClone();
        episodes = sources = Array.Empty<JToken>();
        history = null;
        seasons = false;
        action = 0;
        episodeIndex = 0;
        media = Api.Media(title);
        resumes.TryGetValue(Api.Id(title), out var p);
        bool midway = p != null && (bool?)p["finished"] != true && (string)p["media"]?["videoId"] == (string)media["videoId"];
        resume = midway ? (double)p["position"] : 0;
        Page = Screen.Title;
        titleLoading = true;
        titleReady = LoadTitle(title, titleRequest.Token);
        Note(new { opened = new { id = Api.Id(title), type = (string)title["type"], name = (string)title["name"] } });
        // Carrying on where you stopped needs nothing more than the card.
        if (play) await Play(null, !midway);
    }

    async Task<JObject> Series(JObject t, CancellationToken ct)
    {
        string id = Api.Id(t);
        if (seriesMeta.TryGetValue(id, out var known)) return known;
        var meta = await api.Meta(t, ct);
        if (meta?["videos"] == null) throw new InvalidOperationException("No episodes for " + id);
        if (seriesMeta.Count >= 6) seriesMeta.Remove(seriesMeta.Keys.First());
        return seriesMeta[id] = meta;
    }

    async Task LoadTitle(JObject t, CancellationToken ct)
    {
        string imdbId = Api.Id(t);
        bool series = (string)t["type"] == "series";
        var progress = api.Call("progress:forTitle", new { imdbId }, "query", ct);
        var score = api.Call("ratings:details", new { id = imdbId }, "query", ct);
        var meta = series ? Series(t, ct) : null;
        try
        {
            var read = await progress;
            if (title != t) return;
            history = read;
            if (!series && player.Room == null && !busy) ChooseEpisode(0);
            Redraw();
        }
        catch (Exception) { if (title == t) history = new JArray(); }
        try
        {
            var mine = (await score)["rating"];
            if (title != t) return;
            if (mine?.Type == JTokenType.Integer || mine?.Type == JTokenType.Float) t["mine"] = (int)mine;
            Redraw();
        }
        catch (Exception) { }
        if (series)
            try
            {
                var found = await meta;
                if (title != t) return;
                foreach (var k in new[] { "description", "genres", "cast", "director", "imdbRating", "runtime", "logo", "background" })
                    if (found[k] != null && t[k] == null) t[k] = found[k];
                episodes = ArrayOf(found["videos"]).Where(v => (int?)v["season"] > 0 && v["episode"] != null &&
                    v["id"] != null && (!DateTime.TryParse((string)v["released"], out var date) || date <= DateTime.UtcNow))
                    .OrderBy(v => (int)v["season"]).ThenBy(v => (int)v["episode"]).ToArray();
                if (episodes.Length > 0)
                {
                    if (player.Room != null || busy)
                        // Already playing from the card: only find where that episode sits in the list.
                        episodeIndex = Math.Max(0, Array.FindIndex(episodes, ep => (string)ep["id"] == (string)media["videoId"]));
                    else
                    {
                        var last = history?.First;
                        var index = Array.FindIndex(episodes, ep => (string)ep["id"] == (string)last?["videoId"]);
                        if (index >= 0 && (bool?)last?["finished"] == true) index++;
                        ChooseEpisode(Bound(index, episodes.Length));
                    }
                }
            }
            catch (Exception) when (ct.IsCancellationRequested) { return; }
            catch (Exception ex) { if (title == t) { Fail(ex); Notify("Couldn’t load the episodes"); } }
        if (title != t) return;
        titleLoading = false;
        Redraw();
    }

    void ChooseEpisode(int index)
    {
        episodeIndex = index;
        media = Api.Media(title, episodes.Length == 0 ? null : episodes[index]);
        var row = history?.FirstOrDefault(h => (string)h["videoId"] == (string)media["videoId"]);
        resume = (bool?)row?["finished"] == false ? (double)row["position"] : 0;
    }

    Task Play(JToken source = null, bool wait = true) => Run(async ct => {
        opening = "Getting ready";
        Redraw();
        await closing;
        if (wait) await titleReady;
        ct.ThrowIfCancellationRequested();
        if ((string)title["type"] == "series" && episodes.Length == 0 && wait) { Notify("No released episodes"); return; }
        await Start(source, ct);
    });

    async Task Start(JToken source, CancellationToken ct)
    {
        long began = clock.ElapsedMilliseconds;
        opening = source == null ? "Finding the best copy" : "Opening this copy";
        Redraw();
        try { await player.Start(media, resume, source, ct, step => { if (opening != null) { opening = step; Redraw(); } }); }
        catch (Exception) when (!ct.IsCancellationRequested && player.Error != null)
        {
            string why = player.Error;
            await ClosePlayer();
            opening = null;
            Notify(why);
            return;
        }
        ct.ThrowIfCancellationRequested();
        playingIndex = (int?)source?["index"];
        OpenFrames(Frames?.Invoke((long?)player.Stream?["size"] ?? 0));
        Page = Screen.Video;
        transport = -1;
        NewVideo();
        tracks = settings = false;
        autoSkipped = creditsKept = null;
        nextAt = 0;
        opening = null;
        if (FillOn) try { picture.Fill(true); } catch (Exception ex) { Fail(ex); }
        lastSave = clock.ElapsedMilliseconds;
        controlsUntil = lastSave + 3000;
        Log("native-perf", "Play", $"{lastSave-began} ms, {player.Mode}, {player.Tracks?.Format}{Heard()}");
    }

    async Task ClosePlayer()
    {
        CloseFrames();
        try { await player.Close(); } catch { Notify("Couldn’t close the room"); }
    }

    /// Leaves the picture at once. The position is saved and the room closed behind the title page.
    void ExitPlayer(bool completed)
    {
        EndShare();
        takeRequest = null;
        resume = completed ? 0 : Time.Position;
        if (Time.Playing && !Time.Active) Time.Toggle();
        Page = Screen.Title;
        action = 0;
        transport = -1;
        tracks = false;
        var t = title;
        closing = Finish();
        async Task Finish()
        {
            try { await player.Save(true); } catch { Notify("Progress didn’t sync"); }
            await ClosePlayer();
            Resync();
            if (title == t && titleRequest != null && player.Room == null && !busy)
                titleReady = LoadTitle(t, titleRequest.Token);
        }
    }

    async Task OpenSources()
    {
        bool live = Page == Screen.Video;
        if (live)
        {
            sourcePlaying = Time.Playing;
            if (sourcePlaying) Time.Toggle();
            resume = Time.Position;
            transport = -1;
        }
        Page = Screen.Sources;
        sources = Array.Empty<JToken>();
        sourceIndex = 0;
        sourcesLoading = true;
        var m = media;
        Redraw();
        try
        {
            if (!live) await titleReady;
            m = media;
            var ranked = await api.Sources(m, titleRequest?.Token ?? default);
            if (media != m || Page != Screen.Sources) return;
            pickIndex = (int?)ranked["pick"];
            if (playingIndex == null && live) playingIndex = pickIndex;
            sources = ArrayOf(ranked["options"]).Where(s => (bool?)s["unavailable"] != true &&
                (bool?)s["uncached"] != true && (bool?)s["dvOnly"] != true && s["mismatch"] == null)
                .OrderByDescending(s => (int?)s["index"] == pickIndex).ThenByDescending(s => (double?)s["score"]).ToArray();
            sourceIndex = live ? Math.Max(0, Array.FindIndex(sources, s => (int?)s["index"] == playingIndex)) : 0;
        }
        catch (Exception) when (media != m || Page != Screen.Sources) { return; }
        catch (Exception ex) { Fail(ex); Notify("Couldn’t load the copies. Try again."); }
        finally { if (media == m) { sourcesLoading = false; Redraw(); } }
    }

    async Task TitleKey(string key)
    {
        if (key == "Back")
        {
            if (Page == Screen.Sources && player.Room != null) ReturnToPicture();
            else if (seasons && Page == Screen.Episodes) seasons = false;
            else if (Page == Screen.Title) { Page = Screen.Browse; titleRequest?.Cancel(); }
            else Page = Screen.Title;
            return;
        }
        var dir = key == "Up" ? -1 : key == "Down" ? 1 : key == "Forward" ? 6 : key == "Rewind" ? -6 : 0;
        bool select = key == "OK" || key == "Play";
        if (Page == Screen.Sources)
        {
            if (sources.Length == 0) return;
            sourceIndex = Bound(sourceIndex + dir, sources.Length);
            if (!select) return;
            var source = sources[sourceIndex];
            if (player.Room != null && (int?)source["index"] == playingIndex) { ReturnToPicture(); return; }
            await Run(async ct => {
                opening = "Opening this copy";
                if (player.Room != null)
                {
                    try { await player.Save(true); } catch { Notify("Progress didn’t sync"); }
                    await ClosePlayer();
                    ct.ThrowIfCancellationRequested();
                }
                await closing;
                await Start(source,ct);
            });
            return;
        }
        if (Page == Screen.Episodes)
        {
            if (episodes.Length == 0) return;
            if (key == "Left") { seasons = true; return; }
            var season = (int)episodes[episodeIndex]["season"];
            int next = Bound(episodeIndex + dir, episodes.Length);
            if (seasons)
            {
                if (key == "Right" || key == "OK") { seasons = false; return; }
                var list = Seasons;
                int target = list[Bound(Array.IndexOf(list,season)+Math.Sign(dir),list.Length)];
                next = Array.FindIndex(episodes, ep => (int)ep["season"] == target);
            }
            if (next != episodeIndex) ChooseEpisode(next);
            if (select) { Page = Screen.Title; action = 0; await Play(); }
            return;
        }
        var actions = TitleActions;
        if (key == "Left" || key == "Right") action = Bound(action + (key == "Left" ? -1 : 1), actions.Length);
        if (key == "Play") { await Play(); return; }
        if (key != "OK") return;
        switch (actions[Bound(action, actions.Length)])
        {
            case "play": await Play(); break;
            case "episodes": Page = Screen.Episodes; seasons = false; break;
            case "sources": SourcesReady = OpenSources(); break;
            case "rate": OpenRating(title); break;
            case "list":
                var imdbId = Api.Id(media);
                bool keep = !saved.Contains(imdbId);
                var item = new JObject();
                foreach (var k in new[] { "imdbId", "type", "name", "poster", "year" })
                    if (media[k] != null) item[k] = media[k];
                // The button changes at once; the Library catches up behind it.
                if (keep) saved.Add(imdbId); else saved.Remove(imdbId);
                Redraw();
                try { await api.Write("library:toggle", new { item, saved = keep }); Resync(); }
                catch (Exception ex)
                {
                    if (keep) saved.Remove(imdbId); else saved.Add(imdbId);
                    Fail(ex);
                    Notify("Couldn’t change Plan to watch. Try again.");
                }
                break;
        }
    }

    JToken Segment(string name)
    {
        var segment = player.Stream?[name];
        return segment is JObject && Time.Position >= (double)segment["start"] && Time.Position < (double)segment["end"] ? segment : null;
    }
    JToken Skip => Segment("intro") ?? Segment("recap");
    bool NextPrompt => HasNext && (Segment("outro") != null || Time.Duration > 0 && Time.Duration - Time.Position <= 20);

    /// A profile setting that is on unless it was turned off, as on the site.
    bool Auto(string key) => (bool?)home.Prefs[key] != false;
    async void SetAuto(string key, bool on)
    {
        bool was = Auto(key);
        home.Prefs[key] = on;
        if (activeId != null) disk.Write("home-" + activeId, home.Pack());
        try { await api.Write("profiles:update", new JObject { ["prefsPatch"] = new JObject { [key] = on } }); }
        catch (Exception ex)
        {
            home.Prefs[key] = was;
            Fail(ex);
            Notify("Couldn’t save that setting. Try again.");
        }
    }
    // These two belong to the TV, not the profile: they're about this screen and this sofa.
    int CaptionSize => captionSize ??= int.TryParse(Recall?.Invoke("captions"), out int n) ? Bound(n,3) : 1;
    bool FillOn => fill ??= Recall?.Invoke("fill") == "1";

    /// The intro or recap under the playhead, when it should skip itself: its setting is on, it's long enough
    /// to be real, and it hasn't already skipped once (going back into it then leaves it alone).
    JToken SkipsItself(out string part)
    {
        part = Segment("intro") != null ? "skipIntro" : Segment("recap") != null ? "skipRecap" : null;
        var segment = Skip;
        if (part == null || !Auto(part) || autoSkipped == (string)media["videoId"] + part) return null;
        return (double)segment["end"] - (double)segment["start"] >= 5 ? segment : null;
    }

    async Task Automatic(long now)
    {
        if (!Time.Playing || tracks || settings || shareCode != null) { nextAt = 0; return; }
        var segment = SkipsItself(out string part);
        if (segment != null)
        {
            autoSkipped = (string)media["videoId"] + part;
            await Time.Jump((double)segment["end"]);
            Notify(part == "skipIntro" ? "Skipped the intro" : "Skipped the recap");
            return;
        }
        // At the credits the next episode counts itself in. Back stays for the credits.
        bool counting = HasNext && Segment("outro") != null && Auto("autoNext") && creditsKept != (string)media["videoId"];
        if (!counting) nextAt = 0;
        else if (nextAt == 0) nextAt = now + 10000;
        else if (now >= nextAt) { nextAt = 0; await NextOrLeave(true); }
    }

    public async Task FinishVideo()
    {
        if (Page != Screen.Video || busy) return;
        await NextOrLeave(true);
        Redraw();
    }

    async Task NextOrLeave(bool completed)
    {
        // An episode that ran to its end moves on only if the profile wants that. Asking for the next one always does.
        bool next = HasNext && (!completed || Auto("autoNext"));
        int index = episodeIndex + 1;
        ExitPlayer(completed);
        if (next) { ChooseEpisode(index); await Play(null, false); }
        // A film that just ended is the moment its score is freshest.
        else if (completed && Score(title) == null) OpenRating(title);
    }

    void ReturnToPicture()
    {
        Page = Screen.Video;
        if (sourcePlaying && !Time.Playing && !suspended) Time.Toggle();
        transport = -1;
        controlsUntil = clock.ElapsedMilliseconds + 3000;
    }

    // ---- Languages. A film starts in the profile's languages from Settings on the site, as the site's player
    // does: the audio track in that language, and subtitles on when the profile asks for them and the file carries
    // them. What is chosen on this TV for a title is kept for that title, so its next episode starts the same way.
    JObject keptTracks;
    string keptFor;
    JObject KeptTracks()
    {
        if (keptFor != activeId) { keptFor = activeId; keptTracks = disk.Read("tracks-" + activeId) as JObject ?? new JObject(); }
        return keptTracks;
    }
    static string Tongue(string code) =>
        code != null && Tongues.TryGetValue(code.Trim().ToLowerInvariant(),out var name) && name != "Unknown" ? name : null;
    static int TrackIn(string[] codes, string tongue) => tongue == null ? -1 : Array.FindIndex(codes, c => Tongue(c) == tongue);
    string Spoken(bool subtitle)
    {
        var codes = player.Tracks.Languages(subtitle);
        int now = player.Tracks.Selected(subtitle);
        return now < 0 || now >= codes.Length ? null : Tongue(codes[now]);
    }

    void ChooseTracks()
    {
        try
        {
            var t = player.Tracks;
            if (t == null || title == null) return;
            var kept = KeptTracks()[Api.Id(title)] as JObject;
            string[] audio = t.Languages(false), subs = t.Languages(true);
            int a = TrackIn(audio, (string)kept?["audio"] ?? Tongue((string)home.Prefs["audioLang"]));
            if (a >= 0 && a != t.Selected(false)) t.Select(false,a);
            int s = TrackIn(subs, kept != null ? (string)kept["subs"] : Tongue((string)home.Prefs["subLang"]));
            if (subs.Length > 0 && s != t.Selected(true)) t.Select(true,s);
        }
        // A film in the file's own language is better than no film.
        catch (Exception ex) { Fail(ex); }
    }

    void KeepTracks()
    {
        try
        {
            string id = Api.Id(title);
            var all = KeptTracks();
            all.Remove(id);
            all[id] = new JObject { ["audio"] = Spoken(false), ["subs"] = Spoken(true) };
            // The titles chosen for most recently are the ones kept.
            while (all.Count > 60) all.Remove(all.Properties().First().Name);
            if (activeId != null) disk.Write("tracks-" + activeId, all);
        }
        catch (Exception ex) { Fail(ex); }
    }

    // For the log: which track a TV picked can't be seen from anywhere else.
    string Heard()
    {
        try
        {
            if (player.Tracks == null) return null;
            return $", audio {Spoken(false) ?? "the file’s own"} of {player.Tracks.Languages(false).Length}, " +
                $"subtitles {Spoken(true) ?? "off"} of {player.Tracks.Languages(true).Length}";
        }
        catch (Exception) { return null; }
    }

    void OpenTracks()
    {
        var audio = player.Tracks?.Languages(false) ?? Array.Empty<string>();
        var subs = player.Tracks?.Languages(true) ?? Array.Empty<string>();
        if (audio.Length == 0 && subs.Length == 0) { Notify("This file has no other audio or subtitles"); return; }
        trackLists[0] = Named(audio);
        trackLists[1] = subs.Length == 0 ? Array.Empty<string>() : new[] { "Off" }.Concat(Named(subs)).ToArray();
        trackActive[0] = trackIndex[0] = Bound(player.Tracks.Selected(false), Math.Max(1,audio.Length));
        trackActive[1] = trackIndex[1] = Bound(player.Tracks.Selected(true) + 1, Math.Max(1,trackLists[1].Length));
        trackColumn = trackLists[1].Length > 0 ? 1 : 0;
        tracks = true;
    }

    void TrackKey(string key)
    {
        int c = trackColumn;
        if (key == "Back") { tracks = false; transport = -1; controlsUntil = clock.ElapsedMilliseconds + 3000; }
        else if (key == "Left" && trackLists[0].Length > 0) trackColumn = 0;
        else if (key == "Right" && trackLists[1].Length > 0) trackColumn = 1;
        else if (key == "Up" || key == "Down") trackIndex[c] = Bound(trackIndex[c] + (key == "Up" ? -1 : 1), trackLists[c].Length);
        else if (key == "OK" && trackLists[c].Length > 0)
        {
            // Applied straight away, with the panel left open to hear or read the change.
            player.Tracks.Select(c == 1, trackIndex[c] - c);
            trackActive[c] = trackIndex[c];
            KeepTracks();
        }
    }

    static string OnOff(bool on) => on ? "On" : "Off";
    /// What can be changed while watching, each with what it is set to now.
    (string id, string name, string value)[] SettingRows => new[] {
        ("source","Source",Join(player.Tracks?.Format,player.Mode)),
        ("size","Subtitle size",new[] { "Small","Medium","Large" }[CaptionSize]),
        ("skipIntro","Skip intros",OnOff(Auto("skipIntro"))),
        ("skipRecap","Skip recaps",OnOff(Auto("skipRecap"))),
        ("autoNext","Play next episode",OnOff(Auto("autoNext"))),
        ("fill","Picture",FillOn ? "Fill the screen" : "Fit"),
        ("restart","Start from the beginning",""),
        ("share", guestAllowed ? "Remove guest" : "Share remote", guestAllowed ? guestName : "")
    };

    async Task SettingsKey(string key)
    {
        var rows = SettingRows;
        if (key == "Back") { settings = false; transport = -1; controlsUntil = clock.ElapsedMilliseconds + 3000; }
        else if (key == "Up" || key == "Down") settingIndex = Bound(settingIndex + (key == "Up" ? -1 : 1), rows.Length);
        else if (key == "OK" || key == "Left" || key == "Right")
        {
            string id = rows[settingIndex].id;
            if (id == "share")
            {
                if (key == "OK") await ShareKey(guestAllowed ? "remove" : "invite");
                return;
            }
            if (id == "source" || id == "restart")
            {
                if (key != "OK") return;
                settings = false;
                transport = -1;
                if (id == "source") SourcesReady = OpenSources();
                else await Time.Jump(0);
            }
            else if (id == "size")
            {
                captionSize = (CaptionSize + (key == "Left" ? 2 : 1)) % 3;
                Remember?.Invoke("captions", captionSize.ToString());
            }
            else if (id == "fill")
            {
                bool on = !FillOn;
                try
                {
                    picture.Fill(on);
                    fill = on;
                    Remember?.Invoke("fill", on ? "1" : null);
                }
                catch (Exception ex) { Fail(ex); Notify("This TV can’t change the picture for this copy"); }
            }
            else SetAuto(id, !Auto(id));
        }
    }

    async Task Video(string key)
    {
        long now = clock.ElapsedMilliseconds;
        controlsUntil = now + 3000;
        if (Time.Committing) return;
        if (tracks) { TrackKey(key); return; }
        if (settings) { await SettingsKey(key); return; }
        var buttons = PlayerButtons;
        if (!Time.Active && transport >= 0 && (key == "Left" || key == "Right"))
        {
            transport = Bound(transport + (key == "Left" ? -1 : 1), buttons.Length);
            return;
        }
        if (key == "Left" || key == "Right" || key == "Forward" || key == "Rewind")
        {
            // Left and Right on the picture always scrub. Nothing has to be selected first.
            transport = -1;
            int sign = key == "Left" || key == "Rewind" ? -1 : 1;
            var seek = Time.Move(sign, now, key == "Forward" || key == "Rewind");
            Sample(sign);
            Redraw();
            await seek;
            Sample();
        }
        else if (Time.Active)
        {
            if (key == "OK" || key == "Play" || key == "Back")
            {
                ReportFrames();
                await Time.Finish(key != "Back");
            }
        }
        else if (key == "Back" && transport != -1) transport = -1;
        else if (key == "Back" && nextAt > 0) { creditsKept = (string)media["videoId"]; nextAt = 0; Notify("Staying for the credits"); }
        else if (key == "Back") ExitPlayer(false);
        else if (key == "Down") transport = Math.Max(0, transport);
        else if (key == "Up") transport = -1;
        else if (key == "OK" && transport >= 0)
        {
            string name = buttons[Bound(transport, buttons.Length)].name;
            if (name == "Settings") { settings = true; settingIndex = 0; }
            else if (name == "Next episode") await NextOrLeave(false);
            else OpenTracks();
        }
        else if (key == "OK" && NextPrompt) await NextOrLeave(false);
        else if (key == "OK" && Skip != null) await Time.Jump((double)Skip["end"]);
        else if (key == "OK" || key == "Play" || (key == "Pause" && Time.Playing) || (key == "Start" && !Time.Playing))
        {
            Time.Toggle();
            transport = -1;
            Redraw();
            if (!Time.Playing)
            {
                if (!suspended) Sample(prime:true);
                await player.Save(true);
            }
        }
    }

    public async Task Key(string key)
    {
        var from = Page;
        string said = message;
        try
        {
            if (shareCode != null)
            {
                if (key == "Back") await ShareKey("remove");
                else if (key == "OK" && guestName != null) await ShareKey("approve");
                return;
            }
            if (rateItem != null) { await RatingKey(key); return; }
            if (busy)
            {
                if (key == "Back" && Page != Screen.Video)
                {
                    Cancel();
                    if (player.Room != null) await ClosePlayer();
                }
                return;
            }
            if (key == "Start" && Page != Screen.Video) key = "Play";
            switch (Page)
            {
                case Screen.SignIn: SignInKey(key); break;
                case Screen.Profiles:
                    if (key == "Back") Exit();
                    if (key == "Left" || key == "Right" || key == "Up" || key == "Down")
                    {
                        int count = profiles.Count + 1;
                        int next = Bound(profile + (key == "Right" || key == "Down" ? 1 : -1), count);
                        if (next != profile) { profile = next; chosen = true; reel = 0; Warm(); }
                    }
                    if (key == "OK") await ChooseProfile();
                    break;
                case Screen.Keyboard: await Type(key); break;
                case Screen.Browse: await Browse(key); break;
                case Screen.Video: await Video(key); break;
                default: await TitleKey(key); break;
            }
        }
        catch (Exception ex)
        {
            Fail(ex);
            Notify("That didn’t work. Try again.");
        }
        finally
        {
            // A note belongs to the screen it appeared on: it doesn't follow you to the next one.
            if (Page != from && message == said) message = null;
            Redraw();
        }
    }

    public async Task Tick()
    {
        var now = clock.ElapsedMilliseconds;
        PhoneTick(now);
        if (message != null && now > dismiss) { message = null; Redraw(); }
        if (titlesDirty && now - titlesSaved > 6000) SaveTitles(now);
        if (PairingScreen && !busy && !suspended) await PollPairing(now);
        // Anything showing loading dots steps with the clock.
        if (waiting || busy || opening != null || sourcesLoading || titleLoading && Page != Screen.Video || search != null ||
            (Page == Screen.Browse && !home.Loaded)) Redraw();
        // A picture that failed is asked for again, and the ones ahead of the marker are fetched once it rests.
        if (Page == Screen.Video && Time.Active)
        {
            Sample();
            if (flying.Count > 0) Redraw();
        }
        if (Page != Screen.Video || busy || Time.Active) return;
        await Automatic(now);
        if (Page != Screen.Video || busy) return;
        Redraw();
        if (saving || now - lastSave < 20000) return;
        lastSave = now;
        saving = true;
        try { await player.Save(false); } catch { Notify("Couldn’t sync progress"); }
        finally { saving = false; }
    }

    public Task Initialize() => Load();

    public async Task DecoderError()
    {
        if (Page != Screen.Video && !(Page == Screen.Sources && player.Room != null)) return;
        Log("native-error", "Decoder stopped", Join(player.Mode, player.Tracks?.Format, Stamp(Time.Position)));
        await ClosePlayer();
        Page = Screen.Title;
        action = Array.IndexOf(TitleActions, "sources");
        Notify("This copy stopped playing. Try another from Sources.");
    }

    public async Task Suspend()
    {
        suspended = true;
        DisconnectPhone();
        StopPairing();
        Redraw();
        if (Page == Screen.Video && Time.Active) await Key("Back");
        if (Page == Screen.Video && Time.Playing) await Key("Pause");
    }
}
