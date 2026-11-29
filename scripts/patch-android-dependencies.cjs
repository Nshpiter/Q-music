// 固定版本原生依赖的兼容补丁，安装依赖及本地构建前执行，避免只修改 node_modules。
const fs = require('node:fs')
const path = require('node:path')

function patch(relative, before, after) {
  const file = path.join(__dirname, '..', 'node_modules', relative)
  const source = fs.readFileSync(file, 'utf8')
  const normalized = source.replace(/\r\n/g, '\n')
  if (normalized.includes(after)) return
  if (!normalized.includes(before)) throw new Error(`原生依赖已变化，请重新检查补丁：${relative}`)
  const result = normalized.replace(before, after)
  fs.writeFileSync(file, source.includes('\r\n') ? result.replace(/\n/g, '\r\n') : result)
}

// RN 0.73 的插件把 Gradle 8.11+ 的 API 弃用警告当成错误；只解除该插件的警告升级。
patch('@react-native/gradle-plugin/build.gradle.kts',
  '    allWarningsAsErrors = true',
  '    allWarningsAsErrors = false // Q-music: Gradle 8.11 compatibility')

// 系统再次 startService 时不能重建 MusicManager，否则旧播放实例与绑定对象脱节。
patch('react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/MusicService.java',
  '        manager = new MusicManager(this);\n        handler = new Handler();',
  '        if (manager == null) {\n            manager = new MusicManager(this);\n            handler = new Handler();\n        }')

const metadataManager = 'react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java'
// target 31+ 必须声明 PendingIntent 的可变性；打开播放器不需要可变 Intent。
patch(metadataManager,
  'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT)',
  'PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE)')

// 同时支持播放/暂停时声明切换语义，供系统媒体卡及耳机按键使用。
patch(metadataManager,
  '        pb.setActions(actions);',
  '        long sessionActions = actions;\n' +
  '        if ((actions & PlaybackStateCompat.ACTION_PLAY) != 0 && (actions & PlaybackStateCompat.ACTION_PAUSE) != 0) {\n' +
  '            sessionActions |= PlaybackStateCompat.ACTION_PLAY_PAUSE;\n' +
  '        }\n' +
  '        pb.setActions(sessionActions);')

// 暂停状态的预加载在播放器内叫 CONNECTING；系统媒体卡会把它当成播放中。
// 媒体会话单独归一为 PAUSED，并停止进度外推，保留 JS 的加载事件语义。
patch(metadataManager,
  '        pb.setState(playback.getState(), playback.getPosition(), playback.getRate());',
  '        int sessionState = playback.getState();\n' +
  '        if (sessionState == PlaybackStateCompat.STATE_CONNECTING) sessionState = PlaybackStateCompat.STATE_PAUSED;\n' +
  '        float sessionSpeed = sessionState == PlaybackStateCompat.STATE_PLAYING ? playback.getRate() : 0f;\n' +
  '        pb.setState(sessionState, playback.getPosition(), sessionSpeed);')

// 曲目信息可能跨桥延迟到达，通知按钮必须取原生此刻的状态，不采用旧 JS 快照。
patch(metadataManager,
  '        updatePlayback(isPlaying);',
  '        updatePlayback(Utils.isPlaying(playback.getState()));')

// 此分支的 JS 封装按 Android 毫秒读取时间，AVPlayer 提供的单位是秒。
const trackPlayerNative = 'react-native-track-player/ios/RNTrackPlayer/RNTrackPlayer.swift'
// SwiftAudio 与系统播放回调在主线程更新队列，桥接的读写也必须串行在同一线程。
const trackPlayerBridge = 'react-native-track-player/ios/RNTrackPlayer/RNTrackPlayerBridge.m'
patch(trackPlayerBridge, 'RCT_EXTERN_METHOD(destroy);',
  '- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }\n\nRCT_EXTERN_METHOD(destroy);')
patch(trackPlayerNative,
  '        if let nextIndex = nextIndex {\n            let track = player.items[nextIndex]',
  '        let items = player.items\n        if let nextIndex = nextIndex, items.indices.contains(nextIndex) {\n            let track = items[nextIndex]')
for (const [signature, args] of [
  ['handleAudioPlayerQueueIndexChange(previousIndex: Int?, nextIndex: Int?)', 'previousIndex: previousIndex, nextIndex: nextIndex'],
  ['handleAudioPlayerPlaybackEnded(reason: PlaybackEndedReason)', 'reason: reason'],
]) {
  const method = signature.split('(')[0]
  const start = '    func ' + signature + ' {'
  patch(trackPlayerNative, start, start + '\n        if !Thread.isMainThread {\n' +
    '            DispatchQueue.main.async { [weak self] in self?.' + method + '(' + args + ') }\n            return\n        }')
}
// 删除前面的曲目会改变后续索引；倒序删除保持原生队列和 JS 歌单一致。
patch(trackPlayerNative, '        for index in indexes {',
  '        for index in Set(indexes).sorted(by: >) {')
for (const time of ['duration', 'bufferedPosition', 'currentTime']) {
  patch(trackPlayerNative, `resolve(player.${time})`,
    `resolve(player.${time}.isFinite ? player.${time} * 1000 : 0)`)
}

// iOS 的系统媒体信息更新只有 metadata 参数，且必须结束桥接 Promise。
const trackPlayerJS = 'react-native-track-player/lib/trackPlayer.js'
patch(trackPlayerJS,
  '    return TrackPlayer.updateNowPlayingMetadata(metadata, playing);',
  "    if (react_native_1.Platform.OS === 'ios') return TrackPlayer.updateNowPlayingMetadata(metadata);\n" +
  '    return TrackPlayer.updateNowPlayingMetadata(metadata, playing);')
patch(trackPlayerNative,
  '        Metadata.update(for: player, with: metadata)\n    }',
  '        Metadata.update(for: player, with: metadata)\n        resolve(NSNull())\n    }')
patch(trackPlayerNative,
  '        player.nowPlayingInfoController.clear()\n    }',
  '        player.nowPlayingInfoController.clear()\n        resolve(NSNull())\n    }')

// 空封面和包含中文或空格的本地文件都可能从 React Native 传入。
const mediaURL = 'react-native-track-player/ios/RNTrackPlayer/Models/MediaURL.swift'
patch(mediaURL,
  'var url = localObject["uri"] as? String ?? localObject["url"] as! String',
  'guard var url = (localObject["uri"] ?? localObject["url"]) as? String else { return nil }')
patch(mediaURL,
  'let url = object as! String\n            isLocal = url.lowercased().hasPrefix("file://")\n            value = RCTConvert.nsurl(url)',
  'guard let url = object as? String, !url.isEmpty else { return nil }\n' +
  '            isLocal = url.lowercased().hasPrefix("file://") || url.hasPrefix("/")\n' +
  '            guard let resolved = RCTConvert.nsurl(url) else { return nil }\n' +
  '            value = resolved')
