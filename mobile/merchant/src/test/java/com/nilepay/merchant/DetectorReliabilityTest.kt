package com.nilepay.merchant

import android.app.Application
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.room.Room
import com.nilepay.designsystem.theme.NilePayTheme
import com.nilepay.merchant.detection.DetectionDatabase
import com.nilepay.merchant.detection.DetectorBootReceiver
import com.nilepay.merchant.detection.DetectorRestartReceiver
import com.nilepay.merchant.detection.DetectorWork
import com.nilepay.merchant.detection.PendingPaymentEvent
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "w360dp-h760dp-mdpi")
class DetectorReliabilityTest {
    @get:Rule val compose = createComposeRule()
    private val context get() = RuntimeEnvironment.getApplication()

    @Test fun shouldRetryDistinguishesCredentialAndPermanentErrors() {
        assertFalse(DetectorWork.shouldRetry(DetectorWork.AUTH_ERROR, credentialOk = false))
        assertFalse(DetectorWork.shouldRetry("HTTP 401", credentialOk = false))
        assertFalse(DetectorWork.shouldRetry("HTTP 403", credentialOk = false))

        assertTrue(DetectorWork.shouldRetry(DetectorWork.AUTH_ERROR, credentialOk = true))
        assertTrue(DetectorWork.shouldRetry("HTTP 401", credentialOk = true))
        assertTrue(DetectorWork.shouldRetry("HTTP 403", credentialOk = true))

        assertFalse(DetectorWork.shouldRetry("HTTP 400", credentialOk = false))
        assertFalse(DetectorWork.shouldRetry("HTTP 400", credentialOk = true))

        assertTrue(DetectorWork.shouldRetry(null, credentialOk = false))
        assertTrue(DetectorWork.shouldRetry("HTTP 429", credentialOk = false))
        assertTrue(DetectorWork.shouldRetry("HTTP 503", credentialOk = false))
    }

    @Test fun countForOtherMerchantsSurfacesStrandedReceipts() = runBlocking {
        val db = Room.inMemoryDatabaseBuilder(context, DetectionDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        try {
            val dao = db.events()
            val base = PendingPaymentEvent(
                eventId = "evt-a",
                amountEgp = 100.0,
                senderHandle = "payer@instapay",
                reference = "REF1",
                notificationTimestamp = "2026-12-27T12:00:00Z",
                deviceId = "dev-1",
                appVersion = "1.4.0",
                androidVersion = "14",
                merchantKey = "merchant-a"
            )
            dao.insert(base)
            dao.insert(base.copy(eventId = "evt-b", merchantKey = "merchant-b"))

            assertEquals(1, dao.countForOtherMerchants("merchant-b"))
            assertEquals(1, dao.countForOtherMerchants("merchant-a"))

            dao.delete("evt-a")
            assertEquals(0, dao.countForOtherMerchants("merchant-b"))
        } finally {
            db.close()
        }
    }

    @Test fun bootReceiverIgnoresCustomAndLockedBootActions() {
        val receiver = DetectorBootReceiver()
        receiver.onReceive(context, Intent(DetectorRestartReceiver.ACTION_RESTART_DETECTOR))
        receiver.onReceive(context, Intent(Intent.ACTION_LOCKED_BOOT_COMPLETED))
    }

    @Test fun disclosureVersionConstantMatchesStoredConsent() {
        val prefs = context.getSharedPreferences("nilepay_merchant_state", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        val session = MerchantSession(context)
        assertFalse(session.hasDisclosureConsent)

        session.recordConsent()
        assertEquals(MerchantSession.DISCLOSURE_VERSION, prefs.getInt("disclosure_version", 0))
        assertTrue(MerchantSession(context).hasDisclosureConsent)

        prefs.edit().putInt("disclosure_version", MerchantSession.DISCLOSURE_VERSION - 1).commit()
        assertFalse(MerchantSession(context).hasDisclosureConsent)
    }

    @Test fun detectorContentHidesRawAuthCodeAndShowsSignInAction() {
        compose.setContent {
            NilePayTheme(storeStyle = true) {
                DetectorContent(
                    contentPadding = PaddingValues(),
                    notificationAccess = true,
                    batteryUnrestricted = true,
                    listenerConnected = true,
                    serviceActive = true,
                    queuedEvents = 2,
                    attentionEvents = 2,
                    lastDetectedAt = 1793556000000,
                    lastHeartbeatAt = 1793556000000,
                    retrying = false,
                    retryFeedback = null,
                    uploadError = "HTTP 403",
                    diagnosticsAt = 1793556000000,
                    onOpenSettings = {},
                    onAllowUnrestrictedBattery = {},
                    onRetryQueue = {},
                    onReconnect = {},
                    credentialRejected = true,
                    otherAccountQueuedEvents = 2,
                    postNotificationsGranted = false
                )
            }
        }
        compose.onNodeWithText("Phone credential rejected").assertIsDisplayed()
        compose.onNodeWithText("Sign in again").assertIsDisplayed()
        compose.onNodeWithText("HTTP 403", substring = true).assertDoesNotExist()
        compose.onNodeWithText("AUTH", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Other account receipts").assertIsDisplayed()
        compose.onNodeWithText("Enable app notifications").assertExists()
    }
}
