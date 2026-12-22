// ============================================================
// AHMED XMD (TEST BUILD) — lib/lid-resolver.js
// ============================================================
// Faithful CommonJS port of Toxic-MD's LID resolver stack
// (lib/lidResolver.js + handlers/smsg.js storePair/
// seedParticipants), owner order 2026-12-17: ".lookup number
// nahi show kar rahi, Toxic ki karti hai — Toxic wala resolver
// sahi port karo."
//
// Why Toxic's lookup shows the number and ours did not: Toxic
// does not only ask Baileys' signal store at command time. It
// LEARNS every LID<->PN pair it ever sees — message-key alt
// fields (participantAlt / remoteJidAlt), group-participant
// records (id/lid/phoneNumber), lidMapping 'update' events —
// into bounded caches, and persists pairs back into Baileys'
// own lidMapping store (storeLIDPNMappings) so later lookups
// hit. Resolution then walks: key alt -> cache -> signal store
// (all JID formats) -> fresh group metadata.
//
// Caches are hard-capped (FIFO eviction) — lightweight rule.
'use strict'

const MAX_CACHE = 20000

const lidPhoneCache = new Map() // lidDigits -> pnDigits
const phoneLidCache = new Map() // pnDigits -> lidDigits

// username-resolver.js already reads these globals (Toxic
// contract) — publish the same maps so every consumer shares
// one learned-pair store.
if (!globalThis.lidPhoneCache) globalThis.lidPhoneCache = lidPhoneCache
if (!globalThis.phoneLidCache) globalThis.phoneLidCache = phoneLidCache

function digitsOnly(value) {
  if (!value) return ''
  return String(value).split('@')[0].split(':')[0].replace(/\D/g, '')
}
const isLidJid = (j) => !!(j && String(j).endsWith('@lid'))
const isPnJid = (j) => !!(j && (String(j).endsWith('@s.whatsapp.net') || String(j).endsWith('@hosted')))
const validPn = (num) => !!num && num.length >= 7 && num.length <= 15

function cap(map) {
  while (map.size > MAX_CACHE) {
    const first = map.keys().next().value
    if (first === undefined) break
    map.delete(first)
  }
}

// Toxic smsg storePair: learn a pair from any surface that
// shows both forms, and persist it into Baileys' lidMapping
// store so getPNForLID hits next time (even after restart,
// where the session store survives).
function storePair(conn, lidJid, pnJid) {
  if (!isLidJid(lidJid) || !isPnJid(pnJid)) return
  const lidNum = digitsOnly(lidJid)
  const pnNum = digitsOnly(pnJid)
  if (!lidNum || !validPn(pnNum) || lidNum === pnNum) return
  const known = lidPhoneCache.get(lidNum) === pnNum
  lidPhoneCache.set(lidNum, pnNum)
  phoneLidCache.set(pnNum, lidNum)
  cap(lidPhoneCache)
  cap(phoneLidCache)
  if (known) return // already persisted once — don't re-write the store per message
  try {
    const p = conn?.signalRepository?.lidMapping?.storeLIDPNMappings?.([
      { lid: lidNum + '@lid', pn: pnNum + '@s.whatsapp.net' },
    ])
    if (p && typeof p.catch === 'function') p.catch(() => {})
  } catch {}
}

// Toxic smsg: learn from a message key whenever both forms ride
// on it (group: participant/participantAlt, DM: remoteJid/
// remoteJidAlt — either may be the LID form).
function seedFromKey(conn, key) {
  if (!key) return
  try {
    storePair(conn, key.participant, key.participantAlt)
    storePair(conn, key.participantAlt, key.participant)
    storePair(conn, key.remoteJid, key.remoteJidAlt)
    storePair(conn, key.remoteJidAlt, key.remoteJid)
  } catch {}
}

// Toxic seedParticipants: group metadata records carry
// id (LID or PN) + lid + phoneNumber — learn every pair.
function seedParticipants(conn, participants) {
  if (!Array.isArray(participants) || !participants.length) return
  for (const p of participants) {
    try {
      const id = p.id || p.jid || ''
      const lidField = p.lid || ''
      const phone = p.phoneNumber || p.phone_number || p.pn || ''
      let lidJid = null
      let pnJid = null
      if (isLidJid(id)) lidJid = id
      else if (isLidJid(lidField)) lidJid = lidField
      if (isPnJid(id)) pnJid = id
      if (phone) {
        const n = digitsOnly(phone)
        if (validPn(n)) pnJid = n + '@s.whatsapp.net'
      }
      if (lidJid && pnJid) storePair(conn, lidJid, pnJid)
    } catch {}
  }
}

// Toxic index.js: Baileys emits lidMapping 'update' whenever
// WhatsApp itself reveals a pair — learn those too. Attach
// once per socket.
// Learn a pair from any contact/chat/participant-shaped record:
// {id, lid, phoneNumber, pnJid, lidJid, jid, participant, ...}
function seedRecord(conn, r) {
  if (!r || typeof r !== 'object') return
  try {
    const lids = [r.lid, r.lidJid, r.accountLid, r.id, r.jid, r.participant, r.remoteJid].filter(isLidJid)
    const pns = [r.phoneNumber, r.phone_number, r.pn, r.pnJid, r.id, r.jid, r.participant, r.remoteJid, r.userJid]
      .map((v) => (v && isPnJid(v) ? v : (v && /^\d{7,15}$/.test(digitsOnly(v)) && !isLidJid(v) && String(v).includes('@') === false ? digitsOnly(v) + '@s.whatsapp.net' : null)))
      .filter(Boolean)
    for (const l of lids) for (const p of pns) storePair(conn, l, p)
    // direct mapping shape {lid, pn}
    if (r.lid && r.pn) storePair(conn, isLidJid(r.lid) ? r.lid : digitsOnly(r.lid) + '@lid', isPnJid(r.pn) ? r.pn : digitsOnly(r.pn) + '@s.whatsapp.net')
  } catch {}
}
function seedRecords(conn, list) { for (const r of list || []) seedRecord(conn, r) }

// History sync carries phoneNumberToLidMappings + contacts/chats
// with both forms — toxic-baileys learns these at protocol level;
// stock Baileys stores some, we learn all into our cache too.
function seedHistory(conn, h) {
  if (!h) return
  try {
    seedRecords(conn, h.lidPnMappings)
    seedRecords(conn, h.contacts)
    seedRecords(conn, h.chats)
    for (const m of h.messages || []) seedFromKey(conn, m && m.key)
  } catch {}
}

// The bot's OWN pair (conn.user id=PN, lid=LID) — a lookup on the
// owner/self must always show the number (the other bot in the
// 2026-12-17 screenshot was resolving its own owner).
function seedOwnPair(conn) {
  try {
    const u = conn?.user || {}
    const pn = isPnJid(u.id) ? u.id : null
    const lid = isLidJid(u.lid) ? u.lid : null
    if (pn && lid) storePair(conn, lid, pn)
  } catch {}
}

const wiredSockets = new WeakSet()
function wireLidMappingUpdates(conn) {
  try {
    const lm = conn?.signalRepository?.lidMapping
    if (!lm || typeof lm.on !== 'function' || wiredSockets.has(conn)) return
    wiredSockets.add(conn)
    lm.on('update', (updates) => {
      try {
        for (const u of updates || []) {
          const lid = u?.lid || u?.lidJid || ''
          const pn = u?.pn || u?.pnJid || u?.phoneNumber || ''
          if (lid && pn) {
            storePair(conn, isLidJid(lid) ? lid : digitsOnly(lid) + '@lid',
              isPnJid(pn) ? pn : digitsOnly(pn) + '@s.whatsapp.net')
          }
        }
      } catch {}
    })
  } catch {}
}

function getParticipantPhone(p) {
  if (!p || typeof p !== 'object') return null
  const phoneNumber = p.phoneNumber || p.phone_number || p.pn || p.number || ''
  if (phoneNumber) {
    const num = digitsOnly(phoneNumber)
    if (validPn(num)) return num
  }
  const base = p.id || p.jid || p.participant || ''
  if (base && !String(base).endsWith('@lid') && String(base).includes('@')) {
    const num = digitsOnly(base)
    if (validPn(num)) return num
  }
  return null
}

function getParticipantLidNum(p) {
  if (!p || typeof p !== 'object') return null
  const base = p.id || p.jid || ''
  if (base && String(base).endsWith('@lid')) return digitsOnly(base) || null
  const lid = p.lid || ''
  if (lid && String(lid).endsWith('@lid')) return digitsOnly(lid) || null
  return null
}

// Toxic resolveSenderIdentifiers: split a key into its PN and
// LID forms, whichever field carries which.
function resolveSenderIdentifiers(key) {
  if (!key) return { jid: null, lid: null }
  const primary = key.participant || key.remoteJid
  const alternate = key.participantAlt || key.remoteJidAlt
  let jid = null
  let lid = null
  if (isPnJid(primary)) jid = primary
  else if (isPnJid(alternate)) jid = alternate
  if (isLidJid(primary)) lid = primary
  else if (isLidJid(alternate)) lid = alternate
  return { jid, lid }
}

// Sync layers: learned cache -> participant records.
function resolveJidFromLid(lidJid, participants, client = null) {
  if (!lidJid) return null
  const lidNum = digitsOnly(lidJid)
  if (!lidNum) return null
  const cached = lidPhoneCache.get(lidNum)
  if (cached) {
    const num = digitsOnly(cached)
    if (validPn(num) && num !== lidNum) return num + '@s.whatsapp.net'
  }
  if (participants && participants.length > 0) {
    for (const p of participants) {
      if (getParticipantLidNum(p) === lidNum) {
        const phone = getParticipantPhone(p)
        if (phone && phone !== lidNum) {
          storePair(client, lidNum + '@lid', phone + '@s.whatsapp.net')
          return phone + '@s.whatsapp.net'
        }
      }
    }
  }
  return null
}

function resolveLidForPn(pnJid, participants) {
  const pnNum = digitsOnly(pnJid)
  if (!pnNum) return null
  const cached = phoneLidCache.get(pnNum)
  if (cached) return digitsOnly(cached) + '@lid'
  if (participants && participants.length > 0) {
    for (const p of participants) {
      if (getParticipantPhone(p) === pnNum) {
        const lidNum = getParticipantLidNum(p)
        if (lidNum) {
          storePair(null, lidNum + '@lid', pnNum + '@s.whatsapp.net')
          return lidNum + '@lid'
        }
      }
    }
  }
  return null
}

// Toxic resolveSenderJid, full layer walk:
// key alt -> cache/participants -> signal store (every JID
// format) -> fresh group metadata. Returns PN JID or the
// original LID when WhatsApp has never revealed the pair.
async function resolveSenderJid(rawJid, chatJid, client, msgKey = null, participants = null, username = null) {
  if (!rawJid) return rawJid
  if (!String(rawJid).endsWith('@lid')) return rawJid
  const lidNum = digitsOnly(rawJid)

  if (msgKey) {
    seedFromKey(client, msgKey)
    const { jid } = resolveSenderIdentifiers(msgKey)
    if (jid && isPnJid(jid)) {
      const num = digitsOnly(jid)
      if (validPn(num) && num !== lidNum) {
        storePair(client, lidNum + '@lid', num + '@s.whatsapp.net')
        return num + '@s.whatsapp.net'
      }
    }
  }

  const syncResolved = resolveJidFromLid(rawJid, participants, client)
  if (syncResolved) return syncResolved

  const lm = client?.signalRepository?.lidMapping
  if (lm && typeof lm.getPNForLID === 'function') {
    for (const fmt of [rawJid, `${lidNum}@lid`, `${lidNum}:0@lid`]) {
      try {
        const pn = await Promise.race([
          lm.getPNForLID(fmt),
          new Promise((res) => setTimeout(() => res(null), 5000)),
        ])
        if (pn && typeof pn === 'string') {
          const num = digitsOnly(pn)
          if (validPn(num) && num !== lidNum) {
            storePair(client, lidNum + '@lid', num + '@s.whatsapp.net')
            return num + '@s.whatsapp.net'
          }
        }
      } catch {}
    }
  }

  if (chatJid && String(chatJid).endsWith('@g.us') && client) {
    try {
      const meta = await client.groupMetadata(chatJid)
      const parts = (meta && meta.participants) || []
      seedParticipants(client, parts)
      const hit = resolveJidFromLid(rawJid, parts, client)
      if (hit) return hit
    } catch {}
  }

  // deep server surfaces (USync username/contact, all groups,
  // profile trigger) — the layers Toxic's fork hits
  const deep = await deepResolve(client, rawJid, username).catch(() => null)
  if (deep) return deep

  return rawJid
}

// ---- DEEP layers (2026-12-17, Ahmed retest @tylor Unknown) ----
// Toxic runs toxic-baileys: its session learns pairs from every
// surface. Ours missed three server surfaces Toxic queries:
//  1. USync contact-by-username (<contact username=".." lid=".."/>)
//     — the username lookup route; result user jid may be the PN.
//  2. USync by LID id / lid element with contact+lid protocols.
//  3. ALL participating groups' participants (not just this chat).
// Plus a profile/status fetch trigger, which makes WhatsApp emit
// a lidMapping update for users it knows, then re-check the store.
const race = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((res) => setTimeout(() => res(null), ms))])

function pnFromAny(value, lidNum) {
  if (!value) return null
  if (typeof value === 'object') {
    for (const v of Object.values(value)) { const hit = pnFromAny(v, lidNum); if (hit) return hit }
    return null
  }
  const s = String(value)
  if (isPnJid(s)) { const n = digitsOnly(s); if (validPn(n) && n !== lidNum) return n }
  return null
}

async function usyncDeepResolve(client, lidJid, username) {
  if (!client || typeof client.executeUSyncQuery !== 'function') return null
  let USyncQuery, USyncUser
  try { ({ USyncQuery, USyncUser } = require('@whiskeysockets/baileys')) } catch { return null }
  if (!USyncQuery || !USyncUser) return null
  const lidNum = digitsOnly(lidJid)
  const lidForm = lidNum + '@lid'
  // raw-attrs contact protocol: stock parser only returns in/out,
  // we need every attr the server sends back (jid/phone hints)
  const contactProto = {
    name: 'contact',
    getQueryElement: () => ({ tag: 'contact', attrs: {} }),
    getUserElement: (user) => {
      if (user.username) return { tag: 'contact', attrs: { username: user.username, ...(user.lid ? { lid: user.lid } : {}) } }
      return { tag: 'contact', attrs: {} }
    },
    parser: (node) => (node && node.attrs) || null,
  }
  const lidProto = {
    name: 'lid',
    getQueryElement: () => ({ tag: 'lid', attrs: {} }),
    getUserElement: (user) => (user.lid ? { tag: 'lid', attrs: { jid: user.lid } } : null),
    parser: (node) => (node && node.attrs && (node.attrs.val || node.attrs.jid)) || null,
  }
  const attempts = []
  if (username) {
    // username-only FIRST: with the lid attr attached the server
    // answers in LID form only; a bare username contact query is
    // the route that can come back keyed by the PN jid.
    attempts.push(() => new USyncUser().withUsername(String(username).replace(/^@/, '')))
    attempts.push(() => new USyncUser().withUsername(String(username).replace(/^@/, '')).withLid(lidForm))
  }
  attempts.push(() => new USyncUser().withId(lidForm).withLid(lidForm))
  attempts.push(() => new USyncUser().withLid(lidForm))
  for (const makeUser of attempts) {
    try {
      const query = new USyncQuery()
      query.protocols.push(contactProto, lidProto)
      query.users.push(makeUser())
      const result = await race(client.executeUSyncQuery(query), 12000)
      // masked diagnostic: which form the server answered in
      try { console.log('[LOOKUP] usync lid=…' + lidNum.slice(-4), 'user=' + (username ? 'yes' : 'no'), 'items=' + ((result && result.list) || []).map((i) => String(i?.id || '').split('@')[1] || '?').join(',')) } catch {}
      for (const item of (result && result.list) || []) {
        const pn = pnFromAny(item, lidNum)
        if (pn) { storePair(client, lidForm, pn + '@s.whatsapp.net'); return pn + '@s.whatsapp.net' }
        // server answered with a different LID form — learn nothing, keep walking
      }
    } catch {}
  }
  return null
}

let lastGroupScan = 0
async function scanAllGroups(client, lidJid) {
  if (!client || typeof client.groupFetchAllParticipating !== 'function') return null
  const lidNum = digitsOnly(lidJid)
  // seed at most every 5 min; the learned cache serves repeats
  if (Date.now() - lastGroupScan > 5 * 60 * 1000) {
    lastGroupScan = Date.now()
    const all = await race(client.groupFetchAllParticipating(), 20000)
    for (const meta of Object.values(all || {})) {
      try { seedParticipants(client, (meta && meta.participants) || []) } catch {}
    }
  }
  return resolveJidFromLid(lidJid, null, client)
}

async function triggerMapping(client, lidJid) {
  if (!client) return null
  const lidNum = digitsOnly(lidJid)
  // status/profile fetches make WhatsApp reveal the pair on the
  // wire (lidMapping update) for users the account can see
  await Promise.allSettled([
    typeof client.fetchStatus === 'function' ? race(client.fetchStatus(lidJid), 8000) : null,
    typeof client.profilePictureUrl === 'function' ? race(client.profilePictureUrl(lidJid, 'image'), 8000) : null,
  ])
  const cached = resolveJidFromLid(lidJid, null, client)
  if (cached) return cached
  const lm = client.signalRepository?.lidMapping
  if (lm && typeof lm.getPNForLID === 'function') {
    const pn = await race(lm.getPNForLID(lidNum + '@lid'), 5000)
    if (pn && isPnJid(pn)) { const n = digitsOnly(pn); if (validPn(n) && n !== lidNum) { storePair(client, lidNum + '@lid', n + '@s.whatsapp.net'); return n + '@s.whatsapp.net' } }
  }
  return null
}

// Wire EVERY surface WhatsApp reveals pairs on (toxic-baileys
// learns these inside the fork; stock Baileys only stores some):
// history sync, contacts, chats, group participant events,
// receipts, presence. Bounded caches only — lightweight rule.
const wiredAll = new WeakSet()
function wireAllSurfaces(conn) {
  try {
    if (!conn?.ev || wiredAll.has(conn)) return
    wiredAll.add(conn)
    seedOwnPair(conn)
    // Toxic's bot resolves "sab par" because it has been LEARNING
    // pairs for a long time (DB lid_phone + session reverse files)
    // — there is no server LID->PN query in the fork either
    // (getPNForLID is cache/store only). Our cache starts empty on
    // every deploy, so seed it the Toxic way at connect: scan ALL
    // participating groups' participants once, learn every pair.
    let bootScanned = false
    const bootScan = () => {
      seedOwnPair(conn)
      if (bootScanned) return
      bootScanned = true
      setTimeout(() => {
        scanAllGroups(conn, '0@lid').then(() => {
          try { console.log('[LOOKUP] boot group scan done, learned pairs=' + lidPhoneCache.size) } catch {}
        }).catch(() => {})
      }, 8000)
    }
    conn.ev.on('connection.update', (u) => { if (!u || u.connection === 'open') bootScan() })
    conn.ev.on('messaging-history.set', (h) => seedHistory(conn, h))
    conn.ev.on('contacts.upsert', (list) => seedRecords(conn, list))
    conn.ev.on('contacts.update', (list) => seedRecords(conn, list))
    conn.ev.on('chats.upsert', (list) => seedRecords(conn, list))
    conn.ev.on('chats.update', (list) => seedRecords(conn, list))
    conn.ev.on('groups.upsert', (list) => { for (const g of list || []) { seedParticipants(conn, g?.participants); seedRecord(conn, { id: g?.owner, phoneNumber: g?.ownerPn, lid: g?.owner }); seedRecord(conn, { id: g?.subjectOwner, phoneNumber: g?.subjectOwnerPn }) } })
    conn.ev.on('groups.update', (list) => { for (const g of list || []) seedParticipants(conn, g?.participants) })
    conn.ev.on('group-participants.update', (u) => seedRecords(conn, u?.participants))
    conn.ev.on('message-receipt.update', (list) => { for (const r of list || []) { seedFromKey(conn, r?.key); seedRecord(conn, r?.receipt) } })
    conn.ev.on('messages.update', (list) => { for (const r of list || []) seedFromKey(conn, r?.key) })
    conn.ev.on('presence.update', (u) => seedRecord(conn, { id: u?.id, lid: u?.id }))
  } catch {}
}

// Toxic resolveUsernameToJid's last surface: onWhatsApp probes
// ('@username', 'username'). The fork's findUserByUsername is the
// same idea via stock contact protocol — entry.id is the JID the
// server keys the username by, which can be the PN form.
async function onWhatsAppProbe(client, lidJid, username) {
  if (!client || !username) return null
  const lidNum = digitsOnly(lidJid)
  const uname = String(username).replace(/^@/, '')
  // stock contact-protocol username query (fork findUserByUsername)
  try {
    const { USyncQuery, USyncUser } = require('@whiskeysockets/baileys')
    const query = new USyncQuery().withContactProtocol()
    query.withUser(new USyncUser().withUsername(uname))
    const result = await race(client.executeUSyncQuery(query), 12000)
    try { console.log('[LOOKUP] findUserByUsername lid=…' + lidNum.slice(-4), 'items=' + ((result && result.list) || []).map((i) => String(i?.id || '').split('@')[1] || '?').join(',')) } catch {}
    for (const item of (result && result.list) || []) {
      const pn = pnFromAny(item, lidNum)
      if (pn) { storePair(client, lidNum + '@lid', pn + '@s.whatsapp.net'); return pn + '@s.whatsapp.net' }
    }
  } catch {}
  if (typeof client.onWhatsApp === 'function') {
    for (const probe of ['@' + uname, uname]) {
      try {
        const result = await race(client.onWhatsApp(probe), 12000)
        const entries = Array.isArray(result) ? result : []
        try { console.log('[LOOKUP] onWhatsApp probe lid=…' + lidNum.slice(-4), 'items=' + entries.map((i) => String(i?.jid || i?.lid || '').split('@')[1] || '?').join(',')) } catch {}
        for (const entry of entries) {
          if (entry && entry.exists === false) continue
          const pn = pnFromAny(entry, lidNum)
          if (pn) { storePair(client, lidNum + '@lid', pn + '@s.whatsapp.net'); return pn + '@s.whatsapp.net' }
        }
      } catch {}
    }
  }
  return null
}

// ---- EXHAUSTIVE JID probe (2026-12-17, owner: "JID say number
// bi aa jay ga try kro") ----
// Every remaining surface keyed by the LID JID itself, each one
// logged masked ([LOOKUP-JID] method=.. forms=.. pn=yes/no) so
// the test logs prove exactly what WhatsApp answered:
//  1. USync with ALL protocols raw-parsed (contact/lid/username/
//     status/devices/disappearing_mode) x user variants
//     (id=lid, lid=lid, username, username+lid) x contexts
//     (interactive/background/message) — any PN anywhere in the
//     raw node tree wins.
//  2. onWhatsApp(lidJid) direct.
//  3. fetchStatus / profilePictureUrl / getBusinessProfile /
//     presenceSubscribe(+recheck store) / fetchBlocklist scan.
// Runs once per LID per 60s (lookup calls deep twice otherwise).
const lastJidProbe = new Map()
function formsOf(value, out = new Set()) {
  if (!value) return out
  if (typeof value === 'object') { for (const v of Object.values(value)) formsOf(v, out); return out }
  const s = String(value)
  const m = s.match(/@([a-z.]+)/i)
  if (m) out.add(m[1].toLowerCase())
  return out
}
function rawNode(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return null
  const out = { tag: node.tag || '', attrs: node.attrs || {} }
  if (Array.isArray(node.content)) out.children = node.content.map((c) => rawNode(c, depth + 1)).filter(Boolean)
  else if (typeof node.content === 'string') out.text = node.content.slice(0, 80)
  return out
}
async function jidProbeResolve(client, lidJid, username) {
  if (!client || !lidJid) return null
  const lidNum = digitsOnly(lidJid)
  const lidForm = lidNum + '@lid'
  if (Date.now() - (lastJidProbe.get(lidNum) || 0) < 60000) return resolveJidFromLid(lidForm, null, client)
  lastJidProbe.set(lidNum, Date.now())
  if (lastJidProbe.size > 500) lastJidProbe.delete(lastJidProbe.keys().next().value)
  const log = (method, value) => {
    try { console.log('[LOOKUP-JID] lid=…' + lidNum.slice(-4), 'method=' + method, 'forms=' + ([...formsOf(value)].join(',') || 'none'), 'pn=' + (pnFromAny(value, lidNum) ? 'yes' : 'no')) } catch {}
  }
  const hit = (value) => {
    const pn = pnFromAny(value, lidNum)
    if (pn) { storePair(client, lidForm, pn + '@s.whatsapp.net'); return pn + '@s.whatsapp.net' }
    return null
  }
  // 1. USync all-protocols raw
  try {
    const { USyncQuery, USyncUser } = require('@whiskeysockets/baileys')
    const rawProto = (name, queryAttrs = {}, userEl = null) => ({
      name,
      getQueryElement: () => ({ tag: name, attrs: queryAttrs }),
      getUserElement: userEl || (() => null),
      parser: (node) => rawNode(node),
    })
    const variants = [
      ['id-lid', () => new USyncUser().withId(lidForm)],
      ['lid-lid', () => new USyncUser().withLid(lidForm)],
      ['id+lid', () => new USyncUser().withId(lidForm).withLid(lidForm)],
    ]
    if (username) {
      const uname = String(username).replace(/^@/, '')
      variants.push(['username', () => new USyncUser().withUsername(uname)])
      variants.push(['username+lid', () => new USyncUser().withUsername(uname).withLid(lidForm)])
      variants.push(['id-lid+username', () => new USyncUser().withId(lidForm).withUsername(uname)])
    }
    for (const context of ['interactive', 'background', 'message']) {
      for (const [vname, makeUser] of variants) {
        try {
          const query = new USyncQuery().withContext(context)
          query.protocols.push(
            rawProto('contact', {}, (user) => user.username
              ? { tag: 'contact', attrs: { username: user.username, ...(user.lid ? { lid: user.lid } : {}) } }
              : { tag: 'contact', attrs: {} }),
            rawProto('lid', {}, (user) => (user.lid ? { tag: 'lid', attrs: { jid: user.lid } } : null)),
            rawProto('username'),
            rawProto('status'),
            rawProto('devices', { version: '2' }),
            rawProto('disappearing_mode'),
          )
          query.users.push(makeUser())
          const result = await race(client.executeUSyncQuery(query), 12000)
          log('usync-all/' + context + '/' + vname, result)
          const found = hit(result)
          if (found) return found
        } catch (e) { log('usync-all/' + context + '/' + vname + '/err', null) }
      }
    }
  } catch {}
  // 2. onWhatsApp direct on the LID JID
  if (typeof client.onWhatsApp === 'function') {
    const r = await race(client.onWhatsApp(lidForm), 12000)
    log('onWhatsApp-lid', r)
    const found = hit(r)
    if (found) return found
  }
  // 3. profile/status/business/presence/blocklist surfaces
  const surfaces = [
    ['fetchStatus', () => client.fetchStatus(lidForm)],
    ['profilePictureUrl', () => client.profilePictureUrl(lidForm, 'image')],
    ['getBusinessProfile', () => client.getBusinessProfile(lidForm)],
    ['fetchBlocklist', () => client.fetchBlocklist()],
  ]
  for (const [name, fn] of surfaces) {
    if (typeof client[name] !== 'function') continue
    const r = await race(fn(), 10000)
    log(name, r)
    const found = hit(r)
    if (found) return found
  }
  if (typeof client.presenceSubscribe === 'function') {
    await race(client.presenceSubscribe(lidForm), 8000)
    await new Promise((res) => setTimeout(res, 2000))
    const cached = resolveJidFromLid(lidForm, null, client)
    log('presenceSubscribe+recheck', cached)
    if (cached) return cached
    const lm = client.signalRepository?.lidMapping
    if (lm && typeof lm.getPNForLID === 'function') {
      const pn = await race(lm.getPNForLID(lidForm), 5000)
      log('getPNForLID-after-presence', pn)
      const found = hit(pn)
      if (found) return found
    }
  }
  try { console.log('[LOOKUP-JID] lid=…' + lidNum.slice(-4), 'method=ALL', 'forms=lid-only', 'pn=no') } catch {}
  return null
}

async function deepResolve(client, lidJid, username) {
  if (!lidJid || !String(lidJid).endsWith('@lid')) return null
  return (await onWhatsAppProbe(client, lidJid, username).catch(() => null))
    || (await usyncDeepResolve(client, lidJid, username).catch(() => null))
    || (await scanAllGroups(client, lidJid).catch(() => null))
    || (await triggerMapping(client, lidJid).catch(() => null))
    || (await jidProbeResolve(client, lidJid, username).catch(() => null))
}

// Toxic resolveQuotedJid: quoted sender layers + the DM-chat
// fallback (in a 1:1 chat the chat JID IS the other party).
async function resolveQuotedJid(rawJid, opts = {}) {
  if (!rawJid) return null
  if (!String(rawJid).endsWith('@lid')) return rawJid
  const lidNum = digitsOnly(rawJid)
  const resolved = await resolveSenderJid(rawJid, opts.chatJid, opts.client, opts.msgKey || null, opts.participants || null, opts.username || null).catch(() => null)
  if (resolved && !String(resolved).endsWith('@lid')) return resolved
  if (!opts.isGroup) {
    for (const jid of [opts.quotedChatJid, opts.chatJid]) {
      if (jid && isPnJid(jid)) {
        const num = digitsOnly(jid)
        if (validPn(num) && num !== lidNum) {
          storePair(opts.client, lidNum + '@lid', num + '@s.whatsapp.net')
          return num + '@s.whatsapp.net'
        }
      }
    }
  }
  return rawJid
}

module.exports = {
  lidPhoneCache,
  phoneLidCache,
  storePair,
  seedFromKey,
  seedParticipants,
  seedRecord,
  seedRecords,
  seedHistory,
  seedOwnPair,
  wireLidMappingUpdates,
  wireAllSurfaces,
  resolveSenderIdentifiers,
  resolveJidFromLid,
  resolveLidForPn,
  resolveSenderJid,
  resolveQuotedJid,
  deepResolve,
  jidProbeResolve,
  usyncDeepResolve,
  scanAllGroups,
  getParticipantPhone,
  getParticipantLidNum,
  isLidJid,
  isPnJid,
}
