package com.zinmatt.business;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Opt-in "direct dial" for the auto-dialer.
 *
 * Without this the app hands a number to the phone's dialer (ACTION_VIEW
 * tel:), which still needs one tap on the green button per call. With the
 * CALL_PHONE permission the call is placed immediately (ACTION_CALL), and
 * with READ_PHONE_STATE the device reports when the call ends so the app can
 * ask for the result the moment the associate is back.
 *
 * Nothing here runs unless the web layer calls it, and every method fails
 * softly (the web layer falls back to the normal tel: hand-off) -- this class
 * must never be able to break normal app start-up.
 */
@CapacitorPlugin(
    name = "Dialer",
    permissions = {
        @Permission(alias = "phone", strings = { Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE })
    }
)
public class DialerPlugin extends Plugin {

    private PhoneStateListener legacyListener;
    private Object modernCallback;

    private boolean hasAccess() {
        return getPermissionState("phone") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void checkStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasAccess());
        call.resolve(result);
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (hasAccess()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("phone", call, "accessCallback");
    }

    @PermissionCallback
    private void accessCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasAccess());
        call.resolve(result);
    }

    @PluginMethod
    public void call(PluginCall call) {
        String number = call.getString("number");
        if (number == null || number.trim().isEmpty()) {
            call.reject("NO_NUMBER");
            return;
        }
        if (!hasAccess()) {
            call.reject("PERMISSION");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_CALL, Uri.fromParts("tel", number.trim(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (SecurityException e) {
            call.reject("PERMISSION");
        } catch (Exception e) {
            call.reject("FAILED");
        }
    }

    private void emitState(int state) {
        String name = state == TelephonyManager.CALL_STATE_RINGING
            ? "ringing"
            : state == TelephonyManager.CALL_STATE_OFFHOOK ? "offhook" : "idle";
        JSObject data = new JSObject();
        data.put("state", name);
        notifyListeners("callState", data);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void startCallStateWatcher(PluginCall call) {
        if (!hasAccess()) {
            call.reject("PERMISSION");
            return;
        }
        try {
            stopWatcher();
            TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
            if (tm == null) {
                call.reject("UNSUPPORTED");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                ModernCallback callback = new ModernCallback();
                tm.registerTelephonyCallback(getContext().getMainExecutor(), callback);
                modernCallback = callback;
            } else {
                legacyListener = new PhoneStateListener() {
                    @Override
                    public void onCallStateChanged(int state, String phoneNumber) {
                        emitState(state);
                    }
                };
                tm.listen(legacyListener, PhoneStateListener.LISTEN_CALL_STATE);
            }
            call.resolve();
        } catch (SecurityException e) {
            call.reject("PERMISSION");
        } catch (Exception e) {
            call.reject("FAILED");
        }
    }

    @PluginMethod
    public void stopCallStateWatcher(PluginCall call) {
        stopWatcher();
        call.resolve();
    }

    @SuppressWarnings("deprecation")
    private void stopWatcher() {
        try {
            TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
            if (tm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (modernCallback instanceof ModernCallback) {
                    tm.unregisterTelephonyCallback((ModernCallback) modernCallback);
                }
            } else if (legacyListener != null) {
                tm.listen(legacyListener, PhoneStateListener.LISTEN_NONE);
            }
        } catch (Exception ignored) {
            // nothing useful to do if the platform refuses to unregister
        } finally {
            modernCallback = null;
            legacyListener = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopWatcher();
        super.handleOnDestroy();
    }

    /** API 31+ replacement for PhoneStateListener; only loaded on those devices. */
    private class ModernCallback extends TelephonyCallback implements TelephonyCallback.CallStateListener {
        @Override
        public void onCallStateChanged(int state) {
            emitState(state);
        }
    }
}
