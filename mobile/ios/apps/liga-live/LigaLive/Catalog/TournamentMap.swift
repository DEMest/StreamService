import MapKit
import SwiftUI

struct MapArea: Equatable {
  let bbox: String
  let zoom: Int

  // На узком экране MapKit даже для .rect(.world) может показать только часть долгот.
  static let world = MapArea(.init(center: .init(latitude: 0, longitude: 0),
                                   span: .init(latitudeDelta: 180, longitudeDelta: 360)), width: 512)

  init(_ region: MKCoordinateRegion, width: CGFloat) {
    let span = max(0.00001, region.span.longitudeDelta)
    let center = region.center
    func wrap(_ degrees: Double) -> Double {
      if degrees > 180 { return degrees - 360 }
      if degrees < -180 { return degrees + 360 }
      return degrees
    }
    let half = max(0.00001, region.span.latitudeDelta) / 2
    let west = span >= 360 ? -180 : wrap(center.longitude - span / 2)
    let east = span >= 360 ? 180 : wrap(center.longitude + span / 2)
    let bounds = [west, max(-90, center.latitude - half), east, min(90, center.latitude + half)]
    bbox = bounds.map { String(format: "%.6f", locale: Locale(identifier: "en_US_POSIX"), $0) }.joined(separator: ",")
    zoom = min(22, max(0, Int(log2(360.0 * max(1.0, Double(width)) / (256 * span)))))
  }
}

struct MapData: Decodable {
  struct Point: Decodable, Identifiable {
    let id: String
    let title: String
    let city: String?
    let lat: Double
    let lng: Double
    let marker: String?
  }

  struct Cluster: Decodable, Identifiable {
    let count: Int
    let firstEventId: String?
    let city: String?
    let lat: Double
    let lng: Double
    let marker: String?
    var id: String { "\(lat)/\(lng)" }
  }

  let points: [Point]
  let clusters: [Cluster]
  let truncated: Bool
  let coverage: Coverage?

  // На максимальном масштабе API возвращает даже совпадающие точки отдельно.
  // В MapKit верхний маркер закрыл бы остальные турниры по этому адресу.
  func groupingOverlaps() -> MapData {
    let places = Dictionary(grouping: points, by: { "\($0.lat)/\($0.lng)" })
    var singles = [Point]()
    var groups = clusters
    for point in points {
      let same = places["\(point.lat)/\(point.lng)"] ?? []
      if same.count < 2 { singles.append(point) }
      else if point.id == same.first?.id {
        groups.append(Cluster(count: same.count, firstEventId: point.id, city: point.city,
                              lat: point.lat, lng: point.lng, marker: point.marker))
      }
    }
    return MapData(points: singles, clusters: groups, truncated: truncated, coverage: coverage)
  }
}

struct TournamentMap: View {
  private struct Request: Equatable {
    let area: MapArea?
    let filters: CatalogQuery
  }

  @Environment(Viewer.self) private var viewer
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var filters = CatalogQuery(kind: .map)
  @State private var camera: MapCameraPosition = .region(MKCoordinateRegion(
    center: .init(latitude: 47, longitude: 50), span: .init(latitudeDelta: 90, longitudeDelta: 155)))
  @State private var worldwide = true
  @State private var area: MapArea?
  private var searchArea: MapArea? { worldwide ? .world : area }
  @State private var visibleRegion: MKCoordinateRegion?
  @State private var data = Resource<MapData>()
  @State private var group: MapData.Cluster?

  var body: some View {
    VStack(spacing: 0) {
      CatalogControls(filters: $filters).padding(12)
      GeometryReader { frame in
        Map(position: $camera, interactionModes: [.pan, .zoom]) {
          ForEach(data.value?.points ?? []) { point in
            Annotation(point.title, coordinate: .init(latitude: point.lat, longitude: point.lng)) {
              marker(point.marker, label: point.title, number: nil) { viewer.open(.event(point.id)) }
            }
          }
          ForEach(data.value?.clusters ?? []) { cluster in
            Annotation(cluster.city ?? "Турниры", coordinate: .init(latitude: cluster.lat, longitude: cluster.lng)) {
              marker(cluster.marker, label: "Турниров — \(cluster.count)", number: cluster.count) {
                if cluster.firstEventId != nil {
                  group = cluster
                } else {
                  let delta = 80 / pow(2.0, Double(searchArea?.zoom ?? 0))
                  worldwide = false
                  move(.region(MKCoordinateRegion(center: .init(latitude: cluster.lat, longitude: cluster.lng),
                                                   span: .init(latitudeDelta: delta, longitudeDelta: delta))))
                }
              }
            }
          }
        }
        .mapStyle(.standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll))
        .onMapCameraChange(frequency: .onEnd) {
          if camera.positionedByUser { worldwide = false }
          visibleRegion = $0.region
          area = MapArea($0.region, width: frame.size.width)
        }
        .overlay(alignment: .topTrailing) {
          HStack(alignment: .top) {
            Button {
              worldwide = true
              showWorld()
            } label: {
              Label("Весь мир", systemImage: "globe").font(.footnote.bold()).padding(.horizontal, 12)
            }
            .background(.regularMaterial, in: Capsule())
            VStack(spacing: 0) {
              Button { scale(0.5) } label: { Image(systemName: "plus") }.accessibilityLabel("Приблизить")
              Divider().frame(width: 28)
              Button { scale(2) } label: { Image(systemName: "minus") }.accessibilityLabel("Отдалить")
            }
            .background(.regularMaterial, in: .rect(cornerRadius: Layout.radius))
          }
          .buttonStyle(TextAction()).padding(12)
        }
        .overlay(alignment: .top) {
          if data.loading { ProgressView().padding(12).background(.regularMaterial, in: Circle()).padding(8) }
        }
      }
      if let error = data.error {
        RetryNotice(message: error, retry: load).padding(.horizontal)
      } else if let value = data.value {
        let count = value.points.count + value.clusters.reduce(0) { $0 + $1.count }
        VStack(alignment: .leading, spacing: 4) {
          Text(count > 0 ? "Турниров на карте — \(count)" : "В этой области турниров нет")
            .font(.subheadline.bold())
          if value.truncated { Text("Приблизьте карту или уточните фильтры").font(.footnote) }
          if let notice = value.coverage?.notice { Text(notice).font(.footnote).foregroundStyle(Color.muted) }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .task(id: Request(area: searchArea, filters: filters)) {
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { await load() }
    }
    .sheet(item: $group) { cluster in
      NavigationStack {
        Group {
          MapEvents(cluster: cluster, filters: filters)
        }
        .navigationTitle(cluster.city ?? "Турниры")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Закрыть") { group = nil } }
      }
      .presentationDetents([.medium, .large])
    }
  }

  private func move(_ position: MapCameraPosition) {
    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) { camera = position }
  }

  private func showWorld() {
    guard let result = data.value else { move(.rect(.world)); return }
    let locations = result.points.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
      + result.clusters.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
    if locations.count == 1, let point = locations.first {
      let delta: Double = result.clusters.isEmpty ? 3 : 55
      move(.region(.init(center: point, span: .init(latitudeDelta: delta, longitudeDelta: delta))))
    } else {
      move(locations.isEmpty ? .rect(.world) : .automatic)
    }
  }

  private func scale(_ factor: Double) {
    guard var region = visibleRegion else { return }
    worldwide = false
    region.span = .init(latitudeDelta: min(170, region.span.latitudeDelta * factor),
                        longitudeDelta: min(360, region.span.longitudeDelta * factor))
    move(.region(region))
  }

  private func marker(_ marker: String?, label: String, number: Int?, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Group {
        if let number { Text(String(number)).font(.headline) }
        else { Image(systemName: marker == "broadcasting" ? "dot.radiowaves.left.and.right" : "trophy.fill") }
      }
      .foregroundStyle(.white).frame(width: 44, height: 44).contentShape(Rectangle())
      .background(marker == "broadcasting" ? Color.liveRed : Color.copper, in: Circle())
      .overlay { Circle().strokeBorder(.white, lineWidth: 2) }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityIdentifier("mapMarker")
  }

  private func load() async {
    guard let area = searchArea else { return }
    await data.load(force: true) {
      var query = filters.query
      query.add("bbox", area.bbox)
      query.add("zoom", String(area.zoom))
      let result: MapData = try await API().request("public/map/events", query: query)
      return result.groupingOverlaps()
    }
    if worldwide && !Task.isCancelled && data.error == nil { showWorld() }
  }
}

private struct MapEvents: View {
  let cluster: MapData.Cluster
  let filters: CatalogQuery
  @State private var data = Resource<[MapData.Point]>()
  @Environment(\.dismiss) private var dismiss
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Page {
      if let items = data.value {
        ForEach(items) { event in
          Button {
            dismiss()
            viewer.open(.event(event.id))
          } label: {
            VStack(alignment: .leading, spacing: 6) {
              if event.marker == "broadcasting" { LiveBadge() }
              Text(event.title).font(.headline)
              if let city = event.city { Text(city).font(.footnote).foregroundStyle(Color.muted) }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("map-event-\(event.id)")
          .separatedRow()
        }
        if items.isEmpty { Text("Турниров не найдено") }
      } else if let error = data.error {
        RetryNotice(message: error, retry: load)
      } else { LoadingIndicator() }
    }
    .task { await load() }
  }

  private func load() async {
    await data.load {
      // На zoom 18 API раскрывает группу без потери фильтров карты.
      let region = MKCoordinateRegion(center: .init(latitude: cluster.lat, longitude: cluster.lng),
                                      span: .init(latitudeDelta: 0.0001, longitudeDelta: 0.0001))
      var query = filters.query
      query.add("bbox", MapArea(region, width: 390).bbox)
      query.add("zoom", "18")
      let result: MapData = try await API().request("public/map/events", query: query)
      return result.points.filter { $0.lat == cluster.lat && $0.lng == cluster.lng }
    }
  }
}
