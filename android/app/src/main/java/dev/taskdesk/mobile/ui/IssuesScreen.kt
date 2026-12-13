package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.taskdesk.mobile.IssueRules
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.TodoRules
import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.TaskItem
import androidx.compose.foundation.border
import androidx.compose.ui.draw.clip

/** What the Issues tab does. */
class IssueActions(
    val view: (Store.IssueView) -> Unit,
    val edit: (Issue, Map<String, Any?>) -> Unit,
    val done: (Issue) -> Unit,
    /** A new issue; `agent`: an agent starts on it right after. */
    val add: (Map<String, Any?>, agent: Boolean) -> Unit,
    /** Start an agent on it (or open the one already on it). */
    val startAgent: (Issue) -> Unit,
    val openTask: (String) -> Unit,
    val refresh: () -> Unit,
)

/**
 * The Issues tab (docs/todos.md, the web's Issues page): the board one lane at a time (Backlog · You · Agents · Done),
 * or the list by status; Mine · Agents · All, group chips and search. A tap opens the issue, a swipe marks it done.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IssuesScreen(
    list: IssueList,
    tasks: List<TaskItem>,
    view: Store.IssueView,
    offline: Boolean,
    starting: String?,
    actions: IssueActions,
) {
    val p = LocalPalette.current
    var group by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    var showOlder by rememberSaveable { mutableStateOf(false) }
    var openDone by rememberSaveable { mutableStateOf(false) }
    var editing by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var display by remember { mutableStateOf(false) }
    // The board's open column under a grouping other than "Who does it" (its lanes are `view.lane`).
    var column by rememberSaveable { mutableStateOf<String?>(null) }
    val ctx = IssueRules.GroupCtx(list.me, list.people.map { it.id }, list.groups.map { it.id }, list.labels.map { it.name })
    val cmp = IssueRules.sorter(view.order, view.desc)
    val lanes = !view.list && view.groupBy == IssueRules.GroupBy.WHO
    val taskOf = { id: String? -> id?.let { t -> tasks.firstOrNull { it.id == t } } }
    val shown = IssueRules.filter(list.issues, view.who, group?.takeIf { g -> list.groups.any { it.id == g } }, query, list.me)
    // The board's columns by another grouping: one at a time, picked in a row of chips.
    val columns = if (view.list || lanes) emptyList() else
        IssueRules.groupIssues(shown.filter { showOlder || IssueRules.recentEnough(it) }, view.groupBy, ctx, IssueRules.doneLast(cmp), empty = view.groupBy in IssueRules.FIXED_KEYS)
            .filter { (k, rows) -> k != "canceled" || rows.isNotEmpty() }
    val col = columns.firstOrNull { it.first == column } ?: columns.firstOrNull()

    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr("To-dos"), fontWeight = FontWeight.SemiBold) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                actions = {
                    IconButton(onClick = { searching = !searching; if (!searching) query = "" }) {
                        Icon(if (searching) Icons.Filled.Close else Icons.Filled.Search, if (searching) tr("Close the search") else tr("Search to-dos"))
                    }
                    // Display (Linear's Display options): layout, grouping, ordering.
                    TextButton(onClick = { display = true }) {
                        Text(tr("Display"), color = p.ink, maxLines = 1)
                        Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
                    }
                },
            )
        },
        floatingActionButton = {
            if (!offline) FloatingActionButton(onClick = { adding = true }, containerColor = p.ink, contentColor = p.onInk) { Icon(Icons.Filled.Add, tr("New to-do")) }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            if (searching) {
                TextField(
                    value = query, onValueChange = { query = it }, singleLine = true,
                    placeholder = { Text(tr("Search to-dos")) },
                    leadingIcon = { Icon(Icons.Filled.Search, null) },
                    trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Filled.Clear, tr("Clear")) } },
                    shape = RoundedCornerShape(12.dp),
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, focusedContainerColor = p.surfaceStrong, unfocusedContainerColor = p.surfaceStrong),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
            // Mine · Agents · All, then the groups.
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                IssueRules.Who.entries.forEach { w -> FilterChip(selected = view.who == w, onClick = { actions.view(view.copy(who = w)) }, label = { Text(w.label) }) }
                if (list.groups.isNotEmpty()) {
                    Box(Modifier.padding(horizontal = 4.dp).size(width = 1.dp, height = 20.dp).background(p.line))
                    list.groups.forEach { g ->
                        FilterChip(
                            selected = group == g.id, onClick = { group = if (group == g.id) null else g.id },
                            label = { Text(g.name) },
                            leadingIcon = { Box(Modifier.size(8.dp).background(groupColor(g.color, p.inkFaint), CircleShape)) },
                        )
                    }
                }
            }
            if (columns.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    columns.forEach { (k, rows) ->
                        FilterChip(
                            selected = col?.first == k, onClick = { column = k },
                            label = { Text(if (rows.isNotEmpty()) "${IssueRules.groupName(view.groupBy, k, list)} ${rows.size}" else IssueRules.groupName(view.groupBy, k, list), maxLines = 1) },
                            leadingIcon = { GroupGlyph(view.groupBy, k, list) },
                        )
                    }
                }
            }
            if (lanes) {
                val counts = IssueRules.Lane.entries.associateWith { l ->
                    val items = IssueRules.lane(shown, l, view.order, view.desc)
                    if (l == IssueRules.Lane.DONE && !showOlder) items.count { IssueRules.recentDone(it) } else items.size
                }
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                    IssueRules.Lane.entries.forEachIndexed { n, l ->
                        SegmentedButton(
                            selected = view.lane == l, onClick = { actions.view(view.copy(lane = l)) },
                            shape = SegmentedButtonDefaults.itemShape(n, IssueRules.Lane.entries.size), icon = {},
                        ) {
                            val c = counts[l] ?: 0
                            Text(if (c > 0) "${l.label} $c" else l.label, maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))

            val row: @Composable (Issue) -> Unit = { i ->
                // A card with room to the screen's edges (16 dp, like the chips above it).
                Box(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).clip(RoundedCornerShape(12.dp)).border(0.5.dp, p.line, RoundedCornerShape(12.dp))) {
                    IssueSwipeRow(i, list, taskOf(i.agentTask), enabled = !offline, onDone = { actions.done(i) }, onReopen = { actions.edit(i, mapOf("status" to "todo")) }) { editing = i.id }
                }
            }
            if (lanes) {
                val all = IssueRules.lane(shown, view.lane, view.order, view.desc)
                val items = if (view.lane == IssueRules.Lane.DONE && !showOlder) all.filter { IssueRules.recentDone(it) } else all
                LazyColumn(Modifier.fillMaxSize()) {
                    if (items.isEmpty()) item("empty") { Empty(emptyText(view, query, all.isNotEmpty())) }
                    items(items, key = { it.id }) { row(it) }
                    if (view.lane == IssueRules.Lane.DONE && all.size > items.size) item("older") {
                        TextButton(onClick = { showOlder = true }, modifier = Modifier.padding(horizontal = 8.dp)) { Text(tr("Show {n} older", "n" to all.size - items.size), color = p.inkMuted) }
                    }
                    if (view.lane == IssueRules.Lane.DONE && showOlder && all.any { !IssueRules.recentDone(it) }) item("recent") {
                        TextButton(onClick = { showOlder = false }, modifier = Modifier.padding(horizontal = 8.dp)) { Text(tr("Only the last 14 days"), color = p.inkMuted) }
                    }
                    item("end") { Spacer(Modifier.height(88.dp)) }
                }
            } else if (!view.list) {
                val items = col?.second.orEmpty()
                val older = shown.count { !IssueRules.recentEnough(it) }
                LazyColumn(Modifier.fillMaxSize()) {
                    if (items.isEmpty()) item("empty") { Empty(if (query.isNotBlank()) tr("No to-do matches.") else tr("Nothing here.")) }
                    items(items, key = { it.id }) { row(it) }
                    if (older > 0) item("older") {
                        TextButton(onClick = { showOlder = !showOlder }, modifier = Modifier.padding(horizontal = 8.dp)) {
                            Text(if (showOlder) tr("Only the last 14 days") else tr("Show {n} older", "n" to older), color = p.inkMuted)
                        }
                    }
                    item("end") { Spacer(Modifier.height(88.dp)) }
                }
            } else {
                // The list: one section per group; under Status, Done and Won't do fold below. Done ones for 14 days.
                val byStatus = view.groupBy == IssueRules.GroupBy.STATUS
                val sections = IssueRules.groupIssues(shown.filter { IssueRules.recentEnough(it) }, view.groupBy, ctx, IssueRules.doneLast(cmp))
                LazyColumn(Modifier.fillMaxSize()) {
                    if (shown.none { !IssueRules.closed(it) }) item("empty") {
                        Empty(if (query.isNotBlank()) tr("No to-do matches.") else when (view.who) { IssueRules.Who.MINE -> tr("Nothing for you to do."); IssueRules.Who.AGENTS -> tr("No agent works on a to-do."); else -> tr("Nothing to do.") })
                    }
                    sections.forEach { (s, rows) ->
                        val folds = byStatus && (s == "done" || s == "canceled")
                        if (view.groupBy != IssueRules.GroupBy.NONE) item("h-$s") {
                            Row(
                                Modifier.fillMaxWidth().then(if (folds) Modifier.clickable { openDone = !openDone } else Modifier).padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                GroupGlyph(view.groupBy, s, list)
                                Text(IssueRules.groupName(view.groupBy, s, list), style = MaterialTheme.typography.labelLarge, color = p.ink, fontWeight = FontWeight.SemiBold)
                                Text("${rows.size}", style = MaterialTheme.typography.labelLarge, color = p.inkFaint)
                                if (folds) Icon(if (openDone) Icons.Filled.KeyboardArrowDown else Icons.Filled.KeyboardArrowRight, if (openDone) tr("Hide done to-dos") else tr("Show done to-dos"), tint = p.inkFaint, modifier = Modifier.size(18.dp))
                            }
                        }
                        // A to-do with several labels is in each label's section, so keys carry the section.
                        if (!folds || openDone) items(rows, key = { "$s/${it.id}" }) { row(it) }
                    }
                    item("end") { Spacer(Modifier.height(88.dp)) }
                }
            }
        }
    }

    if (display) DisplaySheet(view, onDismiss = { display = false }) { actions.view(it) }

    editing?.let { id -> list.issues.firstOrNull { it.id == id } }?.let { i ->
        IssueEditor(i, list, tasks, starting = starting == i.id, offline = offline, onDismiss = { editing = null },
            onOpenTask = { t -> editing = null; actions.openTask(t) },
            onStartAgent = { editing = null; actions.startAgent(i) },
        ) { fields, agent ->
            editing = null
            actions.edit(i, fields)
            if (agent) actions.startAgent(i)
        }
    }
    if (adding) {
        // From the You lane or Mine: for me; from the Agents lane: an agent starts on it; else the backlog.
        val forMe = (lanes && view.lane == IssueRules.Lane.PEOPLE) || view.who == IssueRules.Who.MINE
        val forAgent = lanes && view.lane == IssueRules.Lane.AGENTS
        // From a board column: the column's status, priority, group or label.
        val colKey = col?.first?.takeIf { !view.list && !lanes }
        val colStatus = colKey?.takeIf { view.groupBy == IssueRules.GroupBy.STATUS }
        IssueEditor(null, list, tasks, starting = false, offline = offline, onDismiss = { adding = false }, onOpenTask = {}, onStartAgent = {},
            defaults = IssueDefaults(
                status = colStatus ?: if (forMe) "todo" else if (forAgent) "progress" else "backlog",
                assignee = if (forAgent) "agent" else if (forMe) list.me else null,
                group = colKey?.takeIf { view.groupBy == IssueRules.GroupBy.GROUP }?.ifEmpty { null } ?: group,
                priority = colKey?.takeIf { view.groupBy == IssueRules.GroupBy.PRIORITY }?.toIntOrNull() ?: 0,
                labels = colKey?.takeIf { view.groupBy == IssueRules.GroupBy.LABEL && it != IssueRules.NO_LABEL }
                    ?.let { k -> listOf(list.labels.firstOrNull { it.name.lowercase() == k }?.name ?: k) }.orEmpty(),
            ),
        ) { fields, agent ->
            adding = false
            actions.add(fields, agent)
        }
    }
}

/** Display (Linear's Display options, web/issues.ts): List or Board, Grouping (the board's columns) and Ordering with
 *  its direction. Kept on this phone. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun DisplaySheet(view: Store.IssueView, onDismiss: () -> Unit, onChange: (Store.IssueView) -> Unit) {
    val p = LocalPalette.current
    val head: @Composable (String) -> Unit = { Text(it, style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.padding(top = 12.dp, bottom = 6.dp)) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            Text(tr("Display"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
            Spacer(Modifier.height(8.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf(true to tr("List"), false to tr("Board")).forEachIndexed { n, (isList, name) ->
                    SegmentedButton(selected = view.list == isList, onClick = { onChange(view.copy(list = isList)) }, shape = SegmentedButtonDefaults.itemShape(n, 2)) { Text(name) }
                }
            }
            head(if (view.list) tr("Grouping") else tr("Columns"))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                IssueRules.GroupBy.forLayout(!view.list).forEach { g ->
                    FilterChip(selected = view.groupBy == g, onClick = { onChange(view.withGroup(g)) }, label = { Text(g.label) })
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { head(tr("Ordering")) }
                if (view.order.hasDirection) TextButton(onClick = { onChange(view.copy(desc = !view.desc)) }) {
                    Icon(if (view.desc) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (view.desc) tr("Descending") else tr("Ascending"), color = p.ink)
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                IssueRules.OrderBy.entries.forEach { o ->
                    FilterChip(selected = view.order == o, onClick = { onChange(view.copy(order = o)) }, label = { Text(o.label) })
                }
            }
            val default = Store.IssueView(list = view.list, lane = view.lane, who = view.who)
            if (view.order != default.order || view.desc || view.listGroup != default.listGroup || view.boardGroup != default.boardGroup) {
                TextButton(onClick = { onChange(view.copy(order = default.order, desc = false, listGroup = default.listGroup, boardGroup = default.boardGroup)) }, modifier = Modifier.padding(top = 8.dp)) {
                    Text(tr("Reset to default"), color = p.inkMuted)
                }
            }
        }
    }
}

/** The small mark in front of a group's name: its status or priority glyph, a group's color. */
@Composable
private fun GroupGlyph(by: IssueRules.GroupBy, key: String, list: IssueList) {
    when (by) {
        IssueRules.GroupBy.STATUS -> StatusGlyph(key)
        IssueRules.GroupBy.PRIORITY -> PriorityGlyph(key.toIntOrNull() ?: 0)
        IssueRules.GroupBy.GROUP -> Box(Modifier.size(8.dp).background(groupColor(list.groups.firstOrNull { it.id == key }?.color.orEmpty(), LocalPalette.current.inkFaint), CircleShape))
        IssueRules.GroupBy.LABEL -> if (key != IssueRules.NO_LABEL) Box(Modifier.size(8.dp).background(groupColor(list.labels.firstOrNull { it.name.lowercase() == key }?.color.orEmpty(), LocalPalette.current.inkFaint), CircleShape))
        else -> {}
    }
}

private fun emptyText(view: Store.IssueView, query: String, hasOlder: Boolean): String = when {
    query.isNotBlank() -> tr("No to-do matches.")
    view.lane == IssueRules.Lane.BACKLOG -> tr("Nothing waiting.")
    view.lane == IssueRules.Lane.PEOPLE -> tr("Nothing for you to do.")
    view.lane == IssueRules.Lane.AGENTS -> tr("No agent works on a to-do.")
    hasOlder -> tr("Nothing done in the last 14 days.")
    else -> tr("Nothing done lately.")
}

@Composable
private fun Empty(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Text(text, color = LocalPalette.current.inkFaint) }
}

/** A row that a swipe to the right marks done (or opens again when it is closed). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IssueSwipeRow(i: Issue, list: IssueList, agentTask: TaskItem?, enabled: Boolean, onDone: () -> Unit, onReopen: () -> Unit, onClick: () -> Unit) {
    val p = LocalPalette.current
    val closed = IssueRules.closed(i)
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        if (v == SwipeToDismissBoxValue.StartToEnd) { if (closed) onReopen() else onDone() }
        // The row stays: the list moves it when its status changes.
        false
    })
    SwipeToDismissBox(
        state = state,
        enableDismissFromStartToEnd = enabled,
        enableDismissFromEndToStart = false,
        backgroundContent = {
            Row(Modifier.fillMaxSize().background(if (closed) p.surfaceStrong else p.live).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(if (closed) Icons.Filled.Refresh else Icons.Filled.Check, null, tint = if (closed) p.ink else Color.White)
                Text(if (closed) tr("Open again") else tr("Done"), color = if (closed) p.ink else Color.White, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
            }
        },
    ) {
        IssueRow(i, list, agentTask, onClick)
    }
}

/** One issue: priority, key and title; below who does it (an agent's live state), the due date, labels and group. */
@Composable
fun IssueRow(i: Issue, list: IssueList, agentTask: TaskItem?, onClick: () -> Unit) {
    val p = LocalPalette.current
    val closed = IssueRules.closed(i)
    Row(Modifier.fillMaxWidth().background(p.surface).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.padding(top = 2.dp).size(18.dp), contentAlignment = Alignment.Center) { PriorityGlyph(i.priority) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    i.text, color = if (closed) p.inkFaint else p.ink, maxLines = 3, overflow = TextOverflow.Ellipsis,
                    textDecoration = if (i.status == "canceled") TextDecoration.LineThrough else null,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                // Linear's rows lead with the key.
                Text(i.key, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1)
                val agent = if (i.assignee == "agent" && !closed) IssueRules.agentState(agentTask) else null
                when {
                    agent != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                        if (agent == IssueRules.AgentState.WORKING || agent == IssueRules.AgentState.NEEDS)
                            Dot(if (agent == IssueRules.AgentState.NEEDS) DotTone.bad else DotTone.ok, modifier = Modifier.padding(end = 4.dp))
                        Text(agent.text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = if (agent == IssueRules.AgentState.NEEDS) p.danger else p.inkMuted)
                    }
                    i.assignee != null || list.people.size > 1 ->
                        Text(IssueRules.assigneeName(i.assignee, list.me, list.people), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
                }
                if (!closed) i.due?.let { d ->
                    val (text, tone) = TodoRules.label(d)
                    Text(text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = toneColor(tone))
                    if (!i.remind.isNullOrEmpty()) Icon(Icons.Filled.Notifications, tr("Reminders"), tint = toneColor(tone), modifier = Modifier.size(12.dp))
                }
                i.labels.take(3).forEach { l ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(6.dp).background(groupColor(list.labels.firstOrNull { it.name == l }?.color.orEmpty(), p.inkFaint), CircleShape))
                        Text(l, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, modifier = Modifier.padding(start = 3.dp))
                    }
                }
                list.groups.firstOrNull { it.id == i.group }?.let { g ->
                    Text(g.name, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** The web's status icons: dashed circle (backlog), circle (todo), half (in progress), three quarters (in review),
 *  filled with a tick (done), crossed (canceled). */
@Composable
fun StatusGlyph(status: String, size: Int = 14) {
    val p = LocalPalette.current
    val dark = p.bg.red < 0.5f
    val color = when (status) {
        "progress" -> if (dark) Color(0xFFF59E0B) else Color(0xFFB45309)
        "review" -> if (dark) Color(0xFF60A5FA) else Color(0xFF2563EB)
        "done" -> if (dark) Color(0xFF4ADE80) else Color(0xFF16A34A)
        else -> p.inkFaint
    }
    Canvas(Modifier.size(size.dp).semantics { contentDescription = IssueRules.name(status) }) {
        val r = this.size.minDimension / 2
        val w = r * 0.22f
        val c = Offset(r, r)
        when (status) {
            "backlog" -> drawCircle(color, r - w / 2, c, style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(r * 0.45f, r * 0.35f))))
            "done" -> {
                drawCircle(color, r, c)
                val s = Stroke(w * 1.1f)
                drawLine(Color.White, Offset(r * 0.55f, r * 1.02f), Offset(r * 0.88f, r * 1.35f), s.width)
                drawLine(Color.White, Offset(r * 0.88f, r * 1.35f), Offset(r * 1.45f, r * 0.7f), s.width)
            }
            "canceled" -> {
                drawCircle(color, r, c)
                drawLine(p.bg, Offset(r * 0.62f, r * 0.62f), Offset(r * 1.38f, r * 1.38f), w * 1.1f)
                drawLine(p.bg, Offset(r * 1.38f, r * 0.62f), Offset(r * 0.62f, r * 1.38f), w * 1.1f)
            }
            else -> {
                drawCircle(color, r - w / 2, c, style = Stroke(w))
                val sweep = when (status) { "progress" -> 180f; "review" -> 270f; else -> 0f }
                if (sweep > 0) {
                    val inner = r * 0.55f
                    drawArc(color, -90f, sweep, useCenter = true, topLeft = Offset(r - inner, r - inner), size = Size(inner * 2, inner * 2))
                }
            }
        }
    }
}

/** The web's priority icons: a red "!" square (urgent), three bars filled by priority, a dash (none). */
@Composable
fun PriorityGlyph(priority: Int) {
    val p = LocalPalette.current
    val desc = IssueRules.priorityName(priority)
    Canvas(Modifier.size(14.dp).semantics { contentDescription = desc }) {
        val s = size.minDimension
        when (priority) {
            1 -> {
                drawRoundRect(p.danger, size = Size(s, s), cornerRadius = androidx.compose.ui.geometry.CornerRadius(s * 0.2f))
                drawLine(Color.White, Offset(s / 2, s * 0.22f), Offset(s / 2, s * 0.6f), s * 0.14f)
                drawCircle(Color.White, s * 0.08f, Offset(s / 2, s * 0.77f))
            }
            2, 3, 4 -> {
                val filled = 5 - priority  // high 3, medium 2, low 1
                val bw = s * 0.22f
                for (n in 0 until 3) {
                    val h = s * (0.4f + 0.3f * n)
                    drawRoundRect(if (n < filled) p.inkMuted else p.line, topLeft = Offset(n * (bw + s * 0.17f), s - h), size = Size(bw, h), cornerRadius = androidx.compose.ui.geometry.CornerRadius(bw * 0.3f))
                }
            }
            else -> drawLine(p.inkFaint, Offset(s * 0.15f, s / 2), Offset(s * 0.85f, s / 2), s * 0.12f)
        }
    }
}

/** What a new issue starts with. */
class IssueDefaults(val status: String, val assignee: String?, val group: String?, val priority: Int = 0, val labels: List<String> = emptyList())

/**
 * An issue's page (full screen): title, notes, status, priority, who does it (also "Agent", which starts one), group
 * and labels; the agent's task and the task it came from. `issue` null: a new one (without group and labels a small
 * model files and labels it, like the web's quick add). `onSave(fields, startAgent)`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IssueEditor(
    issue: Issue?,
    list: IssueList,
    tasks: List<TaskItem>,
    starting: Boolean,
    offline: Boolean,
    onDismiss: () -> Unit,
    onOpenTask: (String) -> Unit,
    onStartAgent: () -> Unit,
    defaults: IssueDefaults? = null,
    onSave: (Map<String, Any?>, Boolean) -> Unit,
) {
    val p = LocalPalette.current
    var text by remember { mutableStateOf(issue?.text.orEmpty()) }
    var notes by remember { mutableStateOf(issue?.notes.orEmpty()) }
    var status by remember { mutableStateOf(issue?.status ?: defaults?.status ?: "backlog") }
    var priority by remember { mutableStateOf(issue?.priority ?: defaults?.priority ?: 0) }
    var assignee by remember { mutableStateOf(issue?.assignee ?: defaults?.assignee) }
    var group by remember { mutableStateOf(issue?.group ?: defaults?.group) }
    var labels by remember { mutableStateOf((issue?.labels ?: defaults?.labels).orEmpty().toSet()) }
    var due by remember { mutableStateOf(issue?.due) }
    var remind by remember { mutableStateOf(issue?.remind.orEmpty().toSet()) }
    val agentTask = issue?.agentTask?.let { id -> tasks.firstOrNull { it.id == id } }?.takeIf { it.status != "archived" }
    val from = issue?.taskId?.let { id -> tasks.firstOrNull { it.id == id } }?.takeIf { it.id != issue.agentTask }
    // Choosing "Agent" starts one (unless one is on it already); the issue then follows the agent's task.
    val startsAgent = assignee == "agent" && agentTask == null && (issue == null || !IssueRules.closed(issue))

    fun save() {
        if (issue == null) {
            onSave(IssueRules.newIssueBody(text, notes, status, priority, assignee, group, labels.toList().sorted(), due, TodoRules.remindBody(due, remind)), startsAgent)
            return
        }
        val fields = buildMap<String, Any?> {
            put("title", text.trim())
            put("notes", notes)
            put("status", status)
            put("priority", priority)
            // The agent's start sets "agent" itself (and In progress).
            if (!startsAgent) put("assignee", assignee)
            put("group", group)
            put("labels", labels.toList().sorted())
            put("due", due)
            put("remind", TodoRules.remindBody(due, remind))
        }
        onSave(fields, startsAgent)
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            containerColor = p.bg,
            topBar = {
                TopAppBar(
                    title = { Text(if (issue == null) tr("New to-do") else tr("To-do"), fontWeight = FontWeight.SemiBold) },
                    navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, tr("Cancel")) } },
                    actions = {
                        TextButton(enabled = text.isNotBlank() && !offline && !starting, onClick = ::save) {
                            Text(if (issue == null) tr("Add") else tr("Save"), fontWeight = FontWeight.SemiBold)
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                )
            },
        ) { pad ->
            Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = text, onValueChange = { text = it.replace("\n", " ") }, label = { Text(if (issue == null) tr("What needs doing") else tr("Title")) },
                    modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text(tr("Notes")) }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                if (issue == null && group == null && labels.isEmpty()) Text(tr("Without a group or tags, we sort and tag it for you."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)

                Picker(tr("Status"), IssueRules.name(status), { StatusGlyph(status) }, IssueRules.STATUSES.map { s -> Choice(IssueRules.name(s), { StatusGlyph(s) }) { status = s } })
                Picker(tr("Priority"), IssueRules.priorityName(priority), { PriorityGlyph(priority) }, (0..4).map { n -> Choice(IssueRules.priorityName(n), { PriorityGlyph(n) }) { priority = n } })
                val who = buildList {
                    add(Choice(tr("Nobody yet")) { assignee = null })
                    add(Choice(tr("You")) { assignee = list.me; if (status == "backlog") status = "todo" })
                    list.people.filter { it.id != list.me }.forEach { person -> add(Choice(person.name) { assignee = person.id }) }
                    if (issue == null || !IssueRules.closed(issue)) add(Choice(tr("An agent")) { assignee = "agent" })
                }
                Picker(tr("Who does it"), IssueRules.assigneeName(assignee, list.me, list.people), null, who)
                if (startsAgent) Text(tr("An agent works on it in a new chat. The to-do moves to Doing and you see here what the agent is doing."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                Picker(tr("Group"), list.groups.firstOrNull { it.id == group }?.name ?: tr("None"), null,
                    listOf(Choice(tr("None")) { group = null }) + list.groups.map { g -> Choice(g.name, { Box(Modifier.size(8.dp).background(groupColor(g.color, p.inkFaint), CircleShape)) }) { group = g.id } })
                DueAndReminders(due, { due = it }, remind) { remind = it }

                val allLabels = (list.labels.map { it.name } + labels).distinct()
                if (allLabels.isNotEmpty()) {
                    Text(tr("Tags"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        allLabels.forEach { l ->
                            val on = l in labels
                            FilterChip(
                                selected = on, onClick = { labels = if (on) labels - l else labels + l }, label = { Text(l) },
                                leadingIcon = { Box(Modifier.size(8.dp).background(groupColor(list.labels.firstOrNull { it.name == l }?.color.orEmpty(), p.inkFaint), CircleShape)) },
                            )
                        }
                    }
                }

                if (issue != null) {
                    HorizontalDivider(color = p.line)
                    when {
                        agentTask != null -> TextButton(onClick = { onOpenTask(agentTask.id) }) { Text(tr("Open the agent's task")) }
                        !IssueRules.closed(issue) -> TextButton(enabled = !offline && !starting, onClick = onStartAgent) {
                            Icon(Icons.Filled.PlayArrow, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(if (starting) tr("Starting…") else tr("Start with an agent"))
                        }
                    }
                    if (from != null) TextButton(onClick = { onOpenTask(from.id) }) { Text(tr("Open the task it came from")) }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

private class Choice(val label: String, val icon: (@Composable () -> Unit)? = null, val pick: () -> Unit)

/** A labelled field that opens a menu of choices. */
@Composable
private fun Picker(label: String, value: String, icon: (@Composable () -> Unit)?, choices: List<Choice>) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().clickable { open = true }.padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, color = p.inkMuted, modifier = Modifier.width(120.dp))
            icon?.let { Box(Modifier.padding(end = 8.dp)) { it() } }
            Text(value, color = p.ink, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkFaint)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEach { c ->
                DropdownMenuItem(text = { Text(c.label) }, leadingIcon = c.icon, onClick = { open = false; c.pick() })
            }
        }
    }
}
