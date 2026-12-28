package ru.ritm.planner;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class AlarmQueue {
    static final class Item {
        final String id;
        final long at;
        final String payload;
        long deliveredAt;

        Item(String id, long at, String payload) {
            this.id = id;
            this.at = at;
            this.payload = payload;
        }
    }

    final Map<String, Item> scheduled = new LinkedHashMap<>();
    final Map<String, Item> pending = new LinkedHashMap<>();
    // Acknowledged ids protect against a stale schedule sent while IndexedDB is updating.
    final Map<String, Long> seen = new LinkedHashMap<>();

    void replace(List<Item> items) {
        scheduled.clear();
        for (Item item : items) {
            if (!pending.containsKey(item.id) && !seen.containsKey(item.id)) {
                scheduled.put(item.id, item);
            }
        }
    }

    long next() {
        long next = Long.MAX_VALUE;
        for (Item item : scheduled.values()) next = Math.min(next, item.at);
        return next;
    }

    List<Item> fire(long now) {
        List<Item> due = new ArrayList<>();
        for (Item item : scheduled.values()) {
            if (item.at <= now) due.add(item);
        }
        due.sort((a, b) -> Long.compare(a.at, b.at));
        for (Item item : due) {
            scheduled.remove(item.id);
            item.deliveredAt = now;
            pending.put(item.id, item);
            seen.put(item.id, now);
        }
        seen.values().removeIf(at -> at < now - 31L * 86400000L);
        return due;
    }

    void acknowledge(List<String> ids) {
        pending.keySet().removeAll(ids);
    }
}
