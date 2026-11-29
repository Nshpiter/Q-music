#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>
#import <React/RCTRootView.h>

@interface LxMusicMobileTests : XCTestCase
@end

@implementation LxMusicMobileTests
- (UIView *)find:(NSString *)identifier inView:(UIView *)view {
  if ([view.accessibilityIdentifier isEqualToString:identifier]) return view;
  for (UIView *child in view.subviews) {
    UIView *match = [self find:identifier inView:child];
    if (match) return match;
  }
  return nil;
}

- (NSArray<UIWindow *> *)applicationWindows {
  NSMutableOrderedSet *windows = [NSMutableOrderedSet orderedSet];
  UIWindow *mainWindow = UIApplication.sharedApplication.delegate.window;
  if (mainWindow) [windows addObject:mainWindow];
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if ([scene isKindOfClass:UIWindowScene.class]) [windows addObjectsFromArray:((UIWindowScene *)scene).windows];
  }
  [windows addObjectsFromArray:UIApplication.sharedApplication.windows];
  return windows.array;
}

- (void)describe:(UIView *)view labels:(NSMutableArray<NSString *> *)labels {
  if (labels.count >= 60) return;
  NSString *label = view.accessibilityIdentifier ?: view.accessibilityLabel;
  if (label.length) [labels addObject:[label substringToIndex:MIN(label.length, 320)]];
  for (UIView *child in view.subviews) [self describe:child labels:labels];
}

- (void)testBundledMobileClientReachesHome {
  XCTAssertNotNil([NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"]);
  XCTestExpectation *home = [self expectationWithDescription:@"React Native home, settings, queue and lyrics"];
  NSURL *documents = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask].firstObject;
  NSURL *result = [documents URLByAppendingPathComponent:@"ios-smoke-result.txt"];
  [NSFileManager.defaultManager removeItemAtURL:result error:nil];
  __block RCTRootView *probe = nil;
  __block BOOL sawSettings = NO;
  NSTimer *timer = [NSTimer timerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
    for (UIWindow *window in self.applicationWindows) {
      UIView *view = [self find:@"qmusic-mobile-home" inView:window];
      if (view && !probe) {
        while (view && ![view isKindOfClass:RCTRootView.class]) view = view.superview;
        if (!view) continue;
        probe = [[RCTRootView alloc] initWithBridge:((RCTRootView *)view).bridge moduleName:@"QMusicSimulatorProbe" initialProperties:nil];
        probe.frame = CGRectMake(0, 0, 1, 1);
        [window addSubview:probe];
      }
      if ([self find:@"settings-overview-layer" inView:window]) sawSettings = YES;
      NSString *status = [NSString stringWithContentsOfURL:result encoding:NSUTF8StringEncoding error:nil];
      if (status.length && (sawSettings || ![status isEqualToString:@"ok"])) {
        XCTAssertEqualObjects(status, @"ok");
        [timer invalidate];
        [home fulfill];
        return;
      }
    }
  }];
  [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
  [self waitForExpectationsWithTimeout:100 handler:^(NSError *error) {
    if (!error) return;
    NSURL *trace = [documents URLByAppendingPathComponent:@"ios-smoke-progress.txt"];
    NSMutableArray *labels = [NSMutableArray array];
    for (UIWindow *window in self.applicationWindows) [self describe:window labels:labels];
    XCTFail(@"simulator probe=%@ settings=%@ result=%@ progress=%@ visible=%@", probe ? @"mounted" : @"missing",
            sawSettings ? @"yes" : @"no", [NSString stringWithContentsOfURL:result encoding:NSUTF8StringEncoding error:nil],
            [NSString stringWithContentsOfURL:trace encoding:NSUTF8StringEncoding error:nil], [labels componentsJoinedByString:@" | "]);
  }];
  [probe removeFromSuperview];
  [timer invalidate];
}
@end
