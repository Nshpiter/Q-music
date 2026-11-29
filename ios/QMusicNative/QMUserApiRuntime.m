#import "QMUserApiRuntime.h"
#import "QMUserApiHTTP.h"
#import "QMCrypto.h"
#import <JavaScriptCore/JavaScriptCore.h>
#import <math.h>

@interface QMUserApiRuntime ()
@property(atomic) BOOL invalidated;
@end

@implementation QMUserApiRuntime {
    dispatch_queue_t _queue;
    JSContext *_context;
    NSString *_key;
    QMSourceEvent _event;
    QMUserApiHTTP *_http;
    BOOL _didInit;
}

- (instancetype)initWithInfo:(NSDictionary *)info preload:(NSString *)preload event:(QMSourceEvent)event {
    self = [super init];
    if (!self) return nil;
    _queue = dispatch_queue_create("io.github.nshpiter.qmusic.user-api", DISPATCH_QUEUE_SERIAL);
    _event = [event copy];
    _http = [[QMUserApiHTTP alloc] initWithQueue:_queue];
    _key = NSUUID.UUID.UUIDString;
    dispatch_async(_queue, ^{
        if (self.invalidated) return;
        [self load:info preload:preload];
    });
    return self;
}

- (void)emit:(NSString *)action json:(NSString *)json {
    if (self.invalidated) return;
    if ([action isEqualToString:@"request"] || [action isEqualToString:@"cancelRequest"]) {
        id data = [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding]
                                                 options:NSJSONReadingFragmentsAllowed error:NULL];
        if ([action isEqualToString:@"request"] && [data isKindOfClass:NSDictionary.class]) {
            __weak QMUserApiRuntime *weakSelf = self;
            [_http request:data complete:^(NSString *response) {
                QMUserApiRuntime *runtime = weakSelf;
                if (runtime && !runtime.invalidated) [runtime call:@"response" argument:response];
            }];
        } else if ([data isKindOfClass:NSString.class]) {
            [_http cancel:data];
        }
        return;
    }
    if ([action isEqualToString:@"init"]) {
        if (_didInit) return;
        _didInit = YES;
    }
    _event(action, json);
}

- (void)fail:(NSString *)message {
    NSString *clean = message.length ? [message substringToIndex:MIN(message.length, 1024)] : @"无法启动自定义音源";
    NSDictionary *data = @{@"status":@NO, @"info":NSNull.null, @"errorMessage":clean};
    NSData *json = [NSJSONSerialization dataWithJSONObject:data options:0 error:nil];
    [self emit:@"init" json:[[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]];
}

- (void)load:(NSDictionary *)info preload:(NSString *)preload {
    if (!preload.length) {
        [self fail:@"缺少音源运行环境"];
        return;
    }
    JSContext *ctx = [[JSContext alloc] initWithVirtualMachine:[JSVirtualMachine new]];
    _context = ctx;
    __weak QMUserApiRuntime *weakSelf = self;
    ctx.exceptionHandler = ^(JSContext *context, JSValue *exception) {
        [weakSelf fail:exception.toString];
        context.exception = exception;
    };
    ctx[@"__lx_native_call__"] = ^(NSString *key, NSString *action, NSString *json) {
        QMUserApiRuntime *runtime = weakSelf;
        if (runtime && [runtime->_key isEqualToString:key]) [runtime emit:action json:json];
    };
    ctx[@"__lx_native_call__set_timeout"] = ^(double token, double milliseconds) {
        QMUserApiRuntime *runtime = weakSelf;
        if (!runtime || runtime.invalidated || !isfinite(milliseconds) || milliseconds < 0) return;
        int64_t delay = (int64_t)(MIN(milliseconds, INT32_MAX) * NSEC_PER_MSEC);
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, delay), runtime->_queue, ^{
            QMUserApiRuntime *target = weakSelf;
            if (target && !target.invalidated) [target call:@"__set_timeout__" argument:@(token)];
        });
    };
    ctx[@"__lx_native_call__utils_str2b64"] = ^NSString *(NSString *str) {
        return [[str dataUsingEncoding:NSUTF8StringEncoding] base64EncodedStringWithOptions:0];
    };
    ctx[@"__lx_native_call__utils_b642buf"] = ^NSString *(NSString *str) {
        NSData *data = [[NSData alloc] initWithBase64EncodedString:str options:NSDataBase64DecodingIgnoreUnknownCharacters];
        const uint8_t *bytes = data.bytes;
        NSMutableArray *buffer = [NSMutableArray arrayWithCapacity:data.length];
        for (NSUInteger i = 0; i < data.length; ++i) [buffer addObject:@(bytes[i])];
        NSData *json = [NSJSONSerialization dataWithJSONObject:buffer options:0 error:nil];
        return [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    };
    ctx[@"__lx_native_call__utils_str2md5"] = ^NSString *(NSString *encoded) {
        return QMDigest(encoded.stringByRemovingPercentEncoding ?: encoded, NO);
    };
    ctx[@"__lx_native_call__utils_aes_encrypt"] = ^NSString *(NSString *input, NSString *key, NSString *iv, NSString *mode) {
        return QMAES(YES, input, key, iv, mode) ?: @"";
    };
    ctx[@"__lx_native_call__utils_rsa_encrypt"] = ^NSString *(NSString *input, NSString *key, NSString *padding) {
        return QMRSA(YES, input, key, padding) ?: @"";
    };
    // 裸 JSContext 没有 RN、文件接口或网络；请求通过共享预载及宿主消息处理。
    [ctx evaluateScript:@"globalThis.console ??= {log(){},info(){},warn(){},error(){},debug(){}};"];
    [ctx evaluateScript:preload];
    if (ctx.exception) return;
    NSArray *arguments = @[_key, info[@"id"] ?: @"", info[@"name"] ?: @"", info[@"description"] ?: @"",
                            info[@"version"] ?: @"", info[@"author"] ?: @"", info[@"homepage"] ?: @"", info[@"script"] ?: @""];
    [ctx[@"lx_setup"] callWithArguments:arguments];
    if (!ctx.exception && !self.invalidated) [ctx evaluateScript:arguments.lastObject];
}

- (void)call:(NSString *)action argument:(id)argument {
    [_context[@"__lx_native__"] callWithArguments:@[_key, action, argument]];
}

- (void)sendAction:(NSString *)action json:(NSString *)json {
    dispatch_async(_queue, ^{
        if (!self.invalidated) [self call:action argument:json];
    });
}

- (void)invalidate {
    self.invalidated = YES;
    dispatch_async(_queue, ^{
        [self->_http invalidate];
        self->_context = nil;
    });
}
@end
