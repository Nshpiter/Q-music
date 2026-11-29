#import <AVFoundation/AVFoundation.h>
#import <React/RCTBridgeModule.h>
#import <ShazamKit/ShazamKit.h>
#import <UIKit/UIKit.h>

@interface QMMusicRecognition : NSObject <RCTBridgeModule, SHSessionDelegate>
@end

@implementation QMMusicRecognition {
    AVAudioEngine *_engine;
    AVAudioMixerNode *_mixer;
    BOOL _hasTap;
    AVAudioSessionCategory _previousCategory;
    AVAudioSessionMode _previousMode;
    AVAudioSessionCategoryOptions _previousOptions;
    SHSignature *_signature;
    SHSession *_matcher;
    RCTPromiseResolveBlock _resolve;
    RCTPromiseRejectBlock _reject;
}

RCT_EXPORT_MODULE(MusicRecognitionModule)
+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_EXPORT_METHOD(requestPermission:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL granted) { resolve(@(granted)); }];
}

- (void)stopCapture {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    [_engine stop];
    if (_hasTap) [_mixer removeTapOnBus:0];
    _hasTap = NO;
    _engine = nil;
    _mixer = nil;
    if (_previousCategory) {
        AVAudioSession *session = AVAudioSession.sharedInstance;
        [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
        [session setCategory:_previousCategory mode:_previousMode options:_previousOptions error:nil];
        _previousCategory = nil;
        _previousMode = nil;
    }
}

- (void)finish:(id)value code:(NSString *)code error:(NSError *)error {
    [self stopCapture];
    _matcher.delegate = nil;
    _matcher = nil;
    _signature = nil;
    RCTPromiseResolveBlock resolve = _resolve;
    RCTPromiseRejectBlock reject = _reject;
    _resolve = nil;
    _reject = nil;
    if (code && reject) reject(code, error.localizedDescription ?: code, error);
    else if (resolve) resolve(value);
}

- (void)interrupted:(NSNotification *)notification {
    if ([notification.name isEqualToString:AVAudioSessionInterruptionNotification] &&
        [notification.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue] != AVAudioSessionInterruptionTypeBegan) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self->_engine) [self finish:nil code:@"recognition_interrupted" error:nil];
    });
}

RCT_EXPORT_METHOD(captureSignature:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    if (_resolve) { reject(@"recognition_busy", @"识曲已在进行", nil); return; }
    _signature = nil;
    AVAudioSession *audio = AVAudioSession.sharedInstance;
    if (audio.recordPermission != AVAudioSessionRecordPermissionGranted) { reject(@"recognition_permission", @"需要麦克风权限", nil); return; }
    if (UIApplication.sharedApplication.applicationState == UIApplicationStateBackground) { reject(@"recognition_interrupted", @"应用已切换至后台", nil); return; }
    _resolve = resolve;
    _reject = reject;
    _previousCategory = audio.category;
    _previousMode = audio.mode;
    _previousOptions = audio.categoryOptions;
    NSError *error = nil;
    if (![audio setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault options:AVAudioSessionCategoryOptionAllowBluetooth error:&error] ||
        ![audio setActive:YES error:&error]) { [self finish:nil code:@"recognition_record_error" error:error]; return; }
    AVAudioEngine *engine = [AVAudioEngine new];
    _engine = engine;
    SHSignatureGenerator *generator = [SHSignatureGenerator new];
    __block BOOL signal = NO;
    __block NSError *captureError = nil;
    @try {
        AVAudioInputNode *inputNode = engine.inputNode;
        AVAudioFormat *input = [inputNode outputFormatForBus:0];
        if (!input.channelCount || input.sampleRate <= 0) { [self finish:nil code:@"recognition_record_error" error:nil]; return; }
        AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:1];
        _mixer = [AVAudioMixerNode new];
        [engine attachNode:_mixer];
        [engine connect:inputNode to:_mixer format:input];
        [engine connect:_mixer to:engine.mainMixerNode format:format];
        // 仅对后级输出静音，以免扬声器回放麦克风声音。
        engine.mainMixerNode.outputVolume = 0;
        [_mixer installTapOnBus:0 bufferSize:4096 format:format block:^(AVAudioPCMBuffer *buffer, AVAudioTime *time) {
            @synchronized (generator) {
                if (captureError) return;
                float *channel = buffer.floatChannelData[0];
                if (!signal && channel) {
                    double energy = 0;
                    for (AVAudioFrameCount index = 0; index < buffer.frameLength; index++) energy += channel[index] * channel[index];
                    signal = energy > 0.000001 * buffer.frameLength;
                }
                NSError *appendError = nil;
                if (![generator appendBuffer:buffer atTime:time error:&appendError]) captureError = appendError;
            }
        }];
        _hasTap = YES;
        [engine prepare];
        if (![engine startAndReturnError:&error]) { [self finish:nil code:@"recognition_record_error" error:error]; return; }
    } @catch (NSException *exception) {
        // iOS 在音频路由切换时，可能会在图连接阶段拒绝先前取得的硬件格式。
        [self finish:nil code:@"recognition_record_error" error:nil];
        return;
    }
    NSNotificationCenter *notifications = NSNotificationCenter.defaultCenter;
    [notifications addObserver:self selector:@selector(interrupted:) name:AVAudioSessionInterruptionNotification object:audio];
    [notifications addObserver:self selector:@selector(interrupted:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (self->_engine != engine) return;
        [self stopCapture];
        @synchronized (generator) {
            if (captureError || !signal) {
                [self finish:nil code:captureError ? @"recognition_engine_error" : @"recognition_silent" error:captureError];
                return;
            }
            self->_signature = [generator signature];
        }
        RCTPromiseResolveBlock done = self->_resolve;
        self->_resolve = nil;
        self->_reject = nil;
        if (done) done(nil);
    });
}

RCT_EXPORT_METHOD(matchSignature:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    if (_resolve) { reject(@"recognition_busy", @"识曲已在进行", nil); return; }
    if (!_signature) { reject(@"recognition_engine_error", @"缺少音乐指纹", nil); return; }
    if (UIApplication.sharedApplication.applicationState == UIApplicationStateBackground) {
        _signature = nil;
        reject(@"recognition_interrupted", @"应用已切换至后台", nil);
        return;
    }
    _resolve = resolve;
    _reject = reject;
    _matcher = [SHSession new];
    _matcher.delegate = self;
    [_matcher matchSignature:_signature];
}

- (void)session:(SHSession *)session didFindMatch:(SHMatch *)match {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self->_matcher != session) return;
        NSMutableArray *songs = [NSMutableArray new];
        NSMutableSet *seen = [NSMutableSet new];
        for (SHMatchedMediaItem *item in match.mediaItems) {
            if (!item.title.length) continue;
            NSString *key = item.shazamID ?: [NSString stringWithFormat:@"%@/%@", item.artist ?: @"", item.title];
            if ([seen containsObject:key]) continue;
            [seen addObject:key];
            [songs addObject:@{ @"id": key, @"name": item.title, @"singer": item.artist ?: @"", @"album": @"" }];
            if (songs.count == 5) break;
        }
        [self finish:songs code:nil error:nil];
    });
}

- (void)session:(SHSession *)session didNotFindMatchForSignature:(SHSignature *)signature error:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self->_matcher != session) return;
        if (!error) { [self finish:@[] code:nil error:nil]; return; }
        NSError *underlying = error.userInfo[NSUnderlyingErrorKey];
        BOOL network = [error.domain isEqualToString:NSURLErrorDomain] || [underlying.domain isEqualToString:NSURLErrorDomain];
        [self finish:nil code:network ? @"recognition_network_error" : @"recognition_shazam_service" error:error];
    });
}

RCT_EXPORT_METHOD(cancel) {
    [self finish:nil code:@"recognition_cancelled" error:nil];
}

- (void)invalidate {
    dispatch_async(dispatch_get_main_queue(), ^{ [self cancel]; });
}
@end
