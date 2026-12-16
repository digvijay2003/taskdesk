package dev.taskdesk.mobile

import dev.taskdesk.mobile.vault.LoginGrant
import dev.taskdesk.mobile.vault.LoginsPage
import dev.taskdesk.mobile.vault.MacGrant
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.vault.Pending
import dev.taskdesk.mobile.vault.SmsRequest
import dev.taskdesk.mobile.vault.VaultGrant
import dev.taskdesk.mobile.vault.VaultPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApprovalCardTest {
    private val connector = Pending.Connector(VaultGrant("1", taskId = "chat"), VaultPage())
    private val login = Pending.Login(LoginGrant("1", taskId = "chat"), LoginsPage())
    private val sms = Pending.Sms(SmsRequest("1", taskId = "chat"))
    private val computer = Pending.Mac(MacGrant("1", taskId = "other"))

    @Test fun denialsUseTheRequestKindEvenWhenIdsCoincide() {
        val all = listOf(connector, login, sms, computer)
        assertEquals(4, all.map { it.id }.distinct().size)
        assertEquals(listOf("/api/vault/grants/1/deny", "/api/vault/logins/1/deny", "/api/vault/sms/1/deny"),
            all.filter { it.taskId == "chat" }.map { it.path + "/deny" })
        assertEquals("/api/vault/mac/1/deny", computer.path + "/deny")
    }

    @Test fun retryRequiresAnOpenRequestOrAnExplicitRetryFromTheServer() {
        for (request in listOf(connector, login, sms, computer)) {
            assertFalse(request.canRetry(Note(true, "Done")))
            assertTrue(request.canRetry(Note(false, "Failed", retryable = true)))
            assertEquals(request === sms || request === computer, request.canRetry(Note(false, "Failed")))
        }
    }
}
