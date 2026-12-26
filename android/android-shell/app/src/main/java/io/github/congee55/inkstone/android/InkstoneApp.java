// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
public final class InkstoneApp extends android.app.Application{
    @Override public void onCreate(){super.onCreate();UnifiedWorker.registerPlayCredential(DriveAuthorization::silent);}
}
