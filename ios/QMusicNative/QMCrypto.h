#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSString *QMAES(BOOL encrypt, NSString *input, NSString *key, NSString *iv, NSString *mode);
FOUNDATION_EXPORT NSString *QMRSA(BOOL encrypt, NSString *input, NSString *key, NSString *padding);
FOUNDATION_EXPORT NSString *QMDigest(NSString *text, BOOL sha1);
FOUNDATION_EXPORT NSDictionary *QMGenerateRSAPair(void);
