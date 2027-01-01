import type { Id } from "../../../convex/_generated/dataModel";
import { useMedia } from "../../ui/media";
import { Sheet } from "../../ui/sheet";
import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { DesktopIcon, DeviceMobileIcon, TelevisionSimpleIcon, UserPlusIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { deviceToken } from "../../data/device";
import { useAuthed, useSession } from "../../data/session";
import { Avatar, Button, Spinner } from "../../ui/ui";
import { toast } from "../../ui/toast";
import { errorMessage } from "../play";
import { Field, inputClass } from "../../ui/field";
import { Group } from "./settingsParts";
import { PasswordForm, ProfileColour } from "./profileFields";

type Editable = { _id: Id<"profiles">; name: string; hue: number; hasPin: boolean; managed?: boolean };

function EditProfile({ profile, close }: { profile: Editable; close: () => void }) {
  const { token } = useAuthed();
  const wide = useMedia("(min-width: 48rem)");
  const manage = useMutation(api.profiles.manage);
  const [name, setName] = useState(profile.name);
  const [hue, setHue] = useState(profile.hue);
  const [pin, setPin] = useState("");
  const [unlock, setUnlock] = useState(false);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Sheet open onClose={() => !busy && close()} title={remove ? "Delete profile?" : "Edit profile"} variant={wide ? "center" : "side"}>
    <form className="flex flex-col gap-5 pb-2" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      try {
        await manage({ token, profileId: profile._id, name, hue, pin: unlock ? null : pin || undefined, remove });
        toast(remove ? "Profile deleted." : "Profile saved.");
        close();
      } catch (err) { setError(errorMessage(err, "Couldn’t update this profile.")); }
      finally { setBusy(false); }
    }}>
      {remove ? <p className="text-body text-fg-muted">This permanently deletes {profile.name}’s library, ratings and watch history.</p> : <>
        <div className="flex items-center gap-4">
          <Avatar name={name.trim() || profile.name} hue={hue} size={64} />
          <Field label="Profile name" htmlFor="edit-name">
            <input className={inputClass} id="edit-name" value={name} maxLength={24} required onChange={e => setName(e.target.value)} />
          </Field>
        </div>
        <ProfileColour hue={hue} onChange={setHue} />
        {!unlock && <Field label={profile.hasPin ? "New PIN (leave blank to keep yours)" : "Four-digit PIN (optional)"} htmlFor="edit-pin">
          <input className={inputClass} id="edit-pin" type="password" inputMode="numeric" autoComplete="new-password"
            maxLength={4} pattern="[0-9]{4}" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ""))} />
        </Field>}
        {profile.hasPin && <label className="flex min-h-11 items-center gap-3 text-body">
          <input type="checkbox" checked={unlock} onChange={e => setUnlock(e.target.checked)} />
          Remove PIN and allow one-tap access
        </label>}
      </>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {profile.managed && !remove && <Button className="mr-auto text-danger" variant="ghost" onClick={() => setRemove(true)}>Delete profile</Button>}
        <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
        <Button type="submit" variant={remove ? "danger" : "primary"} loading={busy}>{remove ? "Delete profile" : "Save"}</Button>
      </div>
    </form>
  </Sheet>;
}

function SignInSettings({ email }: { email: string }) {
  const { token, me } = useAuthed();
  const wide = useMedia("(min-width: 48rem)");
  const request = useMutation(api.accounts.requestEmail);
  const [edit, setEdit] = useState<"email" | "password" | null>(null);
  const [next, setNext] = useState(email);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <section>
    <h2 className="mb-3 text-subhead font-semibold">Sign-in</h2>
    <Group>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="ph-no-capture break-all text-body font-medium">{email}</p>
          <p className="mt-1 text-caption text-fg-muted">{me.verified ? "Verified email" : "Verify your email for password recovery."}</p>
        </div>
        <Button onClick={() => { setEdit("email"); setError(""); setNext(email); setPassword(""); }}>{me.verified ? "Change email" : "Verify or change"}</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-medium">Password</span>
        <Button onClick={() => setEdit("password")}>Change password</Button>
      </div>
    </Group>
    {edit && <Sheet open onClose={() => setEdit(null)} variant={wide ? "center" : "side"} title={edit === "password" ? "Change password" : "Confirm your email"}
      description={edit === "password" ? "This signs out your other devices. Profile PINs stay the same." : "We’ll send a confirmation link. Your sign-in won’t change until you open it."}>
      {edit === "password" ? <PasswordForm onSaved={() => setEdit(null)} /> :
        <form className="ph-no-capture flex flex-col gap-4" onSubmit={async e => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            if (!await request({ token, email: next, password })) return setError("Check your password or try again in a few minutes.");
            toast("Check your email for a confirmation link.");
            setEdit(null);
          } catch (err) { setError(errorMessage(err, "Couldn’t send the email.")); }
          finally { setBusy(false); }
        }}>
          <Field label="Email" htmlFor="new-email"><input id="new-email" type="email" required autoComplete="username" className={inputClass} value={next} onChange={e => setNext(e.target.value)} /></Field>
          <Field label="Current password" htmlFor="email-password"><input id="email-password" type="password" required autoComplete="current-password" className={inputClass} value={password} onChange={e => setPassword(e.target.value)} /></Field>
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          <Button type="submit" variant="primary" loading={busy}>Send confirmation link</Button>
        </form>}
    </Sheet>}
  </section>;
}

function Invite() {
  const { token } = useAuthed();
  const invite = useMutation(api.accounts.invite);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  return <section>
    <h2 className="text-subhead font-semibold">Invite a friend</h2>
    <p className="mt-1 mb-3 text-body text-fg-muted">They’ll get their own account. Each link works once for seven days. A new link replaces the previous one.</p>
    <Button loading={busy} disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const link = location.origin + "/invite#code=" + await invite({ token });
        setUrl(link);
        try { await navigator.clipboard.writeText(link); toast("Invite link copied."); }
        catch { toast("Select the link below to copy it."); }
      } catch (err) { toast.error(errorMessage(err, "Couldn’t create an invite.")); }
      finally { setBusy(false); }
    }}>{url ? "Create new link" : "Copy invite link"}</Button>
    {url && <input aria-label="Invite link" className={inputClass + " ph-no-capture mt-3"} readOnly value={url} onFocus={e => e.target.select()} />}
  </section>;
}

function AddProfile() {
  const { token } = useAuthed();
  const add = useMutation(api.profiles.addProfile);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function close() {
    setName("");
    setPin("");
    setError("");
    setOpen(false);
  }
  if (!open) return <div><Button icon={<UserPlusIcon />} onClick={() => setOpen(true)}>Add profile</Button></div>;
  return (
    <form className="flex flex-col gap-4" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      try {
        await add({ token, name, pin: pin || undefined });
        toast(`${name.trim()} can now watch on any device signed in to this account.`);
        close();
      } catch (err) {
        setError(errorMessage(err, "Couldn't add this profile. Try again."));
      } finally { setBusy(false); }
    }}>
      <Field label="Profile name" htmlFor="new-profile">
        <input id="new-profile" autoFocus required maxLength={24} className={inputClass} value={name} onChange={e => setName(e.target.value)} />
      </Field>
      <Field label="Four-digit PIN (optional)" htmlFor="new-pin">
        <input id="new-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} pattern="[0-9]{4}"
          className={inputClass} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ""))} />
      </Field>
      <p className="text-body text-fg-muted">Without a PIN, anyone on a signed-in device can open this profile.</p>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>Create profile</Button>
        <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

function Devices() {
  const { token } = useAuthed();
  const profiles = useQuery(api.profiles.list, { token });
  const devices = useQuery(api.profiles.devices, { token, deviceToken: deviceToken() ?? undefined });
  const revoke = useMutation(api.profiles.revoke);
  const signOutOthers = useMutation(api.profiles.signOutOthers);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  if (!devices) return <Spinner />;
  const hasOthers = devices.some(d => !d.current);
  const confirmation = (message: string, action: () => Promise<unknown>) => (
    <>
      <p className="text-body text-fg-muted">{message}</p>
      <div className="flex flex-wrap gap-2">
        <Button loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await action();
            setConfirm("");
            toast("Signed out.");
          } catch (err) { toast.error(errorMessage(err, "Couldn’t sign out. Try again.")); }
          finally { setBusy(false); }
        }}>Confirm sign out</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirm("")}>Cancel</Button>
      </div>
    </>
  );
  return <Group>
    {devices.map(d => {
      const Icon = d.label === "Samsung TV" ? TelevisionSimpleIcon : /iPhone|iPad|Android/.test(d.label) ? DeviceMobileIcon : DesktopIcon;
      const profile = profiles?.find(p => p._id === d.profileId);
      const date = new Date(d.lastUsedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      return <div key={d.id} className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Icon aria-hidden size={24} className="shrink-0 text-fg-muted" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-body font-medium">{d.label}{d.current && <span className="text-fg-muted"> · This device</span>}</p>
            <p className="mt-1 break-words text-caption text-fg-muted">{profile && profile.name + " · "}{date}</p>
          </div>
          {!d.current && confirm !== d.id && <Button aria-label={`Sign out ${d.label}`} onClick={() => setConfirm(d.id)}>Sign out</Button>}
        </div>
        {confirm === d.id && confirmation(
          d.label === "Earlier sign-in" ? "End this older session? Its device may still be trusted." :
            "Sign out every profile on this device? It will need a password or a new phone approval.",
          () => revoke({ token, id: d.id }),
        )}
      </div>;
    })}
    {hasOthers && <div className="flex flex-col items-start gap-3">
      {confirm === "others" ? confirmation(
        "This signs out every other device on this account, including older TV and browser sessions. This device stays signed in.",
        () => signOutOthers({ token, deviceToken: deviceToken() ?? undefined }),
      ) : <Button onClick={() => setConfirm("others")}>Sign out other devices</Button>}
    </div>}
  </Group>;
}

export function AccountSection() {
  const { token, me } = useAuthed();
  const [editing, setEditing] = useState<Editable | null>(null);
  const { switchProfile } = useSession();
  const profiles = useQuery(api.profiles.list, { token })?.filter(p => !p.temporary && p.account === me.account);
  return <div className="flex flex-col gap-8">
    {me.email && <SignInSettings email={me.email} />}
    {editing && <EditProfile profile={editing} close={() => setEditing(null)} />}
    <section>
      <h2 className="mb-3 text-subhead font-semibold">Profiles</h2>
      <Group>
        {profiles?.map(p => <div key={p._id} className="flex items-center gap-3">
          <Avatar {...p} size={36} />
          <span className="min-w-0 flex-1 truncate text-body font-medium">{p.name}{p._id === me._id && " (you)"}</span>
          <span className="text-caption text-fg-muted">{p.hasPin ? "PIN" : p.sharedViewer || p.managed || p.oneTap ? "One tap" : "Password"}</span>
          {(p.managed || p._id === me._id) && <Button variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>Edit</Button>}
        </div>)}
        <div className="flex flex-wrap items-center gap-2 has-[form]:flex-col has-[form]:items-stretch">
          <AddProfile />
          <Button variant="ghost" onClick={() => void switchProfile()}>Switch profile</Button>
        </div>
      </Group>
    </section>
    {me.email && <Invite />}
    <section>
      <h2 className="text-subhead font-semibold">Signed-in devices</h2>
      <p className="mt-1 mb-3 text-body text-fg-muted">Each device shows the last profile to sign in and when.</p>
      <Devices />
    </section>
    {!me.email && <section>
      <h2 className="text-subhead font-semibold">Your password</h2>
      <p className="mt-1 mb-3 text-body text-fg-muted">Changing it ends your other sessions and turns off PIN and one-tap access for your profile.</p>
      <Group><PasswordForm /></Group>
    </section>}
  </div>;
}
