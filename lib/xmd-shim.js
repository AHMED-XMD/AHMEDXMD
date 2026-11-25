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

// View-once proto cache: the merged engine does not stash incoming
// view-once protos, so this always misses and the plugins fall back
// to their quoted-download path (same behaviour as a cold cache).
function getViewOnceCache() {
  return undefined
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

module.exports = {
  getViewOnceCache,
  startAlwaysOnline,
  stopAlwaysOnline,
  _shapes: { anyContextInfo, extractText },
}
