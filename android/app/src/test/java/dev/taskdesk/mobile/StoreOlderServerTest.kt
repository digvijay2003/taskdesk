package dev.taskdesk.mobile

import android.os.Looper
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

/** The Store against an older server that lacks a route: the time zone report and the model picker's favourites. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StoreOlderServerTest {
    private var server: LocalHttpStub? = null
    private var store: Store? = null

    @After fun tearDown() { store?.stop(); store = null; server?.stop(); server = null }

    /** Main looper frames until `done` (the loads run on the network's threads, their answers land on the main thread). */
    private fun waitFor(what: String, done: () -> Boolean) {
        repeat(800) {
            shadowOf(Looper.getMainLooper()).idle()
            if (done()) return
            Thread.sleep(10)
        }
        throw AssertionError("timed out: $what")
    }

    private fun json(body: String) = LocalHttpStub.Action.Reply(200, mapOf("Content-Type" to "application/json"), body)
    private fun status(code: Int) = LocalHttpStub.Action.Reply(code, mapOf("Content-Type" to "application/json"), """{"error":"nope"}""")

    /** A server with the list and `zoneStatus` for POST /api/settings/time-zone; counts the list loads and the reports. */
    private fun startWith(zoneStatus: Int, lists: AtomicInteger, reports: AtomicInteger): Store {
        val s = LocalHttpStub { req ->
            when {
                req.path.startsWith("/api/tasks?") -> { lists.incrementAndGet(); json("[]") }
                req.path == "/api/settings/time-zone" && req.method == "POST" -> { reports.incrementAndGet(); status(zoneStatus) }
                else -> status(404)
            }
        }
        server = s
        return Store(RuntimeEnvironment.getApplication()).also {
            store = it
            it.pairing.value = Pairing("127.0.0.1", s.port, "f".repeat(32))
            it.start()
        }
    }

    /** An older server has no time zone route (404): the phone reports once and does not ask again on every poll. */
    @Test
    fun noTimeZoneRouteIsAskedOnce() {
        val lists = AtomicInteger(0)
        val reports = AtomicInteger(0)
        val st = startWith(404, lists, reports)
        waitFor("the first report") { reports.get() == 1 }
        repeat(3) { n ->
            st.refresh()
            waitFor("list load ${n + 2}") { lists.get() >= n + 2 }
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, reports.get())
    }

    /** Any other failure is tried again with the next list load. */
    @Test
    fun anotherFailureIsTriedAgain() {
        val reports = AtomicInteger(0)
        val st = startWith(500, AtomicInteger(0), reports)
        waitFor("the first report") { reports.get() == 1 }
        // The first report's failure lands on the main thread before a later list load may send again.
        var frames = 0
        waitFor("the report sent again") { if (frames++ % 20 == 0) st.refresh(); reports.get() >= 2 }
    }

    /** An older server has no favourites route: the picker gets its models and works without favourites. */
    @Test
    fun noFavouritesRouteKeepsTheModels() {
        val asked = AtomicInteger(0)
        val s = LocalHttpStub { req ->
            when (req.path) {
                "/api/models" -> json("""[{"provider":"claude","id":"sonnet","label":"Sonnet"}]""")
                "/api/settings/favorites" -> { asked.incrementAndGet(); status(404) }
                else -> status(404)
            }
        }
        server = s
        val st = Store(RuntimeEnvironment.getApplication()).also { store = it }
        st.pairing.value = Pairing("127.0.0.1", s.port, "f".repeat(32))
        st.loadModels()
        waitFor("the models") { st.modelsLoaded.value && asked.get() == 1 }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("sonnet"), st.models.value.map { it.id })
        assertTrue(st.favorites.value.isEmpty())
    }
}
