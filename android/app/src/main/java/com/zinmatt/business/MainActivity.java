package com.zinmatt.business;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App-local plugin: must be registered before super.onCreate().
        registerPlugin(DialerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
