#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSNotificationName const QMLocalPlayerDidChangeNotification;

@interface QMLocalPlayer : NSObject
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *tracks;
@property (nonatomic, readonly) NSInteger currentIndex;
@property (nonatomic, readonly) BOOL playing;
@property (nonatomic, readonly) NSTimeInterval currentTime;
@property (nonatomic, readonly) NSTimeInterval duration;
@property (nonatomic, copy, readonly, nullable) NSString *lastError;

- (void)importURLs:(NSArray<NSURL *> *)urls completion:(void (^)(NSString * _Nullable error))completion;
- (void)playAtIndex:(NSInteger)index;
- (void)togglePlayback;
- (void)next;
- (void)previous;
- (void)seekTo:(NSTimeInterval)seconds;
@end

NS_ASSUME_NONNULL_END
