package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/** The saved list with its ETag (ChatCache): the first load after a start resumes with it (Store.resumeList), so it
 *  must only ever name exactly the list saved with it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatCacheTest {
    private val ctx get() = RuntimeEnvironment.getApplication()
    private lateinit var cache: ChatCache
    private val list = listOf(TaskItem(id = "a", title = "One", updatedAt = 1.0), TaskItem(id = "b", title = "Two", updatedAt = 2.0))

    @Before
    fun clean() {
        cache = ChatCache(ctx)
        cache.clear()
    }

    @Test
    fun savesTheEtagWithTheList() {
        cache.saveTasksText(cache.encodeTasks(list), "W/\"abc\"")
        assertEquals(list, cache.tasks())
        assertEquals("W/\"abc\"", cache.listEtag())
        assertTrue(cache.listAt() != null)
    }

    @Test
    fun aListWithoutAnEtagDropsTheOldOne() {
        cache.saveTasksText(cache.encodeTasks(list), "W/\"abc\"")
        cache.saveTasksText(cache.encodeTasks(list.take(1)))
        assertEquals(list.take(1), cache.tasks())
        assertNull(cache.listEtag())
    }

    @Test
    fun anOldCacheWithoutAnEtagStillLoads() {
        // A list saved by a build before the ETag: tasks.json only.
        val dir = File(ctx.filesDir, "cache").apply { mkdirs() }
        File(dir, "tasks.json").writeText(cache.encodeTasks(list))
        assertEquals(list, ChatCache(ctx).tasks())
        assertNull(ChatCache(ctx).listEtag())
    }

    @Test
    fun aTouchMovesTheListsTimeOnly() {
        cache.saveTasksText(cache.encodeTasks(list), "W/\"abc\"")
        cache.touchList(1_000_000_000_000)
        assertEquals(1_000_000_000_000, cache.listAt())
        assertEquals(list, cache.tasks())
        assertEquals("W/\"abc\"", cache.listEtag())
    }

    @Test
    fun clearTakesTheEtagToo() {
        cache.saveTasksText(cache.encodeTasks(list), "W/\"abc\"")
        cache.clear()
        assertNull(cache.listEtag())
        assertNull(cache.listAt())
        assertTrue(cache.tasks().isEmpty())
    }
    /** Which chats load ahead (ChatPrefetch, the iPhone's ChatCache.prefetch rule). */
    @Test
    fun thePrefetchPicksTheNewestChatsThatChanged() {
        val now = 1_000_000L
        val tasks = listOf(
            TaskItem(id = "old", title = "", updatedAt = 1.0),
            TaskItem(id = "new", title = "", updatedAt = 9.0),
            TaskItem(id = "work", title = "", status = "working", updatedAt = 8.0),
            TaskItem(id = "busy", title = "", busy = true, updatedAt = 8.0),
            TaskItem(id = "arch", title = "", status = "archived", updatedAt = 8.0),
            TaskItem(id = "open", title = "", updatedAt = 8.0),
            TaskItem(id = "same", title = "", updatedAt = 7.0),
            TaskItem(id = "asked", title = "", updatedAt = 6.0),
            TaskItem(id = "askedLong", title = "", updatedAt = 5.0),
        )
        val loadedAt = mapOf("same" to 7.0, "old" to 0.5)
        val askedAt = mapOf("asked" to now - 59_000, "askedLong" to now - 60_000)
        assertEquals(listOf("new", "askedLong", "old"), ChatPrefetch.pick(tasks, loadedAt, askedAt, now, open = "open").map { it.id })
        // At most 12 per run, newest first.
        val many = (1..20).map { TaskItem(id = "t$it", title = "", updatedAt = it.toDouble()) }
        assertEquals((20 downTo 9).map { "t$it" }, ChatPrefetch.pick(many, emptyMap(), emptyMap(), now, null).map { it.id })
    }

    @Test
    fun knowsWhichChatsItKeeps() {
        assertTrue(!cache.hasEvents("t1"))
        cache.saveEvents("t1", emptyList())
        assertTrue(cache.hasEvents("t1"))
    }
}
