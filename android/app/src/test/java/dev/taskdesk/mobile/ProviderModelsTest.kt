package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Model
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ProviderModelsTest {
    private val catalog = listOf(
        Model(provider = "openrouter", id = "", label = "Default model"),
        Model(provider = "openrouter", id = "moonshotai/kimi-k3.1-pro", label = "Kimi K3.1 Pro"),
        Model(provider = "openrouter", id = "z-ai/glm-5.4", label = "GLM 5.4"),
        Model(provider = "openrouter", id = "deepseek/deepseek-v4-pro", label = "DeepSeek V4 Pro"),
    )

    @Test
    fun resolvesDisplayNamesAndFallsBackToId() {
        assertEquals("Kimi K3.1 Pro", ProviderModels.label("moonshotai/kimi-k3.1-pro", catalog))
        assertEquals("custom/model", ProviderModels.label("custom/model", catalog))
    }

    @Test
    fun togglesAndMovesModelsInOrder() {
        val added = ProviderModels.toggle(listOf("moonshotai/kimi-k3.1-pro"), "z-ai/glm-5.4")
        assertEquals(listOf("moonshotai/kimi-k3.1-pro", "z-ai/glm-5.4"), added)
        assertEquals(listOf("z-ai/glm-5.4", "moonshotai/kimi-k3.1-pro"), ProviderModels.move(added, 1, -1))
        assertEquals(listOf("z-ai/glm-5.4"), ProviderModels.toggle(added, "moonshotai/kimi-k3.1-pro"))
    }

    @Test
    fun filtersByDisplayNameAndIdAndOffersCustomCandidate() {
        val hits = ProviderModels.filter(catalog, listOf("z-ai/glm-5.4"), "kimi")
        assertEquals(listOf("moonshotai/kimi-k3.1-pro"), hits.map { it.id })
        assertEquals("my-org/custom-1", ProviderModels.customCandidate("my-org/custom-1", catalog, emptyList()))
        assertNull(ProviderModels.customCandidate("z-ai/glm-5.4", catalog, emptyList()))
        assertEquals(listOf("a", "my-org/custom-1"), ProviderModels.addCustom(listOf("a"), "my-org/custom-1"))
    }
}
