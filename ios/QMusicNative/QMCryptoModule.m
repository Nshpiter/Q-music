#import "QMCrypto.h"
#import <React/RCTBridgeModule.h>
#import <Security/Security.h>

@interface QMCryptoModule : NSObject <RCTBridgeModule>
@end
@implementation QMCryptoModule
RCT_EXPORT_MODULE(CryptoModule)
+ (BOOL)requiresMainQueueSetup { return NO; }
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(aesEncryptSync:(NSString *)data key:(NSString *)key iv:(NSString *)iv mode:(NSString *)mode) {
    return QMAES(YES, data, key, iv, mode) ?: @"";
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(aesDecryptSync:(NSString *)data key:(NSString *)key iv:(NSString *)iv mode:(NSString *)mode) {
    return QMAES(NO, data, key, iv, mode) ?: @"";
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(rsaEncryptSync:(NSString *)data key:(NSString *)key padding:(NSString *)padding) {
    return QMRSA(YES, data, key, padding) ?: @"";
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(rsaDecryptSync:(NSString *)data key:(NSString *)key padding:(NSString *)padding) {
    return QMRSA(NO, data, key, padding) ?: @"";
}
RCT_EXPORT_METHOD(aesEncrypt:(NSString *)data key:(NSString *)key iv:(NSString *)iv mode:(NSString *)mode resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve([self aesEncryptSync:data key:key iv:iv mode:mode]);
}
RCT_EXPORT_METHOD(aesDecrypt:(NSString *)data key:(NSString *)key iv:(NSString *)iv mode:(NSString *)mode resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve([self aesDecryptSync:data key:key iv:iv mode:mode]);
}
RCT_EXPORT_METHOD(rsaEncrypt:(NSString *)data key:(NSString *)key padding:(NSString *)padding resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve([self rsaEncryptSync:data key:key padding:padding]);
}
RCT_EXPORT_METHOD(rsaDecrypt:(NSString *)data key:(NSString *)key padding:(NSString *)padding resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve([self rsaDecryptSync:data key:key padding:padding]);
}
RCT_EXPORT_METHOD(sha1:(NSString *)text resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve(QMDigest(text, YES));
}
RCT_EXPORT_METHOD(verificationNonce:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    uint8_t bytes[16];
    if (SecRandomCopyBytes(kSecRandomDefault, sizeof bytes, bytes) != errSecSuccess) {
        reject(@"random", @"系统随机数生成失败", nil);
        return;
    }
    resolve([[NSData dataWithBytes:bytes length:sizeof bytes] base64EncodedStringWithOptions:0]);
}
RCT_EXPORT_METHOD(generateRsaKey:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSDictionary *keys = QMGenerateRSAPair();
    if (keys) resolve(keys);
    else reject(@"rsa", @"RSA 密钥生成失败", nil);
}
@end
