package ru.ritm.planner;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import static ru.ritm.planner.AlarmQueue.Item;

public final class AlarmQueueTest {
    public static void main(String[] args) {
        AlarmQueue queue = new AlarmQueue();
        Item reminder = new Item("class", 1000, "first version");
        Item updated = new Item("class", 2000, "changed");
        Item brief = new Item("brief", 3000, "tomorrow");
        Item hint = new Item("hint", 2000, "check");
        Item cancelled = new Item("removed", 500, "cancel");
        queue.replace(Arrays.asList(reminder, cancelled));
        assert queue.next() == 500;
        List<Item> schedule = Arrays.asList(brief, updated, hint, hint);
        queue.replace(schedule);
        assert queue.next() == 2000;
        assert queue.fire(1999).isEmpty();
        List<Item> delivered = queue.fire(2400);
        assert delivered.size() == 2;
        assert delivered.get(0).payload.equals("changed");
        assert delivered.get(0).deliveredAt == 2400;
        assert queue.next() == 3000;
        queue.replace(schedule);
        assert queue.fire(2500).isEmpty();
        queue.acknowledge(Collections.singletonList("class"));
        assert queue.pending.size() == 1;
        assert queue.pending.containsKey("hint");
        queue.replace(schedule);
        assert queue.fire(3000).size() == 1;
        assert queue.pending.containsKey("brief");
        assert queue.next() == Long.MAX_VALUE;
        queue.replace(Collections.emptyList());
        assert queue.pending.size() == 2;
        System.out.println("Android alarm queue OK");
    }
}
