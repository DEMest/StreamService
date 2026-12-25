import Foundation
import Security

struct RefreshToken {
  let service: String

  private var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: service,
     kSecAttrAccount as String: "refreshToken"]
  }

  func read() throws -> String? {
    var options = query
    options[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(options as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = value as? Data,
          let token = String(data: data, encoding: .utf8), !token.isEmpty else { throw StorageError() }
    return token
  }

  func save(_ token: String) throws {
    let attributes: [String: Any] = [
      kSecValueData as String: Data(token.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    ]
    var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      let record = query.merging(attributes) { _, value in value }
      status = SecItemAdd(record as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw StorageError() }
  }

  func clear() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw StorageError() }
  }

  struct StorageError: Error {}
}
