package com.dasev.ddsplayflow;

import android.graphics.Color;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private static final String TARGET_URL = "https://agancyos.in";

    @Override
    protected void load() {
        super.load();
        configureWebView();
    }

    private void configureWebView() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        webView.setBackgroundColor(Color.parseColor("#06201f"));

        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptEnabled(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    String failedUrl = request.getUrl() != null ? request.getUrl().toString() : "";
                    if (!failedUrl.startsWith("about:") && !failedUrl.startsWith("data:")) {
                        String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "Unable to reach server";
                        showRetryScreen(view, desc);
                    }
                }
            }
        });
    }

    private void showRetryScreen(WebView view, String reason) {
        String safeReason = reason
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;");
        String html = "<!doctype html><html><head><meta charset='utf-8'>"
            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>"
            + "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
            + "background:linear-gradient(160deg,#06201f 0%,#0d3f3c 55%,#12756c 100%);"
            + "color:#fff;font-family:system-ui,-apple-system,sans-serif;padding:24px;box-sizing:border-box;}"
            + ".card{width:100%;max-width:340px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);"
            + "border-radius:18px;padding:24px;text-align:center;}"
            + ".logo{font-size:28px;font-weight:800;letter-spacing:.08em;margin-bottom:6px;}"
            + ".logo span{color:#35c2b3;}"
            + ".sub{font-size:13px;color:rgba(255,255,255,.78);line-height:1.5;margin:10px 0 18px;}"
            + ".btn{display:inline-block;width:100%;padding:13px 18px;border:none;border-radius:12px;"
            + "background:#17998c;color:#fff;font-size:15px;font-weight:700;cursor:pointer;}"
            + "</style></head><body><div class='card'>"
            + "<div class='logo'>Agency<span>OS</span></div>"
            + "<div style='font-size:15px;font-weight:700;'>Connection Issue</div>"
            + "<div class='sub'>Server connect thati nathi (" + safeReason + "). Internet check kari ne pharithi try karo.</div>"
            + "<button class='btn' onclick=\"location.replace('" + TARGET_URL + "')\">Retry</button>"
            + "</div></body></html>";
        view.post(() -> view.loadDataWithBaseURL(TARGET_URL + "/", html, "text/html", "utf-8", null));
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }
}
