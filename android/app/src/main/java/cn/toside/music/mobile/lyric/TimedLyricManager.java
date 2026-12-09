package cn.toside.music.mobile.lyric;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Region;
import android.os.Build;
import android.os.SystemClock;
import android.text.Layout;
import android.view.View;
import android.widget.TextView;

import androidx.annotation.Nullable;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewGroupManager;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.views.view.ReactViewGroup;

import java.util.ArrayList;

public class TimedLyricManager extends ViewGroupManager<TimedLyricManager.Sweep> {
  @Override public String getName() { return "QTimedLyric"; }
  @Override public Sweep createViewInstance(ThemedReactContext context) { return new Sweep(context); }

  @ReactProp(name = "timing")
  public void setTiming(Sweep view, @Nullable ReadableArray timing) {
    view.timing = timing;
    view.measuredLayout = null;
    view.invalidate();
  }

  @ReactProp(name = "sungColor", customType = "Color", defaultInt = Color.WHITE)
  public void setSungColor(Sweep view, int color) {
    view.sungColor = color;
    view.filterReady = false;
    view.invalidate();
  }

  @ReactProp(name = "clock")
  public void setClock(Sweep view, @Nullable ReadableArray clock) {
    view.anchor = SystemClock.uptimeMillis();
    view.position = clock == null ? 0 : clock.getDouble(0);
    view.rate = clock == null ? 0 : clock.getDouble(1);
    view.invalidate();
  }

  private static final class Piece {
    final RectF bounds;
    final boolean rtl;
    double start;
    double end;

    Piece(RectF bounds, boolean rtl) {
      this.bounds = bounds;
      this.rtl = rtl;
    }
  }

  public static class Sweep extends ReactViewGroup {
    private ReadableArray timing;
    private Layout measuredLayout;
    private final ArrayList<Piece> pieces = new ArrayList<>();
    private final Path reveal = new Path();
    private final Paint ink = new Paint();
    private int sungColor = Color.WHITE;
    private boolean filterReady = false;
    private int filterSungColor = Color.WHITE;
    private int filterBaseAlpha = 255;
    private long anchor;
    private double position;
    private double rate;

    Sweep(ThemedReactContext context) { super(context); }

    @SuppressWarnings("deprecation")
    private static void clipOutReveal(Canvas canvas, Path path) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        canvas.clipOutPath(path);
      } else {
        canvas.clipPath(path, Region.Op.DIFFERENCE);
      }
    }

    private void updateInkFilter(int baseAlpha) {
      if (filterReady && filterSungColor == sungColor && filterBaseAlpha == baseAlpha) return;
      filterReady = true;
      filterSungColor = sungColor;
      filterBaseAlpha = baseAlpha;
      float scaleA = Color.alpha(sungColor) / Math.max(1f, (float) baseAlpha);
      ink.setColorFilter(new ColorMatrixColorFilter(new float[] {
          0f, 0f, 0f, 0f, Color.red(sungColor),
          0f, 0f, 0f, 0f, Color.green(sungColor),
          0f, 0f, 0f, 0f, Color.blue(sungColor),
          0f, 0f, 0f, scaleA, 0f,
      }));
    }

    // 使用歌词 TextView 自己的排版，保留系统字体、连字、对齐与自动换行的位置。
    private void measureWords(Layout layout) {
      measuredLayout = layout;
      pieces.clear();
      if (timing == null || timing.size() % 3 != 0) return;
      int offset = 0;
      Path selection = new Path();
      for (int i = 0; i < timing.size(); i += 3) {
        int end = timing.getInt(i);
        if (end <= offset || end > layout.getText().length()) { pieces.clear(); return; }
        int first = pieces.size();
        float width = 0;
        while (offset < end) {
          int line = layout.getLineForOffset(offset);
          int limit = Math.min(end, layout.getLineEnd(line));
          boolean rtl = layout.isRtlCharAt(offset);
          int next = offset + 1;
          while (next < limit && layout.isRtlCharAt(next) == rtl) next++;
          layout.getSelectionPath(offset, next, selection);
          RectF bounds = new RectF();
          selection.computeBounds(bounds, true);
          if (bounds.intersect(layout.getLineLeft(line), layout.getLineTop(line),
              layout.getLineRight(line), layout.getLineBottom(line))) {
            pieces.add(new Piece(bounds, rtl));
            width += bounds.width();
          }
          offset = next;
        }
        double start = timing.getDouble(i + 1);
        double duration = timing.getDouble(i + 2) - start;
        float distance = 0;
        for (int j = first; j < pieces.size(); j++) {
          Piece piece = pieces.get(j);
          piece.start = start + duration * distance / width;
          distance += piece.bounds.width();
          piece.end = start + duration * distance / width;
        }
      }
    }

    @Override protected void dispatchDraw(Canvas canvas) {
      View child = getChildAt(0);
      if (!(child instanceof TextView)) {
        super.dispatchDraw(canvas);
        return;
      }
      TextView text = (TextView) child;
      Layout layout = text.getLayout();
      if (layout == null) {
        super.dispatchDraw(canvas);
        return;
      }
      if (measuredLayout != layout) measureWords(layout);
      double elapsed = position + (SystemClock.uptimeMillis() - anchor) * rate;
      double nextStart = Double.POSITIVE_INFINITY;
      boolean animating = false;
      reveal.rewind();
      for (Piece piece : pieces) {
        if (elapsed < piece.start) {
          nextStart = Math.min(nextStart, piece.start);
          continue;
        }
        RectF b = piece.bounds;
        float width = b.width();
        if (elapsed < piece.end) {
          width *= (float) ((elapsed - piece.start) / (piece.end - piece.start));
          animating = true;
        }
        reveal.addRect(piece.rtl ? b.right - width : b.left, b.top,
            piece.rtl ? b.right : b.left + width, b.bottom, Path.Direction.CW);
      }

      if (reveal.isEmpty()) {
        super.dispatchDraw(canvas);
      } else {
        int x = text.getLeft() + text.getCompoundPaddingLeft() - text.getScrollX();
        int y = text.getTop() + text.getTotalPaddingTop() - text.getScrollY();

        int pendingSave = canvas.save();
        try {
          canvas.translate(x, y);
          clipOutReveal(canvas, reveal);
          canvas.translate(-x, -y);
          super.dispatchDraw(canvas);
        } finally {
          canvas.restoreToCount(pendingSave);
        }

        updateInkFilter(Color.alpha(text.getCurrentTextColor()));
        int sungSave = canvas.save();
        try {
          canvas.translate(x, y);
          canvas.clipPath(reveal);
          canvas.translate(-x, -y);
          // 复用子视图已排好的文字，裁剪后按目标实色与完整不透明度重绘已唱像素。
          canvas.saveLayer(null, ink);
          super.dispatchDraw(canvas);
        } finally {
          canvas.restoreToCount(sungSave);
        }
      }
      if (rate > 0 && isShown()) {
        if (animating) postInvalidateOnAnimation();
        else if (Double.isFinite(nextStart)) postInvalidateDelayed((long) Math.ceil((nextStart - elapsed) / rate));
      }
    }
  }
}
