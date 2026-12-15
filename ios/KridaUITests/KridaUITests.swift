import XCTest

extension XCUIElementSnapshot {
    fileprivate func firstButton(where matches: (any XCUIElementSnapshot) -> Bool) -> (any XCUIElementSnapshot)?
    {
        if elementType == .button, matches(self) { return self }
        for child in children {
            if let result = child.firstButton(where: matches) { return result }
        }
        return nil
    }
}

@MainActor final class KridaUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        if XCUIDevice.shared.orientation != .portrait { XCUIDevice.shared.orientation = .portrait }
    }

    private func tapVisibleMoreInfo(in app: XCUIApplication) throws {
        // Paging recycles links. Tap the visible button's actual center instead
        // of resolving an index that can refer to the previous page after rotation.
        let screen = try app.snapshot()
        let bounds = screen.frame
        let button = try XCTUnwrap(
            screen.firstButton {
                $0.label == "More Info" && !$0.frame.isEmpty && bounds.contains($0.frame)
            })
        let center = CGVector(
            dx: (button.frame.midX - bounds.minX) / bounds.width,
            dy: (button.frame.midY - bounds.minY) / bounds.height)
        app.coordinate(withNormalizedOffset: center).tap()
    }

    func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testBrowse() {
        let app = XCUIApplication()
        app.launchArguments = ["-isolatedLibrary", "-resetTestLibrary"]
        app.launch()
        let movies = app.buttons["Movies"]
        XCTAssertTrue(movies.waitForExistence(timeout: 35))
        sleep(3)
        capture("Discover")
        movies.tap()
        XCTAssertTrue(movies.wait(for: \.isSelected, toEqual: true, timeout: 8))
        capture("Movies")
        app.buttons["All"].firstMatch.tap()
        XCTAssertTrue(app.buttons["All"].firstMatch.isSelected)
        sleep(1)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32)).tap()
        let watch = app.buttons["Watch in Krida"]
        XCTAssertTrue(watch.waitForExistence(timeout: 10))
        sleep(2)
        capture("Details")
        let save = app.buttons["Save on this device"].firstMatch
        let remove = app.buttons["Remove from saved"].firstMatch
        XCTAssertTrue(save.wait(for: \.isHittable, toEqual: true, timeout: 8))
        save.tap()
        XCTAssertTrue(remove.wait(for: \.isHittable, toEqual: true, timeout: 8))
        remove.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 8))
        watch.tap()
        XCTAssertTrue(app.buttons["Close Krida"].waitForExistence(timeout: 10))
        app.buttons["Close Krida"].tap()
        XCTAssertTrue(watch.waitForExistence(timeout: 8))
    }

    func testSeries() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.buttons["TV Shows"].firstMatch.waitForExistence(timeout: 30))
        app.buttons["TV Shows"].firstMatch.tap()
        let hero = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'")).firstMatch
        XCTAssertTrue(hero.waitForExistence(timeout: 30))
        sleep(2)
        capture("Shows")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.34)).tap()
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 10))
        let episode = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Episode.'")).firstMatch
        XCTAssertTrue(episode.waitForExistence(timeout: 22))
        capture("Series detail")
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.48, dy: 0.78))
        from.press(
            forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.48, dy: 0.45)),
            withVelocity: .slow, thenHoldForDuration: 0.35)
        capture("Scrolled")
        episode.tap()
        XCTAssertTrue(app.buttons["Show in Krida"].waitForExistence(timeout: 6))
        capture("Episode")
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 8))
        let season = app.buttons["Season 1"].firstMatch
        if season.exists {
            season.tap()
            let next = app.buttons["Season 2"].firstMatch
            XCTAssertTrue(next.waitForExistence(timeout: 5))
            capture("Seasons")
            next.tap()
            XCTAssertTrue(app.buttons["Episode.S2 E1"].waitForExistence(timeout: 6))
            capture("Season two")
        }
    }

    func testChart() throws {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.buttons["Movies"].firstMatch.waitForExistence(timeout: 30))
        app.buttons["Movies"].firstMatch.tap()
        let chart = app.buttons["Top Chart: Movies"].firstMatch
        XCTAssertTrue(chart.waitForExistence(timeout: 30))
        scrollDown(app)
        capture("Charts")
        chart.tap()
        XCTAssertTrue(app.navigationBars["Top Chart: Movies"].waitForExistence(timeout: 8))
        sleep(1)
        capture("Movie ranking")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.28, dy: 0.27)).tap()
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 8))
    }

    private func scrollDown(_ app: XCUIApplication) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.51, dy: 0.79))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.51, dy: 0.32))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .default, thenHoldForDuration: 0.25)
    }

    private func searchForDune(in app: XCUIApplication) {
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        // The tab expands before its text field is ready for key events.
        let keyboard = app.keyboards.firstMatch
        if !keyboard.exists { search.tap() }
        if !keyboard.waitForExistence(timeout: 4) { search.tap() }
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8))
        for character in "Dune" {
            search.typeText(String(character))
        }
        XCTAssertEqual(search.value as? String, "Dune")
        search.typeText("\n")
    }

    func testSearch() {
        let app = XCUIApplication()
        app.launchArguments = ["-isolatedLibrary", "-resetTestLibrary"]
        app.launch()
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Action"].firstMatch.waitForExistence(timeout: 8))
        sleep(1)
        capture("Browse categories")
        searchForDune(in: app)
        let first = app.buttons["Dune"].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30))
        sleep(2)
        capture("Search")
        // The artwork directly above Save should zoom into the title.
        let save = app.buttons["Save on this device"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 6))
        save.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
            .withOffset(CGVector(dx: 0, dy: -38)).tap()
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 10))
        let cast = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Cast.'")).firstMatch
        for _ in 0..<4 {
            if cast.exists && app.frame.insetBy(dx: 0, dy: 110).contains(cast.frame) { break }
            scrollDown(app)
        }
        XCTAssertTrue(cast.waitForExistence(timeout: 12))
        let actor = cast.label
        sleep(2)
        capture("Cast and crew")
        cast.tap()
        XCTAssertTrue(app.staticTexts[actor].firstMatch.waitForExistence(timeout: 7))
        sleep(1)
        capture("Cast profile")
    }

    func testLibraryPersistenceAndSearchReturn() {
        let app = XCUIApplication()
        app.launchArguments = ["-isolatedLibrary", "-resetTestLibrary"]
        app.launch()
        app.buttons["Library"].firstMatch.tap()
        app.buttons["Search"].firstMatch.tap()
        searchForDune(in: app)
        let top = app.buttons["Dune"].firstMatch
        XCTAssertTrue(top.waitForExistence(timeout: 30))
        let save = app.buttons["Save on this device"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        save.tap()
        XCTAssertTrue(app.buttons["Remove from saved"].waitForExistence(timeout: 5))
        // The system Search role keeps a button for the preceding tab on the left.
        let library = app.buttons["Library"].firstMatch
        if UIDevice.current.userInterfaceIdiom == .phone {
            let field = app.searchFields.firstMatch
            let left = field.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            left.withOffset(CGVector(dx: -32, dy: 0)).tap()
        } else {
            XCTAssertTrue(library.wait(for: \.isHittable, toEqual: true, timeout: 6))
            library.tap()
        }
        let plan = app.buttons["Plan to watch"].firstMatch
        XCTAssertTrue(plan.waitForExistence(timeout: 6))
        capture("Saved on device")
        app.terminate()
        app.launchArguments = ["-isolatedLibrary"]
        app.launch()
        library.tap()
        plan.tap()
        XCTAssertTrue(top.waitForExistence(timeout: 6))
        top.tap()
        let more = app.navigationBars.buttons["More"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 6))
        more.tap()
        app.buttons["Watching"].firstMatch.tap()
        let status = app.buttons["Change watch status"].firstMatch
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.value as? String, "Watching")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["Plan to watch"].waitForExistence(timeout: 6))
        XCTAssertFalse(top.exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Watching"].firstMatch.tap()
        XCTAssertTrue(top.waitForExistence(timeout: 6))
        capture("Watching")
        top.press(forDuration: 1.0)
        let remove = app.buttons["Remove from Library"].firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout: 6))
        remove.tap()
        XCTAssertTrue(top.waitForNonExistence(timeout: 6))
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Dune"].firstMatch.waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["Dun"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Du"].firstMatch.exists)
        app.buttons["Clear recent searches"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Dune"].firstMatch.waitForNonExistence(timeout: 6))
    }

    // Read one accessibility snapshot per observation. Resolving every lazy
    // card separately can mix frames from before and after the same swipe.
    private func centeredFeature(in app: XCUIApplication) -> String? {
        guard let screen = try? app.snapshot() else { return nil }
        // A docked iPad sidebar shifts the carousel away from the screen's
        // midpoint. Check the amount of the page in view instead.
        return screen.firstButton { card in
            card.identifier.hasPrefix("Feature.") && !card.frame.isEmpty
                && card.frame.intersection(screen.frame).width >= card.frame.width * 0.96
        }?.identifier
    }

    private func nextFeature(in app: XCUIApplication, after previous: String, timeout: TimeInterval = 8)
        throws -> String
    {
        var next: String?
        let settled = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in
                guard let id = self.centeredFeature(in: app), id != previous else { return false }
                next = id
                return true
            }, object: nil)
        wait(for: [settled], timeout: timeout)
        return try XCTUnwrap(next)
    }

    func testCarouselAndReturn() throws {
        let app = XCUIApplication()
        app.launch()
        let pages = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'"))
        XCTAssertTrue(pages.firstMatch.waitForExistence(timeout: 30))
        let initial = try XCTUnwrap(centeredFeature(in: app))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.81, dy: 0.35))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.13, dy: 0.35))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .default, thenHoldForDuration: 0.1)
        let next = try nextFeature(in: app, after: initial)
        XCTAssertNotEqual(initial, next)
        capture("Carousel")
        try tapVisibleMoreInfo(in: app)
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 8))
        let summary = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'More about '")).firstMatch
        XCTAssertTrue(summary.waitForExistence(timeout: 20))
        summary.tap()
        XCTAssertTrue(app.navigationBars["About"].waitForExistence(timeout: 5))
        capture("About")
        app.buttons["Close"].firstMatch.tap()
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.008, dy: 0.46))
        edge.press(
            forDuration: 0.08, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.53)),
            withVelocity: .default, thenHoldForDuration: 0.1)
        XCTAssertTrue(app.buttons[next].waitForExistence(timeout: 7))
        XCTAssertTrue(app.buttons[next].isHittable)
    }

    func testLandscape() throws {
        let app = XCUIApplication()
        app.launch()
        let device = XCUIDevice.shared
        let original = device.orientation
        defer { device.orientation = original }
        device.orientation = .landscapeLeft
        let pages = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'"))
        XCTAssertTrue(pages.firstMatch.waitForExistence(timeout: 30))
        XCTAssertGreaterThan(app.frame.width, app.frame.height)
        sleep(2)
        capture("Wide Home")
        let first = try XCTUnwrap(centeredFeature(in: app))
        let next = app.buttons["Next featured title"].firstMatch
        XCTAssertTrue(next.wait(for: \.isHittable, toEqual: true, timeout: 6))
        next.tap()
        let second = try nextFeature(in: app, after: first)
        app.buttons["Previous featured title"].firstMatch.tap()
        XCTAssertEqual(try nextFeature(in: app, after: second), first)
        try tapVisibleMoreInfo(in: app)
        let watch = app.buttons["Watch in Krida"]
        XCTAssertTrue(watch.waitForExistence(timeout: 10))
        sleep(1)
        capture("Wide Details")
        XCTAssertTrue(watch.isHittable)
        device.orientation = .portrait
        XCTAssertTrue(watch.waitForExistence(timeout: 8))
        XCTAssertLessThan(app.frame.width, app.frame.height)
        capture("Portrait Details")
    }

    func testWideShelfNavigation() {
        let app = XCUIApplication()
        app.launchArguments = ["-isolatedLibrary", "-resetTestLibrary"]
        app.launch()
        let device = XCUIDevice.shared
        let original = device.orientation
        defer { device.orientation = original }
        device.orientation = .landscapeLeft
        let movies = app.buttons["Movies"].firstMatch
        XCTAssertTrue(movies.waitForExistence(timeout: 30))
        for _ in 0..<3 {
            if movies.isHittable { break }
            scrollDown(app)
        }
        movies.tap()
        XCTAssertTrue(movies.wait(for: \.isSelected, toEqual: true, timeout: 6))
        let next = app.buttons["Next in Top Chart: Movies"].firstMatch
        let previous = app.buttons["Previous in Top Chart: Movies"].firstMatch
        for _ in 0..<3 {
            if next.isHittable { break }
            scrollDown(app)
        }
        XCTAssertTrue(next.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(previous.isEnabled)
        capture("Wide shelf")
        next.tap()
        XCTAssertTrue(previous.wait(for: \.isEnabled, toEqual: true, timeout: 6))
        capture("Wide shelf advanced")
        previous.tap()
        XCTAssertTrue(previous.wait(for: \.isEnabled, toEqual: false, timeout: 6))
        XCTAssertTrue(next.isEnabled)
        // Scrolling down collapses the system tab bar to the current tab.
        // Scroll back toward the header to reveal the other tabs.
        // An iPad can expose Party as a sidebar row rather than a tab button.
        let party = app.descendants(matching: .any)["Party"].firstMatch
        if !party.isHittable {
            let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.23))
            top.press(
                forDuration: 0.08, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.88))
            )
        }
        XCTAssertTrue(party.wait(for: \.isHittable, toEqual: true, timeout: 6))
        party.tap()
        XCTAssertTrue(app.buttons["Open party lobby"].wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertTrue(app.buttons["Join with a link"].isHittable)
        capture("Wide Party")
    }

    func testTabsAndCollections() {
        let app = XCUIApplication()
        app.launchArguments = ["-isolatedLibrary", "-resetTestLibrary"]
        app.launch()
        let pages = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'"))
        XCTAssertTrue(pages.firstMatch.waitForExistence(timeout: 32))
        sleep(2)
        capture("Home")
        XCTAssertFalse(app.navigationBars["Home"].exists)
        XCTAssertFalse(app.tabBars.buttons["Movies"].exists)
        XCTAssertFalse(app.tabBars.buttons["TV Shows"].exists)
        app.buttons["Library"].firstMatch.tap()
        let saved = app.buttons["Plan to watch"].firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 8))
        XCTAssertFalse(app.navigationBars["Library"].exists)
        capture("Library")
        saved.tap()
        XCTAssertTrue(app.navigationBars["Plan to watch"].waitForExistence(timeout: 5))
        capture("Collection")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Party"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Open party lobby"].waitForExistence(timeout: 5))
        sleep(1)
        capture("Party")
        app.buttons["Join with a link"].tap()
        let field = app.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("https://example.org/watch/room")
        XCTAssertFalse(app.buttons["Join party"].firstMatch.isEnabled)
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        let profile = app.buttons["Profile"].firstMatch
        XCTAssertTrue(profile.wait(for: \.isHittable, toEqual: true, timeout: 6))
        profile.tap()
        XCTAssertTrue(app.buttons["My Krida"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.switches["Autoplay Previews"].exists)
        capture("Profile")
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Action"].firstMatch.waitForExistence(timeout: 6))
        sleep(2)
        capture("Explore")
        XCTAssertTrue(app.searchFields.firstMatch.exists)
        XCTAssertFalse(app.navigationBars["Search"].exists)
        app.buttons["Action"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Language"].firstMatch.waitForExistence(timeout: 25))
        sleep(1)
        capture("Genre")
        app.buttons["Language"].firstMatch.tap()
        app.buttons["Telugu"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Popular Telugu action movies and shows"].waitForExistence(timeout: 25))
        capture("Tag mix")
    }

    private func openTestProfile() throws -> (XCUIApplication, XCUIElement) {
        let env = ProcessInfo.processInfo.environment
        guard let port = env["KRIDA_TEST_PORT"], UInt16(port) != nil else {
            throw XCTSkip("Requires the local Krida QA server")
        }
        let app = XCUIApplication()
        app.launchArguments = ["-qaPort", port]
        app.launch()
        app.buttons["Library"].firstMatch.tap()
        let library = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Krida library'")).firstMatch
        XCTAssertTrue(library.waitForExistence(timeout: 10))
        library.tap()
        let profile = app.buttons["Regress-QA-one"]
        let plan = app.links.matching(NSPredicate(format: "label CONTAINS %@", "Plan to watch")).firstMatch
        if !plan.waitForExistence(timeout: 4), profile.waitForExistence(timeout: 20) {
            profile.tap()
            let field = app.secureTextFields.firstMatch
            XCTAssertTrue(field.waitForExistence(timeout: 8))
            field.tap()
            field.typeText(try XCTUnwrap(env["KRIDA_TEST_PASSWORD"]))
            app.buttons["Sign in"].firstMatch.tap()
        }
        XCTAssertTrue(plan.waitForExistence(timeout: 25))
        return (app, plan)
    }

    func testPartyHandoff() throws {
        let (app, _) = try openTestProfile()
        app.buttons["Close Krida"].tap()
        app.buttons["Party"].firstMatch.tap()
        app.buttons["Open party lobby"].tap()
        let start = app.buttons["Start without inviting anyone"].firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 25))
        capture("Party controls")
        app.buttons["Close Krida"].tap()
        XCTAssertTrue(app.buttons["Open party lobby"].waitForExistence(timeout: 5))
    }

    func testEpisodeHandoff() throws {
        let (app, _) = try openTestProfile()
        app.buttons["Close Krida"].tap()
        app.buttons["Home"].firstMatch.tap()
        XCTAssertTrue(app.buttons["TV Shows"].firstMatch.waitForExistence(timeout: 30))
        app.buttons["TV Shows"].firstMatch.tap()
        let feature = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'")).firstMatch
        XCTAssertTrue(feature.waitForExistence(timeout: 30))
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.49, dy: 0.32)).tap()
        let first = app.buttons["Episode.S1 E1"]
        XCTAssertTrue(first.waitForExistence(timeout: 20))
        scrollDown(app)
        first.swipeLeft()
        let second = app.buttons["Episode.S1 E2"].firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 6))
        second.tap()
        let handoff = app.buttons["Show in Krida"]
        XCTAssertTrue(handoff.waitForExistence(timeout: 8))
        handoff.tap()
        let target = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Play S1 E2,'")).firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 30))
        XCTAssertTrue(target.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertTrue(app.buttons["Close Krida"].exists)
        capture("QA selected episode")
    }

    func testLocalProfile() throws {
        let (app, plan) = try openTestProfile()
        capture("QA library")
        plan.tap()
        let movie = app.links.matching(NSPredicate(format: "label CONTAINS %@", "· Movie")).firstMatch
        XCTAssertTrue(movie.waitForExistence(timeout: 12))
        movie.tap()
        let play = app.buttons.matching(NSPredicate(format: "label == 'Play' OR label BEGINSWITH 'Resume'"))
            .firstMatch
        XCTAssertTrue(play.waitForExistence(timeout: 30))
        capture("QA movie")
        play.tap()
        let pause = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Pause'")).firstMatch
        // A touch screen hides the transport buttons while the video is playing.
        for _ in 0..<5 {
            if pause.waitForExistence(timeout: 3) { break }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.49, dy: 0.4)).tap()
        }
        XCTAssertTrue(pause.waitForExistence(timeout: 3))
        capture("QA playback")
        XCTAssertFalse(app.buttons["Close Krida"].exists)
    }
}

// Additional simulator checks for placement, gesture continuity and accessible sizing.
extension KridaUITests {
    func testAutomaticWrap() throws {
        try XCTSkipIf(
            UIAccessibility.isReduceMotionEnabled || UIAccessibility.isVoiceOverRunning,
            "The carousel pauses automatic paging for Reduce Motion and VoiceOver.")
        let app = XCUIApplication()
        app.launch()
        let pages = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'"))
        XCTAssertTrue(pages.firstMatch.waitForExistence(timeout: 30))
        let first = try XCTUnwrap(centeredFeature(in: app))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.34))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.18, dy: 0.34))
        var visited = Set([first])
        var current = first
        for _ in 0..<10 {
            start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .default, thenHoldForDuration: 0.1)
            current = try nextFeature(in: app, after: current)
            if current == first { break }
            XCTAssertTrue(visited.insert(current).inserted)
        }
        XCTAssertGreaterThan(visited.count, 1)
        XCTAssertEqual(current, first)
        capture("Looped")
        _ = try nextFeature(in: app, after: first, timeout: 18)
        capture("Advanced")
    }

    func testAccessibleText() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-UIPreferredContentSizeCategoryName", UIContentSizeCategory.accessibilityExtraExtraLarge.rawValue,
        ]
        app.launch()
        let feature = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Feature.'")).firstMatch
        XCTAssertTrue(feature.waitForExistence(timeout: 30))
        sleep(2)
        capture("Large Text")
        XCTAssertGreaterThan(app.buttons["What to Watch"].firstMatch.frame.height, 35)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).tap()
        XCTAssertTrue(app.buttons["Watch in Krida"].waitForExistence(timeout: 10))
        sleep(1)
        capture("Large Text Detail")
    }
}
