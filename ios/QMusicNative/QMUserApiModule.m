#import <React/RCTEventEmitter.h>
#import "QMUserApiRuntime.h"

@interface QMUserApiModule : RCTEventEmitter
@end

@implementation QMUserApiModule {
    NSMutableDictionary<NSString *, QMUserApiRuntime *> *_scripts;
    NSString *_preload;
}
RCT_EXPORT_MODULE(UserApiModule)
+ (BOOL)requiresMainQueueSetup { return NO; }
- (NSArray<NSString *> *)supportedEvents { return @[@"api-action"]; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (NSString *)preload {
    if (!_preload) {
        NSBundle *main = NSBundle.mainBundle;
        NSURL *url = [main URLForResource:@"user-api-preload" withExtension:@"js"];
        if (!url) {
            NSURL *bundleURL = [main URLForResource:@"QMusicNativeResources" withExtension:@"bundle"];
            if (bundleURL) url = [[NSBundle bundleWithURL:bundleURL] URLForResource:@"user-api-preload" withExtension:@"js"];
        }
        if (url) _preload = [NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
    }
    return _preload;
}

RCT_EXPORT_METHOD(loadScript:(NSDictionary *)info) {
    NSString *identifier = info[@"runtimeId"];
    if (!identifier.length) return;
    if (!_scripts) _scripts = [NSMutableDictionary dictionary];
    [_scripts[identifier] invalidate];
    __weak QMUserApiModule *weakSelf = self;
    QMUserApiRuntime *runtime = [[QMUserApiRuntime alloc] initWithInfo:info preload:[self preload] event:^(NSString *action, NSString *json) {
        dispatch_async(dispatch_get_main_queue(), ^{
            QMUserApiModule *module = weakSelf;
            if (module && module->_scripts[identifier]) {
                [module sendEventWithName:@"api-action" body:@{@"runtimeId":identifier, @"action":action, @"data":json}];
            }
        });
    }];
    _scripts[identifier] = runtime;
}
RCT_EXPORT_METHOD(sendAction:(NSString *)identifier action:(NSString *)action json:(NSString *)json) {
    [_scripts[identifier] sendAction:action json:json];
}
RCT_EXPORT_METHOD(destroyScript:(NSString *)identifier) {
    [_scripts[identifier] invalidate];
    [_scripts removeObjectForKey:identifier];
}
RCT_EXPORT_METHOD(destroy) {
    for (QMUserApiRuntime *runtime in _scripts.allValues) [runtime invalidate];
    [_scripts removeAllObjects];
}
- (void)invalidate {
    if (NSThread.isMainThread) [self destroy];
    else dispatch_sync(dispatch_get_main_queue(), ^{ [self destroy]; });
    [super invalidate];
}
@end
