import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { canRefract } from "../lib/refraction";

const copies = !canRefract();

/**
 * Lets glass bend in Safari and Firefox, which can't filter a backdrop: put this inside a `glass refract` element
 * with a copy of what the glass floats over, and `stage`, the element that copy fills. The copy is laid exactly
 * over the original and lib/refraction.ts bends it through the glass's lens (`filter`, which every engine draws),
 * with the glass's tint on top. Only for glass over something still that scrolls with it, like a page's
 * artwork; Chromium bends the live backdrop instead and never mounts this.
 */
export function RefractCopy({ stage, children }: { stage: RefObject<HTMLElement | null>; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const copy = ref.current;
    const glass = copy?.parentElement;
    const box = stage.current;
    if (!copy || !glass || !box) return;
    // The glass moves within the stage whenever anything between them changes size, so watch that whole chain.
    // Measuring in the observer's callback, never on render, keeps a page switch from laying out twice.
    const sizes = new ResizeObserver(() => {
      const s = box.getBoundingClientRect();
      const g = glass.getBoundingClientRect();
      copy.style.setProperty("--copy-x", `${s.left - g.left}px`);
      copy.style.setProperty("--copy-y", `${s.top - g.top}px`);
      copy.style.setProperty("--copy-w", `${s.width}px`);
      copy.style.setProperty("--copy-h", `${s.height}px`);
    });
    for (let el: HTMLElement | null = glass; el && el !== box.parentElement; el = el.parentElement) sizes.observe(el);
    return () => sizes.disconnect();
  }, [stage]);
  if (!copies) return null;
  return (
    <>
      <span ref={ref} data-refract-copy aria-hidden>
        <span>{children}</span>
      </span>
      <span data-refract-tint aria-hidden />
    </>
  );
}
