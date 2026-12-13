package dev.taskdesk.mobile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * What a model lets the person set besides the model itself (web/modeloptions.ts): a select (Reasoning, Service tier,
 * …) or a switch (Fast mode, Ultracode). The server sends them with each model (`GET /api/models`, `options`); a task
 * keeps its picks in `traits` and the `traits` task action sets them. The web's `currentValue`, `validTraits`,
 * `nextTraits`, `reasoningOf` and `triggerDetail`, tested with web/modeloptions.cases.json (ModelOptionsTest, and the
 * iPhone's ModelOptionsTests): change them together. A pick is a JSON string (a choice id) or a JSON boolean.
 */
object ModelOptions {
    @Serializable data class Choice(val id: String, val label: String = "", val description: String? = null, val isDefault: Boolean? = null)
    @Serializable data class Descriptor(
        val id: String,
        val label: String = "",
        val description: String? = null,
        val type: String,
        val options: List<Choice> = emptyList(),
        val promptInjectedValues: List<String>? = null,
        val role: String? = null,
    ) {
        val isSelect get() = type == "select"
    }

    private val REASONING_IDS = listOf("effort", "reasoningEffort", "reasoning", "thought_level", "thinking_level", "variant")
    val BAR_IDS = listOf("serviceTier", "fastMode", "ultracode")

    private fun JsonPrimitive.bool() = if (isString) null else booleanOrNull
    private fun JsonPrimitive.str() = if (isString) content else null

    /** The value in effect: the task's pick when the model offers it, else the model's default. */
    fun current(d: Descriptor, traits: Map<String, JsonPrimitive>?): JsonPrimitive {
        val v = traits?.get(d.id)
        if (!d.isSelect) return JsonPrimitive(v?.bool() == true)
        val s = v?.str()
        if (s != null && d.options.any { it.id == s }) return JsonPrimitive(s)
        return JsonPrimitive(d.options.firstOrNull { it.isDefault == true }?.id ?: d.options.firstOrNull()?.id ?: "")
    }

    /** Only the picks this model offers (a model switch drops the rest). */
    fun valid(options: List<Descriptor>, traits: Map<String, JsonPrimitive>?): Map<String, JsonPrimitive> {
        val out = linkedMapOf<String, JsonPrimitive>()
        for (d in options) {
            val v = traits?.get(d.id) ?: continue
            if (if (d.isSelect) v.str()?.let { s -> d.options.any { it.id == s } } == true else v.bool() != null) out[d.id] = v
        }
        return out
    }

    /** The picks after setting one: a select's default and a switch's off are "no pick". */
    fun next(options: List<Descriptor>, traits: Map<String, JsonPrimitive>?, id: String, value: JsonPrimitive): Map<String, JsonPrimitive> {
        val out = valid(options, traits).toMutableMap()
        out[id] = value
        val d = options.firstOrNull { it.id == id }
        if (d != null && d.isSelect && value.str() != null && d.options.firstOrNull { it.isDefault == true }?.id == value.str()) out.remove(id)
        if (value.bool() == false) out.remove(id)
        return out
    }

    /** The model's reasoning control (Claude `effort`, Codex `reasoningEffort`, an ACP agent's `role: reasoning`). */
    fun reasoning(options: List<Descriptor>): Descriptor? = options.firstOrNull { it.isSelect && (it.role == "reasoning" || it.id in REASONING_IDS) }

    /** The words after the model name: "Medium", "High · Fast", "Ultracode" (English; translate each part). */
    fun detail(options: List<Descriptor>, traits: Map<String, JsonPrimitive>?): String {
        val parts = mutableListOf<String>()
        fun has(id: String) = options.any { it.id == id }
        val r = reasoning(options)
        if (traits?.get("ultracode")?.bool() == true && has("ultracode")) parts += "Ultracode" // i18n-ignore: translated where shown
        else if (r != null) parts += r.options.firstOrNull { it.id == current(r, traits).str() }?.label ?: ""
        val tier = options.firstOrNull { it.id == "serviceTier" && it.isSelect }
        if (tier != null) {
            val v = current(tier, traits).str()
            if (v != null && v != "default") parts += tier.options.firstOrNull { it.id == v }?.label ?: v
        }
        if (traits?.get("fastMode")?.bool() == true && has("fastMode")) parts += "Fast" // i18n-ignore: translated where shown
        return parts.filter { it.isNotEmpty() }.joinToString(" · ")
    }
}
