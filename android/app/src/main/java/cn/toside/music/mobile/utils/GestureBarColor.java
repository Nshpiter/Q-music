package cn.toside.music.mobile.utils;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.lang.ref.WeakReference;

/**
 * 底部系统导航区全透明沉浸与手势小白条显隐控制：
 * - 手势导航 (tappableElement.bottom == 0)：根内容区 0 底边距直通屏幕物理底边，全透明无遮罩，安全高度上报给 JS 浮层；
 * - 三键导航或软键盘弹出时：自动垫高内容区，避免硬件级按钮或输入法遮挡触控；
 * - 支持在设置中一键隐藏系统手势小白条（边缘上滑临时呼出）。
 */
public final class GestureBarColor {
  private static final String PREF_HIDE_NAVIGATION = "hideNavigationBar";
  private static final long FORCE_REFRESH_MIN_INTERVAL_MS = 400L;
  private static volatile boolean lastLightBars = true;
  private static volatile boolean lastHidden = false;
  private static volatile int currentGestureInsetPx = 0;
  private static WeakReference<Window> appliedWindowRef;
  private static boolean appliedInitialized = false;
  private static boolean appliedLightBars = true;
  private static boolean appliedHidden = false;
  private static long lastForceRefreshMs = 0L;

  private GestureBarColor() {}

  public static int getGestureBottomInsetDp(Activity activity) {
    if (activity == null) return 0;
    float density = activity.getResources().getDisplayMetrics().density;
    return density > 0 ? Math.round(currentGestureInsetPx / density) : 0;
  }

  public static void installEdgeToEdge(Activity activity) {
    if (activity == null || activity.isDestroyed()) return;
    lastHidden = activity.getPreferences(Activity.MODE_PRIVATE).getBoolean(PREF_HIDE_NAVIGATION, lastHidden);
    Window window = activity.getWindow();
    View decor = window.getDecorView();
    WindowCompat.setDecorFitsSystemWindows(window, false);
    applyTransparentWindowFlags(window);
    View content = window.findViewById(android.R.id.content);
    if (content != null) {
      ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
        // 首页控件按设备的稳定手势区布局，临时系统栏和输入法只改变自身的可见区域。
        Insets nav = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars());
        Insets tappable = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.tappableElement());
        Insets visibleNav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
        Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
        boolean isThreeButtonNav = tappable.bottom > 0 && nav.bottom > 0;
        int bottomPad = Math.max(ime.bottom, isThreeButtonNav ? visibleNav.bottom : 0);
        currentGestureInsetPx = isThreeButtonNav ? 0 : nav.bottom;
        view.setPadding(visibleNav.left, 0, visibleNav.right, bottomPad);
        // 根内容视图已统一消费底部软键盘 (ime) 与导航栏 (navigationBars) 内边距，
        // 必须向子节点返回已消费后的 Insets，防止 react-native-navigation 的 ComponentViewController
        // 再次叠加一遍 ime.bottom 导致键盘上方出现整块空白遮挡。
        Insets status = insets.getInsets(WindowInsetsCompat.Type.statusBars());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          return new WindowInsetsCompat.Builder(insets)
              .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
              .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.NONE)
              .setInsets(WindowInsetsCompat.Type.statusBars(), status)
              .build();
        }
        return insets.replaceSystemWindowInsets(0, status.top, 0, 0);
      });
      ViewCompat.requestApplyInsets(content);
    }
    applySystemBars(window, decor, lastLightBars, lastHidden, true);
  }

  public static void refresh(Activity activity) {
    if (activity == null || activity.isDestroyed()) return;
    Window window = activity.getWindow();
    applySystemBars(window, window.getDecorView(), lastLightBars, lastHidden, false);
  }

  public static void forceRefresh(Activity activity) {
    if (activity == null || activity.isDestroyed()) return;
    long now = SystemClock.uptimeMillis();
    Window window = activity.getWindow();
    Window prev = appliedWindowRef != null ? appliedWindowRef.get() : null;
    if (prev == window && appliedInitialized && (now - lastForceRefreshMs) < FORCE_REFRESH_MIN_INTERVAL_MS
        && appliedLightBars == lastLightBars && appliedHidden == lastHidden) {
      return;
    }
    lastForceRefreshMs = now;
    applySystemBars(window, window.getDecorView(), lastLightBars, lastHidden, true);
  }

  public static void configure(Activity activity, boolean lightBars, boolean hideNavigationBar) {
    lastLightBars = lightBars;
    if (activity == null || activity.isDestroyed()) return;
    if (lastHidden != hideNavigationBar) {
      lastHidden = hideNavigationBar;
      activity.getPreferences(Activity.MODE_PRIVATE).edit().putBoolean(PREF_HIDE_NAVIGATION, hideNavigationBar).apply();
    }
    Window window = activity.getWindow();
    applySystemBars(window, window.getDecorView(), lightBars, hideNavigationBar, false);
  }

  private static void applyTransparentWindowFlags(Window window) {
    window.setNavigationBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.setNavigationBarDividerColor(Color.TRANSPARENT);
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.setNavigationBarContrastEnforced(false);
    }
  }

  private static void applySystemBars(Window window, View decor, boolean lightBars, boolean hideNavigationBar, boolean force) {
    Window prev = appliedWindowRef != null ? appliedWindowRef.get() : null;
    WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, decor);
    // 页面切换时 RNN 也会改写导航栏样式，不能只比较上一次由我们写入的值。
    if (!force && prev == window && appliedInitialized
        && appliedLightBars == lightBars && appliedHidden == hideNavigationBar
        && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || controller.isAppearanceLightNavigationBars() == lightBars)
        && window.getNavigationBarColor() == Color.TRANSPARENT) {
      return;
    }
    applyTransparentWindowFlags(window);
    controller.setAppearanceLightNavigationBars(lightBars);
    if (hideNavigationBar) {
      controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      controller.hide(WindowInsetsCompat.Type.navigationBars());
    } else {
      controller.show(WindowInsetsCompat.Type.navigationBars());
    }
    appliedWindowRef = new WeakReference<>(window);
    appliedInitialized = true;
    appliedLightBars = lightBars;
    appliedHidden = hideNavigationBar;
  }
}
