using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    static readonly int[] hues = { 251,194,35,153 };
    void Avatar(int index, int x, int y, int size, int radius, float alpha = 1, string key = null)
    {
        var p = profiles[index];
        string name = ((string)p["name"] ?? "").Trim();
        string letter = name.Length == 0 ? "?" : System.Globalization.StringInfo.GetNextTextElement(name).ToUpperInvariant();
        int hue = (int?)p["hue"] ?? 251;
        int color = Array.IndexOf(hues,hues.OrderBy(h => Math.Abs((h-hue+540)%360-180)).First());
        layers.Add(new Layer("asset","res:avatar"+color,x,y,size,size,0,alpha,radius,key:key));
        // One text size for every avatar, scaled to fit, so the letter grows with the picture.
        float scale = size/176f;
        Text(letter,x,y+(int)((size-132*scale)/2),176,88,alpha,true,"center",key:key == null ? null : key + ":letter",scale:scale);
    }

    void DrawProfiles()
    {
        var pick = PickerItem;
        if (pick != null)
        {
            Backdrop(pick,0,0,1920,1080,0,"picker:" + Api.Id(pick),true);
            Shade("left",0,0,1500,1080);
            Shade("bottom",0,620,1920,460,.8f);
            Text((string)pick["name"],1010,930,820,T.Title,1,true,"right");
            Text(string.Join("   ·   ",ArrayOf(Info(pick,"genres")).Take(3)),1010,982,820,T.Meta,T.Dim,false,"right");
        }
        Text("▶ krida",96,60,400,54,1,true);
        Text("Who’s watching?",98,150,700,T.Body,T.Dim);
        if (profiles.Count == 0)
        {
            if (busy || !loaded) Dots(100,330,14);
            else Text("Couldn’t reach Krida. Press OK to try again.",98,320,1100,T.Body);
            return;
        }
        int count = profiles.Count + 1;
        int start = Math.Max(0, Math.Min(profile-2,count-5));
        for (int i = start, y = 248; i < Math.Min(start+5,count); i++)
        {
            bool on = i == profile;
            if (i == profiles.Count)
            {
                Button("Sign out of this TV",98,y+26,60,on,key:"signout",size:T.Meta);
                break;
            }
            // The profile under the remote is bigger and brighter. Nothing else moves.
            int size = on ? 172 : 118, x = 184-size/2;
            var who = profiles[i];
            string id = (string)who["_id"];
            bool locked = (bool?)who["hasPin"] == true;
            Avatar(i,x,y,size,size/7,on ? 1 : .62f,"profile" + i);
            if (locked) Icon("LockSimple",x+size-34,y+size-34,26,key:"lock" + i);
            float scale = on ? 1 : .7f;
            bool oneTap = Device != null && ((bool?)who["managed"] == true || (bool?)who["oneTap"] == true);
            string note = locked ? "Locked with a PIN" : tokens.ContainsKey(id) || who["sharedViewer"] != null || oneTap ? null : "Sign in with your phone or password";
            int mid = y+size/2-(on && note != null ? 18 : 0);
            Text((string)who["name"],300,mid-(int)(69*scale/2),900,46,on ? 1 : .6f,true,key:"name" + i,scale:scale);
            if (on && note != null) Text(note,302,mid+34,900,T.Meta,T.Dim);
            y += size + 30;
        }
    }

    void DrawLogin()
    {
        if (Device == null)
        {
            bool nameStep = loginName == null;
            Text(nameStep ? "Enter your email" : "Enter your password",456,85,1008,T.Display,1,true,"center");
            Text(nameStep ? "You can also use your old profile name." : loginName,456,170,1008,T.Body,T.Dim,false,"center");
            Box(456,246,1008,78,T.Glass,true,T.Card);
            Text(nameStep ? entry : new string('•',Math.Min(entry.Length,36)),480,257,960,T.Heading,1,true,"center");
            if (busy) Dots(930,340);
            DrawKeys(456,388,168,82);
            return;
        }
        string name = (string)profiles[profile]["name"];
        if (pin)
        {
            // A profile's lock: just the four digits, in the middle of the screen.
            Avatar(profile,900,96,120,17);
            Text(name,460,236,1000,T.Heading,1,true,"center");
            Text("Enter your PIN",460,300,1000,T.Body,T.Dim,false,"center");
            for (int i = 0; i < 4; i++)
            {
                int x = 786+i*90;
                Box(x,372,78,78,i < entry.Length ? .26f : .12f,true,16);
                if (i < entry.Length) Box(x+29,401,20,20,1,true,10);
            }
            if (busy) Dots(930,462);
            var pad = Keys;
            for (int i = 0; i < pad.Length; i++)
                KeyCap(pad[i] == "Password" ? "Use password" : pad[i],726+i%3*160,500+i/3*104,148,92,keyIndex == i);
            return;
        }
        DrawPairing();
        Text("Or type your password",830,114,1010,T.Display,1,true,"center");
        Text(name,830,193,1010,T.Body,T.Dim,false,"center");
        Text(new string('•',Math.Min(entry.Length,36)),830,259,1010,40,1,true,"center");
        if (busy) Dots(1311,312);
        DrawKeys(834,350,168,82);
    }
    void KeyCap(string key,int x,int y,int w,int h,bool active)
    {
        Box(x,y,w,h,active ? 1 : .105f,true,10);
        if (key == "Space" || key == "Delete")
        {
            Icon(key == "Space" ? "Space" : "Backspace",x+(w-40)/2,y+(h-40)/2,40,active);
            return;
        }
        int size = key.Length == 1 ? 36 : key.Length > 8 ? 20 : w < 100 ? 21 : 26;
        Text(key,x,y+(h-size*3/2)/2,w,size,1,active || key.Length == 1,"center",active);
    }
    void DrawKeys(int x,int y,int width,int height)
    {
        var keys = Keys;
        if (!signing)
        {
            for (int i = 0; i < 2; i++)
                KeyCap(keys[36+i],x+i*3*width,y,3*width-5,height-5,keyIndex == 36+i && Page == Screen.Keyboard);
            y += height;
        }
        for (int i = 0; i < (signing ? keys.Length : 36); i++)
            KeyCap(keys[i],x+i%6*width,y+i/6*height,width-5,height-5,keyIndex == i && suggestion < 0 && Page == Screen.Keyboard);
    }

    // The menu: profile on the left, the three places in the middle.
    // The menu is keyed throughout: it is the same menu on Home, Search and the Library, so it stays put while
    // the screen under it changes.
    void Header()
    {
        int[] x = { 861, 645, 1077 };
        bool here = top && nav == 3;
        if (here) Box(88,28,74,74,1,true,17,"menu:me:on");
        if (activeId != null) Avatar(Math.Max(0,profiles.ToList().FindIndex(p => (string)p["_id"] == activeId)),96,36,58,10,key:"menu:me");
        Icon("CaretDown",170,54,23,key:"menu:caret");
        if (here) Text("Switch profile",210,44,390,T.Body,1,true,key:"menu:switch");
        bool menu = top && nav != 3;
        Box(x[menu ? nav : tab],32,198,66,menu ? 1 : .14f,true,33,"navpill",true);
        for (int i = 0; i < 3; i++)
        {
            bool on = menu && nav == i;
            int w = Wide(names[i],29) + (i == 1 ? 46 : 0), left = x[i] + (198-w)/2;
            if (i == 1) Icon("MagnifyingGlass",left,32+19,29,on,key:"menu:glass");
            Text(names[i],left + (i == 1 ? 46 : 0),32+11,198,29,on || tab == i ? 1 : .8f,true,"label",on,key:"menu:" + i);
        }
        Text("▶ krida",1520,35,303,39,1,true,"right",key:"menu:krida");
        if (busy) Dots(1440,60);
        ContentStart = layers.Count;
    }

    void DrawSearch()
    {
        Header();
        bool grid = Page == Screen.Browse && !top;
        Text(entry.Length == 0 ? "Search" : entry.Substring(Math.Max(0,entry.Length-26)),96,131,496,38,entry.Length == 0 ? T.Faint : 1,true);
        DrawKeys(96,217,81,66);
        var terms = Terms;
        for (int i = 0; i < terms.Length; i++)
        {
            bool active = !grid && !top && suggestion == i;
            int y = 699+61*i;
            if (active) Box(96,y,481,57,1,true,10);
            Text(terms[i],115,y+7,443,T.Body,active ? 1 : .88f,active,ink:active);
        }
        Text(searchError ?? Current?.Name ?? (search != null ? "Searching…" : "Recommended for you"),645,131,1000,T.Heading,1,true);
        if (search != null) Dots(1764,150);
        if (Current == null || searchError != null) return;
        int above = GridTop(Current,4,2);
        CardsStart = layers.Count;
        for (int i = Math.Max(0,above-1)*4; i < Math.Min((above+4)*4,Current.Items.Length); i++)
        {
            var item = Current.Items[i];
            int line = i/4-above;
            int x = 646+298*(i%4), y = 217+line*408;
            bool selected = grid && i == Current.Column;
            if (selected) { FocusStart = layers.Count; Ring(x,y,278,391,T.Card); }
            Poster(item,x,y,278,391,"result" + Api.Id(item),alpha:line < 0 ? 0 : 1);
            if (selected) FocusEnd = layers.Count;
        }
        CardsEnd = layers.Count;
    }

    // A row waiting below the one in use: its name and the tops of its posters.
    void Peek(int row, int y)
    {
        if (row >= Shelves.Count) return;
        var shelf = Shelves[row];
        Text(shelf.Name,T.Edge,y,1650,T.Title,.82f,true,key:"row" + row);
        int start = Math.Min(shelf.Column, Math.Max(0,shelf.Items.Length-6));
        for (int i = start; i < Math.Min(start+7,shelf.Items.Length); i++)
            Poster(shelf.Items[i],T.Edge+(i-start)*291,y+58,274,411,"card:" + row + ":" + Api.Id(shelf.Items[i]),shelf.Name == "Continue watching");
    }

    // Get the pictures the next presses will need before they're needed.
    void Prefetch()
    {
        var shelf = Current;
        if (shelf == null) return;
        // A held arrow can cover a screenful before the first download finishes. Keep a
        // rolling buffer of small posters even while deferring the heavier art.
        if (!featured)
            for (int i = shelf.Column+5; i < Math.Min(shelf.Column+13,shelf.Items.Length); i++)
                art.Warm(ArtUrl(shelf.Items[i],"poster"));
        if (racing) return;
        if (!featured)
            foreach (int step in new[] { 1,-1,2 })
            {
                int i = shelf.Column + step;
                if (i < 0 || i >= shelf.Items.Length) continue;
                art.Warm(ArtUrl(shelf.Items[i],"background"));
                art.Warm(ArtUrl(shelf.Items[i],"logo"));
            }
        for (int row = Row; row <= Row+2 && row < Shelves.Count; row++)
        {
            var next = Shelves[row];
            for (int i = next.Column; i < Math.Min(next.Column+7,next.Items.Length); i++) art.Warm(ArtUrl(next.Items[i],"poster"));
            if (row != Row && next.Items.Length > 0) art.Warm(ArtUrl(next.Items[next.Column],"background"));
        }
    }

    // Keep the featured picture ready above the first row for the return trip.
    void HeroArt(int dy, bool seen)
    {
        const int x = T.Edge, y = 129, w = 1728, h = 702;
        Backdrop(hero,x,y+dy,w,h,T.Panel,"hero:" + Api.Id(hero),true,seen,seen ? 1 : 0);
        if (!seen) return;
        Shade("left",x,y,1180,h,1,T.Panel);
        Shade("bottom",x,y+h/2,w,h/2,.92f,T.Panel);
    }

    // A row's wide picture, and separately its logo, so the frame can stack every picture under every logo.
    // One that isn't seen is still drawn, at no opacity: its view exists, so a press shows it at once.
    void WideArt(Shelf shelf, int row, int step, int dx, int dy, bool seen)
    {
        int i = shelf.Column+step;
        if (i < 0 || i >= shelf.Items.Length) return;
        var item = shelf.Items[i];
        Backdrop(item,T.Edge+dx,196+dy,864,486,14,"wide:" + row + ":" + Api.Id(item),trailer:seen,alpha:seen ? 1 : 0,under:seen);
    }
    void WideLogo(Shelf shelf, int row, int step, int dx, int dy, bool seen)
    {
        int i = shelf.Column+step;
        if (i < 0 || i >= shelf.Items.Length) return;
        var item = shelf.Items[i];
        Logo(item,T.Edge+30+dx,196+486-152+dy,340,118,36,"widelogo:" + row + ":" + Api.Id(item),alpha:seen ? 1 : 0);
    }

    void DrawHome()
    {
        Header();
        DrawRows();
        Prefetch();
    }

    void DrawRows()
    {
        // Park the adjacent wide pictures outside the active row.
        const int rise = 734;
        if (featured)
        {
            if (hero == null)
            {
                // First visit on this TV, before anything has arrived: the shape of the page, quietly.
                Box(T.Edge,129,1728,702,.06f,true,T.Panel,"hero:empty");
                Dots(160,760,14);
                if (Shelves.Count == 0)
                {
                    Box(T.Edge,872,300,30,.06f,true,8);
                    for (int i = 0; i < 7; i++) Box(T.Edge+i*291,917,274,411,.06f,true,T.Card);
                }
            }
            else
            {
                const int y = 129;
                if (Shelves.Count > 0) { WideArt(Shelves[0],0,0,0,rise-13,false); WideLogo(Shelves[0],0,0,0,rise-13,false); }
                HeroArt(0,true);
                Text(heroNote,160,y+214,900,T.Small,.86f,true);
                Logo(hero,160,y+258,540,184,58,"herologo:" + Api.Id(hero));
                Text(Facts(hero),160,y+462,1100,T.Meta,.95f,true);
                Text((string)(Info(hero,"description") ?? hero["overview"]),160,y+506,900,T.Body,.84f,align:"para",lines:2);
                int next = 160 + Button("Play",160,y+604,66,!top && heroAction == 0,"Play","heroplay",30,shade:T.Raised) + 16;
                Button("More info",next,y+604,66,!top && heroAction == 1,"Info","heroinfo",30,shade:T.Raised);
                Badge(PublicScore(hero),T.Edge+1728-36,y+702-76,true);
            }
            Peek(0,859);
            return;
        }
        var item = Selected;
        string id = Api.Id(item);
        bool watching = Current.Name == "Continue watching";
        resumes.TryGetValue(id,out var p);
        int col = Current.Column;
        const int cx = T.Edge, cy = 196, cw = 864, ch = 486;
        // Cards here are the waiting row's posters grown, in the same 2:3 shape, so one becomes the other by scale.
        const int pw = 324, pitch = pw+18;
        string Card(int i) => "card:" + Row + ":" + Api.Id(Current.Items[i]);
        // Unseen above: the row before this one, or the hero before the first row.
        if (Row > 0) Text(Shelves[Row-1].Name,T.Edge,124-56,1630,T.Heading,0,true,key:"row" + (Row-1));
        else if (hero != null)
        {
            HeroArt(-(rise-13),false);
            Logo(hero,160,129+258-(rise-13),540,184,58,"herologo:" + Api.Id(hero),alpha:0);
        }
        Text(Current.Name,T.Edge,124,1630,T.Heading,1,true,key:"row" + Row);
        // Keep the poster strip scrolling behind the opaque wide card. Its current poster waits
        // one pitch behind the right edge, ready to come back on Left without crossing the logo.
        if (col > 1) Poster(Current.Items[col-2],cx-2*pitch,cy,pw,ch,Card(col-2),alpha:0);
        if (col > 0) Poster(Current.Items[col-1],cx-pitch,cy,pw,ch,Card(col-1),alpha:.5f);
        Poster(item,978-pitch,cy,pw,ch,Card(col),alpha:0);
        for (int i = 1; i <= 4 && col+i < Current.Items.Length; i++)
            Poster(Current.Items[col+i],978+(i-1)*pitch,cy,pw,ch,Card(col+i),watching);
        // The frame: the outline and what shows inside it. It never moves. The pictures a press can ask for (the
        // titles either side, the rows above and below) lie in it unseen, over the one on show. A press shows
        // the new one beneath at once and lets the old one fade above it, so the frame is never empty and never
        // holds two pictures side by side.
        FrameStart = layers.Count;
        if (!top) Ring(cx,cy,cw,ch,14);
        Box(cx,cy,cw,ch,1,false,14);
        var beside = new (Shelf shelf, int row, int step)[] { (Current,Row,-1), (Current,Row,1),
            (Row > 0 ? Shelves[Row-1] : null,Row-1,0), (Row+1 < Shelves.Count ? Shelves[Row+1] : null,Row+1,0) };
        WideArt(Current,Row,0,0,0,true);
        foreach (var (shelf,row,step) in beside) if (shelf != null) WideArt(shelf,row,step,0,0,false);
        Shade("bottom",cx,cy+ch/2,cw,ch/2,.9f,14);
        WideLogo(Current,Row,0,0,0,true);
        foreach (var (shelf,row,step) in beside) if (shelf != null) WideLogo(shelf,row,step,0,0,false);
        FrameEnd = CardsStart = layers.Count;
        if (watching) Progress(item,cx+30,cy+ch-22,cw-60);
        else Badge(PublicScore(item),cx+cw-24,cy+ch-64,true);
        if (watching)
        {
            string left = p == null ? null : (bool?)p["finished"] == true ? "Next episode" :
                Left((double)p["duration"]-(double)p["position"]);
            Text(Join((string)item["name"],Episode(item)),T.Edge,712,1500,T.Title,1,true);
            Text(Join(left,(string)item["episodeTitle"]),T.Edge,764,1500,T.Meta,T.Dim);
        }
        else
        {
            Text(Facts(item),T.Edge,708,1500,T.Meta,.96f,true);
            Text((string)(Info(item,"description") ?? item["overview"] ?? item["note"]),T.Edge,752,1180,T.Body,.84f,align:"para",lines:2);
        }
        CardsEnd = layers.Count;
        Peek(Row+1,872);
    }
}
