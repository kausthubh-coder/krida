# Krida — product feel

**Who:** two friends (Kausthubh and one friend). Each has a profile with a password. They know the app well after a week.

**How often:** a few evenings a week, one long session at a time (an episode or a film, 30–180 min). Most time is spent in
the player; browsing is short and goal-directed ("put on Dune", "next episode").

**State of mind:** relaxed, social, a little impatient between "I want to watch X" and the picture starting.

**Three words:** cinematic, calm, together.

## Dials

- **Density: comfortable.** Big artwork, generous gaps, 44px touch targets. Lists of sources are the one dense place
  (people scan them), so rows there are compact but still 48px tall.
- **Pace: instant for frequent, animated for rare.** Hover, tabs, player controls: instant or ≤150ms. Opening a title,
  the source sheet, joining a party: 200–300ms with `--ease-snappy`. Exits are half as long.
- **Tone: quiet, artwork leads.** Neutrals tinted warm (hue 60, chroma ≤0.012). No hue for the brand: the accent is
  light, a white pill for the primary action (Play) and a white glow for the current selection, so the only color in
  the frame is the artwork's. Status colors only for status.

## Novelty budget

Spent on three rare moments: an invite arriving (soft two-note chime + toast that stays until answered), both
people landing in the same room (a short "you're watching together" moment), and opening Wrapped (a scrollable
retrospective with oversized type, artwork and a downloadable card). Wrapped follows the reader's scroll without
autoplay or forced pacing. Everyday Library tabs and charts stay quiet.

## Rules

- Dark only. It is a cinema app; the page is `oklch(0.145 …)`, never #000, and surfaces get lighter as they rise.
- Artwork has fixed aspect ratios (posters 2:3, backdrops 16:9) and a 10% inset outline; missing art has a designed
  fallback, never a grey hole.
- Every wait over 1s says what it is doing ("Finding sources…", "Adding to TorBox…", "Starting stream…").
- Secrets (TorBox key, AIOStreams credentials, playback URLs) never reach the browser.
- Liquid glass only floats: the nav dock and phone tab bar, buttons on artwork, menus, sheets, toasts and player
  chrome (`glass`, or `glass-thick` for panels you read). Rows, cards and Play stay solid. Never glass inside glass.
  Panels float with a margin and rounded corners (sheets, the Party panel), with artwork running on beneath them.
  Over video the glass is clearer and the controls are two small capsules, never a bar across the picture.
- Small glass controls refract (`refract`): the picture bends at their rim and stays straight in the middle. Panels
  you read stay frosted. A group of secondary actions is one glass toolbar of plain buttons (the title page), not a
  row of glass pills. Floating bars get a scroll edge: what passes under them dims, so their glass can stay clear.
  Settings → Solid surfaces turns all glass into the plain overlay surface.
- Glass is paid for on the GPU each frame something behind or inside it changes. Nothing repeated gets it (cards use
  a scrim), hidden glass isn't drawn (`hidden`/`invisible`, never just `opacity-0`), fades go on the glass itself
  (an opacity ancestor stops its blur), things that move inside glass move on transforms on their own layer (the
  lens), and the page's glass stops blurring under an open sheet. Over playing video: at most three panes.
- The selected item in bars and segmented controls is a lens that slides on a spring (`useLiquidLens`). Things that
  change shape use `--ease-spring`; hover and tab text stay instant.
- A phone held sideways (`short:` in styles.css) gets the tab bar as a rail at the left, never the desktop dock:
  the height is the scarce side there, and Play stays on the first screen. On touch, the picture behaves like
  every streaming app: a tap shows or hides the controls, a double tap on a side skips 10 seconds, holding and
  dragging the left side sets brightness and the right side volume, swiping up the middle goes full screen and turns
  the phone sideways, and it stays sideways from one episode to the next.
- A phone only plays sideways. Play goes full screen and turns the phone where the browser can (Android); held
  upright anyway (an iPhone, or auto-rotate off), the room is drawn turned on its side. Its controls sit as YouTube's
  and Nuvio's do: Back, the title and the buttons across the top, back 10 / play / forward 10 over the middle of the
  picture, brightness and volume as sliders at the left and right edges, and only the timeline along the bottom. A
  page can't reach the phone's backlight or volume: brightness dims or lifts the picture, volume is the player's own,
  and an iPhone has no volume slider.
- On a phone held upright, a row shows three posters and a sliver of the fourth, as Netflix does, and a search shows
  three across. A long press on a poster opens its peek (Play, Details, Plan to watch, Rate): the actions a mouse
  finds by hovering, which touch otherwise had only on the title page. A tap still opens the title.
- Installed from the home screen, Krida behaves like an app: an iPhone opens on a dark launch screen, it says when
  you're offline instead of spinning, and it offers a reload when a newer build is live (never in the player).
  Settings → Display has Install where the browser allows it, and the Share steps on an iPhone.
- Earn its place. Show each fact once per screen (no year on the card and again beside it) and give each surface one
  main action. A source icon on every episode, or a pill for every filter, is noise.
- Reuse before you style. The same element looks the same everywhere: one source icon, one row style, one title font
  in the player, chat and party alike. Find the existing component before drawing a new one.
- A redesign is visibly different. When asked to redesign, show two directions as mockups or screenshots, not a
  restyle of what's there. Nuvio and Hayase are the bar.
