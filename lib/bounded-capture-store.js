'use strict'

// Preserve the feature store's existing Map semantics and 400-entry cap.
// Its read-only facade fallback also uses this same Map; compatibility
// disallows silently reducing its retention window or evicting by byte size.
const MAX_ENTRIES = 400
function createCaptureStore({ maxEntries = MAX_ENTRIES, now = Date.now, messages = new Map() } = {}) {
  const stats = { stored: 0, skipped: 0, dropped: 0 }
  let closed = false
  function drop(key) {
    if (messages.delete(key)) stats.dropped++
  }
  function findModerationEntry(jid, id, alternateJid) {
    const key = `${jid}|${id}`
    if (messages.has(key)) return key
    // Use only LID/PN alternatives observed on the original or protocol
    // message key. A matching message ID alone is not a chat match.
    const opposite = typeof jid === 'string' && (jid.endsWith('@lid') ? '@s.whatsapp.net' : jid.endsWith('@s.whatsapp.net') ? '@lid' : '')
    if (!opposite) return null
    let match = null
    for (const [k, value] of messages) {
      const source = value.key
      if (source.id !== id || !source.remoteJid.endsWith(opposite)) continue
      if (source.remoteJidAlt !== jid && alternateJid !== source.remoteJid) continue
      if (match) return null
      match = k
    }
    return match
  }
  return {
    stats,
    messages,
    put(msg) {
      if (closed) return false
      const jid = msg?.key?.remoteJid
      const id = msg?.key?.id
      if (typeof jid !== 'string' || typeof id !== 'string' || !jid || !id || !msg.message) return false
      messages.set(`${jid}|${id}`, { key: msg.key, message: msg.message, fromMe: !!msg.key.fromMe, sender: msg.key.participant || jid, ts: now() })
      stats.stored++
      while (messages.size > maxEntries) drop(messages.keys().next().value)
      return true
    },
    loadMessage(jid, id) { if (closed) return null; return messages.get(`${jid}|${id}`) || null },
    take(jid, id, alternateJid) {
      if (closed) return null
      const key = findModerationEntry(jid, id, alternateJid)
      if (!key) return null
      const hit = messages.get(key)
      drop(key)
      // The previous feature layer consumed both captured address forms.
      // Drop only when the original or alternate explicitly links them.
      const alias = hit.key.remoteJidAlt || (alternateJid === hit.key.remoteJid ? jid : alternateJid)
      const counterpart = hit.key.remoteJid.endsWith('@lid') ? '@s.whatsapp.net' :
        hit.key.remoteJid.endsWith('@s.whatsapp.net') ? '@lid' : ''
      if (counterpart && typeof alias === 'string' && alias.endsWith(counterpart)) drop(`${alias}|${id}`)
      return hit
    },
    close(keepMessages = false) { if (closed) return; closed = true; if (!keepMessages) messages.clear() },
  }
}
const stores = new WeakMap()
function captureStoreForSocket(socket) {
  let store = stores.get(socket)
  if (!store) { store = createCaptureStore(); stores.set(socket, store) }
  return store
}
// A retired runtime may hand off the SAME bounded map only to a
// same-registration restore of the same local facade. Old operations
// cannot read, mutate or clear that map through their retired store.
const carry = new WeakMap()
function registration(socket) {
  const creds = socket?.authState?.creds
  const identity = creds?.signedIdentityKey?.public
  if (!Number.isInteger(creds?.registrationId) || !(identity instanceof Uint8Array) ||
      (identity.byteLength !== 32 && identity.byteLength !== 33)) return null
  return { id: creds.registrationId, identity: Buffer.from(identity) }
}
function discardCaptureCarry(facade) {
  if (!facade) return
  const pending = carry.get(facade)
  if (!pending) return
  carry.delete(facade)
  pending.messages.clear()
  if (facade._msgCache === pending.messages) delete facade._msgCache
}
function closeCaptureForSocket(socket, facade, preserve = false) {
  if (!socket) return
  const store = captureStoreForSocket(socket)
  const proof = preserve && facade && store.messages === facade._msgCache && registration(socket)
  if (proof) {
    const pending = carry.get(facade)
    if (pending?.messages !== store.messages) discardCaptureCarry(facade)
    carry.set(facade, { ...proof, messages: store.messages })
    store.close(true)
  } else store.close()
}
function adoptCaptureForSocket(socket, facade, restoreOnly) {
  const pending = carry.get(facade)
  if (!pending) return captureStoreForSocket(socket)
  const proof = restoreOnly && registration(socket)
  if (!proof || proof.id !== pending.id || !proof.identity.equals(pending.identity)) {
    discardCaptureCarry(facade)
    return captureStoreForSocket(socket)
  }
  carry.delete(facade)
  const store = createCaptureStore({ messages: pending.messages })
  stores.set(socket, store)
  return store
}

module.exports = { createCaptureStore, captureStoreForSocket, closeCaptureForSocket, adoptCaptureForSocket, discardCaptureCarry }
