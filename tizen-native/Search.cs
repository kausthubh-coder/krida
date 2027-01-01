using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    static readonly string[] SearchKeys = "abcdefghijklmnopqrstuvwxyz1234567890".Select(c => c.ToString())
        .Concat(new[] { "Space","Delete" }).ToArray();
    int suggestion = -1, returnColumn;
    string pendingText = "", searchError;
    CancellationTokenSource search;
    public Task SearchReady { get; private set; } = Task.CompletedTask;
    static readonly string[] Genres = { "Comedy", "Action", "Thriller", "Animation", "Drama" };
    string[] Terms => entry.Trim() == "" ? Genres :
        (Current?.Items.Select(t => (string)t["name"]).Distinct().Take(5).ToArray() ?? Array.Empty<string>());

    void Suggestions()
    {
        var cards = tabs[0].Where(r => r.Name != "Continue watching").Take(8).SelectMany(r => r.Items.Take(4));
        Results("Recommended for you", cards.Concat(publicPicks));
    }

    void Results(string label, System.Collections.Generic.IEnumerable<JToken> items)
    {
        var shelf = new Shelf(label, items.GroupBy(Api.Id).Select(g => g.First()));
        tabs[1].Clear();
        rows[1] = 0;
        if (shelf.Items.Length > 0) tabs[1].Add(shelf);
        suggestion = -1;
    }

    void StopSearch()
    {
        search?.Cancel();
        search?.Dispose();
        search = null;
    }

    void QueueSearch(bool now = false)
    {
        StopSearch();
        searchError = null;
        pendingText = entry.Trim();
        if (pendingText == "")
        {
            query = "";
            Suggestions();
            return;
        }
        search = new CancellationTokenSource();
        SearchReady = Lookup(pendingText, now, search.Token);
    }

    async Task Lookup(string text, bool now, CancellationToken ct)
    {
        try
        {
            if (!now) await Task.Delay(240, ct);
            var data = await api.Catalog("search?q=" + Uri.EscapeDataString(text), ct);
            ct.ThrowIfCancellationRequested();
            query = text;
            Results("Results for “" + text + "”", ArrayOf(data["results"]).Concat(ArrayOf(data["anime"]))
                .Concat(ArrayOf((data["genre"] as JObject)?["results"])));
            if (tabs[1].Count == 0) searchError = "No matches. Try another title.";
        }
        catch (Exception) when (ct.IsCancellationRequested) { return; }
        catch (Exception) { searchError = "Search is offline. Press Play to retry."; }
        StopSearch();
        Redraw();
    }

    async Task ShowResults()
    {
        if (search == null && (searchError != null || query != entry.Trim())) QueueSearch(true);
        var current = SearchReady;
        await current;
        if (Page != Screen.Keyboard || signing || current != SearchReady || Current == null ||
            query != entry.Trim() || searchError != null) return;
        if (query != "") Note(new { searched = query });
        Page = Screen.Browse;
        suggestion = -1;
        top = false;
    }

    async Task<bool> SearchNavigation(string key)
    {
        if (key == "Back" || (key == "Up" && keyIndex >= 36 && suggestion < 0))
        {
            StopSearch();
            entry = pendingText = query;
            Page = Screen.Browse;
            top = true;
            return true;
        }
        if (key == "Right" && (keyIndex % 6 == 5 || keyIndex == 37 || suggestion >= 0))
        {
            await ShowResults();
            return true;
        }
        if (suggestion >= 0)
        {
            var terms = Terms;
            if (key == "Up") suggestion--;
            if (key == "Down") suggestion = Bound(suggestion + 1, terms.Length);
            if (key == "OK" && suggestion < terms.Length)
            {
                entry = terms[suggestion];
                suggestion = -1;
                QueueSearch(true);
                await ShowResults();
            }
            return true;
        }
        if (keyIndex >= 36)
        {
            if (key == "Down") keyIndex = (keyIndex-36)*3 + returnColumn%3;
            else if (key == "Left") keyIndex = 36;
            else if (key == "Right") keyIndex = 37;
            else return false;
            return true;
        }
        if (key == "Up" && keyIndex < 6)
        {
            returnColumn = keyIndex;
            keyIndex = 36 + keyIndex/3;
            return true;
        }
        if (key == "Down" && keyIndex >= 30)
        {
            if (Terms.Length > 0 && search == null) suggestion = 0;
            return true;
        }
        return false;
    }

    async Task ResultNavigation(string key)
    {
        var shelf = Current;
        int n = shelf.Column;
        if (key == "Back" || (key == "Left" && n % 4 == 0)) { Page = Screen.Keyboard; suggestion = -1; return; }
        if (key == "OK" || key == "Play") { await OpenTitle(Selected, key == "Play"); return; }
        if (key == "Up" && n < 4) { top = true; return; }
        var delta = key == "Left" ? -1 : key == "Right" ? 1 : key == "Up" ? -4 : key == "Down" ? 4 :
            key == "Forward" ? 8 : key == "Rewind" ? -8 : 0;
        shelf.Column = Bound(n + delta, shelf.Items.Length);
    }
}
