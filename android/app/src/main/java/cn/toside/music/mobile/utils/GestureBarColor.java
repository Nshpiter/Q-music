package cn.toside.music.mobile.utils;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * 底部系统导航区全透明沉浸与手势小白条显隐控制：
 * - 手势导航 (tappableElement.bottom == 0)：根内容区 0 底边距直通屏幕物理底边，全透明无遮罩，安全高度上报给 JS 浮层；
 * - 三键导航或软键盘弹出时：自动垫高内容区，避免硬件级按钮或输入法遮挡触控；
 * - 支持在设置中一键隐藏系统手势小白条（边缘上滑临时呼出）。
 */
public final class GestureBarColor {
  private static volatile boolean lastLightBars = true;
  private static volatile boolean lastHidden = false;
  private static volatile int currentGestureInsetPx = 0;

  private GestureBarColor() {}

  public static int getGestureBottomInsetDp(Activity activity) {
    if (activity == null || lastHidden) return 0;
    float density = activity.getResources().getDisplayMetrics().density;
    return density > 0 ? Math.round(currentGestureInsetPx / density) : 0;
  }

  public static void installEdgeToEdge(Activity activity) {
    if (activity == null || activity.isDestroyed()) return;
    Window window = activity.getWindow();
    View decor = window.getDecorView();
    WindowCompat.setDecorFitsSystemWindows(window, false);
    applyTransparentWindowFlags(window);
    View content = window.findViewById(android.R.id.content);
    if (content != null) {
      ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
        Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
        Insets tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
        Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
        boolean isThreeButtonNav = tappable.bottom > 0 && nav.bottom > 0;
        int bottomPad = Math.max(ime.bottom, isThreeButtonNav ? nav.bottom : 0);
        currentGestureInsetPx = (!isThreeButtonNav && ime.bottom == 0 && !lastHidden) ? nav.bottom : 0;
        view.setPadding(nav.left, 0, nav.right, bottomPad);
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
    applySystemBars(window, decor, lastLightBars, lastHidden);
  }

  public static void refresh(Activity activity) {
    if (activity == null || activity.isDestroyed()) return;
    Window window = activity.getWindow();
    applyTransparentWindowFlags(window);
    applySystemBars(window, window.getDecorView(), lastLightBars, lastHidden);
  }

  public static void configure(Activity activity, boolean lightBars, boolean hideNavigationBar) {
    lastLightBars = lightBars;
    lastHidden = hideNavigationBar;
    if (activity == null || activity.isDestroyed()) return;
    Window window = activity.getWindow();
    View decor = window.getDecorView();
    applyTransparentWindowFlags(window);
    applySystemBars(window, decor, lightBars, hideNavigationBar);
    View content = window.findViewById(android.R.id.content);
    if (content != null) ViewCompat.requestApplyInsets(content);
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

  private static void applySystemBars(Window window, View decor, boolean lightBars, boolean hideNavigationBar) {
    WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, decor);
    controller.setAppearanceLightNavigationBars(lightBars);
    if (hideNavigationBar) {
      controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      controller.hide(WindowInsetsCompat.Type.navigationBars());
    } else {
      controller.show(WindowInsetsCompat.Type.navigationBars());
    }
  }
}
