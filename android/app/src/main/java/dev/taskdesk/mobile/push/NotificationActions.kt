package dev.taskdesk.mobile.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import dev.taskdesk.mobile.Drafts
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.api.Api
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The buttons of a notification (the iPhone's categories, server push.ts categoryOf): `td-ask-option` answers the open
 * card with its first option (the agent's recommendation), `td-done` archives the task; every task's card has Reply (typed
 * right in the notification, answering its open card like the reply box) and Remind in 1 hour. Runs without opening the app.
 */
class NotificationActions : BroadcastReceiver() {
    companion object {
        const val ANSWER = "dev.taskdesk.mobile.ANSWER"
        const val ARCHIVE = "dev.taskdesk.mobile.ARCHIVE"
        const val REPLY = "dev.taskdesk.mobile.REPLY"
        const val REMIND = "dev.taskdesk.mobile.REMIND"
        /** The RemoteInput key of Reply's text. */
        const val REPLY_TEXT = "reply"
        const val TASK = "taskId"
        const val ASK = "askId"
        const val TEXT = "answer"
        /** The saved server that sent the notification (docs/multi-server-push.md); null from an older server. */
        const val SID = "sid"

        /** The button's call on `api`. ANSWER and REPLY without text do nothing. */
        suspend fun perform(api: Api, action: String?, taskId: String, askId: String?, answer: String?, typed: String?) {
            when (action) {
                ANSWER -> api.reply(taskId, answer ?: return, askId = askId)
                ARCHIVE -> api.action(taskId, "archive")
                REPLY -> {
                    if (typed.isNullOrEmpty()) return
                    api.reply(taskId, typed, askId = askId)
                }
                REMIND -> api.action(taskId, "remind", mapOf("until" to System.currentTimeMillis() + 3_600_000))
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val taskId = intent.getStringExtra(TASK) ?: return
        // The server that sent it, with its own address and token (not the current one's).
        val sid = intent.getStringExtra(SID)
        val pairing = (if (sid != null) SavedServers.pairing(context, sid) else Pairing.load(context)) ?: return
        val current = sid == null || sid == SavedServers.current(context)
        val typed = if (intent.action == REPLY) RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_TEXT)?.toString()?.trim() else null
        val done = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            val result = runCatching {
                perform(Api(pairing), intent.action, taskId, intent.getStringExtra(ASK), intent.getStringExtra(TEXT), typed)
            }
            withContext(Dispatchers.Main) {
                // The notification goes either way after Reply (it would spin on); a reply that did not go out waits in
                // the task's reply box (Drafts.kt).
                if (result.isSuccess || intent.action == REPLY) NotificationManagerCompat.from(context).cancel(Push.tag(sid, taskId), 1)
                if (result.isFailure) {
                    // The drafts on the phone are the current server's (ServerFiles): another server's reply cannot wait there.
                    if (!typed.isNullOrEmpty() && current) Drafts.restore(context, taskId, typed)
                    val why = result.exceptionOrNull()?.message ?: dev.taskdesk.mobile.tr("Did not go through.")
                    Toast.makeText(context, if (!typed.isNullOrEmpty() && current) dev.taskdesk.mobile.tr("Not sent: {why} Your reply waits in the task.", "why" to why) else if (!typed.isNullOrEmpty()) dev.taskdesk.mobile.tr("Not sent: {why}", "why" to why) else why, Toast.LENGTH_LONG).show()
                }
            }
            done.finish()
        }
    }
}
