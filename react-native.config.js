module.exports = {
  dependencies: {
    // 这两个 fork 仅实现 Android，iOS 使用自己的文件与媒体桥。
    'react-native-file-system': { platforms: { ios: null } },
    'react-native-local-media-metadata': { platforms: { ios: null } },
  },
}
