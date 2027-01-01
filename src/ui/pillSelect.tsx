import { CaretDownIcon } from "@phosphor-icons/react";
import { useBubli } from "bubli";
import { BubbleSelect } from "./BubbleSelect";
import { cx } from "./ui";

/** A short choice in a page's toolbar, such as its sort. 44px, like the fields beside it. */
export function PillSelect<T extends string>({ label, value, options, onChange, className }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; className?: string;
}) {
  if (useBubli().mode.glass === "bubble")
    return <BubbleSelect label={label} className={cx("shrink-0", className)} value={value} onChange={onChange} options={options} />;
  return (
    <label className={cx("fill-quiet relative shrink-0 rounded-full", className)}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}
        className="h-11 cursor-pointer appearance-none rounded-full bg-white/6 pr-9 pl-4 text-body font-medium text-fg-muted ring-1 ring-line ring-inset hover:bg-white/8 hover:text-fg">
        {options.map((o) => <option key={o.value} value={o.value} className="bg-overlay text-fg">{o.label}</option>)}
      </select>
      <CaretDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[14px] text-fg-faint" />
    </label>
  );
}
