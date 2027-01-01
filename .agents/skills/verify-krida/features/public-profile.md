# Public profile

Settings → Privacy → Public profile gives a profile a page at `/u/<handle>` that opens without signing in. It is off by
default. The handle comes from the name and stays the same after a rename or turning the page off and on.

## Entry points

- The link under the switch in Settings → Privacy (Copy link, View profile).
- "Public profile" in the profile menu, while it is on.
- "See profile" on Home's "X has been watching" row, for the other profile.
- `/u/<handle>` typed in, signed in and signed out.

## End states

- Signed out: wordmark and Sign in, no dock, posters that lead nowhere.
- The top: the first favourite's picture, the name, a line about them, and four favourites. Then "<name> recommends" with notes,
  "Not for <name>" in grey, Watching now, scores and All titles. Each part comes from scores until its owner edits it.
- Edit page (owner only): saving shows to everyone looking at once. "Use my scores" hands a part back.
- Share: a 1080x1350 picture to save (on a phone, to send) and the link.
- `<Convex site>/u/<handle>`: the preview tags a chat app reads. `vercel.json` sends only those apps there, so the rewrite
  itself can be checked only on a deployment: `curl -A Twitterbot <site>/u/<handle>`.
- As the other profile: "You gave it N" under posters, how often you agree, and the "Where you differ" sort.
- Nothing watched: a short top with the name, "Nothing watched yet" on the first screen, no Share or Edit page.
- Off, or a wrong handle: "This profile isn't public".
- A title with any private play is missing from the page, also when Simkl has it, and so are an anime's other seasons.

## Driving it with Playwright

`node scripts/e2e-public-profile.ts` covers the above except the private play, which `tests/publicProfiles.test.ts`
checks. It can run again on the same QA app. It leaves six ratings on `Regress-QA-two`, two low ones on
`Regress-QA-one`, and the page off.

## Gotcha

The page is a stored copy. A new rating shows on the next visit once the last build is 2 minutes old (signed in) or an
hour old (signed out), so don't expect it at once.
