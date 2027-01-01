// Minimal LevelDB reader and writer, enough for a Chrome extension's storage
// (Profile/Local Extension Settings/<id>: keys are the storage keys, values their JSON text).
//
// Read: the MANIFEST (last sequence, current log), every table (.ldb/.sst, snappy or plain blocks)
// and every log (.log); for each key the entry with the highest sequence number wins.
// Write: one write batch is appended to the current log, exactly as LevelDB's own log writer does it
// (32 KB blocks, record fragments, masked CRC32C). LevelDB replays the log the next time it opens the
// database. Only while nothing has the database open (for Chrome: Chrome is quit).
// No dependencies; format reference: github.com/google/leveldb/blob/main/doc/{log_format,table_format}.md
import fs from 'node:fs'
import path from 'node:path'

const BLOCK = 32768
const HEADER = 7
const FULL = 1
const FIRST = 2
const MIDDLE = 3
const LAST = 4
const TABLE_MAGIC = 0xdb4775248b80fb57n

// ---------- checksums and varints ----------

const CRC32C_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1
    t[i] = c >>> 0
  }
  return t
})()

export function crc32c(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC32C_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const mask = c => ((((c >>> 15) | (c << 17)) >>> 0) + 0xa282ead8) >>> 0

/** Reads a varint at `pos`; returns [value, next position]. Numbers stay below 2^53 here. */
function varint(buf, pos) {
  let value = 0
  let mul = 1
  for (;;) {
    if (pos >= buf.length) throw new Error('varint past the end')
    const b = buf[pos++]
    value += (b & 0x7f) * mul
    if (b < 0x80) return [value, pos]
    mul *= 128
  }
}

function putVarint(n) {
  const out = []
  while (n >= 0x80) {
    out.push((n % 128) | 0x80)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return Buffer.from(out)
}

function lengthPrefixed(buf, pos) {
  const [len, p] = varint(buf, pos)
  return [buf.subarray(p, p + len), p + len]
}

// ---------- snappy (table blocks) ----------

export function unsnappy(buf) {
  let [len, pos] = varint(buf, 0)
  const out = Buffer.alloc(len)
  let op = 0
  while (pos < buf.length) {
    const tag = buf[pos++]
    const kind = tag & 3
    if (kind === 0) {
      let n = tag >>> 2
      if (n >= 60) {
        const bytes = n - 59
        n = 0
        for (let i = 0; i < bytes; i++) n += buf[pos++] * 2 ** (8 * i)
      }
      n += 1
      buf.copy(out, op, pos, pos + n)
      pos += n
      op += n
      continue
    }
    let n
    let off
    if (kind === 1) {
      n = ((tag >>> 2) & 7) + 4
      off = ((tag >>> 5) << 8) | buf[pos++]
    } else if (kind === 2) {
      n = (tag >>> 2) + 1
      off = buf.readUInt16LE(pos)
      pos += 2
    } else {
      n = (tag >>> 2) + 1
      off = buf.readUInt32LE(pos)
      pos += 4
    }
    if (off === 0 || off > op) throw new Error('snappy: bad offset')
    for (let i = 0; i < n; i++, op++) out[op] = out[op - off]
  }
  if (op !== len) throw new Error('snappy: wrong length')
  return out
}

// ---------- log files (and the MANIFEST, which uses the same format) ----------

/**
 * The records of a log file. `end` is the offset after the last intact record; `clean` is true when
 * nothing but block padding follows it (a torn or zero-filled tail makes it false).
 */
export function readLog(buf) {
  const records = []
  let parts = null
  let pos = 0
  let end = 0
  while (pos < buf.length) {
    const left = BLOCK - (pos % BLOCK)
    if (left < HEADER) {
      if (pos + left > buf.length || buf.subarray(pos, pos + left).some(b => b !== 0)) break
      pos += left
      if (!parts) end = pos
      continue
    }
    if (pos + HEADER > buf.length) break
    const len = buf.readUInt16LE(pos + 4)
    const type = buf[pos + 6]
    if (type < FULL || type > LAST || pos + HEADER + len > buf.length) break
    const data = buf.subarray(pos + HEADER, pos + HEADER + len)
    if (mask(crc32c(buf.subarray(pos + 6, pos + HEADER + len))) !== buf.readUInt32LE(pos)) break
    pos += HEADER + len
    if (type === FULL) {
      records.push(Buffer.from(data))
      parts = null
    } else if (type === FIRST) parts = [data]
    else if (parts && type === MIDDLE) parts.push(data)
    else if (parts && type === LAST) {
      parts.push(data)
      records.push(Buffer.concat(parts))
      parts = null
    }
    if (!parts) end = pos
  }
  return { records, end, clean: end === buf.length }
}

/** Bytes that append `data` as one logical record to a log that is `size` bytes long now. */
export function logRecord(size, data) {
  const out = []
  let pos = size
  let rest = data
  let first = true
  for (;;) {
    const left = BLOCK - (pos % BLOCK)
    if (left < HEADER) {
      out.push(Buffer.alloc(left))
      pos += left
      continue
    }
    const n = Math.min(rest.length, left - HEADER)
    const last = n === rest.length
    const type = first && last ? FULL : first ? FIRST : last ? LAST : MIDDLE
    const frag = rest.subarray(0, n)
    const head = Buffer.alloc(HEADER)
    head.writeUInt16LE(n, 4)
    head[6] = type
    head.writeUInt32LE(mask(crc32c(Buffer.concat([head.subarray(6), frag]))), 0)
    out.push(head, frag)
    pos += HEADER + n
    rest = rest.subarray(n)
    first = false
    if (last) return Buffer.concat(out)
  }
}

/** A write batch: [{ key, value }] puts value (a string), [{ key, value: null }] deletes key. */
export function encodeBatch(seq, ops) {
  const head = Buffer.alloc(12)
  head.writeBigUInt64LE(BigInt(seq), 0)
  head.writeUInt32LE(ops.length, 8)
  const body = ops.flatMap(({ key, value }) => {
    const k = Buffer.from(key, 'utf8')
    if (value === null) return [Buffer.from([0]), putVarint(k.length), k]
    const v = Buffer.from(value, 'utf8')
    return [Buffer.from([1]), putVarint(k.length), k, putVarint(v.length), v]
  })
  return Buffer.concat([head, ...body])
}

/** Entries of a write batch: [{ key, value (Buffer or null), seq }] and its last sequence number. */
export function decodeBatch(rec) {
  if (rec.length < 12) throw new Error('short write batch')
  const seq = Number(rec.readBigUInt64LE(0))
  const count = rec.readUInt32LE(8)
  const entries = []
  let pos = 12
  for (let i = 0; i < count; i++) {
    const tag = rec[pos++]
    let key
    ;[key, pos] = lengthPrefixed(rec, pos)
    let value = null
    if (tag === 1) [value, pos] = lengthPrefixed(rec, pos)
    else if (tag !== 0) throw new Error('bad write batch tag')
    entries.push({ key: key.toString('utf8'), value, seq: seq + i })
  }
  return { entries, lastSeq: seq + count - 1 }
}

/** From the MANIFEST: the current log number, the last sequence number and the live table numbers. */
function readManifest(buf) {
  let logNumber = 0
  let lastSeq = 0
  const tables = new Set()
  for (const rec of readLog(buf).records) {
    let pos = 0
    while (pos < rec.length) {
      let tag
      ;[tag, pos] = varint(rec, pos)
      if (tag === 1) [, pos] = lengthPrefixed(rec, pos) // comparator
      else if (tag === 2) [logNumber, pos] = varint(rec, pos)
      else if (tag === 3 || tag === 9) [, pos] = varint(rec, pos) // next file, previous log
      else if (tag === 4) {
        let s
        ;[s, pos] = varint(rec, pos)
        lastSeq = Math.max(lastSeq, s)
      } else if (tag === 5) {
        ;[, pos] = varint(rec, pos)
        ;[, pos] = lengthPrefixed(rec, pos)
      } else if (tag === 6) {
        let n
        ;[, pos] = varint(rec, pos)
        ;[n, pos] = varint(rec, pos)
        tables.delete(n)
      } else if (tag === 7) {
        let n
        ;[, pos] = varint(rec, pos)
        ;[n, pos] = varint(rec, pos)
        ;[, pos] = varint(rec, pos)
        tables.add(n)
        ;[, pos] = lengthPrefixed(rec, pos)
        ;[, pos] = lengthPrefixed(rec, pos)
      } else throw new Error(`unknown MANIFEST tag ${tag}`)
    }
  }
  return { logNumber, lastSeq, tables }
}

// ---------- tables ----------

function block(buf, offset, size) {
  const data = buf.subarray(offset, offset + size)
  const type = buf[offset + size]
  if (type === 0) return data
  if (type === 1) return unsnappy(data)
  throw new Error(`unknown block compression ${type}`)
}

function blockEntries(b) {
  const restarts = b.readUInt32LE(b.length - 4)
  const end = b.length - 4 - 4 * restarts
  const out = []
  let pos = 0
  let last = Buffer.alloc(0)
  while (pos < end) {
    let shared
    let own
    let vlen
    ;[shared, pos] = varint(b, pos)
    ;[own, pos] = varint(b, pos)
    ;[vlen, pos] = varint(b, pos)
    const key = Buffer.concat([last.subarray(0, shared), b.subarray(pos, pos + own)])
    pos += own
    out.push([key, b.subarray(pos, pos + vlen)])
    pos += vlen
    last = key
  }
  return out
}

/** Entries of a table file: [{ key, value (Buffer or null), seq }]. */
export function readTable(buf) {
  if (buf.length < 48 || buf.readBigUInt64LE(buf.length - 8) !== TABLE_MAGIC) throw new Error('not a LevelDB table')
  const footer = buf.subarray(buf.length - 48)
  let pos = 0
  ;[, pos] = varint(footer, pos) // metaindex
  ;[, pos] = varint(footer, pos)
  let indexOffset
  let indexSize
  ;[indexOffset, pos] = varint(footer, pos)
  ;[indexSize, pos] = varint(footer, pos)
  const entries = []
  for (const [, handle] of blockEntries(block(buf, indexOffset, indexSize))) {
    const [offset, p] = varint(handle, 0)
    const [size] = varint(handle, p)
    for (const [ikey, value] of blockEntries(block(buf, offset, size))) {
      const trailer = ikey.readBigUInt64LE(ikey.length - 8)
      const type = Number(trailer & 0xffn)
      entries.push({ key: ikey.subarray(0, ikey.length - 8).toString('utf8'), value: type === 1 ? Buffer.from(value) : null, seq: Number(trailer >> 8n) })
    }
  }
  return entries
}

// ---------- the database ----------

const fileNumber = name => Number(name.match(/^(\d+)\./)?.[1] ?? -1)

/**
 * Reads the whole database: { values: Map key → string (deleted keys left out), lastSeq, log, logClean }.
 * `log` is the path of the current log file (null when there is none).
 */
export function readDb(dir) {
  const current = fs.readFileSync(path.join(dir, 'CURRENT'), 'utf8').trim()
  const manifest = readManifest(fs.readFileSync(path.join(dir, current)))
  const names = fs.readdirSync(dir)
  const latest = new Map()
  let lastSeq = manifest.lastSeq
  const take = e => {
    const had = latest.get(e.key)
    if (!had || e.seq >= had.seq) latest.set(e.key, e)
    lastSeq = Math.max(lastSeq, e.seq)
  }
  // Only the tables the MANIFEST lists: an obsolete one could bring back a key compaction removed.
  for (const n of names.filter(n => /^\d+\.(ldb|sst)$/.test(n) && manifest.tables.has(fileNumber(n)))) for (const e of readTable(fs.readFileSync(path.join(dir, n)))) take(e)
  const logs = names.filter(n => /^\d+\.log$/.test(n) && fileNumber(n) >= manifest.logNumber).sort((a, b) => fileNumber(a) - fileNumber(b))
  let logClean = true
  for (const n of logs) {
    const parsed = readLog(fs.readFileSync(path.join(dir, n)))
    logClean &&= parsed.clean // a damaged older log would hide entries LevelDB still replays
    for (const rec of parsed.records) for (const e of decodeBatch(rec).entries) take(e)
  }
  const values = new Map([...latest.values()].filter(e => e.value !== null).map(e => [e.key, e.value.toString('utf8')]))
  return { values, lastSeq, log: logs.length ? path.join(dir, logs.at(-1)) : null, logClean }
}

/**
 * Writes `ops` ([{ key, value: string | null }]) as one batch. The database must not be open
 * anywhere. Refuses a log with a torn tail (LevelDB would skip what follows it).
 */
export function writeDb(dir, ops) {
  if (!ops.length) return
  const db = readDb(dir)
  if (!db.log) throw new Error('no log file to append to')
  if (!db.logClean) throw new Error('the log has a torn tail; not writing')
  const size = fs.statSync(db.log).size
  fs.appendFileSync(db.log, logRecord(size, encodeBatch(db.lastSeq + 1, ops)))
}
