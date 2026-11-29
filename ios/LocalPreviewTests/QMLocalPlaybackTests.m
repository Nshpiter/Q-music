#import <XCTest/XCTest.h>
#import <AVFoundation/AVFoundation.h>
#import <string.h>
#import "../LocalPreview/QMLocalPlayer.h"

@interface QMLocalPlayer (IsolatedLibrary)
- (instancetype)initWithLibraryDirectory:(NSURL *)directory;
@end

@interface QMLocalPlaybackTests : XCTestCase
@property (nonatomic, strong) NSURL *workDirectory;
@property (nonatomic, strong) NSURL *libraryDirectory;
@end

@implementation QMLocalPlaybackTests

- (void)setUp {
    [super setUp];
    self.continueAfterFailure = NO;
    self.workDirectory = [[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES]
                          URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    self.libraryDirectory = [self.workDirectory URLByAppendingPathComponent:@"Library" isDirectory:YES];
    NSError *error = nil;
    XCTAssertTrue([NSFileManager.defaultManager createDirectoryAtURL:self.workDirectory
                                         withIntermediateDirectories:YES attributes:nil error:&error], @"%@", error);
}

- (void)tearDown {
    [NSFileManager.defaultManager removeItemAtURL:self.workDirectory error:nil];
    [super tearDown];
}

- (NSURL *)writeWAV:(NSString *)title {
    NSURL *url = [self.workDirectory URLByAppendingPathComponent:[title stringByAppendingPathExtension:@"wav"]];
    NSDictionary *settings = @{AVFormatIDKey: @(kAudioFormatLinearPCM),
                               AVSampleRateKey: @16000, AVNumberOfChannelsKey: @1,
                               AVLinearPCMBitDepthKey: @16, AVLinearPCMIsFloatKey: @NO,
                               AVLinearPCMIsBigEndianKey: @NO};
    NSError *error = nil;
    AVAudioFile *file = [[AVAudioFile alloc] initForWriting:url settings:settings error:&error];
    XCTAssertNotNil(file, @"%@", error);
    AVAudioFrameCount frames = 16000 * 5;
    AVAudioPCMBuffer *buffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat frameCapacity:frames];
    buffer.frameLength = frames;
    memset(buffer.floatChannelData[0], 0, frames * sizeof(float));
    XCTAssertTrue([file writeFromBuffer:buffer error:&error], @"%@", error);
    return url;
}

- (void)importFiles:(NSArray<NSURL *> *)files into:(QMLocalPlayer *)player {
    XCTestExpectation *finished = [self expectationWithDescription:@"文件已导入曲库"];
    [player importURLs:files completion:^(NSString *error) {
        XCTAssertTrue(NSThread.isMainThread);
        XCTAssertNil(error);
        [finished fulfill];
    }];
    [self waitForExpectationsWithTimeout:15 handler:nil];
}

- (void)testFilesRemainPlayableAfterOriginalFilesAreGone {
    NSURL *first = [self writeWAV:@"第一首"];
    NSURL *second = [self writeWAV:@"第二首"];
    QMLocalPlayer *player = [[QMLocalPlayer alloc] initWithLibraryDirectory:self.libraryDirectory];
    [self importFiles:@[first, second] into:player];
    [self importFiles:@[second] into:player];
    NSArray *expectedTitles = @[@"第一首", @"第二首"];
    XCTAssertEqualObjects([player.tracks valueForKey:@"title"], expectedTitles);
    NSArray *ids = [player.tracks valueForKey:@"id"];
    XCTAssertFalse(player.playing);
    player = nil;
    XCTAssertTrue([NSFileManager.defaultManager removeItemAtURL:first error:nil]);
    XCTAssertTrue([NSFileManager.defaultManager removeItemAtURL:second error:nil]);

    QMLocalPlayer *restored = [[QMLocalPlayer alloc] initWithLibraryDirectory:self.libraryDirectory];
    XCTAssertEqualObjects([restored.tracks valueForKey:@"id"], ids);
    XCTAssertEqualObjects([restored.tracks valueForKey:@"title"], expectedTitles);
    [restored playAtIndex:0];
    XCTAssertTrue(restored.playing, @"%@", restored.lastError);
    XCTAssertEqualWithAccuracy(restored.duration, 5, 0.05);
    NSPredicate *advanced = [NSPredicate predicateWithFormat:@"currentTime > 0.1"];
    [self expectationForPredicate:advanced evaluatedWithObject:restored handler:nil];
    [self waitForExpectationsWithTimeout:4 handler:nil];
    [restored togglePlayback];
    XCTAssertFalse(restored.playing);
    [restored seekTo:2.0];
    XCTAssertEqualWithAccuracy(restored.currentTime, 2.0, 0.1);

    [restored next];
    XCTAssertEqual(restored.currentIndex, 1);
    XCTAssertTrue(restored.playing, @"%@", restored.lastError);
    [restored previous];
    XCTAssertEqual(restored.currentIndex, 0);
    XCTAssertTrue(restored.playing, @"%@", restored.lastError);
    [restored togglePlayback];
}

@end
