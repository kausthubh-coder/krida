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
- As the other profile: "You gave it N" under posters, how often you agree, and the "Where you differ" sort.
- Off, or a wrong handle: "This profile isn't public".
- A title with any private play is missing from the page, also when Simkl has it.

## Driving it with Playwright

`node scripts/e2e-public-profile.ts` covers the above except the private play, which `tests/publicProfiles.test.ts`
checks. It can run again on the same QA app. It leaves six ratings on `Regress-QA-two` and the page off.

## Gotcha

The page is a stored copy. A new rating shows on the next visit once the last build is 2 minutes old (signed in) or an
hour old (signed out), so don't expect it at once.
