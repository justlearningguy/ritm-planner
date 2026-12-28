package ru.ritm.planner;

public final class ReleaseTest {
    public static void main(String[] args) {
        String url = "https://github.com/justlearningguy/ritm-planner/releases/download/v1.10.0/ritm.apk";
        assert Release.accept("1.2.0", "v1.10.0", url);
        assert !Release.accept("1.10.0", "v1.10.0", url);
        assert !Release.accept("2.0.0", "v1.10.0", url);
        assert !Release.accept("1.2.0", "v1.10.0-beta", url);
        assert !Release.accept("1.2.0", "v1.10.0", url + ".html");
        assert !Release.accept("1.2.0", "v1.10.0", url.replace("github.com", "other.test"));
        assert !Release.accept("1.2.0", "v1.10.1", url);
        assert Release.due(0, 100);
        assert !Release.due(100, 86400099);
        assert Release.due(100, 86400100);
        assert Release.due(101, 100);
    }
}
