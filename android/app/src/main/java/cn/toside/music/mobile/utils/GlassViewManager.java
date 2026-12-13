package cn.toside.music.mobile.utils;

import com.facebook.react.uimanager.PixelUtil;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.views.view.ReactViewGroup;
import com.facebook.react.views.view.ReactViewManager;

public class GlassViewManager extends ReactViewManager {
  @Override public String getName() { return "QGlassView"; }
  @Override public ReactViewGroup createViewInstance(ThemedReactContext context) { return new GlassView(context); }
  @ReactProp(name = "glassSelection")
  public void setGlassSelection(ReactViewGroup view, boolean value) { ((GlassView) view).setSelection(value); }
  @ReactProp(name = "glassActiveIndex", defaultInt = -1)
  public void setGlassActiveIndex(ReactViewGroup view, int value) { ((GlassView) view).setActiveIndex(value); }
  @ReactProp(name = "glassSelectionMotion")
  public void setGlassSelectionMotion(ReactViewGroup view, String value) { ((GlassView) view).setSelectionMotion(value); }
  @ReactProp(name = "glassTabCount", defaultInt = 4)
  public void setGlassTabCount(ReactViewGroup view, int value) { ((GlassView) view).setTabCount(value); }
  @ReactProp(name = "glassFrosted", defaultBoolean = false)
  public void setGlassFrosted(ReactViewGroup view, boolean value) { ((GlassView) view).setFrosted(value); }
  @ReactProp(name = "glassEnabled", defaultBoolean = false)
  public void setGlassEnabled(ReactViewGroup view, boolean value) { ((GlassView) view).setGlassEnabled(value); }
  @ReactProp(name = "glassSamplingPaused", defaultBoolean = false)
  public void setGlassSamplingPaused(ReactViewGroup view, boolean value) { ((GlassView) view).setSamplingPaused(value); }
  @ReactProp(name = "glassDark")
  public void setGlassDark(ReactViewGroup view, boolean value) { ((GlassView) view).setDark(value); }
  @ReactProp(name = "glassMotion", defaultBoolean = true)
  public void setGlassMotion(ReactViewGroup view, boolean value) { ((GlassView) view).setMotionEnabled(value); }
  @ReactProp(name = "glassRadius", defaultFloat = 24)
  public void setGlassRadius(ReactViewGroup view, float value) { ((GlassView) view).setCorner(PixelUtil.toPixelFromDIP(value)); }
  @ReactProp(name = "glassBlur", defaultFloat = 18)
  public void setGlassBlur(ReactViewGroup view, float value) { ((GlassView) view).setBlur(PixelUtil.toPixelFromDIP(value)); }
}
