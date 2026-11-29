#import <Foundation/Foundation.h>

@interface QMUserApiHTTP : NSObject
// 由音源的串行队列调用；回调也在同一个队列上派发。
- (instancetype)initWithQueue:(dispatch_queue_t)queue;
- (void)request:(NSDictionary *)request complete:(void (^)(NSString *json))complete;
- (void)cancel:(NSString *)identifier;
- (void)invalidate;
@end
