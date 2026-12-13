package cn.toside.music.mobile.utils;

import android.app.Dialog;
import android.graphics.Color;
import android.os.Build;
import android.view.Window;

import androidx.core.view.WindowCompat;

import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.views.modal.ReactModalHostManager;
import com.facebook.react.views.modal.ReactModalHostView;

/**
 * 覆盖 RN 0.73 自带的 RCTModalHostView（同名注册，后注册者生效）。
 *
 * RN 0.73 的 Modal 只支持 statusBarTranslucent，弹窗窗口会停在系统导航栏上方，
 * 底部弹出面板下沿与手势条之间会露出底层页面。这里让弹窗窗口延伸到导航栏下方，
 * 导航栏透明；JS 侧面板已按导航栏高度留出底部内边距。
 *
 * 窗口不再适配系统栏后 adjustResize 在 Android 11+ 失效，因此手动把键盘高度作为底部内边距，
 * 保持原来“键盘弹出时内容上移”的行为。
 */
public class EdgeToEdgeModalHostManager extends ReactModalHostManager {

  @Override
  protected ReactModalHostView createViewInstance(ThemedReactContext reactContext) {
    return new EdgeToEdgeModalHostView(reactContext);
  }

  static class EdgeToEdgeModalHostView extends ReactModalHostView {
    EdgeToEdgeModalHostView(ThemedReactContext context) {
      super(context);
    }

    @Override
    protected void showOrUpdate() {
      super.showOrUpdate();
      applyEdgeToEdge(getDialog());
    }
  }

  static void applyEdgeToEdge(Dialog dialog) {
    if (dialog == null) return;
    Window window = dialog.getWindow();
    if (window == null) return;
    WindowCompat.setDecorFitsSystemWindows(window, false);
    window.setNavigationBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.setNavigationBarContrastEnforced(false);
    }
    // 键盘避让由 JS 的 keyboardHeight 统一处理（原 statusBarTranslucent 弹窗也不随键盘缩放），这里不再加 IME padding，避免双重偏移。
  }
}
