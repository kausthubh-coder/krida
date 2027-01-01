
export function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-body font-medium">
        {label}
      </label>
      {children}
      {/* Fields that can fail keep their error line reserved, so nothing below jumps. */}
      {error !== undefined && <p className="min-h-5 text-body text-danger">{error}</p>}
    </div>
  );
}

// The same field as the Library's and Search's: 44px, a faint fill and a hairline edge that lights on focus.
export const inputClass =
  "h-11 w-full rounded-full fill-quiet bg-white/6 px-4 text-subhead text-fg placeholder:text-fg-faint ring-1 ring-line ring-inset hover:bg-white/8 focus:bg-white/8 focus:ring-white/25 focus-visible:outline-transparent";
