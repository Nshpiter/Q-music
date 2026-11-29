#import <React/RCTBridgeModule.h>
#import <Security/Security.h>
#import <WebKit/WebKit.h>

// 只接入本应用官网授权窗口中两个音乐服务自己的会话。
@interface QMMusicAccount : NSObject <RCTBridgeModule>
@end

@implementation QMMusicAccount
RCT_EXPORT_MODULE(MusicCredentialModule)
+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

static NSDictionary *keyQuery(NSString *slot) {
  NSString *service = [NSBundle.mainBundle.bundleIdentifier stringByAppendingString:@".music-accounts"];
  return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
           (__bridge id)kSecAttrService:service, (__bridge id)kSecAttrAccount:slot};
}

static void credentialError(RCTPromiseRejectBlock reject) {
  reject(@"credential_storage", @"无法访问保存在此设备的音乐账号", nil);
}

static NSString *readSlot(NSString *slot, OSStatus *status) {
  NSMutableDictionary *query = [keyQuery(slot) mutableCopy];
  query[(__bridge id)kSecReturnData] = @YES;
  CFTypeRef item = NULL;
  *status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &item);
  NSData *data = CFBridgingRelease(item);
  return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
}

static void getSlot(NSString *slot, RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject) {
  OSStatus status;
  NSString *value = readSlot(slot, &status);
  if (status == errSecSuccess || status == errSecItemNotFound) resolve(value);
  else credentialError(reject);
}

static void putSlot(NSString *slot, NSString *value, RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject) {
  NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
  if (!data.length || data.length > 16384) { credentialError(reject); return; }
  NSDictionary *query = keyQuery(slot);
  NSDictionary *attributes = @{(__bridge id)kSecValueData:data,
     (__bridge id)kSecAttrAccessible:(__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly};
  OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)attributes);
  if (status == errSecItemNotFound) {
    NSMutableDictionary *newItem = [query mutableCopy];
    [newItem addEntriesFromDictionary:attributes];
    status = SecItemAdd((__bridge CFDictionaryRef)newItem, NULL);
  }
  if (status == errSecSuccess) resolve(nil); else credentialError(reject);
}

static void clearSlot(NSString *slot, RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject) {
  OSStatus status = SecItemDelete((__bridge CFDictionaryRef)keyQuery(slot));
  if (status == errSecSuccess || status == errSecItemNotFound) resolve(nil); else credentialError(reject);
}

RCT_EXPORT_METHOD(getKugouSession:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  getSlot(@"kugou", resolve, reject);
}
RCT_EXPORT_METHOD(setKugouSession:(NSString *)json resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  putSlot(@"kugou", json, resolve, reject);
}
RCT_EXPORT_METHOD(clearKugouSession:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  clearSlot(@"kugou", resolve, reject);
}
RCT_EXPORT_METHOD(getQQAccount:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  getSlot(@"qq", resolve, reject);
}
RCT_EXPORT_METHOD(setQQAccount:(NSString *)json resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  putSlot(@"qq", json, resolve, reject);
}
RCT_EXPORT_METHOD(clearQQAccount:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  clearSlot(@"qq", resolve, reject);
}
RCT_EXPORT_METHOD(getQQDailyKey:(NSString *)owner resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  OSStatus status;
  NSString *stored = readSlot(@"daily", &status);
  if (status != errSecSuccess && status != errSecItemNotFound) { credentialError(reject); return; }
  NSDictionary *entry = stored ? [NSJSONSerialization JSONObjectWithData:[stored dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL] : nil;
  resolve([entry[@"owner"] isEqualToString:owner] ? entry[@"key"] : nil);
}
RCT_EXPORT_METHOD(setQQDailyKey:(NSString *)owner value:(NSString *)key resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:@{@"owner":owner, @"key":key} options:0 error:NULL];
  putSlot(@"daily", [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding], resolve, reject);
}
RCT_EXPORT_METHOD(clearQQDailyKey:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  clearSlot(@"daily", resolve, reject);
}

static BOOL belongsToProvider(NSHTTPCookie *cookie, NSString *provider) {
  BOOL qq = [provider isEqualToString:@"tx"];
  if (!qq && ![provider isEqualToString:@"wy"]) return NO;
  NSArray *names = qq ? @[@"qqmusic_key", @"qm_keyst", @"musickey", @"login_type", @"wxuin", @"musicid", @"qqmusic_uin", @"uin"] :
                        @[@"MUSIC_U", @"__csrf", @"NMTID", @"_ntes_nuid", @"deviceId"];
  if (![names containsObject:cookie.name]) return NO;
  NSString *domain = cookie.domain.lowercaseString;
  if ([domain hasPrefix:@"."]) domain = [domain substringFromIndex:1];
  if (qq) return [@[@"qq.com", @"y.qq.com", @"u.y.qq.com"] containsObject:domain];
  return [@[@"163.com", @"music.163.com"] containsObject:domain];
}

RCT_EXPORT_METHOD(readMusicSession:(NSString *)provider resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [WKWebsiteDataStore.defaultDataStore.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *all) {
    NSMutableDictionary *result = [NSMutableDictionary dictionary];
    // 同名项优先取音乐子域设置的值。
    NSArray *sorted = [all sortedArrayUsingComparator:^NSComparisonResult(NSHTTPCookie *a, NSHTTPCookie *b) {
      return [@(a.domain.length) compare:@(b.domain.length)];
    }];
    for (NSHTTPCookie *cookie in sorted) {
      if (belongsToProvider(cookie, provider) && (!cookie.expiresDate || cookie.expiresDate.timeIntervalSinceNow > 0))
        result[cookie.name] = cookie.value;
    }
    resolve(result);
  }];
}

static void clearWebSession(NSString *provider, void (^done)(void)) {
  WKHTTPCookieStore *store = WKWebsiteDataStore.defaultDataStore.httpCookieStore;
  [store getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
    dispatch_group_t pending = dispatch_group_create();
    for (NSHTTPCookie *cookie in cookies) {
      if (!belongsToProvider(cookie, provider)) continue;
      dispatch_group_enter(pending);
      [store deleteCookie:cookie completionHandler:^{ dispatch_group_leave(pending); }];
    }
    for (NSHTTPCookie *cookie in NSHTTPCookieStorage.sharedHTTPCookieStorage.cookies)
      if (belongsToProvider(cookie, provider)) [NSHTTPCookieStorage.sharedHTTPCookieStorage deleteCookie:cookie];
    dispatch_group_notify(pending, dispatch_get_main_queue(), done);
  }];
}
RCT_EXPORT_METHOD(clearMusicSession:(NSString *)provider resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  clearWebSession(provider, ^{ resolve(nil); });
}
RCT_EXPORT_METHOD(restoreNeteaseCookies:(NSString *)raw resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data = [raw dataUsingEncoding:NSUTF8StringEncoding];
  if (!data.length || data.length > 16384) { credentialError(reject); return; }
  NSDictionary *values = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
  if (![values isKindOfClass:NSDictionary.class] || ![values[@"MUSIC_U"] isKindOfClass:NSString.class] || ![values[@"MUSIC_U"] length]) { credentialError(reject); return; }
  NSMutableArray *cookies = [NSMutableArray array];
  for (NSString *name in values) {
    NSString *value = values[name];
    if (![@[@"MUSIC_U", @"__csrf"] containsObject:name] || ![value isKindOfClass:NSString.class] ||
        [value rangeOfString:@"[^!-:<-~]" options:NSRegularExpressionSearch].location != NSNotFound) { credentialError(reject); return; }
    if (!value.length) continue;
    NSHTTPCookie *cookie = [NSHTTPCookie cookieWithProperties:@{NSHTTPCookieName:name, NSHTTPCookieValue:value,
        NSHTTPCookieDomain:@"music.163.com", NSHTTPCookiePath:@"/", NSHTTPCookieSecure:@"TRUE", @"HttpOnly":@"TRUE",
        NSHTTPCookieExpires:[NSDate dateWithTimeIntervalSinceNow:30 * 86400]}];
    if (!cookie) { credentialError(reject); return; }
    [cookies addObject:cookie];
  }
  clearWebSession(@"wy", ^{
    dispatch_group_t pending = dispatch_group_create();
    for (NSHTTPCookie *cookie in cookies) {
      dispatch_group_enter(pending);
      [WKWebsiteDataStore.defaultDataStore.httpCookieStore setCookie:cookie completionHandler:^{ dispatch_group_leave(pending); }];
    }
    dispatch_group_notify(pending, dispatch_get_main_queue(), ^{ resolve(nil); });
  });
}
@end
