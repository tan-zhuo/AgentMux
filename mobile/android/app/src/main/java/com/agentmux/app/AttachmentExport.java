package com.agentmux.app;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Android WebView ignores blob downloads. Accept one file after a real tap
 * and write it only via the system picker. Never expose a JavaScript interface,
 * filesystem path, core token, or document URI to the served page.
 */
final class AttachmentExport {
    private static final Pattern LINK = Pattern.compile("agentmux-attachment://save/([a-f0-9]{32})");
    private static final int MAX_BYTES = 12 * 1024 * 1024;
    private static final int CHUNK = 48 * 1024;
    private final ComponentActivity activity;
    private final ActivityResultLauncher<String> picker;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expired = () -> fail();
    private WebMessagePort receiver;
    private byte[] bytes;
    private int offset;
    private String filename;

    AttachmentExport(ComponentActivity activity) {
        this.activity = activity;
        picker = activity.registerForActivityResult(
                new ActivityResultContracts.CreateDocument("application/octet-stream"), this::destination);
    }

    boolean handle(WebView view, WebResourceRequest request) {
        if (!"agentmux-attachment".equals(request.getUrl().getScheme())) return false;
        Matcher link = LINK.matcher(request.getUrl().toString());
        if (!request.hasGesture() || !request.isForMainFrame() || request.isRedirect()
                || !link.matches() || view.getUrl() == null || receiver != null || bytes != null) return true;
        Uri page = Uri.parse(view.getUrl());
        // This grants no native read access. The local or remote page can
        // supply only bytes it already has, through its own one-shot port.
        if (!("https".equals(page.getScheme()) || "http".equals(page.getScheme()))
                || page.getHost() == null || page.getUserInfo() != null) return true;
        Uri origin = new Uri.Builder().scheme(page.getScheme()).encodedAuthority(page.getEncodedAuthority()).build();
        try {
            WebMessagePort[] ports = view.createWebMessageChannel();
            receiver = ports[0];
            receiver.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort port, WebMessage message) {
                    if (receiver == ports[0]) receive(message.getData());
                }
            });
            handler.postDelayed(expired, 120000);
            view.postWebMessage(new WebMessage("agentmux-attachment:" + link.group(1),
                    new WebMessagePort[]{ports[1]}), origin);
        } catch (RuntimeException e) {
            fail();
        }
        return true;
    }

    private void receive(String value) {
        try {
            if ("cancel".equals(value)) {
                close();
                return;
            }
            if (value == null) throw new IOException();
            if (bytes == null) {
                if (value.length() > 1024) throw new IOException();
                JSONObject meta = new JSONObject(value);
                filename = meta.getString("name");
                int size = meta.getInt("size");
                if (size < 1 || size > MAX_BYTES || filename.isEmpty() || filename.startsWith(".")
                        || filename.getBytes(StandardCharsets.UTF_8).length > 255
                        || filename.matches("(?s).*[\\\\/:*?\"<>|\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}].*")) throw new IOException();
                bytes = new byte[size];
                offset = 0;
            } else {
                if (value.length() > CHUNK * 4 / 3) throw new IOException();
                byte[] data = Base64.decode(value, Base64.NO_WRAP);
                if (data.length != Math.min(CHUNK, bytes.length - offset)) throw new IOException();
                System.arraycopy(data, 0, bytes, offset, data.length);
                offset += data.length;
            }
            if (offset < bytes.length) {
                receiver.postMessage(new WebMessage("next"));
            } else {
                receiver.postMessage(new WebMessage("received"));
                disconnect();
                picker.launch(filename);
            }
        } catch (RuntimeException | JSONException | IOException e) {
            fail();
        }
    }

    private void destination(Uri uri) {
        byte[] content = bytes;
        bytes = null;
        if (uri == null) return;
        if (content == null || !"content".equals(uri.getScheme())) {
            fail();
            return;
        }
        new Thread(() -> {
            boolean ok = false;
            try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException();
                out.write(content);
                ok = true;
            } catch (IOException | RuntimeException ignored) {
                ok = false;
            }
            int result = ok ? R.string.attachment_saved : R.string.attachment_failed;
            activity.runOnUiThread(() -> Toast.makeText(activity, result, Toast.LENGTH_LONG).show());
        }, "agentmux-attachment").start();
    }

    private void disconnect() {
        handler.removeCallbacks(expired);
        if (receiver != null) {
            receiver.close();
            receiver = null;
        }
    }

    void close() {
        disconnect();
        bytes = null;
        filename = null;
    }

    private void fail() {
        close();
        Toast.makeText(activity, R.string.attachment_failed, Toast.LENGTH_LONG).show();
    }
}
