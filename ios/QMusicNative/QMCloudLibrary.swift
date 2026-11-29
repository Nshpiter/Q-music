import Foundation
import CryptoKit
import Security

private struct CloudProfiles: Codable {
  var active = "s3"
  var profiles = [String: [String: String]]()

  private static let keychain: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "QMusic") + ".cloud-library",
    kSecAttrAccount as String: "profiles.v1"
  ]

  static func read() throws -> Self {
    var query = keychain
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return Self() }
    guard status == errSecSuccess, let data = result as? Data else { throw CloudError("无法读取钥匙串中的云服务配置（\(status)）") }
    return try JSONDecoder().decode(Self.self, from: data)
  }

  func save() throws {
    let attributes: [String: Any] = [
      kSecValueData as String: try JSONEncoder().encode(self),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    ]
    var status = SecItemUpdate(Self.keychain as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(Self.keychain.merging(attributes) { _, new in new } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw CloudError("无法保存云服务配置（\(status)）") }
  }

  func visible() throws -> String {
    var visible: [String: Any] = profiles[active] ?? [:]
    visible.removeValue(forKey: "secretKey")
    visible["provider"] = active
    visible["configured"] = profiles[active] != nil
    return String(decoding: try JSONSerialization.data(withJSONObject: visible), as: UTF8.self)
  }

  func storage() throws -> CloudStorage {
    guard let config = profiles[active] else { throw CloudError("请先配置云服务") }
    return try CloudStorage(config)
  }
}

private struct CloudSong: Codable {
  let id: String, name: String, singer: String, fileName: String, playlist: String
  let size: Int
  static let extensions = Set(["mp3", "flac", "wav", "m4a", "aac", "ogg", "ape"])
  static func validID(_ value: String) -> Bool {
    return value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }
}

@objc(CloudLibraryModule)
final class QMCloudLibrary: NSObject {
  typealias Resolve = (Any?) -> Void
  typealias Reject = (String?, String?, NSError?) -> Void
  private let configQueue = DispatchQueue(label: "QMusic.cloud.profiles")
  private let backupLimit = 8 * 1024 * 1024
  // 加密音频需要同时驻留密文与明文。限定单曲内存用量，大文件原样上传可以使用文件映射。
  private func audioLimit(_ password: String) -> Int { password.isEmpty ? 1024 * 1024 * 1024 : 96 * 1024 * 1024 }
  @objc static func requiresMainQueueSetup() -> Bool { false }

  private func run(_ code: String, _ resolve: @escaping Resolve, _ reject: @escaping Reject, _ operation: @escaping () async throws -> Any?) {
    Task {
      do { resolve(try await operation()) }
      catch { reject(code, error.localizedDescription, error as NSError) }
    }
  }

  private func storage() throws -> CloudStorage {
    try configQueue.sync { try CloudProfiles.read().storage() }
  }
  private func checkPassword(_ password: String, required: Bool = false) throws {
    if password.isEmpty && !required { return }
    guard (8...1024).contains(password.utf16.count) else { throw CloudError("请填写 8 至 1024 位的加密口令") }
  }
  private func backupID(_ value: String) -> Bool {
    value.utf8.count == 34 && value.range(of: #"^[0-9]{13}-[a-f0-9]{16}\.qmc$"#, options: .regularExpression) != nil
  }
  private func backupFolder(_ store: CloudStorage) -> String { store.prefix + "qmusic-cloud/config/v1/" }
  private func songFolder(_ store: CloudStorage, _ password: String, _ kind: String) -> String {
    store.prefix + (password.isEmpty ? "qmusic-cloud/standard/v1/" : "qmusic-cloud/v1/") + kind + "/"
  }
  private func validateBackup(_ data: Data) throws {
    guard data.count <= backupLimit,
          let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          object["format"] as? String == "qmusic-config", object["version"] as? Int == 1 else {
      throw CloudError("配置备份格式无效或超过 8 MB")
    }
  }
  private func readSong(_ id: String, _ store: CloudStorage, _ password: String) async throws -> CloudSong {
    guard CloudSong.validID(id) else { throw CloudError("云端歌曲编号无效") }
    let key = songFolder(store, password, "meta") + id + ".qmc"
    let (remote, _) = try await store.request("GET", key: key, limit: 65536)
    let song = try JSONDecoder().decode(CloudSong.self, from: CloudCipher.open(remote, password))
    guard song.id == id, song.size > 0,
          CloudSong.extensions.contains((song.fileName as NSString).pathExtension.lowercased()) else { throw CloudError("云端歌曲信息无效") }
    return song
  }

  @objc(getConfig:reject:)
  func getConfig(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_config", resolve, reject) { try self.configQueue.sync { try CloudProfiles.read().visible() } }
  }
  @objc(selectProvider:resolve:reject:)
  func selectProvider(_ provider: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_config", resolve, reject) {
      try self.configQueue.sync {
        guard ["s3", "webdav"].contains(provider) else { throw CloudError("不支持的远程服务") }
        var state = try CloudProfiles.read()
        state.active = provider
        try state.save()
        return try state.visible()
      }
    }
  }
  @objc(saveConfig:resolve:reject:)
  func saveConfig(_ raw: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_config", resolve, reject) {
      try self.configQueue.sync {
        guard let fields = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] else { throw CloudError("云服务配置无效") }
        var config = [String: String]()
        for field in ["provider", "endpoint", "accessKey", "secretKey", "bucket", "region", "prefix"] {
          config[field] = fields[field] as? String ?? ""
        }
        guard let provider = config["provider"] else { throw CloudError("请选择云服务") }
        var state = try CloudProfiles.read()
        if config["secretKey", default: ""].isEmpty, let previous = state.profiles[provider],
           previous["endpoint"] == config["endpoint"], previous["accessKey"] == config["accessKey"] { config["secretKey"] = previous["secretKey"] }
        _ = try CloudStorage(config)
        state.profiles[provider] = config
        state.active = provider
        try state.save()
      }
      return nil
    }
  }

  @objc(generateBackupKey:reject:)
  func generateBackupKey(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_backup", resolve, reject) { try CloudCipher.random(24).cloudHex }
  }
  @objc(listBackups:reject:)
  func listBackups(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_backup", resolve, reject) {
      let store = try self.storage(), dir = self.backupFolder(store)
      let keys = try await store.list(dir)
      let ids = Set(keys.filter { $0.hasPrefix(dir) }.map { String($0.dropFirst(dir.count)) }.filter(self.backupID))
      return Array(ids.sorted(by: >).prefix(50))
    }
  }
  @objc(uploadBackup:password:resolve:reject:)
  func uploadBackup(_ raw: String, password: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_backup", resolve, reject) {
      try self.checkPassword(password, required: true)
      let store = try self.storage(), plain = Data(raw.utf8)
      try self.validateBackup(plain)
      let id = "\(Int64(Date().timeIntervalSince1970 * 1000))-" + (try CloudCipher.random(8).cloudHex) + ".qmc"
      try await store.put(self.backupFolder(store) + id, CloudCipher.seal(plain, password))
      return id
    }
  }
  @objc(readBackup:password:resolve:reject:)
  func readBackup(_ id: String, password: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_backup", resolve, reject) {
      try self.checkPassword(password, required: true)
      guard self.backupID(id) else { throw CloudError("配置备份文件名无效") }
      let store = try self.storage()
      let (remote, _) = try await store.request("GET", key: self.backupFolder(store) + id, limit: self.backupLimit + 49)
      let plain = try CloudCipher.open(remote, password)
      try self.validateBackup(plain)
      return String(decoding: plain, as: UTF8.self)
    }
  }

  @objc(list:resolve:reject:)
  func list(_ password: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_list", resolve, reject) {
      try self.checkPassword(password)
      let store = try self.storage(), dir = self.songFolder(store, password, "meta")
      var tracks = [String]()
      for key in try await store.list(dir) {
        let id = String(key.dropFirst(dir.count).dropLast(4))
        guard CloudSong.validID(id) else { continue }
        let song = try await self.readSong(id, store, password)
        tracks.append(String(decoding: try JSONEncoder().encode(song), as: UTF8.self))
      }
      return tracks
    }
  }
  @objc(upload:password:playlist:name:singer:resolve:reject:)
  func upload(_ path: String, password: String, playlist: String, name: String, singer: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_upload", resolve, reject) {
      try self.checkPassword(password)
      let url = URL(fileURLWithPath: path).resolvingSymlinksInPath()
      let fm = FileManager.default
      let allowed = [FileManager.SearchPathDirectory.documentDirectory, .cachesDirectory].compactMap { fm.urls(for: $0, in: .userDomainMask).first }
      guard allowed.contains(where: { url.path.hasPrefix($0.resolvingSymlinksInPath().path + "/") }),
            CloudSong.extensions.contains(url.pathExtension.lowercased()) else { throw CloudError("请选择音频文件") }
      let value = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      guard value.isRegularFile == true, let size = value.fileSize, size > 0, size <= self.audioLimit(password) else { throw CloudError("音频文件无效或超过单曲大小限制") }
      let store = try self.storage(), audio = try Data(contentsOf: url, options: .mappedIfSafe)
      let id = Data(SHA256.hash(data: audio)).cloudHex
      let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
      let list = playlist.trimmingCharacters(in: .whitespacesAndNewlines)
      let song = CloudSong(id: id, name: String((title.isEmpty ? url.deletingPathExtension().lastPathComponent : title).prefix(160)),
                           singer: String(singer.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160)), fileName: url.lastPathComponent,
                           playlist: list.isEmpty ? "云端曲库" : String(list.prefix(100)), size: audio.count)
      let meta = try JSONEncoder().encode(song)
      try await store.put(self.songFolder(store, password, "audio") + id + ".qmc", CloudCipher.seal(audio, password))
      try await store.put(self.songFolder(store, password, "meta") + id + ".qmc", CloudCipher.seal(meta, password))
      return String(decoding: meta, as: UTF8.self)
    }
  }
  @objc(download:password:resolve:reject:)
  func download(_ ids: [String], password: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run("cloud_download", resolve, reject) {
      try self.checkPassword(password)
      let store = try self.storage(), fm = FileManager.default
      let docs = try fm.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      let directory = docs.appendingPathComponent("Music/QMusic Cloud", isDirectory: true)
      try fm.createDirectory(at: directory, withIntermediateDirectories: true)
      var result = [[String: Any]](), seen = Set<String>()
      for id in ids where seen.insert(id).inserted {
        let song = try await self.readSong(id, store, password)
        guard song.size <= self.audioLimit(password) else { throw CloudError("超出单曲大小限制") }
        let ext = (song.fileName as NSString).pathExtension.lowercased()
        let clean = song.name.replacingOccurrences(of: #"[^\p{L}\p{N} ._()-]"#, with: "_", options: .regularExpression)
        var name = ""
        for c in clean.prefix(120) {
          if name.utf8.count + String(c).utf8.count > 150 { break }
          name.append(c)
        }
        let target = directory.appendingPathComponent(name + "-" + id + "." + ext)
        let cached = (try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) == song.size &&
          (try? Data(contentsOf: target, options: .mappedIfSafe)).map { Data(SHA256.hash(data: $0)).cloudHex == id } == true
        if !cached {
          let key = self.songFolder(store, password, "audio") + id + ".qmc"
          let (remote, _) = try await store.request("GET", key: key, limit: song.size + (password.isEmpty ? 0 : 49))
          let audio = try CloudCipher.open(remote, password)
          guard audio.count == song.size, Data(SHA256.hash(data: audio)).cloudHex == id else { throw CloudError("云端歌曲校验失败") }
          try audio.write(to: target, options: .atomic)
        }
        result.append(["id": id, "name": song.name, "singer": song.singer, "size": song.size, "playlist": song.playlist,
                       "fileName": song.fileName, "filePath": target.path])
      }
      return result
    }
  }
}
