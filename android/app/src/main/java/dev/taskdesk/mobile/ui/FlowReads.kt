package dev.taskdesk.mobile.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.StateFlow

/**
 * A flow of which the caller shows only a part (whether the board is there, the open chat's row of the task list):
 * collected while the screen is started, and read through `derivedStateOf`, so the caller recomposes only when the
 * picked part changes, not on every new value of the flow (Google's "derivedStateOf" and "defer state reads").
 */
@Composable
fun <T, R> StateFlow<T>.collectPicked(pick: (T) -> R): State<R> {
    val all = collectAsStateWithLifecycle()
    val by by rememberUpdatedState(pick)
    return remember(all) { derivedStateOf { by(all.value) } }
}
