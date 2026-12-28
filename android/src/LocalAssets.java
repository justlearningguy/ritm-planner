package ru.ritm.planner;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

final class LocalAssets extends WebViewClient {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; "
            + "connect-src 'self' blob: https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    private final AssetManager assets;

    LocalAssets(AssetManager assets) {
        this.assets = assets;
    }

    static boolean trusted(Uri url) {
        return "https".equals(url.getScheme()) && "appassets.androidplatform.net".equals(url.getAuthority());
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        return !trusted(url) || !"/".equals(url.getPath());
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!request.isForMainFrame() && "https".equals(url.getScheme())
                && "generativelanguage.googleapis.com".equals(url.getAuthority())) return null;
        String path = url.getPath();
        if (trusted(url) && "GET".equals(request.getMethod()) && path != null
                && path.startsWith("/") && !path.contains("..") && !path.contains("\\")) {
            String file = path.equals("/") ? "index.html" : path.substring(1);
            String mime = mime(file);
            if (mime != null && (!request.isForMainFrame() || file.equals("index.html"))) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", CSP);
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Cache-Control", "no-store");
                String charset = mime.startsWith("image/") || mime.startsWith("font/") ? null : "UTF-8";
                try {
                    return new WebResourceResponse(mime, charset, 200, "OK", headers, assets.open(file));
                } catch (IOException missing) {
                    // Never send unknown local paths to the network.
                }
            }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String file) {
        if (file.equals("index.html")) return "text/html";
        if (file.endsWith(".js")) return "text/javascript";
        if (file.endsWith(".css")) return "text/css";
        if (file.endsWith(".png")) return "image/png";
        if (file.endsWith(".svg")) return "image/svg+xml";
        if (file.endsWith(".woff2")) return "font/woff2";
        if (file.endsWith(".txt")) return "text/plain";
        if (file.endsWith(".json")) return "application/json";
        if (file.endsWith(".webmanifest")) return "application/manifest+json";
        return null;
    }
}
