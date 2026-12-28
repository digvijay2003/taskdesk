package dev.taskdesk.mobile

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * The node's loopback listeners for the local browser (mesh/meshclient/preview.go, gomobile `Mobile.preview*`): the
 * WebView loads a task's files and shared pages from `http://127.0.0.1:<port>/…` with its own network stack, and the
 * listener adds the bearer token and carries the request to the server through the Dreamshift network. The listeners
 * belong to the process, not to the node: their ports stay the same when the node restarts (the listener answers 502
 * with `X-Taskdesk-Net-Error` while it has no node).
 */
interface PreviewNode {
    /** A share's listener: its port and the one-time token of its open address. */
    data class Share(val port: Int, val token: String)

    /** The port of the files listener; starts the node when it is not running. */
    suspend fun files(): Int

    /** The listener of a share (the same one while another page of this app has it open too). */
    suspend fun share(id: String): Share

    /** This page is done with a share: its listener ends with the last page that had it. */
    fun release(id: String)
}

/** The real node for a pairing on the Dreamshift network. */
class MeshPreviewNode(
    private val link: MeshLink,
    private val bearer: String,
    private val backend: Backend = GoBackend,
    /** The node must run before a listener does (it starts it when it is not running); apart for tests. */
    private val ensure: suspend () -> Unit = { MeshNode.ensure(link, null) },
) : PreviewNode {
    /** The gomobile calls, apart for tests. */
    interface Backend {
        fun files(bearer: String): Int
        fun share(id: String, bearer: String): String
        fun closeShare(id: String)
    }

    private object GoBackend : Backend {
        override fun files(bearer: String): Int = dev.taskdesk.mesh.mobile.Mobile.previewFiles(bearer).toInt()
        override fun share(id: String, bearer: String): String = dev.taskdesk.mesh.mobile.Mobile.previewShare(id, bearer)
        override fun closeShare(id: String) = dev.taskdesk.mesh.mobile.Mobile.previewCloseShare(id)
    }

    override suspend fun files(): Int {
        ensure()
        return withContext(Dispatchers.IO) { backend.files(bearer) }
    }

    override suspend fun share(id: String): PreviewNode.Share {
        ensure()
        return withContext(Dispatchers.IO) {
            val o = Json.parseToJsonElement(backend.share(id, bearer)).jsonObject
            val s = PreviewNode.Share(o.getValue("port").jsonPrimitive.int, o.getValue("token").jsonPrimitive.content)
            synchronized(held) { held.merge(id, 1, Int::plus) }
            s
        }
    }

    override fun release(id: String) {
        val last = synchronized(held) {
            val had = held[id] ?: return
            if (had <= 1) { held.remove(id); true } else { held[id] = had - 1; false }
        }
        if (last) runCatching { backend.closeShare(id) }
    }

    internal companion object {
        /** Pages of this app that have each share open: the share's listener ends with the last one. */
        internal val held = HashMap<String, Int>()
    }
}

/** No node (not connected, or a pairing without the Dreamshift network): the listeners cannot start. */
object NoPreviewNode : PreviewNode {
    override suspend fun files(): Int = throw java.io.IOException(tr("not connected"))
    override suspend fun share(id: String): PreviewNode.Share = throw java.io.IOException(tr("not connected"))
    override fun release(id: String) {}
}

/**
 * One local browser page's use of the listeners: turns an address in the app's form (`Previews.resolve`) into the one
 * the WebView loads, remembers which loopback ports are this page's own (the only ones it may stay on) and gives
 * every share back when the page closes. Navigating inside a share keeps it; only [close] releases.
 */
class PreviewSession(private val node: PreviewNode) {
    private val lock = Any()
    private var filesPort: Int? = null
    private val shares = HashMap<String, PreviewNode.Share>()
    private var closed = false

    /** The address the WebView loads for `app` (the app's form: a path of a task's files, a share link, a web address), null when it is none of those. */
    suspend fun load(app: String, net: NetLinks.Ctx = NetLinks.NO_CTX): String? {
        val resolved = Previews.resolve(app, net) ?: return null
        return when (val r = NetLinks.routeLink(resolved, net)) {
            is NetLinks.Link.Share -> openShare(r.id, r.path)
            is NetLinks.Link.LocalBrowser -> PreviewAddress.fileUrl(filesPort(), r.path)
            else -> if (resolved.startsWith("/")) PreviewAddress.fileUrl(filesPort(), resolved) else resolved
        }
    }

    /** The files listener's port (asked again each time: the node may have restarted; the port stays). */
    private suspend fun filesPort(): Int {
        val p = node.files()
        synchronized(lock) { filesPort = p }
        return p
    }

    private suspend fun openShare(id: String, page: String): String {
        val known = synchronized(lock) { shares[id] }
        if (known != null) return PreviewAddress.openUrl(known.port, known.token, page)
        val s = node.share(id)
        val keep = synchronized(lock) {
            if (closed || shares.containsKey(id)) false else { shares[id] = s; true }
        }
        // The page closed, or another call got there first: this call's hold goes back.
        if (!keep) node.release(id)
        return PreviewAddress.openUrl(s.port, s.token, page)
    }

    /** `address` in the app's form (the loopback addresses of this page's listeners mapped back; anything else unchanged). */
    fun toApp(address: String): String = synchronized(lock) { PreviewAddress.toApp(address, filesPort, shares.entries.associate { it.value.port to it.key }) }

    /** The loopback port of `address` when it is one of this page's own listeners. */
    fun owns(address: String): Boolean {
        val port = PreviewAddress.loopbackPort(address) ?: return false
        return synchronized(lock) { port == filesPort || shares.values.any { it.port == port } }
    }

    /** Every loopback port of this page (the files listener's and its shares'), for what it leaves in the WebView. */
    fun ports(): List<Int> = synchronized(lock) { listOfNotNull(filesPort) + shares.values.map { it.port } }

    /** The share the address is a page of (its id), else null. */
    fun shareOf(address: String): String? {
        val port = PreviewAddress.loopbackPort(address) ?: return null
        return synchronized(lock) { shares.entries.firstOrNull { it.value.port == port }?.key }
    }

    /** The page closed: its shares go back. */
    fun close() {
        val ids = synchronized(lock) { closed = true; shares.keys.toList().also { shares.clear() } }
        ids.forEach { node.release(it) }
    }
}
