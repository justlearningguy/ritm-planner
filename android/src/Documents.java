package ru.ritm.planner;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.time.LocalDate;

// The system picker grants access only to the file the user selects.
final class Documents {
    private static final int OPEN = 3;
    private static final int CREATE = 4;
    private final Activity activity;
    private ValueCallback<Uri[]> input;
    private String export;

    Documents(Activity activity, WebView web) {
        this.activity = activity;
        web.setDownloadListener((url, agent, disposition, type, size) -> {
            if (!url.startsWith("blob:" + LocalAssets.ORIGIN + "/")) return;
            web.evaluateJavascript("fetch(" + JSONObject.quote(url) + ").then(r=>r.blob()).then(blob=>{"
                    + "const reader=new FileReader();reader.onload=()=>RitmAndroid.saveFile("
                    + "blob.type.split(';')[0],reader.result.split(',')[1]);reader.readAsDataURL(blob)})", null);
        });
    }

    boolean choose(ValueCallback<Uri[]> result, FileChooserParams params) {
        if (input != null) input.onReceiveValue(null);
        input = result;
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        String accept = String.join(",", params.getAcceptTypes());
        picker.setType(accept.contains("image/") ? "image/*" : accept.contains("audio/") ? "audio/*" : "*/*");
        try {
            activity.startActivityForResult(picker, OPEN);
        } catch (ActivityNotFoundException unavailable) {
            input.onReceiveValue(null);
            input = null;
            error();
        }
        return true;
    }

    void save(String mime, String base64) {
        String extension;
        switch (mime) {
            case "application/json": extension = ".json"; break;
            case "text/calendar": extension = ".ics"; break;
            case "audio/webm": extension = ".webm"; break;
            case "audio/ogg": extension = ".ogg"; break;
            case "audio/mp4": extension = ".m4a"; break;
            default: error(); return;
        }
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE, "Ритм-" + LocalDate.now() + extension);
        activity.runOnUiThread(() -> {
            if (export != null) return;
            export = base64;
            try {
                activity.startActivityForResult(picker, CREATE);
            } catch (ActivityNotFoundException unavailable) {
                export = null;
                error();
            }
        });
    }

    void result(int code, int status, Intent result) {
        Uri uri = status == Activity.RESULT_OK && result != null ? result.getData() : null;
        boolean valid = uri != null && "content".equals(uri.getScheme());
        if (code == OPEN && input != null) {
            input.onReceiveValue(valid ? new Uri[] { uri } : null);
            input = null;
        } else if (code == CREATE && export != null) {
            String data = export;
            export = null;
            if (valid) new Thread(() -> {
                try (OutputStream out = activity.getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new IOException();
                    out.write(Base64.decode(data, Base64.DEFAULT));
                } catch (IOException | IllegalArgumentException | SecurityException failed) {
                    error();
                }
            }).start();
        }
    }

    private void error() {
        activity.runOnUiThread(() -> Toast.makeText(activity, "Не удалось открыть файл", Toast.LENGTH_LONG).show());
    }
}
