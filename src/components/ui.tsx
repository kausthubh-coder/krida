import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router";
import { initials } from "../lib/format";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "overlay";
type Size = "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover",
  secondary: "bg-white/10 text-fg hover:bg-white/15",
  ghost: "text-fg-muted hover:bg-white/8 hover:text-fg",
  danger: "bg-danger/15 text-danger hover:bg-danger/25",
  // Sits on top of video: dark glass and a faint edge, readable on bright and dark frames alike.
  overlay: "bg-black/65 text-white ring-1 ring-white/25 ring-inset backdrop-blur-md hover:bg-black/80",
};

const sizes: Record<Size, string> = {
  md: "h-10 px-4 gap-2 text-body",
  lg: "h-12 px-6 gap-2 text-subhead",
};

export function buttonClass({
  variant = "secondary",
  size = "md",
  withIcon,
  className,
}: { variant?: Variant; size?: Size; withIcon?: boolean; className?: string } = {}) {
  return cx(
    "press relative inline-flex shrink-0 items-center justify-center rounded-full font-medium whitespace-nowrap select-none",
    "disabled:opacity-40",
    variants[variant],
    sizes[size],
    // The icon side carries its own air, so it gets a little less padding.
    withIcon && (size === "lg" ? "pl-5" : "pl-3.5"),
    className,
  );
}

export function ButtonLink({
  to,
  variant,
  size,
  icon,
  className,
  children,
}: {
  to: string;
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClass({ variant, size, withIcon: !!icon, className })}>
      <span className="inline-flex items-center gap-2">
        {icon && <span className="-mb-px inline-flex text-[1.15em]">{icon}</span>}
        {children}
      </span>
    </Link>
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, icon, className, children, onClick, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      aria-busy={loading || undefined}
      onClick={loading ? undefined : onClick}
      className={buttonClass({ variant, size, withIcon: !!icon, className })}
      {...rest}
    >
      <span className={cx("inline-flex items-center gap-2", loading && "invisible")}>
        {icon && <span className="-mb-px inline-flex text-[1.15em]">{icon}</span>}
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner />
        </span>
      )}
    </button>
  );
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: "sm" | "md" | "lg"; tone?: "plain" | "glass" }
>(function IconButton({ label, size = "md", tone = "plain", className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      aria-label={label}
      title={label}
      className={cx(
        "press inline-grid shrink-0 place-items-center rounded-full text-fg disabled:opacity-40",
        size === "sm" && "size-8 text-[16px]",
        size === "md" && "size-10 text-[20px]",
        size === "lg" && "size-12 text-[24px]",
        tone === "plain" && "hover:bg-white/10",
        tone === "glass" && "bg-black/40 backdrop-blur-md hover:bg-black/60",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cx(
        "inline-block size-4 rounded-full border-2 border-current border-r-transparent",
        "[animation:spin_600ms_linear_infinite]",
        className,
      )}
    />
  );
}

export function Avatar({
  name,
  hue,
  size = 32,
  ring,
  className,
}: {
  name: string;
  hue: number;
  size?: number;
  ring?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "inline-grid shrink-0 place-items-center rounded-full font-semibold text-white select-none",
        ring && "ring-2 ring-page",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        background: `linear-gradient(140deg in oklch, oklch(0.72 0.13 ${hue}), oklch(0.5 0.14 ${hue + 30}))`,
        boxShadow: "inset 0 0 0 1px oklch(1 0 0 / 0.12)",
      }}
    >
      {initials(name)}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col items-center justify-center gap-3 px-6 py-16 text-center", className)}>
      {icon && <div className="mb-1 text-[32px] text-fg-faint">{icon}</div>}
      <p className="text-subhead font-medium text-fg">{title}</p>
      {description && <p className="max-w-[44ch] text-body text-fg-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto scrollbar-none">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cx(
              "press h-9 shrink-0 rounded-full px-4 text-body font-medium",
              active ? "bg-fg text-page" : "text-fg-muted hover:bg-white/8 hover:text-fg",
            )}
          >
            {o.label}
            {o.count !== undefined && (
              <span className={cx("ml-1.5 tabular-nums", active ? "text-page/60" : "text-fg-faint")}>{o.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid h-5 min-w-5 place-items-center rounded-[5px] bg-white/10 px-1 font-sans text-caption text-fg-muted">
      {children}
    </kbd>
  );
}

/** A switch. Wrap it in a <label> with the setting's name, or pass `label`. */
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className={cx(
          "h-7 w-12 rounded-full transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked ? "bg-accent" : "bg-white/15",
        )}
      />
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute top-1 left-1 size-5 rounded-full bg-white shadow-raised transition-transform duration-200 ease-snappy",
          checked && "translate-x-5",
        )}
      />
    </span>
  );
}
