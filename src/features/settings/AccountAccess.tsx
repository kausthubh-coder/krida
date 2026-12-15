import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { EyeIcon, EyeSlashIcon, QrCodeIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { deviceLabel, deviceToken, rememberDevice } from "../../data/device";
import { useSession } from "../../data/session";
import { Button, IconButton, Spinner } from "../../ui/ui";
import { errorMessage } from "../play";
import { Field, inputClass } from "./settingsParts";

export function AccountAccess({ onDevice, onPhone }: { onDevice: (device: string) => void; onPhone: () => void }) {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const { token, setToken, signOut } = useSession();
  const [mode, setMode] = useState<"signin" | "forgot" | "legacy">("signin");
  const action = pathname === "/invite" ? "join" : pathname === "/reset" ? "reset" : pathname === "/verify" ? "verify" : mode;
  const code = new URLSearchParams(hash.slice(1)).get("code") ?? "";
  const inviter = useQuery(api.accounts.invitation, action === "join" ? { code } : "skip");
  const legacy = useQuery(api.profiles.hasLegacyProfiles, action === "signin" ? {} : "skip");
  const login = useMutation(api.accounts.login);
  const original = useMutation(api.profiles.legacyLogin);
  const join = useMutation(api.accounts.join);
  const requestReset = useMutation(api.accounts.requestReset);
  const reset = useMutation(api.accounts.reset);
  const verify = useMutation(api.accounts.confirmEmail);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const creating = action === "join" || action === "reset";
  const back = () => {
    if (action === "join" || action === "verify" || action === "reset") navigate("/", { replace: true });
    setMode("signin");
    setPassword("");
    setError("");
    setDone("");
    setShow(false);
  };
  if (done) return <div className="flex flex-col items-center gap-5 text-center">
    <p role="status" className="text-subhead">{done}</p>
    <Button variant="primary" onClick={back}>Continue</Button>
  </div>;
  if (action === "join" && inviter === undefined && !busy) return <Spinner />;
  if (action === "join" && !inviter && !busy) return <div className="text-center">
    <h1 className="text-title font-semibold">This invite is no longer valid</h1>
    <p className="mt-2 mb-6 text-fg-muted">Ask your friend for a new link.</p>
    <Button onClick={back}>Back to Krida</Button>
  </div>;
  if (action === "join" && (token || deviceToken())) return <div className="flex flex-col gap-4 text-center">
    <h1 className="text-title font-semibold">You’re already signed in</h1>
    <p className="text-fg-muted">Sign out to create a separate account with this invite.</p>
    <Button onClick={async () => { await signOut(); location.reload(); }}>Sign out</Button>
    <Button variant="ghost" onClick={back}>Keep this account</Button>
  </div>;

  const heading = { signin: "Sign in", legacy: "Sign in", forgot: "Forgot password?", join: "Create your account",
    reset: "Choose a new password", verify: "Confirm your email" }[action];
  const detail = { signin: "Choose your profile after you sign in.", legacy: "Use your original Krida profile and password.",
    join: `${inviter ?? "A friend"} invited you to Krida. Start with your own profile.`,
    forgot: "Enter the verified email on your account.", reset: "This signs you out on every device.",
    verify: "Use this address for sign-in and password recovery." }[action];
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const label = deviceLabel();
    try {
      if (action === "forgot") {
        await requestReset({ email });
        setDone("If that address is verified, you’ll get a reset link. It expires in 30 minutes.");
      } else if (action === "verify") {
        await verify({ code });
        setDone("Email confirmed. You can use it to sign in.");
      } else if (action === "reset") {
        await reset({ code, password });
        setDone("Password updated. Sign in with your new password.");
      } else if (action === "legacy") {
        const result = await original({ name, password, label });
        if (!result) return setError("Check your profile name and password.");
        rememberDevice(result.deviceToken);
        setToken(result.token);
      } else {
        const result = action === "join" ? await join({ code, name, email, password, label }) : await login({ email, password, label });
        if (!result) {
          setPassword("");
          document.getElementById("password")?.focus();
          return setError("Check your email and password. After five tries, wait five minutes.");
        }
        onDevice(result.deviceToken);
        if (action === "join") navigate("/", { replace: true });
      }
    } catch (err) {
      setError(errorMessage(err, "Couldn’t connect to Krida. Try again."));
    } finally { setBusy(false); }
  };

  return <form className="ph-no-capture flex w-full max-w-sm flex-col gap-5" onSubmit={submit} onChange={() => setError("")}>
    <div className="mb-1 text-center">
      <h1 className="text-display font-semibold">{heading}</h1>
      <p className="mt-2 text-body text-balance text-fg-muted">{detail}</p>
    </div>
    {(action === "legacy" || action === "join") && <Field label="Profile name" htmlFor="profile-name">
      <input className={inputClass} id="profile-name" name="name" autoComplete="nickname" value={name}
        onChange={e => setName(e.target.value)} required maxLength={24} />
    </Field>}
    {action !== "legacy" && action !== "verify" && action !== "reset" && <Field label="Email" htmlFor="email">
      <input className={inputClass + " placeholder:text-fg-muted"} id="email" name="email" type="email" autoComplete="username" value={email}
        autoCapitalize="none" spellCheck={false} required maxLength={254} placeholder="you@example.com" onChange={e => setEmail(e.target.value)} />
    </Field>}
    {action !== "forgot" && action !== "verify" && <div>
      <Field label={creating ? "New password" : "Password"} htmlFor="password">
        <div className="relative">
          <input className={inputClass + " pr-14"} id="password" name="password" type={show ? "text" : "password"}
            autoComplete={creating ? "new-password" : "current-password"} required minLength={creating ? 8 : 1}
            maxLength={256} value={password} onChange={e => setPassword(e.target.value)} />
          <div className="absolute inset-y-0 right-0 flex items-center">
            <IconButton className="size-11" label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}>
              {show ? <EyeSlashIcon /> : <EyeIcon />}
            </IconButton>
          </div>
        </div>
      </Field>
      {creating && <p className="mt-2 text-body text-fg-muted">Use at least 8 characters.</p>}
      {action === "signin" && <button type="button" disabled={busy} className="mt-1 -mb-3 block min-h-11 ml-auto text-body text-fg-muted hover:text-fg"
        onClick={() => { setMode("forgot"); setError(""); setPassword(""); }}>Forgot password?</button>}
    </div>}
    {error && <p role="alert" className="text-body text-danger">{error}</p>}
    <Button type="submit" size="lg" variant="primary" loading={busy} disabled={busy}>
      {action === "forgot" ? "Send reset link" : action === "verify" ? "Confirm email" : action === "join" ? "Create account" :
        action === "reset" ? "Save password" : "Sign in"}
    </Button>
    {action === "signin" ? <>
      <Button size="lg" variant="ghost" icon={<QrCodeIcon />} onClick={onPhone} disabled={busy}>Sign in with phone</Button>
      {legacy && <Button variant="ghost" onClick={() => { setMode("legacy"); setError(""); setPassword(""); }}>Use profile name</Button>}
      <p className="text-center text-body text-fg-muted">New to Krida? Open your invite link.</p>
    </> : <Button variant="ghost" disabled={busy} onClick={back}>Back to sign in</Button>}
  </form>;
}
