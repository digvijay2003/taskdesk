package dev.taskdesk.mobile.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Checkbox
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import dev.taskdesk.mobile.api.loginRedirect
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.CatalogRules
import dev.taskdesk.mobile.CatalogRules.Field
import dev.taskdesk.mobile.ConnectorRules
import dev.taskdesk.mobile.SvgIcon
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.CatalogAnswer
import dev.taskdesk.mobile.api.CatalogItem
import dev.taskdesk.mobile.api.CatalogQuery
import dev.taskdesk.mobile.api.ConnectMissing
import dev.taskdesk.mobile.api.ConnectRequest
import dev.taskdesk.mobile.api.catalog
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Settings › Connectors › Connect a service: the whole catalog (docs/connectors-catalog.md "The Connectors page", the
 * chosen "list with filters" with the filters as chips): a search over every source with its total and
 * pages, chips for source, sign-in kind and category with their counts, and the results, with a search the official MCP
 * Registry's apart after the others. Every source has the same neutral label and the same No guarantee note. An entry
 * opens its detail sheet with the connect form ([ConnectSheet]). The web's ConnectorCatalog and the iPhone's LoginsView
 * show the same.
 */
@Stable
class CatalogModel(private val api: Api, private val scope: CoroutineScope) {
    var query by mutableStateOf(CatalogQuery())
        private set
    /** The first page of the current query (facets, total); null until it is there. */
    var answer by mutableStateOf<CatalogAnswer?>(null)
        private set
    var entries by mutableStateOf<List<CatalogItem>>(emptyList())
        private set
    var next by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(true)
        private set
    var loadingMore by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    private var job: Job? = null

    /** Load the first page of `q` (after `wait` ms: typing waits for a pause). */
    fun load(q: CatalogQuery = query, wait: Long = 0) {
        query = q
        job?.cancel()
        job = scope.launch {
            if (wait > 0) delay(wait)
            loading = true
            try {
                val a = api.catalog(q)
                answer = a; entries = a.entries; next = a.next; error = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: tr("It did not load.")
            }
            loading = false
        }
    }

    /** The next page, added below. */
    fun more() {
        val cursor = next ?: return
        if (loadingMore) return
        val q = query
        scope.launch {
            loadingMore = true
            runCatching { api.catalog(q, cursor) }
                .onSuccess { a -> if (q == query) { entries = entries + a.entries.filter { e -> entries.none { it.id == e.id } }; next = a.next } }
                .onFailure { error = it.message }
            loadingMore = false
        }
    }

    fun search(text: String) = load(query.copy(q = text), wait = if (text.isBlank()) 0 else 350)

    fun toggle(facet: String, value: String) {
        fun Set<String>.flip() = if (value in this) this - value else this + value
        load(when (facet) {
            "source" -> query.copy(source = query.source.flip())
            "kind" -> query.copy(kind = query.kind.flip())
            // One category at a time ("All" clears it).
            else -> query.copy(category = if (value in query.category) emptySet() else setOf(value))
        })
    }

    /** Clears one facet (a menu's Clear, the category row's All). */
    fun clearFacet(facet: String) = load(when (facet) {
        "source" -> query.copy(source = emptySet())
        "kind" -> query.copy(kind = emptySet())
        else -> query.copy(category = emptySet())
    })

    fun clear() = load(CatalogQuery())
}

/** The catalog's items on the Connectors page (inside its LazyColumn). */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
internal fun LazyListScope.catalogSection(
    api: Api, m: CatalogModel, offline: Boolean, busy: String?,
    /** Opens the entry's sheet: its details, with the connect form when `form`. */
    onOpen: (CatalogItem, Boolean) -> Unit,
    /** Connect on a row: at once when [CatalogRules.oneClick], else its sheet with the form. */
    onConnect: (CatalogItem) -> Unit,
    onAddress: (String) -> Unit,
) {
    val a = m.answer
    item(key = "catalog-search") {
        val p = LocalPalette.current
        var text by remember { mutableStateOf(m.query.q) }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SearchField(text, { text = it; m.search(it) },
                a?.facets?.source?.values?.sum()?.takeIf { it > 0 }?.let { tr("Search {n} connectors", "n" to "%,d".format(it)) } ?: tr("Search connectors"))
            Filters(a, m)
            if (a?.indexing == true) ShimmerText(tr("The MCP Registry is still loading on this server: the list grows by itself."), style = MaterialTheme.typography.bodySmall)
            a?.warning?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.warn) }
        }
    }
    m.error?.let { e ->
        item(key = "catalog-error") {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(e, Modifier.weight(1f), color = LocalPalette.current.danger, style = MaterialTheme.typography.bodyMedium)
                TextButton(onClick = { m.load() }, enabled = !offline) { Text(tr("Try again")) }
            }
        }
    }
    if (a == null || m.loading) {
        if (m.error == null) item(key = "catalog-loading") { SkeletonRows(5, label = tr("Loading connectors…"), leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.BADGE) }
    } else if (m.entries.isEmpty()) {
        item(key = "catalog-empty") {
            if (m.query.q.isNotBlank()) SearchEmpty(m.query.q, tr("connectors"), { m.clear() })
            else Foot(tr("No connector matches these filters."))
        }
    } else {
        // Connected, then the rest by popularity ("Popular", "Results" with a search), then (only with a search or the
        // source filter) the official MCP Registry's entries in a group of their own.
        CatalogRules.groups(m.entries, m.query.q.isNotBlank()).forEach { g ->
            item(key = "catalog-${g.id}-head") { Head(g.title) }
            item(key = "catalog-${g.id}") { CatalogPanel(api, g.entries, offline, busy, onOpen, onConnect) }
        }
        if (m.next != null) item(key = "catalog-more") {
            Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                TextButton(onClick = { m.more() }, enabled = !m.loadingMore && !offline) {
                    Text(tr("Show {n} more", "n" to "%,d".format((a.total - m.entries.size).coerceAtLeast(0))), Modifier.busy(m.loadingMore))
                }
            }
        }
    }
    // Paste an address or a manifest: any MCP server's https address, or a connector manifest's.
    item(key = "catalog-address-head") { Head(tr("Paste an address or a manifest")) }
    item(key = "catalog-address") {
        var text by remember { mutableStateOf("") }
        val ok = CatalogRules.address(text)
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(text, { text = it }, Modifier.weight(1f), singleLine = true, placeholder = { Text("https://…") }, // i18n-ignore: an address
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false))
                TextButton(onClick = { ok?.let { onAddress(it); text = "" } }, enabled = ok != null && !offline) { Text(tr("Add"), fontWeight = FontWeight.SemiBold) }
            }
            if (text.isNotBlank() && ok == null) Text(tr("An https address of an MCP server or of a connector manifest."), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.danger)
        }
    }
    item(key = "catalog-address-foot") { Foot(tr("An MCP server's address or a manifest's. You see what it asks for before it connects.")) }
}

/** The filters in one row that scrolls sideways: All, then the categories (icon and count, one at a time); Source
 *  and Sign-in stay at the end as menus with checkbox items, counts and Clear. */
@Composable
private fun Filters(a: CatalogAnswer?, m: CatalogModel) {
    val q = m.query
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (a == null) repeat(4) { Skeleton(width = 72.dp, height = 28.dp, radius = 14.dp) }
            else {
                Chip(tr("All"), on = q.category.isEmpty(), onClick = { m.clearFacet("category") }, size = PartSize.sm, role = Role.RadioButton)
                CatalogRules.chips(a.facets.category, CatalogRules.CATEGORIES, q.category).forEach { (v, n) ->
                    Chip("${CatalogRules.categoryLabel(v)} ${"%,d".format(n)}", on = v in q.category, onClick = { m.toggle("category", v) }, size = PartSize.sm, role = Role.RadioButton,
                        leading = { Icon(categoryIcon(v), null, Modifier.size(IconSize.inline)) })
                }
            }
        }
        if (a != null) {
            MenuChip(tr("Source##catalog"), CatalogRules.chips(a.facets.source, CatalogRules.SOURCES, q.source), q.source, CatalogRules::sourceLabel, { m.toggle("source", it) }) { m.clearFacet("source") }
            MenuChip(tr("Sign-in"), CatalogRules.chips(CatalogRules.kindCounts(a.facets.kind), CatalogRules.KINDS, q.kind), q.kind, CatalogRules::kindLabel, { m.toggle("kind", it) }) { m.clearFacet("kind") }
        }
    }
}

/** A category's icon (the app's line icons). */
private fun categoryIcon(category: String): ImageVector = when (category) {
    "work" -> LineIcons.Message
    "tasks" -> LineIcons.Note
    "code" -> LineIcons.Terminal
    "cloud" -> LineIcons.Server
    "sales" -> LineIcons.Account
    "money" -> LineIcons.Card
    "data" -> LineIcons.Monitor
    "design" -> LineIcons.Pencil
    "web" -> LineIcons.Globe
    "auto" -> LineIcons.Zap
    else -> LineIcons.Apps
}

/** A compact chip that opens the app's menu: each value as a checkbox item with its count, then Clear. */
@Composable
private fun MenuChip(title: String, rows: List<Pair<String, Int>>, picked: Set<String>, label: (String) -> String, onToggle: (String) -> Unit, onClear: () -> Unit) {
    if (rows.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Box {
        Chip(if (picked.isEmpty()) title else "$title ${picked.size}", on = picked.isNotEmpty(), onClick = { open = true }, size = PartSize.sm, role = Role.Button,
            trailing = { Icon(Icons.Filled.KeyboardArrowDown, null, Modifier.size(IconSize.inline)) })
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            rows.forEach { (v, n) ->
                DropdownMenuItem(
                    text = { Text(label(v)) },
                    leadingIcon = { Checkbox(checked = v in picked, onCheckedChange = null) },
                    trailingIcon = { Count(n) },
                    onClick = { onToggle(v) },
                )
            }
            if (picked.isNotEmpty()) {
                HorizontalDivider(color = LocalPalette.current.line)
                DropdownMenuItem(text = { Text(tr("Clear")) }, onClick = { open = false; onClear() })
            }
        }
    }
}

@Composable
private fun CatalogPanel(api: Api, list: List<CatalogItem>, offline: Boolean, busy: String?, onOpen: (CatalogItem, Boolean) -> Unit, onConnect: (CatalogItem) -> Unit) {
    val p = LocalPalette.current
    Panel {
        list.forEachIndexed { i, e ->
            if (i > 0) HorizontalDivider(color = p.line)
            CatalogRow(api, e, offline, busy == e.id, busy != null, { onOpen(e, false) }, { onConnect(e) })
        }
    }
}

/** A result: icon, name and what it does (wrapping, never cut); at the end its stars (small, faint) and an outlined
 *  Connect (Add account when it has an account and takes more), or a quiet Connected badge. A tap opens its sheet. */
@Composable
private fun CatalogRow(api: Api, e: CatalogItem, offline: Boolean, connecting: Boolean, anyBusy: Boolean, onOpen: () -> Unit, onConnect: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = tr("Details"), onClick = onOpen).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ConnectorIcon(api, e, 32.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(e.title, color = p.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            CatalogRules.rowLine(e).takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
        }
        CatalogRules.stars(e.stars)?.let { st -> Text("☆ $st", style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1) } // i18n-ignore: a number
        when {
            e.connected.isNotEmpty() && !e.accounts -> Badge(tr("Connected"), BadgeTone.neutral, size = BadgeSize.sm)
            else -> OutlinedButton(onClick = onConnect, enabled = !anyBusy && !offline, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp), modifier = Modifier.height(32.dp)) {
                Text(
                    when { connecting -> tr("Connecting…"); e.connected.isNotEmpty() -> tr("Add account"); else -> tr("Connect") },
                    Modifier.busy(connecting), style = MaterialTheme.typography.labelMedium, color = p.ink,
                )
            }
        }
    }
}

/** The open sheet: its entry, whether it opens with the form, and what a Connect without the form said is missing. */
data class CatalogSheet(val e: CatalogItem, val form: Boolean, val missing: ConnectMissing? = null)

/** What a Connect from the sheet ended in: close the sheet, or keep it open with what is missing or went wrong. */
sealed class SheetOutcome {
    object Close : SheetOutcome()
    data class Missing(val error: String, val missing: ConnectMissing) : SheetOutcome()
    data class Failed(val error: String) : SheetOutcome()
}

/**
 * An entry's detail sheet: who publishes it, its source, where it runs, how it signs in, its tools and the note or
 * warning of its source; then the connect form built only from its `auth` and `vars` (a secure field per key with its
 * help and key page, a field per value, the account name when it has `accounts`, the OAuth app's client id and secret,
 * the level), Connect (POST /api/connectors/connect) and Do it for me (an agent chat connects it).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun ConnectSheet(
    api: Api,
    e: CatalogItem,
    asksYou: Boolean,
    /** The app talks to a shared server: a local package runs "on this server", else "on this computer". */
    server: Boolean,
    offline: Boolean,
    /** Opens with the connect form (else the details first, Connect shows the form). */
    startForm: Boolean,
    /** What a Connect without the form (one tap, a pasted address) said is still missing. */
    startMissing: ConnectMissing?,
    onConnect: suspend (ConnectRequest) -> SheetOutcome,
    /** Starts the Do it for me chat; the server's error, if any. */
    onDoItForMe: suspend () -> String?,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var missing by remember(e.id) { mutableStateOf(startMissing) }
    var form by remember(e.id) { mutableStateOf(startForm || startMissing != null) }
    val fields = remember(e.id, missing) { CatalogRules.fields(e, missing) }
    // Empty at first: a value's default shows as its placeholder (the server uses it when nothing is sent).
    val values = remember(e.id) { mutableStateMapOf<String, String>() }
    var marked by remember(e.id) { mutableStateOf(startMissing?.let(CatalogRules::missingIds).orEmpty()) }
    var level by remember(e.id) { mutableStateOf(CatalogRules.startLevel(e, asksYou)) }
    var busy by remember(e.id) { mutableStateOf<String?>(null) }
    var error by remember(e.id) { mutableStateOf<String?>(null) }

    fun connect() {
        val empty = CatalogRules.empty(fields, values)
        if (empty.isNotEmpty()) { marked = empty; return }
        val v = { k: Field.Kind -> fields.filter { it.kind == k }.associate { it.name to (values[it.id] ?: "") } }
        val r = ConnectRequest(
            id = e.id,
            account = values["${Field.Kind.ACCOUNT.name}:account"].orEmpty(),
            email = values["${Field.Kind.EMAIL.name}:email"].orEmpty(),
            vars = v(Field.Kind.VAR), keys = v(Field.Kind.KEY),
            clientId = values["${Field.Kind.CLIENT_ID.name}:clientId"].orEmpty(),
            clientSecret = values["${Field.Kind.CLIENT_SECRET.name}:clientSecret"].orEmpty(),
            level = level,
        )
        scope.launch {
            busy = "connect"; error = null
            when (val o = onConnect(r)) {
                SheetOutcome.Close -> Unit
                is SheetOutcome.Missing -> { missing = o.missing; marked = CatalogRules.missingIds(o.missing); error = null }
                is SheetOutcome.Failed -> error = o.error
            }
            busy = null
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // Header: icon, title, publisher.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ConnectorIcon(api, e, 44.dp)
                Column(Modifier.weight(1f)) {
                    Text(e.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
                    Text(listOfNotNull(e.publisher?.name, e.publisher?.domain).filter { it.isNotBlank() }.distinct().joinToString(" · ").ifEmpty { e.id }, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (e.about.isNotBlank()) Text(e.about, style = MaterialTheme.typography.bodyMedium, color = p.ink)
            // What it is, as the Settings list's rows.
            Column(Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 2.dp)) {
                val rows = listOfNotNull(
                    tr("Source##catalog") to CatalogRules.sourceLabel(CatalogRules.sourceOf(e)),
                    CatalogRules.runs(e, server)?.let { tr("Runs") to it },
                    tr("Sign-in") to CatalogRules.kindAbout(e.auth.kind),
                    e.stars?.let { tr("Stars") to CatalogRules.starsLine(it) },
                    tr("Category") to CatalogRules.categoryLabel(e.category),
                )
                rows.forEachIndexed { i, (k, v) ->
                    if (i > 0) HorizontalDivider(color = p.line)
                    Row(Modifier.padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(k, Modifier.width(96.dp), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
                        Text(v, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = p.ink, textAlign = TextAlign.End)
                    }
                }
            }
            // The connect form, from the entry's auth and vars only.
            if (form) {
                fields.forEach { f ->
                    // An OAuth app of the person's own names where the sign-in comes back to, right above its client id.
                    if (f.kind == Field.Kind.CLIENT_ID) RedirectBlock(api, e, asksYou)
                    val bad = f.id in marked
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        OutlinedTextField(
                            values[f.id] ?: "", { values[f.id] = it; marked = marked - f.id }, Modifier.fillMaxWidth(), singleLine = true,
                            label = { Text(if (f.required || f.kind != Field.Kind.VAR) f.label else "${f.label} (${tr("optional")})") },
                            // A key: "Paste the key"; a value: its default. Never a name in the key store.
                            placeholder = (if (f.kind == Field.Kind.KEY) tr("Paste the key") else f.default?.takeIf { it.isNotBlank() })?.let { h -> { Text(h, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
                            isError = bad,
                            visualTransformation = if (f.secure) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                            keyboardOptions = KeyboardOptions(keyboardType = if (f.secure) KeyboardType.Password else if (f.kind == Field.Kind.EMAIL) KeyboardType.Email else KeyboardType.Text, autoCorrectEnabled = false),
                            // Under the field: its help, the key page, and for a secret where it goes.
                            supportingText = if (f.help == null && f.url == null && !f.secure) null else { {
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    f.help?.let { Text(it) }
                                    f.url?.let { u -> Text(tr("Open the key page"), color = p.info, modifier = Modifier.clickable(role = Role.Button) { dev.taskdesk.mobile.setup.openUrl(ctx, u) }) }
                                    if (f.secure) Text(tr("It goes into your key store and never shows again."))
                                }
                            } },
                        )
                    }
                }
                // The level: how agents may use it ("Asks you" only on a shared server).
                Text(tr("For agents"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.padding(top = 4.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    CatalogRules.LEVELS.forEach { l ->
                        Chip(tr(ConnectorRules.levelText(l)), on = level == l, onClick = { level = l }, role = Role.RadioButton, enabled = l != "approval" || asksYou, size = PartSize.sm)
                    }
                }
                Text(CatalogRules.levelAbout(level, asksYou), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                CatalogRules.stillNeeded(fields, marked)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
            }
            // One quiet note: the entry's own note, its source's note, then No guarantee.
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                CatalogRules.notes(e).forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
            }
            error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = p.danger) }
            // Close and Do it for me (quiet), Connect (primary).
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss) { Text(tr("Close"), color = p.inkMuted) }
                TextButton(onClick = { scope.launch { busy = "agent"; error = null; onDoItForMe()?.let { error = it }; busy = null } }, enabled = busy == null && !offline) {
                    Text(tr("Do it for me"), Modifier.busy(busy == "agent"), color = p.ink)
                }
                Spacer(Modifier.weight(1f))
                if (form) Button(onClick = { connect() }, enabled = busy == null && !offline) {
                    Text(if (busy == "connect") tr("Connecting…") else tr("Connect"), Modifier.busy(busy == "connect"), fontWeight = FontWeight.SemiBold)
                } else Button(onClick = { form = true }, enabled = !offline) {
                    Text(if (e.connected.isNotEmpty()) tr("Add account") else tr("Connect"), fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

/** The redirect address an OAuth app of the person's own must name (the web's form does the same): the address of
 *  this server for the connector's name (GET /api/logins/redirect), the loopback one on a computer for one person;
 *  a code line with Copy, then how to use it. */
@Composable
private fun RedirectBlock(api: Api, e: CatalogItem, asksYou: Boolean) {
    val p = LocalPalette.current
    val redirect by produceState<String?>(null, e.name, asksYou) {
        value = if (!asksYou) "http://localhost:53682/callback" // i18n-ignore: an address
        else runCatching { api.loginRedirect(e.name) }.getOrDefault("")
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(tr("Redirect address for your OAuth app"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
        when (val r = redirect) {
            null -> Skeleton(width = 240.dp, height = 36.dp, radius = 8.dp)
            "" -> Text(tr("Shown once the connector is added; Do it for me sets the app up for you."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
            else -> CodeCopyLine(r)
        }
        Text(tr("Make an OAuth app at the service with this redirect address, then paste its client id and secret."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
    }
}

/** A line of code (an address, a command) in monospace with a Copy button, as the web's code line with Copy. */
@Composable
internal fun CodeCopyLine(code: String, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    Row(modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(8.dp)).border(1.dp, p.line, RoundedCornerShape(8.dp)).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(code, Modifier.weight(1f).padding(vertical = 8.dp), style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), color = p.ink)
        TextButton(onClick = { clip.setText(AnnotatedString(code)) }) { Text(tr("Copy")) }
    }
}

/** An entry's icon on a light tile (the same address the web loads, with the phone's token); its first letter while it
 *  has none or it does not load, the shimmer while it loads. */
@Composable
internal fun ConnectorIcon(api: Api, e: CatalogItem, size: Dp) {
    val p = LocalPalette.current
    val px = with(LocalDensity.current) { size.roundToPx() }
    val path = e.icon?.takeIf { !api.demo && (it.startsWith("/connectors/") || it.startsWith("/connector-icons/")) }
    val img by produceState<Pair<Boolean, ImageBitmap?>>((path == null) to null, path, px) {
        value = true to path?.let { CatalogIcons.load(api, it, px) }
    }
    val shape = RoundedCornerShape(size / 4.5f)
    Box(Modifier.size(size).clip(shape).background(Color.White, shape).border(0.5.dp, p.line, shape), contentAlignment = Alignment.Center) {
        val (done, bmp) = img
        when {
            !done -> Box(Modifier.size(size).shimmer())
            bmp != null -> Image(bmp, e.title, Modifier.size(size * 0.72f))
            else -> Text(CatalogRules.letter(e), color = Color(0xFF5C5C66), fontWeight = FontWeight.SemiBold, style = if (size >= 40.dp) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge) // design-lint: allow the letter sits on the icon tile, which stays white in dark mode too (logos need it)
        }
    }
}

/** Icons in memory (per address and size); SVG drawn with SvgIcon, PNG and other images decoded. */
internal object CatalogIcons {
    private val cache = LruCache<String, ImageBitmap>(96)
    private val failed = java.util.Collections.synchronizedSet(mutableSetOf<String>())

    suspend fun load(api: Api, path: String, px: Int): ImageBitmap? {
        val key = "$path@$px"
        cache.get(key)?.let { return it }
        if (path in failed) return null
        return withContext(Dispatchers.IO) {
            runCatching {
                Api.http.newCall(api.iconRequest(path)).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val type = r.header("content-type").orEmpty()
                    val bytes = r.body?.bytes() ?: return@use null
                    if (bytes.size > 512 * 1024) return@use null
                    val svg = "svg" in type || path.endsWith(".svg") || String(bytes, 0, minOf(bytes.size, 200)).trimStart().startsWith("<")
                    if (svg) SvgIcon.parse(String(bytes, Charsets.UTF_8))?.let { draw(it, px) }
                    else BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                }
            }.getOrNull()
        }.also { if (it != null) cache.put(key, it) else failed += path }
    }

    /** The icon fitted into a square of `px`, centred. */
    fun draw(icon: SvgIcon.Icon, px: Int): ImageBitmap {
        val bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        val s = minOf(px / icon.width, px / icon.height)
        c.translate((px - icon.width * s) / 2f, (px - icon.height * s) / 2f)
        c.scale(s, s)
        c.translate(-icon.x, -icon.y)
        for (sh in icon.shapes) {
            val path = runCatching { PathParser().parsePathString(sh.d).toPath().asAndroidPath() }.getOrNull() ?: continue
            path.fillType = if (sh.evenOdd) android.graphics.Path.FillType.EVEN_ODD else android.graphics.Path.FillType.WINDING
            val m = sh.m
            path.transform(android.graphics.Matrix().apply { setValues(floatArrayOf(m[0].toFloat(), m[2].toFloat(), m[4].toFloat(), m[1].toFloat(), m[3].toFloat(), m[5].toFloat(), 0f, 0f, 1f)) })
            sh.fill?.let { col -> c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = col.toInt() }) }
            sh.stroke?.let { col ->
                val scale = kotlin.math.sqrt(kotlin.math.abs(m[0] * m[3] - m[1] * m[2])).toFloat()
                c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = col.toInt(); strokeWidth = sh.strokeWidth * scale; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND })
            }
        }
        return bmp.asImageBitmap()
    }
}
