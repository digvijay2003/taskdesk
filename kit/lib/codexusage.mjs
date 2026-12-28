// Codex's exec summary is cumulative after a resume. Its rollout has one receipt per model response.
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { jsonLines } from './jsonlines.mjs'

const uuidText = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const uuid = new RegExp('^' + uuidText + '$')
const rollout = new RegExp('^sessions/\\d{4}/\\d{2}/\\d{2}/rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(' + uuidText + ')(?:_' + uuidText + ')?\\.jsonl$')
const tokenId = /^[\w./:-]{1,256}$/
const firstWindow = 128 * 1024
const canonicalHome = async dir => path.join(await realpath(path.dirname(dir)), path.basename(dir))

function readLine(line, threadId, turnId, rows) {
  if (!line.includes(turnId) || !(line.includes('"token_usage_record"') || line.includes('"task_started"'))) return false
  let record
  try { record = JSON.parse(line) } catch { return false }
  const p = record?.payload
  if (p?.turn_id !== turnId) return false
  if (record.type === 'event_msg' && p.type === 'task_started') return true
  if (record.type !== 'token_usage_record' || p.thread_id !== threadId || !p.usage) return false
  if (typeof p.response_id !== 'string' || !tokenId.test(p.response_id) || typeof p.model !== 'string' || !tokenId.test(p.model)) return false
  const { input_tokens: totalInput, cached_input_tokens: cached, cache_write_input_tokens: written = 0, output_tokens: output } = p.usage
  if (![totalInput, cached, written, output].every(n => Number.isSafeInteger(n) && n >= 0)) return false
  const input = totalInput - cached - written
  if (input >= 0 && (totalInput || output)) {
    const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN
    rows.set(p.response_id, { id: p.response_id, model: p.model, input, cached, written, output, ...(Number.isFinite(at) && { at }) })
  }
  return false
}

export async function codexUsageRows(file, threadId, turnId, account) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !uuid.test(threadId) || !uuid.test(turnId)) return []
  if (account !== undefined && !/^(?:codex-\d{1,34}|shared-td-[a-z][a-z0-9-]{0,30}(?:-codex-\d{1,34})?)$/.test(account)) return []
  const home = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'))
  const parts = path.resolve(file).split(path.sep)
  const relative = parts.splice(-5).join('/')
  if (rollout.exec(relative)?.[1] !== threadId) return []

  let handle
  try {
    // Allow system aliases above the Codex home (/var on macOS), never links inside it.
    const root = account ? path.join(await realpath(homedir()), '.codex-accounts', account) : await canonicalHome(home)
    if (await canonicalHome(parts.join(path.sep)) !== root) return []
    const expected = path.join(root, relative)
    if (await realpath(file) !== expected) return []
    handle = await open(expected, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = await handle.stat()
    const named = await lstat(expected)
    if (!stat.isFile() || !stat.size || named.ino !== stat.ino || named.dev !== stat.dev || await realpath(file) !== expected) return []

    // Usually the last 128 KiB contain the whole turn. Expand towards the start for longer turns.
    for (let window = firstWindow; ; window *= 2) {
      const start = Math.max(0, stat.size - window)
      const input = handle.createReadStream({ start, end: stat.size - 1, autoClose: false })
      const lines = jsonLines(input)
      const rows = new Map()
      let partial = start > 0
      let started = false
      for await (const line of lines) {
        if (partial) partial = false // first line can start mid-record
        else if (readLine(line, threadId, turnId, rows)) started = true
      }
      if (started || !start) return [...rows.values()]
    }
  } catch {
    // Older Codex versions and sessions without a local rollout have no per-response usage.
    return []
  } finally {
    await handle?.close()
  }
}
