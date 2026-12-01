package com.pandy.bullshitjobs;

import android.content.Context;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import org.json.JSONObject;

/**
 * アプリ内の Node.js とつなぐ小さな窓口（127.0.0.1 のみ・合言葉つき）。
 * Node.js → 通知・コピー・状態表示 ／ ここ → 定期チェック・回線の切り替え・今すぐ受信
 */
public class LinkServer {

    private static LinkServer instance;

    public static synchronized LinkServer get(Context c) {
        if (instance == null) instance = new LinkServer(c.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final String token;
    private ServerSocket server;
    private volatile Socket client;
    private volatile BufferedWriter out;

    private LinkServer(Context c) {
        ctx = c;
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        token = sb.toString();
    }

    public synchronized void ensureStarted() throws IOException {
        if (server != null && !server.isClosed()) return;
        server = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(this::acceptLoop, "bsj-link");
        t.setDaemon(true);
        t.start();
    }

    public int port() {
        return server == null ? 0 : server.getLocalPort();
    }

    public String token() {
        return token;
    }

    public boolean isLinked() {
        return out != null;
    }

    private void acceptLoop() {
        while (true) {
            ServerSocket s = server;
            if (s == null || s.isClosed()) return;
            try {
                Socket sock = s.accept();
                handle(sock);
            } catch (IOException e) {
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }
    }

    private void handle(final Socket sock) {
        Thread t = new Thread(() -> {
            try {
                sock.setKeepAlive(true);
                BufferedReader r = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8));
                BufferedWriter w = new BufferedWriter(new OutputStreamWriter(sock.getOutputStream(), StandardCharsets.UTF_8));
                String first = r.readLine();
                if (first == null) return;
                JSONObject hello = new JSONObject(first);
                if (!"hello".equals(hello.optString("type")) || !token.equals(hello.optString("token"))) return;
                synchronized (LinkServer.this) {
                    Socket old = client;
                    client = sock;
                    out = w;
                    if (old != null && old != sock) {
                        try {
                            old.close();
                        } catch (IOException ignored) {}
                    }
                }
                String line;
                while ((line = r.readLine()) != null) {
                    try {
                        onMessage(new JSONObject(line));
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {
                // 切断
            } finally {
                synchronized (LinkServer.this) {
                    if (client == sock) {
                        client = null;
                        out = null;
                    }
                }
                try {
                    sock.close();
                } catch (IOException ignored) {}
            }
        }, "bsj-link-client");
        t.setDaemon(true);
        t.start();
    }

    private void onMessage(JSONObject m) {
        String type = m.optString("type");
        if ("notify".equals(type)) Notifier.handle(ctx, m);
        else if ("status".equals(type)) MailService.updateText(ctx, m.optString("text"));
    }

    /** Node.js へ合図を送る（tick / network / refresh） */
    public void send(final String type) {
        final BufferedWriter w = out;
        if (w == null) return;
        Thread t = new Thread(() -> {
            try {
                synchronized (w) {
                    w.write("{\"type\":\"" + type + "\"}\n");
                    w.flush();
                }
            } catch (IOException ignored) {}
        });
        t.setDaemon(true);
        t.start();
    }
}
