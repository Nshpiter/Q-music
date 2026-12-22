package cn.toside.music.mobile.utils;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.uimanager.events.Event;
import com.facebook.react.uimanager.events.EventDispatcher;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/** 气泡和高亮跟随原生触摸，只有跨过字母时才通知歌曲列表。 */
public final class SongIndexViewManager extends SimpleViewManager<SongIndexViewManager.Rail> {
  @Override public String getName() { return "QSongIndex"; }
  @Override protected Rail createViewInstance(ThemedReactContext context) { return new Rail(context); }

  @ReactProp(name = "letters")
  public void setLetters(Rail view, String letters) {
    view.finish(false);
    view.letters = letters == null ? "" : letters;
    view.invalidate();
  }

  @ReactProp(name = "activeIndex", defaultInt = -1)
  public void setActiveIndex(Rail view, int index) {
    if (!view.tracking) view.select(index);
  }

  @ReactProp(name = "letterColor", customType = "Color")
  public void setLetterColor(Rail view, int color) { view.ink = color; view.invalidate(); }
  @ReactProp(name = "accentColor", customType = "Color")
  public void setAccentColor(Rail view, int color) { view.accent = color; view.invalidate(); }
  @ReactProp(name = "contrastColor", customType = "Color")
  public void setContrastColor(Rail view, int color) { view.contrast = color; view.invalidate(); }

  @Override public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
    Map<String, Object> events = super.getExportedCustomDirectEventTypeConstants();
    if (events == null) events = new HashMap<>();
    events.put("topIndexChange", Collections.singletonMap("registrationName", "onIndexChange"));
    return events;
  }

  private static final class IndexEvent extends Event<IndexEvent> {
    final int index;
    final boolean finished;
    IndexEvent(ThemedReactContext context, int tag, int index, boolean finished) {
      super(UIManagerHelper.getSurfaceId(context), tag);
      this.index = index;
      this.finished = finished;
    }
    @Override public boolean canCoalesce() { return !finished; }
    @Override public String getEventName() { return "topIndexChange"; }
    @Override protected WritableMap getEventData() {
      WritableMap data = Arguments.createMap();
      data.putInt("index", index);
      data.putBoolean("finished", finished);
      return data;
    }
  }

  public static final class Rail extends View {
    private final ThemedReactContext context;
    private final float dp;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final View bubble;
    private final int[] location = new int[2];
    private ViewGroup host;
    private String letters = "";
    private int active = -1;
    private int ink, accent, contrast;
    private boolean tracking;

    Rail(ThemedReactContext context) {
      super(context);
      this.context = context;
      dp = getResources().getDisplayMetrics().density;
      paint.setTextAlign(Paint.Align.CENTER);
      paint.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
      bubble = new View(context) {
        @Override protected void onDraw(Canvas canvas) {
          if (active < 0 || active >= letters.length()) return;
          float radius = getWidth() * 0.5f;
          paint.setColor(accent);
          canvas.drawCircle(radius, radius, radius, paint);
          drawLetter(canvas, active, radius, radius, 22 * dp, contrast);
        }
      };
    }

    private void drawLetter(Canvas canvas, int i, float x, float y, float size, int color) {
      paint.setColor(color);
      paint.setTextSize(size);
      canvas.drawText(letters, i, i + 1, x, y - (paint.ascent() + paint.descent()) / 2, paint);
    }

    @Override protected void onDraw(Canvas canvas) {
      if (letters.isEmpty()) return;
      float step = (float) getHeight() / letters.length();
      int stride = Math.max(1, (int) Math.ceil(11 * dp / step));
      float x = getWidth() / 2f;
      for (int i = 0; i < letters.length(); i++) {
        float y = step * (i + 0.5f);
        boolean selected = active == i;
        if (selected) {
          paint.setColor(accent);
          canvas.drawCircle(x, y, Math.min(9 * dp, step * 0.5f), paint);
        }
        if (i % stride == 0 || selected) {
          drawLetter(canvas, i, x, y, Math.min(11 * dp, step), selected ? contrast : ink);
        } else {
          paint.setColor(ink);
          canvas.drawCircle(x, y, dp, paint);
        }
      }
    }

    void select(int index) {
      if (active == index) return;
      active = index;
      invalidate();
      bubble.invalidate();
    }

    // 用窗口内的绘制层避开窄轨裁剪，旁边的歌曲菜单仍可点击。
    private void showBubble() {
      if (!(getRootView() instanceof ViewGroup)) return;
      bubble.animate().cancel();
      host = (ViewGroup) getRootView();
      getLocationInWindow(location);
      int left = location[0] - Math.round(54 * dp);
      int size = Math.round(44 * dp);
      if (bubble.getParent() == null) host.getOverlay().add(bubble);
      bubble.layout(left, location[1], left + size, location[1] + size);
      bubble.setAlpha(1f);
    }

    private void move(float y, int action) {
      float bounded = Math.max(0, Math.min(getHeight(), y));
      bubble.setTranslationY(bounded - bubble.getHeight() * 0.5f);
      int next = Math.min(letters.length() - 1, (int) (bounded * letters.length() / getHeight()));
      if (action == MotionEvent.ACTION_MOVE && next == active) return;
      select(next);
      dispatchIndex(action == MotionEvent.ACTION_UP);
    }

    private void dispatchIndex(boolean finished) {
      EventDispatcher dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, getId());
      if (dispatcher != null) dispatcher.dispatchEvent(new IndexEvent(context, getId(), active, finished));
    }

    private void hideBubble() {
      if (host != null) host.getOverlay().remove(bubble);
      host = null;
    }

    void finish(boolean fade) {
      if (tracking && getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
      tracking = false;
      bubble.animate().cancel();
      if (fade && host != null) bubble.animate().alpha(0f).setDuration(105).withEndAction(this::hideBubble).start();
      else hideBubble();
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
      if (letters.isEmpty() || getHeight() == 0) return false;
      switch (event.getActionMasked()) {
        case MotionEvent.ACTION_DOWN:
          tracking = true;
          getParent().requestDisallowInterceptTouchEvent(true);
          showBubble();
          move(event.getY(), MotionEvent.ACTION_DOWN);
          return true;
        case MotionEvent.ACTION_MOVE:
          if (tracking) move(event.getY(), MotionEvent.ACTION_MOVE);
          return tracking;
        case MotionEvent.ACTION_UP:
          if (tracking) move(event.getY(), MotionEvent.ACTION_UP);
          finish(true);
          return true;
        case MotionEvent.ACTION_CANCEL:
        case MotionEvent.ACTION_POINTER_DOWN:
          if (tracking) dispatchIndex(true);
          finish(false);
          return true;
        default:
          return tracking;
      }
    }

    @Override protected void onDetachedFromWindow() {
      finish(false);
      super.onDetachedFromWindow();
    }
  }
}
