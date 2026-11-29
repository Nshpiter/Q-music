import Foundation
import CryptoKit

@main enum CloudInterop {
  static func main() async throws {
    let base = URL(fileURLWithPath: CommandLine.arguments[1])
    let encrypted = try Data(contentsOf: base.appendingPathComponent("node.qmc"))
    let expected = Data("Q-music 云端备份".utf8)
    let plain = try CloudCipher.open(encrypted, "test-互通-12345")
    precondition(plain == expected, "读取 PC 写入的备份")
    try CloudCipher.seal(plain, "test-互通-12345").write(to: base.appendingPathComponent("ios.qmc"))
    for provider in ["webdav", "s3"] {
      let store = try CloudStorage(["provider": provider, "endpoint": CommandLine.arguments[2],
            "bucket":"qmusic-test", "region":"us-east-1", "accessKey":"test", "secretKey":"local-fixture", "prefix":"my"])
      let dir = store.prefix + "qmusic-cloud/config/v1/"
      let key = dir + "1234567890123-abcdabcdabcdabcd.qmc"
      try await store.put(key, encrypted)
      let keys = try await store.list(dir)
      precondition(keys == [key], "云端目录未包含上传的文件")
      let (data, _) = try await store.request("GET", key: key)
      precondition(data == encrypted, "云端读取内容不一致")
    }
  }
}
