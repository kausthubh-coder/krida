using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using QRCoder;

namespace Krida;

sealed partial class App
{
    public string QrDir;
    public Task PairReady { get; private set; } = Task.CompletedTask;
    string pairCode, pairProof, qrPath, pairMessage;
    int generation;
    bool polling;
    long nextPoll, pairExpires;
    bool retryCode;
    bool PairingScreen => Page == Screen.SignIn || (Page == Screen.Keyboard && signing && !pin && Device != null);

    void ShowSignIn()
    {
        Page = Screen.SignIn;
        signing = pin = chosen = false;
        loginName = null;
        entry = "";
        StartPairing();
        Redraw();
    }

    void SignInKey(string key)
    {
        if (key == "Back") { StopPairing(); Exit(); }
        else if (key == "OK")
        {
            if (retryCode) StartPairing();
            else { StopPairing(); OpenKeyboard(true); }
        }
        else if (pairCode == null && pairMessage != null && PairReady.IsCompleted)
        {
            if (key == "Down") retryCode = true;
            if (key == "Up") retryCode = false;
        }
    }

    async Task SignInByName(CancellationToken ct)
    {
        if (entry.Length == 0) { Notify("Enter your password"); return; }
        if (loginName.Contains("@"))
        {
            var result = await api.Write("accounts:login", new { email = loginName, password = entry, label = "Samsung TV" });
            ct.ThrowIfCancellationRequested();
            entry = "";
            if (!(result is JObject device)) { Notify("Check your email and password"); return; }
            await OpenAccount(null,device);
            return;
        }
        // Devices still using profile passwords can sign in until their household is migrated.
        var all = (JArray)await api.Call("profiles:list",ct:ct);
        ct.ThrowIfCancellationRequested();
        var who = all.FirstOrDefault(p => (bool?)p["temporary"] != true && (bool?)p["managed"] != true &&
            p["sharedViewer"] == null && string.Equals((string)p["name"],loginName,StringComparison.OrdinalIgnoreCase));
        var id = (string)who?["_id"];
        var user = id == null ? null : await api.Write("profiles:signIn", new { profileId = id, password = entry, label = "Samsung TV" });
        ct.ThrowIfCancellationRequested();
        entry = "";
        if ((bool?)user?["ok"] != true) { Notify("Check your name and password"); return; }
        await OpenAccount(id,user);
    }

    // Remember who signed in, but let the viewer choose who is watching. PINs still apply.
    async Task OpenAccount(string id, JToken user)
    {
        StopPairing(false);
        Trusted(user);
        if (!string.IsNullOrEmpty((string)user["token"])) Remember("token-" + id,(string)user["token"]);
        if (id != null) Remember("profile",id);
        loginName = null;
        signing = false;
        entry = "";
        await Load();
    }

    void StartPairing()
    {
        StopPairing();
        retryCode = false;
        if (QrDir == null) return;
        pairMessage = "Getting a code…";
        PairReady = BeginPairing(generation);
    }

    async Task BeginPairing(int current)
    {
        try
        {
            var response = Page == Screen.SignIn ? await api.Write("profiles:beginDeviceLogin",new { accountOnly = true }) :
                await api.Write("profiles:beginTvLogin", new { profileId = PickerId });
            if (response == null || response.Type == JTokenType.Null) throw new InvalidOperationException();
            var code = (string)response["code"];
            var proof = (string)response["proof"];
            if (current != generation) { await CancelCode(code,proof); return; }
            pairCode = code;
            pairProof = proof;
            using var matrix = QRCodeGenerator.GenerateQrCode(api.PairUrl(code),QRCodeGenerator.ECCLevel.M);
            using var png = new PngByteQRCode(matrix);
            qrPath = Path.Combine(QrDir,"pair-"+Guid.NewGuid()+".png");
            File.WriteAllBytes(qrPath,png.GetGraphic(10));
            pairMessage = null;
            nextPoll = clock.ElapsedMilliseconds + 2000;
            pairExpires = clock.ElapsedMilliseconds + 180000;
        }
        catch
        {
            if (current != generation) return;
            StopPairing();
            pairMessage = "Phone sign-in unavailable";
        }
        Redraw();
    }

    async Task CancelCode(string code, string proof)
    {
        try { await api.Write("profiles:finishTvLogin",new { code,proof,cancel = true }); }
        catch { /* Unreachable requests expire on the server. */ }
    }

    public void StopPairing(bool cancel = true)
    {
        generation++;
        if (cancel && pairCode != null) _ = CancelCode(pairCode,pairProof);
        if (qrPath != null) { try { File.Delete(qrPath); } catch (IOException) {} }
        qrPath = pairCode = pairProof = pairMessage = null;
    }

    async Task PollPairing(long now)
    {
        if (polling || pairCode == null || now < nextPoll) return;
        if (now >= pairExpires) { ExpireCode(); return; }
        int current = generation;
        polling = true;
        nextPoll = now + 2000;
        try
        {
            string status = (string)await api.Call("profiles:tvLoginStatus",new { code = pairCode });
            if (current != generation || busy) return;
            if (status == "expired") { ExpireCode(); return; }
            if (status != "approved") return;
            await Run(async ct => {
                string id = PickerId;
                var result = await api.Write("profiles:finishTvLogin",new { code = pairCode,proof = pairProof,deviceToken = Device });
                if (current != generation || ct.IsCancellationRequested)
                {
                    if (result is JObject stale) await api.Write("profiles:signOut",new { token = (string)stale["token"] });
                    return;
                }
                if (!(result is JObject user)) { ExpireCode(); return; }
                if (Page == Screen.SignIn) await OpenAccount((string)user["profileId"],user);
                else
                {
                    StopPairing(false);
                    Trusted(user);
                    Enter(id,(string)user["token"]);
                }
            });
        }
        catch { /* A transient disconnect must leave manual sign-in available. */ }
        finally { polling = false; }
    }

    void ExpireCode()
    {
        StopPairing(false);
        pairMessage = Page == Screen.SignIn ? "This code expired" : "Reopen this profile for a new code";
        Redraw();
    }

    void DrawSignIn()
    {
        Text("▶ krida",T.Edge,60,400,54,1,true);
        Text("Sign in to Krida",224,316,920,64,1,true);
        Text("Scan the QR code with your phone.",226,462,900,T.Heading);
        Text("Check that the codes match, then approve",226,540,910,T.Title,T.Dim);
        Text("sign-in on your phone.",226,586,910,T.Title,T.Dim);
        Button("Use email and password",226,710,80,!retryCode,key:"password",size:T.Title);
        if (busy) Dots(1400,494);
        else if (qrPath != null)
        {
            Image(qrPath,1176,232,520,520,kind:"frame");
            Text(pairCode.Substring(0,6).ToUpperInvariant(),1176,788,520,T.Display,1,true,"center");
        }
        else if (PairReady.IsCompleted && pairMessage != null)
        {
            Text(pairMessage,1080,480,712,T.Title,T.Dim,false,"center");
            Button("Get a new code",226,806,80,retryCode,key:"retry",size:T.Title);
        }
        else Dots(1400,494);
    }

    void DrawPairing()
    {
        Text("Sign in with your phone",72,178,650,T.Display,1,true,"center");
        if (qrPath != null)
        {
            Image(qrPath,177,282,440,440,kind:"frame");
            Text(pairCode.Substring(0,6).ToUpperInvariant(),72,745,650,49,1,true,"center");
            Text("Scan with your phone camera",60,846,674,31,.86f,false,"center");
            Text("and confirm in Krida.",60,890,674,31,.86f,false,"center");
        }
        else Text(pairMessage ?? "",66,464,662,31,.8f,false,"center");
        Box(770,155,2,776,.15f,true);
    }
}
