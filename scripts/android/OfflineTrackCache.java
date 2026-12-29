package com.guichaguri.trackplayer.service.player;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.PlaceholderDataSource;
import androidx.media3.datasource.cache.Cache;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.CacheKeyFactory;
import androidx.media3.datasource.cache.CacheSpan;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.ContentMetadataMutations;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;

@UnstableApi
final class OfflineTrackCache {
    private static final String TRACK_ID = "custom_qmusic_track_id";

    // 只给正常播放的渐进式音频标记曲目，保留原来的 URL 缓存键和预加载逻辑。
    static CacheKeyFactory tag(Cache cache, String id) {
        return spec -> {
            String key = CacheKeyFactory.DEFAULT.buildCacheKey(spec);
            if (id == null || id.isEmpty()) return key;
            try {
                String existing = cache.getContentMetadata(key).get(TRACK_ID, "");
                if (existing.isEmpty()) {
                    cache.applyContentMetadataMutations(key, new ContentMetadataMutations().set(TRACK_ID, id));
                }
            } catch (Cache.CacheException | IllegalStateException ignored) {
                // 索引写入失败不能影响正常播放。
            }
            return key;
        };
    }

    private static boolean complete(Cache cache, String key, ContentMetadata metadata) {
        long size = ContentMetadata.getContentLength(metadata);
        if (size <= 0 || !cache.isCached(key, 0, size)) return false;
        Set<CacheSpan> spans = cache.getCachedSpans(key);
        if (spans.isEmpty()) return false;
        for (CacheSpan span : spans) {
            if (span.file == null || span.file.length() != span.length) return false;
        }
        return true;
    }

    static void list(Cache cache, Promise result) {
        android.os.AsyncTask.THREAD_POOL_EXECUTOR.execute(() -> {
            Set<String> ids = new HashSet<>();
            try {
                if (cache != null) {
                    for (String key : cache.getKeys()) {
                        ContentMetadata metadata = cache.getContentMetadata(key);
                        String id = metadata.get(TRACK_ID, "");
                        if (!id.isEmpty() && complete(cache, key, metadata)) ids.add(id);
                    }
                }
            } catch (IllegalStateException released) {
                ids.clear();
            }
            result.resolve(Arguments.fromList(new ArrayList<>(ids)));
        });
    }

    // 在播放器加载线程重新检查。没有上游数据源，缓存被清理时只会播放失败。
    static DataSource.Factory readOnly(Cache cache, String id) {
        if (cache == null || id == null || id.isEmpty()) return PlaceholderDataSource.FACTORY;
        return new CacheDataSource.Factory()
                .setCache(cache)
                .setCacheWriteDataSinkFactory(null)
                .setUpstreamDataSourceFactory(null)
                .setCacheKeyFactory(spec -> {
                    for (String key : cache.getKeys()) {
                        ContentMetadata metadata = cache.getContentMetadata(key);
                        if (id.equals(metadata.get(TRACK_ID, "")) && complete(cache, key, metadata)) return key;
                    }
                    return spec.uri.toString();
                });
    }
}
