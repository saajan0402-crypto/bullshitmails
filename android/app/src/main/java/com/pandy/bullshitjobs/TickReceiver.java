package com.pandy.bullshitjobs;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import android.os.SystemClock;

/** 10分ごとに Node.js に「確認して」と合図する（省電力中でも接続が切れたままにならないように） */
public class TickReceiver extends BroadcastReceiver {

    static final long INTERVAL = 10 * 60 * 1000L;

    static PendingIntent pending(Context c) {
        Intent i = new Intent(c, TickReceiver.class);
        return PendingIntent.getBroadcast(c, 7, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + INTERVAL, pending(c));
    }

    static void cancel(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am != null) am.cancel(pending(c));
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        PowerManager pm = c.getSystemService(PowerManager.class);
        if (pm != null) {
            PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bullshitjobs:tick");
            wl.acquire(25 * 1000L);
        }
        LinkServer.get(c).send("tick");
        if (MailService.running) schedule(c);
    }
}
