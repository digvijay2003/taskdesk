// The one reader for JSON lines (a child's stdout of JSON-RPC, a JSONL file): splits only at "\n", and a "\r" right
// before it goes too. Not node:readline: from Node 24 on it also splits at U+2028 and U+2029, which JSON allows raw
// inside strings, so a reply with text from a web page or PDF broke in two and both halves failed JSON.parse (#7801).
// A drop-in for the part of readline.createInterface these readers use: 'line' and 'close' events, close(), and
// `for await` (which pauses the input while lines wait). An input error ends the lines: `for await` throws it, and an
// 'error' listener gets it (readline would throw it without one). Which readers use it: .claude/rules/providers-engines.md.
import { EventEmitter, on } from 'node:events'
import { StringDecoder } from 'node:string_decoder'

export function jsonLines(input) {
  const out = new EventEmitter()
  const decoder = new StringDecoder('utf8')
  let rest = ''
  let closed = false
  const take = (text) => {
    let start = 0
    for (let i = text.indexOf('\n'); i >= 0 && !closed; i = text.indexOf('\n', start)) {
      const line = rest + text.slice(start, i)
      rest = ''
      start = i + 1
      out.emit('line', line.endsWith('\r') ? line.slice(0, -1) : line)
    }
    rest += text.slice(start)
  }
  const onData = (chunk) => take(typeof chunk === 'string' ? chunk : decoder.write(chunk))
  const onEnd = () => {
    take(decoder.end())
    if (rest && !closed) out.emit('line', rest.endsWith('\r') ? rest.slice(0, -1) : rest)
    out.close()
  }
  const onError = (err) => {
    if (out.listenerCount('error')) out.emit('error', err)
    out.close()
  }
  out.close = () => {
    if (closed) return
    closed = true
    input.off('data', onData)
    input.off('end', onEnd)
    input.off('error', onError)
    input.pause()
    out.emit('close')
  }
  out.pause = () => input.pause()
  out.resume = () => !closed && input.resume()
  out[Symbol.asyncIterator] = async function* () {
    try {
      for await (const [line] of on(out, 'line', { close: ['close'], highWaterMark: 1000, lowWaterMark: 100 })) yield line
    } finally {
      out.close()
    }
  }
  input.on('data', onData)
  input.on('end', onEnd)
  input.on('error', onError)
  input.resume()
  return out
}
