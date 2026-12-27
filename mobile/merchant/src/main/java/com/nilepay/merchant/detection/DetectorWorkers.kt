package com.nilepay.merchant.detection

import android.content.Context
import android.os.Build
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.Constraints
import androidx.work.BackoffPolicy
import androidx.work.OutOfQuotaPolicy
import androidx.work.workDataOf
import com.nilepay.core.network.NetworkFactory
import com.nilepay.merchant.BuildConfig
import com.nilepay.merchant.MerchantSession
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class PaymentUploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val eventId = inputData.getString("eventId") ?: return Result.failure()
        val dao = DetectionDatabase.get(applicationContext).events()
        val event = dao.find(eventId) ?: return Result.success()
        if (event.needsAttention) return Result.failure()
        val session = MerchantSession(applicationContext)
        if (!session.hasDisclosureConsent || !session.isSignedIn) return Result.failure()
        if (event.createdAt < System.currentTimeMillis() - TimeUnit.DAYS.toMillis(7)) {
            // Past the window the server would ignore it anyway, but a drop is still a
            // payment the merchant never saw: count it.
            session.recordDroppedNotifications(1)
            dao.delete(eventId)
            return Result.success()
        }
        if (event.merchantKey == null) {
            dao.delete(eventId)
            return Result.success()
        }
        val identity = session.detectorIdentity() ?: return Result.failure()
        // Cross-account receipts stay preserved in Room (never uploaded under another
        // merchant's token) and are surfaced on the Health screen via countForOtherMerchants.
        if (event.merchantKey != identity.merchantKey) return Result.success()
        val vodafone = event.paymentMethod == "VODAFONE_CASH"
        val json = JSONObject()
            .put("amountEgp", event.amountEgp)
            .put("senderHandle", event.senderHandle)
            .put("reference", event.reference)
            .put("notificationTimestamp", event.notificationTimestamp)
            .put("deviceId", event.deviceId)
            .put("appVersion", event.appVersion)
            .put("androidVersion", event.androidVersion)
            .put("eventId", event.eventId)
        if (vodafone) {
            json.remove("senderHandle")
            json.remove("amountEgp")
            json.remove("notificationTimestamp")
            json.put("senderPhone", event.senderHandle)
                .put("recipientPhone", event.recipientPhone)
                .put("amountCents", java.math.BigDecimal.valueOf(event.amountEgp).movePointRight(2).longValueExact())
                .put("occurredAt", event.notificationTimestamp)
        }
        val endpoint = if (vodafone) "vodafone-cash" else "instapay"
        val request = Request.Builder()
            .url("${BuildConfig.API_BASE_URL.trimEnd('/')}/api/webhooks/$endpoint")
            .header("Authorization", "Bearer ${identity.token}")
            .header("X-Instapay-Event-Id", event.eventId)
            .post(json.toString().toRequestBody("application/json".toMediaType()))
            .build()
        return try {
            // Device credentials are independent of the merchant access-token family. Using the
            // authenticated client here would incorrectly try to refresh a merchant token when a
            // device credential is rejected.
            OkHttpClient()
                .newCall(request).execute().use { response ->
                    when {
                        response.isSuccessful -> { dao.delete(eventId); Result.success() }
                        response.code == 429 || response.code >= 500 -> Result.retry()
                        // A rejected device credential is not a bad payment: the queued
                        // receipt stays and is retried once the phone holds a working
                        // credential again (see retryQueued).
                        response.code == 401 || response.code == 403 -> {
                            dao.markAttention(eventId, DetectorWork.AUTH_ERROR)
                            Result.failure()
                        }
                        else -> { dao.markAttention(eventId, "HTTP ${response.code}"); Result.failure() }
                    }
                }
        } catch (_: Exception) { Result.retry() }
    }
}

class HeartbeatWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val session = MerchantSession(applicationContext)
        if (!session.isSignedIn || !session.hasDisclosureConsent) return Result.success()
        DetectorKeepAliveService.ensureRunning(applicationContext)
        return if (DetectorWork.sendHeartbeatSync(applicationContext)) Result.success() else Result.retry()
    }
}

object DetectorWork {
    fun sendHeartbeatSync(context: Context): Boolean {
        val appContext = context.applicationContext
        val session = MerchantSession(appContext)
        if (!session.isSignedIn) return false
        val consentGranted = session.hasDisclosureConsent
        val effectiveListener = NotificationAccess.isEnabled(appContext) && consentGranted
        val body = JSONObject()
            .put("deviceId", session.tokens.getDeviceId())
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("androidVersion", Build.VERSION.RELEASE)
            // Detection failures travel with the heartbeat so a rail that stops
            // understanding notifications shows up instead of going quiet.
            .put("unreadNotifications", session.unreadNotifications)
            .put("droppedNotifications", session.droppedNotifications)
            // Whether disclosure consent is current and notification access is enabled.
            // Without both, the dashboard cannot tell a quiet phone from a stopped listener.
            .put("consentGranted", consentGranted)
            .put("listenerEnabled", effectiveListener)
        val request = Request.Builder()
            .url("${BuildConfig.API_BASE_URL.trimEnd('/')}/api/settings/detector/heartbeat")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
        return try {
            session.gatewayClient.executeAuthenticated(request).use {
                if (it.isSuccessful) {
                    session.recordHeartbeat()
                    session.recordListenerEnabled(effectiveListener)
                    true
                } else false
            }
        } catch (_: Exception) {
            false
        }
    }

    fun scheduleHeartbeat(context: Context) {
        val request = PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            "nilepay-heartbeat",
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
    }

    fun heartbeatNow(context: Context) {
        WorkManager.getInstance(context).enqueue(
            OneTimeWorkRequestBuilder<HeartbeatWorker>()
                .apply {
                // Pre-Android 12 expedited work requires foreground information;
                // these workers use normal scheduling on older devices instead.
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                    setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                }
            }
                .build()
        )
    }

    const val AUTH_ERROR = "AUTH"

    internal fun isCredentialError(lastError: String?): Boolean =
        lastError == AUTH_ERROR || lastError == "HTTP 401" || lastError == "HTTP 403"

    /** Permanent failures stay flagged; only a rejected credential heals with a new one. */
    internal fun shouldRetry(lastError: String?, credentialOk: Boolean): Boolean = when {
        lastError == null -> true
        isCredentialError(lastError) -> credentialOk
        lastError == "HTTP 408" || lastError == "HTTP 429" -> true
        lastError.startsWith("HTTP 5") -> true
        else -> false
    }

    suspend fun retryQueued(context: Context, credentialOk: Boolean = false): Int {
        val merchantKey = MerchantSession(context).detectorIdentity()?.merchantKey ?: return 0
        val dao = DetectionDatabase.get(context).events()
        var retried = 0
        dao.forMerchant(merchantKey).forEach { event ->
            if (!shouldRetry(event.lastError, credentialOk)) return@forEach
            dao.clearAttention(event.eventId)
            val request = OneTimeWorkRequestBuilder<PaymentUploadWorker>()
                .setInputData(workDataOf("eventId" to event.eventId))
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
            WorkManager.getInstance(context).enqueueUniqueWork(
                "payment-${event.eventId}", ExistingWorkPolicy.KEEP, request
            )
            retried++
        }
        return retried
    }
}
