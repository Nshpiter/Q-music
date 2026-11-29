#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>
#import <ifaddrs.h>
#import <arpa/inet.h>
#import <net/if.h>

@interface QMSystem : NSObject <RCTBridgeModule>
@end

@implementation QMSystem
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return NO; }

RCT_EXPORT_METHOD(setKeepAwake:(BOOL)enabled) {
    dispatch_async(dispatch_get_main_queue(), ^{ UIApplication.sharedApplication.idleTimerDisabled = enabled; });
}
RCT_EXPORT_METHOD(getDeviceName:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve(UIDevice.currentDevice.name ?: @"iPhone");
}
RCT_EXPORT_METHOD(getSystemLocales:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    resolve(NSLocale.preferredLanguages.firstObject ?: @"en-US");
}
RCT_EXPORT_METHOD(getWIFIIPV4Address:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    struct ifaddrs *list = NULL;
    NSString *address = @"";
    if (!getifaddrs(&list)) {
        for (struct ifaddrs *item = list; item != NULL; item = item->ifa_next) {
            if (!item->ifa_addr || item->ifa_addr->sa_family != AF_INET || !(item->ifa_flags & IFF_UP)) continue;
            if (strcmp(item->ifa_name, "en0") != 0) continue;
            char ip[INET_ADDRSTRLEN];
            struct sockaddr_in *local = (struct sockaddr_in *)item->ifa_addr;
            if (inet_ntop(AF_INET, &local->sin_addr, ip, sizeof(ip))) address = @(ip);
            break;
        }
        freeifaddrs(list);
    }
    resolve(address);
}
RCT_EXPORT_METHOD(showToast:(NSString *)message duration:(nonnull NSNumber *)duration) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIView *host = RCTPresentedViewController().view;
        if (!host || !message.length) return;
        const NSInteger tag = 831002;
        [[host viewWithTag:tag] removeFromSuperview];
        UILabel *label = [UILabel new];
        label.tag = tag;
        label.numberOfLines = 0;
        label.textAlignment = NSTextAlignmentCenter;
        label.textColor = UIColor.whiteColor;
        label.font = [UIFont preferredFontForTextStyle:UIFontTextStyleFootnote];
        label.backgroundColor = [UIColor colorWithWhite:0.14 alpha:0.94];
        label.text = message;
        label.layer.cornerRadius = 10;
        label.clipsToBounds = YES;
        label.userInteractionEnabled = NO;
        CGSize size = [label sizeThatFits:CGSizeMake(MAX(96, host.bounds.size.width - 64), CGFLOAT_MAX)];
        label.bounds = CGRectMake(0, 0, MIN(host.bounds.size.width - 24, size.width + 24), size.height + 16);
        label.center = CGPointMake(CGRectGetMidX(host.bounds), CGRectGetMaxY(host.bounds) - host.safeAreaInsets.bottom - 58);
        [host addSubview:label];
        UIAccessibilityPostNotification(UIAccessibilityAnnouncementNotification, message);
        [UIView animateWithDuration:0.2 delay:duration.doubleValue options:0 animations:^{ label.alpha = 0; }
                         completion:^(BOOL finished) { [label removeFromSuperview]; }];
    });
}
@end
