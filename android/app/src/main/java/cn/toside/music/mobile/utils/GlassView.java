package cn.toside.music.mobile.utils;

import android.annotation.TargetApi;
import android.content.Context;
import android.animation.ValueAnimator;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Outline;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.RuntimeShader;
import android.graphics.Shader;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.view.ViewTreeObserver;
import android.view.animation.LinearInterpolator;
import com.facebook.react.views.view.ReactViewGroup;
import com.facebook.react.uimanager.util.ReactFindViewUtil;
import java.lang.ref.WeakReference;
import java.util.WeakHashMap;

/**
 * 液态玻璃原生视图（Kyant0 AndroidLiquidGlass 物理折射 + 零闪烁三缓冲架构）：
 * 1. 三缓冲环形位图隔离（彻底消除 120Hz 三缓冲 HWUI / RenderThread GPU 并发读写撕裂与白屏/图标闪烁）：
 *    - `crispBackdrops[3]` 与 `fgLayerBitmaps[3]` 始终只写入下一槽位非活跃缓冲，绝不对 GPU 正在采样的前两帧缓冲调用 eraseColor；
 *    - `refreshForegroundLayerIfNeeded()` 严格只在 `onPreDraw()` 执行，绝不在硬件 `draw(Canvas)` 内递归调用软件 `dispatchDraw`；
 * 2. 原生 UI 线程丝滑滑行（参考 Kyant0 AndroidLiquidGlass / LSPosed 液态底栏手感，零闪烁无回弹）：
 *    - 底栏点击切页采用临界阻尼液态弹簧（360–460ms，初速为 0、中段丝滑微放大浮起折射图标、末段柔和收拢落位，绝不急促也不来回抖动）；
 *    - 切页瞬间同步重置同窗口共享采样时间戳，让播放条与底栏在第 0 帧一步切到新页面背景，无延迟跳变；
 *    - 长按横向拖拽无缝接管手指坐标；
 * 3. 15 点像素哈希防自激：静止页面下 `onPreDraw()` 零 `invalidate()`、零额外功耗。
 */
public class GlassView extends ReactViewGroup implements ViewTreeObserver.OnPreDrawListener {
  private static boolean sampling;
  private static final float SCALE = 2.6f;
  private static final int BUFFER_COUNT = 3;

  // 同窗口激活视图表与联合区域共享快照缓存
  private static final WeakHashMap<GlassView, Boolean> ACTIVE_VIEWS = new WeakHashMap<>();
  private static final int[] tempLoc = new int[2];
  private static WeakReference<View> sharedRootRef;
  private static Bitmap sharedWindowBitmap;
  private static final int[] sharedRootLoc = new int[2];
  private static int sharedUnionLeft;
  private static int sharedUnionTop;
  private static int sharedUnionRight;
  private static int sharedUnionBottom;
  private static int sharedDrawnWidth;
  private static int sharedDrawnHeight;
  private static long sharedCaptureTime;
  private static long sharedFrameWorkNs = 1_500_000L;
  private static long sharedFrameIntervalMs = 16L;

  private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
  private final Path clip = new Path();
  private final Path selectionClip = new Path();
  private final RectF selectionBounds = new RectF();
  private final RectF shadowRect = new RectF();
  private final RectF meniscusRect = new RectF();
  private final Rect srcRect = new Rect();
  private final Rect dstRect = new Rect();
  private final float[] lensMesh = new float[(40 + 1) * (16 + 1) * 2];

  private boolean selectionEnabled;
  private View selectionView;
  private int activeIndex = -1;
  private int tabCount = 4;
  private float animatedSlot = Float.NaN;
  private float slideLift;
  private float slideVelocityFlow;
  private ValueAnimator slotAnimator;
  private boolean trackingSelection;
  private boolean settlingSelection;
  private float lastDragX = Float.NaN;
  private float lastDragScaleY = 1f;

  // 三缓冲环形前景层（彻底隔离 UI 线程写入与 120Hz RenderThread GPU 采样）
  private final Bitmap[] fgLayerBitmaps = new Bitmap[BUFFER_COUNT];
  private final Canvas[] fgLayerCanvases = new Canvas[BUFFER_COUNT];
  private int fgFrontIndex = -1;
  private boolean fgLayerDirty = true;
  private boolean capturingForeground;

  // 三缓冲环形背景层（彻底消除 eraseColor 撕裂闪烁）
  private final Bitmap[] crispBackdrops = new Bitmap[BUFFER_COUNT];
  private final Canvas[] crispCanvases = new Canvas[BUFFER_COUNT];
  private int crispFrontIndex = -1;
  private long lastBackdropHash;

  private final RectF bounds = new RectF();
  private final int[] location = new int[2];
  private Bitmap softBackdrop;
  private boolean softBackdropDirty;
  private float backdropPad;
  private LensShader lensShader;
  private DropletShader dropletShader;
  private boolean shaderUnavailable;
  private int[] pixels;
  private int[] scratch;
  private boolean glassEnabled;
  private boolean samplingPaused;
  private boolean frosted;
  private boolean dark;
  private boolean motionEnabled = true;
  private float radius;
  private float blur;
  private float touchX;
  private float touchY;
  private float touchLight;
  private long lastCapture;
  private long captureInterval = 16;
  private ViewTreeObserver observer;
  private ValueAnimator touchAnimator;

  public GlassView(Context context) {
    super(context);
    float density = getResources().getDisplayMetrics().density;
    radius = 24 * density;
    blur = 18 * density;
    setElevation(6.5f * density);
    setOutlineProvider(new ViewOutlineProvider() {
      @Override public void getOutline(View view, Outline outline) {
        outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), radius);
      }
    });
  }

  static long computeAdaptiveIntervalMs(long totalUiWorkNs) {
    long safeNs = Math.max(0L, totalUiWorkNs);
    long scaledMs = (safeNs * 4L + 999_999L) / 1_000_000L;
    return Math.max(16L, Math.min(64L, scaledMs));
  }

  static int computeBandSliceOffset(int viewScreenCoord, int rootScreenCoord, int pad, int unionOrigin, float scale) {
    return Math.round((viewScreenCoord - rootScreenCoord - pad - unionOrigin) / scale);
  }

  static boolean computeClampedSliceRects(
      int srcLeft, int srcTop, int sliceW, int sliceH,
      int drawnW, int drawnH, Rect outSrc, Rect outDst) {
    int clampedL = Math.max(0, srcLeft);
    int clampedT = Math.max(0, srcTop);
    int clampedR = Math.min(drawnW, srcLeft + sliceW);
    int clampedB = Math.min(drawnH, srcTop + sliceH);
    if (clampedR <= clampedL || clampedB <= clampedT) {
      outSrc.setEmpty();
      outDst.setEmpty();
      return false;
    }
    int dstL = clampedL - srcLeft;
    int dstT = clampedT - srcTop;
    outSrc.set(clampedL, clampedT, clampedR, clampedB);
    outDst.set(dstL, dstT, dstL + (clampedR - clampedL), dstT + (clampedB - clampedT));
    return true;
  }

  static boolean needsSharedBitmapRealloc(int currentW, int currentH, int requiredW, int requiredH) {
    return currentW < requiredW || currentH < requiredH;
  }

  static int nextSharedBitmapCapacity(int currentCap, int requiredDim, int rootMaxDim) {
    int safeMax = Math.max(1, rootMaxDim);
    int safeReq = Math.max(1, Math.min(safeMax, requiredDim));
    if (currentCap <= 0) {
      int aligned = ((safeReq + 63) / 64) * 64;
      return Math.min(safeMax, Math.max(safeReq, aligned));
    }
    if (safeReq <= currentCap) return Math.min(safeMax, currentCap);
    return safeMax;
  }

  private static long computeBitmapSampleHash(Bitmap bmp) {
    if (bmp == null) return 0L;
    int w = bmp.getWidth();
    int h = bmp.getHeight();
    if (w <= 0 || h <= 0) return 0L;
    long hash = (w * 31L) ^ h;
    for (int gy = 0; gy < 3; gy++) {
      int y = Math.min(h - 1, (h * (2 + gy * 3)) / 10);
      for (int gx = 0; gx < 5; gx++) {
        int x = Math.min(w - 1, (w * (1 + gx * 2)) / 10);
        hash = hash * 1315423911L + bmp.getPixel(x, y);
      }
    }
    return hash;
  }

  private Bitmap getFrontBackdrop() {
    return crispFrontIndex >= 0 ? crispBackdrops[crispFrontIndex] : null;
  }

  private Bitmap getFrontForeground() {
    return fgFrontIndex >= 0 ? fgLayerBitmaps[fgFrontIndex] : null;
  }

  public void setSelection(boolean value) {
    if (selectionEnabled == value) return;
    selectionEnabled = value;
    selectionView = null;
    fgLayerDirty = true;
    float density = getResources().getDisplayMetrics().density;
    setElevation((value ? 8.5f : 6.5f) * density);
    lastCapture = 0;
    lastBackdropHash = 0L;
    invalidate();
  }

  public void setSelectionMotion(String phase) {
    boolean tracking = "dragging".equals(phase) || "settling".equals(phase);
    boolean settling = "settling".equals(phase);
    if (trackingSelection == tracking && settlingSelection == settling) return;
    if (slotAnimator != null) {
      slotAnimator.cancel();
      slotAnimator = null;
    }
    // 跟手到归位始终只读同一个位移动画，缩放先到 1 也不能提前切回标签座标。
    animatedSlot = activeIndex;
    slideLift = slideVelocityFlow = 0f;
    if (settlingSelection && !settling) requestImmediateWindowBackdropRefresh();
    trackingSelection = tracking;
    settlingSelection = settling;
    invalidate();
  }

  public void setTabCount(int value) {
    int safe = Math.max(1, value);
    if (tabCount == safe) return;
    tabCount = safe;
    invalidate();
  }

  private void requestImmediateWindowBackdropRefresh() {
    sharedCaptureTime = 0L;
    lastCapture = 0L;
    View root = getRootView();
    for (GlassView view : ACTIVE_VIEWS.keySet()) {
      if (view != null && view.getRootView() == root) {
        view.lastCapture = 0L;
      }
    }
  }

  static float computeLiquidGlideProgress(float rawT) {
    float t = Math.max(0f, Math.min(1f, rawT));
    if (t >= 0.999f) return 1f;
    if (t <= 0f) return 0f;
    final float k = 5.4f;
    float raw = 1f - (1f + k * t) * (float) Math.exp(-k * t);
    float norm = 1f - (1f + k) * (float) Math.exp(-k);
    return Math.min(1f, Math.max(0f, raw / norm));
  }

  static float computeLiquidLift(float rawT) {
    float t = Math.max(0f, Math.min(1f, rawT));
    if (t <= 0f || t >= 0.999f) return 0f;
    double shaped = Math.pow(t, 0.72);
    double bell = Math.sin(Math.PI * shaped);
    return (float) Math.pow(Math.max(0.0, bell), 1.15);
  }

  static float computeLiquidVelocityStretch(float rawT, float dist) {
    float t = Math.max(0f, Math.min(1f, rawT));
    if (t <= 0f || t >= 0.999f) return 0f;
    final float k = 5.4f;
    float vel = (float) (k * t * Math.exp(1.0 - k * t));
    float fade = 1f - t * t * t;
    float scale = Math.min(1f, 0.65f + 0.18f * Math.max(0f, dist));
    return Math.min(1f, Math.max(0f, vel * fade * scale));
  }

  public void setActiveIndex(int nextIndex) {
    if (nextIndex < 0) {
      activeIndex = -1;
      return;
    }
    if (activeIndex == nextIndex && !Float.isNaN(animatedSlot)) return;
    int prevIndex = activeIndex;
    activeIndex = nextIndex;
    if (selectionEnabled) {
      fgLayerDirty = true;
      if (!trackingSelection) requestImmediateWindowBackdropRefresh();
    }

    if (slotAnimator != null) {
      slotAnimator.cancel();
      slotAnimator = null;
    }
    if (!motionEnabled || prevIndex < 0 || Float.isNaN(animatedSlot) || trackingSelection) {
      animatedSlot = nextIndex;
      slideLift = 0f;
      slideVelocityFlow = 0f;
      invalidate();
      return;
    }
    final float startSlot = animatedSlot;
    final float targetSlot = nextIndex;
    final float dist = Math.abs(targetSlot - startSlot);
    if (dist < 0.001f) {
      animatedSlot = targetSlot;
      slideLift = 0f;
      slideVelocityFlow = 0f;
      invalidate();
      return;
    }
    final float startLift = slideLift;
    slotAnimator = ValueAnimator.ofFloat(0f, 1f);
    // 参考 Kyant0 LiquidBottomTabs / LSPosed 液态底栏节奏：从容丝滑，不急促不回弹
    slotAnimator.setDuration(Math.min(460L, Math.max(280L, (long) (330 + dist * 44))));
    slotAnimator.setInterpolator(new LinearInterpolator());
    slotAnimator.addUpdateListener(anim -> {
      float rawT = (float) anim.getAnimatedValue();
      if (rawT >= 0.999f) {
        animatedSlot = targetSlot;
        slideLift = 0f;
        slideVelocityFlow = 0f;
      } else {
        float posT = computeLiquidGlideProgress(rawT);
        animatedSlot = startSlot + (targetSlot - startSlot) * posT;
        float curveLift = computeLiquidLift(rawT);
        float carryLift = startLift * Math.max(0f, 1f - rawT * 2.5f);
        slideLift = Math.min(1f, Math.max(curveLift, carryLift));
        slideVelocityFlow = computeLiquidVelocityStretch(rawT, dist);
      }
      invalidate();
    });
    slotAnimator.start();
  }

  public void setFrosted(boolean value) { if (frosted == value) return; frosted = value; softBackdropDirty = true; invalidate(); }
  public void setSamplingPaused(boolean value) {
    if (samplingPaused == value) return;
    samplingPaused = value;
    if (!value) {
      lastCapture = sharedCaptureTime;
      invalidate();
    }
  }

  public void setGlassEnabled(boolean value) {
    if (glassEnabled == value) return;
    glassEnabled = value;
    captureInterval = 16;
    fgLayerDirty = true;
    lastBackdropHash = 0L;
    if (!value) {
      if (touchAnimator != null) touchAnimator.cancel();
      if (slotAnimator != null) slotAnimator.cancel();
      touchLight = 0;
      slideLift = 0f;
      slideVelocityFlow = 0f;
      releaseBackdrop();
    }
    invalidate();
  }
  public void setDark(boolean value) {
    if (dark == value) return;
    dark = value;
    fgLayerDirty = true;
    lastCapture = 0;
    lastBackdropHash = 0L;
    invalidate();
  }
  public void setMotionEnabled(boolean value) {
    motionEnabled = value;
    if (touchAnimator != null) touchAnimator.cancel();
    if (slotAnimator != null) slotAnimator.cancel();
    if (!value && activeIndex >= 0) animatedSlot = activeIndex;
    touchLight = 0;
    slideLift = 0f;
    slideVelocityFlow = 0f;
    invalidate();
  }
  public void setCorner(float value) { radius = value; updateClip(); invalidateOutline(); invalidate(); }
  public void setBlur(float value) { if (blur == value) return; blur = value; lastCapture = 0; invalidate(); }

  private void updateClip() {
    bounds.set(0, 0, getWidth(), getHeight());
    clip.reset();
    clip.addRoundRect(bounds, radius, radius, Path.Direction.CW);
  }

  @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
    super.onSizeChanged(w, h, oldw, oldh);
    updateClip();
    fgLayerDirty = true;
    lastCapture = 0;
    lastBackdropHash = 0L;
  }

  @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
    super.onLayout(changed, l, t, r, b);
    if (selectionEnabled && changed && !sampling && !capturingForeground) {
      fgLayerDirty = true;
    }
  }

  @Override public void onDescendantInvalidated(View child, View target) {
    super.onDescendantInvalidated(child, target);
    if (selectionEnabled && !sampling && !capturingForeground && target != selectionView && child != selectionView) {
      fgLayerDirty = true;
    }
  }

  @Override @SuppressWarnings("deprecation")
  public android.view.ViewParent invalidateChildInParent(int[] location, Rect dirty) {
    if (selectionEnabled && !sampling && !capturingForeground) {
      fgLayerDirty = true;
    }
    return super.invalidateChildInParent(location, dirty);
  }

  @Override protected void onAttachedToWindow() {
    super.onAttachedToWindow();
    ACTIVE_VIEWS.put(this, Boolean.TRUE);
    observer = getRootView().getViewTreeObserver();
    observer.addOnPreDrawListener(this);
  }

  @Override protected void onWindowVisibilityChanged(int visibility) {
    super.onWindowVisibilityChanged(visibility);
    if (visibility != VISIBLE) {
      if (touchAnimator != null) touchAnimator.cancel();
      if (slotAnimator != null) slotAnimator.cancel();
      slideLift = 0f;
      slideVelocityFlow = 0f;
      releaseBackdrop();
      if (!hasVisibleActiveView()) {
        clearSharedBandCache();
      }
    } else if (glassEnabled) {
      lastCapture = 0;
      fgLayerDirty = true;
      lastBackdropHash = 0L;
      invalidate();
    }
  }

  @Override protected void onDetachedFromWindow() {
    ACTIVE_VIEWS.remove(this);
    if (touchAnimator != null) touchAnimator.cancel();
    if (slotAnimator != null) slotAnimator.cancel();
    if (observer != null && observer.isAlive()) observer.removeOnPreDrawListener(this);
    observer = null;
    selectionView = null;
    releaseBackdrop();
    if (!hasVisibleActiveView()) {
      clearSharedBandCache();
    }
    super.onDetachedFromWindow();
  }

  private static boolean hasVisibleActiveView() {
    for (GlassView view : ACTIVE_VIEWS.keySet()) {
      if (view != null && view.glassEnabled && view.getWindowVisibility() == VISIBLE && view.isShown()) {
        return true;
      }
    }
    return false;
  }

  private static void clearSharedBandCache() {
    sharedWindowBitmap = null;
    sharedRootRef = null;
    sharedUnionLeft = 0;
    sharedUnionTop = 0;
    sharedUnionRight = 0;
    sharedUnionBottom = 0;
    sharedDrawnWidth = 0;
    sharedDrawnHeight = 0;
    sharedCaptureTime = 0L;
  }

  /**
   * 后台切换或收到系统 onTrimMemory 通知时主动释放共享采样画布和不可见玻璃视图的三缓冲位图，
   * 防止长时间切后台导致位图与 RuntimeShader 持续驻留内存（#67）。
   */
  public static void releaseBackgroundMemory(boolean forceAll) {
    clearSharedBandCache();
    for (GlassView view : ACTIVE_VIEWS.keySet()) {
      if (view == null) continue;
      if (forceAll || view.samplingPaused || !view.isShown() || view.getWindowVisibility() != VISIBLE) {
        if (view.touchAnimator != null) view.touchAnimator.cancel();
        if (view.slotAnimator != null) view.slotAnimator.cancel();
        view.slideLift = 0f;
        view.slideVelocityFlow = 0f;
        view.releaseBackdrop();
      }
    }
  }

  private void releaseBackdrop() {
    for (int i = 0; i < BUFFER_COUNT; i++) {
      crispBackdrops[i] = null;
      crispCanvases[i] = null;
      fgLayerBitmaps[i] = null;
      fgLayerCanvases[i] = null;
    }
    crispFrontIndex = -1;
    softBackdrop = null;
    softBackdropDirty = false;
    fgFrontIndex = -1;
    fgLayerDirty = true;
    lensShader = null;
    dropletShader = null;
    pixels = null;
    scratch = null;
    lastCapture = 0;
    lastBackdropHash = 0L;
  }

  /**
   * 仅在 onPreDraw() 阶段向非活跃后缓冲写入前景图标图层，写完后原子切换前缓冲并绑定至 DropletShader。
   * 彻底杜绝在硬件 draw() 中递归软件 dispatchDraw 以及 GPU 并发读到 eraseColor 空白帧的闪烁。
   */
  private boolean refreshForegroundLayerIfNeeded() {
    int w = getWidth();
    int h = getHeight();
    if (!selectionEnabled || !glassEnabled || w <= 0 || h <= 0) return false;
    Bitmap currentFront = getFrontForeground();
    boolean sizeMatches = currentFront != null && currentFront.getWidth() == w && currentFront.getHeight() == h;
    if (sizeMatches && !fgLayerDirty) return false;

    long t0Ns = SystemClock.elapsedRealtimeNanos();
    int backIdx = fgFrontIndex < 0 ? 0 : ((fgFrontIndex + 1) % BUFFER_COUNT);
    Bitmap back = fgLayerBitmaps[backIdx];
    if (back == null || back.getWidth() != w || back.getHeight() != h) {
      back = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
      fgLayerBitmaps[backIdx] = back;
      fgLayerCanvases[backIdx] = new Canvas(back);
    }
    back.eraseColor(Color.TRANSPARENT);
    capturingForeground = true;
    try {
      super.dispatchDraw(fgLayerCanvases[backIdx]);
    } finally {
      capturingForeground = false;
    }
    fgFrontIndex = backIdx;
    fgLayerDirty = false;
    if (dropletShader != null) {
      dropletShader.refreshForeground(back);
    }
    sharedFrameWorkNs += Math.max(0L, SystemClock.elapsedRealtimeNanos() - t0Ns);
    sharedFrameIntervalMs = computeAdaptiveIntervalMs(sharedFrameWorkNs);
    return true;
  }

  private boolean canUseGpuShader() {
    return Build.VERSION.SDK_INT >= 33 && !shaderUnavailable && isHardwareAccelerated();
  }

  private static Bitmap captureSharedBand(
      View root, long now, long minInterval, boolean allowReuseLatest, boolean dark,
      int reqLeft, int reqTop, int reqRight, int reqBottom) {
    int rootW = root.getWidth();
    int rootH = root.getHeight();
    int clampedReqL = Math.max(0, reqLeft);
    int clampedReqT = Math.max(0, reqTop);
    int clampedReqR = Math.min(rootW, Math.max(clampedReqL + 1, reqRight));
    int clampedReqB = Math.min(rootH, Math.max(clampedReqT + 1, reqBottom));

    View cachedRoot = sharedRootRef != null ? sharedRootRef.get() : null;
    if (cachedRoot == root && sharedWindowBitmap != null
        && (allowReuseLatest || (now - sharedCaptureTime) < Math.max(8L, minInterval - 2L))
        && clampedReqL >= sharedUnionLeft && clampedReqT >= sharedUnionTop
        && clampedReqR <= sharedUnionRight && clampedReqB <= sharedUnionBottom) {
      return sharedWindowBitmap;
    }

    long t0Ns = SystemClock.elapsedRealtimeNanos();
    root.getLocationOnScreen(sharedRootLoc);
    int uLeft = clampedReqL;
    int uTop = clampedReqT;
    int uRight = clampedReqR;
    int uBottom = clampedReqB;
    for (GlassView view : ACTIVE_VIEWS.keySet()) {
      if (view == null || view.samplingPaused || !view.glassEnabled || !view.isShown() || view.getWindowVisibility() != VISIBLE
          || view.getWidth() <= 0 || view.getHeight() <= 0 || view.getRootView() != root) {
        continue;
      }
      int vPad = (int) Math.ceil(Math.min(view.blur * 1.6f, 36 * view.getResources().getDisplayMetrics().density));
      view.getLocationOnScreen(tempLoc);
      int vl = Math.max(0, tempLoc[0] - sharedRootLoc[0] - vPad);
      int vt = Math.max(0, tempLoc[1] - sharedRootLoc[1] - vPad);
      int vr = Math.min(rootW, tempLoc[0] - sharedRootLoc[0] + view.getWidth() + vPad);
      int vb = Math.min(rootH, tempLoc[1] - sharedRootLoc[1] + view.getHeight() + vPad);
      if (vr <= vl || vb <= vt) continue;
      if (vl < uLeft) uLeft = vl;
      if (vt < uTop) uTop = vt;
      if (vr > uRight) uRight = vr;
      if (vb > uBottom) uBottom = vb;
    }
    uLeft = Math.max(0, uLeft);
    uTop = Math.max(0, uTop);
    uRight = Math.min(rootW, Math.max(uLeft + 1, uRight));
    uBottom = Math.min(rootH, Math.max(uTop + 1, uBottom));

    int rw = Math.max(1, (int) Math.ceil((uRight - uLeft) / SCALE));
    int rh = Math.max(1, (int) Math.ceil((uBottom - uTop) / SCALE));
    int maxRw = Math.max(rw, (int) Math.ceil(rootW / SCALE));
    int maxRh = Math.max(rh, (int) Math.ceil(rootH / SCALE));
    int curW = sharedWindowBitmap != null ? sharedWindowBitmap.getWidth() : 0;
    int curH = sharedWindowBitmap != null ? sharedWindowBitmap.getHeight() : 0;
    if (sharedWindowBitmap == null || needsSharedBitmapRealloc(curW, curH, rw, rh)) {
      int capW = nextSharedBitmapCapacity(curW, rw, maxRw);
      int capH = nextSharedBitmapCapacity(curH, rh, maxRh);
      sharedWindowBitmap = Bitmap.createBitmap(capW, capH, Bitmap.Config.ARGB_8888);
    }
    Canvas canvas = new Canvas(sharedWindowBitmap);
    canvas.clipRect(0, 0, rw, rh);
    canvas.drawColor(dark ? Color.rgb(18, 22, 25) : Color.rgb(248, 249, 251));
    canvas.scale(1f / SCALE, 1f / SCALE);
    canvas.translate(-uLeft, -uTop);
    canvas.clipRect(uLeft, uTop, uRight, uBottom);
    sampling = true;
    try {
      root.draw(canvas);
    } finally {
      sampling = false;
    }
    sharedRootRef = new WeakReference<>(root);
    sharedUnionLeft = uLeft;
    sharedUnionTop = uTop;
    sharedUnionRight = uRight;
    sharedUnionBottom = uBottom;
    sharedDrawnWidth = rw;
    sharedDrawnHeight = rh;
    sharedCaptureTime = now;
    sharedFrameWorkNs = Math.max(100_000L, SystemClock.elapsedRealtimeNanos() - t0Ns);
    sharedFrameIntervalMs = computeAdaptiveIntervalMs(sharedFrameWorkNs);
    return sharedWindowBitmap;
  }

  private void runCpuSoftBlur() {
    Bitmap front = getFrontBackdrop();
    if (front == null) return;
    int w = front.getWidth();
    int h = front.getHeight();
    if (softBackdrop == null || softBackdrop.getWidth() != w || softBackdrop.getHeight() != h) {
      softBackdrop = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
      pixels = new int[w * h];
      scratch = new int[w * h];
    }
    front.getPixels(pixels, 0, w, 0, 0, w, h);
    int boxRadius = Math.max(1, Math.min(5, Math.round(blur / SCALE * 0.42f)));
    blurPass(pixels, scratch, w, h, boxRadius, true);
    blurPass(scratch, pixels, w, h, boxRadius, false);
    softBackdrop.setPixels(pixels, 0, w, 0, 0, w, h);
    softBackdropDirty = false;
  }

  @Override public boolean onPreDraw() {
    if (samplingPaused || sampling || !isShown() || getWindowVisibility() != VISIBLE || getWidth() == 0 || getHeight() == 0) return true;
    boolean dragMoved = false;
    boolean fgRefreshed = false;
    if (selectionEnabled) {
      if (selectionView == null || !selectionView.isAttachedToWindow()) {
        selectionView = ReactFindViewUtil.findView(this, "qmusic-glass-selection");
      }
      if (selectionView != null) {
        float curSY = selectionView.getScaleY();
        float curX = selectionView.getX();
        if (trackingSelection) {
          if (Float.isNaN(lastDragX) || Math.abs(lastDragX - curX) > 0.1f || Math.abs(lastDragScaleY - curSY) > 0.0005f) {
            lastDragX = curX;
            lastDragScaleY = curSY;
            dragMoved = true;
          }
        }
      }
      if (glassEnabled && canUseGpuShader()) {
        fgRefreshed = refreshForegroundLayerIfNeeded();
      }
    }

    if (!glassEnabled) {
      if (dragMoved || fgRefreshed) invalidate();
      return true;
    }
    View root = getRootView();
    if (root == null || root.getWidth() == 0 || root.getHeight() == 0) {
      if (dragMoved || fgRefreshed) invalidate();
      return true;
    }
    // 切页与胶囊归位重合时复用上一张玻璃纹理，底栏和迷你播放器共用同一采样窗口。
    if (getFrontBackdrop() != null) {
      for (GlassView view : ACTIVE_VIEWS.keySet()) {
        if (view != null && view.settlingSelection && view.isShown() && view.getRootView() == root) {
          if (dragMoved || fgRefreshed) invalidate();
          return true;
        }
      }
    }
    long now = SystemClock.uptimeMillis();
    long effectiveInterval = Math.max(captureInterval, sharedFrameIntervalMs);
    View cachedRoot = sharedRootRef != null ? sharedRootRef.get() : null;
    boolean hasUnslicedSharedSnap = cachedRoot == root && sharedWindowBitmap != null && lastCapture < sharedCaptureTime;
    if (!hasUnslicedSharedSnap && now - lastCapture < effectiveInterval) {
      if (dragMoved || fgRefreshed) invalidate();
      return true;
    }

    int pad = (int) Math.ceil(Math.min(blur * 1.6f, 36 * getResources().getDisplayMetrics().density));
    int w = Math.max(1, (int) Math.ceil((getWidth() + pad * 2) / SCALE));
    int h = Math.max(1, (int) Math.ceil((getHeight() + pad * 2) / SCALE));
    try {
      root.getLocationOnScreen(sharedRootLoc);
      getLocationOnScreen(location);
      int reqLeft = location[0] - sharedRootLoc[0] - pad;
      int reqTop = location[1] - sharedRootLoc[1] - pad;
      int reqRight = reqLeft + getWidth() + pad * 2;
      int reqBottom = reqTop + getHeight() + pad * 2;

      Bitmap windowSnap = captureSharedBand(
        root, now, effectiveInterval, hasUnslicedSharedSnap, dark,
        reqLeft, reqTop, reqRight, reqBottom
      );

      long localStartNs = SystemClock.elapsedRealtimeNanos();
      // 始终写入环形下一槽位非活跃缓冲，绝不触碰 RenderThread 正在采样的前两帧缓冲
      int backIdx = crispFrontIndex < 0 ? 0 : ((crispFrontIndex + 1) % BUFFER_COUNT);
      Bitmap back = crispBackdrops[backIdx];
      boolean reallocated = crispFrontIndex < 0;
      if (back == null || back.getWidth() != w || back.getHeight() != h) {
        back = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        crispBackdrops[backIdx] = back;
        crispCanvases[backIdx] = new Canvas(back);
        softBackdrop = null;
        pixels = null;
        scratch = null;
        reallocated = true;
      }
      int bgColor = dark ? Color.rgb(18, 22, 25) : Color.rgb(248, 249, 251);
      back.eraseColor(bgColor);
      int srcLeft = computeBandSliceOffset(location[0], sharedRootLoc[0], pad, sharedUnionLeft, SCALE);
      int srcTop = computeBandSliceOffset(location[1], sharedRootLoc[1], pad, sharedUnionTop, SCALE);
      if (computeClampedSliceRects(srcLeft, srcTop, w, h, sharedDrawnWidth, sharedDrawnHeight, srcRect, dstRect)) {
        crispCanvases[backIdx].drawBitmap(windowSnap, srcRect, dstRect, null);
      }

      long nextHash = computeBitmapSampleHash(back);
      boolean backdropChanged = reallocated || nextHash != lastBackdropHash;
      if (backdropChanged) {
        lastBackdropHash = nextHash;
        crispFrontIndex = backIdx;
        if (canUseGpuShader()) {
          softBackdropDirty = true;
          if (lensShader != null) lensShader.refreshShader(back);
          if (dropletShader != null) dropletShader.refreshBackdrop(back);
        } else {
          runCpuSoftBlur();
        }
      }

      backdropPad = pad;
      lastCapture = Math.max(now, sharedCaptureTime);
      sharedFrameWorkNs += Math.max(0L, SystemClock.elapsedRealtimeNanos() - localStartNs);
      sharedFrameIntervalMs = computeAdaptiveIntervalMs(sharedFrameWorkNs);
      captureInterval = sharedFrameIntervalMs;

      if (backdropChanged || dragMoved || fgRefreshed) {
        invalidate();
      }
    } catch (RuntimeException | OutOfMemoryError error) {
      releaseBackdrop();
      glassEnabled = false;
      Log.w("QGlassView", "Backdrop sampling unavailable; using solid material", error);
    } finally {
      sampling = false;
    }
    return true;
  }

  private static void blurPass(int[] input, int[] output, int w, int h, int r, boolean horizontal) {
    int length = horizontal ? w : h;
    int lines = horizontal ? h : w;
    int stride = horizontal ? 1 : w;
    int count = r * 2 + 1;
    for (int line = 0; line < lines; line++) {
      int start = horizontal ? line * w : line;
      int red = 0, green = 0, blue = 0;
      for (int k = -r; k <= r; k++) {
        int c = input[start + Math.max(0, Math.min(length - 1, k)) * stride];
        red += (c >> 16) & 255; green += (c >> 8) & 255; blue += c & 255;
      }
      for (int x = 0; x < length; x++) {
        output[start + x * stride] = 0xff000000 | ((red / count) << 16) | ((green / count) << 8) | (blue / count);
        int remove = input[start + Math.max(0, x - r) * stride];
        int add = input[start + Math.min(length - 1, x + r + 1) * stride];
        red += ((add >> 16) & 255) - ((remove >> 16) & 255);
        green += ((add >> 8) & 255) - ((remove >> 8) & 255);
        blue += (add & 255) - (remove & 255);
      }
    }
  }

  private void drawBackdropBase(Canvas canvas, float density, boolean isDock) {
    Bitmap front = getFrontBackdrop();
    if (glassEnabled && front != null) {
      if (!drawShaderLens(canvas, bounds, radius, isDock, front)) {
        if (softBackdrop == null || softBackdropDirty) {
          runCpuSoftBlur();
        }
        drawLens(canvas, softBackdrop != null ? softBackdrop : front, bounds, radius, (isDock ? 18f : 16f) * density);
        paint.setShader(null);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(dark
          ? Color.argb(112, 22, 26, 32)
          : Color.argb(122, 255, 255, 255));
        canvas.drawRect(bounds, paint);
      }
      return;
    }
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(dark ? Color.argb(244, 20, 24, 30) : Color.argb(246, 250, 251, 253));
    canvas.drawRect(bounds, paint);
  }

  private boolean updateSelectionBounds(float density) {
    if (!selectionEnabled || getWidth() <= 0 || getHeight() <= 0) return false;
    float minInset = 1.0f * density;
    boolean dragActive = trackingSelection && selectionView != null && selectionView.getWidth() > 0;
    if (dragActive) {
      float w = selectionView.getWidth(), h = selectionView.getHeight();
      float sx = selectionView.getScaleX(), sy = selectionView.getScaleY();
      float left = selectionView.getX() + w * (1 - sx) / 2f;
      float top = selectionView.getY() + h * (1 - sy) / 2f;
      selectionBounds.set(
        Math.max(minInset, left),
        Math.max(minInset, top),
        Math.min(getWidth() - minInset, left + w * sx),
        Math.min(getHeight() - minInset, top + h * sy)
      );
      return !selectionBounds.isEmpty();
    }
    if (activeIndex >= 0 && tabCount > 0) {
      float slot = Float.isNaN(animatedSlot) ? activeIndex : animatedSlot;
      float barInset = 6f * density;
      float cellW = Math.max(0f, (getWidth() - barInset * 2f) / tabCount);
      float baseW = Math.max(0f, cellW - 4f * density);
      float baseH = Math.max(0f, getHeight() - 8f * density);
      float centerX = barInset + 2f * density + cellW * slot + baseW * 0.5f;
      float centerY = getHeight() * 0.5f;
      // 滑行中段液滴自然浮起微放大并沿运动方向轻度延展，落位时柔和收拢回 1.0x
      float scaleX = 1f + 0.11f * slideLift + 0.045f * slideVelocityFlow;
      float scaleY = 1f + 0.11f * slideLift;
      float halfW = baseW * scaleX * 0.5f;
      float halfH = baseH * scaleY * 0.5f;
      selectionBounds.set(
        Math.max(minInset, centerX - halfW),
        Math.max(minInset, centerY - halfH),
        Math.min(getWidth() - minInset, centerX + halfW),
        Math.min(getHeight() - minInset, centerY + halfH)
      );
      return !selectionBounds.isEmpty();
    }
    if (selectionView == null || selectionView.getWidth() == 0) return false;
    float w = selectionView.getWidth(), h = selectionView.getHeight();
    float left = selectionView.getX();
    float top = selectionView.getY();
    selectionBounds.set(
      Math.max(minInset, left),
      Math.max(minInset, top),
      Math.min(getWidth() - minInset, left + w),
      Math.min(getHeight() - minInset, top + h)
    );
    return !selectionBounds.isEmpty();
  }

  private void drawSelectionShadow(Canvas canvas, float density, float flow, float dragBoost) {
    float corner = selectionBounds.height() / 2f;
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    shadowRect.set(selectionBounds);
    shadowRect.inset(-1.8f * density, -1.0f * density);
    shadowRect.offset(0f, (1.4f + 1.4f * dragBoost) * density);
    paint.setColor(dark
      ? Color.argb((int) (36 + 26 * flow), 0, 0, 0)
      : Color.argb((int) (12 + 12 * flow), 15, 23, 42));
    canvas.drawRoundRect(shadowRect, corner + 1.6f * density, corner + 1.6f * density, paint);
  }

  @Override public void draw(Canvas canvas) {
    if (sampling) return;
    float density = getResources().getDisplayMetrics().density;
    int save = canvas.save();
    canvas.clipPath(clip);
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(Color.WHITE);

    if (selectionEnabled) {
      drawBackdropBase(canvas, density, true);
      boolean hasSelection = updateSelectionBounds(density);
      float opticalLift = computeSelectionOpticalLift();
      float flow = computeSelectionFlow();
      Bitmap frontBg = getFrontBackdrop();
      Bitmap frontFg = getFrontForeground();
      boolean useLiquidDroplet = hasSelection && glassEnabled && canUseGpuShader() && frontBg != null && frontFg != null;

      if (useLiquidDroplet) {
        drawSelectionShadow(canvas, density, flow, opticalLift);
        paint.setShader(null);
        paint.setStyle(Paint.Style.FILL);
        super.draw(canvas);
        drawSelectionDroplet(canvas, density, flow, opticalLift, frontBg, frontFg);
      } else {
        if (hasSelection) {
          drawSelectionFallback(canvas, density, flow, opticalLift);
        }
        paint.setShader(null);
        paint.setStyle(Paint.Style.FILL);
        super.draw(canvas);
      }
      drawSubtleOuterEdge(canvas, density);
      canvas.restoreToCount(save);
      return;
    }

    drawBackdropBase(canvas, density, false);
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    super.draw(canvas);

    if (glassEnabled && touchLight > 0.01f) {
      paint.setShader(new RadialGradient(touchX, touchY, Math.max(getHeight() * 1.45f, 1), new int[] {
        Color.argb((int) (touchLight * (dark ? 22 : 34)), 255, 255, 255),
        Color.TRANSPARENT,
      }, new float[] {0f, 1f}, Shader.TileMode.CLAMP));
      canvas.drawRect(bounds, paint);
      paint.setShader(null);
    }
    drawSubtleOuterEdge(canvas, density);
    canvas.restoreToCount(save);
  }

  private void drawSubtleOuterEdge(Canvas canvas, float density) {
    paint.setShader(null);
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeWidth(density * (glassEnabled ? 0.55f : 0.75f));
    if (glassEnabled) {
      paint.setColor(dark ? Color.argb(38, 255, 255, 255) : Color.argb(18, 15, 23, 42));
    } else {
      paint.setColor(dark ? Color.argb(48, 255, 255, 255) : Color.argb(30, 30, 44, 62));
    }
    RectF outer = new RectF(bounds);
    outer.inset(density * 0.3f, density * 0.3f);
    canvas.drawRoundRect(outer, radius, radius, paint);
    paint.setStyle(Paint.Style.FILL);
  }

  private float computeSelectionDragBoost() {
    if (!selectionEnabled || selectionView == null || selectionView.getWidth() == 0) return 0f;
    return Math.min(1f, Math.max(0f, (selectionView.getScaleY() - 1f) * 11.0f));
  }

  private float computeSelectionOpticalLift() {
    if (!selectionEnabled) return 0f;
    return Math.min(1f, Math.max(computeSelectionDragBoost(), slideLift * 0.90f));
  }

  private float computeSelectionFlow() {
    if (!selectionEnabled) return 0f;
    return Math.min(1f, Math.max(computeSelectionOpticalLift(), slideVelocityFlow));
  }

  private void drawLens(Canvas canvas, Bitmap source, RectF rect, float corner, float depth) {
    if (source == null || !glassEnabled) return;
    float pad = backdropPad;
    float halfW = rect.width() / 2f, halfH = rect.height() / 2f;
    float edge = Math.min(corner, Math.max(10 * getResources().getDisplayMetrics().density, depth * 0.7f));
    int offset = 0;
    for (int row = 0; row <= 16; row++) {
      float y = -pad + (getHeight() + pad * 2) * row / 16f;
      for (int col = 0; col <= 40; col++) {
        float x = -pad + (getWidth() + pad * 2) * col / 40f;
        float px = x - rect.centerX(), py = y - rect.centerY();
        float qx = Math.abs(px) - halfW + corner, qy = Math.abs(py) - halfH + corner;
        float ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        float length = (float) Math.hypot(ox, oy);
        float distance = length + Math.min(Math.max(qx, qy), 0) - corner;
        float nx = length > 0.001f ? ox / length : (qx > qy ? 1 : 0);
        float ny = length > 0.001f ? oy / length : (qx > qy ? 0 : 1);
        float rim = Math.max(0f, Math.min(1f, 1f + distance / Math.max(edge, 1f)));
        float bend = distance <= 0 ? depth * (1f - (float) Math.sqrt(Math.max(0.0001f, 1f - rim * rim))) : 0f;
        lensMesh[offset++] = x - Math.signum(px) * nx * bend;
        lensMesh[offset++] = y - Math.signum(py) * ny * bend;
      }
    }
    paint.setShader(null);
    paint.setColor(Color.WHITE);
    canvas.drawBitmapMesh(source, 40, 16, lensMesh, 0, null, 0, paint);
  }

  private void drawSelectionDroplet(Canvas canvas, float density, float flow, float dragBoost, Bitmap frontBg, Bitmap frontFg) {
    float corner = selectionBounds.height() / 2f;
    selectionClip.reset();
    selectionClip.addRoundRect(selectionBounds, corner, corner, Path.Direction.CW);
    int save = canvas.save();
    canvas.clipPath(selectionClip);

    boolean drawn = drawDropletShader(canvas, selectionBounds, corner, flow, dragBoost, frontBg, frontFg);
    if (!drawn) {
      drawSelectionFallbackFill(canvas, corner);
    }
    paint.setShader(null);
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeWidth(density * 0.5f);
    paint.setColor(dark ? Color.argb(34, 255, 255, 255) : Color.argb(16, 15, 23, 42));
    canvas.drawPath(selectionClip, paint);
    paint.setStyle(Paint.Style.FILL);
    canvas.restoreToCount(save);
  }

  private void drawSelectionFallback(Canvas canvas, float density, float flow, float dragBoost) {
    float corner = selectionBounds.height() / 2f;
    drawSelectionShadow(canvas, density, flow, dragBoost);
    if (!glassEnabled) {
      paint.setColor(dark ? Color.argb(232, 46, 54, 66) : Color.argb(242, 240, 242, 246));
      canvas.drawRoundRect(selectionBounds, corner, corner, paint);
      paint.setStyle(Paint.Style.STROKE);
      paint.setStrokeWidth(density * 0.7f);
      paint.setColor(dark ? Color.argb(46, 255, 255, 255) : Color.argb(22, 15, 23, 42));
      meniscusRect.set(selectionBounds);
      meniscusRect.inset(density * 0.4f, density * 0.4f);
      canvas.drawRoundRect(meniscusRect, corner, corner, paint);
      paint.setStyle(Paint.Style.FILL);
      return;
    }
    selectionClip.reset();
    selectionClip.addRoundRect(selectionBounds, corner, corner, Path.Direction.CW);
    int save = canvas.save();
    canvas.clipPath(selectionClip);
    drawSelectionFallbackFill(canvas, corner);
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    canvas.restoreToCount(save);
  }

  private void drawSelectionFallbackFill(Canvas canvas, float corner) {
    paint.setStyle(Paint.Style.FILL);
    paint.setShader(new LinearGradient(
      selectionBounds.left, selectionBounds.top,
      selectionBounds.left, selectionBounds.bottom,
      new int[] {
        dark ? Color.argb(46, 255, 255, 255) : Color.argb(160, 255, 255, 255),
        dark ? Color.argb(24, 255, 255, 255) : Color.argb(110, 245, 247, 250),
      },
      new float[] {0f, 1f},
      Shader.TileMode.CLAMP
    ));
    canvas.drawRoundRect(selectionBounds, corner, corner, paint);
    paint.setShader(null);
  }

  private boolean drawDropletShader(
      Canvas canvas, RectF rect, float corner, float flow, float dragBoost, Bitmap backdrop, Bitmap foreground) {
    if (!glassEnabled || Build.VERSION.SDK_INT < 33 || shaderUnavailable || !canvas.isHardwareAccelerated()
        || foreground == null || backdrop == null) return false;
    try {
      float density = getResources().getDisplayMetrics().density;
      if (dropletShader == null) {
        dropletShader = new DropletShader(backdrop, foreground);
      } else {
        if (!dropletShader.hasBackdrop(backdrop)) dropletShader.refreshBackdrop(backdrop);
        if (!dropletShader.hasForeground(foreground)) dropletShader.refreshForeground(foreground);
      }
      dropletShader.draw(canvas, paint, rect, backdropPad, SCALE, corner, flow, dragBoost, density, dark, selectionClip);
      return true;
    } catch (RuntimeException error) {
      shaderUnavailable = true;
      dropletShader = null;
      Log.w("QGlassView", "Droplet shader unavailable; using clean capsule fallback", error);
      return false;
    }
  }

  @TargetApi(33)
  private static final class DropletShader {
    private static final String SOURCE =
      "uniform shader crispImage;\n" +
      "uniform shader fgImage;\n" +
      "uniform float2 rectStart;\n" +
      "uniform float2 rectSize;\n" +
      "uniform float2 sampleInfo;\n" +
      "uniform float corner;\n" +
      "uniform float flowLevel;\n" +
      "uniform float dragLevel;\n" +
      "uniform float densityPx;\n" +
      "uniform float darkMode;\n" +
      "float circleMap(float x) {\n" +
      "  float c = clamp(x, 0.0, 1.0);\n" +
      "  return 1.0 - sqrt(max(0.0, 1.0 - c * c));\n" +
      "}\n" +
      "half3 sampleSoftBg(float2 uv, float r) {\n" +
      "  if (r <= 0.15) return crispImage.eval(uv).rgb;\n" +
      "  half3 c = crispImage.eval(uv).rgb * half(0.36);\n" +
      "  c += (crispImage.eval(uv + float2(r, 0.0)).rgb + crispImage.eval(uv - float2(r, 0.0)).rgb\n" +
      "      + crispImage.eval(uv + float2(0.0, r)).rgb + crispImage.eval(uv - float2(0.0, r)).rgb) * half(0.16);\n" +
      "  return c;\n" +
      "}\n" +
      "half4 main(float2 p) {\n" +
      "  float2 center = rectStart + rectSize * 0.5;\n" +
      "  float2 rel = p - center;\n" +
      "  float2 halfSize = rectSize * 0.5;\n" +
      "  float2 q = abs(rel) - (halfSize - corner);\n" +
      "  float2 outside = max(q, 0.0);\n" +
      "  float outLen = length(outside);\n" +
      "  float sd = outLen + min(max(q.x, q.y), 0.0) - corner;\n" +
      "  float2 grad = outLen > 0.001 ? outside / outLen : (q.x > q.y ? float2(1.0, 0.0) : float2(0.0, 1.0));\n" +
      "  float2 normal = sign(rel) * grad;\n" +
      "  float motion = clamp(max(flowLevel, dragLevel), 0.0, 1.0);\n" +
      "  float refractH = (9.5 + 3.0 * dragLevel + 1.5 * flowLevel) * densityPx;\n" +
      "  float refractAmt = (11.0 + 10.5 * dragLevel + 3.0 * flowLevel) * densityPx;\n" +
      "  float rim = clamp(1.0 - (-sd) / max(refractH, 1.0), 0.0, 1.0);\n" +
      "  float d = circleMap(rim) * refractAmt;\n" +
      "  float2 radial = rel / max(length(rel), 1.0);\n" +
      "  float2 refractDir = normalize(mix(normal, radial, 0.20));\n" +
      "  float zoom = 0.016 + 0.092 * dragLevel + 0.018 * flowLevel;\n" +
      "  float2 lensPos = p - rel * (zoom * (1.0 - rim * 0.5));\n" +
      "  float disp = (0.04 + 0.11 * dragLevel + 0.04 * flowLevel) * rim;\n" +
      "  float2 posR = lensPos - refractDir * (d * (1.0 - disp));\n" +
      "  float2 posG = lensPos - refractDir * d;\n" +
      "  float2 posB = lensPos - refractDir * (d * (1.0 + disp));\n" +
      "  float bgBlur = mix(1.4, 0.45, dragLevel * 0.7 + rim * 0.3);\n" +
      "  half3 bg = half3(\n" +
      "    sampleSoftBg((posR + sampleInfo.x) / sampleInfo.y, bgBlur).r,\n" +
      "    sampleSoftBg((posG + sampleInfo.x) / sampleInfo.y, bgBlur).g,\n" +
      "    sampleSoftBg((posB + sampleInfo.x) / sampleInfo.y, bgBlur).b\n" +
      "  );\n" +
      "  half luma = dot(bg, half3(0.299, 0.587, 0.114));\n" +
      "  bg = mix(half3(luma), bg, half(1.08));\n" +
      "  if (darkMode > 0.5) {\n" +
      "    bg = mix(bg, half3(1.0, 1.0, 1.0), half(mix(0.08, 0.035, dragLevel)));\n" +
      "  } else {\n" +
      "    half3 pillTint = mix(half3(0.958, 0.964, 0.974), half3(0.992, 0.996, 1.0), half(dragLevel));\n" +
      "    bg = mix(bg, pillTint, half(mix(0.22, 0.07, dragLevel)));\n" +
      "  }\n" +
      "  half4 fgR = fgImage.eval(posR);\n" +
      "  half4 fgG = fgImage.eval(posG);\n" +
      "  half4 fgB = fgImage.eval(posB);\n" +
      "  half3 rgb = half3(\n" +
      "    bg.r * (half(1.0) - fgR.a) + fgR.r,\n" +
      "    bg.g * (half(1.0) - fgG.a) + fgG.g,\n" +
      "    bg.b * (half(1.0) - fgB.a) + fgB.b\n" +
      "  );\n" +
      "  float edgePx = -sd;\n" +
      "  float strokeMask = 1.0 - smoothstep(0.0, (1.1 + 0.30 * dragLevel) * densityPx, edgePx);\n" +
      "  float2 lightDir = normalize(float2(-0.7071, -0.7071));\n" +
      "  float dirLight = pow(abs(dot(normal, lightDir)), 1.35);\n" +
      "  float innerGlow = (1.0 - smoothstep(0.0, 4.5 * densityPx, edgePx)) * (0.045 + 0.03 * motion);\n" +
      "  half hiAlpha = half(strokeMask * (0.14 + dirLight * (0.48 + 0.18 * dragLevel)) + innerGlow);\n" +
      "  if (darkMode > 0.5) {\n" +
      "    rgb = min(rgb + half3(hiAlpha * half(0.55)), half3(1.0));\n" +
      "  } else {\n" +
      "    rgb = min(rgb + half3(hiAlpha * half(0.85)), half3(1.0));\n" +
      "  }\n" +
      "  return half4(clamp(rgb, half3(0.0), half3(1.0)), 1.0);\n" +
      "}\n";
    private final RuntimeShader shader = new RuntimeShader(SOURCE);
    private Bitmap boundBackdrop;
    private Bitmap boundForeground;

    DropletShader(Bitmap bg, Bitmap fg) {
      refreshBackdrop(bg);
      refreshForeground(fg);
    }

    boolean hasBackdrop(Bitmap bg) { return boundBackdrop == bg; }
    boolean hasForeground(Bitmap fg) { return boundForeground == fg; }

    void refreshBackdrop(Bitmap bg) {
      if (bg == null) return;
      boundBackdrop = bg;
      BitmapShader bitmapShader = new BitmapShader(bg, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
      bitmapShader.setFilterMode(BitmapShader.FILTER_MODE_LINEAR);
      shader.setInputShader("crispImage", bitmapShader);
    }

    void refreshForeground(Bitmap fg) {
      if (fg == null) return;
      boundForeground = fg;
      BitmapShader fgShader = new BitmapShader(fg, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
      fgShader.setFilterMode(BitmapShader.FILTER_MODE_LINEAR);
      shader.setInputShader("fgImage", fgShader);
    }

    void draw(Canvas canvas, Paint paint, RectF rect, float pad, float scale, float corner, float flow, float drag,
        float density, boolean dark, Path shape) {
      shader.setFloatUniform("rectStart", rect.left, rect.top);
      shader.setFloatUniform("rectSize", rect.width(), rect.height());
      shader.setFloatUniform("sampleInfo", pad, scale);
      shader.setFloatUniform("corner", corner);
      shader.setFloatUniform("flowLevel", flow);
      shader.setFloatUniform("dragLevel", drag);
      shader.setFloatUniform("densityPx", density);
      shader.setFloatUniform("darkMode", dark ? 1 : 0);
      paint.setShader(shader);
      paint.setColor(Color.WHITE);
      if (shape == null) canvas.drawRect(rect, paint);
      else canvas.drawPath(shape, paint);
      paint.setShader(null);
    }
  }

  private boolean drawShaderLens(Canvas canvas, RectF rect, float corner, boolean isDock, Bitmap backdrop) {
    if (!glassEnabled || Build.VERSION.SDK_INT < 33 || shaderUnavailable || !canvas.isHardwareAccelerated()
        || backdrop == null) return false;
    try {
      float density = getResources().getDisplayMetrics().density;
      if (lensShader == null) {
        lensShader = new LensShader(backdrop);
      } else if (!lensShader.hasBackdrop(backdrop)) {
        lensShader.refreshShader(backdrop);
      }
      float refractionHeight = 12.0f * density;
      float refractionAmount = (isDock ? 24.0f : 22.0f) * density;
      float scaledBlur = Math.max(1.2f, Math.min(3.8f, blur / SCALE * (isDock ? 0.35f : 0.31f)));
      float dispStrength = isDock ? 0.12f : 0.10f;
      lensShader.draw(
        canvas, paint, rect, backdropPad, SCALE, corner,
        refractionHeight, refractionAmount, scaledBlur, dispStrength,
        touchX, touchY, isDock ? 0f : touchLight, Math.max(getHeight() * 1.5f, 1f), density, dark, isDock
      );
      return true;
    } catch (RuntimeException error) {
      shaderUnavailable = true;
      lensShader = null;
      Log.w("QGlassView", "Lens shader unavailable; using mesh lens", error);
      return false;
    }
  }

  @TargetApi(33)
  private static final class LensShader {
    private static final String SOURCE =
      "uniform shader crispImage;\n" +
      "uniform float2 rectStart;\n" +
      "uniform float2 rectSize;\n" +
      "uniform float2 sampleInfo;\n" +
      "uniform float2 touchPoint;\n" +
      "uniform float corner;\n" +
      "uniform float refractionHeight;\n" +
      "uniform float refractionAmount;\n" +
      "uniform float blurPx;\n" +
      "uniform float dispStrength;\n" +
      "uniform float touchStrength;\n" +
      "uniform float touchRadius;\n" +
      "uniform float densityPx;\n" +
      "uniform float darkMode;\n" +
      "uniform float dockMode;\n" +
      "float circleMap(float x) {\n" +
      "  float c = clamp(x, 0.0, 1.0);\n" +
      "  return 1.0 - sqrt(max(0.0, 1.0 - c * c));\n" +
      "}\n" +
      "half3 sampleSmoothBlur(float2 uv, float r) {\n" +
      "  if (r <= 0.15) return crispImage.eval(uv).rgb;\n" +
      "  float r1 = r * 0.50;\n" +
      "  float d = r * 0.70710678;\n" +
      "  half3 c = crispImage.eval(uv).rgb * half(0.20);\n" +
      "  c += (crispImage.eval(uv + float2(r1, 0.0)).rgb + crispImage.eval(uv - float2(r1, 0.0)).rgb\n" +
      "      + crispImage.eval(uv + float2(0.0, r1)).rgb + crispImage.eval(uv - float2(0.0, r1)).rgb) * half(0.10);\n" +
      "  c += (crispImage.eval(uv + float2(r, 0.0)).rgb + crispImage.eval(uv - float2(r, 0.0)).rgb\n" +
      "      + crispImage.eval(uv + float2(0.0, r)).rgb + crispImage.eval(uv - float2(0.0, r)).rgb) * half(0.05);\n" +
      "  c += (crispImage.eval(uv + float2(d, d)).rgb + crispImage.eval(uv + float2(-d, d)).rgb\n" +
      "      + crispImage.eval(uv + float2(d, -d)).rgb + crispImage.eval(uv + float2(-d, -d)).rgb) * half(0.05);\n" +
      "  return c;\n" +
      "}\n" +
      "half4 main(float2 p) {\n" +
      "  float2 center = rectStart + rectSize * 0.5;\n" +
      "  float2 relative = p - center;\n" +
      "  float2 q = abs(relative) - (rectSize * 0.5 - corner);\n" +
      "  float2 outside = max(q, 0.0);\n" +
      "  float outLen = length(outside);\n" +
      "  float sd = outLen + min(max(q.x, q.y), 0.0) - corner;\n" +
      "  float2 grad = outLen > 0.001 ? outside / outLen : (q.x > q.y ? float2(1.0, 0.0) : float2(0.0, 1.0));\n" +
      "  float2 normal = sign(relative) * grad;\n" +
      "  float rim = clamp(1.0 - (-sd) / max(refractionHeight, 1.0), 0.0, 1.0);\n" +
      "  float d = circleMap(rim) * refractionAmount;\n" +
      "  float2 radial = relative / max(length(relative), 1.0);\n" +
      "  float2 refractDir = normalize(mix(normal, radial, 0.18));\n" +
      "  float2 touchDelta = p - touchPoint;\n" +
      "  float touchDistance = length(touchDelta);\n" +
      "  float ripple = exp(-touchDistance * touchDistance / max(touchRadius * touchRadius, 1.0)) * touchStrength * refractionAmount * 0.18;\n" +
      "  float2 baseSample = p + touchDelta / max(touchDistance, 1.0) * ripple;\n" +
      "  float activeBlur = blurPx * mix(1.0, 0.42, rim * rim);\n" +
      "  half3 rgb;\n" +
      "  if (rim > 0.01) {\n" +
      "    float disp = rim * dispStrength;\n" +
      "    float2 uvR = (baseSample - refractDir * (d * (1.0 - disp)) + sampleInfo.x) / sampleInfo.y;\n" +
      "    float2 uvG = (baseSample - refractDir * d + sampleInfo.x) / sampleInfo.y;\n" +
      "    float2 uvB = (baseSample - refractDir * (d * (1.0 + disp)) + sampleInfo.x) / sampleInfo.y;\n" +
      "    rgb = half3(\n" +
      "      sampleSmoothBlur(uvR, activeBlur).r,\n" +
      "      sampleSmoothBlur(uvG, activeBlur).g,\n" +
      "      sampleSmoothBlur(uvB, activeBlur).b\n" +
      "    );\n" +
      "  } else {\n" +
      "    rgb = sampleSmoothBlur((baseSample + sampleInfo.x) / sampleInfo.y, blurPx);\n" +
      "  }\n" +
      "  half luma = dot(rgb, half3(0.299, 0.587, 0.114));\n" +
      "  rgb = mix(half3(luma), rgb, half(1.08));\n" +
      "  if (darkMode > 0.5) {\n" +
      "    float tintAlpha = dockMode > 0.5 ? 0.34 : 0.30;\n" +
      "    rgb = mix(rgb * half(0.95), half3(0.095, 0.105, 0.125), half(mix(tintAlpha, tintAlpha * 0.40, rim * rim)));\n" +
      "  } else {\n" +
      "    float tintAlpha = dockMode > 0.5 ? 0.34 : 0.30;\n" +
      "    rgb = mix(rgb, half3(0.994, 0.996, 1.0), half(mix(tintAlpha, tintAlpha * 0.28, rim * rim)));\n" +
      "  }\n" +
      "  float edgePx = -sd;\n" +
      "  float innerShadow = (1.0 - smoothstep(0.0, 4.0 * densityPx, edgePx)) * (darkMode > 0.5 ? 0.05 : 0.042);\n" +
      "  rgb = max(rgb - half3(half(innerShadow)), half3(0.0));\n" +
      "  float strokeMask = 1.0 - smoothstep(0.0, 1.15 * densityPx, edgePx);\n" +
      "  float2 lightDir = normalize(float2(-0.7071, -0.7071));\n" +
      "  float dirLight = pow(abs(dot(normal, lightDir)), 1.35);\n" +
      "  float hi = strokeMask * (0.12 + dirLight * 0.58);\n" +
      "  half hiScale = half(darkMode > 0.5 ? 0.52 : 0.88);\n" +
      "  rgb = min(rgb + half3(half(hi) * hiScale), half3(1.0));\n" +
      "  return half4(clamp(rgb, half3(0.0), half3(1.0)), 1.0);\n" +
      "}\n";
    private final RuntimeShader shader = new RuntimeShader(SOURCE);
    private Bitmap boundBackdrop;

    LensShader(Bitmap crisp) {
      refreshShader(crisp);
    }

    boolean hasBackdrop(Bitmap crisp) {
      return boundBackdrop == crisp;
    }

    void refreshShader(Bitmap crisp) {
      boundBackdrop = crisp;
      BitmapShader bitmapShader = new BitmapShader(crisp, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
      bitmapShader.setFilterMode(BitmapShader.FILTER_MODE_LINEAR);
      shader.setInputShader("crispImage", bitmapShader);
    }

    void draw(Canvas canvas, Paint paint, RectF rect, float pad, float scale, float corner,
      float refractionHeight, float refractionAmount, float blurPx, float dispStrength,
      float touchX, float touchY, float touchStrength, float touchRadius, float density, boolean dark, boolean isDock) {
      shader.setFloatUniform("rectStart", rect.left, rect.top);
      shader.setFloatUniform("rectSize", rect.width(), rect.height());
      shader.setFloatUniform("sampleInfo", pad, scale);
      shader.setFloatUniform("touchPoint", touchX, touchY);
      shader.setFloatUniform("corner", corner);
      shader.setFloatUniform("refractionHeight", refractionHeight);
      shader.setFloatUniform("refractionAmount", refractionAmount);
      shader.setFloatUniform("blurPx", blurPx);
      shader.setFloatUniform("dispStrength", dispStrength);
      shader.setFloatUniform("touchStrength", touchStrength);
      shader.setFloatUniform("touchRadius", touchRadius);
      shader.setFloatUniform("densityPx", density);
      shader.setFloatUniform("darkMode", dark ? 1 : 0);
      shader.setFloatUniform("dockMode", isDock ? 1 : 0);
      paint.setShader(shader);
      paint.setColor(Color.WHITE);
      canvas.drawRect(rect, paint);
      paint.setShader(null);
    }
  }

  @Override public boolean dispatchTouchEvent(MotionEvent event) {
    // 悬浮底栏已有水滴滑行反馈，绝不叠加整条白光闪烁与水波畸变
    if (!selectionEnabled && glassEnabled && motionEnabled) {
      touchX = event.getX();
      touchY = event.getY();
      if (touchAnimator != null) touchAnimator.cancel();
      if (event.getActionMasked() == MotionEvent.ACTION_UP || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
        touchAnimator = ValueAnimator.ofFloat(touchLight, 0);
        touchAnimator.setDuration(240);
        touchAnimator.addUpdateListener(value -> { touchLight = (float) value.getAnimatedValue(); invalidate(); });
        touchAnimator.start();
      } else {
        touchLight = 1;
      }
      invalidate();
    }
    return super.dispatchTouchEvent(event);
  }
}
