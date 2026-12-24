/**
 * Whether the URL's query is one typing put there: `written` holds those still on their way, oldest first. What it
 * passed over won't arrive any more. Anything else came from outside, and nothing written before it counts.
 */
export function landed(written: string[], query: string) {
  const at = written.indexOf(query);
  written.splice(0, at === -1 ? written.length : at + 1);
  return at !== -1;
}
