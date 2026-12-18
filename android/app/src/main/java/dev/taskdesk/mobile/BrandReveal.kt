package dev.taskdesk.mobile

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/** v0.6.0 brand & rebrand reveal rules (shared with web/brand.ts and iOS BrandReveal.swift via web/brand.cases.json). */
enum class Brand(val wire: String) {
    TASKDESK("taskdesk"),
    DREAMSHIFT("dreamshift"),
}

enum class BrandOverride(val wire: String) {
    REVEAL("reveal"),
    TASKDESK("taskdesk"),
    DREAMSHIFT("dreamshift"),
}

data class BrandDecision(val brand: Brand, val showReveal: Boolean)

object BrandRules {
    fun decide(existingUser: Boolean, revealed: Boolean, override: BrandOverride? = null): BrandDecision {
        if (override == BrandOverride.REVEAL) return BrandDecision(Brand.TASKDESK, true)
        if (override == BrandOverride.TASKDESK) return BrandDecision(Brand.TASKDESK, false)
        if (override == BrandOverride.DREAMSHIFT) return BrandDecision(Brand.DREAMSHIFT, false)
        if (revealed) return BrandDecision(Brand.DREAMSHIFT, false)
        if (!existingUser) return BrandDecision(Brand.DREAMSHIFT, false)
        return BrandDecision(Brand.TASKDESK, true)
    }

    fun parseOverride(raw: String?): BrandOverride? = when (raw?.trim()?.lowercase()) {
        "reveal" -> BrandOverride.REVEAL
        "taskdesk" -> BrandOverride.TASKDESK
        "dreamshift" -> BrandOverride.DREAMSHIFT
        else -> null
    }
}

/** Persists local v0.6.0 reveal state on this Android device. */
object BrandPrefs {
    private const val FILE = "brand_reveal"
    private const val KEY_REVEALED = "revealed"
    private const val KEY_FRESH = "fresh_install"

    fun isRevealed(ctx: Context): Boolean =
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean(KEY_REVEALED, false)

    fun setRevealed(ctx: Context, value: Boolean) {
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean(KEY_REVEALED, value).apply()
    }

    fun isFreshInstall(ctx: Context): Boolean =
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean(KEY_FRESH, false)

    fun setFreshInstall(ctx: Context, value: Boolean) {
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean(KEY_FRESH, value).apply()
    }
}

/** Switches the launcher icon and label between .LauncherTaskdesk and .LauncherDreamshift via activity-alias. */
object BrandIcon {
    private const val ALIAS_TASKDESK = "dev.taskdesk.mobile.LauncherTaskdesk"
    private const val ALIAS_DREAMSHIFT = "dev.taskdesk.mobile.LauncherDreamshift"

    fun apply(ctx: Context, brand: Brand) {
        val pm = ctx.packageManager
        val enable = ComponentName(ctx.packageName, if (brand == Brand.DREAMSHIFT) ALIAS_DREAMSHIFT else ALIAS_TASKDESK)
        val disable = ComponentName(ctx.packageName, if (brand == Brand.DREAMSHIFT) ALIAS_TASKDESK else ALIAS_DREAMSHIFT)
        // Enable target alias first, then disable the previous alias with DONT_KILL_APP so the session stays alive.
        if (pm.getComponentEnabledSetting(enable) != PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
            pm.setComponentEnabledSetting(enable, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
        }
        if (pm.getComponentEnabledSetting(disable) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
            pm.setComponentEnabledSetting(disable, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
        }
    }
}
