package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Option
import dev.taskdesk.mobile.api.Proposal
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every case of web/takeover.cases.json (who sees a Bot takeover card), the cases web/takeover.test.ts and the iPhone's
 * TakeoverTests run too; and the dock skips a takeover card that is not mine.
 */
class TakeoverTest {
    @Test fun everyCase() {
        val text = javaClass.classLoader!!.getResource("takeover.cases.json")!!.readText()
        val cases = json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 8)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val raw = o["proposal"]
            val proposal = if (raw == null || raw is JsonNull) null else json.decodeFromJsonElement(Proposal.serializer(), raw as JsonObject)
            val me = o["me"]?.jsonPrimitive?.contentOrNull
            assertEquals(name, o["shown"]!!.jsonPrimitive.booleanOrNull, Cards.proposalShown(proposal, me))
        }
    }

    /** A handover offered to me heads my list (web/takeover.ts offeredToMe): every `offered` case of the same file. */
    @Test fun everyOfferedCase() {
        val text = javaClass.classLoader!!.getResource("takeover.cases.json")!!.readText()
        val cases = json.parseToJsonElement(text).jsonObject["offered"]!!.jsonArray
        assertTrue(cases.size >= 6)
        for (c in cases) {
            val o = c.jsonObject
            val raw = o["ownerOffer"]
            val offer = if (raw == null || raw is JsonNull) null else json.decodeFromJsonElement(dev.taskdesk.mobile.api.TaskItem.OwnerOffer.serializer(), raw as JsonObject)
            val got = Cards.offeredToMe(offer, o["status"]?.jsonPrimitive?.contentOrNull, o["me"]?.jsonPrimitive?.contentOrNull)
            assertEquals(o["name"]!!.jsonPrimitive.content, o["offered"]!!.jsonPrimitive.booleanOrNull, got)
        }
    }

    private fun card(to: String) = ChatEvent("c1", kind = "ask", question = "Take over 🧾 Ledger?",
        options = listOf(Option("Take it over", reply = Cards.TAKEOVER_YES), Option("No", reply = Cards.TAKEOVER_NO)),
        proposal = Proposal("takeover", to = to, from = kotlinx.serialization.json.JsonPrimitive("td-alice")))

    @Test fun dockShowsItOnlyToThePersonItIsOfferedTo() {
        val c = card("td-bob")
        assertEquals("c1", Cards.dockOf(listOf(c), true, "td-bob").proposal?.id)
        assertNull(Cards.dockOf(listOf(c), true, "td-alice").card)
        assertNull(Cards.dockOf(listOf(c), true, null).card)
        assertEquals("td-alice", c.proposal?.fromPerson)
    }

    @Test fun decodesTheServersCard() {
        val e = json.decodeFromString(ChatEvent.serializer(), """{"id":"a","kind":"ask","question":"Take over?","proposal":{"kind":"takeover","to":"td-bob","from":"td-alice"},"options":[{"label":"Take it over","reply":"takeover-yes"}]}""")
        assertEquals("td-bob", e.proposal?.to)
        // A budget card's `from` is a number: it still parses.
        val b = json.decodeFromString(ChatEvent.serializer(), """{"id":"b","kind":"ask","question":"Raise?","proposal":{"kind":"budget","usd":50,"from":20}}""")
        assertEquals("budget", b.proposal?.kind)
        assertNull(b.proposal?.fromPerson)
    }

    @Test fun resultTexts() {
        val p = Proposal("takeover", to = "td-bob")
        assertEquals("Taken over", Cards.proposalResult(p, Cards.TAKEOVER_YES))
        assertEquals("Said no", Cards.proposalResult(p, Cards.TAKEOVER_NO))
        assertEquals("Sent", Cards.proposalResult(Proposal("merge"), "merge"))
    }
}
