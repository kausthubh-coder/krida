# Krida for iOS

Open [Krida.xcodeproj](Krida.xcodeproj) in Xcode 26. Select the Krida scheme, choose an iPhone or iPad simulator running iOS or iPadOS 26 or later, and press ⌘R. There are no third-party build dependencies. Internet access is needed for the live catalog, artwork and playback.

To run on your iPhone, open Signing & Capabilities on the Krida app target and choose your development team. Give the target a unique bundle identifier if your team requires one. Select your phone and press ⌘R. An unsigned device build needs your signature and a provisioning profile before installation. No signing identity, profile or account password is included.

## Browse

- Home, Library, Party and Profile share the tab bar. Search sits separately. On iPhone, tap Search to expand it, then tap the icon to its left to return to the previous tab. On iPad, use the system tab bar or sidebar.
- Swipe the featured titles in Home. Tap a dot to jump, tap the artwork or **More Info** to open a title, and swipe back to return. Use All, Movies, TV Shows or Anime below the artwork to change the feed. In landscape and on wide iPad windows, the arrows move between featured titles or through a row of cards.
- Tap a shelf heading for the full grid. Press and hold a poster or landscape card to change its watch status or share it.
- Search accepts titles, people and combinations such as “Telugu comedy”. Pick a genre or language, then refine the results by genre, language, decade, rating and sort order. Search keeps up to eight recent successful queries on the device. Tap **Clear** beside them to remove them.
- On a show, choose a season and tap an episode to see its synopsis. **Show in Krida** asks the site to reveal that episode when the title page is available. The site controls playback and availability.
- The plus button adds a title to **Plan to watch** on this device. Existing Watchlist entries appear there. You can also mark titles as Watching, Watched or On hold. Library lets you search, sort and filter each collection. These lists are shared by anyone using the app on the same device. **Krida Library** opens the signed-in profile’s separate lists, ratings and history.
- In Party, open the lobby to see Krida’s party controls or paste a Krida watch or guest link. Opening the lobby sends no invites. If a friend is already watching, use the site's party button to join or ask to join.
- Open Profile for the synced library, personal files, TV remote, settings and **Autoplay Previews**. Muted previews begin after a short pause on the active featured title when a trailer is available. Automatic requests disallow cellular, expensive and constrained network connections. Reduce Motion and VoiceOver stop automatic paging and previews. Low Power Mode and the system video autoplay preference also suppress previews.

## Watch

**Watch in Krida** opens the selected title with the site's own Play or Resume controls, watch status and party actions. An authorized Krida profile and working server-side providers are required. Full-length video, sign-in, watch parties, settings, files and synced history use a persistent WKWebView. Those screens keep the site's interface and motion.

Manual trailers use AVKit when Krida supplies a playable file. A YouTube link is offered where available if playback fails. Media controls, AirPlay and Picture in Picture support depend on the device and stream. iOS controls device volume.

Long-press the app icon for Search or Library. App links include `krida://home`, `krida://movies`, `krida://shows`, `krida://anime`, `krida://search?q=Dune`, `krida://library`, `krida://party`, `krida://profile` and `krida://title/movie/tt1160419`. Shared HTTPS links remain usable in a browser. Associated Domains and server-side Universal Links are not configured.

## Implementation

The iOS target uses Krida’s maskable app icon. SwiftUI provides iOS 26 Liquid Glass, adaptive tabs, scroll-driven artwork, system zoom navigation, sheets, context menus and haptic feedback. The featured carousel uses UIKit page control progress and AVFoundation.

The catalog, search, credits and trailer locations use Krida's endpoints. Metadata comes from Cinemeta and Kitsu. Artwork loads from the catalog's providers and Metahub. The last successful catalog is cached locally. An isolated WebKit script reports page readiness, player state and taps so the app can hide its close button, prevent sleep during playback and provide haptics. It can reveal a selected episode or open the party panel. It never starts playback, accepts invitations or reads credentials.

The service origin is in `Krida/Catalog.swift`. For a private deployment, point it at your HTTPS Krida host and configure its backend separately. Review the hosted site's data collection, rights to content and branding, and privacy disclosures before distribution.

## Checks

Run ⌘U on an iPhone simulator for the UI tests. Automatic paging is tested when Reduce Motion and VoiceOver are off. The browsing checks depend on live catalog and metadata availability. The rotation check can also be run on iPad.

The profile, party and episode tests use the repository’s throwaway QA server. They exercise the seeded Regress-QA-one profile, its library, party controls, episode selection and the sample player. The loopback override and isolated test library are compiled only in Debug.

To include those tests, run the following from the repository root with Node 24, dependencies installed (`npm ci`) and an iPhone 17 simulator available. The temporary QA session must be stopped before starting another one.

```sh
(
  set -e
  npm run qa -- up
  trap 'npm run qa -- down' EXIT
  export TEST_RUNNER_KRIDA_TEST_PORT="$(node -p 'new URL(require("./.qa/session.json").url).port')"
  export TEST_RUNNER_KRIDA_TEST_PASSWORD="$(node -p 'require("./.qa/session.json").profiles[0].password')"
  xcodebuild -project ios/Krida.xcodeproj -scheme Krida \
    -destination 'platform=iOS Simulator,name=iPhone 17' \
    -parallel-testing-enabled NO test
)
```

Keep local QA output and test attachments private. No Apple signing team or provider credentials are required for this simulator run. Live content playback needs a separate check with an authorized profile on a physical device.
