const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const native = path.join(__dirname, '../android/app/src/main/java/cn/toside/music/mobile')
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java'
const javac = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac') : 'javac'

function run(name, body) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qmusic-settings-motion-'))
  const file = path.join(directory, name + '.java')
  fs.writeFileSync(file, body)
  const result = spawnSync(java, [file], { encoding: 'utf8', timeout: 30000 })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  assert.match(result.stdout, /PASS/)
}

test('原生边缘运动：阻尼有界、接手不断帧、惯性两端对称并最终归零', () => {
  const physics = fs.readFileSync(path.join(native, 'utils/ElasticScrollPhysics.java'), 'utf8').replace(/^package .*;\s*/m, '')
  run('ElasticProbe', `class ElasticProbe {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) {
      for (float density : new float[]{1, 2, 3.5f}) {
        float limit = 88 * density;
        float previous = 0;
        for (int i = 0; i <= 400; i++) {
          float distance = i * density;
          float offset = ElasticScrollPhysics.offset(distance, limit);
          check(offset >= previous && offset < limit, "drag must be monotonic and bounded");
          check(Math.abs(offset + ElasticScrollPhysics.offset(-distance, limit)) < .001, "both edges must match");
          check(Math.abs(distance - ElasticScrollPhysics.distance(offset, limit)) < .02, "grabbing a spring must keep its current position");
          previous = offset;
        }
        for (float from : new float[]{-60 * density, 0, 60 * density}) {
          for (float input : new float[]{-20000, -1500, 0, 1500, 20000}) {
            float velocity = ElasticScrollPhysics.impactVelocity(input * density, density);
            check(Math.abs(velocity) <= 2400 * density, "fling velocity must be bounded");
            check(ElasticScrollPhysics.settle(from, velocity, 0) == from, "release must not jump");
            check(Math.abs(ElasticScrollPhysics.settle(from, velocity, .6f)) < .1 * density, "spring must settle");
            if (from == 0 && velocity != 0) check(Math.signum(ElasticScrollPhysics.settle(0, velocity, .03f)) == Math.signum(velocity), "fling must move beyond the correct edge");
          }
        }
      }
      System.out.println("PASS: damping, interruption, both impacts and settle");
    }
  }
  ${physics}`)
})

test('原生返回绑定：焦点恢复重新绑定，弹窗/暂停撤销预览，新旧系统各消费一次', () => {
  // 执行真实 Activity 的绑定逻辑；窗口和 RN 事件接收端使用 JVM 替身。
  // 这验证回调生命周期，不替代 Android 系统实际分发手势的真机检查。
  const activity = fs.readFileSync(path.join(native, 'MainActivity.java'), 'utf8')
    .replace(/^package .*;\s*/m, '').replace(/^import .*;\s*/gm, '').replace('public class MainActivity', 'class MainActivity')
  const trim = fs.readFileSync(path.join(native, 'MainApplication.java'), 'utf8').match(/public void onTrimMemory\(int level\)[\s\S]*?\n  \}/)?.[0]
  assert.ok(trim)
  run('BackBindingProbe', `import java.util.*;
  class BackBindingProbe {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) {
      MainActivity activity = new MainActivity();
      activity.onCreate(null); activity.onResume();
      BackView page = new BackView();
      Build.VERSION.SDK_INT = 34;
      activity.setSettingsBackView(page);
      check(activity.platform.registered == 1, "enabled page must register platform callback");
      activity.setSettingsBackView(page);
      check(activity.platform.registered == 1, "render must not re-register callback");
      activity.platform.callback.onBackStarted(new BackEvent(.0f));
      activity.platform.callback.onBackProgressed(new BackEvent(.6f));
      check(page.progress == .6f, "progress must reach native view");
      activity.focus = false; activity.onWindowFocusChanged(false);
      check(activity.platform.callback == null && ReactContext.events.get(ReactContext.events.size()-1).equals("cancel"), "dialog focus must cancel and unregister");
      activity.focus = true; activity.onWindowFocusChanged(true);
      check(activity.platform.registered == 2, "return from dialog must rebind");
      activity.platform.callback.onBackProgressed(new BackEvent(.4f));
      check(page.progress == .4f, "missing start must recover on first progress");
      activity.platform.callback.onBackInvoked();
      check(Collections.frequency(ReactContext.events, "commit") == 1, "one commit only");
      activity.onPause();
      check(activity.platform.callback == null, "paused activity must release callback");
      activity.onResume();
      check(activity.platform.registered == 3, "resume must restore callback");
      activity.clearSettingsBackView(new BackView());
      check(activity.platform.callback != null, "unmount of old view must not disable current view");
      activity.clearSettingsBackView(page);
      check(activity.platform.callback == null, "disabled preference must unregister");
      Build.VERSION.SDK_INT = 33;
      activity.setSettingsBackView(page);
      check(activity.dispatcher.callback.enabled, "older Android must keep normal back");
      activity.dispatcher.callback.handleOnBackPressed();
      check(Collections.frequency(ReactContext.events, "commit") == 2, "normal back must reach JS once");
      MainApplication app = new MainApplication();
      for (int level : new int[]{20, 10, 40}) {
        activity.onTrimMemory(level);
        app.onTrimMemory(level);
        if (level == 20) check(Fresco.cleared == 0 && GlassView.releasedCount == 0, "ordinary app switches must retain image cache");
        if (level == 10) check(Fresco.cleared == 1 && GlassView.releasedCount == 1 && !GlassView.lastForceAll, "low memory must release hidden glass only once");
        if (level == 40) check(Fresco.cleared == 2 && GlassView.releasedCount == 2 && GlassView.lastForceAll, "deep background trim must force release only once");
      }
      System.out.println("PASS: platform focus/resume/disable, trim memory and legacy back");
    }
  }
  interface ComponentCallbacks2 { int TRIM_MEMORY_RUNNING_LOW = 10; int TRIM_MEMORY_RUNNING_CRITICAL = 15; int TRIM_MEMORY_UI_HIDDEN = 20; int TRIM_MEMORY_BACKGROUND = 40; }
  @interface NonNull {} @interface Nullable {} @interface RequiresApi { int value(); }
  class Bundle {}
  class Build { static class VERSION { static int SDK_INT = 34; } }
  class BackEvent { float progress; BackEvent(float p) { progress=p; } float getProgress(){return progress;} int getSwipeEdge(){return 0;} }
  class BackEventCompat extends BackEvent { BackEventCompat(float p){super(p);} }
  interface OnBackAnimationCallback { void onBackStarted(BackEvent e); void onBackProgressed(BackEvent e); void onBackCancelled(); void onBackInvoked(); }
  class OnBackInvokedDispatcher {
    static final int PRIORITY_DEFAULT=0; int registered; OnBackAnimationCallback callback;
    void registerOnBackInvokedCallback(int priority, OnBackAnimationCallback c){callback=c; registered++;}
    void unregisterOnBackInvokedCallback(OnBackAnimationCallback c){if(callback==c)callback=null;}
  }
  abstract class OnBackPressedCallback {
    boolean enabled; OnBackPressedCallback(boolean e){enabled=e;} void setEnabled(boolean e){enabled=e;}
    void handleOnBackStarted(BackEventCompat e){} void handleOnBackProgressed(BackEventCompat e){} void handleOnBackCancelled(){} abstract void handleOnBackPressed();
  }
  class Dispatcher { OnBackPressedCallback callback; void addCallback(Object owner,OnBackPressedCallback c){callback=c;} void onBackPressed(){} }
  class NavigationActivity {
    boolean focus=true; Dispatcher dispatcher=new Dispatcher(); OnBackInvokedDispatcher platform=new OnBackInvokedDispatcher();
    protected void onCreate(Bundle b){} protected void onResume(){} protected void onPause(){} public void onWindowFocusChanged(boolean focus){} public void onTrimMemory(int level){}
    boolean hasWindowFocus(){return focus;} Dispatcher getOnBackPressedDispatcher(){return dispatcher;}
    OnBackInvokedDispatcher getOnBackInvokedDispatcher(){return platform;} Object getApplication(){return new MainApplication();}
  }
  class BackView { float progress; void dispatchProgress(float p){progress=p;} }
  class GestureBarColor { static void installEdgeToEdge(Object activity){} static void refresh(Object activity){} static void forceRefresh(Object activity){} }
  class GlassView { static int releasedCount = 0; static boolean lastForceAll = false; static void releaseBackgroundMemory(boolean forceAll){ releasedCount++; lastForceAll = forceAll; } }
  class MotionTrace { static void log(String message){} }
  class Looper { static Looper getMainLooper(){return new Looper();} }
  class Handler { Handler(Looper l){} void post(Runnable work){work.run();} }
  class Fresco { static int cleared; static boolean hasBeenInitialized(){return true;} static Fresco getImagePipeline(){return new Fresco();} void clearMemoryCaches(){cleared++;} }
  class Application { public void onTrimMemory(int level){} }
  class MainApplication extends Application { MainApplication getReactNativeHost(){return this;} MainApplication getReactInstanceManager(){return this;} ReactContext getCurrentReactContext(){return new ReactContext();} ${trim} }
  class WritableMap { String phase; void putString(String k,String v){phase=v;} void putDouble(String k,double v){} void putInt(String k,int v){} }
  class Arguments { static WritableMap createMap(){return new WritableMap();} }
  class DeviceEventManagerModule { interface RCTDeviceEventEmitter { void emit(String name,WritableMap event); } }
  class ReactContext {
    static List<String> events=new ArrayList<>(); boolean hasActiveCatalystInstance(){return true;}
    <T> T getJSModule(Class<T> c){return c.cast((DeviceEventManagerModule.RCTDeviceEventEmitter)(name,event)->events.add(event.phase));}
  }
  ${activity}`)
})

test('液态玻璃采样预算：局部裁剪绘制、API33+双线性过滤免主线程模糊、悬浮导航拖动复用位图容量，且全链路耗时退避准确', () => {
  const glassSource = fs.readFileSync(path.join(native, 'utils/GlassView.java'), 'utf8')
  assert.match(glassSource, /canvas\.clipRect\(uLeft,\s*uTop,\s*uRight,\s*uBottom\)/, 'root.draw must clip to active glass union band')
  assert.match(glassSource, /if\s*\(canUseGpuShader\(\)\)\s*\{[\s\S]*?else\s*\{\s*runCpuSoftBlur\(\);/, 'API 33+ GPU shader path must bypass CPU getPixels/blurPass')
  assert.match(glassSource, /bitmapShader\.setFilterMode\(BitmapShader\.FILTER_MODE_LINEAR\)/, 'RuntimeShader BitmapShader input must enable FILTER_MODE_LINEAR')
  assert.match(glassSource, /sharedFrameWorkNs\s*\+=\s*Math\.max\(0L,\s*SystemClock\.elapsedRealtimeNanos\(\)\s*-\s*localStartNs\)/, 'frame work budget must include post-capture slice/blur work')

  const intervalMethod = glassSource.match(/static long computeAdaptiveIntervalMs\([\s\S]*?\n  \}/)?.[0]
  const offsetMethod = glassSource.match(/static int computeBandSliceOffset\([\s\S]*?\n  \}/)?.[0]
  const clampSliceMethod = glassSource.match(/static boolean computeClampedSliceRects\([\s\S]*?\n  \}/)?.[0]
  const reallocMethod = glassSource.match(/static boolean needsSharedBitmapRealloc\([\s\S]*?\n  \}/)?.[0]
  const capMethod = glassSource.match(/static int nextSharedBitmapCapacity\([\s\S]*?\n  \}/)?.[0]
  assert.ok(intervalMethod && offsetMethod && clampSliceMethod && reallocMethod && capMethod, 'GlassView budget, slice clamp, and capacity helpers must exist')

  run('GlassBudgetProbe', `class GlassBudgetProbe {
    static class Rect {
      int left, top, right, bottom;
      void set(int l, int t, int r, int b) { left = l; top = t; right = r; bottom = b; }
      void setEmpty() { left = top = right = bottom = 0; }
      int width() { return right - left; }
      int height() { return bottom - top; }
    }
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    ${intervalMethod}
    ${offsetMethod}
    ${clampSliceMethod}
    ${reallocMethod}
    ${capMethod}
    public static void main(String[] args) {
      check(computeAdaptiveIntervalMs(0L) == 16L, "zero cost keeps 60fps 16ms floor");
      check(computeAdaptiveIntervalMs(1_800_000L) == 16L, "1.8ms total UI work keeps 16ms (60fps)");
      check(computeAdaptiveIntervalMs(4_000_000L) == 16L, "4.0ms boundary keeps 16ms (60fps)");
      check(computeAdaptiveIntervalMs(6_500_000L) == 26L, "6.5ms capture+blur backs off to 26ms");
      check(computeAdaptiveIntervalMs(22_000_000L) == 64L, "heavy CPU work caps at 64ms");
      int playerOffset = computeBandSliceOffset(1960, 0, 48, 1912, 3.2f);
      int navOffset = computeBandSliceOffset(2152, 0, 48, 1912, 3.2f);
      check(playerOffset == 0, "top view in union band starts at bitmap y=0");
      check(navOffset == 60, "bottom nav maps to exact scaled offset inside union band");

      // 模拟贴底/贴边时共享位图复用更大容量 (338x750)，但当帧实际只绘制了 (338x84)：
      // 底栏 pad 向下越出屏幕 15 行 (sliceH=99 > drawnH=84)，必须限制读取 [0..84) 防止读到旧帧缓存，且不拉伸目标图像
      Rect src = new Rect(), dst = new Rect();
      check(computeClampedSliceRects(0, 0, 320, 99, 338, 84, src, dst), "bottom-edge slice must stay valid");
      check(src.top == 0 && src.bottom == 84, "bottom overhang must not read stale rows past drawnH=84");
      check(dst.top == 0 && dst.bottom == 84 && dst.height() == src.height(), "bottom overhang must keep 1:1 scale");

      // 模拟贴顶/贴左时 srcLeft=-8, srcTop=-15：读取从 (0,0) 开始，且目标切片保留 (+8, +15) 偏移不移位
      check(computeClampedSliceRects(-8, -15, 100, 99, 338, 200, src, dst), "top-left overhang slice must stay valid");
      check(src.left == 0 && src.top == 0 && src.right == 92 && src.bottom == 84, "negative src must clamp to 0");
      check(dst.left == 8 && dst.top == 15 && dst.width() == src.width() && dst.height() == src.height(), "dst must preserve (+8, +15) offset and 1:1 size");

      // 模拟底栏播放条固定在底部 (y=1960..2280)、悬浮导航从 y=1600 连续向上拖动 30 次（每次 10px）再向下拖回 30 次
      int maxRw = (int) Math.ceil(1080 / 3.2f);
      int maxRh = (int) Math.ceil(2400 / 3.2f);
      int curW = 0, curH = 0, allocs = 0;
      // 静止首帧
      int initRw = maxRw;
      int initRh = (int) Math.ceil((2280 - 1600) / 3.2f);
      if (curW == 0 || needsSharedBitmapRealloc(curW, curH, initRw, initRh)) {
        curW = nextSharedBitmapCapacity(curW, initRw, maxRw);
        curH = nextSharedBitmapCapacity(curH, initRh, maxRh);
        allocs++;
      }
      check(allocs == 1, "stationary initial frame allocates 1 bitmap");
      int dragAllocs = 0;
      for (int step = 1; step <= 30; step++) {
        int floatingTop = 1600 - step * 10;
        int rh = (int) Math.ceil((2280 - floatingTop) / 3.2f);
        if (needsSharedBitmapRealloc(curW, curH, maxRw, rh)) {
          curW = nextSharedBitmapCapacity(curW, maxRw, maxRw);
          curH = nextSharedBitmapCapacity(curH, rh, maxRh);
          dragAllocs++;
        }
      }
      for (int step = 29; step >= 0; step--) {
        int floatingTop = 1600 - step * 10;
        int rh = (int) Math.ceil((2280 - floatingTop) / 3.2f);
        if (needsSharedBitmapRealloc(curW, curH, maxRw, rh)) {
          curW = nextSharedBitmapCapacity(curW, maxRw, maxRw);
          curH = nextSharedBitmapCapacity(curH, rh, maxRh);
          dragAllocs++;
        }
      }
      check(dragAllocs <= 1, "60 steps of up/down floating nav dragging must allocate at most 1 growth bitmap, got " + dragAllocs);
      System.out.println("PASS: clipped union band offsets, capacity reuse, and full UI-thread frame budget");
    }
  }`)
})

test('液态玻璃切页防闪烁：三缓冲隔离 120Hz GPU 竞态、draw 零递归、零白闪、单调滑行、静止零自激、双玻璃第 0 帧同步', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qmusic-glass-flicker-'))
  const stubsDir = path.join(dir, 'stubs')
  const outDir = path.join(dir, 'out')
  fs.mkdirSync(outDir, { recursive: true })
  const writeStub = (rel, content) => {
    const file = path.join(stubsDir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }

  writeStub('android/annotation/TargetApi.java', 'package android.annotation; public @interface TargetApi { int value(); }')
  writeStub('android/content/Context.java', 'package android.content; import android.content.res.Resources; public class Context { public Resources getResources() { return new Resources(); } }')
  writeStub('android/content/res/Resources.java', 'package android.content.res; import android.util.DisplayMetrics; public class Resources { public DisplayMetrics getDisplayMetrics() { return new DisplayMetrics(); } }')
  writeStub('android/util/DisplayMetrics.java', 'package android.util; public class DisplayMetrics { public float density = 3f; }')
  writeStub('android/util/Log.java', 'package android.util; public class Log { public static int w(String t, String m, Throwable e) { throw new RuntimeException("Unexpected GlassView warning: " + m, e); } }')
  writeStub('android/os/Build.java', 'package android.os; public class Build { public static class VERSION { public static int SDK_INT = 34; } }')
  writeStub('android/os/SystemClock.java', 'package android.os; public class SystemClock { public static long nowMs = 1000L; public static long nowNs = 1_000_000_000L; public static long uptimeMillis() { return nowMs; } public static long elapsedRealtimeNanos() { nowNs += 200_000L; return nowNs; } }')
  writeStub('android/view/animation/TimeInterpolator.java', 'package android.view.animation; public interface TimeInterpolator { float getInterpolation(float input); }')
  writeStub('android/view/animation/Interpolator.java', 'package android.view.animation; public interface Interpolator extends TimeInterpolator {}')
  writeStub('android/view/animation/LinearInterpolator.java', 'package android.view.animation; public class LinearInterpolator implements Interpolator { public float getInterpolation(float i) { return i; } }')
  writeStub('android/animation/ValueAnimator.java', `package android.animation;
import android.view.animation.TimeInterpolator;
import java.util.*;
public class ValueAnimator {
  public interface AnimatorUpdateListener { void onAnimationUpdate(ValueAnimator a); }
  public static ValueAnimator lastStarted;
  private float startV, endV, currentV;
  private TimeInterpolator interpolator;
  private final List<AnimatorUpdateListener> listeners = new ArrayList<>();
  public long durationMs;
  public boolean running, cancelled;
  public static ValueAnimator ofFloat(float... v) { ValueAnimator a = new ValueAnimator(); a.startV = v.length > 0 ? v[0] : 0f; a.endV = v.length > 1 ? v[v.length - 1] : a.startV; a.currentV = a.startV; return a; }
  public void setDuration(long d) { durationMs = d; }
  public void setInterpolator(TimeInterpolator i) { interpolator = i; }
  public void addUpdateListener(AnimatorUpdateListener l) { listeners.add(l); }
  public void start() { running = true; cancelled = false; lastStarted = this; }
  public void cancel() { running = false; cancelled = true; }
  public Object getAnimatedValue() { return currentV; }
  public void stepFraction(float raw) {
    if (!running || cancelled) return;
    float f = interpolator != null ? interpolator.getInterpolation(raw) : raw;
    currentV = startV + (endV - startV) * f;
    for (AnimatorUpdateListener l : new ArrayList<>(listeners)) l.onAnimationUpdate(this);
    if (raw >= 1f) running = false;
  }
}`)
  writeStub('android/graphics/Bitmap.java', `package android.graphics;
import java.util.*;
public class Bitmap {
  public enum Config { ARGB_8888 }
  public static final Set<Bitmap> inFlightGpuBitmaps = Collections.newSetFromMap(new IdentityHashMap<>());
  public static int gpuRaceViolations = 0;
  public final int width, height;
  public int fillColor;
  private Bitmap(int w, int h) { width = w; height = h; }
  public static Bitmap createBitmap(int w, int h, Config c) { return new Bitmap(w, h); }
  public int getWidth() { return width; }
  public int getHeight() { return height; }
  public int getPixel(int x, int y) { return fillColor; }
  public void checkNotInFlight(String op) { if (inFlightGpuBitmaps.contains(this)) { gpuRaceViolations++; throw new AssertionError("GPU RACE: " + op); } }
  public void eraseColor(int c) { checkNotInFlight("eraseColor"); fillColor = c; }
  public void getPixels(int[] p, int o, int s, int x, int y, int w, int h) { Arrays.fill(p, fillColor); }
  public void setPixels(int[] p, int o, int s, int x, int y, int w, int h) { checkNotInFlight("setPixels"); if (p.length > 0) fillColor = p[0]; }
}`)
  writeStub('android/graphics/Shader.java', 'package android.graphics; public class Shader { public enum TileMode { CLAMP } }')
  writeStub('android/graphics/BitmapShader.java', 'package android.graphics; public class BitmapShader extends Shader { public static final int FILTER_MODE_LINEAR = 2; public final Bitmap bitmap; public BitmapShader(Bitmap b, TileMode x, TileMode y) { bitmap = b; } public void setFilterMode(int m) {} }')
  writeStub('android/graphics/LinearGradient.java', 'package android.graphics; public class LinearGradient extends Shader { public LinearGradient(float x0, float y0, float x1, float y1, int[] c, float[] p, TileMode t) {} }')
  writeStub('android/graphics/RadialGradient.java', 'package android.graphics; public class RadialGradient extends Shader { public static int createdCount = 0; public RadialGradient(float x, float y, float r, int[] c, float[] p, TileMode t) { createdCount++; } }')
  writeStub('android/graphics/RuntimeShader.java', `package android.graphics;
import java.util.*;
public class RuntimeShader extends Shader {
  public final String source;
  public final Map<String, Bitmap> boundBitmaps = new HashMap<>();
  public final Map<String, float[]> uniforms = new HashMap<>();
  public RuntimeShader(String s) { source = s; }
  public void setInputShader(String n, Shader s) { if (s instanceof BitmapShader) boundBitmaps.put(n, ((BitmapShader) s).bitmap); }
  public void setFloatUniform(String n, float... v) { uniforms.put(n, v.clone()); }
}`)
  writeStub('android/graphics/Color.java', 'package android.graphics; public class Color { public static final int WHITE = 0xffffffff, TRANSPARENT = 0; public static int rgb(int r, int g, int b) { return 0xff000000 | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255); } public static int argb(int a, int r, int g, int b) { return ((a & 255) << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255); } }')
  writeStub('android/graphics/Paint.java', 'package android.graphics; public class Paint { public static final int ANTI_ALIAS_FLAG = 1, FILTER_BITMAP_FLAG = 2; public enum Style { FILL, STROKE } public Shader shader; public Paint(int f) {} public void setShader(Shader s) { shader = s; } public void setStyle(Style s) {} public void setColor(int c) {} public void setStrokeWidth(float w) {} public void setAlpha(int a) {} }')
  writeStub('android/graphics/Path.java', 'package android.graphics; public class Path { public enum Direction { CW } public void reset() {} public void addRoundRect(RectF r, float rx, float ry, Direction d) {} }')
  writeStub('android/graphics/Outline.java', 'package android.graphics; public class Outline { public void setRoundRect(int l, int t, int r, int b, float rad) {} }')
  writeStub('android/graphics/Rect.java', 'package android.graphics; public class Rect { public int left, top, right, bottom; public void set(int l, int t, int r, int b) { left = l; top = t; right = r; bottom = b; } public void setEmpty() { left = top = right = bottom = 0; } }')
  writeStub('android/graphics/RectF.java', 'package android.graphics; public class RectF { public float left, top, right, bottom; public RectF() {} public RectF(RectF o) { set(o); } public RectF(float l, float t, float r, float b) { set(l, t, r, b); } public void set(float l, float t, float r, float b) { left = l; top = t; right = r; bottom = b; } public void set(RectF o) { left = o.left; top = o.top; right = o.right; bottom = o.bottom; } public void inset(float dx, float dy) { left += dx; top += dy; right -= dx; bottom -= dy; } public void offset(float dx, float dy) { left += dx; top += dy; right += dx; bottom += dy; } public float width() { return right - left; } public float height() { return bottom - top; } public float centerX() { return (left + right) * 0.5f; } public float centerY() { return (top + bottom) * 0.5f; } public boolean isEmpty() { return left >= right || top >= bottom; } }')
  writeStub('android/graphics/Canvas.java', `package android.graphics;
import java.util.*;
public class Canvas {
  public final Bitmap target;
  public final boolean hardware;
  public final List<float[]> recordedDropletRects = new ArrayList<>();
  public final List<Float> recordedDropletFlows = new ArrayList<>();
  public final List<Float> recordedDropletDrags = new ArrayList<>();
  public final List<Float> recordedLensTouch = new ArrayList<>();
  public final Set<Bitmap> sampledBitmapsThisDraw = Collections.newSetFromMap(new IdentityHashMap<>());
  public Canvas() { target = null; hardware = true; }
  public Canvas(Bitmap b) { target = b; hardware = false; }
  public boolean isHardwareAccelerated() { return hardware; }
  public int save() { return 0; }
  public void restoreToCount(int c) {}
  public void clipPath(Path p) {}
  public void clipRect(int l, int t, int r, int b) {}
  public void drawColor(int c) { if (target != null) { target.checkNotInFlight("drawColor"); target.fillColor = c; } }
  public void scale(float x, float y) {}
  public void translate(float x, float y) {}
  public void drawBitmap(Bitmap b, Rect s, Rect d, Paint p) { if (target != null) { target.checkNotInFlight("drawBitmap"); target.fillColor = b != null ? b.fillColor : 0; } }
  public void drawBitmap(Bitmap b, Rect s, RectF d, Paint p) {}
  public void drawBitmapMesh(Bitmap b, int mw, int mh, float[] v, int vo, int[] c, int co, Paint p) {}
  private void recordPaint(Paint p) {
    if (p != null && p.shader instanceof RuntimeShader) {
      RuntimeShader rs = (RuntimeShader) p.shader;
      sampledBitmapsThisDraw.addAll(rs.boundBitmaps.values());
      if (rs.source.contains("fgImage")) {
        float[] st = rs.uniforms.get("rectStart"), sz = rs.uniforms.get("rectSize");
        if (st != null && sz != null) recordedDropletRects.add(new float[]{st[0], st[1], sz[0], sz[1]});
        float[] fl = rs.uniforms.get("flowLevel");
        if (fl != null) recordedDropletFlows.add(fl[0]);
        float[] dr = rs.uniforms.get("dragLevel");
        if (dr != null) recordedDropletDrags.add(dr[0]);
      } else if (rs.source.contains("touchStrength")) {
        float[] ts = rs.uniforms.get("touchStrength");
        if (ts != null) recordedLensTouch.add(ts[0]);
      }
    }
  }
  public void drawRect(RectF r, Paint p) { recordPaint(p); }
  public void drawRect(float l, float t, float r, float b, Paint p) { recordPaint(p); }
  public void drawRoundRect(RectF r, float rx, float ry, Paint p) { recordPaint(p); }
  public void drawPath(Path path, Paint p) { recordPaint(p); }
}`)
  writeStub('android/view/MotionEvent.java', 'package android.view; public class MotionEvent { public static final int ACTION_DOWN = 0, ACTION_UP = 1, ACTION_CANCEL = 3; private final int a; private final float x, y; public MotionEvent(int a, float x, float y) { this.a = a; this.x = x; this.y = y; } public float getX() { return x; } public float getY() { return y; } public int getActionMasked() { return a; } }')
  writeStub('android/view/ViewParent.java', 'package android.view; public interface ViewParent {}')
  writeStub('android/view/ViewOutlineProvider.java', 'package android.view; import android.graphics.Outline; public abstract class ViewOutlineProvider { public abstract void getOutline(View v, Outline o); }')
  writeStub('android/view/ViewTreeObserver.java', 'package android.view; public class ViewTreeObserver { public interface OnPreDrawListener { boolean onPreDraw(); } public void addOnPreDrawListener(OnPreDrawListener l) {} public void removeOnPreDrawListener(OnPreDrawListener l) {} public boolean isAlive() { return true; } }')
  writeStub('android/view/View.java', `package android.view;
import android.content.Context; import android.content.res.Resources; import android.graphics.*;
public class View {
  public static final int VISIBLE = 0, GONE = 8;
  public int width, height, screenX, screenY, invalidateCount, softwareDispatchDrawInsideHardwareDraw, rootDrawCount;
  public int windowVisibility = VISIBLE;
  public int rootDrawColor = 0xff224488, fgDrawColor = 0xffdd5522;
  public float x, y, scaleX = 1f, scaleY = 1f;
  public boolean insideHardwareDraw;
  public View rootViewRef;
  private final ViewTreeObserver vto = new ViewTreeObserver();
  private final Resources res = new Resources();
  public View(Context c) {}
  public Resources getResources() { return res; }
  public void setElevation(float e) {}
  public void setOutlineProvider(ViewOutlineProvider p) {}
  public void invalidateOutline() {}
  public void invalidate() { invalidateCount++; }
  public int getWidth() { return width; }
  public int getHeight() { return height; }
  public float getX() { return x; }
  public float getY() { return y; }
  public float getScaleX() { return scaleX; }
  public float getScaleY() { return scaleY; }
  public boolean isAttachedToWindow() { return true; }
  public boolean isShown() { return windowVisibility == VISIBLE; }
  public boolean isHardwareAccelerated() { return true; }
  public int getWindowVisibility() { return windowVisibility; }
  public View getRootView() { return rootViewRef != null ? rootViewRef : this; }
  public ViewTreeObserver getViewTreeObserver() { return vto; }
  public void getLocationOnScreen(int[] l) { l[0] = screenX; l[1] = screenY; }
  public void draw(Canvas c) { if (rootViewRef == null) { rootDrawCount++; c.drawColor(rootDrawColor); } }
  protected void dispatchDraw(Canvas c) { if (!c.isHardwareAccelerated()) { if (insideHardwareDraw) softwareDispatchDrawInsideHardwareDraw++; c.drawColor(fgDrawColor); } }
  public boolean dispatchTouchEvent(MotionEvent e) { return true; }
  protected void onSizeChanged(int w, int h, int ow, int oh) {}
  protected void onLayout(boolean changed, int l, int t, int r, int b) {}
  public void onDescendantInvalidated(View c, View t) {}
  public ViewParent invalidateChildInParent(int[] l, Rect d) { return null; }
  protected void onWindowVisibilityChanged(int visibility) {}
  protected void onAttachedToWindow() {}
  protected void onDetachedFromWindow() {}
  public void triggerWindowVisibility(int v) { windowVisibility = v; onWindowVisibilityChanged(v); }
  public void triggerAttach() { onAttachedToWindow(); }
  public void triggerDetach() { onDetachedFromWindow(); }
  public void triggerSize(int w, int h) { int ow = width, oh = height; width = w; height = h; onSizeChanged(w, h, ow, oh); }
}`)
  writeStub('com/facebook/react/views/view/ReactViewGroup.java', 'package com.facebook.react.views.view; import android.content.Context; import android.view.View; public class ReactViewGroup extends View { public ReactViewGroup(Context c) { super(c); } }')
  writeStub('com/facebook/react/views/view/ReactViewManager.java', 'package com.facebook.react.views.view; import com.facebook.react.uimanager.ThemedReactContext; public abstract class ReactViewManager { public abstract String getName(); public abstract ReactViewGroup createViewInstance(ThemedReactContext context); }')
  writeStub('com/facebook/react/uimanager/ThemedReactContext.java', 'package com.facebook.react.uimanager; import android.content.Context; public class ThemedReactContext extends Context {}')
  writeStub('com/facebook/react/uimanager/PixelUtil.java', 'package com.facebook.react.uimanager; public class PixelUtil { public static float toPixelFromDIP(float v) { return v * 3f; } }')
  writeStub('com/facebook/react/uimanager/annotations/ReactProp.java', 'package com.facebook.react.uimanager.annotations; public @interface ReactProp { String name(); int defaultInt() default 0; boolean defaultBoolean() default false; float defaultFloat() default 0f; }')
  writeStub('com/facebook/react/uimanager/util/ReactFindViewUtil.java', 'package com.facebook.react.uimanager.util; import android.view.View; public class ReactFindViewUtil { public static View marker; public static View findView(View r, String id) { return marker; } }')
  writeStub('cn/toside/music/mobile/utils/GlassFlickerProbe.java', `package cn.toside.music.mobile.utils;
import android.animation.ValueAnimator; import android.graphics.*; import android.os.SystemClock; import android.view.*;
import com.facebook.react.uimanager.ThemedReactContext; import java.util.*;
public class GlassFlickerProbe {
  static final Deque<Set<Bitmap>> gpuPipeline = new ArrayDeque<>();
  static void check(boolean v, String m) { if (!v) throw new AssertionError(m); }
  static Canvas renderFrame(GlassView... views) {
    Canvas last = null;
    Set<Bitmap> frameSet = Collections.newSetFromMap(new IdentityHashMap<>());
    for (GlassView v : views) v.onPreDraw();
    for (GlassView v : views) {
      Canvas c = new Canvas();
      v.insideHardwareDraw = true; v.draw(c); v.insideHardwareDraw = false;
      frameSet.addAll(c.sampledBitmapsThisDraw); last = c;
    }
    gpuPipeline.addLast(frameSet);
    while (gpuPipeline.size() > 2) gpuPipeline.removeFirst();
    Bitmap.inFlightGpuBitmaps.clear();
    for (Set<Bitmap> s : gpuPipeline) Bitmap.inFlightGpuBitmaps.addAll(s);
    return last;
  }
  public static void main(String[] args) {
    ThemedReactContext ctx = new ThemedReactContext();
    GlassViewManager mgr = new GlassViewManager();
    View root = new View(ctx); root.width = 1080; root.height = 2400; root.rootDrawColor = Color.rgb(30, 60, 110);
    GlassView bar = (GlassView) mgr.createViewInstance(ctx);
    bar.rootViewRef = root; bar.screenX = 48; bar.screenY = 1960; bar.triggerSize(984, 180);
    mgr.setGlassSelection(bar, false); mgr.setGlassEnabled(bar, true); bar.triggerAttach();
    GlassView dock = (GlassView) mgr.createViewInstance(ctx);
    dock.rootViewRef = root; dock.screenX = 48; dock.screenY = 2160; dock.triggerSize(984, 186);
    mgr.setGlassSelection(dock, true); mgr.setGlassTabCount(dock, 4); mgr.setGlassActiveIndex(dock, 0);
    mgr.setGlassEnabled(dock, true); mgr.setGlassMotion(dock, true); dock.triggerAttach();

    Canvas c0 = renderFrame(bar, dock);
    float[] restRect = c0.recordedDropletRects.get(0);
    float restW = restRect[2], restH = restRect[3];
    float prevCenterX = restRect[0] + restW * 0.5f;
    RadialGradient.createdCount = 0;
    dock.dispatchTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, 520f, 90f));
    dock.dispatchTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, 520f, 90f));
    SystemClock.nowMs += 16;
    Canvas cTap = renderFrame(bar, dock);
    check(RadialGradient.createdCount == 0 && cTap.recordedLensTouch.get(0) == 0f, "dock tap must never flash touchLight");

    // 验证临界阻尼曲线：起手柔和（10% 时间位移 < 20%，绝不急促闪过去），中段顺滑，末段严格归 1
    check(GlassView.computeLiquidGlideProgress(0.10f) < 0.20f, "glide takeoff must be unhurried, got " + GlassView.computeLiquidGlideProgress(0.10f));
    check(GlassView.computeLiquidGlideProgress(0.30f) > 0.45f && GlassView.computeLiquidGlideProgress(0.30f) < 0.58f, "mid-glide must cruise smoothly");
    check(GlassView.computeLiquidGlideProgress(1.0f) == 1.0f, "glide must settle cleanly to 1");

    root.rootDrawCount = 0; root.rootDrawColor = Color.rgb(40, 145, 90);
    SystemClock.nowMs += 5;
    mgr.setGlassActiveIndex(dock, 2);
    ValueAnimator anim = ValueAnimator.lastStarted;
    check(anim.durationMs >= 370L && anim.durationMs <= 460L, "glide duration must be unhurried 370-460ms, got " + anim.durationMs);
    float maxW = restW, maxH = restH, maxOpticalLift = 0f;
    for (int i = 0; i <= 24; i++) {
      anim.stepFraction(i / 24f);
      if (i % 3 == 1) { dock.onDescendantInvalidated(new View(ctx), new View(ctx)); dock.fgDrawColor = Color.rgb(200, 70 + i * 3, 30); }
      root.rootDrawColor = Color.rgb(40 + i * 2, 145, 90);
      SystemClock.nowMs += 16;
      Canvas cf = renderFrame(bar, dock);
      float[] r = cf.recordedDropletRects.get(0);
      float curCenterX = r[0] + r[2] * 0.5f;
      maxW = Math.max(maxW, r[2]);
      maxH = Math.max(maxH, r[3]);
      maxOpticalLift = Math.max(maxOpticalLift, cf.recordedDropletDrags.get(0));
      check(dock.softwareDispatchDrawInsideHardwareDraw == 0, "zero software dispatchDraw inside draw()");
      check(curCenterX + 0.001f >= prevCenterX, "pill center must glide monotonically without overshoot");
      check(r[1] >= 2.9f && (r[1] + r[3]) <= dock.height - 2.9f, "expanded pill must stay inside dock without vertical edge clipping");
      if (i == 0) check(root.rootDrawCount == 1, "frame 0 must refresh shared backdrop immediately for both views");
      if (i == 24) {
        check(cf.recordedDropletFlows.get(0) == 0f && cf.recordedDropletDrags.get(0) == 0f, "flow and lift must settle cleanly to 0");
        check(Math.abs(r[2] - restW) < 0.5f && Math.abs(r[3] - restH) < 0.5f, "settled pill must return to exact resting dimensions");
      }
      prevCenterX = curCenterX;
    }
    check(maxW >= restW * 1.11f, "gliding liquid droplet must visibly swell horizontally (>=1.11x), got " + (maxW / restW));
    check(maxH >= restH * 1.09f, "gliding liquid droplet must visibly swell vertically (>=1.09x), got " + (maxH / restH));
    check(maxOpticalLift >= 0.80f, "gliding droplet must activate crystal-clear optical lift/magnification, got " + maxOpticalLift);

    // 验证滑行中途改点 Tab 3 时保持浮起微放大不回缩闪跳
    mgr.setGlassActiveIndex(dock, 0);
    ValueAnimator animMid = ValueAnimator.lastStarted;
    animMid.stepFraction(0.35f);
    SystemClock.nowMs += 16;
    renderFrame(bar, dock);
    mgr.setGlassActiveIndex(dock, 3);
    ValueAnimator animRetarget = ValueAnimator.lastStarted;
    animRetarget.stepFraction(0.05f);
    SystemClock.nowMs += 16;
    Canvas cRetarget = renderFrame(bar, dock);
    check(cRetarget.recordedDropletRects.get(0)[3] > restH * 1.05f, "mid-flight retarget must carry lift smoothly without shrink-pop");
    animRetarget.stepFraction(1.0f);
    SystemClock.nowMs += 16;
    renderFrame(bar, dock);

    // 抬手时缩放和位移独立收敛，缩放先到 1 后仍需逐帧跟随 marker，不能跳到目标标签。
    View marker = new View(ctx);
    marker.width = Math.round(restW); marker.height = Math.round(restH); marker.y = restRect[1];
    marker.x = 360f; marker.scaleX = marker.scaleY = 1.12f;
    com.facebook.react.uimanager.util.ReactFindViewUtil.marker = marker;
    mgr.setGlassSelectionMotion(dock, "dragging");
    SystemClock.nowMs += 16; renderFrame(bar, dock);
    mgr.setGlassActiveIndex(dock, 1);
    mgr.setGlassSelectionMotion(dock, "settling");
    root.rootDrawCount = 0;
    for (int i = 0; i < 12; i++) {
      marker.scaleX = marker.scaleY = 1f; marker.x = 360f - i * 7f;
      SystemClock.nowMs += 16;
      float[] r = renderFrame(bar, dock).recordedDropletRects.get(0);
      check(Math.abs(r[0] - marker.x) < .5f, "release must follow finger position even after size settles");
    }
    check(root.rootDrawCount == 0, "the dock and mini-player should reuse the captured background during release");
    mgr.setGlassSelectionMotion(dock, "idle");
    SystemClock.nowMs += 16; renderFrame(bar, dock);
    check(root.rootDrawCount == 1, "the new tab background must refresh once after the release");

    SystemClock.nowMs += 64; renderFrame(bar, dock);
    dock.invalidateCount = 0; bar.invalidateCount = 0;
    for (int i = 0; i < 10; i++) { SystemClock.nowMs += 32; dock.onPreDraw(); bar.onPreDraw(); }
    check(dock.invalidateCount == 0 && bar.invalidateCount == 0, "idle views must not self-invalidate");
    check(Bitmap.gpuRaceViolations == 0, "zero GPU in-flight buffer mutations");
    mgr.setGlassSamplingPaused(dock, true);
    mgr.setGlassSamplingPaused(bar, true);
    root.rootDrawCount = 0;
    for (int i = 0; i < 30; i++) {
      SystemClock.nowMs += 32;
      dock.onPreDraw(); bar.onPreDraw();
    }
    check(root.rootDrawCount == 0, "pushing or popping the detail must not recapture the transitioning screen");
    mgr.setGlassSamplingPaused(dock, false);
    mgr.setGlassSamplingPaused(bar, false);
    renderFrame(bar, dock);
    check(root.rootDrawCount == 1, "returning home must resume one shared capture");
    // 模拟切后台隐藏窗口后，GlassView 释放背景位图且不再采样；回到前台时干净重绘
    dock.triggerWindowVisibility(View.GONE);
    bar.triggerWindowVisibility(View.GONE);
    root.rootDrawCount = 0;
    for (int i = 0; i < 10; i++) { SystemClock.nowMs += 32; dock.onPreDraw(); bar.onPreDraw(); }
    check(root.rootDrawCount == 0, "hidden window must not sample backdrop");
    GlassView.releaseBackgroundMemory(true);
    dock.triggerWindowVisibility(View.VISIBLE);
    bar.triggerWindowVisibility(View.VISIBLE);
    SystemClock.nowMs += 32;
    renderFrame(bar, dock);
    check(root.rootDrawCount == 1, "returning to visible window must cleanly recapture once");
    dock.triggerDetach(); bar.triggerDetach();
    System.out.println("PASS: GlassView LSPosed/Kyant0 liquid spring + swell + triple-buffer anti-flicker verified");
  }
}`)

  const stubFiles = []
  const walk = d => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name)
      if (f.isDirectory()) walk(p)
      else stubFiles.push(p)
    }
  }
  walk(stubsDir)
  const compile = spawnSync(javac, [
    '-encoding', 'UTF-8', '-d', outDir,
    ...stubFiles,
    path.join(native, 'utils/GlassView.java'),
    path.join(native, 'utils/GlassViewManager.java'),
  ], { encoding: 'utf8', timeout: 30000 })
  assert.equal(compile.status, 0, compile.stderr || compile.error?.message)

  const exec = spawnSync(java, ['-cp', outDir, 'cn.toside.music.mobile.utils.GlassFlickerProbe'], { encoding: 'utf8', timeout: 30000 })
  assert.equal(exec.status, 0, exec.stderr || exec.error?.message)
  assert.match(exec.stdout, /PASS/)
})
