package ru.ritm.planner;

final class Release {
    static final String REPO = "justlearningguy/ritm-planner";

    static boolean due(long last, long now) {
        return last == 0 || now < last || now - last >= 86400000L;
    }

    static boolean accept(String installed, String tag, String url) {
        String version = "[0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8}";
        if (installed == null || !installed.matches(version) || !tag.matches("v" + version)
                || !url.equals("https://github.com/" + REPO + "/releases/download/" + tag + "/ritm.apk"))
            return false;
        String[] before = installed.split("\\.");
        String[] after = tag.substring(1).split("\\.");
        for (int i = 0; i < 3; i++) {
            int diff = Integer.parseInt(after[i]) - Integer.parseInt(before[i]);
            if (diff != 0) return diff > 0;
        }
        return false;
    }
}
