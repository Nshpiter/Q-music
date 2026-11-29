#import <Foundation/Foundation.h>

typedef void (^QMSourceEvent)(NSString *action, NSString *json);

// 每个导入脚本持有自己的虚拟机和串行队列。
@interface QMUserApiRuntime : NSObject
- (instancetype)initWithInfo:(NSDictionary *)info preload:(NSString *)preload event:(QMSourceEvent)event;
- (void)sendAction:(NSString *)action json:(NSString *)json;
- (void)invalidate;
@end
