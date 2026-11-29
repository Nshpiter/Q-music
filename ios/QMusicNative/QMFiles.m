#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UIKit/UIKit.h>

@interface QMFiles : NSObject <RCTBridgeModule, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic, strong) NSURL *target;
@property(nonatomic) BOOL music;
@end

@implementation QMFiles
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_EXPORT_METHOD(pickDocument:(NSArray<NSString *> *)extensions directory:(NSString *)path resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSMutableArray<UTType *> *types = [NSMutableArray array];
    for (NSString *ext in extensions) {
        UTType *type = [UTType typeWithFilenameExtension:ext];
        if (type) [types addObject:type];
    }
    NSURL *parent = [NSURL fileURLWithPath:path isDirectory:YES];
    [self presentTypes:types.count ? types : @[UTTypeData] directory:parent music:NO resolve:resolve reject:reject];
}

RCT_EXPORT_METHOD(pickAudio:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    NSURL *docs = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask].firstObject;
    [self presentTypes:@[UTTypeAudio] directory:[docs URLByAppendingPathComponent:@"Music/Imported" isDirectory:YES] music:YES resolve:resolve reject:reject];
}

- (void)presentTypes:(NSArray<UTType *> *)types directory:(NSURL *)directory music:(BOOL)music resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    UIViewController *host = RCTPresentedViewController();
    if (self.resolve || !host.view.window) {
        reject(@"picker_unavailable", @"文件选择器暂时无法打开", nil);
        return;
    }
    self.resolve = resolve;
    self.reject = reject;
    self.music = music;
    self.target = [directory URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:types asCopy:NO];
    picker.delegate = self;
    picker.allowsMultipleSelection = music;
    [host presentViewController:picker animated:YES completion:nil];
    picker.presentationController.delegate = self;
}

- (void)clear {
    self.resolve = nil;
    self.reject = nil;
    self.target = nil;
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
    if (self.resolve) self.resolve(nil);
    [self clear];
}
- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
    if (self.resolve) self.resolve(nil);
    [self clear];
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    NSURL *directory = self.target;
    BOOL music = self.music;
    RCTPromiseResolveBlock resolve = self.resolve;
    RCTPromiseRejectBlock reject = self.reject;
    [self clear];
    if (!resolve || !urls.count) { if (resolve) resolve(nil); return; }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSFileManager *fm = NSFileManager.defaultManager;
        NSError *error = nil;
        if (![fm createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:&error]) {
            reject(@"import_directory", error.localizedDescription, error);
            return;
        }
        NSURL *destination = nil;
        for (NSURL *source in urls) {
            NSURL *target = [directory URLByAppendingPathComponent:source.lastPathComponent];
            if ([fm fileExistsAtPath:target.path]) {
                NSString *uniqueName = [NSString stringWithFormat:@"%@-%@.%@", source.lastPathComponent.stringByDeletingPathExtension,
                                        NSUUID.UUID.UUIDString, source.pathExtension];
                target = [directory URLByAppendingPathComponent:uniqueName];
            }
            BOOL scope = [source startAccessingSecurityScopedResource];
            __block NSError *copyError = nil;
            @try {
                NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
                [coordinator coordinateReadingItemAtURL:source options:0 error:&error byAccessor:^(NSURL *readable) {
                    [fm copyItemAtURL:readable toURL:target error:&copyError];
                }];
            } @finally { if (scope) [source stopAccessingSecurityScopedResource]; }
            if (copyError) error = copyError;
            if (error) break;
            destination = target;
        }
        if (error) {
            [fm removeItemAtURL:directory error:NULL];
            reject(@"file_copy", error.localizedDescription, error);
        } else {
            resolve(music ? directory.path : destination.path);
        }
    });
}
@end
