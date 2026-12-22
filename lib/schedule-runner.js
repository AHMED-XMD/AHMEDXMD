'use strict'

const TICK_MS = 15_000
const MAX_PRE_SEND_RETRIES = 4
const MAX_PER_TICK = 5
const unconfirmed = new WeakSet()

function isChat(jid) {
  return typeof jid === 'string' && /^[^@\s]+@(?:s\.whatsapp\.net|g\.us|lid|hosted|hosted\.lid)$/.test(jid)
}

function schedules(settings) {
  return Array.isArray(settings?.schedules) ? settings.schedules : []
}

function visibleSchedules(settings, chatJid) {
  return schedules(settings).filter((job) =>
    job && !unconfirmed.has(job) && job.chatJid === chatJid &&
    job.state !== 'sent' && job.state !== 'cancelled'
  ).sort((a, b) => a.fireAt - b.fireAt)
}

async function saveDurably(session) {
  try {
    // A successful RAM fallback is not a durable acknowledgement.
    return typeof session?.saveSettings === 'function' && (await session.saveSettings()) === true
  } catch {
    return false
  }
}

async function enqueueSchedule(session, job) {
  if (!session?.settings || !isChat(job?.chatJid)) return false
  const settings = session.settings
  if (!Array.isArray(settings.schedules)) settings.schedules = []
  unconfirmed.add(job)
  settings.schedules.push(job)
  const saved = await saveDurably(session)
  if (!saved && session.settings === settings) {
    settings.schedules = schedules(settings).filter((item) => item !== job)
    // A timeout may have occurred after a commit; queue a best-effort rollback.
    // The command tells the caller this operation could not be confirmed.
    await saveDurably(session)
  }
  unconfirmed.delete(job)
  return saved && session.settings === settings
}

async function cancelSchedule(session, job) {
  const settings = session?.settings
  if (!schedules(settings).includes(job)) return 'missing'
  if (job.state === 'sending') return 'sending'
  job.state = 'cancelled'
  if (!await saveDurably(session)) return 'unconfirmed'
  if (session.settings === settings) {
    settings.schedules = schedules(settings).filter((item) => item !== job)
  }
  return 'cancelled'
}

function createScheduleRunner({ now = Date.now, every = setInterval, clear = clearInterval } = {}) {
  const runners = new Map()
  const drains = new Map()

  function stop(session, socket = session?.sock) {
    const id = session?.id
    const runner = runners.get(id)
    if (!runner || runner.session !== session || runner.socket !== socket) return Promise.resolve()
    runners.delete(id)
    clear(runner.timer)
    const draining = Promise.allSettled([runner.previous, runner.pending])
    drains.set(id, draining)
    draining.finally(() => { if (drains.get(id) === draining) drains.delete(id) })
    return draining
  }

  function start(session, socket = session?.sock) {
    const id = session?.id
    if (!id || !socket || session.sock !== socket || typeof socket.sendMessage !== 'function') return
    const existing = runners.get(id)
    if (existing?.session === session && existing.socket === socket) return existing.ready
    if (existing) stop(existing.session, existing.socket)
    const runner = { session, socket, previous: drains.get(id), pending: null, timer: null }
    runners.set(id, runner)

    const current = () => runners.get(id) === runner && session.sock === socket

    async function tick() {
      await runner.previous
      if (!current()) return
      if (typeof session.load === 'function') {
        const loaded = await session.load()
        if (loaded === false || session._loaded === false) return
      }
      if (!current()) return
      const settings = session.settings
      const stillOwned = (job) => session.settings === settings && schedules(settings).includes(job)
      const ls = schedules(settings)

      // 'sending' surviving a runner takeover means the remote outcome may be
      // unknown. Quarantine rather than sending the same scheduled text twice.
      let changed = false
      const seenJobs = new Map()
      for (const job of ls) {
        if (!job || unconfirmed.has(job)) continue
        if (job.state === 'sending') {
          job.state = 'unknown'
          changed = true
        }
        if (typeof job.id !== 'string' || !job.id || !isChat(job.chatJid)) continue
        const key = job.chatJid + '|' + job.id
        const earlier = seenJobs.get(key)
        if (!earlier) {
          seenJobs.set(key, job)
          continue
        }
        if ((earlier.state == null || earlier.state === 'pending') &&
            (job.state == null || job.state === 'pending') &&
            earlier.text === job.text && earlier.fireAt === job.fireAt) {
          job.state = 'cancelled'
        } else {
          // Conflicting copies may indicate a partially completed operation.
          // Keep one reviewable entry and never choose a text to resend.
          if (earlier.state == null || earlier.state === 'pending') earlier.state = 'unknown'
          if (job.state == null || job.state === 'pending') job.state = 'unknown'
        }
        changed = true
      }
      if (ls.some((job) => job?.state === 'sent' || job?.state === 'cancelled')) {
        settings.schedules = ls.filter((job) => job?.state !== 'sent' && job?.state !== 'cancelled')
        changed = true
      }
      if (changed && !await saveDurably(session)) return
      if (!current()) return

      const due = schedules(settings).filter((job) => job && !unconfirmed.has(job) &&
        typeof job.id === 'string' && !!job.id &&
        (job.state == null || job.state === 'pending') &&
        isChat(job.chatJid) && typeof job.text === 'string' && !!job.text.trim() &&
        Number.isFinite(job.fireAt) && job.fireAt <= now() &&
        (!job.retryAt || job.retryAt <= now())
      ).slice(0, MAX_PER_TICK)

      for (const job of due) {
        if (!current()) break
        if (!stillOwned(job) || (job.state != null && job.state !== 'pending')) continue
        if (socket.ws?.isOpen === false) break

        job.state = 'sending'
        if (!await saveDurably(session)) {
          // No send before confirmed persistence. If the write nevertheless
          // landed, a restart quarantines the persisted claim.
          if (stillOwned(job) && job.state === 'sending') job.state = 'pending'
          break
        }
        if (!stillOwned(job) || job.state !== 'sending') continue
        if (!current() || socket.ws?.isOpen === false) {
          // The network function was definitely not invoked. Only this
          // provably pre-send failure is retried automatically.
          const prior = Number.isSafeInteger(job.preSendRetries) && job.preSendRetries >= 0 ? job.preSendRetries : 0
          job.preSendRetries = prior + 1
          job.state = job.preSendRetries > MAX_PRE_SEND_RETRIES ? 'failed' : 'pending'
          job.retryAt = now() + TICK_MS * 2 ** Math.min(prior, MAX_PRE_SEND_RETRIES)
          await saveDurably(session)
          break
        }
        try {
          await socket.sendMessage(job.chatJid, { text: job.text })
        } catch {
          // An exception from the transport does not prove non-delivery.
          if (stillOwned(job)) {
            job.state = 'unknown'
            await saveDurably(session)
          }
          continue
        }
        if (!stillOwned(job)) continue
        job.state = 'sent'
        if (await saveDurably(session) && stillOwned(job)) {
          settings.schedules = schedules(settings).filter((item) => item !== job)
        }
      }
    }

    const poll = () => {
      if (!current() || runner.pending) return runner.pending
      runner.pending = tick().catch(() => {}).finally(() => { runner.pending = null })
      return runner.pending
    }
    runner.timer = every(poll, TICK_MS)
    runner.timer?.unref?.()
    runner.ready = poll()
    return runner.ready
  }

  async function stopAll() {
    const pending = [...drains.values()]
    for (const runner of runners.values()) pending.push(stop(runner.session, runner.socket))
    await Promise.allSettled(pending)
  }

  return { start, stop, stopAll }
}

module.exports = { createScheduleRunner, enqueueSchedule, cancelSchedule, visibleSchedules }
