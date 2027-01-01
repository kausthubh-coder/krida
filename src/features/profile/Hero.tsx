// The top of a public profile, laid out as a title page is, with a person where the film would be.
import type { ReactNode } from "react";
import type { PageTitle } from "../../../convex/lib/publicPage";
import type { Credits } from "../../../convex/lib/showcase";
import { art, getMeta, useAsync } from "../../data/cinemeta";
import { Art } from "../../ui/artwork";
import { useArtTint } from "../../ui/artTint";
import { cx } from "../../ui/ui";
import { useAnimeFill } from "../title";

/** Sizes the name so it fits on one line whatever its length. A name of several long words breaks between them. */
const nameSize = (name: string) => {
  const letters = name.length > 14 ? Math.max(...name.split(/\s+/).map((w) => w.length)) : name.length;
  return { "--letters": Math.max(letters, 5) } as React.CSSProperties;
};

export function Hero({ name, hue, bio, facts, comparison, lead, credits, actions, top }: {
  name: string; hue: number; bio?: string; facts: string; comparison?: string;
  /** The title whose picture fills the page. */
  lead?: PageTitle;
  credits?: Credits; actions?: ReactNode; top?: ReactNode;
}) {
  const people = [["Starring", credits?.cast], ["Directed by", credits?.directors], ["Mostly", credits?.genres]] as const;
  return (
    <header className={cx("relative isolate -mt-(--inset-top) -ml-(--rail-pad,0px) flex items-end overflow-hidden pl-(--rail-pad,0px)", lead && "min-h-[88dvh]")}>
      <div className="absolute inset-0 -z-10">
        {lead ? <Backdrop title={lead} /> : (
          <div aria-hidden className="absolute inset-0 -z-10 opacity-35" style={{ background: `radial-gradient(80% 90% at 70% 0%, oklch(0.55 0.14 ${hue}), transparent)` }} />
        )}
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page from-36% via-page/80 via-52% to-page/0 to-76% md:from-page md:from-4% md:via-page/65 md:via-34% md:to-page/0 md:to-66%" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/50 via-page/10 to-transparent max-md:hidden" />
        <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-28 bg-linear-to-b from-page/60 to-transparent" />
      </div>
      <div className="grid w-full grid-cols-1 items-end gap-8 px-4 pt-56 pb-6 md:px-12 md:pb-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-12 short:pt-20">
        <div className="flex min-w-0 flex-col">
          <h1
            className="font-display leading-[0.94] font-bold tracking-[-0.05em] break-words text-[length:min(8.5rem,calc((100vw-2rem)/(var(--letters)*0.6)))] lg:text-[length:min(8.5rem,calc((100vw-46rem)/(var(--letters)*0.6)))]"
            style={nameSize(name)}
          >
            {name}
          </h1>
          {bio && <p className="mt-4 max-w-[36ch] text-subhead text-balance break-words md:mt-5 md:text-[1.375rem] md:leading-8 md:tracking-[-0.01em]">{bio}</p>}
          {facts && <p className="mt-2 text-body text-fg-muted tabular-nums md:mt-3 md:text-subhead">{facts}</p>}
          {comparison && <p className="mt-1 text-body text-fg-muted">{comparison}</p>}
          {actions && <div className="mt-5 flex flex-wrap gap-2 md:mt-6">{actions}</div>}
          {people.some(([, names]) => names?.length) && (
            <dl className="mt-6 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-body md:mt-7">
              {people.map(([label, names]) => names && names.length > 0 && (
                <div key={label} className="contents">
                  <dt className="text-fg-faint">{label}</dt>
                  <dd>{names.join(", ")}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {top}
      </div>
    </header>
  );
}

function Backdrop({ title }: { title: PageTitle }) {
  // Anime goes by its Kitsu id, which has no artwork of its own: its page's picture is looked up as the title page does.
  const anime = title.id.startsWith("kitsu:");
  const meta = useAsync(anime ? `meta:${title.type}:${title.id}` : null, () => getMeta(title.type, title.id));
  const filled = useAnimeFill(meta.data);
  const src = anime ? filled.meta?.background : art.backgroundLarge(title.id);
  useArtTint(src);
  if (!src)
    return meta.loading || filled.pending ? null : (
      <Art src={title.poster} alt="" eager className="absolute inset-0 -z-10 bg-page" imgClassName="scale-125 blur-3xl brightness-75 saturate-150" />
    );
  return (
    <Art src={src} alt="" eager lookup={{ name: title.name, year: title.year, type: title.type }}
      className="absolute inset-0 -z-10 bg-page max-md:bottom-[34%]" imgClassName="object-[center_20%]" />
  );
}
