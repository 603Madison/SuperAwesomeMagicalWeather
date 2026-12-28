package com.weather.server

import java.net.URI
import java.util.Locale

/**
 * Where a browser push subscription may point (docs/server-api.md "Notifications"). The server
 * POSTs to every stored endpoint, so an arbitrary URL would let anyone aim it at any host and port
 * — a private address included. Only the push services browsers actually hand out are accepted:
 * https on the default port, no user info, host equal to or under one of [HOSTS].
 */
object PushEndpoints {
    /**
     * Chrome, Edge-on-Android, Samsung Internet, Opera and Brave use Firebase (fcm.googleapis.com;
     * android.googleapis.com on old GCM subscriptions); Firefox uses Mozilla's autopush; Safari
     * (macOS and iOS home-screen apps) uses web.push.apple.com; Edge on Windows uses WNS
     * (wns2-<region>.notify.windows.com).
     */
    private val HOSTS = listOf(
        "fcm.googleapis.com",
        "android.googleapis.com",
        "updates.push.services.mozilla.com",
        "push.services.mozilla.com",
        "web.push.apple.com",
    )

    /** Hosts accepted only as subdomains (the WNS front doors are per region). */
    private val SUFFIX_ONLY = listOf("notify.windows.com")

    fun isAllowed(endpoint: String): Boolean {
        if (endpoint.length > 2_048) return false
        val uri = runCatching { URI(endpoint) }.getOrNull() ?: return false
        if (!uri.isAbsolute || uri.scheme?.lowercase(Locale.ROOT) != "https") return false
        if (uri.rawUserInfo != null || (uri.port != -1 && uri.port != 443)) return false
        val host = uri.host?.lowercase(Locale.ROOT)?.trimEnd('.') ?: return false
        return HOSTS.any { host == it || host.endsWith(".$it") } || SUFFIX_ONLY.any { host.endsWith(".$it") }
    }
}
