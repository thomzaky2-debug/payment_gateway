package com.nilepay.merchant.detection

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.nilepay.merchant.MerchantSession

/** Unexported receiver dedicated to internal keep-alive self-restarts. */
class DetectorRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val appContext = context?.applicationContext ?: return
        if (!isUserUnlocked(appContext)) return
        if (intent?.action != ACTION_RESTART_DETECTOR) return
        val session = MerchantSession(appContext)
        if (session.isSignedIn && session.hasDisclosureConsent) {
            DetectorKeepAliveService.ensureRunning(appContext)
            DetectorWork.heartbeatNow(appContext)
        }
    }

    companion object {
        const val ACTION_RESTART_DETECTOR = "com.nilepay.merchant.action.RESTART_DETECTOR"
    }
}
