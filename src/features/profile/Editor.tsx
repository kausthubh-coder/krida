// Where someone makes their page their own: a line about them, four favourites, what they recommend and what wasn't for
// them. Each part fills itself in from their scores until they change it.
import { useId, useMemo, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { CaretLeftIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { PageTitle } from "../../../convex/lib/publicPage";
import { BIO_MAX, NOTE_MAX, PICKS_MAX, showcase, TOP_MAX, type Showcase } from "../../../convex/lib/showcase";
import { art } from "../../data/cinemeta";
import { useAuthed } from "../../data/session";
import { Art } from "../../ui/artwork";
import { Field, inputClass } from "../../ui/field";
import { Sheet } from "../../ui/sheet";
import { factsOf } from "../../ui/titleFacts";
import { toast } from "../../ui/toast";
import { Button, cx, IconButton } from "../../ui/ui";
import { errorMessage } from "../play";

type Pick = { id: string; note?: string };
type Part = "top" | "recommends" | "misses";
const same = (a: Pick[], b: Pick[]) => JSON.stringify(a.map((p) => [p.id, p.note || undefined])) === JSON.stringify(b.map((p) => [p.id, p.note || undefined]));
const ids = (list: string[]): Pick[] => list.map((id) => ({ id }));
/** What each part holds when it fills itself in. Recommendations leave out the four above them. */
const automaticFor = (titles: PageTitle[], top?: string[]): Record<Part, Pick[]> => {
  const auto = showcase(titles, { top });
  return { top: ids(showcase(titles).top), recommends: auto.recommends, misses: ids(auto.misses) };
};

export function Editor({ titles, now, onClose }: { titles: PageTitle[]; now: Showcase; onClose: () => void }) {
  const { token } = useAuthed();
  const save = useMutation(api.publicProfiles.setShowcase);
  const [bio, setBio] = useState(now.bio ?? "");
  // Null while a part fills itself in, so changing one leaves the others doing so.
  const [began] = useState(() => {
    const auto = automaticFor(titles, now.top);
    const own = (part: Part, list: Pick[]) => (same(list, auto[part]) ? null : list);
    return { top: own("top", ids(now.top)), recommends: own("recommends", now.recommends), misses: own("misses", ids(now.misses)) };
  });
  const [draft, setDraft] = useState<Record<Part, Pick[] | null>>(began);
  const [busy, setBusy] = useState(false);
  const bioId = useId();
  const byId = useMemo(() => new Map(titles.map((t) => [t.id, t])), [titles]);
  const automatic = useMemo(() => automaticFor(titles, draft.top?.map((p) => p.id)), [titles, draft.top]);
  const part = (key: Part) => ({ titles, byId, list: draft[key] ?? automatic[key], own: draft[key] !== null, onChange: (list: Pick[] | null) => setDraft((d) => ({ ...d, [key]: list })) });

  const submit = async () => {
    setBusy(true);
    try {
      const changed = (key: Part) => (draft[key] === began[key] ? undefined : draft[key]);
      const top = changed("top"), recommends = changed("recommends"), misses = changed("misses");
      await save({
        token,
        bio: bio.trim() === (now.bio ?? "") ? undefined : bio.trim() || null,
        top: top && top.map((p) => p.id), misses: misses && misses.map((p) => p.id),
        recommends: recommends && recommends.map((p) => ({ id: p.id, note: p.note?.trim() || undefined })),
      });
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, "Couldn’t save your page. Try again."));
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={() => !busy && onClose()} title="Edit page"
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void submit()}>Save</Button></div>}>
      <div className="flex flex-col gap-8">
        <Field label="A line about you" htmlFor={bioId}>
          <input id={bioId} className={inputClass} value={bio} maxLength={BIO_MAX} onChange={(e) => setBio(e.target.value)} placeholder="I’ll watch anything with a heist in it" autoComplete="off" />
        </Field>
        <Picks {...part("top")} title="Top four" hint="The first one’s picture fills the page." max={TOP_MAX} />
        <Picks {...part("recommends")} title="Recommends" hint="Say why, if you like." max={PICKS_MAX} notes />
        <Picks {...part("misses")} title="Not for you" hint="Films and shows you didn’t get along with." max={PICKS_MAX} />
      </div>
    </Sheet>
  );
}

function Picks({ title, hint, max, notes, list, own, onChange, titles, byId }: {
  title: string; hint: string; max: number; notes?: boolean; list: Pick[]; own: boolean; onChange: (list: Pick[] | null) => void;
  titles: PageTitle[]; byId: Map<string, PageTitle>;
}) {
  const [adding, setAdding] = useState(false);
  const taken = new Set(list.map((p) => p.id));
  const earlier = (i: number) => onChange(list.map((p, n) => (n === i - 1 ? list[i] : n === i ? list[i - 1] : p)));
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h3 className="text-subhead font-semibold">{title}</h3>
          <p className="text-body text-fg-muted">{hint}</p>
        </div>
        {own && <Button variant="ghost" className="-mr-3" onClick={() => onChange(null)}>Use my scores</Button>}
      </div>
      {list.length > 0 && (
        <ol className="flex flex-col gap-1">
          {list.map((p, i) => {
            const t = byId.get(p.id);
            return t && (
              <Row key={p.id} title={t}
                more={notes && (
                  <input aria-label={`Why you recommend ${t.name}`} className={`${inputClass} mt-2`} value={p.note ?? ""} maxLength={NOTE_MAX} autoComplete="off"
                    placeholder="Why?" onChange={(e) => onChange(list.map((o) => (o.id === p.id ? { ...o, note: e.target.value } : o)))} />
                )}>
                {i > 0 && <IconButton label={`Move ${t.name} up`} className="pointer-coarse:size-11" onClick={() => earlier(i)}><CaretLeftIcon className="rotate-90" /></IconButton>}
                <IconButton label={`Remove ${t.name}`} className="pointer-coarse:size-11" onClick={() => onChange(list.filter((o) => o.id !== p.id))}><XIcon /></IconButton>
              </Row>
            );
          })}
        </ol>
      )}
      {adding ? (
        <Finder titles={titles.filter((t) => !taken.has(t.id))} label={`Add to ${title}`} onClose={() => setAdding(false)}
          onPick={(id) => { onChange([...list, { id }]); if (list.length + 1 >= max) setAdding(false); }} />
      ) : list.length < max && (
        <Button className="self-start" icon={<PlusIcon />} onClick={() => setAdding(true)}>Add a title</Button>
      )}
    </section>
  );
}

function Row({ title: t, children, more }: { title: PageTitle; children: ReactNode; more?: ReactNode }) {
  return (
    <li className={cx("flex gap-3 py-1.5", more ? "items-start" : "items-center")}>
      <Art src={t.poster ?? art.poster(t.id)} titleId={t.id} alt="" className="aspect-2/3 w-12 shrink-0 rounded-[8px] img-outline" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <p className="truncate text-body font-medium" title={t.name}>{t.name}</p>
            <p className="truncate text-caption text-fg-faint">{[factsOf(t), t.score !== undefined && `You gave it ${t.score}`].filter(Boolean).join(" · ")}</p>
          </div>
          {children}
        </div>
        {more}
      </div>
    </li>
  );
}

/** Finds a title among what's on the page: only those can be picked. */
function Finder({ titles, label, onPick, onClose }: { titles: PageTitle[]; label: string; onPick: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const wanted = text.trim().toLowerCase();
  const found = titles.filter((t) => t.name.toLowerCase().includes(wanted)).slice(0, 6);
  return (
    <div className="flex flex-col gap-1 rounded-card bg-white/5 p-3">
      <div className="flex items-center gap-2">
        <input autoFocus aria-label={label} className={inputClass} value={text} onChange={(e) => setText(e.target.value)} placeholder="Something you’ve watched" autoComplete="off"
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }} />
        <Button variant="ghost" onClick={onClose}>Done</Button>
      </div>
      <ul>
        {found.map((t) => (
          <Row key={t.id} title={t}>
            <Button aria-label={`Add ${t.name}`} onClick={() => { onPick(t.id); setText(""); }}>Add</Button>
          </Row>
        ))}
      </ul>
      {found.length === 0 && <p className="px-1 py-3 text-body text-fg-muted">Nothing you’ve watched matches “{text.trim()}”.</p>}
    </div>
  );
}
