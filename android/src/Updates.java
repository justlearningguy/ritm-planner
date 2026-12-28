package ru.ritm.planner;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

final class Updates {
    private String pending;
    private String version;
    private boolean active;

    void resume(Activity activity) {
        active = true;
        if (pending != null) {
            offer(activity);
            return;
        }
        SharedPreferences prefs = activity.getPreferences(Activity.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (!Release.due(prefs.getLong("releaseCheck", 0), now)) return;
        prefs.edit().putLong("releaseCheck", now).apply();
        new Thread(() -> {
            try {
                String current = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
                JSONObject release = latest();
                if (release.getBoolean("draft") || release.getBoolean("prerelease")) return;
                String tag = release.getString("tag_name");
                JSONArray assets = release.getJSONArray("assets");
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.getJSONObject(i);
                    String url = asset.optString("browser_download_url");
                    if (!"uploaded".equals(asset.optString("state")) || !Release.accept(current, tag, url)) continue;
                    activity.runOnUiThread(() -> {
                        pending = url;
                        version = tag.substring(1);
                        if (active) offer(activity);
                    });
                    return;
                }
            } catch (Exception ignored) {
                // Offline, rate-limited or invalid response. Retry on the next eligible resume.
            }
        }, "ritm-releases").start();
    }

    void pause() { active = false; }

    private static JSONObject latest() throws Exception {
        URL url = new URL("https://api.github.com/repos/" + Release.REPO + "/releases/latest");
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(6000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("User-Agent", "Ritm-Android");
        try {
            if (connection.getResponseCode() != 200) throw new java.io.IOException();
            try (BufferedReader input = new BufferedReader(new InputStreamReader(connection.getInputStream(), "UTF-8"))) {
                StringBuilder json = new StringBuilder();
                char[] block = new char[4096];
                int count;
                while ((count = input.read(block)) != -1) {
                    if (json.length() + count > 512 * 1024) throw new java.io.IOException();
                    json.append(block, 0, count);
                }
                return new JSONObject(json.toString());
            }
        } finally {
            connection.disconnect();
        }
    }

    private void offer(Activity activity) {
        if (activity.isFinishing() || activity.isDestroyed()) return;
        String url = pending;
        pending = null;
        new AlertDialog.Builder(activity)
                .setTitle("Доступен Ритм " + version)
                .setMessage("Скачать обновление с GitHub? После загрузки откройте файл ritm.apk и подтвердите установку.")
                .setNegativeButton("Позже", null)
                .setPositiveButton("Скачать", (dialog, which) -> {
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (ActivityNotFoundException e) {
                        Toast.makeText(activity, "Не удалось открыть браузер", Toast.LENGTH_LONG).show();
                    }
                }).show();
    }
}
