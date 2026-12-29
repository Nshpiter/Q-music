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

// Activity 统一管理底部手势条。RNN 在切页时只处理页面显式指定的显隐。
const navigationJava = 'react-native-navigation/lib/android/app/src/main/java/com/reactnativenavigation/'
patch(navigationJava + 'viewcontrollers/viewcontroller/Presenter.java',
  'private void applyNavigationBarVisibility(NavigationBarOptions options) {',
  'private void applyNavigationBarVisibility(NavigationBarOptions options) {\n        if (!options.isVisible.hasValue()) return;')

// 显示状态栏或导航栏时保留 Activity 安装的 edge-to-edge，避免转场中改变内容边界。
for (const bar of ['statusBars', 'navigationBars']) {
  const showBar = `WindowInsetsControllerCompat(window, view).show(WindowInsetsCompat.Type.${bar}())`
  patch(navigationJava + 'utils/SystemUiUtils.kt',
    'WindowCompat.setDecorFitsSystemWindows(window, true)\n            ' + showBar,
    '// Q-music keeps edge-to-edge when showing system bars.\n            ' + showBar)
}

// 递归扫描普通路径时识别目录软链接。SAF 文档使用提供方返回的 URI 去重。
patch('react-native-file-system/android/src/main/java/com/filesystem/Utils.java',
  'fileMap.putString("path", file.getAbsolutePath());',
  'fileMap.putString("path", file.getAbsolutePath());\n' +
  '    if (file.isDirectory()) {\n' +
  '      try {\n' +
  '        fileMap.putBoolean("isSymbolicLink", android.system.OsConstants.S_ISLNK(android.system.Os.lstat(file.getAbsolutePath()).st_mode));\n' +
  '      } catch (android.system.ErrnoException e) { fileMap.putBoolean("isSymbolicLink", true); }\n' +
  '    }')

// 批量读取 SAF 文件标签后由 MediaFile.closeFile() 释放描述符。
patch('react-native-local-media-metadata/android/src/main/java/com/localmediametadata/MediaFile.java',
  'ParcelFileDescriptor parcelFileDescriptor = context.getContentResolver().openFileDescriptor',
  'this.parcelFileDescriptor = context.getContentResolver().openFileDescriptor')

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

// 复用 TrackPlayer 唯一的 SimpleCache，避免第二个实例争用目录或把部分预加载当作离线歌曲。
const playerRoot = 'react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/'
const cacheHelper = path.join(__dirname, 'android/OfflineTrackCache.java')
const cacheTarget = path.join(__dirname, '../node_modules', playerRoot, 'service/player/OfflineTrackCache.java')
if (!fs.existsSync(cacheTarget) || !fs.readFileSync(cacheHelper).equals(fs.readFileSync(cacheTarget))) {
  fs.copyFileSync(cacheHelper, cacheTarget)
}
const localPlayback = playerRoot + 'service/player/LocalPlayback.java'
patch(localPlayback,
  '    public DataSource.Factory enableCaching(DataSource.Factory ds) {',
  `    public void getCachedMusicIds(Promise promise) {
        OfflineTrackCache.list(cache, promise);
    }

    public DataSource.Factory offlineSource(String id) {
        return OfflineTrackCache.readOnly(cache, id);
    }

    public DataSource.Factory enableCaching(DataSource.Factory ds, String musicId) {`)
patch(localPlayback,
  '                                .setUpstreamDataSourceFactory(ds)',
  `                                .setCacheKeyFactory(OfflineTrackCache.tag(cache, musicId))
                                .setUpstreamDataSourceFactory(ds)`)
const track = playerRoot + 'service/models/Track.java'
patch(track,
  '        } else if(Utils.isLocal(uri)) {',
  `        } else if ("qmusic-cache".equals(uri.getScheme())) {
            ds = playback.offlineSource(uri.getLastPathSegment());
        } else if(Utils.isLocal(uri)) {`)
patch(track,
  '            ds = playback.enableCaching(factory);',
  '            ds = playback.enableCaching(factory, type == TrackType.DEFAULT ? originalItem.getString("musicId") : null);')
patch(playerRoot + 'module/MusicModule.java',
  '    public void isCached(String url, final Promise callback) {',
  `    public void getCachedMusicIds(final Promise callback) {
        MusicBinder current = binder;
        if (current == null) {
            callback.resolve(Arguments.createArray());
            return;
        }
        current.post(() -> {
            Object playback = current == binder ? current.getPlayback() : null;
            if (playback instanceof com.guichaguri.trackplayer.service.player.LocalPlayback) {
                ((com.guichaguri.trackplayer.service.player.LocalPlayback) playback).getCachedMusicIds(callback);
            } else {
                callback.resolve(Arguments.createArray());
            }
        });
    }

    @ReactMethod
    public void isCached(String url, final Promise callback) {`)
