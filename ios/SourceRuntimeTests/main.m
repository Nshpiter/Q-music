#import <Foundation/Foundation.h>
#import "QMCrypto.h"
#import "QMUserApiRuntime.h"

static void require(BOOL success, NSString *message) {
    if (!success) { NSLog(@"FAIL: %@", message); exit(1); }
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        require(argc == 3, @"需要预载脚本路径和本地 HTTP 地址");
        NSString *preload = [NSString stringWithContentsOfFile:@(argv[1]) encoding:NSUTF8StringEncoding error:nil];
        NSURL *url = [NSURL URLWithString:@(argv[2])];
        require(preload.length && [url.host isEqualToString:@"127.0.0.1"], @"本地测试环境");
        NSString *key = @"AAAAAAAAAAAAAAAAAAAAAA==";
        require([QMAES(YES, @"c291cmNl", key, @"", @"AES") isEqualToString:@"kgpZumTs0Jh8GiJZj+9aJw=="], @"AES-ECB 已知向量");
        require([QMAES(NO, @"kgpZumTs0Jh8GiJZj+9aJw==", key, key, @"AES/CBC/PKCS7Padding") isEqualToString:@"source"], @"AES-CBC 解密");
        require([QMDigest(@"abc", YES) isEqualToString:@"a9993e364706816aba3e25717850c26c9cd0d89d"], @"SHA-1");
        NSDictionary *keys = QMGenerateRSAPair();
        require(keys.count == 2, @"RSA 密钥生成");
        NSString *padding = @"RSA/ECB/OAEPWithSHA1AndMGF1Padding";
        NSString *cipher = QMRSA(YES, @"c291cmNl", keys[@"publicKey"], padding);
        require(cipher && [QMRSA(NO, cipher, keys[@"privateKey"], padding) isEqualToString:@"source"], @"RSA 跨格式往返");

        NSString *script = [NSString stringWithFormat:
            @"lx.on(lx.EVENT_NAMES.request, () => new Promise((resolve,reject) => {"
             "lx.request('%@',{},(err,resp,body) => {"
             "if(err)reject(err);else setTimeout(()=>resolve(body.music),5)});"
             "})); lx.send(lx.EVENT_NAMES.inited,{sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}}})",
            url.absoluteString];
        dispatch_semaphore_t init = dispatch_semaphore_create(0), reply = dispatch_semaphore_create(0);
        QMUserApiRuntime *runtime = [[QMUserApiRuntime alloc] initWithInfo:@{@"id":@"fixture",@"script":script}
            preload:preload event:^(NSString *action, NSString *json) {
            NSDictionary *data = [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
            if ([action isEqualToString:@"init"]) {
                require([data[@"status"] boolValue], json);
                dispatch_semaphore_signal(init);
            } else if ([action isEqualToString:@"response"]) {
                require([data[@"result"][@"data"][@"url"] isEqualToString:@"https://example.invalid/fixture.wav"], json);
                dispatch_semaphore_signal(reply);
            }
        }];
        require(dispatch_semaphore_wait(init, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0, @"脚本初始化超时");
        [runtime sendAction:@"request" json:@"{\"requestKey\":\"fixture\",\"data\":{\"source\":\"tx\",\"action\":\"musicUrl\",\"info\":{\"type\":\"128k\"}}}"];
        require(dispatch_semaphore_wait(reply, dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC)) == 0, @"本地脚本请求超时");
        [runtime invalidate];
        NSLog(@"音源初始化、HTTP 回调、计时器、musicUrl 和加密验证通过");
    }
    return 0;
}
