import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

// Пользователь выбирает только одно изображение через системную панель.
// В запрос попадает квадратный JPEG без EXIF исходного снимка.
actor AvatarEncoder {
  func jpeg(_ data: Data) -> Data? {
    guard !Task.isCancelled, let source = CGImageSourceCreateWithData(data as CFData, nil),
          CGImageSourceGetCount(source) > 0 else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 1024
    ]
    guard let scaled = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let side = min(scaled.width, scaled.height)
    let square = CGRect(x: (scaled.width - side) / 2, y: (scaled.height - side) / 2, width: side, height: side)
    let result = NSMutableData()
    guard let crop = scaled.cropping(to: square),
          let output = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil) else {
      return nil
    }
    CGImageDestinationAddImage(output, crop, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
    guard CGImageDestinationFinalize(output), result.length <= 2 * 1024 * 1024 else { return nil }
    return result as Data
  }
}

struct AccountPhoto: View {
  let image: UIImage?
  let name: String
  let size: CGFloat

  var body: some View {
    Group {
      if let image {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        let initials = name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first)
        Text(String(initials).uppercased()).font(.title2.bold()).foregroundStyle(Color.copper)
          .lineLimit(1).minimumScaleFactor(0.5)
      }
    }
    .frame(width: size, height: size)
    .background(Color.copper.opacity(0.13)).clipShape(Circle())
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Фото профиля")
    .accessibilityIdentifier(image == nil ? "initials" : "profilePhoto")
    .accessibilityHidden(image == nil)
  }
}

struct ProfileEditor: View {
  let account: AccountSession
  let profile: Profile
  @Binding var avatar: UIImage?
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  @State private var selection: PhotosPickerItem?
  @State private var change = AccountSession.AvatarChange.keep
  @State private var preview: UIImage?
  @State private var preparing = false
  @State private var invalidPhoto = false

  init(account: AccountSession, profile: Profile, avatar: Binding<UIImage?>) {
    self.account = account
    self.profile = profile
    _avatar = avatar
    _name = State(initialValue: profile.displayName)
  }

  private var valid: Bool {
    guard let value = name.nonEmpty, value.unicodeScalars.count <= 80 else { return false }
    if case .keep = change { return value != profile.displayName }
    return true
  }

  private var photo: UIImage? {
    if case .keep = change { return avatar }
    return preview
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          AccountPhoto(image: photo, name: name, size: 96)
            .frame(maxWidth: .infinity)
          PhotosPicker(selection: $selection, matching: .images) {
            Label("Выбрать фото", systemImage: "photo").frame(minHeight: 44)
          }
          .accessibilityIdentifier("pickAvatar")
          if case .keep = change {
            if profile.avatarUrl != nil {
              Button("Удалить фото", role: .destructive) {
                change = .remove
                preview = nil
              }.frame(minHeight: 44)
            }
          } else {
            Button("Вернуть прежнее фото") {
              preview = nil
              change = .keep
            }.frame(minHeight: 44)
          }
          if invalidPhoto { Text("Не удалось открыть фото. Выберите другое.").foregroundStyle(Color.liveRed) }
        } footer: {
          Text("Фото и имя изменятся после сохранения.")
        }
        Section("Имя") {
          TextField("Имя", text: $name, prompt: Text("Имя").foregroundColor(.muted))
            .textContentType(.name).autocorrectionDisabled().submitLabel(.done)
            .formField()
            .accessibilityIdentifier("newDisplayName")
          if (name.nonEmpty?.unicodeScalars.count ?? 0) > 80 {
            Text("Не больше 80 символов").foregroundStyle(Color.liveRed)
          }
        }
        if let message = account.message { Text(message).foregroundStyle(Color.liveRed) }
      }
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("Профиль")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          if account.busy || preparing {
            ProgressView()
          } else {
            Button("Сохранить") { save() }.disabled(!valid)
          }
        }
      }
      .disabled(preparing || account.busy)
    }
    .presentationDragIndicator(.visible)
    .interactiveDismissDisabled(account.busy)
    .task(id: selection) {
      guard let selection else { return }
      preparing = true
      let bytes = try? await selection.loadTransferable(type: Data.self)
      guard !Task.isCancelled else { return }
      let jpeg = await AvatarEncoder().jpeg(bytes ?? Data())
      guard !Task.isCancelled else { return }
      preparing = false
      self.selection = nil
      if let jpeg, let image = UIImage(data: jpeg) {
        preview = image
        change = .replace(jpeg)
        invalidPhoto = false
      } else {
        invalidPhoto = true
      }
    }
  }

  private func save() {
    guard valid, !account.busy else { return }
    Task {
      await account.perform {
        try await account.editProfile(name: name, avatar: change)
        guard account.profileID == profile.id else { return }
        avatar = photo
        dismiss()
      }
    }
  }
}
