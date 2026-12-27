package com.nilepay.merchant.detection

import android.content.Context
import android.os.UserManager

/** Credential-encrypted storage (SharedPreferences, Keystore) is unavailable before unlock. */
internal fun isUserUnlocked(context: Context): Boolean {
    val um = context.getSystemService(Context.USER_SERVICE) as? UserManager ?: return true
    return um.isUserUnlocked
}
