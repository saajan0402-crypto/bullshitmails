package com.pandy.bullshitjobs;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;

/**
 * アプリを閉じても受信を続けるための常駐サービス。
 * 通知欄に「受信待機中」を出し、回線の切り替えと10分ごとの確認を Node.js に知らせる。
 */
public class MailService extends Service {

    static volatile boolean running = false;
    static final int ID = 1;
    private static volatile String text = "受信待機中";
    private ConnectivityManager.NetworkCallback netCb;

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        Notifier.ensureChannels(this);
        registerNetwork();
        TickReceiver.schedule(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = build(this);
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(ID, n);
        }
        return START_STICKY;
    }

    static Notification build(Context c) {
        Intent ri = new Intent(c, ActionReceiver.class).setAction(ActionReceiver.ACTION_REFRESH);
        PendingIntent rp = PendingIntent.getBroadcast(c, 1, ri, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(c, Notifier.CH_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_bsj)
            .setContentTitle("BullShitJobs")
            .setContentText(text)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(Notifier.openApp(c, 0))
            .addAction(new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_stat_bsj), "今すぐ受信", rp).build())
            .build();
    }

    static void updateText(Context c, String t) {
        if (t == null || t.isEmpty() || t.equals(text)) return;
        text = t;
        if (!running) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        try {
            nm.notify(ID, build(c));
        } catch (SecurityException ignored) {}
    }

    private void registerNetwork() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        netCb = new ConnectivityManager.NetworkCallback() {
            private long last = 0;
            private boolean first = true;

            @Override
            public void onAvailable(Network network) {
                // 登録直後の1回目は今の回線なので無視。Wi-Fi ⇄ モバイル回線の切り替えでつなぎ直す
                if (first) {
                    first = false;
                    return;
                }
                long now = System.currentTimeMillis();
                if (now - last < 3000) return;
                last = now;
                LinkServer.get(MailService.this).send("network");
            }
        };
        try {
            cm.registerDefaultNetworkCallback(netCb);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            if (cm != null && netCb != null) cm.unregisterNetworkCallback(netCb);
        } catch (Exception ignored) {}
        TickReceiver.cancel(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
