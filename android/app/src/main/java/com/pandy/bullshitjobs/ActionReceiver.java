package com.pandy.bullshitjobs;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.widget.Toast;

/** 通知のボタン（コードをコピー／今すぐ受信） */
public class ActionReceiver extends BroadcastReceiver {

    static final String ACTION_COPY = "com.pandy.bullshitjobs.COPY";
    static final String ACTION_REFRESH = "com.pandy.bullshitjobs.REFRESH";

    @Override
    public void onReceive(Context c, Intent i) {
        String action = i.getAction();
        if (ACTION_COPY.equals(action)) {
            Notifier.copyToClipboard(c, i.getStringExtra("text"));
            // Android 13 以降は「コピーしました」を本体が表示する
            if (Build.VERSION.SDK_INT < 33) Toast.makeText(c, "認証コードをコピーしました", Toast.LENGTH_SHORT).show();
        } else if (ACTION_REFRESH.equals(action)) {
            LinkServer.get(c).send("refresh");
            Toast.makeText(c, "受信を確認しています", Toast.LENGTH_SHORT).show();
        }
    }
}
