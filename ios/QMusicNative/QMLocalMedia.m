#import <React/RCTBridgeModule.h>
#import <AVFoundation/AVFoundation.h>
#import <CommonCrypto/CommonDigest.h>

@interface QMLocalMedia : NSObject <RCTBridgeModule>
@end

@implementation QMLocalMedia
RCT_EXPORT_MODULE(LocalMediaMetadata)
+ (BOOL)requiresMainQueueSetup { return NO; }

// 曲库修改存于 Application Support，导入的原音频仍可通过「文件」分享。
- (NSURL *)locationForPath:(NSString *)path key:(NSString **)key {
    NSString *documents = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask].firstObject.path;
    NSString *prefix = [documents.stringByResolvingSymlinksInPath stringByAppendingString:@"/"];
    NSString *normalized = path.stringByResolvingSymlinksInPath;
    if (![normalized hasPrefix:prefix]) return nil;
    NSData *rel = [[normalized substringFromIndex:prefix.length] dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(rel.bytes, (CC_LONG)rel.length, digest);
    NSMutableString *hex = [NSMutableString stringWithCapacity:64];
    for (NSUInteger i = 0; i < sizeof(digest); i++) [hex appendFormat:@"%02x", digest[i]];
    if (key) *key = hex;
    NSURL *base = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    return [[base URLByAppendingPathComponent:@"QMusicMedia" isDirectory:YES] URLByAppendingPathComponent:[hex stringByAppendingPathExtension:@"plist"]];
}

- (NSString *)metadataText:(NSString *)key inAsset:(AVAsset *)asset {
    return [AVMetadataItem metadataItemsFromArray:asset.commonMetadata withKey:key keySpace:AVMetadataKeySpaceCommon].firstObject.stringValue;
}

RCT_EXPORT_METHOD(readMetadata:(NSString *)path resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSURL *entry = [self locationForPath:path key:NULL];
    NSDictionary *info = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
    if (!entry || !info) { resolve(nil); return; }
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:path] options:nil];
    NSDictionary *overrides = [NSDictionary dictionaryWithContentsOfURL:entry];
    double duration = CMTimeGetSeconds(asset.duration);
    if (!isfinite(duration) || duration < 0) duration = 0;
    NSNumber *size = info[NSFileSize] ?: @0;
    NSString *ext = path.pathExtension.lowercaseString;
    resolve(@{@"name": overrides[@"name"] ?: [self metadataText:AVMetadataCommonKeyTitle inAsset:asset] ?: path.lastPathComponent.stringByDeletingPathExtension,
              @"singer": overrides[@"singer"] ?: [self metadataText:AVMetadataCommonKeyArtist inAsset:asset] ?: @"",
              @"albumName": overrides[@"albumName"] ?: [self metadataText:AVMetadataCommonKeyAlbumName inAsset:asset] ?: @"",
              @"size": size, @"interval": @(duration), @"ext": ext, @"type": ext,
              @"bitrate": duration > 0 ? [NSString stringWithFormat:@"%.0f", size.doubleValue * 8 / duration / 1000] : @""});
}

RCT_EXPORT_METHOD(readLyric:(NSString *)path sidecar:(BOOL)sidecar resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSURL *entry = [self locationForPath:path key:NULL];
    if (!entry) { resolve(@""); return; }
    NSDictionary *overrides = [NSDictionary dictionaryWithContentsOfURL:entry];
    NSString *lyric = overrides[@"lyric"];
    if (!lyric && sidecar) {
        NSString *lrc = [path.stringByDeletingPathExtension stringByAppendingPathExtension:@"lrc"];
        lyric = [NSString stringWithContentsOfFile:lrc usedEncoding:nil error:nil];
    }
    if (!lyric) lyric = [AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:path] options:nil].lyrics;
    resolve(lyric ?: @"");
}

RCT_EXPORT_METHOD(readPic:(NSString *)path cache:(NSString *)folder resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSString *key = nil;
    NSURL *entry = [self locationForPath:path key:&key];
    if (!entry) { resolve(@""); return; }
    NSDictionary *overrides = [NSDictionary dictionaryWithContentsOfURL:entry];
    if (overrides[@"artwork"]) {
        NSString *file = [entry.URLByDeletingLastPathComponent.path stringByAppendingPathComponent:overrides[@"artwork"]];
        resolve([overrides[@"artwork"] length] && [NSFileManager.defaultManager fileExistsAtPath:file] ? file : @"");
        return;
    }
    NSString *cache = [folder stringByAppendingPathComponent:key];
    if ([NSFileManager.defaultManager fileExistsAtPath:cache]) { resolve(cache); return; }
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:path] options:nil];
    NSData *data = [AVMetadataItem metadataItemsFromArray:asset.commonMetadata withKey:AVMetadataCommonKeyArtwork keySpace:AVMetadataKeySpaceCommon].firstObject.dataValue;
    if (!data.length) { resolve(@""); return; }
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
        ![data writeToFile:cache options:NSDataWritingAtomic error:&error]) { reject(@"artwork", error.localizedDescription, error); return; }
    resolve(cache);
}

- (void)saveChanges:(NSDictionary *)changes entry:(NSURL *)entry resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    if (!entry) { reject(@"library_path", @"音频文件不在此曲库中", nil); return; }
    NSError *error = nil;
    NSMutableDictionary *stored = [NSMutableDictionary dictionaryWithContentsOfURL:entry] ?: [NSMutableDictionary dictionary];
    [stored addEntriesFromDictionary:changes];
    if (![NSFileManager.defaultManager createDirectoryAtURL:entry.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:&error] ||
        ![stored writeToURL:entry error:&error]) { reject(@"library_write", error.localizedDescription, error); return; }
    resolve(nil);
}

RCT_EXPORT_METHOD(writeMetadata:(NSString *)path metadata:(NSDictionary *)metadata overwrite:(BOOL)overwrite resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    for (NSString *key in @[@"name", @"singer", @"albumName"]) {
        if ([metadata[key] isKindOfClass:NSString.class]) fields[key] = metadata[key];
    }
    [self saveChanges:fields entry:[self locationForPath:path key:NULL] resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(writeLyric:(NSString *)path lyric:(NSString *)lyric resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    [self saveChanges:@{@"lyric": lyric} entry:[self locationForPath:path key:NULL] resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(writePic:(NSString *)path picture:(NSString *)picture resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSString *key = nil;
    NSURL *entry = [self locationForPath:path key:&key];
    if (!entry) { reject(@"library_path", @"音频文件不在此曲库中", nil); return; }
    NSURL *folder = entry.URLByDeletingLastPathComponent;
    NSDictionary *old = [NSDictionary dictionaryWithContentsOfURL:entry];
    NSString *name = @"";
    if (picture.length) {
        NSError *error = nil;
        name = [NSString stringWithFormat:@"%@-%@.%@", key, NSUUID.UUID.UUIDString, picture.pathExtension];
        if (![NSFileManager.defaultManager createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
            ![NSFileManager.defaultManager copyItemAtPath:picture toPath:[folder.path stringByAppendingPathComponent:name] error:&error]) {
            reject(@"artwork", error.localizedDescription, error); return;
        }
    }
    [self saveChanges:@{@"artwork": name} entry:entry resolve:^(id result) {
        if ([old[@"artwork"] length]) [NSFileManager.defaultManager removeItemAtURL:[folder URLByAppendingPathComponent:old[@"artwork"]] error:nil];
        resolve(result);
    } reject:^(NSString *code, NSString *message, NSError *error) {
        if (name.length) [NSFileManager.defaultManager removeItemAtURL:[folder URLByAppendingPathComponent:name] error:nil];
        reject(code, message, error);
    }];
}
@end
