using System;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed class Api
{
    // Not readonly: the host test swaps in a slow connection to see what a weak Wi-Fi shows.
    internal static HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(35) };
    readonly string cloud, web, site;
    public string Token;
    public Api(string cloud = "https://marvelous-hare-564.convex.cloud", string web = "https://krida-tv.vercel.app",
        string site = "https://marvelous-hare-564.convex.site")
    {
        this.cloud = cloud;
        this.web = web;
        this.site = site;
    }

    public const string Build = "0.5.0";
    public string ShareUrl(string code) => web + "/remote?code=" + Uri.EscapeDataString(code);
    public Uri SyncUrl => new UriBuilder(cloud) {
        Scheme = cloud.StartsWith("https:") ? "wss" : "ws", Path = "/api/1.46.0/sync"
    }.Uri;
    int reports;
    readonly System.Collections.Generic.HashSet<string> reported = new System.Collections.Generic.HashSet<string>();

    /// What went wrong or how long something took on the TV, where `node scripts/logs.mjs` can read it.
    /// Capped per launch and sent once per message, so a loop can't flood the log.
    public async void Report(string kind, string message, string detail = null, string page = "tv")
    {
        if (reports >= 40 || !reported.Add(kind + ":" + message)) return;
        reports++;
        try { await Write("logs:report", new { kind, message, detail, page, platform = "tizen-native", build = Build }); }
        catch (Exception) { /* Reporting must never get in the way. */ }
    }

    public string PairUrl(string code) => web + "/tv-login?code=" + Uri.EscapeDataString(code);

    public Task<JToken> Call(string path, object args = null, string kind = "query", CancellationToken ct = default)
    {
        var data = args == null ? new JObject() : JObject.FromObject(args);
        foreach (var p in data.Properties().Where(p => p.Value.Type == JTokenType.Null).ToArray()) p.Remove();
        return Send(path, data, kind, ct);
    }

    /// A score, where null means "remove it" and so has to reach the server as null.
    public Task<JToken> Rate(JObject args) => Send("ratings:save", args, "mutation", default);

    async Task<JToken> Send(string path, JObject data, string kind, CancellationToken ct)
    {
        if (Token != null && data["token"] == null) data["token"] = Token;
        var body = JsonConvert.SerializeObject(new { path, format = "json", args = data });
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync(cloud + "/api/" + kind, content, ct);
        var result = JObject.Parse(await response.Content.ReadAsStringAsync());
        if ((string)result["status"] != "success") throw new InvalidOperationException(path + ": " + result["errorMessage"]);
        return result["value"];
    }

    public Task<JToken> Write(string path, object args = null) => Call(path, args, "mutation");
    public async Task<JObject> Catalog(string route, CancellationToken ct)
    {
        using var response = await Http.GetAsync(web + "/api/" + route, ct);
        response.EnsureSuccessStatusCode();
        return JObject.Parse(await response.Content.ReadAsStringAsync());
    }

    public async Task<byte[]> Read(string route, CancellationToken ct, bool session = true)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, web + "/api/" + route);
        if (session)
        {
            if (Token == null) throw new InvalidOperationException();
            request.Headers.Add("x-krida-backend", cloud);
            request.Headers.Add("x-krida-session", Token);
        }
        using var response = await Http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsByteArrayAsync();
    }

    public async Task<JToken> Data(string route, CancellationToken ct, bool session = true) =>
        JToken.Parse(Encoding.UTF8.GetString(await Read(route, ct, session)));

    public async Task<JObject> Meta(JToken item, CancellationToken ct)
    {
        var id = Id(item);
        var host = id.StartsWith("kitsu:") ? "anime-kitsu.strem.fun" : "v3-cinemeta.strem.io";
        using var response = await Http.GetAsync($"https://{host}/meta/{item["type"]}/{Uri.EscapeDataString(id)}.json", ct);
        return (JObject)JObject.Parse(await response.Content.ReadAsStringAsync())["meta"];
    }

    public static string Id(JToken item) => (string)(item["imdbId"] ?? item["id"]);
    public static JObject Media(JToken item, JToken episode = null)
    {
        var media = new JObject { ["imdbId"] = Id(item), ["videoId"] = episode?["id"] ?? item["videoId"] ?? Id(item) };
        foreach (var key in new[] { "type", "name", "poster", "background", "logo", "year" })
            if (item[key]?.Type == JTokenType.String) media[key] = item[key];
        var source = episode ?? item;
        foreach (var key in new[] { "season", "episode" })
            if (source[key] != null) media[key] = source[key];
        var title = episode?["title"] ?? item["episodeTitle"];
        if (title?.Type == JTokenType.String) media["episodeTitle"] = title;
        return media;
    }

    public Task<JToken> Sources(JObject m, CancellationToken ct) => Call("sources:listRanked", new {
        type = m["type"], videoId = m["videoId"], name = m["name"], season = m["season"],
        episode = m["episode"], screen = "hdr", avplay = true
    }, "action", ct);

    public async Task<string> Original(string streamId, CancellationToken ct)
    {
        var url = (string)await Call("desktop:fileLink", new { streamId }, "action", ct);
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return null;
        if (uri.IsLoopback && new Uri(cloud).IsLoopback) return url;
        if (uri.Scheme != "https" || uri.UserInfo != "" || !uri.IsDefaultPort) return null;
        return new[] { "tb-cdn.io", "torbox.app" }.Any(h => uri.Host == h || uri.Host.EndsWith("." + h, StringComparison.Ordinal)) ? url : null;
    }

    public string Converted(string streamId) =>
        $"{site}/hls/playlist.m3u8?s={Uri.EscapeDataString(streamId)}&a=0&t={Uri.EscapeDataString(Token)}";
}
