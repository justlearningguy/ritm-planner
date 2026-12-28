package ru.ritm.planner;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.window.OnBackInvokedDispatcher;
import android.widget.FrameLayout;
import android.view.WindowInsetsController;

import java.lang.ref.WeakReference;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicReference;

public final class MainActivity extends Activity {
    private static final int NOTIFICATIONS = 1;
    private static final int MICROPHONE = 2;
    private static volatile WeakReference<MainActivity> current = new WeakReference<>(null);
    private final AtomicReference<String> opened = new AtomicReference<>("");
    private final Updates updates = new Updates();
    private WebView web;
    private PermissionRequest microphone;
    private Documents documents;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = new WeakReference<>(this);
        web = new WebView(this);
        documents = new Documents(this, web);
        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(light, light);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        web.setWebViewClient(new LocalAssets(getAssets()));
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(), "RitmAndroid");
        setContentView(root);
        readTap(getIntent());
        web.loadUrl(LocalAssets.ORIGIN + "/");
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        updates.resume(this);
        AlarmReceiver.schedule(this, null);
        signal("ritm-permission");
    }

    @Override protected void onPause() {
        updates.pause();
        web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (current.get() == this) current.clear();
        web.destroy();
        super.onDestroy();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readTap(intent);
        signal("ritm-notifications");
    }

    private void readTap(Intent intent) {
        String id = intent.getStringExtra("opened");
        if (id != null) opened.set(id);
    }

    static void signal(String name) {
        MainActivity activity = current.get();
        if (activity != null) activity.runOnUiThread(() -> {
            if (!activity.isDestroyed()) {
                activity.web.evaluateJavascript("window.dispatchEvent(new Event('" + name + "'))", null);
            }
        });
    }

    @Override public void onBackPressed() {
        back();
    }

    private void back() {
        web.evaluateJavascript("(()=>{const dialogs=document.querySelectorAll('dialog[open]');"
                + "const d=dialogs[dialogs.length-1]; if(!d)return false;"
                + "if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return true})()",
                handled -> {
                    if ("true".equals(handled)) return;
                    if (web.canGoBack()) web.goBack();
                    else moveTaskToBack(true);
                });
    }

    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            if (!LocalAssets.trusted(request.getOrigin()) || microphone != null
                    || !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                request.deny();
                return;
            }
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            } else {
                microphone = request;
                requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MICROPHONE);
            }
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (microphone == request) microphone = null;
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
            return documents.choose(result, params);
        }
    }

    @Override protected void onActivityResult(int code, int status, Intent result) {
        super.onActivityResult(code, status, result);
        documents.result(code, status, result);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == NOTIFICATIONS) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked", true).apply();
            signal("ritm-permission");
        }
        if (code == MICROPHONE && microphone != null) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
                microphone.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            } else microphone.deny();
            microphone = null;
        }
    }

    public final class Bridge {
        private final GeminiKey geminiKey = new GeminiKey(MainActivity.this);

        @JavascriptInterface public String readGeminiKey() { return geminiKey.read(); }

        @JavascriptInterface public boolean saveGeminiKey(String value) { return geminiKey.save(value); }

        @JavascriptInterface public String permission() {
            if (getSystemService(NotificationManager.class).areNotificationsEnabled()) return "granted";
            return Build.VERSION.SDK_INT >= 33 && !getPreferences(MODE_PRIVATE).getBoolean("asked", false)
                    ? "default" : "denied";
        }

        @JavascriptInterface public void requestPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !"granted".equals(permission())) {
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFICATIONS);
                } else signal("ritm-permission");
            });
        }

        @JavascriptInterface public boolean schedule(String json) {
            return AlarmReceiver.schedule(MainActivity.this, json);
        }

        @JavascriptInterface public String pending() {
            return AlarmReceiver.pending(MainActivity.this);
        }

        @JavascriptInterface public void acknowledge(String ids) {
            AlarmReceiver.acknowledge(MainActivity.this, ids);
        }

        @JavascriptInterface public String opened() {
            return opened.getAndSet("");
        }

        @JavascriptInterface public boolean testNotification(boolean silent) {
            return AlarmReceiver.show(MainActivity.this, "", "Ритм", "Проверка уведомлений", silent);
        }

        @JavascriptInterface public void saveFile(String mime, String base64) {
            documents.save(mime, base64);
        }
    }
}
