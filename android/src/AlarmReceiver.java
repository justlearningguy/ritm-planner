package ru.ritm.planner;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

import ru.ritm.planner.AlarmQueue.Item;

public final class AlarmReceiver extends BroadcastReceiver {
    private static final String SOUND = "reminders";
    private static final String QUIET = "quiet";

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("alarms", Context.MODE_PRIVATE);
    }

    private static List<Item> items(String data) throws JSONException {
        JSONArray array = new JSONArray(data);
        List<Item> result = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject entry = array.getJSONObject(i);
            Item item = new Item(entry.getString("id"), entry.getLong("at"), entry.toString());
            item.deliveredAt = entry.optLong("deliveredAt");
            result.add(item);
        }
        return result;
    }

    private static String json(Iterable<Item> items) throws JSONException {
        JSONArray array = new JSONArray();
        for (Item item : items) {
            JSONObject entry = new JSONObject(item.payload);
            if (item.deliveredAt > 0) entry.put("deliveredAt", item.deliveredAt);
            array.put(entry);
        }
        return array.toString();
    }

    static synchronized String pending(Context context) {
        return prefs(context).getString("pending", "[]");
    }

    static synchronized void acknowledge(Context context, String ids) {
        try {
            JSONArray array = new JSONArray(ids);
            List<String> list = new ArrayList<>();
            for (int i = 0; i < array.length(); i++) list.add(array.getString(i));
            AlarmQueue queue = load(context);
            queue.acknowledge(list);
            prefs(context).edit().putString("pending", json(queue.pending.values())).commit();
        } catch (JSONException invalid) {
            Log.e("Ritm", "Invalid acknowledgement");
        }
    }

    private static AlarmQueue load(Context context) throws JSONException {
        SharedPreferences prefs = prefs(context);
        AlarmQueue queue = new AlarmQueue();
        for (Item item : items(pending(context))) queue.pending.put(item.id, item);
        JSONObject seen = new JSONObject(prefs.getString("seen", "{}"));
        for (Iterator<String> keys = seen.keys(); keys.hasNext();) {
            String id = keys.next();
            queue.seen.put(id, seen.getLong(id));
        }
        queue.replace(items(prefs.getString("scheduled", "[]")));
        return queue;
    }

    @Override public void onReceive(Context context, Intent intent) {
        schedule(context, null);
    }

    // The receiver and WebView bridge run on different threads in the same process.
    // Commit fired items before publishing notifications or waking the JS consumer.
    static synchronized boolean schedule(Context context, String replacement) {
        try {
            AlarmQueue queue = load(context);
            if (replacement != null) queue.replace(items(replacement));
            List<Item> due = queue.fire(System.currentTimeMillis());
            boolean saved = prefs(context).edit()
                    .putString("scheduled", json(queue.scheduled.values()))
                    .putString("pending", json(queue.pending.values()))
                    .putString("seen", new JSONObject(queue.seen).toString())
                    .commit();
            if (!saved) return false;
            arm(context, queue.next());
            if (!due.isEmpty()) {
                for (Item item : due) {
                    JSONObject notice = new JSONObject(item.payload);
                    show(context, item.id, notice.optString("title", "Ритм"),
                            notice.optString("body"), notice.optBoolean("silent"));
                }
                MainActivity.signal("ritm-notifications");
            }
            return true;
        } catch (JSONException invalid) {
            Log.e("Ritm", "Invalid alarm queue");
            return false;
        }
    }

    // Only the nearest alarm occupies a system slot. On reboot or a package update
    // the same receiver drains overdue messages and restores the next wake-up.
    private static void arm(Context context, long at) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getBroadcast(context, 0,
                new Intent(context, AlarmReceiver.class), PendingIntent.FLAG_IMMUTABLE);
        if (at == Long.MAX_VALUE) {
            alarms.cancel(wake);
            return;
        }
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
                return;
            } catch (SecurityException revoked) {
                // Access may have been revoked between the check and the call.
            }
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
    }

    static boolean show(Context context, String id, String title, String body, boolean silent) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return false;
        String channelId = silent ? QUIET : SOUND;
        NotificationChannel channel = new NotificationChannel(channelId,
                silent ? "Тихие напоминания" : "Напоминания",
                silent ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_HIGH);
        if (silent) channel.setSound(null, null);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
        if (manager.getNotificationChannel(channelId).getImportance() == NotificationManager.IMPORTANCE_NONE) {
            return false;
        }
        Intent open = new Intent(context, MainActivity.class)
                .setData(Uri.fromParts("ritm", id, null))
                .putExtra("opened", id)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notice = new Notification.Builder(context, channelId)
                .setSmallIcon(R.drawable.bell)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build();
        try {
            manager.notify(id, 1, notice);
            return true;
        } catch (SecurityException revoked) {
            return false;
        }
    }
}
