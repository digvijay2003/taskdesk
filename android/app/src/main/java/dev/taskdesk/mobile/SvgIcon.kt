package dev.taskdesk.mobile

/**
 * A small SVG reader for the Connectors page's icons (`/connectors/<file>.svg`, `/connector-icons/<hash>.svg`; Android
 * draws no SVG by itself): the view box and every filled or stroked shape (path, rect, circle, ellipse, polygon,
 * polyline, line) with its colour, fill rule, opacity and transform, inherited through groups. A gradient is drawn in
 * its first stop's colour; clip paths, masks, filters and text are left out. Pure, so it is tested on the computer;
 * ui/ConnectorCatalog.kt draws the shapes. An icon it cannot read is null (the row shows the title's letter).
 */
object SvgIcon {
    /** One shape: its path data in the icon's own units, colours as 0xAARRGGBB (null: none), the affine transform
     *  [a, b, c, d, e, f] that maps (x, y) to (a·x + c·y + e, b·x + d·y + f). */
    data class Shape(
        val d: String,
        val fill: Long?,
        val stroke: Long?,
        val strokeWidth: Float,
        val evenOdd: Boolean,
        val m: List<Double>,
    )

    data class Icon(val x: Float, val y: Float, val width: Float, val height: Float, val shapes: List<Shape>)

    private val IDENTITY = listOf(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    private val TAG = Regex("<(/?)([A-Za-z][\\w:.-]*)((?:\\s+[^\\s=/>]+(?:\\s*=\\s*(?:\"[^\"]*\"|'[^']*'))?)*)\\s*(/?)>")
    private val ATTR = Regex("([^\\s=/>]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')")
    private val NUM = Regex("[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?")
    private val FN = Regex("(matrix|translate|scale|rotate|skewX|skewY)\\s*\\(([^)]*)\\)")
    /** Elements whose content is never drawn as it stands. */
    private val HIDDEN = setOf("defs", "clipPath", "mask", "filter", "title", "desc", "symbol", "pattern", "style", "metadata", "linearGradient", "radialGradient", "text", "foreignObject", "marker")

    private class Ctx(val fill: String, val stroke: String, val strokeWidth: Float, val evenOdd: Boolean, val opacity: Float, val fillOpacity: Float, val strokeOpacity: Float, val m: List<Double>, val hidden: Boolean)

    /** A shape before its `url(#…)` colours are known. */
    private class Raw(val d: String, val fill: String, val stroke: String, val strokeWidth: Float, val evenOdd: Boolean, val fillAlpha: Float, val strokeAlpha: Float, val m: List<Double>)

    fun parse(text: String): Icon? = runCatching { read(text) }.getOrNull()

    private fun read(source: String): Icon? {
        val text = source
            .replace(Regex("<!--.*?-->", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("<!\\[CDATA\\[.*?]]>", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("<[?!][^>]*>"), "")
        var box: FloatArray? = null
        val stack = ArrayDeque<Ctx>()
        val raws = mutableListOf<Raw>()
        // Gradients: their first stop's colour, or the gradient they point to (xlink:href).
        val gradientColor = mutableMapOf<String, String>()
        val gradientHref = mutableMapOf<String, String>()
        var gradient: String? = null
        for (t in TAG.findAll(text)) {
            val closing = t.groupValues[1] == "/"
            val name = t.groupValues[2].substringAfter(':')
            val selfClosing = t.groupValues[4] == "/"
            if (closing) {
                if (name == "linearGradient" || name == "radialGradient") gradient = null
                if (stack.isNotEmpty() && name != "stop") stack.removeLast()
                continue
            }
            val a = attrs(t.groupValues[3])
            val parent = stack.lastOrNull() ?: Ctx("#000000", "none", 1f, false, 1f, 1f, 1f, IDENTITY, false)
            if (name == "svg" && box == null) box = viewBox(a)
            if (name == "linearGradient" || name == "radialGradient") {
                val id = a["id"]
                if (id != null) {
                    (a["xlink:href"] ?: a["href"])?.removePrefix("#")?.let { gradientHref[id] = it }
                    if (!selfClosing) gradient = id
                }
            }
            if (name == "stop") {
                val g = gradient
                val c = a["stop-color"]
                if (g != null && c != null && g !in gradientColor) gradientColor[g] = c
                continue
            }
            val ctx = Ctx(
                fill = a["fill"] ?: parent.fill,
                stroke = a["stroke"] ?: parent.stroke,
                strokeWidth = a["stroke-width"]?.let { number(it) } ?: parent.strokeWidth,
                evenOdd = a["fill-rule"]?.let { it == "evenodd" } ?: parent.evenOdd,
                opacity = parent.opacity * (a["opacity"]?.let { number(it) } ?: 1f),
                fillOpacity = a["fill-opacity"]?.let { number(it) } ?: parent.fillOpacity,
                strokeOpacity = a["stroke-opacity"]?.let { number(it) } ?: parent.strokeOpacity,
                m = a["transform"]?.let { times(parent.m, transform(it)) } ?: parent.m,
                hidden = parent.hidden || name in HIDDEN,
            )
            if (!ctx.hidden && a["display"] != "none" && a["visibility"] != "hidden") {
                shapeOf(name, a)?.let { d ->
                    raws += Raw(d, ctx.fill, ctx.stroke, ctx.strokeWidth, ctx.evenOdd, ctx.opacity * ctx.fillOpacity, ctx.opacity * ctx.strokeOpacity, ctx.m)
                }
            }
            if (!selfClosing) stack.addLast(ctx)
        }
        val b = box ?: return null
        if (b[2] <= 0f || b[3] <= 0f || raws.isEmpty()) return null
        fun paint(v: String, alpha: Float): Long? {
            val ref = Regex("^url\\(\\s*#([^)\\s]+)\\s*\\)").find(v.trim())?.groupValues?.get(1)
            if (ref != null) {
                var id: String? = ref
                var hops = 0
                while (id != null && id !in gradientColor && hops++ < 5) id = gradientHref[id]
                val c = id?.let { gradientColor[it] } ?: return null
                return color(c, alpha)
            }
            return color(v, alpha)
        }
        val shapes = raws.map { r -> Shape(r.d, paint(r.fill, r.fillAlpha), paint(r.stroke, r.strokeAlpha), r.strokeWidth, r.evenOdd, r.m) }
            .filter { it.fill != null || it.stroke != null }
        if (shapes.isEmpty()) return null
        return Icon(b[0], b[1], b[2], b[3], shapes)
    }

    /** Attributes, with `style="fill: …; …"` winning over the plain ones. */
    private fun attrs(s: String): Map<String, String> {
        val out = mutableMapOf<String, String>()
        for (m in ATTR.findAll(s)) out[m.groupValues[1]] = m.groupValues[2].ifEmpty { m.groupValues[3] }.trim()
        out["style"]?.split(';')?.forEach { part ->
            val k = part.substringBefore(':', "").trim()
            val v = part.substringAfter(':', "").trim()
            if (k.isNotEmpty() && v.isNotEmpty()) out[k] = v
        }
        return out
    }

    private fun number(s: String): Float? = NUM.find(s)?.value?.toFloatOrNull()
    private fun numbers(s: String): List<Double> = NUM.findAll(s).mapNotNull { it.value.toDoubleOrNull() }.toList()

    private fun viewBox(a: Map<String, String>): FloatArray? {
        a["viewBox"]?.let { v -> numbers(v).takeIf { it.size == 4 }?.let { return floatArrayOf(it[0].toFloat(), it[1].toFloat(), it[2].toFloat(), it[3].toFloat()) } }
        val w = a["width"]?.let { number(it) } ?: return null
        val h = a["height"]?.let { number(it) } ?: return null
        return floatArrayOf(0f, 0f, w, h)
    }

    /** The path data of a drawable element, or null. */
    private fun shapeOf(name: String, a: Map<String, String>): String? {
        fun n(k: String) = a[k]?.let { number(it)?.toDouble() }
        fun f(v: Double) = if (v == Math.floor(v) && kotlin.math.abs(v) < 1e9) v.toLong().toString() else v.toString()
        return when (name) {
            "path" -> a["d"]?.takeIf { it.isNotBlank() }
            "rect" -> {
                val x = n("x") ?: 0.0; val y = n("y") ?: 0.0
                val w = n("width") ?: return null; val h = n("height") ?: return null
                if (w <= 0 || h <= 0) return null
                var rx = n("rx"); var ry = n("ry")
                if (rx == null) rx = ry
                if (ry == null) ry = rx
                val r1 = (rx ?: 0.0).coerceIn(0.0, w / 2); val r2 = (ry ?: 0.0).coerceIn(0.0, h / 2)
                if (r1 == 0.0 || r2 == 0.0) "M${f(x)},${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z"
                else "M${f(x + r1)},${f(y)}H${f(x + w - r1)}A${f(r1)},${f(r2)} 0 0 1 ${f(x + w)},${f(y + r2)}V${f(y + h - r2)}A${f(r1)},${f(r2)} 0 0 1 ${f(x + w - r1)},${f(y + h)}" +
                    "H${f(x + r1)}A${f(r1)},${f(r2)} 0 0 1 ${f(x)},${f(y + h - r2)}V${f(y + r2)}A${f(r1)},${f(r2)} 0 0 1 ${f(x + r1)},${f(y)}Z"
            }
            "circle", "ellipse" -> {
                val cx = n("cx") ?: 0.0; val cy = n("cy") ?: 0.0
                val rx = (if (name == "circle") n("r") else n("rx")) ?: return null
                val ry = (if (name == "circle") n("r") else n("ry")) ?: return null
                if (rx <= 0 || ry <= 0) return null
                "M${f(cx - rx)},${f(cy)}A${f(rx)},${f(ry)} 0 1 0 ${f(cx + rx)},${f(cy)}A${f(rx)},${f(ry)} 0 1 0 ${f(cx - rx)},${f(cy)}Z"
            }
            "polygon", "polyline" -> {
                val p = numbers(a["points"] ?: return null)
                if (p.size < 4) return null
                buildString {
                    append("M${f(p[0])},${f(p[1])}")
                    var i = 2
                    while (i + 1 < p.size) { append("L${f(p[i])},${f(p[i + 1])}"); i += 2 }
                    if (name == "polygon") append("Z")
                }
            }
            "line" -> "M${f(n("x1") ?: 0.0)},${f(n("y1") ?: 0.0)}L${f(n("x2") ?: 0.0)},${f(n("y2") ?: 0.0)}"
            else -> null
        }
    }

    /** `p` applied after `q`. */
    internal fun times(p: List<Double>, q: List<Double>): List<Double> = listOf(
        p[0] * q[0] + p[2] * q[1],
        p[1] * q[0] + p[3] * q[1],
        p[0] * q[2] + p[2] * q[3],
        p[1] * q[2] + p[3] * q[3],
        p[0] * q[4] + p[2] * q[5] + p[4],
        p[1] * q[4] + p[3] * q[5] + p[5],
    )

    /** A `transform` list: the rightmost function is applied first. */
    internal fun transform(s: String): List<Double> {
        var m = IDENTITY
        for (fn in FN.findAll(s)) {
            val v = numbers(fn.groupValues[2])
            val own = when (fn.groupValues[1]) {
                "matrix" -> if (v.size == 6) v else IDENTITY
                "translate" -> listOf(1.0, 0.0, 0.0, 1.0, v.getOrElse(0) { 0.0 }, v.getOrElse(1) { 0.0 })
                "scale" -> { val sx = v.getOrElse(0) { 1.0 }; listOf(sx, 0.0, 0.0, v.getOrElse(1) { sx }, 0.0, 0.0) }
                "rotate" -> {
                    val r = Math.toRadians(v.getOrElse(0) { 0.0 })
                    val rot = listOf(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0.0, 0.0)
                    if (v.size >= 3) times(times(listOf(1.0, 0.0, 0.0, 1.0, v[1], v[2]), rot), listOf(1.0, 0.0, 0.0, 1.0, -v[1], -v[2])) else rot
                }
                "skewX" -> listOf(1.0, 0.0, Math.tan(Math.toRadians(v.getOrElse(0) { 0.0 })), 1.0, 0.0, 0.0)
                "skewY" -> listOf(1.0, Math.tan(Math.toRadians(v.getOrElse(0) { 0.0 })), 0.0, 1.0, 0.0, 0.0)
                else -> IDENTITY
            }
            m = times(m, own)
        }
        return m
    }

    private val NAMED = mapOf(
        "black" to 0x000000L, "white" to 0xFFFFFFL, "red" to 0xFF0000L, "green" to 0x008000L, "blue" to 0x0000FFL,
        "yellow" to 0xFFFF00L, "orange" to 0xFFA500L, "gray" to 0x808080L, "grey" to 0x808080L, "purple" to 0x800080L,
        "currentcolor" to 0x000000L,
    )

    /** A paint value as 0xAARRGGBB with `alpha` applied, or null for none, transparent or what it cannot read. */
    internal fun color(v: String, alpha: Float = 1f): Long? {
        val s = v.trim().lowercase()
        if (s.isEmpty() || s == "none" || s == "transparent") return null
        var a = alpha.coerceIn(0f, 1f)
        val rgb: Long = when {
            s.startsWith("#") -> {
                val h = s.drop(1)
                when (h.length) {
                    3 -> h.map { "$it$it" }.joinToString("").toLongOrNull(16)
                    6 -> h.toLongOrNull(16)
                    8 -> h.take(6).toLongOrNull(16)?.also { a *= (h.drop(6).toLongOrNull(16) ?: 255L) / 255f }
                    else -> null
                }
            }
            s.startsWith("rgb") -> {
                val p = numbers(s)
                if (p.size < 3) null else {
                    if (p.size >= 4) a *= p[3].toFloat().coerceIn(0f, 1f)
                    val c = p.take(3).map { it.coerceIn(0.0, 255.0).toLong() }
                    (c[0] shl 16) or (c[1] shl 8) or c[2]
                }
            }
            else -> NAMED[s]
        } ?: return null
        if (a <= 0f) return null
        return ((a * 255f + 0.5f).toLong().coerceIn(0L, 255L) shl 24) or rgb
    }
}
