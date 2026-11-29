#import <CommonCrypto/CommonDigest.h>
#import <CoreText/CoreText.h>
#import <React/RCTBridgeModule.h>

static NSString *const QMFontPreference = @"QMusicImportedLyricFont";
static const NSUInteger QMMaxFontBytes = 32 * 1024 * 1024;

@interface QMLyricFont : NSObject <RCTBridgeModule>
@end

@implementation QMLyricFont {
    NSURL *_registered;
}

RCT_EXPORT_MODULE(LyricFontModule)
+ (BOOL)requiresMainQueueSetup { return NO; }

- (NSURL *)directory {
    NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    return [support URLByAppendingPathComponent:@"LyricFont" isDirectory:YES];
}

- (NSURL *)savedURL {
    NSString *name = [NSUserDefaults.standardUserDefaults stringForKey:QMFontPreference];
    if (!name.length || ![name isEqualToString:name.lastPathComponent]) return nil;
    return [[self directory] URLByAppendingPathComponent:name];
}

- (NSDictionary *)registerURL:(NSURL *)url {
    NSArray *descriptors = CFBridgingRelease(CTFontManagerCreateFontDescriptorsFromURL((__bridge CFURLRef)url));
    CTFontDescriptorRef descriptor = (__bridge CTFontDescriptorRef)descriptors.firstObject;
    if (!descriptor) return nil;
    NSString *family = CFBridgingRelease(CTFontDescriptorCopyAttribute(descriptor, kCTFontNameAttribute));
    NSString *name = CFBridgingRelease(CTFontDescriptorCopyAttribute(descriptor, kCTFontDisplayNameAttribute));
    if (!family.length) return nil;
    if (![_registered isEqual:url]) {
        CFErrorRef registerError = NULL;
        BOOL registered = CTFontManagerRegisterFontsForURL((__bridge CFURLRef)url, kCTFontManagerScopeProcess, &registerError);
        if (!registered) {
            NSInteger code = registerError ? CFErrorGetCode(registerError) : 0;
            if (registerError) CFRelease(registerError);
            // 系统字体与其他已注册字体不能被同名文件替换。
            if (code != kCTFontManagerErrorAlreadyRegistered || ![[self savedURL] isEqual:url]) return nil;
        }
        _registered = url;
    }
    return @{ @"family": family, @"name": name.length ? name : family };
}

RCT_EXPORT_METHOD(load:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSURL *url = [self savedURL];
    resolve(url ? [self registerURL:url] : nil);
}

RCT_EXPORT_METHOD(importFont:(NSString *)path resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSURL *source = [path hasPrefix:@"file://"] ? [NSURL URLWithString:path] : [NSURL fileURLWithPath:path];
    NSString *ext = source.pathExtension.lowercaseString;
    if (!source.isFileURL || ![@[@"ttf", @"otf"] containsObject:ext]) { reject(@"font_invalid", @"请选择 TTF 或 OTF 字体", nil); return; }
    NSError *error = nil;
    NSNumber *size = nil;
    [source getResourceValue:&size forKey:NSURLFileSizeKey error:&error];
    if (!size || error) { reject(@"font_import", @"无法读取字体", error); return; }
    if (size.unsignedLongLongValue > QMMaxFontBytes) { reject(@"font_too_large", @"字体超过 32 MB", nil); return; }
    NSData *data = [NSData dataWithContentsOfURL:source options:NSDataReadingMappedIfSafe error:&error];
    if (data.length > QMMaxFontBytes) { reject(@"font_too_large", @"字体超过 32 MB", nil); return; }
    if (!data.length || error) { reject(@"font_invalid", @"无法读取字体", error); return; }
    uint8_t digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *file = [NSMutableString new];
    for (NSUInteger i = 0; i < sizeof(digest); i++) [file appendFormat:@"%02x", digest[i]];
    NSURL *folder = [self directory];
    NSURL *target = [folder URLByAppendingPathComponent:[file stringByAppendingPathExtension:ext]];
    NSFileManager *manager = NSFileManager.defaultManager;
    if (![manager createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
        (![manager fileExistsAtPath:target.path] && ![data writeToURL:target options:NSDataWritingAtomic error:&error])) {
        reject(@"font_import", @"无法保存字体", error); return;
    }
    NSURL *old = [self savedURL];
    BOOL replacing = old && ![old isEqual:target];
    if (replacing && [_registered isEqual:old]) {
        CTFontManagerUnregisterFontsForURL((__bridge CFURLRef)old, kCTFontManagerScopeProcess, NULL);
        _registered = nil;
    }
    NSDictionary *font = [self registerURL:target];
    if (!font) {
        if (![old isEqual:target]) [manager removeItemAtURL:target error:NULL];
        if (replacing) [self registerURL:old];
        reject(@"font_invalid", @"此字体无法注册", nil); return;
    }
    [NSUserDefaults.standardUserDefaults setObject:target.lastPathComponent forKey:QMFontPreference];
    if (replacing) [manager removeItemAtURL:old error:NULL];
    resolve(font);
}
@end
