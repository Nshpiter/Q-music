#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>

@interface LxMusicMobileTests : XCTestCase
@end

@implementation LxMusicMobileTests
- (BOOL)containsHome:(UIView *)view {
  if ([view.accessibilityIdentifier isEqualToString:@"qmusic-mobile-home"]) return YES;
  for (UIView *child in view.subviews) {
    if ([self containsHome:child]) return YES;
  }
  return NO;
}

- (void)testBundledMobileClientReachesHome {
  XCTAssertNotNil([NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"]);
  XCTestExpectation *home = [self expectationWithDescription:@"React Native mobile home is mounted"];
  NSTimer *timer = [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
    for (UIWindow *window in UIApplication.sharedApplication.windows) {
      if ([self containsHome:window]) {
        [timer invalidate];
        [home fulfill];
        return;
      }
    }
  }];
  [self waitForExpectationsWithTimeout:75 handler:nil];
  [timer invalidate];
}
@end
