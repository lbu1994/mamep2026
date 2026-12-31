package com.mamep2026.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

public final class SimulationActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        config = new CapConfig.Builder(this).setAndroidScheme("https")
            .setStartPath("/index.html?simulation=1").build();
        super.onCreate(savedInstanceState);
    }
}
