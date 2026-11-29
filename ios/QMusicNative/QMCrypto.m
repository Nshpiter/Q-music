#import "QMCrypto.h"
#import <CommonCrypto/CommonCrypto.h>
#import <Security/Security.h>

static NSData *decode(NSString *text) {
    return [[NSData alloc] initWithBase64EncodedString:text options:NSDataBase64DecodingIgnoreUnknownCharacters];
}

static NSString *resultString(NSData *data, BOOL encrypt) {
    if (!data) return nil;
    return encrypt ? [data base64EncodedStringWithOptions:0] : [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSString *QMAES(BOOL encrypt, NSString *input, NSString *keyString, NSString *ivString, NSString *mode) {
    BOOL ecb = [mode isEqualToString:@"AES"] || [mode isEqualToString:@"AES/ECB/NoPadding"];
    if (!ecb && ![mode isEqualToString:@"AES/CBC/PKCS7Padding"]) return nil;
    // Android 的 Cipher("AES") 缺省使用 ECB 和 PKCS7 填充。
    CCOptions options = [mode isEqualToString:@"AES/ECB/NoPadding"] ? 0 : kCCOptionPKCS7Padding;
    if (ecb) options |= kCCOptionECBMode;
    NSData *key = decode(keyString), *source = decode(input), *iv = decode(ivString);
    if (!source || (key.length != 16 && key.length != 24 && key.length != 32)) return nil;
    unsigned char ivBytes[kCCBlockSizeAES128] = {0};
    if (iv.length) [iv getBytes:ivBytes length:MIN(iv.length, sizeof ivBytes)];
    NSMutableData *out = [NSMutableData dataWithLength:source.length + kCCBlockSizeAES128];
    size_t written = 0;
    CCCryptorStatus status = CCCrypt(encrypt ? kCCEncrypt : kCCDecrypt, kCCAlgorithmAES, options,
        key.bytes, key.length, ecb ? NULL : ivBytes, source.bytes, source.length, out.mutableBytes, out.length, &written);
    if (status != kCCSuccess) return nil;
    out.length = written;
    return resultString(out, encrypt);
}

NSString *QMDigest(NSString *text, BOOL sha1) {
    NSData *bytes = [text dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA1_DIGEST_LENGTH];
    NSUInteger size = sha1 ? CC_SHA1_DIGEST_LENGTH : CC_MD5_DIGEST_LENGTH;
    if (sha1) CC_SHA1(bytes.bytes, (CC_LONG)bytes.length, digest);
    else CC_MD5(bytes.bytes, (CC_LONG)bytes.length, digest);
    NSMutableString *hex = [NSMutableString stringWithCapacity:size * 2];
    for (NSUInteger i = 0; i < size; ++i) [hex appendFormat:@"%02x", digest[i]];
    return hex;
}

// Security 导出的是 PKCS#1，跨端协议使用 SPKI 公钥和 PKCS#8 私钥。
static NSData *asn1(uint8_t tag, NSData *content) {
    NSMutableData *out = [NSMutableData dataWithBytes:&tag length:1];
    NSUInteger size = content.length;
    if (size < 128) {
        uint8_t shortLength = (uint8_t)size;
        [out appendBytes:&shortLength length:1];
    } else {
        uint8_t bytes[sizeof(NSUInteger)];
        NSUInteger pos = sizeof bytes;
        while (size) { bytes[--pos] = size & 0xff; size >>= 8; }
        uint8_t longLength = 0x80 | (sizeof bytes - pos);
        [out appendBytes:&longLength length:1];
        [out appendBytes:bytes + pos length:sizeof bytes - pos];
    }
    [out appendData:content];
    return out;
}

static NSData *field(NSData *data, NSUInteger *offset, uint8_t tag) {
    NSUInteger pos = *offset;
    if (pos > data.length || data.length - pos < 2) return nil;
    const uint8_t *bytes = data.bytes;
    if (bytes[pos++] != tag) return nil;
    NSUInteger length = bytes[pos++];
    if (length & 0x80) {
        NSUInteger count = length & 0x7f;
        if (!count || count > sizeof(NSUInteger) || count > data.length - pos) return nil;
        length = 0;
        for (NSUInteger i = 0; i < count; ++i) length = length << 8 | bytes[pos++];
    }
    if (length > data.length - pos) return nil;
    *offset = pos + length;
    return [data subdataWithRange:NSMakeRange(pos, length)];
}

static NSData *algorithm(void) {
    static const uint8_t rsa[] = {0x30,0x0d,0x06,0x09,0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x01,0x01,0x05,0x00};
    return [NSData dataWithBytes:rsa length:sizeof rsa];
}

static NSData *wrappedKey(SecKeyRef key, BOOL privateKey) {
    NSData *raw = CFBridgingRelease(SecKeyCopyExternalRepresentation(key, NULL));
    if (!raw) return nil;
    uint8_t zero = 0;
    NSData *initial = [NSData dataWithBytes:&zero length:1];
    NSMutableData *body = [NSMutableData data];
    if (privateKey) [body appendData:asn1(0x02, initial)];
    [body appendData:algorithm()];
    NSMutableData *content = privateKey ? [NSMutableData data] : [initial mutableCopy];
    [content appendData:raw];
    [body appendData:asn1(privateKey ? 0x04 : 0x03, content)];
    return asn1(0x30, body);
}

static SecKeyRef importKey(NSString *value, BOOL privateKey) CF_RETURNS_RETAINED;
static SecKeyRef importKey(NSString *value, BOOL privateKey) {
    NSUInteger pos = 0;
    NSData *sequence = field(decode(value), &pos, 0x30);
    pos = 0;
    if (privateKey && !field(sequence, &pos, 0x02)) return NULL;
    NSData *alg = field(sequence, &pos, 0x30);
    if (!alg || ![asn1(0x30, alg) isEqual:algorithm()]) return NULL;
    NSData *content = field(sequence, &pos, privateKey ? 0x04 : 0x03);
    if (!content.length || pos != sequence.length) return NULL;
    if (!privateKey) {
        if (((const uint8_t *)content.bytes)[0] != 0) return NULL;
        content = [content subdataWithRange:NSMakeRange(1, content.length - 1)];
    }
    NSDictionary *attrs = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
        (__bridge id)kSecAttrKeyClass:privateKey ? (__bridge id)kSecAttrKeyClassPrivate : (__bridge id)kSecAttrKeyClassPublic};
    return SecKeyCreateWithData((__bridge CFDataRef)content, (__bridge CFDictionaryRef)attrs, NULL);
}

NSString *QMRSA(BOOL encrypt, NSString *input, NSString *encoded, NSString *padding) {
    BOOL raw = [padding isEqualToString:@"RSA/ECB/NoPadding"];
    if (!raw && ![padding isEqualToString:@"RSA/ECB/OAEPWithSHA1AndMGF1Padding"]) return nil;
    NSData *data = decode(input);
    if (!data) return nil;
    SecKeyRef key = importKey(encoded, !encrypt);
    if (!key) return nil;
    if (raw && encrypt && data.length < SecKeyGetBlockSize(key)) {
        NSMutableData *block = [NSMutableData dataWithLength:SecKeyGetBlockSize(key) - data.length];
        [block appendData:data];
        data = block;
    }
    SecKeyAlgorithm alg = raw ? kSecKeyAlgorithmRSAEncryptionRaw : kSecKeyAlgorithmRSAEncryptionOAEPSHA1;
    CFDataRef output = encrypt ? SecKeyCreateEncryptedData(key, alg, (__bridge CFDataRef)data, NULL)
                               : SecKeyCreateDecryptedData(key, alg, (__bridge CFDataRef)data, NULL);
    CFRelease(key);
    return resultString(CFBridgingRelease(output), encrypt);
}

NSDictionary *QMGenerateRSAPair(void) {
    NSDictionary *attrs = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
                            (__bridge id)kSecAttrKeySizeInBits:@2048};
    SecKeyRef secret = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attrs, NULL);
    if (!secret) return nil;
    SecKeyRef pub = SecKeyCopyPublicKey(secret);
    NSString *privateKey = [wrappedKey(secret, YES) base64EncodedStringWithOptions:0];
    NSString *publicKey = pub ? [wrappedKey(pub, NO) base64EncodedStringWithOptions:0] : nil;
    CFRelease(secret);
    if (pub) CFRelease(pub);
    return privateKey && publicKey ? @{@"privateKey":privateKey, @"publicKey":publicKey} : nil;
}
