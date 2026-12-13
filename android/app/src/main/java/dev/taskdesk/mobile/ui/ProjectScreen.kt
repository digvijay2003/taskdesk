package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Project
import dev.taskdesk.mobile.Projects
import dev.taskdesk.mobile.Unread
import dev.taskdesk.mobile.ViewRule
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay

/**
 * A project's page (the desktop's web/ProjectPage.tsx, read only on the phone): its default folder and instructions,
 * then its chats (active, newest first) and the archived ones (GET /api/tasks?project=, Projects.projectChatSplit).
 * A tap opens a chat like the list; New task starts one in the project. Changing a project stays on the computer.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectScreen(
    project: Project,
    load: suspend () -> List<TaskItem>,
    offline: Boolean,
    /** Who looks (unread is per person). */
    person: String,
    onBack: () -> Unit,
    onOpen: (TaskItem) -> Unit,
    onNew: () -> Unit,
) {
    val p = LocalPalette.current
    var chats by remember(project.id) { mutableStateOf<List<TaskItem>?>(null) }
    var error by remember(project.id) { mutableStateOf<String?>(null) }
    // Read now and every 10 s while the page shows (chats work and finish meanwhile).
    LaunchedEffect(project.id) {
        while (true) {
            runCatching { load() }.onSuccess { chats = it; error = null }.onFailure { if (chats == null) error = it.message }
            delay(10_000)
        }
    }
    Scaffold(
        containerColor = p.bg,
        floatingActionButton = {
            if (!offline) ExtendedFloatingActionButton(onClick = onNew, containerColor = p.ink, contentColor = p.onInk,
                icon = { Icon(Icons.Filled.Add, null) }, text = { Text(tr("New task"), fontWeight = FontWeight.SemiBold) })
        },
        topBar = {
            TopAppBar(
                title = { Text(project.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        val (active, archived) = Projects.projectChatSplit(chats.orEmpty(), { it.status }, { it.updatedAt })
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            project.cwd?.takeIf { it.isNotBlank() }?.let { cwd ->
                item(key = "cwd") { Field(tr("Default working folder"), cwd, mono = true) }
            }
            project.instructions?.takeIf { it.isNotBlank() }?.let { text ->
                item(key = "instructions") { Field(tr("Project instructions"), text, mono = false) }
            }
            val list = chats
            when {
                list == null && error != null -> item(key = "error") {
                    Text(error.orEmpty(), color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp))
                }
                list == null -> item(key = "loading") {
                    Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    }
                }
                else -> {
                    head("chats", tr("Chats"), active.size)
                    if (active.isEmpty()) item(key = "chats-empty") {
                        Text(tr("No chats in this project yet."), color = p.inkFaint, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                    }
                    chatRows(active, person, onOpen)
                    if (archived.isNotEmpty()) {
                        head("archived", tr("Archived"), archived.size)
                        chatRows(archived, person, onOpen)
                    }
                }
            }
        }
    }
}

private fun LazyListScope.head(key: String, text: String, n: Int) = item(key = "head-$key") {
    Text("$text · $n", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium, color = LocalPalette.current.inkMuted,
        modifier = Modifier.semantics { heading() }.padding(start = 16.dp, top = 16.dp, bottom = 4.dp))
}

private fun LazyListScope.chatRows(list: List<TaskItem>, person: String, onOpen: (TaskItem) -> Unit) = items(list, key = { it.id }) { t ->
    TaskRow(t, ViewRule.viewOf(t), unread = Unread.isUnread(t, person), onClick = { onOpen(t) })
    HorizontalDivider(color = LocalPalette.current.line, modifier = Modifier.padding(start = 16.dp))
}

/** A read-only field of the project: its label, then the value on a quiet surface. */
@Composable
private fun Field(label: String, value: String, mono: Boolean) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 12.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium, color = p.inkMuted, modifier = Modifier.padding(bottom = 4.dp))
        Text(
            value,
            style = if (mono) MaterialTheme.typography.bodySmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace) else MaterialTheme.typography.bodyMedium,
            color = p.ink, maxLines = if (mono) 2 else 8, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(12.dp),
        )
    }
}
