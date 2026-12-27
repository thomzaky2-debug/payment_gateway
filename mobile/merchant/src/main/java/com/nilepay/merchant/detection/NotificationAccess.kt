package com.nilepay.merchant.detection

import android.content.ComponentName
import android.content.Context
import android.provider.Settings

/**
 * Whether this app's notification listener is actually enabled.
 *
 * The heartbeat is scheduled by WorkManager and runs whether or not the listener
 * is bound to the service, so without this check a phone whose notification
 * access was revoked keeps reporting in and looks identical to a quiet one.
 *
 * One implementation for the whole app: the detector screen reads the same
 * answer the heartbeat sends.
 */
object NotificationAccess {
    private const val ENABLED_LISTENERS = "enabled_notification_listeners"

    fun isEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, ENABLED_LISTENERS).orEmpty()
        val component = ComponentName(context, InstaPayNotificationListener::class.java)
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == component }
    }
}
