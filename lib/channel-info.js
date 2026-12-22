'use strict'

/*
 * AHMED XMD — channel metadata lookup for .cinfo (TEST BUILD).
 *
 * Levanter-style flow: a channel invite link is parsed to its invite
 * code, metadata is fetched for that channel, and the card shows
 * name / JID / subscribers / verification / creation / description.
 *
 * Baileys can throw a binary-payload JSON error from
 * newsletterMetadata('invite', ...) for some channels. In that case
 * this repeats the same mex query raw (the route lib/chreact.js
 * proved live), parses full JSON metadata when present, otherwise
 * extracts the newsletter JID from the binary payload and retries
 * metadata by JID (stock first, raw mex last). Bounded: at most
 * four metadata queries, no timers, no caches, no retry loops.
 */

function textOf(value) {
  if (!value) return null
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'object') return textOf(value.text || value.name || value.value)
  return null
}

function normalizeJid(value) {
  if (!value) return null
  const id = String(value).trim()
  if (!id) return null
  return id.endsWith('@newsletter') ? id : `${id.split('@')[0]}@newsletter`
}

function normalizeChannelMetadata(meta, fallbackInvite) {
  if (!meta || typeof meta !== 'object') return null
  const root = meta.result && typeof meta.result === 'object' ? meta.result : meta
  const tm = root.thread_metadata && typeof root.thread_metadata === 'object' ? root.thread_metadata : {}
  const jid = normalizeJid(root.id || root.jid || tm.id || tm.jid)
  const name = textOf(root.name) || textOf(tm.name)
  if (!jid && !name) return null

  const subsRaw = root.subscribers ?? root.subscribers_count ?? tm.subscribers_count
  const subscribers =
    subsRaw == null || subsRaw === '' || Number.isNaN(Number(subsRaw)) ? null : Number(subsRaw)
  const creationRaw = root.creation_time ?? root.creation ?? tm.creation_time ?? tm.creation
  const creationTime =
    creationRaw == null || creationRaw === '' || Number.isNaN(Number(creationRaw))
      ? null
      : Number(creationRaw)
  const invite = textOf(root.invite) || textOf(tm.invite) || fallbackInvite || null

  return {
    id: jid,
    name: name || null,
    subscribers,
    verification: textOf(root.verification) || textOf(tm.verification),
    creation_time: creationTime,
    description: textOf(root.description) || textOf(tm.description),
    invite,
  }
}

function extractJidFromRawText(text) {
  if (!text) return null
  const strict = text.match(/120363\d{12}/)
  if (strict) return `${strict[0]}@newsletter`
  const loose = text.match(/120363\d{6,17}/g)
  if (!loose || !loose.length) return null
  const best = loose.sort((a, b) => b.length - a.length)[0]
  return `${best}@newsletter`
}

// Binary mex payload (proven live 2026-12-11, Ahmed's .cinfo on the
// AHMED X channel): WhatsApp answers the metadata query with a binary
// encoding instead of JSON, so stock newsletterMetadata throws
// "Unexpected token '\x04' ... is not valid JSON" and only the JID
// could be scraped out — name/subscribers/verification/creation/
// description all stayed empty. The payload is a sequence of
// length-prefixed string blobs: varint(2 * byteLength) + raw bytes,
// after a single leading 0x04 byte. The big thread blob concatenates
// creation_time(10 digits) + name + picture id(16 digits) + picture
// path(s) + description + description id(16 digits) + invite code +
// subscribers_count, with no separators; the small blobs are enums
// (ACTIVE / PREVIEW / UNVERIFIED / ALL ...). Fields are recovered by
// anchoring on those known shapes; anything not anchored stays null
// and its card line is omitted (never "Unknown").
function readVarint(buf, offset) {
  let value = 0
  let shift = 0
  let pos = offset
  while (pos < buf.length && pos - offset < 5) {
    const byte = buf[pos++]
    value += (byte & 0x7f) * 2 ** shift
    if (!(byte & 0x80)) return { value, next: pos }
    shift += 7
  }
  return null
}

function binaryMexBlobs(buf) {
  for (const start of [1, 0]) {
    const blobs = []
    let pos = start
    let ok = true
    while (pos < buf.length) {
      const head = readVarint(buf, pos)
      if (!head || head.value % 2 !== 0) { ok = false; break }
      const len = head.value / 2
      if (head.next + len > buf.length) { ok = false; break }
      blobs.push(buf.subarray(head.next, head.next + len))
      pos = head.next + len
    }
    if (ok && pos === buf.length && blobs.length >= 2) return blobs
  }
  return null
}

function parseBinaryMex(buf, fallbackInvite) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null
  const blobs = binaryMexBlobs(buf)
  if (!blobs) return null
  const texts = blobs.map((b) => b.toString('utf-8'))
  const jid = extractJidFromRawText(texts[0]) || extractJidFromRawText(buf.toString('latin1'))
  if (!jid) return null
  const verification = texts.find((t) => t === 'VERIFIED' || t === 'UNVERIFIED') || null
  const main = texts.reduce((a, b) => (b.length > a.length ? b : a), '')

  let creationTime = null
  let name = null
  let description = null
  let subscribers = null
  let invite = fallbackInvite || null

  const created = main.match(/^(\d{10})/)
  if (created) {
    const epoch = Number(created[1])
    if (epoch > 1420070400 && epoch < 4102444800) creationTime = epoch
  }

  // Tail anchor: description id(16 digits) + invite + subscribers.
  let descEnd = main.length
  if (invite) {
    const idx = main.lastIndexOf(invite)
    if (idx > 0) {
      const tail = main.slice(idx + invite.length)
      if (/^\d{1,12}$/.test(tail)) subscribers = Number(tail)
      descEnd = /^\d{16}$/.test(main.slice(idx - 16, idx)) ? idx - 16 : idx
    }
  }
  if (subscribers == null) {
    const tail = main.match(/(\d{16})([A-Za-z0-9]{22,24})(\d{1,12})$/)
    if (tail) {
      invite = invite || tail[2]
      subscribers = Number(tail[3])
      descEnd = main.length - tail[0].length
    }
  }

  // Picture anchor: picture id(16 digits) + direct path. Name sits
  // between creation_time and the first picture id; description sits
  // after the LAST picture path (full-image path included when the
  // viewer metadata variant returns one).
  const picRe = /\d{16}(\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+)/g
  let pic
  let firstPic = null
  let lastPicEnd = null
  while ((pic = picRe.exec(main)) !== null) {
    if (!firstPic) firstPic = pic
    let path = pic[1]
    // The path charset also eats a description that starts with
    // plain letters; cut the path at its last known query param.
    const cut = path.match(/^(.*?&_nc_cat=\d+|.*?&oe=[0-9A-Fa-f]+|.*?&_nc_sid=[A-Za-z0-9]+)/)
    if (cut) path = cut[1]
    lastPicEnd = pic.index + 16 + path.length
    if (pic.index > descEnd) break
  }
  if (firstPic && creationTime) {
    const candidate = main.slice(10, firstPic.index).trim()
    if (candidate && candidate.length <= 100 && !candidate.includes('\n')) name = candidate
  }
  if (lastPicEnd != null && lastPicEnd < descEnd) {
    // A second picture path (full image) can follow the first with
    // no picture id in front of it; strip path-shaped prefixes.
    let rest = main.slice(lastPicEnd, descEnd)
    for (let i = 0; i < 2 && rest.startsWith('/'); i++) {
      const path = rest.match(/^\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+/)
      if (!path || !path[0].includes('_nc_')) break
      let p = path[0]
      const cut = p.match(/^(.*?&_nc_cat=\d+|.*?&oe=[0-9A-Fa-f]+|.*?&_nc_sid=[A-Za-z0-9]+)/)
      if (cut) p = cut[1]
      rest = rest.slice(p.length)
    }
    const candidate = rest.trim()
    if (candidate) description = candidate
  }

  return { id: jid, name, subscribers, verification, creation_time: creationTime, description, invite }
}

function metadataFromMexJson(data, fallbackInvite) {
  if (!data || typeof data !== 'object') return null
  const d = data.data && typeof data.data === 'object' ? data.data : data
  return normalizeChannelMetadata(d.xwa2_newsletter_metadata || d, fallbackInvite)
}

async function rawMexChannelMetadata(sock, type, key, fallbackInvite) {
  if (!sock || typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') {
    return null
  }
  let QueryIds, S_WHATSAPP_NET, getBinaryNodeChild
  try {
    ;({ QueryIds, S_WHATSAPP_NET, getBinaryNodeChild } = require('@whiskeysockets/baileys'))
  } catch (e) {
    console.log(`[cinfo] raw mex unavailable: ${(e && e.message) || e}`)
    return null
  }
  const variables = {
    fetch_creation_time: true,
    fetch_full_image: true,
    fetch_viewer_metadata: true,
    input: { key: String(key), type: String(type).toUpperCase() },
  }
  let result
  try {
    result = await sock.query({
      tag: 'iq',
      attrs: { id: sock.generateMessageTag(), type: 'get', to: S_WHATSAPP_NET, xmlns: 'w:mex' },
      content: [
        {
          tag: 'query',
          attrs: { query_id: QueryIds.METADATA },
          content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
        },
      ],
    })
  } catch (e) {
    console.log(`[cinfo] raw mex ${type} query failed: ${String((e && e.message) || e).slice(0, 200)}`)
    return null
  }
  const child = getBinaryNodeChild(result, 'result')
  if (!child || !child.content) return null
  const buf = Buffer.isBuffer(child.content) ? child.content : Buffer.from(child.content)
  const text = buf.toString('utf-8')
  try {
    const out = metadataFromMexJson(JSON.parse(text), fallbackInvite)
    if (out) return out
  } catch (e) {}
  const brace = text.indexOf('{')
  if (brace > 0) {
    try {
      const out = metadataFromMexJson(JSON.parse(text.slice(brace)), fallbackInvite)
      if (out) return out
    } catch (e) {}
  }
  const binary = parseBinaryMex(buf, fallbackInvite)
  if (binary) return binary
  const jid = extractJidFromRawText(buf.toString('latin1'))
  return jid ? { id: jid, name: null, invite: fallbackInvite || null } : null
}

async function stockChannelMetadata(sock, type, key, fallbackInvite) {
  if (!sock || typeof sock.newsletterMetadata !== 'function') return null
  try {
    return normalizeChannelMetadata(await sock.newsletterMetadata(type, String(key)), fallbackInvite)
  } catch (e) {
    console.log(
      `[cinfo] newsletterMetadata(${type}) failed: ${String((e && e.message) || e).slice(0, 200)}`
    )
    return null
  }
}

function hasDetails(meta) {
  return !!(meta && meta.name && meta.name !== 'Unknown')
}

async function fetchChannelMetadata(sock, { inviteCode = null, jid = null } = {}) {
  const type = inviteCode ? 'invite' : 'jid'
  const key = inviteCode || jid
  if (!key) return null

  let meta = await stockChannelMetadata(sock, type, key, inviteCode)
  if (hasDetails(meta)) return meta

  const raw = await rawMexChannelMetadata(sock, type, key, inviteCode)
  if (hasDetails(raw)) return raw
  meta = raw && raw.id ? raw : meta

  // Invite lookup only yielded the JID (binary payload): fetch the
  // full Levanter fields by JID, stock route first, raw mex last.
  if (inviteCode && meta && meta.id) {
    const byJid = await stockChannelMetadata(sock, 'jid', meta.id, inviteCode)
    if (hasDetails(byJid)) return byJid
    const rawByJid = await rawMexChannelMetadata(sock, 'jid', meta.id, inviteCode)
    if (hasDetails(rawByJid)) return rawByJid
    if (rawByJid && rawByJid.id) meta = rawByJid
    else if (byJid && byJid.id) meta = byJid
  }
  return meta && meta.id ? normalizeChannelMetadata(meta, inviteCode) : null
}

module.exports = {
  fetchChannelMetadata,
  normalizeChannelMetadata,
  _internals: { rawMexChannelMetadata, metadataFromMexJson, extractJidFromRawText, textOf, parseBinaryMex, binaryMexBlobs },
}
