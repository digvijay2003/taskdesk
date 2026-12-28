// Request bodies with a limit: the one counting reader of the server (server/routes/router.ts readBody, readCapped)
// and the kit's connector gateway (gateway.mjs). Over the limit the answer is a 413 the client sees: the rest of the
// body is dropped unread for a while instead of closing the connection under the answer. Pure apart from the stream.

/** How long the rest of a body that is too large may still come in after its answer. */
const DRAIN_MS = 10_000

/** The request's chunks for a reader that counts them itself and may stop early: leaving a plain `for await (… of req)`
 *  destroys the connection, and with it the answer on its way out. */
export const chunksOf = (req) => req.iterator({ destroyOnReturn: false })

/** The whole body, or null once it passes `limit` bytes (the rest is left in the stream, the connection open). */
export async function collect(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of chunksOf(req)) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > limit) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

const draining = new WeakSet()
/** Drops what the client is still sending, unread, for at most `DRAIN_MS`, then closes the connection: closing under it
 *  resets the connection and the client may never see the answer. Once per request. */
export function drain(req) {
  if (req.readableEnded || draining.has(req)) return
  draining.add(req)
  const timer = setTimeout(() => req.destroy(), DRAIN_MS)
  req.once('close', () => clearTimeout(timer))
  // A listener, not `resume()`: that does nothing while the reader's loop is still leaving the stream.
  req.on('data', () => {})
}

/** Answers 413 with `{ error }` and closes the connection. The answer goes out at once and ends once the rest of the
 *  body is dropped (`drain`). */
export function tooLarge(req, res, error) {
  const body = JSON.stringify({ error })
  res.writeHead(413, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close' })
  res.write(body)
  if (req.readableEnded) return res.end(), true
  req.once('end', () => res.end())
  drain(req)
  return true
}

/** The raw body: the whole of it, or null when it is over `limit` bytes, and then the 413 with `error` is already
 *  answered (`tooLarge`). A connection that drops mid-body throws. */
export async function readCapped(req, res, limit, error) {
  const buf = await collect(req, limit)
  if (!buf) tooLarge(req, res, error)
  return buf
}
