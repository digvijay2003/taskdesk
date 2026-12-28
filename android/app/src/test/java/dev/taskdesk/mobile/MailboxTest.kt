package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class MailboxTest {
    @Test
    fun replyNamesTheNewestMessageFromSomeoneElse() {
        val ann = Mailbox.Message(id = "a", from = "Ann", at = 1, text = "Just between us?")
        val mine = Mailbox.Message(id = "m", from = "Me", at = 2, text = "Sure", fromMe = true)
        val sub = Mailbox.Message(id = "s", from = "Ann", at = 3, text = "in a thread", reply = "a")
        assertEquals("a", Mailbox.answered(listOf(ann, mine), slackDm = false))
        assertEquals("a", Mailbox.answered(listOf(ann, mine, sub), slackDm = Mailbox.isSlackDm("slack", "D123")))
        assertEquals("s", Mailbox.answered(listOf(ann, mine, sub), slackDm = Mailbox.isSlackDm("slack", "C123:1")))
        assertEquals("m", Mailbox.answered(listOf(mine), slackDm = false))
        assertEquals("m", Mailbox.answered(listOf(mine), slackDm = true))
    }
}
