#import <UIKit/UIKit.h>
#import "QMLibraryViewController.h"

@interface QMSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation QMSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    if (![scene isKindOfClass:UIWindowScene.class]) return;
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    self.window.rootViewController = [[UINavigationController alloc] initWithRootViewController:[QMLibraryViewController new]];
    [self.window makeKeyAndVisible];
}
@end

@interface QMAppDelegate : UIResponder <UIApplicationDelegate>
@end
@implementation QMAppDelegate
@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass(QMAppDelegate.class));
    }
}
