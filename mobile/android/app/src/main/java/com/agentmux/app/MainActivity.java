package com.agentmux.app;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.io.DataInputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    // WebView cannot save blob: downloads. Allow only a user-tapped link from
    // our embedded core to request a picker for a single encrypted archive.
    private static final Pattern SAVE_BACKUP = Pattern.compile(
            "agentmux-backup://save/(amx-[0-9a-f]{32}-[0-9]{13}-[0-9a-f]{16}\\.age)");
    private final ActivityResultLauncher<String> saveBackup = registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/octet-stream"), this::onBackupDestination);
    private String pendingArchive;
    private final AttachmentExport attachments = new AttachmentExport(this);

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
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (attachments.handle(view, request)) return true;
                if (!"agentmux-backup".equals(request.getUrl().getScheme())) {
                    return super.shouldOverrideUrlLoading(view, request);
                }
                String origin = "http://127.0.0.1:" + CoreService.PORT + "/";
                Matcher link = SAVE_BACKUP.matcher(request.getUrl().toString());
                if (request.isForMainFrame() && request.hasGesture() && !request.isRedirect()
                        && view.getUrl() != null && view.getUrl().startsWith(origin)
                        && CoreService.alive() && pendingArchive == null && link.matches()) {
                    pendingArchive = link.group(1);
                    try {
                        saveBackup.launch(pendingArchive);
                    } catch (RuntimeException e) {
                        pendingArchive = null;
                        Toast.makeText(MainActivity.this, R.string.backup_failed, Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }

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

    @Override
    public void onDestroy() {
        attachments.close();
        super.onDestroy();
    }

    private void onBackupDestination(Uri destination) {
        String name = pendingArchive;
        pendingArchive = null;
        if (destination == null) return;
        new Thread(() -> {
            boolean ok = false;
            try {
                if (name != null && "content".equals(destination.getScheme())) {
                    exportBackup(new File(getFilesDir().getCanonicalFile(), "agentmux/backups/" + name), destination);
                    ok = true;
                }
            } catch (IOException | RuntimeException ignored) {
                // The archive may have rotated while the system picker was open.
            }
            int message = ok ? R.string.backup_saved : R.string.backup_failed;
            runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
        }, "agentmux-export").start();
    }

    private void exportBackup(File source, Uri destination) throws IOException {
        if (!source.getCanonicalFile().equals(source)
                || !Files.isRegularFile(source.toPath(), LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        try (DataInputStream in = new DataInputStream(
                Files.newInputStream(source.toPath(), LinkOption.NOFOLLOW_LINKS))) {
            byte[] header = "age-encryption.org/v1\n".getBytes(StandardCharsets.US_ASCII);
            byte[] actual = new byte[header.length];
            in.readFully(actual);
            if (!Arrays.equals(actual, header)) throw new IOException();
            try (OutputStream out = getContentResolver().openOutputStream(destination, "wt")) {
                if (out == null) throw new IOException();
                out.write(actual);
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            }
        }
    }
}
