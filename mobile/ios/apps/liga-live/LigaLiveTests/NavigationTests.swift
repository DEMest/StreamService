import MapKit
import Testing
@testable import LigaLive

@MainActor
struct NavigationTests {
  @Test func independentHistoriesReturnAndReselect() throws {
    let viewer = Viewer()
    #expect(viewer.tab == .home)
    viewer.open(.search)
    viewer.open(.organization("club"))
    viewer.select(.events)
    viewer.open(.event("cup"))
    viewer.select(.home)
    #expect(viewer.paths[.home] == [.search, .organization("club")])
    let live = Viewer.Live(tab: .home, route: .organization("club"), title: "Зал")
    viewer.open(.profile)
    viewer.select(.events)
    viewer.resume(live)
    #expect(viewer.tab == .home)
    #expect(viewer.paths[.home] == [.search, .organization("club")])
    viewer.select(.home)
    #expect(viewer.paths[.home] == [])
    #expect(viewer.paths[.events] == [.event("cup")])
    viewer.select(.home)
    #expect(viewer.scrollToTop == 1)
  }

  @Test func catalogOptionsResetOnlyConflictingKeys() {
    var events = CatalogQuery(kind: .events, text: " Кубок ", values: ["recordings": "1", "city": "Бердск"])
    events.quick = "broadcast"
    #expect(events.values["broadcast"] == "1")
    events.quick = "past"
    #expect(events.values["broadcast"] == nil)
    #expect(events.query.map(\.name) == ["catalog", "q", "city", "period", "recordings"])
    #expect(events.query.first { $0.name == "q" }?.value == "Кубок")
    events.values["from"] = "2026-03-03"
    events.values["to"] = "2026-03-01"
    #expect(events.validationError != nil)
    var athletes = CatalogQuery(kind: .athletes)
    athletes.quick = "uww"
    athletes.quick = "recordings"
    #expect(athletes.query.map(\.name) == ["recordings"])
    athletes.quick = ""
    #expect(athletes.query.isEmpty)
  }

  @Test func mapBoundsAreLocaleIndependentAndCrossDateLine() {
    let area = MapArea(.init(center: .init(latitude: 54.5, longitude: 179),
                             span: .init(latitudeDelta: 1, longitudeDelta: 4)), width: 390)
    #expect(area.bbox == "177.000000,54.000000,-179.000000,55.000000")
    #expect(area.zoom == 7)
  }
}
