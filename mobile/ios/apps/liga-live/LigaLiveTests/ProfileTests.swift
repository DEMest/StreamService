import Testing
import UIKit
@testable import LigaLive

@MainActor
struct ProfileTests {
  private func sample() -> Data {
    let size = CGSize(width: 720, height: 480)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).pngData { drawing in
      UIColor.systemOrange.setFill()
      drawing.fill(CGRect(origin: .zero, size: size))
    }
  }

  @Test func avatarConvertsPhotoToBoundedSquareJPEG() async throws {
    let encoder = AvatarEncoder()
    #expect(await encoder.jpeg(Data("текст".utf8)) == nil)
    let data = await encoder.jpeg(sample())
    let jpeg = try #require(data)
    #expect(jpeg.starts(with: [0xff, 0xd8, 0xff]))
    #expect(jpeg.count <= 2 * 1024 * 1024)
    let decoded = try #require(UIImage(data: jpeg))
    #expect(decoded.size == CGSize(width: 480, height: 480))
  }

  @Test func mutationsRequireAnActiveAccount() async throws {
    let client = AccountSession(api: API { _ in
      Issue.record("Гостевой запрос на изменение профиля")
      throw URLError(.badServerResponse)
    })
    await #expect(throws: URLError.self) { try await client.editProfile(name: "Новое имя", avatar: .remove) }
  }

  @Test func uploadUsesMultipartFileAndAuthorization() async throws {
    let data = await AvatarEncoder().jpeg(sample())
    let jpeg = try #require(data)
    let api = API { request in
      let url = try #require(request.url)
      #expect(url.path == "/v1/me/avatar")
      #expect(request.httpMethod == "PUT")
      #expect(request.value(forHTTPHeaderField: "X-Client") == "app")
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer viewer")
      let type = try #require(request.value(forHTTPHeaderField: "Content-Type"))
      #expect(type.hasPrefix("multipart/form-data; boundary="))
      let boundary = try #require(type.split(separator: "=").last)
      let header = "Content-Disposition: form-data; name=\"file\"; filename=\"avatar.jpg\""
      var body = Data("--\(boundary)\r\n\(header)\r\nContent-Type: image/jpeg\r\n\r\n".utf8)
      body.append(jpeg)
      body.append(Data("\r\n--\(boundary)--\r\n".utf8))
      #expect(request.httpBody == body)
      return (Data(), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
    }
    let _: Data = try await api.request("me/avatar", body: .avatar(jpeg), access: "viewer", method: "PUT")
  }

  #if DEMO
  @Test(.enabled(if: ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"]?.isEmpty == false))
  func demoReplacesReadsAndRemovesAccountPhoto() async throws {
    try #require(API.base.host == "127.0.0.1" && API.base.port == 3102)
    let token = RefreshToken(service: "LigaLiveTests.\(UUID())")
    defer { try? token.clear() }
    let client = AccountSession(token: token)
    let password = try #require(ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"])
    try await client.login(email: "photo@example.org", password: password)
    let data = await AvatarEncoder().jpeg(sample())
    let photo = try #require(data)
    try await client.editProfile(name: "Фото", avatar: .replace(photo))
    let uploaded: Data = try await client.viewerRequest("me/avatar")
    #expect(uploaded.starts(with: [0xff, 0xd8, 0xff]))
    #expect(UIImage(data: uploaded)?.size == CGSize(width: 320, height: 320))
    try await client.editProfile(name: "Фото", avatar: .remove)
    let profile: Profile = try await client.viewerRequest("me")
    #expect(profile.avatarUrl == nil)
    await #expect(throws: APIError.self) {
      let _: Data = try await client.viewerRequest("me/avatar")
    }
    await client.logout()
  }
  #endif
}
