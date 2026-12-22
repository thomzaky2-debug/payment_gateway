package com.nilepay.merchant.detection

import android.app.Notification
import android.content.Context
import android.os.PowerManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.workDataOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

class InstaPayNotificationListener : NotificationListenerService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        connected = true
        DetectorKeepAliveService.ensureRunning(this)
        super.onListenerConnected()
    }

    override fun onListenerDisconnected() {
        connected = false
        requestRebind(android.content.ComponentName(this, javaClass))
        super.onListenerDisconnected()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val session = com.nilepay.merchant.MerchantSession(this)
        if (!session.hasDisclosureConsent || !session.isSignedIn || session.deviceToken.isNullOrBlank()) return
        val isInstaPay = InstaPayParser.isSupportedPackage(sbn.packageName)
        if (!isInstaPay && sbn.packageName !in smsPackages) return
        if (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0 && !isInstaPay) return
        val extras = sbn.notification?.extras ?: return
        val parsed = if (isInstaPay) InstaPayParser.parse(listOfNotNull(
            extras.getCharSequence(Notification.EXTRA_TITLE),
            extras.getCharSequence(Notification.EXTRA_TEXT),
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT),
            extras.getCharSequence(Notification.EXTRA_SUB_TEXT),
            sbn.notification?.tickerText
        ).joinToString(" ")) else null
        val walletReceipt = if (!isInstaPay) vodafoneReceipt(sbn.notification) else null
        if (parsed == null && walletReceipt == null) return
        val merchantKey = session.detectionMerchantKey ?: return
        val eventId = InstaPayParser.eventId(sbn.packageName, sbn.postTime, sbn.key)
        val wakeLock = (getSystemService(Context.POWER_SERVICE) as? PowerManager)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NilePay:PaymentDetectorWakeLock")
            ?.apply { setReferenceCounted(false) }
        try {
            wakeLock?.acquire(10_000L)
        } catch (_: Exception) {
        }
        scope.launch {
            try {
                val session = com.nilepay.merchant.MerchantSession(this@InstaPayNotificationListener)
                if (!session.hasDisclosureConsent || !session.isSignedIn || session.deviceToken.isNullOrBlank()) return@launch
                if (merchantKey != session.detectionMerchantKey) return@launch
                session.recordDetection()
                val dao = DetectionDatabase.get(this@InstaPayNotificationListener).events()
                dao.deleteOlderThan(System.currentTimeMillis() - TimeUnit.DAYS.toMillis(7))
                val overflow = dao.count() - 499
                if (overflow > 0) dao.deleteOldest(overflow)
                val inserted = dao.insert(
                    PendingPaymentEvent(
                        eventId = eventId,
                        amountEgp = walletReceipt?.let { it.amountCents / 100.0 } ?: parsed!!.amountEgp,
                        senderHandle = walletReceipt?.senderPhone ?: parsed!!.senderHandle,
                        reference = walletReceipt?.reference ?: parsed?.reference,
                        notificationTimestamp = walletReceipt?.occurredAt?.toString() ?: InstaPayParser.timestamp(sbn.postTime),
                        deviceId = session.tokens.getDeviceId(),
                        appVersion = com.nilepay.merchant.BuildConfig.VERSION_NAME,
                        androidVersion = android.os.Build.VERSION.RELEASE,
                        paymentMethod = if (walletReceipt == null) "INSTAPAY" else "VODAFONE_CASH",
                        recipientPhone = walletReceipt?.recipientPhone,
                        merchantKey = merchantKey
                    )
                )
                if (inserted != -1L) enqueueUpload(eventId)
            } finally {
                try {
                    if (wakeLock?.isHeld == true) wakeLock.release()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun vodafoneReceipt(notification: Notification): VodafoneCashReceipt? {
        val messaging = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
        if (messaging != null) {
            if (messaging.isGroupConversation) return null
            val message = messaging.messages.lastOrNull() ?: return null
            if (message.person?.name?.toString()?.trim() != "VF-Cash") return null
            return VodafoneCashParser.parse(message.text?.toString() ?: return null)
        }
        val extras = notification.extras ?: return null
        if (extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() != "VF-Cash") return null
        return sequenceOf(Notification.EXTRA_BIG_TEXT, Notification.EXTRA_TEXT)
            .mapNotNull { extras.getCharSequence(it)?.toString()?.let(VodafoneCashParser::parse) }
            .firstOrNull()
    }

    private fun enqueueUpload(eventId: String) {
        val request = OneTimeWorkRequestBuilder<PaymentUploadWorker>()
            .setInputData(workDataOf("eventId" to eventId))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .apply {
                // Pre-Android 12 expedited work requires foreground information;
                // these workers use normal scheduling on older devices instead.
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                    setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                }
            }
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(this).enqueueUniqueWork("payment-$eventId", ExistingWorkPolicy.KEEP, request)
    }

    companion object {
        @Volatile var connected: Boolean = false
        private val smsPackages = setOf(
            "com.google.android.apps.messaging", "com.samsung.android.messaging",
            "com.android.mms", "com.xiaomi.mms"
        )
    }
}
