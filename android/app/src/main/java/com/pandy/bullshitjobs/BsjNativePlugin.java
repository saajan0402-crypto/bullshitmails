package com.pandy.bullshitjobs;

import android.Manifest;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.Window;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** 画面（WebView）から呼ぶ、BullShitJobs 独自の Android 機能 */
@CapacitorPlugin(
    name = "BsjNative",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class BsjNativePlugin extends Plugin {

    private static final String KS_ALIAS = "bsj_master_wrap";
    private static final String PREFS = "bsj";

    /** パスワードなどを暗号化する鍵（端末の Android Keystore で守る） */
    @PluginMethod
    public void getMasterKey(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("key", masterKey(getContext()));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("暗号鍵を用意できませんでした: " + e.getMessage(), e);
        }
    }

    static synchronized String masterKey(Context ctx) throws Exception {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KS_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(
                new KeyGenParameterSpec.Builder(KS_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            );
            kg.generateKey();
            sp.edit().remove("wrapped").commit();
        }
        SecretKey wrapKey = (SecretKey) ks.getKey(KS_ALIAS, null);
        String wrapped = sp.getString("wrapped", null);
        if (wrapped != null) {
            byte[] all = Base64.decode(wrapped, Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, wrapKey, new GCMParameterSpec(128, all, 0, 12));
            byte[] raw = c.doFinal(all, 12, all.length - 12);
            return Base64.encodeToString(raw, Base64.NO_WRAP);
        }
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, wrapKey);
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(raw);
        byte[] all = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, all, 0, iv.length);
        System.arraycopy(ct, 0, all, iv.length, ct.length);
        sp.edit().putString("wrapped", Base64.encodeToString(all, Base64.NO_WRAP)).commit();
        return Base64.encodeToString(raw, Base64.NO_WRAP);
    }

    /** 常駐受信を始め、Node.js とつなぐための番号と合言葉を返す */
    @PluginMethod
    public void startService(PluginCall call) {
        try {
            LinkServer link = LinkServer.get(getContext());
            link.ensureStarted();
            Intent i = new Intent(getContext(), MailService.class);
            getContext().startForegroundService(i);
            JSObject r = new JSObject();
            r.put("port", link.port());
            r.put("token", link.token());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("常駐受信を開始できませんでした: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MailService.class));
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }

    private JSObject statusObject() {
        JSObject r = new JSObject();
        r.put("service", MailService.running);
        r.put("linked", LinkServer.get(getContext()).isLinked());
        r.put("notifications", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        r.put("batteryExempt", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        return r;
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsCallback");
            return;
        }
        call.resolve(statusObject());
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        call.resolve(statusObject());
    }

    /** 電池の最適化の対象から外す（深い省電力中も受信が遅れにくくなる） */
    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            i.setData(Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(i);
        } catch (Exception e) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception ignored) {}
        }
        call.resolve(statusObject());
    }

    /** 常駐していないときに、画面側から通知を出す */
    @PluginMethod
    public void notify(PluginCall call) {
        Notifier.handle(getContext(), call.getData());
        call.resolve();
    }

    @PluginMethod
    public void copyText(PluginCall call) {
        String text = call.getString("text", "");
        try {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("BullShitJobs", text));
            call.resolve();
        } catch (Exception e) {
            call.reject("コピーできませんでした", e);
        }
    }

    /**
     * 普通のブラウザ（Chrome）で開く。アプリ内ブラウザ（Custom Tabs）だと APK のダウンロードが
     * 途中で止まることがあるため、更新のダウンロードはこちらを使う。
     */
    @PluginMethod
    public void openInBrowser(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("https のURLだけ開けます");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("ブラウザを開けませんでした", e);
        }
    }

    /** 画面のライト／ナイトに合わせて、上下のバーの色を変える */
    @PluginMethod
    public void setTheme(PluginCall call) {
        final boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        getActivity().runOnUiThread(() -> {
            Window w = getActivity().getWindow();
            w.getDecorView().setBackgroundColor(dark ? Color.parseColor("#111214") : Color.parseColor("#F6F6F3"));
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            c.setAppearanceLightStatusBars(!dark);
            c.setAppearanceLightNavigationBars(!dark);
        });
        call.resolve();
    }
}
