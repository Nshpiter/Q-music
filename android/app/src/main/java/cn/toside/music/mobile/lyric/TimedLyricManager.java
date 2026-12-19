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
import android.text.TextUtils;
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
    view.measuredText = null;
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
    boolean valid = clock != null && clock.size() >= 2;
    view.position = valid ? clock.getDouble(0) : 0;
    view.rate = valid ? clock.getDouble(1) : 0;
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
    private CharSequence measuredText;
    private boolean measurementFailed = false;
    private final ArrayList<Piece> pieces = new ArrayList<>();
    private final Path reveal = new Path();
    private final RectF revealBounds = new RectF();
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
      pieces.clear();
      measuredLayout = null;
      measuredText = null;
      measurementFailed = false;
      if (timing == null || timing.size() % 3 != 0) {
        measurementFailed = true;
        return;
      }
      CharSequence content = layout.getText();
      int textLen = content.length();
      if (textLen == 0) {
        measurementFailed = true;
        return;
      }
      int lastTimingEnd = timing.size() >= 3 ? timing.getInt(timing.size() - 3) : 0;
      if (lastTimingEnd > textLen) {
        measurementFailed = true;
        return;
      }

      int offset = 0;
      int lineCount = layout.getLineCount();
      Path selection = new Path();
      for (int i = 0; i < timing.size(); i += 3) {
        int end = timing.getInt(i);
        if (end <= offset || end > textLen) {
          pieces.clear();
          measurementFailed = true;
          return;
        }
        int first = pieces.size();
        float width = 0f;
        while (offset < end) {
          int line = layout.getLineForOffset(offset);
          int lineEnd = layout.getLineEnd(line);
          int limit = Math.min(end, lineEnd);
          boolean rtl = layout.isRtlCharAt(offset);
          int next = offset + 1;
          while (next < limit && layout.isRtlCharAt(next) == rtl) next++;

          // 仅测量本行可见字符，避免折行处末尾空格跨行或宽度为 0 产生 NaN 导致错位高亮（#68）。
          int visibleEnd = Math.min(next, layout.getLineVisibleEnd(line));
          if (visibleEnd > offset) {
            float lineLeft = layout.getLineLeft(line);
            float lineRight = layout.getLineRight(line);
            float lineTop = layout.getLineTop(line);
            float lineBottom = layout.getLineBottom(line);
            RectF bounds = new RectF();
            boolean crossesWrapBoundary = visibleEnd == lineEnd && line < lineCount - 1;
            if (!crossesWrapBoundary) {
              selection.rewind();
              layout.getSelectionPath(offset, visibleEnd, selection);
              selection.computeBounds(bounds, true);
            } else {
              // 非末行折行边界不调用 getSelectionPath(offset, lineEnd)：
              // Android 多行选区分支会把 endline 跳到下一行，将 bounds.left 拉回行首导致整行误亮（#68）。
              int paragraphDir = layout.getParagraphDirection(line);
              if (!rtl && paragraphDir == Layout.DIR_LEFT_TO_RIGHT) {
                float startX = layout.getPrimaryHorizontal(offset);
                bounds.set(Math.min(startX, lineRight), lineTop, lineRight, lineBottom);
              } else if (rtl && paragraphDir == Layout.DIR_RIGHT_TO_LEFT) {
                float startX = layout.getPrimaryHorizontal(offset);
                bounds.set(lineLeft, lineTop, Math.max(lineLeft, startX), lineBottom);
              } else {
                float lastAdvance = layout.getPaint().measureText(content, visibleEnd - 1, visibleEnd);
                if (visibleEnd - 1 > offset) {
                  selection.rewind();
                  layout.getSelectionPath(offset, visibleEnd - 1, selection);
                  selection.computeBounds(bounds, true);
                  if (rtl) bounds.left -= lastAdvance;
                  else bounds.right += lastAdvance;
                } else {
                  float startX = layout.getPrimaryHorizontal(offset);
                  if (rtl) bounds.set(startX - lastAdvance, lineTop, startX, lineBottom);
                  else bounds.set(startX, lineTop, startX + lastAdvance, lineBottom);
                }
              }
            }
            if (bounds.intersect(lineLeft, lineTop, lineRight, lineBottom) && bounds.width() > 0f) {
              pieces.add(new Piece(bounds, rtl));
              width += bounds.width();
            }
          }
          offset = next;
        }
        if (width <= 0f) continue;
        double start = timing.getDouble(i + 1);
        double duration = Math.max(0.0, timing.getDouble(i + 2) - start);
        float distance = 0f;
        for (int j = first; j < pieces.size(); j++) {
          Piece piece = pieces.get(j);
          piece.start = start + duration * distance / width;
          distance += piece.bounds.width();
          piece.end = start + duration * distance / width;
        }
      }
      measuredLayout = layout;
      measuredText = content;
      measurementFailed = pieces.isEmpty() && timing.size() > 0;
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
      if (measuredLayout != layout || !TextUtils.equals(measuredText, layout.getText())) measureWords(layout);
      if (measurementFailed) {
        // 测量失败时平滑降级为整句高亮，避免激活行停留在未唱暗色。
        updateInkFilter(Color.alpha(text.getCurrentTextColor()));
        revealBounds.set(0f, 0f, getWidth(), getHeight());
        int fallbackSave = canvas.saveLayer(revealBounds, ink);
        try {
          super.dispatchDraw(canvas);
        } finally {
          canvas.restoreToCount(fallbackSave);
        }
        return;
      }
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
        if (elapsed < piece.end && piece.end > piece.start) {
          float fraction = (float) ((elapsed - piece.start) / (piece.end - piece.start));
          width *= Math.max(0f, Math.min(1f, fraction));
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
        reveal.computeBounds(revealBounds, true);
        revealBounds.offset(x, y);
        revealBounds.inset(-2f, -2f);
        int sungSave = canvas.save();
        try {
          canvas.translate(x, y);
          canvas.clipPath(reveal);
          canvas.translate(-x, -y);
          // 仅对已唱路径的紧致包围盒分配离屏层，避免每帧整视图 saveLayer 造成 GPU 带宽与内存抖动（#67）。
          canvas.saveLayer(revealBounds, ink);
          super.dispatchDraw(canvas);
        } finally {
          canvas.restoreToCount(sungSave);
        }
      }
      if (rate > 0 && isShown() && getWindowVisibility() == VISIBLE) {
        if (animating) postInvalidateOnAnimation();
        else if (Double.isFinite(nextStart)) postInvalidateDelayed((long) Math.ceil((nextStart - elapsed) / rate));
      }
    }
  }
}
