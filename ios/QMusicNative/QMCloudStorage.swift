import Foundation
import CryptoKit
import CommonCrypto
import Security

struct CloudError: LocalizedError {
  let errorDescription: String?
  init(_ description: String) { errorDescription = description }
}

extension Data {
  var cloudHex: String { map { String(format: "%02x", $0) }.joined() }
}

enum CloudCipher {
  static func random(_ count: Int) throws -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { throw CloudError("无法生成随机密钥") }
    return Data(bytes)
  }
  static let magic = Data([81, 77, 67, 69, 1])
  static func key(_ password: String, _ salt: Data) throws -> SymmetricKey {
    guard (8...1024).contains(password.utf16.count) else { throw CloudError("请输入至少 8 位的加密口令") }
    var output = [UInt8](repeating: 0, count: 32)
    let status = salt.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), password, password.utf8.count,
          bytes.bindMemory(to: UInt8.self).baseAddress, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
          250000, &output, 32)
    }
    guard status == kCCSuccess else { throw CloudError("无法派生云端密钥") }
    return SymmetricKey(data: output)
  }
  static func seal(_ plain: Data, _ password: String) throws -> Data {
    guard !password.isEmpty else { return plain }
    let salt = try random(16)
    let sealed = try AES.GCM.seal(plain, using: key(password, salt))
    guard let body = sealed.combined else { throw CloudError("加密失败") }
    return magic + salt + body
  }
  static func open(_ data: Data, _ password: String) throws -> Data {
    guard !password.isEmpty else { return data }
    guard data.count >= 49, data.starts(with: magic) else { throw CloudError("云端文件格式不兼容") }
    let key = try key(password, data.subdata(in: 5..<21))
    do { return try AES.GCM.open(AES.GCM.SealedBox(combined: data.dropFirst(21)), using: key) }
    catch { throw CloudError("口令不匹配或文件已损坏") }
  }
}

private final class CloudRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

private final class CloudList: NSObject, XMLParserDelegate {
  var keys = [String]()
  var token = ""
  private var field = ""
  private var value = ""
  func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
    field = elementName
    value = ""
  }
  func parser(_ parser: XMLParser, foundCharacters string: String) { value += string }
  func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName: String?) {
    guard elementName == field else { return }
    if field == "Key" || field == "href" { keys.append(value) }
    if field == "NextContinuationToken" { token = value }
    field = ""
  }
}

struct CloudStorage {
  let config: [String:String]
  let base: URL
  let s3: Bool
  let prefix: String
  private static let session: URLSession = {
    let conf = URLSessionConfiguration.ephemeral
    conf.httpCookieStorage = nil
    conf.urlCredentialStorage = nil
    conf.timeoutIntervalForResource = 300
    return URLSession(configuration: conf, delegate: CloudRedirect(), delegateQueue: nil)
  }()
  init(_ config: [String:String]) throws {
    guard let url = URL(string: config["endpoint"] ?? ""), let host = url.host, !host.isEmpty,
          url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
          url.scheme == "https" || (url.scheme == "http" && ["127.0.0.1","localhost"].contains(host)) else { throw CloudError("请填写有效的 HTTPS 云服务地址") }
    let provider = config["provider"] ?? ""
    guard ["s3","webdav"].contains(provider), !(config["accessKey"] ?? "").isEmpty, !(config["secretKey"] ?? "").isEmpty else { throw CloudError("请填写完整的云服务账号") }
    s3 = provider == "s3"
    let bucket = config["bucket"] ?? ""
    if s3 && (bucket.range(of: #"^[A-Za-z0-9][A-Za-z0-9.-]*$"#, options: .regularExpression) == nil || (config["region"] ?? "").isEmpty) { throw CloudError("请填写存储桶和区域") }
    base = s3 ? url.appendingPathComponent(bucket) : url
    let dir = (config["prefix"] ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard dir.range(of: #"^[A-Za-z0-9/_-]*$"#, options: .regularExpression) != nil else { throw CloudError("云端目录格式错误") }
    prefix = dir.isEmpty ? "" : dir + "/"
    self.config = config
  }
  private static func escape(_ str: String) -> String {
    let set = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    return str.addingPercentEncoding(withAllowedCharacters: set) ?? ""
  }
  func request(_ method: String, key: String, query: [String:String] = [:], data: Data? = nil, depth: String? = nil,
               allow: Set<Int> = [], limit: Int = 8 * 1024 * 1024) async throws -> (Data, Int) {
    let url = key.isEmpty ? base : base.appendingPathComponent(key)
    guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw CloudError("云端地址无效") }
    let params = query.map { (Self.escape($0.key),Self.escape($0.value)) }.sorted { $0.0 < $1.0 }.map { $0.0 + "=" + $0.1 }.joined(separator: "&")
    if !params.isEmpty { parts.percentEncodedQuery = params }
    guard let finalURL = parts.url else { throw CloudError("云端地址无效") }
    var request = URLRequest(url: finalURL)
    request.httpMethod = method
    request.httpBody = data
    if let depth = depth { request.setValue(depth, forHTTPHeaderField: "Depth") }
    if s3 {
      let df = DateFormatter()
      df.locale = Locale(identifier: "en_US_POSIX")
      df.timeZone = TimeZone(secondsFromGMT: 0)
      df.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
      let timestamp = df.string(from: Date()), day = String(timestamp.prefix(8)), region = config["region"]!
      let hash = Data(SHA256.hash(data: data ?? Data())).cloudHex
      let host = (parts.host ?? "") + (parts.port.map { ":" + String($0) } ?? "")
      let headers = "host:\(host)\nx-amz-content-sha256:\(hash)\nx-amz-date:\(timestamp)\n"
      let names = "host;x-amz-content-sha256;x-amz-date"
      let canonical = [method,parts.percentEncodedPath,params,headers,names,hash].joined(separator: "\n")
      let scope = "\(day)/\(region)/s3/aws4_request"
      let sign = ["AWS4-HMAC-SHA256",timestamp,scope,Data(SHA256.hash(data: Data(canonical.utf8))).cloudHex].joined(separator: "\n")
      var key = Data(("AWS4" + config["secretKey"]!).utf8)
      for part in [day,region,"s3","aws4_request",sign] {
        key = Data(HMAC<SHA256>.authenticationCode(for: Data(part.utf8), using: SymmetricKey(data: key)))
      }
      request.setValue(hash, forHTTPHeaderField: "x-amz-content-sha256")
      request.setValue(timestamp, forHTTPHeaderField: "x-amz-date")
      request.setValue("AWS4-HMAC-SHA256 Credential=\(config["accessKey"]!)/\(scope), SignedHeaders=\(names), Signature=\(key.cloudHex)", forHTTPHeaderField: "Authorization")
    } else {
      let credentials = Data((config["accessKey"]! + ":" + config["secretKey"]!).utf8).base64EncodedString()
      request.setValue("Basic " + credentials, forHTTPHeaderField: "Authorization")
    }
    let (file, response) = try await Self.session.download(for: request)
    defer { try? FileManager.default.removeItem(at: file) }
    guard let status = (response as? HTTPURLResponse)?.statusCode else { throw CloudError("云端响应无效") }
    if allow.contains(status) { return (Data(),status) }
    guard (200..<300).contains(status) else { throw CloudError("云端请求失败（HTTP \(status)）") }
    let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size <= limit else { throw CloudError("云端文件过大") }
    return (try Data(contentsOf: file, options: .mappedIfSafe),status)
  }
  func list(_ dir: String) async throws -> [String] {
    var token = "", seen = Set<String>(), result = [String]()
    repeat {
      var query = ["list-type":"2","prefix":dir]
      if !token.isEmpty { query["continuation-token"] = token }
      let (data, status) = try await request(s3 ? "GET" : "PROPFIND", key: s3 ? "" : dir, query: s3 ? query : [:], depth: s3 ? nil : "1", allow: [404])
      if status == 404 { break }
      let reader = CloudList(), parser = XMLParser(data: data)
      parser.shouldProcessNamespaces = true
      parser.shouldResolveExternalEntities = false
      parser.delegate = reader
      guard parser.parse() else { throw CloudError("云端文件列表格式错误") }
      for key in reader.keys {
        var path = key
        if !s3 {
          let folder = base.appendingPathComponent(dir, isDirectory: true)
          guard let url = URL(string: key, relativeTo: folder)?.absoluteURL, url.host == base.host,
                url.deletingLastPathComponent().standardized.path.trimmingTrailingSlash == folder.standardized.path.trimmingTrailingSlash else { continue }
          path = dir + url.lastPathComponent
        }
        if path.hasPrefix(dir), !path.dropFirst(dir.count).contains("/"), path.hasSuffix(".qmc") { result.append(path) }
      }
      token = s3 ? reader.token : ""
      if !token.isEmpty && !seen.insert(token).inserted { throw CloudError("云端列表分页重复") }
    } while !token.isEmpty
    return result
  }
  func put(_ key: String, _ data: Data) async throws {
    if !s3 {
      var path = ""
      for component in key.split(separator: "/").dropLast() {
        path += component + "/"
        _ = try await request("MKCOL", key: path, allow: [405])
      }
    }
    _ = try await request("PUT", key: key, data: data)
  }
}

private extension String {
  var trimmingTrailingSlash: String { hasSuffix("/") ? String(dropLast()) : self }
}
