package cn.toside.music.mobile.utils;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;

import java.util.Arrays;
import java.util.List;

public class UtilsPackage implements ReactPackage {

  @Override
  public List<ViewManager> createViewManagers(ReactApplicationContext reactContext) {
    return Arrays.<ViewManager>asList(new GlassViewManager(), new ElasticScrollBoundaryManager(), new SettingsBackViewManager(), new ModalBackViewManager(), new EdgeToEdgeModalHostManager(), new SongIndexViewManager());
  }

  @Override
  public List<NativeModule> createNativeModules(ReactApplicationContext reactContext) {
    return Arrays.<NativeModule>asList(new UtilsModule(reactContext), new MusicCredentialModule(reactContext), new CloudLibraryModule(reactContext), new AccountTransferModule(reactContext), new LyricFontModule(reactContext), new MusicRecognitionModule(reactContext));
  }
}
