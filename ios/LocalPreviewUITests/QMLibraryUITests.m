#import <XCTest/XCTest.h>

@interface QMLibraryUITests : XCTestCase
@end

@implementation QMLibraryUITests

- (void)testOpenFilesFromLibrary {
    self.continueAfterFailure = NO;
    XCUIApplication *app = [XCUIApplication new];
    app.launchArguments = @[@"-AppleLanguages", @"(en)", @"-AppleLocale", @"en_US"];
    [app launch];

    XCUIElement *importButton = app.buttons[@"importAudio"];
    XCTAssertTrue([importButton waitForExistenceWithTimeout:10]);
    XCTAssertTrue(importButton.hittable);
    [importButton tap];

    XCUIElement *picker = [app descendantsMatchingType:XCUIElementTypeAny][@"audioDocumentPicker"];
    XCUIElement *cancel = [app.buttons matchingPredicate:[NSPredicate predicateWithFormat:
        @"label IN %@", @[@"Cancel", @"取消", @"Close", @"关闭"]]].firstMatch;
    NSPredicate *isPresented = [NSPredicate predicateWithBlock:^BOOL(id object, NSDictionary *bindings) {
        return picker.exists || cancel.exists;
    }];
    [self expectationForPredicate:isPresented evaluatedWithObject:app handler:nil];
    [self waitForExpectationsWithTimeout:15 handler:nil];
    if (cancel.exists && cancel.hittable) {
        [cancel tap];
        NSPredicate *canImportAgain = [NSPredicate predicateWithFormat:@"isHittable == YES"];
        [self expectationForPredicate:canImportAgain evaluatedWithObject:importButton handler:nil];
        [self waitForExpectationsWithTimeout:5 handler:nil];
    }
}

@end
