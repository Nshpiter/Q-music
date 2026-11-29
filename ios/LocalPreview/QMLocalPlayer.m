#import "QMLocalPlayer.h"
#import <AVFoundation/AVFoundation.h>
#import <MediaPlayer/MediaPlayer.h>
#import <math.h>

NSNotificationName const QMLocalPlayerDidChangeNotification = @"QMLocalPlayerDidChange";

@interface QMLocalPlayer () <AVAudioPlayerDelegate>
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *tracks;
@property (nonatomic, readwrite) NSInteger currentIndex;
@property (nonatomic, copy, readwrite, nullable) NSString *lastError;
@end

@implementation QMLocalPlayer {
    NSURL *_library;
    dispatch_queue_t _importQueue;
    AVAudioPlayer *_audio;
    BOOL _wantsPlayback;
    BOOL _resumeAfterInterruption;
}

- (instancetype)init {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSURL *support = [fm URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    return [self initWithLibraryDirectory:[support URLByAppendingPathComponent:@"LocalLibrary" isDirectory:YES]];
}

- (instancetype)initWithLibraryDirectory:(NSURL *)directory {
    self = [super init];
    if (!self) return nil;
    _library = [directory copy];
    _importQueue = dispatch_queue_create("music.q.local-import", DISPATCH_QUEUE_SERIAL);
    _currentIndex = -1;
    _tracks = [self readLibrary];

    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(interruption:) name:AVAudioSessionInterruptionNotification object:nil];
    [center addObserver:self selector:@selector(routeChange:) name:AVAudioSessionRouteChangeNotification object:nil];
    for (MPRemoteCommand *command in [self remoteCommands]) {
        [command addTarget:self action:@selector(handleRemoteCommand:)];
    }
    [self updateSystemControls];
    return self;
}

- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    for (MPRemoteCommand *command in [self remoteCommands]) [command removeTarget:self];
}

- (NSArray<NSDictionary *> *)readLibrary {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSArray<NSURL *> *folders = [fm contentsOfDirectoryAtURL:_library includingPropertiesForKeys:nil
                                                     options:NSDirectoryEnumerationSkipsHiddenFiles error:NULL];
    NSMutableArray *tracks = [NSMutableArray array];
    for (NSURL *folder in folders) {
        NSDictionary *entry = [NSDictionary dictionaryWithContentsOfURL:[folder URLByAppendingPathComponent:@"info.plist"]];
        NSString *fileName = entry[@"file"];
        if (![entry[@"id"] isEqual:folder.lastPathComponent] || ![fileName isKindOfClass:NSString.class] ||
            ![fileName isEqual:fileName.lastPathComponent] || ![entry[@"title"] isKindOfClass:NSString.class] ||
            ![entry[@"artist"] isKindOfClass:NSString.class]) continue;
        if ([fm fileExistsAtPath:[folder URLByAppendingPathComponent:fileName].path]) [tracks addObject:entry];
    }
    return [tracks sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        NSComparisonResult order = [a[@"order"] compare:b[@"order"]];
        return order == NSOrderedSame ? [a[@"id"] compare:b[@"id"]] : order;
    }];
}

- (NSURL *)audioURL:(NSDictionary *)entry {
    return [[_library URLByAppendingPathComponent:entry[@"id"] isDirectory:YES] URLByAppendingPathComponent:entry[@"file"]];
}

- (NSDictionary *)importURL:(NSURL *)url existing:(NSArray<NSDictionary *> *)existing error:(NSError **)error {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *identifier = NSUUID.UUID.UUIDString;
    if (![fm createDirectoryAtURL:_library withIntermediateDirectories:YES attributes:nil error:error]) return nil;
    // 在同一卷的临时目录中备好音频和元数据，再一次移动到曲库。
    NSURL *stage = [fm URLForDirectory:NSItemReplacementDirectory inDomain:NSUserDomainMask appropriateForURL:_library create:YES error:error];
    if (!stage) return nil;
    NSString *name = url.lastPathComponent;
    NSString *extension = name.pathExtension;
    NSString *file = extension.length ? [@"audio" stringByAppendingPathExtension:extension] : @"audio";
    NSURL *copy = [stage URLByAppendingPathComponent:file];
    @try {
        __block NSError *copyError = nil;
        NSError *coordinateError = nil;
        BOOL scoped = [url startAccessingSecurityScopedResource];
        @try {
            NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
            [coordinator coordinateReadingItemAtURL:url options:0 error:&coordinateError byAccessor:^(NSURL *source) {
                [fm copyItemAtURL:source toURL:copy error:&copyError];
            }];
        } @finally {
            if (scoped) [url stopAccessingSecurityScopedResource];
        }
        if (coordinateError || copyError) {
            *error = coordinateError ?: copyError;
            return nil;
        }
        for (NSDictionary *track in existing) {
            if ([track[@"originalName"] isEqual:name] && [fm contentsEqualAtPath:copy.path andPath:[self audioURL:track].path]) return nil;
        }
        AVAudioPlayer *probe = [[AVAudioPlayer alloc] initWithContentsOfURL:copy error:error];
        if (!probe || !(probe.duration > 0)) {
            if (!*error) *error = [NSError errorWithDomain:@"QMLocalPlayer" code:1 userInfo:@{NSLocalizedDescriptionKey: @"无法读取音频时长或格式"}];
            return nil;
        }
        AVURLAsset *asset = [AVURLAsset URLAssetWithURL:copy options:nil];
        NSArray *metadata = asset.commonMetadata;
        AVMetadataItem *titleTag = [AVMetadataItem metadataItemsFromArray:metadata withKey:AVMetadataCommonKeyTitle keySpace:AVMetadataKeySpaceCommon].firstObject;
        AVMetadataItem *artistTag = [AVMetadataItem metadataItemsFromArray:metadata withKey:AVMetadataCommonKeyArtist keySpace:AVMetadataKeySpaceCommon].firstObject;
        NSString *title = titleTag.stringValue;
        NSString *artist = artistTag.stringValue;
        NSNumber *order = @([existing.lastObject[@"order"] unsignedLongLongValue] + 1);
        NSDictionary *track = @{@"id":identifier, @"originalName":name, @"file":file, @"order":order,
                                @"title":title.length ? title : name.stringByDeletingPathExtension, @"artist":artist ?: @""};
        if (![track writeToURL:[stage URLByAppendingPathComponent:@"info.plist"] error:error]) return nil;
        if (![fm moveItemAtURL:stage toURL:[_library URLByAppendingPathComponent:identifier isDirectory:YES] error:error]) return nil;
        return track;
    } @finally {
        if ([fm fileExistsAtPath:stage.path]) [fm removeItemAtURL:stage error:NULL];
    }
}

- (void)importURLs:(NSArray<NSURL *> *)urls completion:(void (^)(NSString *))completion {
    NSArray<NSURL *> *selection = [urls copy];
    dispatch_async(_importQueue, ^{
        NSMutableArray *tracks = [[self readLibrary] mutableCopy];
        NSMutableArray *errors = [NSMutableArray array];
        for (NSURL *url in selection) {
            @autoreleasepool {
                NSError *error = nil;
                NSDictionary *track = [self importURL:url existing:tracks error:&error];
                if (track) [tracks addObject:track];
                if (error) [errors addObject:[NSString stringWithFormat:@"%@：%@", url.lastPathComponent, error.localizedDescription]];
            }
        }
        NSString *message = errors.count ? [errors componentsJoinedByString:@"\n"] : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            self.tracks = tracks;
            [self changed];
            completion(message);
        });
    });
}

- (BOOL)playing { return _audio.isPlaying; }
- (NSTimeInterval)currentTime { return _audio.currentTime; }
- (NSTimeInterval)duration { return _audio.duration; }

- (void)playAtIndex:(NSInteger)index {
    if (index < 0 || index >= (NSInteger)self.tracks.count) return;
    NSError *error = nil;
    AVAudioPlayer *audio = [[AVAudioPlayer alloc] initWithContentsOfURL:[self audioURL:self.tracks[index]] error:&error];
    if (!audio) {
        self.lastError = error.localizedDescription ?: @"无法打开这首歌";
        [self changed];
        return;
    }
    [_audio stop];
    _audio = audio;
    _audio.delegate = self;
    self.currentIndex = index;
    [self resume];
}

- (void)resume {
    if (!_audio) {
        [self playAtIndex:0];
        return;
    }
    _resumeAfterInterruption = NO;
    NSError *error = nil;
    AVAudioSession *session = AVAudioSession.sharedInstance;
    BOOL ready = [session setCategory:AVAudioSessionCategoryPlayback error:&error] && [session setActive:YES error:&error];
    _wantsPlayback = ready && [_audio play];
    self.lastError = _wantsPlayback ? nil : (error.localizedDescription ?: @"音频暂时无法播放");
    [self changed];
}

- (void)pause {
    _resumeAfterInterruption = NO;
    _wantsPlayback = NO;
    [_audio pause];
    [AVAudioSession.sharedInstance setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:NULL];
    [self changed];
}

- (void)togglePlayback {
    if (self.playing) [self pause];
    else [self resume];
}

- (void)next {
    if (!self.tracks.count) return;
    [self playAtIndex:(self.currentIndex + 1) % (NSInteger)self.tracks.count];
}

- (void)previous {
    if (!self.tracks.count) return;
    NSInteger index = self.currentIndex <= 0 ? (NSInteger)self.tracks.count - 1 : self.currentIndex - 1;
    [self playAtIndex:index];
}

- (void)seekTo:(NSTimeInterval)seconds {
    if (!_audio || !isfinite(seconds)) return;
    _audio.currentTime = MAX(0, MIN(seconds, self.duration));
    [self changed];
}

- (void)audioPlayerDidFinishPlaying:(AVAudioPlayer *)player successfully:(BOOL)success {
    if (player != _audio) return;
    if (success && self.currentIndex + 1 < (NSInteger)self.tracks.count) {
        [self next];
        return;
    }
    if (!success) self.lastError = @"这首歌的音频解码失败";
    _audio.currentTime = 0;
    [self pause];
}

- (void)audioPlayerDecodeErrorDidOccur:(AVAudioPlayer *)player error:(NSError *)error {
    if (player != _audio) return;
    self.lastError = error.localizedDescription ?: @"这首歌的音频解码失败";
    [self pause];
}

- (void)interruption:(NSNotification *)notification {
    NSDictionary *info = notification.userInfo;
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([info[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue] == AVAudioSessionInterruptionTypeBegan) {
            self->_resumeAfterInterruption = self->_wantsPlayback;
            self->_wantsPlayback = NO;
            [self->_audio pause];
            [self changed];
        } else {
            BOOL resume = self->_resumeAfterInterruption && ([info[AVAudioSessionInterruptionOptionKey] unsignedIntegerValue] & AVAudioSessionInterruptionOptionShouldResume);
            self->_resumeAfterInterruption = NO;
            if (resume) [self resume];
        }
    });
}

- (void)routeChange:(NSNotification *)notification {
    if ([notification.userInfo[AVAudioSessionRouteChangeReasonKey] unsignedIntegerValue] != AVAudioSessionRouteChangeReasonOldDeviceUnavailable) return;
    dispatch_async(dispatch_get_main_queue(), ^{ [self pause]; });
}

- (NSArray<MPRemoteCommand *> *)remoteCommands {
    MPRemoteCommandCenter *commands = MPRemoteCommandCenter.sharedCommandCenter;
    return @[commands.playCommand, commands.pauseCommand, commands.togglePlayPauseCommand, commands.nextTrackCommand,
             commands.previousTrackCommand, commands.changePlaybackPositionCommand];
}

- (MPRemoteCommandHandlerStatus)handleRemoteCommand:(MPRemoteCommandEvent *)event {
    dispatch_async(dispatch_get_main_queue(), ^{
        MPRemoteCommandCenter *commands = MPRemoteCommandCenter.sharedCommandCenter;
        if (event.command == commands.playCommand) [self resume];
        else if (event.command == commands.pauseCommand) [self pause];
        else if (event.command == commands.togglePlayPauseCommand) [self togglePlayback];
        else if (event.command == commands.nextTrackCommand) [self next];
        else if (event.command == commands.previousTrackCommand) [self previous];
        else if ([event isKindOfClass:MPChangePlaybackPositionCommandEvent.class])
            [self seekTo:((MPChangePlaybackPositionCommandEvent *)event).positionTime];
    });
    return MPRemoteCommandHandlerStatusSuccess;
}

- (void)updateSystemControls {
    MPRemoteCommandCenter *commands = MPRemoteCommandCenter.sharedCommandCenter;
    commands.nextTrackCommand.enabled = commands.previousTrackCommand.enabled = self.tracks.count > 1;
    commands.playCommand.enabled = commands.togglePlayPauseCommand.enabled = self.tracks.count > 0;
    commands.pauseCommand.enabled = commands.changePlaybackPositionCommand.enabled = _audio != nil;
    if (!_audio || self.currentIndex < 0 || self.currentIndex >= (NSInteger)self.tracks.count) return;
    NSDictionary *track = self.tracks[self.currentIndex];
    MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = @{
        MPMediaItemPropertyTitle:track[@"title"], MPMediaItemPropertyArtist:track[@"artist"],
        MPMediaItemPropertyPlaybackDuration:@(self.duration), MPNowPlayingInfoPropertyElapsedPlaybackTime:@(self.currentTime),
        MPNowPlayingInfoPropertyPlaybackRate:@(self.playing ? 1.0 : 0.0)
    };
}

- (void)changed {
    [self updateSystemControls];
    [NSNotificationCenter.defaultCenter postNotificationName:QMLocalPlayerDidChangeNotification object:self];
}
@end
