package com.nilepay.merchant

import android.app.Application
import dagger.hilt.android.HiltAndroidApp
import com.nilepay.merchant.detection.DetectorKeepAliveService
import com.nilepay.merchant.detection.DetectorWork
import com.nilepay.merchant.detection.isUserUnlocked

@HiltAndroidApp
class MerchantApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (!isUserUnlocked(this)) return
        DetectorWork.scheduleHeartbeat(this)
        DetectorKeepAliveService.ensureRunning(this)
    }
}
