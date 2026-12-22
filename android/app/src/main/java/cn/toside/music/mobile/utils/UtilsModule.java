package cn.toside.music.mobile.utils;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.ContentValues;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.icu.text.AlphabeticIndex;
import android.media.MediaScannerConnection;
import com.facebook.drawee.backends.pipeline.Fresco;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import java.io.ByteArrayOutputStream;
import java.util.EnumMap;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.app.LocaleManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.os.LocaleListCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.WritableNativeArray;

import java.io.File;
import java.io.OutputStream;
import java.io.FileOutputStream;
import java.util.Locale;
import java.util.Objects;
import java.util.Map;
import java.util.HashMap;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

public class UtilsModule extends ReactContextBaseJavaModule {
  private final ReactApplicationContext reactContext;
  private final OkHttpClient probeClient = new OkHttpClient.Builder().callTimeout(3500, TimeUnit.MILLISECONDS).build();
  private Call activeProbe;
  private int activeProbeId;
  private static final int PICK_DOCUMENTS = 0x514D;
  private Promise documentPicker;
  private AlphabeticIndex.ImmutableIndex<Void> songInitialIndex;

  @ReactMethod
  public void getSongInitials(String chars, Promise promise) {
    try {
      if (songInitialIndex == null) {
        songInitialIndex = new AlphabeticIndex<Void>(Locale.SIMPLIFIED_CHINESE).buildImmutableIndex();
      }
      // JS 只传去重后的 BMP 汉字，返回的每个字母与原字符一一对应。
      StringBuilder initials = new StringBuilder(chars.length());
      for (int i = 0; i < chars.length(); i++) {
        int bucket = songInitialIndex.getBucketIndex(chars.substring(i, i + 1));
        String label = songInitialIndex.getBucket(bucket).getLabel();
        char initial = label.length() == 1 ? label.charAt(0) : '#';
        initials.append(initial >= 'A' && initial <= 'Z' ? initial : '#');
      }
      promise.resolve(initials.toString());
    } catch (RuntimeException error) {
      promise.reject("SONG_INITIALS", error);
    }
  }

  @ReactMethod
  public void pickDocuments(Promise promise) {
    reactContext.runOnUiQueueThread(() -> {
      Activity activity = getCurrentActivity();
      if (activity == null) {
        promise.reject("NO_ACTIVITY", "No current activity");
        return;
      }
      if (documentPicker != null) {
        promise.resolve(Arguments.createArray());
        return;
      }
      Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType("*/*")
          .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
      documentPicker = promise;
      try {
        activity.startActivityForResult(intent, PICK_DOCUMENTS);
      } catch (RuntimeException error) {
        documentPicker = null;
        promise.reject("PICK_DOCUMENTS", error);
      }
    });
  }

  private final BaseActivityEventListener pickerListener = new BaseActivityEventListener() {
    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
      if (requestCode != PICK_DOCUMENTS || documentPicker == null) return;
      Promise pending = documentPicker;
      documentPicker = null;
      WritableArray paths = Arguments.createArray();
      if (resultCode == Activity.RESULT_OK && data != null) {
        ClipData files = data.getClipData();
        if (files != null && files.getItemCount() > 0) {
          for (int i = 0; i < files.getItemCount(); i++) {
            Uri uri = files.getItemAt(i).getUri();
            if (uri != null && "content".equals(uri.getScheme())) paths.pushString(uri.toString());
          }
        } else if (data.getData() != null && "content".equals(data.getData().getScheme())) {
          paths.pushString(data.getData().toString());
        }
      }
      pending.resolve(paths);
    }
  };

  @ReactMethod
  public synchronized void cancelAudioHeader(int id) {
    if (activeProbeId == id && activeProbe != null) activeProbe.cancel();
  }

  @ReactMethod
  public synchronized void readAudioHeader(int id, String url, Promise promise) {
    if (activeProbe != null) activeProbe.cancel();
    try {
      Request request = new Request.Builder().url(url).header("Range", "bytes=0-191").build();
      Call call = probeClient.newCall(request);
      activeProbe = call;
      activeProbeId = id;
      call.enqueue(new Callback() {
        @Override public void onFailure(Call ignored, IOException error) { promise.resolve(null); }
        @Override public void onResponse(Call ignored, Response response) {
          try (Response stream = response) {
            if (!stream.isSuccessful() || stream.body() == null) { promise.resolve(null); return; }
            // 即使服务器忽略 Range，也只取文件头，随即关闭音频连接。
            byte[] prefix = stream.peekBody(192).bytes();
            WritableArray bytes = Arguments.createArray();
            for (byte value : prefix) bytes.pushInt(value & 255);
            WritableMap result = Arguments.createMap();
            result.putArray("bytes", bytes);
            result.putInt("status", stream.code());
            result.putString("type", stream.header("Content-Type"));
            result.putString("range", stream.header("Content-Range"));
            result.putString("length", stream.header("Content-Length"));
            promise.resolve(result);
          } catch (IOException e) { promise.resolve(null); }
        }
      });
    } catch (IllegalArgumentException e) { promise.resolve(null); }
  }

  private int listenerCount = 0;

  UtilsEvent utilsEvent;

  UtilsModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
    reactContext.addActivityEventListener(pickerListener);
    utilsEvent = new UtilsEvent(reactContext);
    registerScreenBroadcastReceiver();
  }

  @Override
  public String getName() {
    return "UtilsModule";
  }

  @Override
  public Map<String, Object> getConstants() {
    Map<String, Object> constants = new HashMap<>();
    int uiMode = reactContext.getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK;
    constants.put("isAutomotive", uiMode == Configuration.UI_MODE_TYPE_CAR
        || reactContext.getPackageManager().hasSystemFeature(PackageManager.FEATURE_AUTOMOTIVE));
    return constants;
  }

  @ReactMethod
  public void refreshGestureBarColor() {
    reactContext.runOnUiQueueThread(() -> {
      Activity activity = getCurrentActivity();
      if (activity != null) GestureBarColor.refresh(activity);
    });
  }

  @ReactMethod
  public void configureSystemNavigationBar(boolean lightBars, boolean hideNavigationBar) {
    reactContext.runOnUiQueueThread(() -> {
      Activity activity = getCurrentActivity();
      GestureBarColor.configure(activity, lightBars, hideNavigationBar);
    });
  }

  @ReactMethod
  public void isExternalStorageManager(Promise promise) {
    promise.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager());
  }

  @ReactMethod
  public void needsSharedFileAccess(String path, Promise promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()
          || path.startsWith("content://")) { promise.resolve(false); return; }
      File file = new File(path.startsWith("file://") ? Uri.parse(path).getPath() : path);
      String canonical = file.getCanonicalPath();
      String root = Environment.getExternalStorageDirectory().getCanonicalPath();
      // 系统文件选择器复制到私有目录的文件不需要额外授权。
      promise.resolve(canonical.startsWith(root + "/") && !file.canRead());
    } catch (Exception e) { promise.resolve(false); }
  }

  @ReactMethod
  public void openExternalStorageSettings(Promise promise) {
    reactContext.runOnUiQueueThread(() -> {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) { promise.resolve(false); return; }
      try {
        reactContext.startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.parse("package:" + reactContext.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        promise.resolve(true);
      } catch (Exception e) {
        Log.w("Utils", "Unable to open file access settings", e);
        promise.resolve(false);
      }
    });
  }

  @ReactMethod
  public void clearImageMemoryCache(Promise promise) {
    try {
      if (Fresco.hasBeenInitialized()) {
        Fresco.getImagePipeline().clearMemoryCaches();
      }
      reactContext.runOnUiQueueThread(() -> GlassView.releaseBackgroundMemory(false));
      promise.resolve(true);
    } catch (Exception error) {
      promise.resolve(false);
    }
  }

  @ReactMethod
  public void generateQrCodeDataUrl(String content, int size, Promise promise) {
    new Thread(() -> {
      try {
        if (content == null || content.isEmpty() || content.length() > 2048) {
          throw new IllegalArgumentException("Invalid QR content");
        }
        int dim = Math.max(160, Math.min(size > 0 ? size : 420, 720));
        Map<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
        hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
        hints.put(EncodeHintType.MARGIN, 1);
        BitMatrix matrix = new QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, dim, dim, hints);
        int[] pixels = new int[dim * dim];
        for (int y = 0; y < dim; y++) {
          int row = y * dim;
          for (int x = 0; x < dim; x++) {
            pixels[row + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
          }
        }
        Bitmap bitmap = Bitmap.createBitmap(dim, dim, Bitmap.Config.ARGB_8888);
        try {
          bitmap.setPixels(pixels, 0, dim, 0, 0, dim, dim);
          ByteArrayOutputStream out = new ByteArrayOutputStream();
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
          String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
          promise.resolve("data:image/png;base64," + base64);
        } finally {
          bitmap.recycle();
        }
      } catch (Exception error) {
        promise.reject("QR_ENCODE_FAILED", error.getMessage(), error);
      }
    }).start();
  }

  @ReactMethod
  public void saveWechatLoginQr(String dataUrl, Promise promise) {
    new Thread(() -> {
      Uri saved = null;
      try {
        if (dataUrl == null || !dataUrl.startsWith("data:image/png;base64,") || dataUrl.length() > 600000) {
          throw new IllegalArgumentException("Invalid QR image");
        }
        byte[] bytes = Base64.decode(dataUrl.substring(22), Base64.DEFAULT);
        if (bytes.length < 8 || bytes[0] != (byte) 0x89 || bytes[1] != 0x50 || bytes[2] != 0x4e || bytes[3] != 0x47) {
          throw new IllegalArgumentException("Invalid PNG image");
        }
        String name = "Q-music-WeChat-" + System.currentTimeMillis() + ".png";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          // Android 10+ 通过媒体库保存自己的图片，无需申请所有文件访问权限。
          ContentValues values = new ContentValues();
          values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
          values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
          values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Q-music");
          values.put(MediaStore.Images.Media.IS_PENDING, 1);
          saved = reactContext.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
          if (saved == null) throw new IllegalStateException("Unable to create image");
          try (OutputStream stream = reactContext.getContentResolver().openOutputStream(saved)) {
            if (stream == null) throw new IllegalStateException("Unable to write image");
            stream.write(bytes);
          }
          values.clear();
          values.put(MediaStore.Images.Media.IS_PENDING, 0);
          reactContext.getContentResolver().update(saved, values, null, null);
          promise.resolve(saved.toString());
        } else {
          File folder = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Q-music");
          if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("Unable to create directory");
          File file = new File(folder, name);
          try (OutputStream stream = new FileOutputStream(file)) { stream.write(bytes); }
          MediaScannerConnection.scanFile(reactContext, new String[]{file.getAbsolutePath()}, new String[]{"image/png"},
              (path, uri) -> promise.resolve(uri == null ? file.getAbsolutePath() : uri.toString()));
        }
      } catch (Exception error) {
        if (saved != null) {
          try { reactContext.getContentResolver().delete(saved, null, null); }
          catch (Exception cleanupError) { Log.w("Utils", "Unable to remove incomplete QR image", cleanupError); }
        }
        promise.reject("QR_SAVE_FAILED", "Unable to save login QR image", error);
      }
    }, "QMusicWechatQrSave").start();
  }

  @ReactMethod
  public void scanMediaFile(String filePath, Promise promise) {
    try {
      MediaScannerConnection.scanFile(reactContext, new String[]{ filePath }, null,
        (path, uri) -> promise.resolve(uri != null ? uri.toString() : null));
    } catch (Exception e) {
      promise.reject("Utils", "scanMediaFile failed for '" + filePath + "'", e);
    }
  }

  @ReactMethod
  public void getWebCookie(String url, Promise promise) {
    try {
      promise.resolve(android.webkit.CookieManager.getInstance().getCookie(url));
    } catch (Exception e) {
      promise.reject("Utils", "getWebCookie failed for '" + url + "'", e);
    }
  }

  @ReactMethod
  public void setWebCookie(String url, String cookie, Promise promise) {
    try {
      android.webkit.CookieManager manager = android.webkit.CookieManager.getInstance();
      manager.setAcceptCookie(true);
      manager.setCookie(url, cookie, ok -> {
        manager.flush();
        promise.resolve(Boolean.TRUE.equals(ok));
      });
    } catch (Exception e) {
      promise.reject("Utils", "setWebCookie failed for '" + url + "'", e);
    }
  }

  private static java.util.List<String> collectCookieDomains(String host) {
    java.util.List<String> domains = new java.util.ArrayList<>();
    if (host == null || host.isEmpty()) return domains;
    String normalized = host.toLowerCase(Locale.ROOT);
    String[] parts = normalized.split("\\.");
    if (parts.length < 2) return domains;
    for (int i = 0; i <= parts.length - 2; i++) {
      StringBuilder sb = new StringBuilder();
      for (int j = i; j < parts.length; j++) {
        if (j > i) sb.append('.');
        sb.append(parts[j]);
      }
      String domain = sb.toString();
      domains.add(domain);
      domains.add("." + domain);
    }
    return domains;
  }

  private static java.util.Set<String> collectCookieNamesToClear(String host, String rawCookie) {
    java.util.Set<String> names = new java.util.LinkedHashSet<>();
    if (rawCookie != null && !rawCookie.isEmpty()) {
      for (String pair : rawCookie.split(";")) {
        int eq = pair.indexOf('=');
        if (eq <= 0) continue;
        String name = pair.substring(0, eq).trim();
        if (!name.isEmpty()) names.add(name);
      }
    }
    String lower = host == null ? "" : host.toLowerCase(Locale.ROOT);
    if (lower.equals("qq.com") || lower.endsWith(".qq.com")) {
      java.util.Collections.addAll(names,
        "qqmusic_key", "qm_keyst", "musickey", "qqmusic_uin", "uin", "p_uin", "wxuin",
        "musicid", "login_type", "skey", "p_skey", "lskey", "p_lskey", "pt2gguin",
        "superuin", "superkey", "supertoken", "ptcz", "pt4_token", "euin",
        "psrf_qqopenid", "psrf_qqaccess_token", "wxopenid", "wxrefresh_token");
    } else if (lower.equals("163.com") || lower.endsWith(".163.com")) {
      java.util.Collections.addAll(names,
        "MUSIC_U", "__csrf", "NMTID", "MUSIC_A", "MUSIC_A_T", "MUSIC_R_T", "WM_TID", "JSESSIONID-WYYY");
    }
    return names;
  }

  @ReactMethod
  public void clearWebCookie(String url, Promise promise) {
    try {
      // 按目标域名精准过期该平台 Cookie，绝不调用 removeAllCookies() 误清其他平台登录态
      Uri parsed = url != null ? Uri.parse(url) : null;
      String host = parsed != null ? parsed.getHost() : null;
      if (host == null || host.isEmpty()) {
        promise.resolve(null);
        return;
      }
      android.webkit.CookieManager manager = android.webkit.CookieManager.getInstance();
      String existing = manager.getCookie(url);
      java.util.Set<String> names = collectCookieNamesToClear(host, existing);
      java.util.List<String> domains = collectCookieDomains(host);
      String expiredSuffix = "=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
      String expiredSecureSuffix = "=; Path=/; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
      for (String name : names) {
        manager.setCookie(url, name + expiredSuffix);
        manager.setCookie(url, name + expiredSecureSuffix);
        for (String domain : domains) {
          manager.setCookie(url, name + "=; Domain=" + domain + "; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
          manager.setCookie(url, name + "=; Domain=" + domain + "; Path=/; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
        }
      }
      manager.flush();
      promise.resolve(null);
    } catch (Exception e) {
      promise.reject("Utils", "clearWebCookie failed for '" + url + "'", e);
    }
  }

  @ReactMethod
  public void addListener(String eventName) {
    if (listenerCount == 0) {
      // Set up any upstream listeners or background tasks as necessary
    }

    listenerCount += 1;
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    listenerCount -= count;
    if (listenerCount == 0) {
      // Remove upstream listeners, stop unnecessary background tasks
    }
  }

  private void registerScreenBroadcastReceiver() {
    final IntentFilter theFilter = new IntentFilter();
    /** System Defined Broadcast */
    theFilter.addAction(Intent.ACTION_SCREEN_ON);
    theFilter.addAction(Intent.ACTION_SCREEN_OFF);

    BroadcastReceiver screenOnOffReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        String strAction = intent.getAction();

        WritableMap params = Arguments.createMap();

        switch (Objects.requireNonNull(strAction)) {
          case Intent.ACTION_SCREEN_OFF:

            params.putString("state", "OFF");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
          case Intent.ACTION_SCREEN_ON:
            params.putString("state", "ON");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
        }
      }
    };

    reactContext.registerReceiver(screenOnOffReceiver, theFilter);
  }

  @ReactMethod
  public void exitApp() {
    // https://github.com/wumke/react-native-exit-app/blob/master/android/src/main/java/com/github/wumke/RNExitApp/RNExitAppModule.java
    // android.os.Process.killProcess(android.os.Process.myPid());

    // https://stackoverflow.com/questions/6330200/how-to-quit-android-application-programmatically
    Activity currentActivity = reactContext.getCurrentActivity();
    Log.d("Utils", "Exit app...");
    if (currentActivity == null) {
      Log.d("Utils", "killProcess");
      android.os.Process.killProcess(android.os.Process.myPid());
    } else {
      currentActivity.finishAndRemoveTask();
      System.exit(0);
    }
  }

  @ReactMethod
  public void getSupportedAbis(Promise promise) {
    // https://github.com/react-native-device-info/react-native-device-info/blob/ff8f672cb08fa39a887567d6e23e2f08778e8340/android/src/main/java/com/learnium/RNDeviceInfo/RNDeviceModule.java#L877
    WritableArray array = new WritableNativeArray();
    for (String abi : Build.SUPPORTED_ABIS) {
      array.pushString(abi);
    }
    promise.resolve(array);
  }

  @ReactMethod
  public void installApk(String filePath, String fileProviderAuthority, Promise promise) {
    // https://github.com/mikehardy/react-native-update-apk/blob/master/android/src/main/java/net/mikehardy/rnupdateapk/RNUpdateAPK.java
    File file = new File(filePath);
    if (!file.exists()) {
      Log.e("Utils", "installApk: file doe snot exist '" + filePath + "'");
      // FIXME this should take a promise and fail it
      promise.reject("Utils", "installApk: file doe snot exist '" + filePath + "'");
      return;
    }

    if (Build.VERSION.SDK_INT >= 24) {
      // API24 and up has a package installer that can handle FileProvider content:// URIs
      Uri contentUri;
      try {
        contentUri = FileProvider.getUriForFile(getReactApplicationContext(), fileProviderAuthority, file);
      } catch (Exception e) {
        // FIXME should be a Promise.reject really
        Log.e("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'", e);
        promise.reject("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'");
        return;
        // throw e;
      }
      Intent installApp = new Intent(Intent.ACTION_INSTALL_PACKAGE);
      installApp.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      installApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      installApp.setData(contentUri);
      installApp.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, reactContext.getApplicationInfo().packageName);
      reactContext.startActivity(installApp);
      promise.resolve(null);
    } else {
      // Old APIs do not handle content:// URIs, so use an old file:// style
      String cmd = "chmod 777 " + file;
      try {
        Runtime.getRuntime().exec(cmd);
      } catch (Exception e) {
        // e.printStackTrace();
        Log.e("Utils", "installApk exception : " + e.getMessage(), e);
        promise.reject("Utils", e.getMessage());
      }
      Intent intent = new Intent(Intent.ACTION_VIEW);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      intent.setDataAndType(Uri.parse("file://" + file), "application/vnd.android.package-archive");
      reactContext.startActivity(intent);
      promise.resolve(null);
    }
  }

  @ReactMethod
  public void screenkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  @ReactMethod
  public void screenUnkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  /**
   Gets the device's WiFi interface IP address
   @return device's WiFi IP if connected to WiFi, else '0.0.0.0'
   */
  @ReactMethod
  public void getWIFIIPV4Address(final Promise promise) throws Exception {
    // https://github.com/pusherman/react-native-network-info/blob/master/android/src/main/java/com/pusherman/networkinfo/RNNetworkInfo.java
    WifiManager wifi = (WifiManager) reactContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    new Thread(new Runnable() {
      public void run() {
        try {
          WifiInfo info = wifi.getConnectionInfo();
          int ipAddress = info.getIpAddress();
          @SuppressLint("DefaultLocale") String stringip = String.format("%d.%d.%d.%d", (ipAddress & 0xff), (ipAddress >> 8 & 0xff),
            (ipAddress >> 16 & 0xff), (ipAddress >> 24 & 0xff));
          promise.resolve(stringip);
        }catch (Exception e) {
          promise.resolve(null);
        }
      }
    }).start();
  }

  // https://stackoverflow.com/a/26117646
  @ReactMethod
  public void getDeviceName(final Promise promise) {
    String manufacturer = Build.MANUFACTURER;
    String model = Build.MODEL;
    if (model.startsWith(manufacturer)) {
      promise.resolve(capitalize(model));
    } else {
      promise.resolve(capitalize(manufacturer) + " " + model);
    }
  }
  private String capitalize(String s) {
    if (s == null || s.isEmpty()) {
      return "";
    }
    char first = s.charAt(0);
    if (Character.isUpperCase(first)) {
      return s;
    } else {
      return Character.toUpperCase(first) + s.substring(1);
    }
  }

  @ReactMethod
  public void isNotificationsEnabled(final Promise promise) {
    new Thread(() -> {
      boolean enabled = NotificationPermissionUtil.isNotificationsEnabled(
        reactContext.getApplicationContext());
      promise.resolve(enabled);
    }).start();
  }

  @ReactMethod
  public void openNotificationPermissionActivity(Promise promise) {
    reactContext.runOnUiQueueThread(() -> {
      boolean result = NotificationPermissionUtil.openNotificationPermissionActivity(
        reactContext.getApplicationContext());
      promise.resolve(result);
    });
  }

  @ReactMethod
  public void shareText(String shareTitle, String title, String text) {
    Intent shareIntent = new Intent(Intent.ACTION_SEND);
    shareIntent.setType("text/plain");
    shareIntent.putExtra(Intent.EXTRA_TEXT,text);
    shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
    Objects.requireNonNull(reactContext.getCurrentActivity()).startActivity(Intent.createChooser(shareIntent, shareTitle));
  }

  // https://stackoverflow.com/questions/73463341/in-per-app-language-how-to-get-app-locale-in-api-33-if-system-locale-is-diffe
  @ReactMethod
  public void getSystemLocales(Promise promise) {
    Locale locale = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      LocaleListCompat list = LocaleManagerCompat.getSystemLocales(reactContext);
      if (!list.isEmpty()) {
        locale = list.get(0);
      } else {
        promise.resolve(null);
        return;
      }
    } else {
      locale = Locale.getDefault();
    }
    if (locale == null) {
      promise.resolve("");
      return;
    }

    // 格式化成 zh_cn、en_us 等
    String language = locale.getLanguage(); // zh, en
    String country = locale.getCountry();   // CN, US
    String localeStr;

    if (!country.isEmpty()) {
      localeStr = language.toLowerCase() + "_" + country.toLowerCase();
    } else {
      localeStr = language.toLowerCase();
    }

    promise.resolve(localeStr);
  }

  // https://github.com/Anthonyzou/react-native-full-screen/blob/master/android/src/main/java/com/rn/full/screen/FullScreen.java
  //  @ReactMethod
  //  public void onFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION // hide nav bar
  //          | View.SYSTEM_UI_FLAG_FULLSCREEN // hide status bar
  //          | View.SYSTEM_UI_FLAG_IMMERSIVE
  //      );
  //    });
  //  }
  //  @ReactMethod
  //  public void offFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //      );
  //    });
  //  }

  @ReactMethod
  public void getWindowSize(Promise promise) {
    WritableMap params = Arguments.createMap();

    Activity currentActivity = reactContext.getCurrentActivity();
    if (currentActivity == null) {
      params.putInt("width", 0);
      params.putInt("height", 0);
      params.putInt("navigationBarHeight", 0);
      promise.resolve(params);
      return;
    }
    // 获取当前应用可用区域大小
    Window window = currentActivity.getWindow();
    Rect rect = new Rect();
    window.getDecorView().getWindowVisibleDisplayFrame(rect);
    // View decorView = window.getDecorView();
    // int width = decorView.getMeasuredWidth();
    // int height = decorView.getMeasuredHeight();
    params.putInt("width", rect.width());
    params.putInt("height", rect.height());
    params.putInt("navigationBarHeight", GestureBarColor.getGestureBottomInsetDp(currentActivity));
    promise.resolve(params);
  }

  @ReactMethod
  public void isIgnoringBatteryOptimization(Promise promise) {
    new Thread(() -> {
      boolean result = BatteryOptimizationUtil.isIgnoringBatteryOptimization(
        reactContext.getApplicationContext(),
        reactContext.getPackageName()
      );
      promise.resolve(result);
    }).start();
  }

  @ReactMethod
  public void requestIgnoreBatteryOptimization(Promise promise) {
    reactContext.runOnUiQueueThread(() -> {
      try {
        boolean result = BatteryOptimizationUtil.requestIgnoreBatteryOptimization(
          reactContext.getApplicationContext(),
          reactContext.getPackageName()
        );
        promise.resolve(result);
      } catch (Exception e) {
        promise.reject("ERROR", e);
      }
    });
  }
}

