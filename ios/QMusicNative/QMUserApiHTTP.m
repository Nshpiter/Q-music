#import "QMUserApiHTTP.h"

static BOOL isWebURL(NSURL *url) {
    return url.host.length && ( [url.scheme.lowercaseString isEqualToString:@"https"] || [url.scheme.lowercaseString isEqualToString:@"http"] );
}

static NSString *fieldValue(id value) {
    if ([value isKindOfClass:NSString.class]) return value;
    if ([value isKindOfClass:NSNumber.class]) return [value stringValue];
    return @"";
}

static NSData *jsonData(id object) {
    return [NSJSONSerialization dataWithJSONObject:object options:NSJSONWritingFragmentsAllowed error:NULL];
}

static NSMutableURLRequest *makeRequest(NSDictionary *input, NSDictionary *options) {
    NSURL *url = [NSURL URLWithString:fieldValue(input[@"url"])];
    if (!isWebURL(url)) return nil;
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPShouldHandleCookies = NO;
    double timeout = [fieldValue(options[@"timeout"]) doubleValue];
    request.timeoutInterval = timeout > 0 ? MIN(timeout / 1000, 60) : 13;
    NSString *method = [fieldValue(options[@"method"]) uppercaseString];
    request.HTTPMethod = method.length ? method : @"GET";
    [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];
    NSDictionary *headers = options[@"headers"];
    if ([headers isKindOfClass:NSDictionary.class]) {
        [headers enumerateKeysAndObjectsUsingBlock:^(NSString *key, id value, BOOL *stop) {
            NSString *header = fieldValue(value);
            NSCharacterSet *newlines = NSCharacterSet.newlineCharacterSet;
            if ([key rangeOfCharacterFromSet:newlines].location == NSNotFound &&
                [header rangeOfCharacterFromSet:newlines].location == NSNotFound)
                [request setValue:header forHTTPHeaderField:key];
        }];
    }
    id body = options[@"body"];
    NSDictionary *form = options[@"form"], *multi = options[@"formData"];
    if ([form isKindOfClass:NSDictionary.class]) {
        NSMutableArray *pairs = [NSMutableArray array];
        NSCharacterSet *unreserved = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
        for (NSString *key in form) {
            NSString *name = [key stringByAddingPercentEncodingWithAllowedCharacters:unreserved];
            NSString *value = [fieldValue(form[key]) stringByAddingPercentEncodingWithAllowedCharacters:unreserved];
            [pairs addObject:[NSString stringWithFormat:@"%@=%@", name, value]];
        }
        [request setValue:@"application/x-www-form-urlencoded" forHTTPHeaderField:@"Content-Type"];
        request.HTTPBody = [[pairs componentsJoinedByString:@"&"] dataUsingEncoding:NSUTF8StringEncoding];
    } else if ([multi isKindOfClass:NSDictionary.class]) {
        NSString *boundary = NSUUID.UUID.UUIDString;
        NSMutableString *text = [NSMutableString string];
        NSCharacterSet *invalidName = [NSCharacterSet characterSetWithCharactersInString:@"\r\n\\\""];
        for (NSString *key in multi) {
            if ([key rangeOfCharacterFromSet:invalidName].location != NSNotFound) return nil;
            [text appendFormat:@"--%@\r\nContent-Disposition: form-data; name=\"%@\"\r\n\r\n%@\r\n", boundary, key, fieldValue(multi[key])];
        }
        [text appendFormat:@"--%@--\r\n", boundary];
        [request setValue:[@"multipart/form-data; boundary=" stringByAppendingString:boundary] forHTTPHeaderField:@"Content-Type"];
        request.HTTPBody = [text dataUsingEncoding:NSUTF8StringEncoding];
    } else if (body && body != NSNull.null) {
        if ([body isKindOfClass:NSString.class]) request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
        else {
            request.HTTPBody = jsonData(body);
            if (![request valueForHTTPHeaderField:@"Content-Type"]) [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
        }
    }
    return request;
}

static id responseBody(NSData *data, BOOL binary) {
    if (binary) {
        const uint8_t *bytes = data.bytes;
        NSMutableArray *values = [NSMutableArray arrayWithCapacity:data.length];
        for (NSUInteger i = 0; i < data.length; ++i) [values addObject:@(bytes[i])];
        return @{@"type":@"Buffer", @"data":values};
    }
    id object = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:NULL];
    return object ?: ([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"");
}

@implementation QMUserApiHTTP {
    dispatch_queue_t _queue;
    NSURLSession *_session;
    NSMutableDictionary<NSString *, NSURLSessionTask *> *_tasks;
}
- (instancetype)initWithQueue:(dispatch_queue_t)queue {
    self = [super init];
    if (!self) return nil;
    _queue = queue;
    _tasks = [NSMutableDictionary dictionary];
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.HTTPCookieStorage = nil;
    config.HTTPShouldSetCookies = NO;
    config.URLCredentialStorage = nil;
    config.URLCache = nil;
    _session = [NSURLSession sessionWithConfiguration:config];
    return self;
}

- (void)request:(NSDictionary *)input complete:(void (^)(NSString *json))complete {
    NSString *identifier = fieldValue(input[@"requestKey"]);
    NSDictionary *options = [input[@"options"] isKindOfClass:NSDictionary.class] ? input[@"options"] : @{};
    NSMutableURLRequest *request = makeRequest(input, options);
    void (^finish)(NSString *, NSDictionary *) = ^(NSString *error, NSDictionary *response) {
        NSData *json = jsonData(@{@"requestKey":identifier, @"error":error ?: NSNull.null, @"response":response ?: NSNull.null});
        complete([[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]);
    };
    if (!request) {
        dispatch_async(_queue, ^{ finish(@"无效的音源请求", nil); });
        return;
    }
    __weak QMUserApiHTTP *weakSelf = self;
    NSURLSessionDataTask *task = [_session dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        QMUserApiHTTP *strongSelf = weakSelf;
        if (!strongSelf) return;
        dispatch_async(strongSelf->_queue, ^{
            if (!strongSelf->_tasks[identifier]) return;
            [strongSelf->_tasks removeObjectForKey:identifier];
            if (error || ![response isKindOfClass:NSHTTPURLResponse.class]) {
                finish(error.localizedDescription ?: @"音源响应无效", nil);
                return;
            }
            NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
            NSMutableDictionary *headers = [NSMutableDictionary dictionary];
            for (NSString *name in http.allHeaderFields) headers[name.lowercaseString] = http.allHeaderFields[name];
            finish(nil, @{@"statusCode":@(http.statusCode), @"statusMessage":[NSHTTPURLResponse localizedStringForStatusCode:http.statusCode],
                @"headers":headers, @"body":responseBody(data ?: [NSData data], [options[@"binary"] isEqual:@YES])});
        });
    }];
    _tasks[identifier] = task;
    [task resume];
}
- (void)cancel:(NSString *)identifier { [_tasks[identifier] cancel]; }
- (void)invalidate {
    [_session invalidateAndCancel];
    [_tasks removeAllObjects];
}
@end
