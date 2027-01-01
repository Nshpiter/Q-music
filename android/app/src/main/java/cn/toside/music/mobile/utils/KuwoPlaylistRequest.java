package cn.toside.music.mobile.utils;

import com.facebook.react.bridge.Promise;
import java.io.IOException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** 账号请求不共享 WebView CookieJar，也不允许凭证随重定向转发。 */
final class KuwoPlaylistRequest {
  private static final long MAX_PAGE_BYTES = 8L * 1024 * 1024;
  private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
    .followRedirects(false).followSslRedirects(false)
    .callTimeout(15, TimeUnit.SECONDS).build();
  private final ConcurrentHashMap<String, Call> pending = new ConcurrentHashMap<>();

  void cancel(String id) {
    Call call = pending.remove(id);
    if (call != null) call.cancel();
  }

  void fetch(String id, String url, String cookie, Promise promise) {
    try {
      HttpUrl target = HttpUrl.get(url);
      String op = target.queryParameter("op");
      if (!target.isHttps() || !target.host().equals("nplserver.kuwo.cn") || target.port() != 443
          || !target.username().isEmpty() || !target.password().isEmpty() || !target.encodedPath().equals("/pl.svc")
          || target.queryParameterValues("op").size() != 1 || !("getlistinfo".equals(op) || "getlistbyuid".equals(op))) {
        promise.reject("unavailable", "unavailable");
        return;
      }
      Request.Builder builder = new Request.Builder().url(target)
        .header("Accept", "application/json").header("Referer", "https://www.kuwo.cn/")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
      if (!cookie.isEmpty()) builder.header("Cookie", cookie);
      Call call = CLIENT.newCall(builder.build());
      pending.put(id, call);
      call.enqueue(new Callback() {
        @Override public void onFailure(Call call, IOException error) {
          String reason = pending.remove(id, call) ? "network" : "cancelled";
          promise.reject(reason, reason);
        }

        @Override public void onResponse(Call call, Response response) {
          try (ResponseBody body = response.body()) {
            int code = response.code();
            if (code == 401 && !cookie.isEmpty()) promise.reject("login_required", "login_required");
            else if (code == 401 || code == 403 || code == 429) promise.reject("restricted", "restricted");
            else if (code != 200 || body == null || body.contentLength() > MAX_PAGE_BYTES
                || body.source().request(MAX_PAGE_BYTES + 1)) promise.reject("unavailable", "unavailable");
            else promise.resolve(body.string());
          } catch (IOException error) {
            promise.reject("network", "network");
          } finally {
            pending.remove(id, call);
          }
        }
      });
    } catch (RuntimeException error) {
      pending.remove(id);
      promise.reject("unavailable", "unavailable");
    }
  }
}
