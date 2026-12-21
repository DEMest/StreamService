import MapKit
import SwiftUI

struct MapArea: Equatable {
  let bbox: String
  let zoom: Int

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

private struct MapData: Decodable {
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
  @State private var area: MapArea?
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
                  let delta = 80 / pow(2.0, Double(area?.zoom ?? 0))
                  withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) {
                    camera = .region(MKCoordinateRegion(center: .init(latitude: cluster.lat, longitude: cluster.lng),
                                                        span: .init(latitudeDelta: delta, longitudeDelta: delta)))
                  }
                }
              }
            }
          }
        }
        .mapStyle(.standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll))
        .onMapCameraChange(frequency: .onEnd) { area = MapArea($0.region, width: frame.size.width) }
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
    .task(id: Request(area: area, filters: filters)) {
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { await load() }
    }
    .sheet(item: $group) { cluster in
      NavigationStack {
        Group {
          if let city = cluster.city {
            MapEvents(city: city, filters: filters)
          } else if let id = cluster.firstEventId {
            Button("Открыть турнир") { group = nil; viewer.open(.event(id)) }
          }
        }
        .navigationTitle(cluster.city ?? "Турниры")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Закрыть") { group = nil } }
      }
      .presentationDetents([.medium, .large])
    }
  }

  private func marker(_ marker: String?, label: String, number: Int?, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Group {
        if let number { Text(String(number)).font(.headline) }
        else { Image(systemName: marker == "broadcasting" ? "dot.radiowaves.left.and.right" : "trophy.fill") }
      }
      .foregroundStyle(.white).frame(width: 44, height: 44)
      .background(marker == "broadcasting" ? Color.liveRed : Color.copper, in: Circle())
      .overlay { Circle().strokeBorder(.white, lineWidth: 2) }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }

  private func load() async {
    guard let area else { return }
    await data.load(force: true) {
      var query = filters.query
      query.add("bbox", area.bbox)
      query.add("zoom", String(area.zoom))
      return try await API().request("public/map/events", query: query)
    }
  }
}

private struct MapEvents: View {
  let city: String
  let filters: CatalogQuery
  @State private var pager = CardPager<Event>()
  @Environment(\.dismiss) private var dismiss
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Page {
      ForEach(pager.items) { event in
        Button {
          dismiss()
          viewer.open(.event(event.id))
        } label: {
          VStack(alignment: .leading, spacing: 4) {
            Text(event.title).font(.headline)
            Text(event.details).font(.footnote).foregroundStyle(Color.muted)
          }
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        Divider()
      }
      PageEnd(pager: pager, load: load)
      if !pager.initial && pager.items.isEmpty && !pager.failed { Text("Турниров не найдено") }
    }
    .task { await load(false) }
  }

  private func load(_ more: Bool) async {
    await pager.load(more: more) { cursor in
      var query = filters.query.filter { !["city", "birthYearFrom", "birthYearTo"].contains($0.name) }
      query.add("city", city)
      query.add("cursor", cursor)
      return try await API().request("public/events", query: query)
    }
  }
}
