'use strict'

// One host-wide bounded budget, but entries and outstanding work are
// namespaced by the socket that retrieved them, never by group alone.
function createGroupMetadataScope({ maxEntries = 500, maxPending = 96, ttlMs = 60000, now = Date.now } = {}) {
  const cache = new Map()
  const pending = new Map()
  let sequence = 0
  function open() {
    const scope = ++sequence + '|'
    let closed = false
    const key = jid => scope + jid
    const get = jid => {
      if (closed) return
      const k = key(jid)
      const hit = cache.get(k)
      if (!hit) return
      cache.delete(k)
      if (hit.until <= now()) return
      cache.set(k, hit)
      return hit.value
    }
    const invalidate = jid => {
      cache.delete(key(jid))
      pending.delete(key(jid))
    }
    return {
      get, invalidate,
      fetch(jid, read) {
        if (closed) return Promise.resolve()
        const local = get(jid)
        if (local) return Promise.resolve(local)
        const k = key(jid)
        if (pending.has(k)) return pending.get(k)
        if (pending.size >= maxPending) return Promise.resolve()
        const work = Promise.resolve().then(read).then(value => {
          if (closed || pending.get(k) !== work || !Array.isArray(value?.participants)) return
          cache.set(k, { value, until: now() + ttlMs })
          while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
          return value
        }, () => undefined).finally(() => {
          if (pending.get(k) === work) pending.delete(k)
        })
        pending.set(k, work)
        return work
      },
      close() {
        if (closed) return
        closed = true
        for (const k of cache.keys()) if (k.startsWith(scope)) cache.delete(k)
        for (const k of pending.keys()) if (k.startsWith(scope)) pending.delete(k)
      },
    }
  }
  return { open, clear() { cache.clear() } }
}
module.exports = { createGroupMetadataScope }
