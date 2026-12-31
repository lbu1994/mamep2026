package com.mamep2026.app;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MamepSimulation")
public final class SimulationPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        if (!Integer.valueOf(1).equals(call.getInt("version"))) {
            call.reject("Invalid simulation request");
            return;
        }
        try {
            getActivity().startActivity(new Intent(getActivity(), SimulationActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Cannot open simulation", error);
        }
    }
}
