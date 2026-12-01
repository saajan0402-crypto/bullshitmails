package com.pandy.bullshitjobs;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;

/** 新着・認証コードの通知と、コードのコピー */
public class Notifier {

    static final String CH_SERVICE = "bsj_service";
    static final String CH_MAIL = "bsj_mail";
    static final String CH_OTP = "bsj_otp";

    static void ensureChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(CH_SERVICE) == null) {
            NotificationChannel ch = new NotificationChannel(CH_SERVICE, "受信待機中（常駐）", NotificationManager.IMPORTANCE_MIN);
            ch.setShowBadge(false);
            ch.setDescription("アプリを閉じても受信を続けるための通知です");
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CH_MAIL) == null) {
            NotificationChannel ch = new NotificationChannel(CH_MAIL, "新着メール", NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CH_OTP) == null) {
            NotificationChannel ch = new NotificationChannel(CH_OTP, "認証コード", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("ワンタイムパスワードのメールが届いたときの通知です");
            nm.createNotificationChannel(ch);
        }
    }

    static PendingIntent openApp(Context c, int req) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void handle(Context c, JSONObject m) {
        if (m == null) return;
        ensureChannels(c);
        String copy = m.isNull("copy") ? "" : m.optString("copy", "");
        if (!copy.isEmpty()) copyToClipboard(c, copy);
        JSONArray items = m.optJSONArray("items");
        if (items == null) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null) continue;
            String otp = it.isNull("otp") ? "" : it.optString("otp", "");
            String body = it.optString("body", "");
            int id = (int) (System.currentTimeMillis() % 100000000L) + i;
            Notification.Builder b = new Notification.Builder(c, otp.isEmpty() ? CH_MAIL : CH_OTP)
                .setSmallIcon(R.drawable.ic_stat_bsj)
                .setContentTitle(it.optString("title", "BullShitJobs"))
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setColor(0xFFFFE135)
                .setCategory(Notification.CATEGORY_EMAIL)
                .setContentIntent(openApp(c, id));
            if (!otp.isEmpty()) {
                Intent ci = new Intent(c, ActionReceiver.class).setAction(ActionReceiver.ACTION_COPY).putExtra("text", otp);
                PendingIntent pi = PendingIntent.getBroadcast(c, id, ci, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                b.addAction(new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_stat_bsj), "コードをコピー", pi).build());
                b.setTimeoutAfter(15 * 60 * 1000L);
            }
            try {
                nm.notify(id, b.build());
            } catch (SecurityException ignored) {
                // 通知が許可されていない
            }
        }
    }

    static void copyToClipboard(final Context c, final String text) {
        if (text == null || text.isEmpty()) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) c.getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("認証コード", text));
            } catch (Exception ignored) {}
        });
    }
}
