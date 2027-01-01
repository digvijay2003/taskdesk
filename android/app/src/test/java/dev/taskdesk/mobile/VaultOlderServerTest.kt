package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.vault.ComputerCheck
import dev.taskdesk.mobile.vault.LoginsPage
import dev.taskdesk.mobile.vault.MacPage
import dev.taskdesk.mobile.vault.VaultCall
import dev.taskdesk.mobile.vault.VaultModel
import dev.taskdesk.mobile.vault.VaultPage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Protected pages against older servers: a call's HTTP status number, and a computer without platform and presence (a Mac with Touch ID). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VaultOlderServerTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val vm = VaultModel(RuntimeEnvironment.getApplication(), scope, MutableStateFlow<Pairing?>(null))

    @After fun tearDown() = scope.cancel()

    @Test fun aCallsStatusNumberIsOkOrError() {
        fun call(s: String) = json.decodeFromString(VaultCall.serializer(), s)
        assertEquals("ok", call("""{"at":1,"status":200}""").state)
        assertEquals("ok", call("""{"at":1,"status":204}""").state)
        assertEquals("error", call("""{"at":1,"status":403}""").state)
        assertEquals("ok", call("""{"at":1}""").state)
        assertEquals("denied", call("""{"at":1,"status":"denied"}""").state)
    }

    @Test fun anOlderServersComputerIsAMacWithTouchId() {
        vm.page.value = json.decodeFromString(VaultPage.serializer(), """{"mac":{"connected":true,"paired":true},"logins":{"mac":{"publicKey":"k1","host":"laptop"}}}""")
        assertEquals("mac", vm.computerPlatform)
        assertEquals("Touch ID", vm.computerCheck)
        assertEquals("Touch ID", ComputerCheck.name(null, null))
    }

    @Test fun theComputerListWhenTheVaultPageNamesNoPlatform() {
        vm.page.value = json.decodeFromString(VaultPage.serializer(), """{"mac":{"paired":true,"id":"pc1"}}""")
        vm.mac.value = json.decodeFromString(MacPage.serializer(), """{"side":"server","macs":[{"id":"m1","platform":"mac"},{"id":"pc1","platform":"windows"}]}""")
        assertEquals("windows", vm.computerPlatform)
    }

    @Test fun onlyTheOneMacOfAnOlderLoginsPage() {
        // Older servers send only `mac`, no `computers`: it counts for a Mac, never for another platform.
        val logins = json.decodeFromString(LoginsPage.serializer(), """{"mac":{"publicKey":"k1","presence":"touchid"}}""")
        assertEquals(null, logins.computers)
        vm.page.value = VaultPage(mac = json.decodeFromString(dev.taskdesk.mobile.vault.VaultMac.serializer(), """{"paired":true,"platform":"windows"}"""), logins = logins)
        assertEquals("windows", vm.computerPlatform)
        assertEquals(ComputerCheck.name("windows", null), vm.computerCheck)
    }
}
