package com.agentmux.app;

import android.net.http.SslError;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(CorePlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) return; // Capacitor is showing its missing-WebView fallback.

        // Give the whole WebView the usable rectangle, including after rotation
        // or an IME change. Consume the insets here so CSS never pads twice.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), (view, insets) -> {
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebView webView = bridge.getWebView();
        webView.setBackgroundColor(getColor(R.color.agentmux_background));
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // dispatchEvent returns false when a sheet or navigation level
                // consumed Back. No Java object is exposed to the remote page.
                webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('agentmux:back', {cancelable:true}))",
                        result -> {
                            if (!"false".equals(result) && !isFinishing() && !isDestroyed()) {
                                moveTaskToBack(true);
                            }
                        });
            }
        });

        // A self-signed serve fails TLS in a WebView with no way for the page
        // to intervene — fetch() just fails, silently. This client is the
        // intervention: a certificate the user has pinned for this host (via
        // the connect page's fingerprint confirmation) proceeds; everything
        // else stays refused exactly as before.
        this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                if (TrustStore.matches(MainActivity.this, error.getUrl(), error.getCertificate())) {
                    handler.proceed();
                } else {
                    handler.cancel();
                }
            }
        });
    }
}
