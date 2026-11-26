// ============================================================
// AHMED XMD — lib/xmd-shim.js
// ============================================================
'use strict'
// Shim for the few lib/handler exports our ported plugins import.
// The merged bot's engine is main.js; these are the pieces the
// AHMED XMD plugins expect from the old engine.
const { getContentType } = require('@whiskeysockets/baileys')

function anyContextInfo(m) {
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.stickerMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    null
  )
}

function extractText(m) {
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  )
}

// View-once proto cache: lib/xmd-features caches EVERY incoming
// message's full proto on the session facade (facade._msgCache,
// keyed `${jid}|${id}`) for anti-delete/anti-edit. That cache holds
// the RAW view-once message exactly as WhatsApp delivered it —
// including its mediaKey when the companion's registration entitles
// it to one. (The quoted copy in a reply never carries the key, so
// .vv must read the original from here.)
function getViewOnceCache(session, jid, id) {
  try {
    let hit = session?._msgCache?.get(`${jid}|${id}`)
    if (!hit && session?._msgCache) {
      for (const [k, v] of session._msgCache) {
        if (k.endsWith('|' + id)) { hit = v; console.log('[VVSTORE] hit-by-id', id); break }
      }
    }
    if (!hit) {
      console.log('[VVSTORE] miss', id)
      return undefined
    }
    // TEMP diagnostic (android .vv verification): report the shape of
    // the raw delivered message — wrapper present? media key present?
    try {
      let m = hit.message || {}
      if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message
      const wrap =
        m.viewOnceMessageV2?.message ||
        m.viewOnceMessage?.message ||
        m.viewOnceMessageV2Extension?.message ||
        null
      const inner = wrap
        ? wrap.imageMessage || wrap.videoMessage || wrap.audioMessage
        : null
      console.log(
        '[VVSTORE] hit',
        id,
        'wrap=' + !!wrap,
        'mediaKey=' +
          (inner ? (inner.mediaKey ? 'yes' : 'NO') : 'n/a')
      )
    } catch {}
    return { key: hit.key, message: hit.message }
  } catch {
    return undefined
  }
}

// Always-online presence keeper, keyed by session facade.
const timers = new Map()
function startAlwaysOnline(session) {
  try {
    const sock = session?.sock
    if (!sock || !session?.id) return
    stopAlwaysOnline(session)
    const tick = () => sock.sendPresenceUpdate('available').catch(() => {})
    tick()
    timers.set(session.id, setInterval(tick, 30 * 1000))
  } catch {}
}
function stopAlwaysOnline(session) {
  try {
    const t = session?.id ? timers.get(session.id) : null
    if (t) {
      clearInterval(t)
      timers.delete(session.id)
    }
  } catch {}
}

// Async fallback: the persisted copy in the DB store (written by
// lib/xmd-features at arrival). Survives restarts/deploys.
async function getViewOnceStored(session, jid, id) {
  try {
    const store = require('./dbsession')
    const obj = await store.getGitHubFile(
      'xmd-vo/' + session.id + '/' + id + '.json'
    )
    if (!obj || typeof obj.raw !== 'string') {
      console.log('[VVSTORE] db-miss', id)
      return undefined
    }
    const { BufferJSON } = require('@whiskeysockets/baileys')
    const parsed = JSON.parse(obj.raw, BufferJSON.reviver)
    console.log('[VVSTORE] db-hit', id)
    return parsed
  } catch {
    return undefined
  }
}

module.exports = {
  getViewOnceCache,
  getViewOnceStored,
  startAlwaysOnline,
  stopAlwaysOnline,
  _shapes: { anyContextInfo, extractText },
}
