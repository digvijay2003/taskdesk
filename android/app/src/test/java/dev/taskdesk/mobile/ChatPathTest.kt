package dev.taskdesk.mobile

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.LinkAnnotation
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.ui.Md
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** File paths in the chat: every case of web/chatpath.cases.json (web/chatpath.test.ts and the iPhone run them too). */
class ChatPathTest {
    @Test fun cases() {
        val text = javaClass.classLoader!!.getResource("chatpath.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size > 20)
        for (c in cases) {
            val o = c.jsonObject
            val input = o["text"]!!.jsonPrimitive.content
            val path = o["path"]?.jsonPrimitive?.contentOrNull
            val line = o["line"]?.jsonPrimitive?.intOrNull
            assertEquals(input, path?.let { ChatPath.Hit(it, line) }, ChatPath.of(input))
        }
    }

    @Test fun linkRoundTrip() {
        for (p in listOf("~/work/My Plan.md", "/tmp/a&b+c.html", "web/App.tsx:120")) assertEquals(p, ChatPath.pathOf(ChatPath.link(p)))
        assertNull(ChatPath.pathOf("https://example.com/a.md"))
    }

    @Test fun markdownLinksOnlyPaths() {
        val s = Md.inline("Open `~/work/report.pdf`, run `pnpm test`.", Color.Black)
        val links = s.getLinkAnnotations(0, s.length).map { (it.item as LinkAnnotation.Url).url }
        assertEquals(listOf(ChatPath.link("~/work/report.pdf")), links)
    }

    @Test fun personsPagesAreNoNews() {
        val agent = TaskItem.PreviewRef("/local-browser/t/a.html", "a.html", 100.0)
        val mine = TaskItem.PreviewRef("/local-browser/t/b.md", "b.md", 300.0, byPerson = true)
        assertNull(PreviewSeen.unseen(listOf(mine), null, 0.0))
        assertEquals(agent, PreviewSeen.unseen(listOf(mine, agent), null, 0.0))
        assertNull(PreviewSeen.unseen(listOf(mine, agent), 100.0, 0.0))
    }
}
