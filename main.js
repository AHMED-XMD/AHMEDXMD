// PERF 2026-12-01: libsignal's session_record.js dumps FULL session
// objects via console.info/warn ("Closing session:", "Opening
// session:", "Removing old closed session:", "Session already
// closed") — with a fleet of sessions this floods stdout with giant
// object inspections and stalls the event loop for seconds. Drop
// exactly those lines at the console level (node_modules itself is
// rebuilt on every deploy, so the filter must live here).
(() => {
    const DROP = ['Closing session:', 'Opening session:', 'Removing old closed session:', 'Session already closed', 'Migrating session to:'];
    for (const lvl of ['info', 'warn']) {
        const orig = console[lvl].bind(console);
        console[lvl] = (...args) => {
            if (typeof args[0] === 'string' && DROP.some((p) => args[0].startsWith(p))) return;
            return orig(...args);
        };
    }
})();
// ============================================================
// AHMED XMD — main.js
// ============================================================
// ============================================
// AHMED XMD - FULL FIXED MAIN.JS
// 👑 Developer: AHMED X
// 🔥 Reply System + React API + All Features
// ============================================

const {
    default: makeWASocket,
    useMultiFileAuthState,
    delay,
    jidNormalizedUser,
    Browsers,
    DisconnectReason,
    jidDecode,
    downloadContentFromMessage,
    getContentType,
    generateWAMessageFromContent,
    prepareWAMessageMedia,
} = require('@whiskeysockets/baileys');

// ========== SETTINGS.JS SE FETCH ==========
const config = require('./settings');
const { sms } = require('./lib/msg');
const { withMessageSecret } = require('./lib/relay-secret');
const { classifyDisconnect, disconnectType } = require('./lib/disconnect-classify');
const { decideCrossHostRepair, fetchOwnerStatus } = require('./lib/cross-host-repair');
const events = require('./xmd');
// i18n (owner order 2026-12-12, TEST): base-plugin replies/panels
// follow the number's chosen language, same as plugins-xmd ctx.reply.
function trReplyFor(num, text) {
    try {
        const lang = require('./lib/xmd-adapter').getFacade(num).settings.language;
        return require('./lib/i18n').translateReply(lang, text);
    } catch { return text; }
}
// i18n (owner order 2026-12-14, TEST): wrap every socket so direct
// conn.sendMessage text/caption sends (plugins, groupevents,
// captions) follow the number's language too, not only reply().
function wrapSocketI18n(conn, num) {
    try {
        return require('./lib/i18n').wrapSocket(conn, () => {
            try { return require('./lib/xmd-adapter').getFacade(num).settings.language; } catch { return 'en'; }
        });
    } catch { return conn; }
}

const QRCode = require('qrcode');

// ========== GITHUB SESSION MANAGER ==========
const {
    saveSessionToGitHub,
    getSessionFromGitHub,
    deleteSessionFromGitHub,
    wipeNumberData,
    getAllSessionsFromGitHub,
    getGitHubFile,
    saveGitHubFile,
    createDbSignalKeyStore,
    makeBoundedKeyStore,
    importSignalKeysFromDir,
    exportSignalKeysToDir,
    claimSessionHost,
    claimSessionHostIfFree,
    claimSessionHostState,
    transferSessionHost,
    getSessionHost,
    getSessionHostRow,
    setSessionHostStatus,
    releaseSessionHost,
    stashPendingSettings,
    enqueuePairEvent,
    claimPendingPairEvents,
    markPairEventDelivered,
    bumpPairEventAttempt,
    isDbEnabled,
} = require('./lib/dbsession');

// ========== PAIR MODE (web / android companion) ==========
// AHMED-XMD android companion registration (GPT-rechecked 2026-11-26):
// a number pairs either as a web companion (default) or as an
// ANDROID_PHONE companion, whose view-once media arrives with its key
// so .vv works. The mode is decided ONCE at pairing time: the env list
// ANDROID_PAIR_NUMBERS opts a number in for its first android pairing;
// the mode is then persisted per number (xmd_files) and every restore
// keeps it. Existing web sessions are never converted.
const pairModeCache = new Map();
async function resolvePairMode(number) {
    // AHMED'S ORDER 2026-12-01 ~19:10 PKT: Android is OUT of pairing
    // completely — every socket pairs as WEB (Safari) so QR pairing
    // works. The stored pair-mode files and the ANDROID_ALL_PAIRINGS
    // env are ignored; this short-circuit neutralizes every
    // companionMode/Android-tuple site that consults this function.
    return 'web';
    if (process.env.ANDROID_ALL_PAIRINGS === '1') return 'android';
    const num = String(number || '').replace(/\D/g, '');
    if (!num) return 'web';
    if (pairModeCache.has(num)) return pairModeCache.get(num);
    let mode = 'web';
    try {
        const raw = await getGitHubFile(`pair-mode-${num}.json`);
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (parsed && parsed.companionMode === 'android') mode = 'android';
    } catch (e) {}
    if (mode !== 'android') {
        const opted = (process.env.ANDROID_PAIR_NUMBERS || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        if (opted.includes(num)) mode = 'android';
    }
    pairModeCache.set(num, mode);
    return mode;
}
function persistPairMode(number, mode) {
    const num = String(number || '').replace(/\D/g, '');
    if (!num || mode !== 'android') return;
    saveGitHubFile(`pair-mode-${num}.json`, { companionMode: 'android' }).catch(
        () => {}
    );
}

// ============================================
// 🔥 IMPORT AUTO REACT/VOTE (NO JOB SYSTEM)
// ============================================

const { 
    autoReactToChannel, 
    autoVoteToPoll, 
    autoReactAndVote
} = require('./lib/autoReactVote');

// ============================================
// AHMED XMD MAIN.JS
// 👑 Developer: AHMED X
// ============================================

// ── Import anti-call handler ──
const { registerAntiCall } = require('./lib/anticall');

// ── Command loading reaction (owner request 2026-11-25, ChatGPT-rechecked) ──
// Reacts ⏳ on the command message, removes it after 2s. Fire-and-forget:
// a reaction failure must never break command execution. Original message
// key is preserved exactly (LID-safe).
function commandReaction(conn, mek) {
    try {
        if (!mek || !mek.key || !mek.key.id || !mek.key.remoteJid) return;
        const key = { ...mek.key };
        const jid = key.remoteJid;
        if (jid === 'status@broadcast' || String(jid).endsWith('@newsletter')) return;
        (async () => {
            try {
                await conn.sendMessage(jid, { react: { text: '⏳', key } });
                const timer = setTimeout(async () => {
                    try {
                        await conn.sendMessage(jid, { react: { text: '', key } });
                    } catch (e) {}
                }, 2000);
                if (timer.unref) timer.unref();
            } catch (e) {}
        })();
    } catch (e) {}
}

// ============================================
// 📊 ANTI-DELETE API ROUTES
// ============================================

const { 
    getDeletedMessages, 
    clearDeletedMessages, 
    antiDeleteRoutes 
} = require('./plugins/antidelete');


// ========== SYSTEM FUNCTIONS ==========

// ========== ANTI-DELETE ==========
const { handleAntiDelete } = require('./plugins/antidelete');

const express = require('express');
const fs = require('fs-extra');
const path = require('path');
const pino = require('pino');
const crypto = require('crypto');
const FileType = require('file-type');
const axios = require('axios');
const moment = require('moment-timezone');
const chalk = require('chalk');

// ========== IMPORT AHMED XMD FEATURES ==========
const GroupEvents = require('./lib/groupevents');
const { PresenceControl, BotActivityFilter } = require('./data/presence');
const { getPrefix } = require('./lib/prefix');
const { handleReaction } = require('./lib/reaction');
const { fakevCard } = require('./lib/fakevCard');

// ========== GITHUB CONFIG CHECK ==========
const GITHUB_TOKEN = config.GITHUB_TOKEN || process.env.GITHUB_TOKEN;
const GITHUB_REPO = config.GITHUB_REPO || process.env.GITHUB_REPO;

if (!GITHUB_TOKEN || !GITHUB_REPO) {
    console.log(chalk.red(`
╭──────────────────────────◇
║   ❌ GITHUB CONFIG MISSING           
║━━━━━━━━━━━━━━━━━━━━━━━━━
║  Please set in settings.js or .env
║  GITHUB_TOKEN: ghp_xxxxxxxxxxxx
║  GITHUB_REPO: username/repo
╰──────────────────────────○
    `));
    process.exit(1);
}

// ========== SETTINGS.JS SE VALUES ==========
const prefix = config.PREFIX || '.';
const mode = config.MODE || config.WORK_TYPE || 'private';
// Owner-supplied start banner (assets/start-banner.jpg), cached once per process.
let START_BANNER = null;
try { START_BANNER = fs.readFileSync(path.join(__dirname, 'assets', 'start-banner.jpg')); } catch (e) { console.error('[Banner] start-banner.jpg missing — welcome message will use the URL image'); }

const BOT_NAME = config.BOT_NAME || 'AHMED XMD';
const OWNER_NAME = config.OWNER_NAME || 'AHMED X';
const OWNER_NUMBER = config.OWNER_NUMBER || ['923714628395'];

// ========== HOST POOL ==========
// This code runs on several Heroku apps sharing one database. HOST_ID
// names THIS app inside the pool; a number is owned by exactly one
// host at a time (xmd_session_hosts in lib/dbsession.js).
const HOST_ID = process.env.HOST_ID || process.env.HEROKU_APP_NAME || 'primary';

// Cross-host dead-session repair (round 2, 2026-12-11): an explicit
// re-pair landing on a DIFFERENT host than the one holding the
// number's claim + dead stored session used to be rejected/logged
// out by the hasStored guard, because this host's RAM knew nothing
// about the corpse on the owner host (Ahmed's blue-tick test:
// claim on ahmedxmd-live-24 'conflict', QR scan on the test host
// logged out within a minute). Ask the owner host (via the site's
// public pair-status proxy — the existing host registry route);
// only a proven-dead owner state (conflict/auth_error/logged_out)
// allows a session-only replace + conditional claim transfer.
// Connected, paused, unreachable or unknown owner: reject, wipe
// nothing — a live bot is never stolen. Settings/VO are keyed by
// number in Postgres and survive the session-only replace.
async function resolveCrossHostCorpse(number) {
    const n = String(number).replace(/[^0-9]/g, '');
    let row = null;
    try { row = await getSessionHostRow(n); } catch (e) {}
    const ownerHost = row && row.host_id ? String(row.host_id) : null;
    if (!ownerHost || ownerHost === HOST_ID) return { action: 'proceed', reason: 'own_or_unclaimed', ownerHost };
    const ownerStatus = await fetchOwnerStatus(ownerHost, n);
    const decision = decideCrossHostRepair({
        ownerHost,
        selfHost: HOST_ID,
        claimStatus: row.status,
        ownerStatus,
    });
    if (decision.action !== 'replace') {
        xmdLog(`Cross-host re-pair for ${n} rejected — owner ${ownerHost}: ${decision.reason}`, 'warning');
        return { ...decision, ownerHost };
    }
    // Claim first (conditional on the owner still being the owner),
    // then delete the corpse session. If the transfer loses a race,
    // nothing is deleted.
    const transferred = await transferSessionHost(n, ownerHost, HOST_ID);
    if (!transferred) {
        xmdLog(`Cross-host re-pair for ${n} aborted — claim transfer from ${ownerHost} lost`, 'warning');
        return { action: 'reject', reason: 'claim_transfer_lost', ownerHost };
    }
    await deleteSessionFromGitHub(n).catch(() => {});
    sessionStatus.delete(n);
    xmdLog(`Cross-host dead session for ${n} replaced — owner ${ownerHost} was ${decision.reason}, claim now ${HOST_ID}, data kept by number`, 'warning');
    return { action: 'replaced', reason: decision.reason, ownerHost };
}

// ========== CHANNEL SETTINGS ==========
const CHANNEL_IDS = config.CHANNEL_IDS || [
    '120363427121990834@newsletter', // LINKS ZONE
    '120363424445000202@newsletter', // AHMED X BACKUP
    '120363401537659292@newsletter', // AHMED X
    '120363431558505435@newsletter' // AHMED X new channel (owner order 2026-12-11)
];

// Ahmed's own reaction list (2026-11-24) — rotated in order per
// session, never random (owner order 2026-11-27: use THESE emojis).
const { AHMED_REACT_EMOJIS } = require('./lib/xmd-emojis');
const REACT_EMOJIS = config.REACT_EMOJIS || AHMED_REACT_EMOJIS;

const router = express.Router();

// ========== SMART CACHE ==========
class SmartCache {
    constructor(maxSize = 300, cleanupInterval = 180000) {
        this.cache = new Map();
        this.maxSize = maxSize;
        this.hits = 0;
        this.misses = 0;
        this.statsInterval = setInterval(() => this.logStats(), 1800000);
        this.cleanupInterval = setInterval(() => this.cleanupOld(), cleanupInterval);
    }

    set(key, value, ttl = 3600000) {
        if (this.cache.size >= this.maxSize) {
            this.evictLRU();
        }
        this.cache.set(key, {
            value,
            timestamp: Date.now(),
            ttl,
            lastAccess: Date.now()
        });
    }

    get(key) {
        const item = this.cache.get(key);
        if (!item) {
            this.misses++;
            return null;
        }
        if (Date.now() - item.timestamp > item.ttl) {
            this.cache.delete(key);
            this.misses++;
            return null;
        }
        item.lastAccess = Date.now();
        this.hits++;
        return item.value;
    }

    delete(key) { this.cache.delete(key); }
    clear() { this.cache.clear(); this.hits = 0; this.misses = 0; }

    evictLRU() {
        if (this.cache.size === 0) return;
        let lruKey = null;
        let lruTime = Date.now();
        for (const [key, value] of this.cache.entries()) {
            if (value.lastAccess < lruTime) {
                lruTime = value.lastAccess;
                lruKey = key;
            }
        }
        if (lruKey) {
            this.cache.delete(lruKey);
        }
    }

    cleanupOld() {
        const now = Date.now();
        let deleted = 0;
        for (const [key, value] of this.cache.entries()) {
            if (now - value.timestamp > value.ttl) {
                this.cache.delete(key);
                deleted++;
            }
        }
        if (deleted > 0 && config.DEBUG === "true") {
            console.log(chalk.gray(`[ 🧹 ] Cache cleaned: ${deleted} expired`));
        }
    }

    logStats() {
        const total = this.hits + this.misses;
        if (total === 0) return;
        const hitRate = Math.round((this.hits / total) * 100);
        console.log(chalk.gray(`[ 📊 ] Cache: ${this.cache.size}/${this.maxSize} | Hit: ${hitRate}%`));
        this.hits = 0;
        this.misses = 0;
    }

    destroy() {
        clearInterval(this.statsInterval);
        clearInterval(this.cleanupInterval);
        this.clear();
    }
}

// ========== CACHE INSTANCES ==========
const messageCache = new SmartCache(150, 180000);
// Session-halka package (Ahmed's order 2026-12-05): group metadata is
// cached ONLY while the group is active — an entry idle for more than
// 30 minutes is evicted, and a miss returns undefined so the caller
// refetches fresh metadata from WhatsApp on demand (getCachedGroup-
// Metadata below). Access refreshes the entry (sliding idle window);
// the map stays LRU-bounded at 500 groups. Encryption/signal keys are
// a different store and are NOT touched by this cache.
const GROUP_META_IDLE_MS = 30 * 60 * 1000;
const GROUP_META_MAX = 500;
const groupMetaCache = (() => {
    const map = new Map(); // jid -> { v, at } (at = last access)
    return {
        get(jid) {
            const e = map.get(jid);
            if (!e) return undefined;
            if (Date.now() - e.at > GROUP_META_IDLE_MS) { map.delete(jid); return undefined; }
            e.at = Date.now();
            map.delete(jid); map.set(jid, e); // LRU refresh
            return e.v;
        },
        set(jid, value) {
            if (map.has(jid)) map.delete(jid);
            map.set(jid, { v: value, at: Date.now() });
            // opportunistic sweep of idle entries, then LRU cap
            const now = Date.now();
            for (const [k, e] of map) { if (now - e.at > GROUP_META_IDLE_MS) map.delete(k); }
            while (map.size > GROUP_META_MAX) map.delete(map.keys().next().value);
            return true;
        },
        delete(jid) { map.delete(jid); },
        clear() { map.clear(); },
    };
})();
const userCache = new SmartCache(200, 300000);

// ========== LIGHT-SYSTEM BOUNDED CACHES (2026-12-04, TEST FIRST) ==========
// Small TTL/LRU maps for Baileys' socket caches. The library defaults
// (NodeCache with no entry cap) grow for the life of the process;
// these stay bounded, and the memory guard below can flush them all.
const _boundedCaches = [];
function makeBoundedCache(maxEntries = 500, ttlMs = 10 * 60 * 1000) {
    const map = new Map();
    const cache = {
        get(key) {
            const e = map.get(key);
            if (!e) return undefined;
            if (Date.now() - e.at > ttlMs) { map.delete(key); return undefined; }
            map.delete(key); map.set(key, e);
            return e.v;
        },
        set(key, value) {
            if (map.has(key)) map.delete(key);
            map.set(key, { v: value, at: Date.now() });
            while (map.size > maxEntries) map.delete(map.keys().next().value);
            return true;
        },
        del(key) { map.delete(key); },
        flushAll() { map.clear(); },
        close() { map.clear(); },
        mget(keys) { const out = {}; for (const k of keys) out[k] = cache.get(k); return out; },
        mset(entries) { for (const { key, value } of entries) cache.set(key, value); },
        mdel(keys) { for (const k of keys) map.delete(k); },
    };
    _boundedCaches.push(cache);
    return cache;
}
function flushBoundedCaches() {
    for (const c of _boundedCaches) { try { c.flushAll(); } catch (e) {} }
    try { messageCache.clear(); } catch (e) {}
    try { groupMetaCache.clear(); } catch (e) {}
    try { userCache.clear(); } catch (e) {}
    try { lidPnCache.clear(); } catch (e) {}
    try { lidPnNegative.clear(); } catch (e) {}
}
// Dispatch dedup (owner report 2026-12-05: "kabhi kabhi bot 1
// command 2 dafa kar deta hai, 2/2 reply atay hain"). The SAME
// message can reach the dispatch pipeline through more than one
// path: a live 'notify' upsert AND the post-connect 'append'
// catch-up (the append gate re-feeds fresh appends as 'notify'),
// Baileys' decrypt-retry re-emission as 'append', or overlapping
// event-buffer batches around a reconnect. There was NO dedup by
// message ID anywhere in handleUpsert, so a duplicated delivery
// dispatched the command twice and sent two identical replies.
// dispatchOnce() is consulted at the top of the dispatch path —
// every route into dispatch funnels through it (direct 'notify',
// the append gate's re-feed, the batch fan-out) — and a message
// ID dispatches at most once PER BOT. Bounded per the lightweight
// rule: LRU cap 2000, 10-minute TTL (real duplicates land within
// the 120s append window or seconds of event-buffer replay).
// PER-BOT KEY (fix 2026-12-06): the cache is module-level, shared
// by every socket on the dyno, but the key originally carried no
// bot identity — and a message ID is only unique per MESSAGE, not
// per receiver. A channel post carries the SAME id for every
// subscriber, so on a multi-bot dyno only the first bot past this
// check dispatched it and every other bot returned silently —
// channel reacts fell from ~live-bot count to ~dyno count, and
// two bots of one host in the same group lost each other's
// commands the same way. The key now leads with the receiving
// session's own number: one bot still dedups its own notify+append
// double-delivery exactly as before, but bots no longer collide.
const dispatchSeen = makeBoundedCache(2000, 10 * 60 * 1000);
function dispatchOnce(key, botNum) {
    // Unidentifiable messages (no id / no chat) can't be deduped —
    // let them flow rather than risk dropping a real command.
    if (!key || !key.id || !key.remoteJid) return true;
    const scope = botNum ? String(botNum).replace(/[^0-9]/g, '') : '';
    const k = scope + '|' + key.remoteJid + '|' + (key.fromMe ? '1' : '0') + '|' + key.id;
    if (dispatchSeen.get(k)) return false;
    dispatchSeen.set(k, 1);
    return true;
}
// Command-head parser — the single source for the dispatch block
// in handleUpsert. Returns { isCmd, pfxUsed, cmdName, args }.
// DUAL MODE (owner order 2026-12-05): when a session's prefix is
// null ('' — set with ".setprefix null"), commands work BOTH
// ways, like the owner's previous bot: bare (ping) AND dotted
// (.ping). pfxUsed is the prefix THIS message is parsed with —
// in null mode a leading '.' selects the dot form, anything else
// parses bare. For any real prefix pfxUsed === cmdPrefix and the
// parsing is exactly the historical behaviour. Null-mode safety
// is the same as prefixed parsing: the first token must be an
// exact registered command name or nothing dispatches — unknown
// first words stay silent ordinary chat, never a reply.
function parseCommandHead(body, cmdPrefix) {
    let pfxUsed = cmdPrefix;
    if (cmdPrefix === "" && body.startsWith(".")) pfxUsed = ".";
    const isCmd = cmdPrefix === "" ? !!body.trim() : body.startsWith(cmdPrefix);
    const cmdName = body.slice(pfxUsed.length).trim().split(" ")[0].toLowerCase();
    const rawParts = body.trim().split(/ +/);
    const args = rawParts[0] === pfxUsed ? rawParts.slice(2) : rawParts.slice(1);
    return { isCmd, pfxUsed, cmdName, args };
}
const _cgmMissLog = new Map(); // jid -> last MISS log time (PIPE diagnostics 2026-12-05)
// Shared light socket options for every makeWASocket call.
// getMessage returns ONLY a real sent proto (RAM cache hit, else
// the persisted sent-proto store), and undefined on a miss —
// never an empty substitute.
// shouldSyncHistoryMessage is intentionally NOT set: the library
// default/selective behaviour stays, so protocol-critical LID sync
// still arrives. syncFullHistory stays false.
function lightSocketOptions() {
    return {
        // Retry fix (2026-12-05): this was false, which disabled
        // Baileys' MessageRetryManager ENTIRELY — sent messages were
        // never cached at send time, retry receipts had no first-line
        // source and fell through to getMessage alone, and the
        // retry-count / session-recreation logic was skipped. Users
        // then saw "Waiting for this message" on messages whose
        // retry could not be answered. The manager is strictly
        // bounded (LRU 512, 5-min TTL), so it fits the lightweight
        // rule. getMessage below remains the second line, now with
        // a Postgres fallback for the post-restart window.
        enableRecentMessageCache: true,
        generateHighQualityLinkPreview: false,
        keepAliveIntervalMs: 30000,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        maxMsgRetryCount: 3,
        retryRequestDelayMs: 1000,
        enableAutoSessionRecreation: true,
        syncFullHistory: false,
        msgRetryCounterCache: makeBoundedCache(500, 10 * 60 * 1000),
        userDevicesCache: makeBoundedCache(500, 5 * 60 * 1000),
        callOfferCache: makeBoundedCache(200, 5 * 60 * 1000),
        placeholderResendCache: makeBoundedCache(500, 10 * 60 * 1000),
        getMessage: async (key) => {
            try {
                const hit = key && key.id ? messageCache.get(key.id) : null;
                if (hit && hit.message) return hit.message;
                // Postgres fallback (2026-12-05): the RAM cache is
                // wiped by every restart and capped at 150 entries
                // shared by every number on the app, so a retry
                // receipt arriving after a restart (or after busy
                // traffic evicted the proto) used to miss and the
                // peer stayed on "Waiting for this message". Sent
                // protos are now persisted per number (bounded:
                // newest 120, 3-day window — see saveSentProto in
                // lib/dbsession.js); message IDs are unique, so the
                // lookup is by id alone. A hit is backfilled into
                // RAM. Still never an empty substitute: a true miss
                // returns undefined, exactly as before.
                if (key && key.id && isDbEnabled()) {
                    const stored = await require('./lib/dbsession').getSentProto(key.id).catch(() => null);
                    if (stored && stored.message) {
                        try { messageCache.set(key.id, stored, 24 * 60 * 60 * 1000); } catch (e) {}
                        return stored.message;
                    }
                }
                return undefined;
            } catch (e) { return undefined; }
        },
        // Dispatch-stall fix 2026-12-05: without this, Baileys issues
        // its OWN group-metadata IQ inside relayMessage on every group
        // send. Serve it the app cache instead — a miss returns
        // undefined and Baileys falls back to its own fetch, unchanged.
        cachedGroupMetadata: async (jid) => {
            try {
                const hit = groupMetaCache.get(jid);
                if (!hit) {
                    const now = Date.now();
                    if (now - (_cgmMissLog.get(jid) || 0) > 60000) {
                        _cgmMissLog.set(jid, now);
                        console.log(`[PIPE] cachedGroupMetadata MISS ${String(jid).split('@')[0].slice(-8)} (Baileys send path will fetch itself)`);
                    }
                }
                return hit || undefined;
            } catch (e) { return undefined; }
        },
    };
}
// Memory guard (2026-12-04): at ~850MB flush the bounded caches; at
// ~900MB exit so Heroku restarts the dyno — sessions restore from
// Postgres/Mongo, so no pairing is lost.
const _memGuardTimer = setInterval(() => {
    try {
        const rss = process.memoryUsage().rss;
        const rssMb = Math.round(rss / 1048576);
        if (rss >= 900 * 1024 * 1024) {
            console.log(`[MEM-GUARD] RSS ${rssMb}MB over 900MB limit - restarting gracefully, sessions will restore from storage`);
            process.exit(0);
        }
        if (rss >= 850 * 1024 * 1024) {
            console.log(`[MEM-GUARD] RSS ${rssMb}MB over 850MB - flushing bounded caches`);
            flushBoundedCaches();
        }
    } catch (e) {}
}, 30000);
if (_memGuardTimer.unref) _memGuardTimer.unref();

// ========== ACTIVE SESSIONS ==========
const activeSockets = new Map();
// Logout finalize jobs by number (declared here so xmdPair can wait
// for a logout to finish before an explicit re-pair — 2026-12-17).
const logoutInFlight = new Map();
// MEM watch (2026-12-03, Ahmed's scale question): log process memory
// every 5 min so the per-bot RAM cost is measured, not guessed.
setInterval(() => { try { const m = process.memoryUsage(); console.log(`[MEM] rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB sockets=${activeSockets.size}`); } catch (e) {} }, 300000);
const socketCreationTime = new Map();
const processedMessages = new Set();

// ============================================
// 🔥 FIX: SESSION STATUS TRACKING (ADDED)
// ============================================
const sessionStatus = new Map();
// AHMED-XMD pair-counting fix (owner order 2026-12-12): a FRESH pairing
// never reaches 'open' with a pairing status — WhatsApp closes the
// pairing socket with 515 (restartRequired) right after registration,
// the reconnect enters xmdPair as a restore ('reconnecting'), and QR
// promotion also enters as a restore. So the old freshPair gate
// (pre-open status paired/qr_pairing) never fired: no pair-log card,
// no start message, counting stayed at the 1 test card while live
// bots grew 386 -> 400 (outbox xmd_pair_events verified empty).
// Marker: set when a NEW pairing actually starts (code issued / QR
// mode / QR promotion), consumed on the first 'open' within 30 min.
// Bounded: stale markers are swept on set.
const pendingFreshPair = new Map(); // number -> ts pairing started
function markPendingFreshPair(n) {
    const now = Date.now();
    for (const [k, ts] of pendingFreshPair) if (now - ts > 30 * 60 * 1000) pendingFreshPair.delete(k);
    pendingFreshPair.set(String(n), now);
}
function takePendingFreshPair(n) {
    const ts = pendingFreshPair.get(String(n));
    if (!ts) return false;
    pendingFreshPair.delete(String(n));
    return Date.now() - ts <= 30 * 60 * 1000;
}
const lastInboundAt = new Map(); // number -> ts of last inbound upsert (stuck-session detection, owner order 2026-12-02)
const _keyImportAt = new Map(); // number -> ts of last signal-key file import
const _keyImportedId = new Map(); // number -> myAppStateKeyId already mirrored to Postgres
// AHMED-XMD (Ahmed's order 2026-11-27): reconnect tries persist per number
// across sockets — a fresh socket must NOT reset the count, or a refused
// session loops forever at (1/N). After 5 failed tries the session is
// parked and the site is told ONCE to tag the deploy session_expired.
const reconnectFails = new Map();
const reconnectTimers = new Map(); // number -> pending auto-reconnect timer (2026-12-02)
const auth401Strikes = new Map(); // number -> ambiguous-401 grace strikes (2026-12-03 grace fix)
const forbidden403Strikes = new Map(); // number -> 403 forbidden strikes (2026-12-17 recovery: long backoff, no hammering)
const expiredTagSent = new Set();
async function notifySessionExpired(n) {
    if (!process.env.SITE_WEBHOOK_URL) return;
    if (expiredTagSent.has(n)) return;
    expiredTagSent.add(n);
    try {
        await fetch(process.env.SITE_WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-webhook-secret': process.env.SITE_WEBHOOK_SECRET || ''
            },
            body: JSON.stringify({ number: n, host: HOST_ID, event: 'session_expired' }),
            signal: AbortSignal.timeout(5000),
        });
        xmdLog(`Site tagged session_expired for ${n} — user can re-pair from the dashboard`, 'warning');
    } catch (e) {
        expiredTagSent.delete(n); // let a later close retry the tag
    }
}
// NO-ERROR RULE (owner 2026-11-29): the user only pairs — getting
// the app-state key is the BOT's job. If a session connects without
// the key (chatModify commands would fail), keep nudging the
// app-state sync in the background until the phone shares it.
function ensureAppStateKey(conn, number) {
    try {
        const { nudgeAppStateSync, hasAppStateKey } = require('./lib/no-error');
        // AHMED-XMD app-state key permanent fix (test 4f201d0, owner
        // confirmed test 2026-12-11, LIVE): creds.myAppStateKeyId alone
        // proves nothing — restored sessions reference a keyId whose
        // material was never persisted, and the old check returned
        // early for exactly those broken sessions (.clear/.pinchat
        // failed for users). Verify the key MATERIAL; if missing, the
        // nudge sends an APP_STATE_SYNC_KEY_REQUEST to the phone.
        hasAppStateKey(conn).then((has) => {
            if (has) return;
            setTimeout(() => { try { nudgeAppStateSync(conn, String(number || '')); } catch (e) {} }, 5000);
        }).catch(() => {});
    } catch (e) {}
}

const pairQr = new Map(); // number -> { qr, at } latest QR string for QR-mode pairing
// AHMED X main channel (owner order 2026-11-26): the welcome message's
// forward source + third auto-follow channel. Only its invite code is
// known, so the JID is resolved live via newsletterMetadata('invite', ...)
// once per process; successes are cached, failures are not (retried on the
// next connect). ChatGPT-rechecked 2026-11-26.
const AHMEDX_CHANNEL_INVITE = '0029Vb5fvfG5vKA37OLVvI2V';
let ahmedxChannel = null; // { jid, name }
let ahmedxChannelLookup = null; // shared in-flight promise
async function resolveAhmedxChannel(conn) {
    if (ahmedxChannel) return ahmedxChannel;
    if (ahmedxChannelLookup) return ahmedxChannelLookup;
    ahmedxChannelLookup = (async () => {
        try {
            const meta = await conn.newsletterMetadata('invite', AHMEDX_CHANNEL_INVITE);
            const jid = meta && meta.id;
            if (jid && String(jid).endsWith('@newsletter')) {
                // rc14 may return the name as an object — normalize to text.
                const nameOf = (v) => {
                    if (!v) return '';
                    if (typeof v === 'string') return v;
                    if (typeof v === 'object') return v.text || v.name || '';
                    return '';
                };
                const nm = nameOf(meta.name) || nameOf(meta.thread_metadata && meta.thread_metadata.name) || 'AHMED X';
                ahmedxChannel = { jid: String(jid), name: nm };
                console.log(`[Channel] AHMED X channel resolved: ${ahmedxChannel.jid} (${ahmedxChannel.name})`);
                return ahmedxChannel;
            }
            console.error('[Channel] AHMED X resolve: unexpected metadata id', meta && meta.id);
        } catch (e) {
            console.error('[Channel] AHMED X resolve error:', e.message);
        } finally {
            ahmedxChannelLookup = null;
        }
        return null;
    })();
    return ahmedxChannelLookup;
}
// Unknown-command reply rate limit, per chat (ChatGPT recheck safeguard).
const notFoundLast = new Map();
const qrAnon = new Map(); // attemptId -> { qr, at, status, number, createdAt, conn } WhatsApp Web style QR pairing (no number upfront)

// ========== SPAM PREVENTION ==========
const RATE_LIMIT = 5;
const RATE_WINDOW = 1000;
const userMessageCounts = new Map();

function checkRateLimit(senderNumber) {
    const now = Date.now();
    const userData = userMessageCounts.get(senderNumber) || { count: 0, timestamp: now };
    if (now - userData.timestamp > RATE_WINDOW) {
        userData.count = 1;
        userData.timestamp = now;
    } else {
        userData.count++;
    }
    userMessageCounts.set(senderNumber, userData);
    return userData.count <= RATE_LIMIT;
}

// ========== STORE ==========
// RAM round 2 (Ahmed's order 2026-12-05): this legacy message store
// used to retain 200 messages per chat for EVERY number regardless
// of settings. Writes are now gated per (number, chat) through the
// gate function xmdPair passes in — a message is stored ONLY when
// antidelete/antiedit is on for that chat (the facade settings,
// resolved by lib/xmd-features antiCaptureForChat). Reads for
// disabled chats simply miss, exactly like an eviction today.
// Handled delete/edit events drop their entry (store.drop, called
// from the messages.update handlers) so nothing lingers.
const _msgStoresByNumber = new Map(); // number -> store (for /ram evidence)
function createStore(number, gateFn) {
    const store = {
        messages: {},
        stats: { stored: 0, skipped: 0, dropped: 0 },
        bind(ev) {
            ev.on('messages.upsert', ({ messages }) => {
                for (const msg of messages) {
                    const jid = msg.key && msg.key.remoteJid;
                    if (!jid) continue;
                    if (gateFn && !gateFn(jid)) { store.stats.skipped++; continue; }
                    if (!store.messages[jid]) store.messages[jid] = [];
                    store.messages[jid].push(msg);
                    store.stats.stored++;
                    if (store.messages[jid].length > 200) store.messages[jid].shift();
                }
            });
        },
        drop(jid, id) {
            const arr = store.messages[jid];
            if (!arr || !id) return;
            const next = arr.filter(m => !(m.key && m.key.id === id));
            if (next.length !== arr.length) store.stats.dropped += arr.length - next.length;
            if (next.length) store.messages[jid] = next; else delete store.messages[jid];
        },
        entryCount() {
            let n = 0;
            for (const jid in store.messages) n += store.messages[jid].length;
            return n;
        },
        async loadMessage(jid, id) {
            if (!store.messages[jid]) return null;
            return store.messages[jid].find(m => m.key && m.key.id === id) || null;
        }
    };
    if (number) _msgStoresByNumber.set(String(number), store);
    return store;
}

const createSerial = (size) => crypto.randomBytes(size).toString('hex').slice(0, size);

// ========== GROUP ADMINS ==========
function getGroupAdmins(participants) {
    let admins = [];
    for (let i of participants) {
        if (i.admin === 'admin' || i.admin === 'superadmin') {
            admins.push(i.id);
        }
    }
    return admins;
}

// ========== NUMBER HELPERS ==========
function cleanNumber(number) {
    return String(number || "").replace(/[^0-9]/g, "");
}

// ========== LID -> PN IDENTITY RESOLUTION ==========
// WhatsApp now addresses most DM/group senders by LID (@lid), whose
// digits are NOT a phone number. Permission lists (OWNER_NUMBER,
// sudo, ban) hold phone numbers, so identity comparisons must use a
// resolved PN: alt field on the message key first, then Baileys'
// signal LID mapping (cached — GPT recheck 2026-11-26). The original
// LID JID stays the reply/addressing identity everywhere else.
const lidPnCache = new Map();
const lidPnNegative = new Map();
// Dispatch-stall fix (2026-12-05, investigation:
// issue-vv-visibility-and-ping-unstick-2026-12-05.md, issue 2 cause #1):
// pre-dispatch lookups (LID→PN, group metadata) await network/Postgres
// with NO timeout, so one slow lookup parked a command for up to 60s
// while .ping (fast lane, no lookups) answered instantly — users read
// that as "ping unsticks the bot". Every such lookup now races a ~3s
// budget and proceeds DEGRADED on timeout, and concurrent messages
// share ONE in-flight lookup. The in-flight maps delete on settle, so
// nothing grows unbounded.
const RACE_TIMEOUT = Symbol('race-timeout');
function raceTimeout(promise, ms) {
    return new Promise((resolve) => {
        let done = false;
        const t = setTimeout(() => { if (!done) { done = true; resolve(RACE_TIMEOUT); } }, ms);
        Promise.resolve(promise).then(
            (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } },
            () => { if (!done) { done = true; clearTimeout(t); resolve(RACE_TIMEOUT); } }
        );
    });
}
const lidPnInflight = new Map(); // lidDigits -> { p, since } (deleted on settle)
async function resolveSenderPn(conn, mek, senderJid) {
    try {
        if (!senderJid) return null;
        if (senderJid.endsWith("@s.whatsapp.net")) return cleanNumber(senderJid);
        if (!senderJid.endsWith("@lid")) return null;
        const alt = mek?.key?.participantAlt || mek?.key?.remoteJidAlt || "";
        if (alt.endsWith("@s.whatsapp.net")) return cleanNumber(alt);
        const lidDigits = cleanNumber(senderJid);
        if (lidPnCache.has(lidDigits)) return lidPnCache.get(lidDigits);
        const negAt = lidPnNegative.get(lidDigits);
        if (negAt && Date.now() - negAt < 5 * 60 * 1000) return null;
        const mapping = conn?.signalRepository?.lidMapping;
        if (mapping && typeof mapping.getPNForLID === "function") {
            // In-flight dedup: concurrent messages from the same LID
            // share one key-store/Postgres read instead of firing one
            // each. A late success still lands in lidPnCache, so a
            // caller that timed out heals the NEXT message.
            let slot = lidPnInflight.get(lidDigits);
            if (slot && Date.now() - slot.since > 10000) {
                // Corpse guard (2026-12-05): a lookup issued across a
                // socket reconnect can stay unsettled until the 60s
                // query timeout; without this, every caller for up to
                // a minute races the same dead promise and pays the
                // full 3s budget. Replace a >10s-old in-flight entry
                // with a fresh lookup on the live socket.
                console.log(`[PIPE] pn-lookup corpse replaced lid=${lidDigits.slice(-6)} age=${Date.now() - slot.since}ms`);
                lidPnInflight.delete(lidDigits);
                slot = null;
            }
            if (!slot) {
                const pending = (async () => {
                    const _lt0 = Date.now();
                    try {
                        const v = await mapping.getPNForLID(senderJid);
                        const _lms = Date.now() - _lt0;
                        if (_lms >= 250) console.log(`[PIPE] pn-lookup landed lid=${lidDigits.slice(-6)} ms=${_lms} hit=${!!v}`);
                        return { v };
                    } catch {
                        console.log(`[PIPE] pn-lookup ERR lid=${lidDigits.slice(-6)} ms=${Date.now() - _lt0}`);
                        return { err: true };
                    }
                })();
                slot = { p: pending, since: Date.now() };
                lidPnInflight.set(lidDigits, slot);
                pending.then((r) => {
                    if (lidPnInflight.get(lidDigits) === slot) lidPnInflight.delete(lidDigits);
                    if (r && r.v) lidPnCache.set(lidDigits, cleanNumber(r.v));
                });
            }
            const _pt0 = Date.now();
            const r = await raceTimeout(slot.p, 3000);
            const _pms = Date.now() - _pt0;
            if (r === RACE_TIMEOUT) { console.log(`[PIPE] pn lid=${lidDigits.slice(-6)} race-ended ms=${_pms} (timeout or lookup error)`); return null; } // degraded: PN unknown this message, never park dispatch
            if (_pms >= 250) console.log(`[PIPE] pn lid=${lidDigits.slice(-6)} ms=${_pms} via=store`);
            if (r.err) return null; // lookup failed — no negative cache, next message retries
            if (r.v) {
                const pnDigits = cleanNumber(r.v);
                lidPnCache.set(lidDigits, pnDigits);
                return pnDigits;
            }
        }
        lidPnNegative.set(lidDigits, Date.now());
        return null;
    } catch {
        return null;
    }
}

function getBotNumber(socket) {
    try {
        const id = socket?.user?.id;
        if (!id) return "";
        return cleanNumber(id.includes(":") ? id.split(":")[0] : id.split("@")[0]);
    } catch { return ""; }
}

function getBotJid(socket) {
    const num = getBotNumber(socket);
    return num ? `${num}@s.whatsapp.net` : "";
}

function isNumberAlreadyConnected(number) {
    return activeSockets.has(number.replace(/[^0-9]/g, ''));
}

function getConnectionStatus(number) {
    const n = number.replace(/[^0-9]/g, '');
    const isConnected = activeSockets.has(n) && (sessionStatus.get(n) || {}).status === 'connected';
    const connectionTime = socketCreationTime.get(n);
    return {
        isConnected,
        connectionTime: connectionTime ? new Date(connectionTime).toLocaleString() : null,
        uptime: connectionTime ? Math.floor((Date.now() - connectionTime) / 1000) : 0
    };
}

function xmdLog(message, type = 'info') {
    const icons = { info: '📝', success: '✅', error: '❌', warning: '⚠️', debug: '🐛' };
    console.log(`${icons[type] || '📝'} [AHMED XMD] ${new Date().toISOString()}: ${message}`);
}
//=======ANTICALL-SYSTEM=======
async function setupCallHandlers(socket, number) {
    socket.ev.on('call', async (calls) => {
        try {
            const userConfig = await getUserConfigFromMongoDB(number);
            if (userConfig.ANTI_CALL !== 'true') return;
            for (const call of calls) {
                if (call.status !== 'offer') continue;
                await socket.rejectCall(call.id, call.from);
                await socket.sendMessage(call.from, {
                    text: userConfig.REJECT_MSG || config.REJECT_MSG
                });
                xmdLog(`Auto-rejected call for ${number} from ${call.from}`, 'info');
            }
        } catch (err) {
            xmdLog(`Anti-call error for ${number}: ${err.message}`, 'error');
        }
    });
}
// ========== LOAD PLUGINS ==========
const pluginsDir = path.join(__dirname, 'plugins');
if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
const pluginFiles = fs.readdirSync(pluginsDir).filter(f => f.endsWith('.js'));
xmdLog(`Loading ${pluginFiles.length} plugins...`, 'info');
for (const file of pluginFiles) {
    try { require(path.join(pluginsDir, file)); }
    catch (e) { xmdLog(`Failed to load plugin ${file}: ${e.message}`, 'error'); }
}

// ========== AHMED XMD PLUGIN SET (via adapter) ==========
try { require('./lib/xmd-adapter').registerOurPlugins(); }
catch (e) { xmdLog(`Failed to load AHMED XMD plugins: ${e.message}`, 'error'); }

// ========== EXTRACT MESSAGE BODY ==========
function extractMessageBody(mek) {
    const msg = mek.message;
    if (msg.conversation) return msg.conversation;
    if (msg.extendedTextMessage?.text) return msg.extendedTextMessage.text;
    if (msg.imageMessage?.caption) return msg.imageMessage.caption;
    if (msg.videoMessage?.caption) return msg.videoMessage.caption;
    if (msg.listResponseMessage?.singleSelectReply?.selectedRowId)
        return msg.listResponseMessage.singleSelectReply.selectedRowId;
    if (msg.buttonsResponseMessage?.selectedButtonId)
        return msg.buttonsResponseMessage.selectedButtonId;
    if (msg.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const params = JSON.parse(msg.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            return params.id || params.selected_id || '';
        } catch (e) {}
    }
    if (msg.templateButtonReplyMessage?.selectedId) {
        return msg.templateButtonReplyMessage.selectedId;
    }
    return '';
}

// ========== EXTRACT BUTTON ID ==========
function extractButtonId(mek) {
    try {
        const msg = mek.message;
        const interactive = msg.interactiveResponseMessage;
        if (!interactive) return null;

        if (interactive?.nativeFlowResponseMessage?.paramsJson) {
            try {
                const params = JSON.parse(interactive.nativeFlowResponseMessage.paramsJson);
                return params.id || params.selected_id || null;
            } catch (e) {}
        }

        if (interactive?.singleSelectResponse?.selectedRowId) {
            return interactive.singleSelectResponse.selectedRowId;
        }

        if (interactive?.buttonResponse?.selectedButtonId) {
            return interactive.buttonResponse.selectedButtonId;
        }

        if (msg?.templateButtonReplyMessage?.selectedId) {
            return msg.templateButtonReplyMessage.selectedId;
        }

        return null;
    } catch { return null; }
}

// ========== FIND COMMAND ==========
function findCommand(cmdName) {
    try {
        const events = require("./xmd");
        const name = String(cmdName || "").trim().toLowerCase();
        return events.commands.find(cmd =>
            String(cmd.pattern || "").toLowerCase() === name ||
            (cmd.alias && cmd.alias.map(a => String(a).toLowerCase()).includes(name))
        );
    } catch { return null; }
}

// ========== HELPER FUNCTIONS FOR REACT/VOTE ==========
async function handleReactDirect(adminNumber, channelId, postId, emojis, count) {
    const allUsers = Array.from(activeSockets.keys());
    let reactingUsers = allUsers.filter(u => u !== adminNumber);

    let selectedUsers = reactingUsers;
    if (count && parseInt(count) > 0) {
        const reactCount = Math.min(parseInt(count), reactingUsers.length);
        const shuffled = reactingUsers.sort(() => 0.5 - Math.random());
        selectedUsers = shuffled.slice(0, reactCount);
    }

    if (selectedUsers.length === 0) {
        return { error: 'No other users available to react' };
    }

    const channelJid = channelId.includes('@') ? channelId : `${channelId}@newsletter`;
    const fullPostId = postId.includes('_') ? postId : `${channelId}_${postId}`;

    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (const userNumber of selectedUsers) {
        try {
            const socket = activeSockets.get(userNumber);
            if (!socket) continue;

            const userJid = jidNormalizedUser(socket.user.id);
            const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];

            try {
                await socket.newsletterReactMessage(channelJid, fullPostId.toString(), randomEmoji);
            } catch (e1) {
                await socket.sendMessage(channelJid, {
                    react: {
                        text: randomEmoji,
                        key: {
                            remoteJid: channelJid,
                            id: fullPostId,
                            participant: userJid
                        }
                    }
                });
            }

            results.push({ number: userNumber, status: 'success', emoji: randomEmoji });
            successCount++;
            await delay(500);

        } catch (error) {
            results.push({ number: userNumber, status: 'failed', error: error.message });
            failCount++;
        }
    }

    return {
        channelId,
        postId,
        emojis,
        totalUsers: allUsers.length,
        reactingUsers: selectedUsers.length,
        successCount,
        failCount,
        results
    };
}

async function handleVoteDirect(adminNumber, pollId, option, count) {
    const allUsers = Array.from(activeSockets.keys());
    let votingUsers = allUsers.filter(u => u !== adminNumber);

    let selectedUsers = votingUsers;
    if (count && parseInt(count) > 0) {
        const voteCount = Math.min(parseInt(count), votingUsers.length);
        const shuffled = votingUsers.sort(() => 0.5 - Math.random());
        selectedUsers = shuffled.slice(0, voteCount);
    }

    if (selectedUsers.length === 0) {
        return { error: 'No other users available to vote' };
    }

    let pollJid = pollId;
    let pollMessageId = pollId;

    if (pollId.includes('_')) {
        const parts = pollId.split('_');
        if (parts.length === 2) {
            pollJid = parts[0];
            pollMessageId = parts[1];
        }
    }

    if (!pollJid.includes('@')) {
        pollJid = `${pollJid}@g.us`;
    }

    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (const userNumber of selectedUsers) {
        try {
            const socket = activeSockets.get(userNumber);
            if (!socket) continue;

            await socket.sendMessage(pollJid, {
                pollVote: {
                    key: {
                        remoteJid: pollJid,
                        id: pollMessageId
                    },
                    selected: [parseInt(option)]
                }
            });

            results.push({ number: userNumber, status: 'success', option: parseInt(option) });
            successCount++;
            await delay(500);

        } catch (error) {
            results.push({ number: userNumber, status: 'failed', error: error.message });
            failCount++;
        }
    }

    return {
        pollId,
        option: parseInt(option),
        totalUsers: allUsers.length,
        votingUsers: selectedUsers.length,
        successCount,
        failCount,
        results
    };
}

// ============================================
// 🔥 CHANNEL REACT FUNCTIONS
// ============================================

async function reactToChannel(conn, channelJid, postId, emoji) {
    try {
        const botJid = jidNormalizedUser(conn.user.id);
        
        try {
            await conn.newsletterReactMessage(channelJid, postId.toString(), emoji);
            console.log(`[Channel] ✅ Reacted ${emoji} via newsletterReactMessage`);
            return true;
        } catch (e1) {
            try {
                await conn.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: {
                            remoteJid: channelJid,
                            id: postId.toString(),
                            participant: botJid
                        }
                    }
                });
                console.log(`[Channel] ✅ Reacted ${emoji} via normal react`);
                return true;
            } catch (e2) {
                console.log(`[Channel] ❌ React failed: ${e2.message}`);
                return false;
            }
        }
    } catch (error) {
        console.error('[Channel] React error:', error.message);
        return false;
    }
}

// ============================================
// 🔥 MAIN PAIR FUNCTION
// ============================================

// Branded pairing codes (Ahmed's order 2026-12-01 21:19 PKT): every
// pairing code comes from the AHMEDXMD family, rotating so each new
// pairing shows a different one — Jawad-style (JAWADXMD). All are
// exactly 8 chars, as WhatsApp requires for a custom pairing code.
const XMD_PAIR_CODES = ['AHM3DXMD', '4HMEDXMD', '4HM3DXMD', 'AHMEDXMD'];
let xmdPairCodeIdx = 0;
function nextXmdPairCode() {
    const c = XMD_PAIR_CODES[xmdPairCodeIdx % XMD_PAIR_CODES.length];
    xmdPairCodeIdx++;
    return c;
}

async function xmdPair(number, res = null, mode = 'code', opts = {}) {
    let connectionLockKey;
    const sanitizedNumber = number.replace(/[^0-9]/g, '');

    try {
        // Logout -> immediate re-login (owner order 2026-12-17): if a
        // logout for this number is still finalizing, the old socket
        // is still registered in activeSockets and the check below
        // would refuse with already_connected. An explicit re-pair
        // waits for the logout to finish (bounded), then pairs fresh.
        if (opts.explicitRepair && logoutInFlight.has(sanitizedNumber)) {
            xmdLog(`Re-pair for ${sanitizedNumber} waiting for logout to finalize`, 'info');
            await Promise.race([
                logoutInFlight.get(sanitizedNumber).catch(() => {}),
                new Promise((r) => setTimeout(r, 25000)),
            ]);
        }
        if (activeSockets.has(sanitizedNumber)) {
            const st = sessionStatus.get(sanitizedNumber);
            const isLive = !!(st && st.status === 'connected');
            const ageMs = Date.now() - (socketCreationTime.get(sanitizedNumber) || 0);
            // A leftover pairing socket that never opened is NOT a live bot.
            // Presence in activeSockets must never fake an "already connected"
            // (the pair page trusted it and showed success before any pairing
            // happened). Young sockets are left alone (still connecting).
            const existingSock = activeSockets.get(sanitizedNumber);
            const existingRegistered = !!(existingSock && existingSock.authState && existingSock.authState.creds && (existingSock.authState.creds.registered || (existingSock.authState.creds.me && existingSock.authState.creds.account)));
            if (existingRegistered) {
                // A registered socket IS a live (or reconnecting) bot session —
                // never a pairing in progress, never a stuck pairing to kill.
                // AHMED'S ORDER 2026-12-02: unless it has gone SILENT — a
                // session that shows connected but has received nothing for
                // minutes is dead wearing a healthy mask. The user
                // re-connecting the SAME number must get a FRESH session,
                // never an 'already connected' refusal. Only the session
                // (creds + signal keys) is wiped: the user's DATA lives in
                // Postgres keyed by NUMBER (settings + view-once copies),
                // so it re-attaches to the new session by itself.
                const lastIn = lastInboundAt.get(sanitizedNumber) || 0;
                const silentFor = Date.now() - Math.max(lastIn, socketCreationTime.get(sanitizedNumber) || 0);
                const stuckSession = ageMs > 120000 && silentFor > 120000;
                if (!stuckSession) {
                    if (res && !res.headersSent) return res.json({ status: 'already_connected', message: 'Number is already connected' });
                    return;
                }
                xmdLog(`Stuck session for ${sanitizedNumber} (connected but silent ${Math.round(silentFor / 1000)}s) — fresh session, data kept by number`, 'warning');
                const oldSock = activeSockets.get(sanitizedNumber);
                try { oldSock.ev.removeAllListeners(); } catch (e) {}
                try { oldSock.end(undefined); } catch (e) {}
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                lastInboundAt.delete(sanitizedNumber);
                sessionStatus.delete(sanitizedNumber);
                await deleteSessionFromGitHub(sanitizedNumber).catch(() => {});
                const sp = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
                if (fs.existsSync(sp)) { try { await fs.remove(sp); } catch (e) {} }
                // fall through — a fresh session is generated below
            }
            const stuckPairing = !isLive && (!st || !st.everOpened) && ageMs > 30000;
            if (!stuckPairing) {
                if (isLive) {
                    xmdLog(`📌 ${sanitizedNumber} already connected`, 'info');
                    if (res && !res.headersSent) {
                        return res.json({
                            status: 'already_connected',
                            message: 'Number is already connected'
                        });
                    }
                    return;
                }
                if (res && !res.headersSent) return res.json({ status: 'connection_in_progress' });
                return;
            }
            const old = activeSockets.get(sanitizedNumber);
            try { old.ev.removeAllListeners(); } catch (e) {}
            try { old.end(undefined); } catch (e) {}
            activeSockets.delete(sanitizedNumber);
            socketCreationTime.delete(sanitizedNumber);
            sessionStatus.delete(sanitizedNumber);
            xmdLog(`Cleared stuck pairing socket for ${sanitizedNumber} — pairing fresh`, 'warning');
        }

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        
        // Clean stale session
        if (fs.existsSync(sessionPath)) {
            const credsPath = path.join(sessionPath, 'creds.json');
            if (!fs.existsSync(credsPath)) {
                await fs.remove(sessionPath);
                xmdLog(`🧹 Removed stale session folder for ${sanitizedNumber}`, 'info');
            }
        }

        connectionLockKey = `xmd_lock_${sanitizedNumber}`;
        if (global[connectionLockKey]) {
            if (res && !res.headersSent) return res.json({ status: 'connection_in_progress' });
            return;
        }
        global[connectionLockKey] = true;

        // 'logged_out' = explicitly confirmed logout; 'auth_error' = ambiguous
        // 401 marked by the close handler. Both are replaceable ONLY by an
        // explicit re-pair request (ChatGPT recheck 2026-11-25, finding 2).
        // AHMED'S ORDER 2026-12-01 21:06 PKT: the replacement is a FULL
        // wipe (wipeNumberData — creds, keys, settings, rank, VO store),
        // never creds-only, so the new pairing connects as a fresh bot
        // with zero old data riding along.
        // 'conflict' is never auto-replaced — another socket may own the session.
        const prevStatus = sessionStatus.get(sanitizedNumber);
        if (prevStatus && prevStatus.status === 'auth_error') {
            // Sick session (owner order 2026-12-02): replace ONLY the
            // session — settings + view-once copies are keyed by number
            // in Postgres and come back to the user on the new session.
            await deleteSessionFromGitHub(sanitizedNumber).catch(() => {});
            if (fs.existsSync(sessionPath)) { try { await fs.remove(sessionPath); } catch (e) {} }
            sessionStatus.delete(sanitizedNumber);
            xmdLog(`Replacing sick session for ${sanitizedNumber} — fresh pairing, data kept by number`, 'info');
        }
        if (prevStatus && prevStatus.status === 'conflict' && opts.explicitRepair) {
            // Explicit re-pair after a conflict-stopped session
            // (logout->re-pair fix 2026-12-11): the socket here is
            // already stopped and /code's claim check proved no
            // other host owns this number, so the stored session is
            // a corpse — replace ONLY the session (settings/VO stay
            // keyed by number), exactly like auth_error. Internal
            // reconnects never pass explicitRepair, so a live
            // session owned elsewhere is never replaced by accident.
            await deleteSessionFromGitHub(sanitizedNumber).catch(() => {});
            if (fs.existsSync(sessionPath)) { try { await fs.remove(sessionPath); } catch (e) {} }
            sessionStatus.delete(sanitizedNumber);
            xmdLog(`Replacing conflict-stopped session for ${sanitizedNumber} — explicit re-pair, data kept by number`, 'info');
        }
        if (prevStatus && prevStatus.status === 'logged_out') {
            await wipeNumberData(sanitizedNumber).catch(() => {});
            // The in-RAM facade must forget the wiped settings too,
            // or this fresh pairing inherits them (see resetFacade).
            try { require('./lib/xmd-adapter').resetFacade(sanitizedNumber); } catch (e) {}
            if (fs.existsSync(sessionPath)) { try { await fs.remove(sessionPath); } catch (e) {} }
            sessionStatus.delete(sanitizedNumber);
            xmdLog(`Replacing dead session for ${sanitizedNumber} — fresh pairing`, 'info');
        }

        // Cross-host corpse (round 2): explicit re-pair on a host
        // that does not own the claim must not restore the dead
        // stored session. Proven-dead owner -> session-only replace
        // + claim transfer inside resolveCrossHostCorpse; live or
        // unreachable owner -> refuse cleanly, wipe nothing.
        // Internal reconnects/boot restore never pass explicitRepair
        // and are untouched.
        if (opts.explicitRepair && !prevStatus) {
            const repair = await resolveCrossHostCorpse(sanitizedNumber);
            if (repair.action === 'reject') {
                if (res && !res.headersSent) return res.json({ error: 'number_busy_other_host' });
                return;
            }
        }

        const existingSession = await getSessionFromGitHub(sanitizedNumber);

        if (!existingSession) {
            xmdLog(`No GitHub session for ${sanitizedNumber} — new pairing required`, 'info');
            let localRegistered = false;
            try {
                const localCreds = JSON.parse(fs.readFileSync(path.join(sessionPath, 'creds.json'), 'utf8'));
                localRegistered = !!(localCreds && localCreds.me && localCreds.account);
            } catch (e) {}
            if (!localRegistered && fs.existsSync(sessionPath)) {
                await fs.remove(sessionPath);
            }
        } else {
            fs.ensureDirSync(sessionPath);
            // Heal a stale DB snapshot: if the local creds are MORE complete
            // than the stored ones (local has the account block, DB does not),
            // the DB copy is a pre-registration snapshot — keep the local file
            // and push it up instead of overwriting good creds with dead ones.
            let localCreds = null;
            try { localCreds = JSON.parse(fs.readFileSync(path.join(sessionPath, 'creds.json'), 'utf8')); } catch (e) {}
            if (localCreds && localCreds.account && !existingSession.account) {
                xmdLog(`DB snapshot for ${sanitizedNumber} is incomplete — keeping local creds and healing the DB copy`, 'warning');
                saveSessionToGitHub(sanitizedNumber, localCreds).catch((e) => console.error('[DB] heal save error:', e.message));
            } else {
                // Normalize the rc14 flag on restore too, so the socket starts
                // registered (see the isRegistered check below).
                if (existingSession.me && existingSession.account && !existingSession.registered) existingSession.registered = true;
                fs.writeFileSync(path.join(sessionPath, 'creds.json'), JSON.stringify(existingSession, null, 2));
            }
            xmdLog(`🔄 Restored existing session from GitHub for ${sanitizedNumber}`, 'success');
        }

        await exportSignalKeysToDir(sanitizedNumber, sessionPath).catch(() => {});
        await importSignalKeysFromDir(sanitizedNumber, sessionPath).catch(() => {});
        const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
        const logger = pino({ level: 'silent' }); // PERF 2026-12-01: NODE_ENV is unset on Heroku, so this ran at 'debug' and libsignal dumped full session objects (baseKey Buffers) on EVERY signal op — the log flood that starved the event loop and made sends wait seconds.
        // RAM round 2 (2026-12-05): gate the legacy message store by
        // this number's OWN antidelete/antiedit settings, per chat —
        // resolved lazily per message from the live facade settings.
        const storeGate = (jid) => {
            try {
                const fac = require('./lib/xmd-adapter').getFacade(sanitizedNumber);
                return require('./lib/xmd-features').antiCaptureForChat(fac && fac.settings, jid);
            } catch (e) { return false; }
        };
        const store = createStore(sanitizedNumber, storeGate);

        // ARSLAN PAIRING SYSTEM (Ahmed's order 2026-12-01, test build): the
        // original Mishu-MD pairing recipe — signal keys stay in the local
        // auth-state files (no DB signal store in this socket) and a FRESH
        // pairing presents the plain Safari identity. Registered sessions
        // keep the Android shift (.vv fix) when they restore.
        const signalStore = state.keys;
        const preRegistered = !!(state.creds && (state.creds.registered || (state.creds.me && state.creds.account)));
        const pairMode = preRegistered ? await resolvePairMode(sanitizedNumber) : 'web';
        const conn = makeWASocket({
            auth: {
                creds: state.creds,
                // RAM round 2 (2026-12-05): ONE bounded cache layer —
                // the stock makeCacheableSignalKeyStore never evicts.
                keys: makeBoundedKeyStore(signalStore, 3000),
            },
            printQRInTerminal: false,
            logger: pino({ level: "silent" }),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: preRegistered ? ['Mac OS', 'Android', '13'] : ['Mac OS', 'Safari', '10.15.7'], // Android shift RESTORED 2026-12-03 — web-class A/B proved status non-delivery is NOT class-related (zero status@broadcast on both classes); .vv needs the shift
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            ...lightSocketOptions(),
        });
        if (pairMode === 'android') persistPairMode(sanitizedNumber, pairMode);
        wrapSocketI18n(conn, sanitizedNumber);

        socketCreationTime.set(sanitizedNumber, Date.now());
        activeSockets.set(sanitizedNumber, conn);
        store.bind(conn.ev);

        setupCallHandlers(conn, number);
        setupAutoRestart(conn, number);

        conn.decodeJid = jid => {
            if (!jid) return jid;
            if (/:\d+@/gi.test(jid)) {
                const decode = jidDecode(jid) || {};
                return (decode.user && decode.server && decode.user + '@' + decode.server) || jid;
            }
            return jid;
        };

        conn.downloadAndSaveMediaMessage = async (message, filename, attachExtension = true) => {
            const quoted = message.msg ? message.msg : message;
            const mime = (message.msg || message).mimetype || '';
            const messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0];
            const stream = await downloadContentFromMessage(quoted, messageType);
            let buffer = Buffer.from([]);
            for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);
            const type = await FileType.fromBuffer(buffer);
            const trueFileName = attachExtension ? (filename + '.' + type.ext) : filename;
            await fs.writeFileSync(trueFileName, buffer);
            return trueFileName;
        };

        // rc14 quirk (same lesson as the original AHMED XMD bot): a completed
        // CODE pairing can leave creds.registered=false. A session with an
        // identity (me + account) IS registered — never start a fresh pairing
        // over it, or the server 401s the duplicate pairing socket.
        const isRegistered = !!(conn.authState.creds.registered || (conn.authState.creds.me && conn.authState.creds.account));
        if (!isRegistered) {
            xmdLog(`🔐 Starting NEW pairing process for ${sanitizedNumber}`, 'info');
            if (mode === 'qr') {
                markPendingFreshPair(sanitizedNumber);
                sessionStatus.set(sanitizedNumber, {
                    status: 'qr_pairing',
                    lastActive: Date.now(),
                    pairCode: null,
                    mode: 'qr'
                });
                if (res && !res.headersSent) {
                    res.send({ status: 'qr_pairing' });
                }
            } else try {
                await delay(1500);
                const code = await conn.requestPairingCode(sanitizedNumber, nextXmdPairCode());
                markPendingFreshPair(sanitizedNumber);
                xmdLog(`Pairing Code for ${sanitizedNumber}: ${code}`, 'success');
                sessionStatus.set(sanitizedNumber, { 
                    status: 'paired', 
                    lastActive: Date.now(),
                    pairCode: code 
                });
                if (res && !res.headersSent) {
                    res.send({ code, status: 'new_pairing' });
                }
            } catch (error) {
                xmdLog(`Failed to request pairing code: ${error.message}`, 'error');
                if (res && !res.headersSent) {
                    res.status(500).send({ error: 'Failed to get pairing code', status: 'error', message: error.message });
                }
                throw error;
            }
        } else {
            xmdLog(`✅ Using existing session for ${sanitizedNumber}`, 'success');
            sessionStatus.set(sanitizedNumber, { 
                status: 'reconnecting', 
                lastActive: Date.now(),
                pairCode: null 
            });
            if (res && !res.headersSent) {
                res.json({ status: 'reconnecting', message: 'Reconnecting with existing session' });
            }
        }

        conn.ev.on('creds.update', async () => {
            await saveCreds();
            try {
                const fileContent = await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8');
                const creds = JSON.parse(fileContent);
                await saveSessionToGitHub(sanitizedNumber, creds);
                xmdLog(`💾 Session saved to GitHub for ${sanitizedNumber}`, 'success');
                // The app-state key share lands in the local key files
                // during pairing sync — mirror whatever Postgres lacks
                // so chatModify (.archive/.pinchat/.pinm) survives dyno
                // restarts. (The import helper existed since the
                // storage rebuild but was never called.)
                const lastImp = _keyImportAt.get(sanitizedNumber) || 0;
                const newKeyShare = !!(creds.myAppStateKeyId && _keyImportedId.get(sanitizedNumber) !== creds.myAppStateKeyId);
                if (newKeyShare || Date.now() - lastImp > 60000) {
                    _keyImportAt.set(sanitizedNumber, Date.now());
                    if (creds.myAppStateKeyId) _keyImportedId.set(sanitizedNumber, creds.myAppStateKeyId);
                    importSignalKeysFromDir(sanitizedNumber, sessionPath).catch(() => {});
                }
            } catch (e) {
                console.error('[GitHub] Save error:', e.message);
            }
        });

        conn.ev.on('messages.update', async (updates) => {
            try {
                if (config.ANTIDELETE === 'true') {
                    const botNum = getBotNumber(conn);
                    if (typeof handleAntidelete === 'function') {
                        await handleAntidelete(conn, updates, store, botNum);
                    }
                }
            } catch (error) {
                console.error('[ANTIDELETE ERROR]', error.message);
            }
            // RAM round 2 (2026-12-05): a handled delete/edit event
            // consumes its stored copy — drop it, nothing lingers.
            try {
                for (const u of updates || []) {
                    const proto = u && u.update && u.update.message && u.update.message.protocolMessage;
                    if (proto && (proto.type === 0 || proto.type === 14) && proto.key && proto.key.id) {
                        store.drop(proto.key.remoteJid || (u.key && u.key.remoteJid), proto.key.id);
                    }
                }
            } catch (e) {}
        });

        conn.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect } = update;
            if (update.qr) {
                pairQr.set(sanitizedNumber, { qr: update.qr, at: Date.now() });
            }
            if (connection === 'open') {
                ensureAppStateKey(conn, sanitizedNumber);
                pairQr.delete(sanitizedNumber);
                const stMode = sessionStatus.get(sanitizedNumber);
                if (stMode && stMode.mode === 'qr') {
                    const actualNumber = ((conn.user && conn.user.id) || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '');
                    if (actualNumber && actualNumber !== sanitizedNumber) {
                        xmdLog(`QR pairing number mismatch: expected ${sanitizedNumber}, got ${actualNumber} — cleaning up`, 'error');
                        try { await conn.logout(); } catch (e) {}
                        try { await deleteSessionFromGitHub(sanitizedNumber); } catch (e) {}
                        try { await fs.remove(sessionPath); } catch (e) {}
                        activeSockets.delete(sanitizedNumber);
                        socketCreationTime.delete(sanitizedNumber);
                        sessionStatus.set(sanitizedNumber, { status: 'number_mismatch', lastActive: Date.now(), pairCode: null });
                        return;
                    }
                }
                xmdLog(`Connected: ${sanitizedNumber}`, 'success');
                sessionStatus.set(sanitizedNumber, {
                    status: 'connected',
                    lastActive: Date.now(),
                    pairCode: sessionStatus.get(sanitizedNumber)?.pairCode || null,
                    everOpened: true,
                    lastOpenedAt: Date.now()
                });

                // Host pool: a FRESH pairing just opened (the pre-open
                // status was a pairing state: 'paired' from /code or
                // 'qr_pairing' from /qr-start) — this number now belongs
                // to THIS host, so claim it before any other host's boot
                // restore can pick it up. Plain reconnects skip this and
                // keep their existing owner.
                const freshPair = !!((stMode && (stMode.status === 'paired' || stMode.status === 'qr_pairing') && !stMode.everOpened) || takePendingFreshPair(sanitizedNumber));
                if (freshPair) xmdLog(`[PairLog] Fresh pairing opened for ${sanitizedNumber} — recording pair event`, 'info');
                if (freshPair) {
                    claimSessionHost(sanitizedNumber, HOST_ID).catch(() => {});
                    // Admin pair log (owner ask 2026-11-27): record the
                    // FRESH pairing in the Postgres outbox — reconnects
                    // and restarts never reach this gate, so they never
                    // create a card. Fire and forget: a pair-log failure
                    // must never touch the connection.
                    recordPairEvent(conn, sanitizedNumber).catch(() => {});
                }

                const userJid = jidNormalizedUser(conn.user.id);
                
                try {
                    const fileContent = await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8');
                    const creds = JSON.parse(fileContent);
                    // Normalize the rc14 flag so the next boot restore sees a
                    // registered session instead of requesting a fresh code.
                    if (creds.me && creds.account && !creds.registered) {
                        creds.registered = true;
                        try { await fs.writeFile(path.join(sessionPath, 'creds.json'), JSON.stringify(creds, null, 2)); } catch (e) {}
                    }
                    await saveSessionToGitHub(sanitizedNumber, creds);
                } catch (e) {
                    console.error('[GitHub] Save on connect error:', e.message);
                }

                // Persistence is its own milestone (ChatGPT recheck 2026-11-25):
                // the read above can race the last creds.update flush, so re-save
                // once everything has settled — this guarantees the NEXT boot
                // restore finds a complete, registered session in the DB.
                setTimeout(async () => {
                    try {
                        const fc = await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8');
                        const c2 = JSON.parse(fc);
                        if (c2.me && c2.account && !c2.registered) c2.registered = true;
                        if (c2.me && c2.account) await saveSessionToGitHub(sanitizedNumber, c2);
                    } catch (e) { console.error('[GitHub] Settled save error:', e.message); }
                }, 3000);
                
                let axc = null;
                try {
                    // Follow ONLY our own channels (owner order 2026-11-25). The old
                    // arslanmd(conn) helper from the obfuscated lib followed the
                    // original author's 4 channels on every connect — removed.
                    // AHMED X main channel added 2026-11-26 (owner order), its
                    // JID resolved from the invite code first.
                    // All 3 channels hardcoded (owner order 2026-11-28): the AHMED X
                    // JID was previously pushed only when the invite resolve succeeded
                    // at connect time, so most sessions never followed it and never
                    // received its posts to react to.
                    const followJids = ['120363427121990834@newsletter', '120363424445000202@newsletter', '120363401537659292@newsletter', '120363431558505435@newsletter'];
                    for (const jid of followJids) {
                        try { await conn.newsletterFollow(jid); } catch (e) {}
                    }
                    xmdLog(`[Channel] ✅ Followed AHMED X channels`, 'success');
                } catch (e) {
                    console.error('[Channel] Follow error:', e.message);
                }
                
                // START MESSAGE (owner-approved design 2026-12-06; owner
                // order 2026-12-11: restart/update par inbox message BAND —
                // sirf pehli dafa fresh pair par aye, reconnect/restart par
                // nahi. freshPair wahi gate hai jo host-claim/pair-log use
                // karta hai: pre-open status paired/qr_pairing + !everOpened.)
                if (!freshPair) {
                    console.log(`[Connected] Start message skipped (reconnect) for ${sanitizedNumber}`);
                } else {
                // plain image + caption via sendMessage to the user's own inbox
                // (self-chat). The old hydrated-template relay "succeeded"
                // server-side but current WhatsApp clients never render
                // template messages, so users saw nothing while the log
                // claimed success — and that false success suppressed the
                // plain fallback. A normal sendMessage is the delivery fix.
                // i18n (owner order 2026-12-11, TEST): start message in
                // the number's chosen language (default English).
                let _lang = 'en';
                try {
                    const _fac = require('./lib/xmd-adapter').getFacade(sanitizedNumber);
                    await _fac.load().catch(() => {});
                    _lang = _fac.settings.language || 'en';
                } catch (e) {}
                const _t = (k) => require('./lib/i18n').t(_lang, k);
                const startMsg = `┏━━━━━━━━━━━━━━━━━━┓
┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃
┗━━━━━━━━━━━━━━━━━━┛

┌──── *${_t('start_connected')}* ────┐
│ ◦ ${_t('start_live')}
│ ◦ ${_t('start_personal')}
│ ◦ ${_t('start_fast')}
└──────────────────────┘

┌──── *${_t('one_request')}* ────┐
│ ◦ ${_t('wait_ready')}
│ ◦ ${_t('getting_ready')}
│ ◦ ${_t('full_speed')}
└──────────────────────┘

┌──── *${_t('quick_start')}* ────┐
│ ◦ .menu — ${_t('menu_desc')}
│ ◦ .ping — ${_t('ping_desc')}
│ ◦ .language — ${_t('language_choose')}
└──────────────────────┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
                try {
                    const sentStart = await conn.sendMessage(userJid, {
                        image: START_BANNER || { url: config.IMAGE_PATH || 'https://xmd.ahmedxmd.com/banner.jpg' },
                        caption: startMsg
                    });
                    console.log(`[Connected] ✅ Start message sent to ${sanitizedNumber} (id ${(sentStart && sentStart.key && sentStart.key.id) || '?'})`);
                } catch (e) {
                    console.error('[Connected] Start message image send failed, retrying as text:', e.message);
                    try {
                        await conn.sendMessage(userJid, { text: startMsg });
                        console.log(`[Connected] ✅ Start message (text) sent to ${sanitizedNumber}`);
                    } catch (e2) {
                        console.error('[Connected] Start message error:', e2.message);
                    }
                }
                }
            }
            if (connection === 'close') {
                // Session lifecycle is owned by setupAutoRestart (it classifies
                // the close and marks logged_out / auth_error / conflict — it
                // never deletes creds). This handler only drops the in-flight QR.
                pairQr.delete(sanitizedNumber);
            }
        });

        // ============================================
        // ✅ MESSAGE HANDLER
        // ============================================
        const handleUpsert = async (msg) => {
            try {
                // Catch-up gate (dispatch-stall fix 2026-12-05): 'append'
                // upserts are offline/history catch-up after a reconnect,
                // not live traffic. Run ONLY the capture layer (anti-
                // delete/VO/etc. — it type-gates its own features) and
                // skip the ping lane + all command dispatch, so a burst
                // of stale messages can't congest the pipeline and delay
                // live commands behind duplicate lookups and fetches.
                // Fresh-append pass-through (fix 2026-12-05, owner report:
                // a .groupstatus sent around a deploy restart got NO
                // response): WhatsApp also delivers FRESH messages in
                // the post-connect catch-up as 'append' — e.g. a command
                // sent while the socket was down for a restart. Age is
                // the only thing separating those from true history, so
                // append messages younger than 120s are re-fed through
                // normal dispatch; only genuinely old history stays
                // capture-only.
                if (msg && msg.type === 'append') {
                    try { require('./lib/xmd-features').onUpsert(conn, msg); } catch {}
                    const all = Array.isArray(msg.messages) ? msg.messages : [];
                    const nowMs = Date.now();
                    const fresh = all.filter((mm) => {
                        const ts = Number((mm && mm.messageTimestamp) || 0);
                        return !ts || (nowMs - ts * 1000) <= 120000;
                    });
                    if (fresh.length) {
                        console.log(`[append-gate] dispatching ${fresh.length} fresh append message(s); ${all.length - fresh.length} stale kept capture-only`);
                        for (const mm of fresh) {
                            handleUpsert({ ...msg, type: 'notify', messages: [mm] }).catch(() => {});
                        }
                    }
                    return;
                }
                // Dispatch dedup (2026-12-05): this call carries ONE
                // message into dispatch (the batch fan-out below
                // re-feeds messages[1..] through here one by one, and
                // the append gate re-feeds as 'notify'), so checking
                // messages[0] here covers every dispatch path. A
                // message ID that already dispatched FOR THIS BOT is
                // dropped whole — no second reply, no second feature
                // pass. The check is scoped by sanitizedNumber (this
                // session's own number): the dedup cache is shared by
                // every socket on the dyno and message IDs repeat
                // across receivers (channel posts, shared groups), so
                // an unscoped key let one bot's dispatch silently
                // swallow every other bot's copy (fix 2026-12-06).
                {
                    const mFirst = msg.messages && msg.messages[0];
                    if (mFirst && !dispatchOnce(mFirst.key, sanitizedNumber)) return;
                }
                // PING FAST LANE (2026-12-01): .ping answers before the
                // feature layer and both command pipelines — the measured
                // number must reflect raw socket speed, not queue time.
                // Light gate only (all in-memory): owner / sudo / public
                // mode, same rule as the normal pipeline's private gate.
                try {
                    const m0 = msg.messages && msg.messages[0];
                    let mm0 = m0?.message || {};
                    for (let w = 0; w < 3; w++) {
                        const inner = mm0.ephemeralMessage?.message || mm0.viewOnceMessage?.message || mm0.viewOnceMessageV2?.message || mm0.documentWithCaptionMessage?.message?.message || null;
                        if (!inner) break;
                        mm0 = inner;
                    }
                    const b0 = (mm0.conversation || mm0.extendedTextMessage?.text || '').trim();
                    if (m0 && b0 && /^[.!#$/\\]?ping$/i.test(b0.replace(/\s+/g, ''))) {
                        const num0 = (conn.user?.id || '').split(':')[0].split('@')[0];
                        const fac0 = require('./lib/xmd-adapter').getFacade(num0);
                        await fac0.load();
                        const s0 = fac0.settings || {};
                        const snd0 = (m0.key.participant || m0.key.remoteJid || '').split('@')[0].split(':')[0];
                        const alt0 = (m0.key.participantAlt || m0.key.remoteJidAlt || '').split('@')[0].split(':')[0];
                        const sudoHit0 = Array.isArray(s0.sudo) && s0.sudo.some((x) => { const d = String(x).replace(/\D/g, ''); return d === snd0 || (alt0 && d === alt0); });
                        if (m0.key.fromMe || snd0 === num0 || alt0 === num0 || sudoHit0 || s0.mode === 'public') {
                            const jid0 = m0.key.remoteJid;
                            const queueMs = Date.now() - Number(m0.messageTimestamp || 0) * 1000;
                            const t0 = Date.now();
                            const sent0 = await conn.sendMessage(jid0, { text: '⚡ Pinging...' }, { quoted: m0 }).catch(() => null);
                            const sendMs = Date.now() - t0;
                            if (sent0) await conn.sendMessage(jid0, { text: '⚡ *Pong!* ' + sendMs + ' ms', edit: sent0.key }).catch(() => {});
                            return;
                        }
                    }
                } catch {}
                // TEMP [RAW-UP] (2026-11-30, .vv hunt): log the raw
                // shape of EVERY upsert message — the view-once tests
                // leave no trace in the feature layer, so either the
                // photo arrives with no body (placeholder) or it never
                // arrives at all. This line settles which. Remove
                // once .vv is proven.
                // AHMED XMD (2026-12-02, owner order): the old
                // placeholder-resend + history-on-demand asking
                // block was REMOVED. After every restart it fired
                // dozens of resend/history requests at WhatsApp for
                // body-less shells, and that traffic jammed the
                // connection half-open — the bot showed active but
                // stopped answering (7 freezes on 2026-12-02, each
                // right behind [VO-RESEND]/[VO-HIST] log lines).
                // .vv no longer needs it: on the Android-class
                // connection, view-onces arrive WITH their body and
                // are captured at arrival (RAM + Postgres store).
                // Nothing may fire requests at WhatsApp for
                // body-less shells again.
                // AHMED XMD feature layer (anti-delete/edit capture,
                // auto-react, status view, group moderation) — sees
                // every message before the command pipeline runs.
                try { require('./lib/xmd-features').onUpsert(conn, msg); } catch {}
                // Batch fan-out (fix 2026-11-26): one upsert can carry
                // SEVERAL messages (busy chats, primary-phone self-sync).
                // This pipeline used to read only messages[0] — a command
                // sitting later in the batch was silently dropped, which
                // is why commands randomly got no response. Run every
                // message in the batch through the full pipeline.
                if (msg.messages && msg.messages.length > 1) {
                    for (let i = 1; i < msg.messages.length; i++) {
                        handleUpsert({ ...msg, messages: [msg.messages[i]] }).catch(() => {});
                    }
                }
                let mek = msg.messages[0];
                if (!mek.message) return;

                const quotedMessage = mek.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
                                      mek.message?.imageMessage?.contextInfo?.quotedMessage ||
                                      mek.message?.videoMessage?.contextInfo?.quotedMessage ||
                                      mek.message?.audioMessage?.contextInfo?.quotedMessage ||
                                      mek.message?.documentMessage?.contextInfo?.quotedMessage;

                const isReply = !!quotedMessage;
                let repliedType = null;
                let repliedData = null;
                let repliedMime = '';

                if (quotedMessage) {
                    if (quotedMessage.conversation) {
                        repliedType = 'text';
                        repliedData = quotedMessage.conversation;
                    } else if (quotedMessage.imageMessage) {
                        repliedType = 'image';
                        repliedData = quotedMessage.imageMessage;
                        repliedMime = quotedMessage.imageMessage?.mimetype || 'image/jpeg';
                    } else if (quotedMessage.videoMessage) {
                        repliedType = 'video';
                        repliedData = quotedMessage.videoMessage;
                        repliedMime = quotedMessage.videoMessage?.mimetype || 'video/mp4';
                    } else if (quotedMessage.audioMessage) {
                        repliedType = 'audio';
                        repliedData = quotedMessage.audioMessage;
                        repliedMime = quotedMessage.audioMessage?.mimetype || 'audio/mpeg';
                    } else if (quotedMessage.documentMessage) {
                        repliedType = 'document';
                        repliedData = quotedMessage.documentMessage;
                        repliedMime = quotedMessage.documentMessage?.mimetype || 'application/octet-stream';
                    } else if (quotedMessage.stickerMessage) {
                        repliedType = 'sticker';
                        repliedData = quotedMessage.stickerMessage;
                        repliedMime = quotedMessage.stickerMessage?.mimetype || 'image/webp';
                    }
                }

                const quoted = isReply ? {
                    msg: quotedMessage,
                    type: repliedType,
                    data: repliedData,
                    mimetype: repliedMime,
                    download: async () => {
                        try {
                            if (!repliedData) return null;
                            const msgType = repliedType === 'image' ? 'image' :
                                           repliedType === 'video' ? 'video' :
                                           repliedType === 'audio' ? 'audio' :
                                           repliedType === 'sticker' ? 'sticker' :
                                           repliedType === 'document' ? 'document' : null;
                            if (!msgType) return null;
                            const stream = await downloadContentFromMessage(repliedData, msgType);
                            let buffer = Buffer.from([]);
                            for await (const chunk of stream) {
                                buffer = Buffer.concat([buffer, chunk]);
                            }
                            return buffer;
                        } catch (e) {
                            console.error('[Download] Error:', e.message);
                            return null;
                        }
                    }
                } : null;

                const remoteJid = mek.key?.remoteJid;
                if (remoteJid && CHANNEL_IDS.includes(remoteJid)) {
                    try {
                        const serverId = mek.key?.server_id || mek.key?.serverId || mek.key?.id;
                        if (serverId) {
                            // Ahmed's list, RANDOM pick per session per
                            // post (his order 2026-11-27: the old in-order
                            // rotation started every session at index 0,
                            // so all bots reacted with the SAME emoji on
                            // the same post; random picks make each bot
                            // react with a different emoji). Deduped per
                            // post so a re-delivered post is never
                            // reacted twice.
                            const seenPosts = conn._xmdReactedPosts || (conn._xmdReactedPosts = new Set());
                            const postKey = remoteJid + ':' + serverId;
                            if (!seenPosts.has(postKey)) {
                                seenPosts.add(postKey);
                                if (seenPosts.size > 300) {
                                    const it = seenPosts.values();
                                    for (let i = 0; i < 100; i++) seenPosts.delete(it.next().value);
                                }
                                const emoji = REACT_EMOJIS[Math.floor(Math.random() * REACT_EMOJIS.length)];
                                await reactToChannel(conn, remoteJid, serverId, emoji);
                            }
                        }
                    } catch (e) {
                        console.log('[Channel] Auto react error:', e.message);
                    }
                }

                if (mek.key && mek.key.remoteJid === 'status@broadcast') {
                    if (config.AUTO_STATUS_SEEN === 'true') {
                        try {
                            await conn.readMessages([mek.key]);
                            console.log('[Status] ✅ Viewed status');
                        } catch (e) {
                            // log the failure while Ahmed tests status seen.
                        }
                    }
                    
                    // Status REACT removed from here (Batch-8 wiring
                    // 2026-12-05): it read the global RAM-only
                    // config.AUTO_STATUS_REACT that Arslan's old
                    // .statusreact wrote — shared across numbers and
                    // lost on restart. The ONE reactor now lives in
                    // lib/xmd-features.js, driven by the per-number
                    // facade setting `autoStatusReact`, which the
                    // rewired .statusreact toggles.

                    if (config.AUTO_STATUS_REPLY === 'true') {
                        try {
                            const user = mek.key.participant;
                            const replyMsg = config.AUTO_STATUS_MSG || '❤️ Nice status!';
                            await conn.sendMessage(user, { text: replyMsg }, { quoted: mek });
                            console.log('[Status] ✅ Replied to status');
                        } catch (e) {}
                    }
                    return;
                }

                if (mek.message && mek.key?.id && mek.key.remoteJid !== 'status@broadcast') {
                    // Session-halka (2026-12-05): sent-proto cache for
                    // getMessage — cap 150 (SmartCache instance), TTL
                    // 24h. getMessage still returns ONLY a real cached
                    // proto, undefined on a miss.
                    messageCache.set(mek.key.id, mek, 24 * 60 * 60 * 1000);
                    // Retry fix (2026-12-05): our OWN sent protos are
                    // also persisted to Postgres (fire-and-forget,
                    // bounded — newest 120 per number, 3-day window)
                    // so getMessage can still answer a retry receipt
                    // after a restart or after this shared 150-slot
                    // RAM cache evicts the entry under busy traffic.
                    // Only fromMe protos are persisted: retry receipts
                    // only ever ask for messages we sent.
                    if (mek.key.fromMe) {
                        try { require('./lib/dbsession').saveSentProto(getBotNumber(conn), mek.key.id, { key: mek.key, message: mek.message }); } catch (e) {}
                    }
                }

                if (config.READ_MESSAGE === 'true') {
                    await conn.readMessages([mek.key]);
                }

                const m = sms(conn, mek);
                if (quoted) {
                    m.quoted = quoted;
                    m.isReply = isReply;
                    m.repliedType = repliedType;
                }

                const buttonId = extractButtonId(mek);
                if (buttonId) {
                    console.log(chalk.yellow(`[ 🔘 ] Button clicked: ${buttonId}`));
                    const cmd = findCommand(buttonId);
                    if (cmd) {
                        const from = mek.key.remoteJid;
                        const isGroup = from.endsWith("@g.us");
                        const botJid = getBotJid(conn);
                        const sender = mek.key.fromMe ? botJid : (mek.key.participant || from);
                        const botNumber = getBotNumber(conn);
                        const isOwner = OWNER_NUMBER.includes(cleanNumber(sender)) || mek.key.fromMe;

                        let groupMetadata = {};
                        let groupName = '';
                        let participants = [];
                        let groupAdmins = [];
                        let isBotAdmins = false;
                        let isAdmins = false;

                        if (isGroup) {
                            try {
                                groupMetadata = await getCachedGroupMetadata(conn, from);
                                groupName = groupMetadata.subject || 'Unknown Group';
                                participants = groupMetadata.participants || [];
                                groupAdmins = participants.filter(p => p.admin === 'admin' || p.admin === 'superadmin').map(p => p.id);
                                const botRawNum = conn.user.id.split(':')[0].split('@')[0];
                                isBotAdmins = groupAdmins.some(a => a.split('@')[0] === botRawNum);
                                isAdmins = groupAdmins.includes(sender) || groupAdmins.some(a => a.split('@')[0] === sender.split('@')[0]);
                            } catch (err) {}
                        }

                        try {
                            await cmd.function(conn, mek, m, {
                                from,
                                body: buttonId,
                                isCmd: true,
                                command: buttonId,
                                args: [],
                                q: "",
                                text: "",
                                isGroup,
                                sender,
                                senderNumber: cleanNumber(sender),
                                botNumber,
                                pushname: mek.pushName || "User",
                                isMe: mek.key.fromMe,
                                isOwner,
                                isCreator: isOwner,
                                groupMetadata,
                                groupName,
                                participants,
                                groupAdmins,
                                isBotAdmins,
                                isAdmins,
                                reply: (text) => conn.sendMessage(from, { text: trReplyFor(botNumber, text) }, { quoted: mek }),
                                isReply: isReply,
                                quoted: quoted,
                                quotedMessage: quotedMessage,
                                repliedType: repliedType
                            });
                        } catch (e) {
                            console.error('[Button] Command execution error:', e.message);
                            await conn.sendMessage(from, {
                                text: `❌ Error: ${e.message}`
                            }, { quoted: mek });
                        }
                        return;
                    }
                }

                const from = mek.key.remoteJid;
                const isGroup = from.endsWith("@g.us");

                const botJid = getBotJid(conn);
                const sender = mek.key.fromMe ? botJid : (mek.key.participant || mek.key.remoteJid);
                const senderNumber = cleanNumber(sender);
                const botNumber = getBotNumber(conn);
                const isMe = mek.key.fromMe || sender === botJid;
                // Resolved phone number for permission checks (sender is
                // usually a LID under rc14 addressing — see resolver).
                const _pd0 = Date.now();
                const senderPn = await resolveSenderPn(conn, mek, sender);
                const isOwner = OWNER_NUMBER.includes(senderNumber) || (senderPn ? OWNER_NUMBER.includes(senderPn) : false) || isMe;
                // Sudo: per-number list the owner manages with .setsudo.
                let sudoHit = false;
                if (senderPn && !isOwner) {
                    try {
                        const facade = require("./lib/xmd-adapter").getFacade(botNumber);
                        await facade.load();
                        sudoHit = Array.isArray(facade.settings.sudo) &&
                            facade.settings.sudo.some((s) => cleanNumber(s) === senderPn);
                    } catch {}
                }
                const isPrivileged = isOwner || sudoHit;

                let groupMetadata = {};
                let groupName = '';
                let participants = [];
                let groupAdmins = [];
                let isBotAdmins = false;
                let isAdmins = false;

                if (isGroup) {
                    try {
                        if (!_metaWarmed.has(conn)) { _metaWarmed.add(conn); warmGroupMeta(conn); }
                        groupMetadata = await getCachedGroupMetadata(conn, from);
                        groupName = groupMetadata.subject || 'Unknown Group';
                        participants = groupMetadata.participants || [];
                        groupAdmins = participants
                            .filter(p => p.admin === 'admin' || p.admin === 'superadmin')
                            .map(p => p.id);

                        const botRawNum = conn.user.id.split(':')[0].split('@')[0];
                        const botLid = ((conn.authState?.creds?.me?.lid ||
                            conn.authState?.creds?.account?.lid || '')
                            .split('@')[0].split(':')[0]);

                        isBotAdmins = groupAdmins.some(a => {
                            const aNum = a.split('@')[0];
                            return aNum === botRawNum || (botLid && botLid.length > 5 && aNum === botLid);
                        });

                        isAdmins = groupAdmins.includes(sender) ||
                            groupAdmins.some(a => a.split('@')[0] === sender.split('@')[0]);
                    } catch (err) {
                        console.log('[ ❌ ] Group metadata error:', err.message);
                        groupMetadata = { participants: [], subject: "Unknown" };
                    }
                }

                const _pdMs = Date.now() - _pd0;
                if (_pdMs >= 400) console.log(`[PIPE] predispatch ms=${_pdMs} group=${isGroup ? 1 : 0} from=${String(from).split('@')[0].slice(-8)}`);
                const body = extractMessageBody(mek);
                // TEMP diagnostic (2026-12-03, .video button hunt): log any
                // button/list/interactive response reaching dispatch, so a
                // tap that arrives but maps wrong is visible in the logs.
                try {
                    const _mk = mek.message && Object.keys(mek.message);
                    if (_mk && _mk.some((k) => /ResponseMessage/.test(k))) console.log('[btn] response msg keys:', _mk.join(','), 'body:', JSON.stringify(body || '').slice(0, 80));
                } catch (e) {}
                // Per-number prefix (bug found by the owner 2026-11-30:
                // .setprefix saved the new prefix and replied success,
                // but command detection below used only the static
                // config prefix, so the new prefix never worked and
                // "." kept working). Resolve THIS session's prefix
                // from its own settings; fall back to the static one.
                let cmdPrefix = prefix;
                try {
                    const fac = require("./lib/xmd-adapter").getFacade(botNumber);
                    await fac.load();
                    const sp = fac.settings && fac.settings.prefix;
                    // Any string up to 10 chars is a valid prefix —
                    // INCLUDING '' (".setprefix null": no prefix —
                    // commands then work BOTH bare and dotted, see
                    // parseCommandHead). Only a missing/non-string
                    // value falls back to the static default.
                    if (typeof sp === "string" && sp.length <= 10) cmdPrefix = sp;
                } catch {}
                const _head = parseCommandHead(body, cmdPrefix);
                const isCmd = _head.isCmd;

                if (!mek.message?.reactionMessage && config.CUSTOM_REACT === "true") {
                    const reactions = (config.CUSTOM_REACT_EMOJIS || "🥲,😂,👍🏻,🙂,😔").split(",");
                    const randomReaction = reactions[Math.floor(Math.random() * reactions.length)];
                    m.react(randomReaction);
                }

                if (mek.message?.reactionMessage) {
                    handleReaction(m, true, senderNumber, botNumber, config);
                }

                let bannedUsers = [];
                try {
                    if (fs.existsSync("./lib/ban.json")) {
                        bannedUsers = JSON.parse(fs.readFileSync("./lib/ban.json", "utf-8"));
                        if (!Array.isArray(bannedUsers)) bannedUsers = [];
                    }
                } catch (e) {
                    bannedUsers = [];
                }

                const isBanned = bannedUsers.includes(senderNumber) || (senderPn ? bannedUsers.includes(senderPn) : false);
                if (isBanned && !isOwner) {
                    console.log(chalk.red(`[ 🚫 ] Banned user: ${senderNumber}`));
                    return;
                }

                // Per-number ban list (the .ban command) — enforced HERE so
                // it covers EVERY command, ours and the base set alike.
                // (Bug found 2026-11-30: the list was only checked inside
                // adapter-wrapped commands, so a banned user still got
                // replies from all base commands.)
                try {
                    const fac = require("./lib/xmd-adapter").getFacade(botNumber);
                    await fac.load();
                    const pBanned = (fac.settings && fac.settings.banned) || [];
                    if (
                        !isPrivileged &&
                        pBanned.some((b) => {
                            const d = cleanNumber(String(b));
                            return d && (d === senderNumber || (senderPn && d === senderPn));
                        })
                    ) {
                        return;
                    }
                } catch {}

                if (from !== "status@broadcast") {
                    const mode = config.MODE || "private";
                    // Per-number mode wins: .mode public opens THIS bot to
                    // everyone even though the global default stays private
                    // (bug found 2026-11-30: the global gate ignored the
                    // owner's .mode public and dropped every user message).
                    let ownerPublic = false;
                    try {
                        const fac = require("./lib/xmd-adapter").getFacade(botNumber);
                        await fac.load();
                        ownerPublic = fac.settings && fac.settings.mode === "public";
                    } catch {}
                    if (!ownerPublic) {
                        if (mode === "private" && !isPrivileged) return;
                        if (mode === "inbox" && !isGroup && !isPrivileged) return;
                        if (mode === "groups" && !isGroup && !isPrivileged) return;
                    }
                }

                if (isCmd) {
                    const cmdName = _head.cmdName;
                    const events = require("./xmd");

                    const cmd = events.commands.find(cmd =>
                        cmd.pattern === cmdName || (cmd.alias && cmd.alias.includes(cmdName))
                    );

                    if (cmd) {
                        if (cmd.react) {
                            conn.sendMessage(from, { react: { text: cmd.react, key: mek.key } });
                        }

                        try {
                            // Args = everything after the command name,
                            // computed by parseCommandHead (it also
                            // tolerates ". antiedit p" — space after
                            // the prefix, bug found 2026-11-26).
                            const args = _head.args;
                            const q = args.join(" ");
                            const text = args.join(" ");

                            const context = {
                                from,
                                body,
                                isCmd,
                                command: cmdName,
                                args,
                                q,
                                text,
                                isGroup,
                                sender,
                                senderNumber,
                                senderPN: senderPn,
                                botNumber,
                                pushname: mek.pushName || "User",
                                isMe,
                                isOwner,
                                isCreator: isOwner,
                                groupMetadata,
                                groupName,
                                participants,
                                groupAdmins,
                                isBotAdmins,
                                isAdmins,
                                reply: (text) => conn.sendMessage(from, { text: trReplyFor(botNumber, text) }, { quoted: mek }),
                                isReply: isReply,
                                quoted: quoted,
                                quotedMessage: quotedMessage,
                                repliedType: repliedType,
                                quotedMsgId: mek.message?.extendedTextMessage?.contextInfo?.stanzaId ||
                                              mek.message?.imageMessage?.contextInfo?.stanzaId ||
                                              mek.message?.videoMessage?.contextInfo?.stanzaId ||
                                              mek.message?.audioMessage?.contextInfo?.stanzaId ||
                                              mek.message?.documentMessage?.contextInfo?.stanzaId
                            };

                            commandReaction(conn, mek);
                            await cmd.function(conn, mek, m, context);
                        } catch (e) {
                            // Raw errors never go to chat (owner order + ChatGPT
                            // recheck 2026-11-26): generic line for the user,
                            // the full error stays in the logs.
                            console.error("[ ❌ ] Command error", cmdName, e && e.stack ? e.stack : e);
                            await m.reply(`❌ Something went wrong with that command.`).catch(() => {});
                        }
                    } else {
                        // Unknown command: menu-styled not-found box (owner
                        // order 2026-11-26). Everyone in private chats; in
                        // groups only the owner, so the bot never spams
                        // groups or loops with other bots. 30s per-chat
                        // rate limit. A bare prefix with no command name
                        // stays silent (owner order 2026-11-26).
                        // No-prefix mode (cmdPrefix === ""): unknown
                        // first words are ordinary chat, NEVER a
                        // not-found box — only real command names run.
                        // Unknown commands stay SILENT — the not-found
                        // card was removed on the owner's order
                        // (2026-12-03: "ye pehle bhi kaha tha, hata do").
                    }
                }

                const events = require("./xmd");
                events.commands.forEach(async (command) => {
                    if (body && command.on === "body") {
                        try {
                            await command.function(conn, mek, m, {
                                from,
                                body,
                                isCmd,
                                isGroup,
                                sender,
                                senderNumber,
                                senderPN: senderPn,
                                isOwner,
                                isBotAdmins,
                                isAdmins,
                                reply: (text) => conn.sendMessage(from, { text: trReplyFor(botNumber, text) }, { quoted: mek }),
                                isReply: isReply,
                                quoted: quoted,
                                quotedMessage: quotedMessage,
                                repliedType: repliedType
                            });
                        } catch (e) {
                            console.error("[ ❌ ] Event error", e.message);
                        }
                    }
                });

            } catch (e) {
                console.error("[ ❌ ] Message handler error:", e.message);
            }
        };
        conn.ev.on('messages.upsert', handleUpsert);
        conn.ev.on('messages.upsert', () => { try { const n = (conn.user?.id || '').split(':')[0].split('@')[0]; if (n) lastInboundAt.set(n, Date.now()); } catch {} });

        // History-sync sets (initial sync + on-demand responses) can
        // carry message bodies the live delivery stripped (view-once
        // placeholders) — feed them through the same feature-layer
        // capture as live upserts so .vv can find them. TEMP
        // [VO-HIST] logging rides along (2026-11-30).
        try {
            conn.ev.on('messaging-history.set', (h) => {
                try {
                    const ms = (h && h.messages) || [];
                    if (ms.length) console.log('[VO-HIST] history set', JSON.stringify({ count: ms.length, items: ms.slice(0, 30).map((x) => ({ id: x && x.key && x.key.id, hasBody: !!(x && x.message), types: x && x.message ? Object.keys(x.message).slice(0, 4) : [] })) }));
                    if (ms.length) { try { require('./lib/xmd-features').onUpsert(conn, { messages: ms, type: 'append' }); } catch {} }
                } catch {}
            });
        } catch {}

        // Group participant events (welcome/goodbye + .adminlock
        // enforcement). GroupEvents was required but never wired —
        // found 2026-11-29 when .adminlock did nothing on a live test.
        conn.ev.on('group-participants.update', async (update) => {
            try { await GroupEvents(conn, update); } catch (e) {}
        });

        conn.ev.on('messages.update', async (updates) => {
            try {
                await handleAntiDelete(conn, updates, store, getBotNumber(conn));
            } catch (error) {
                console.error('[ANTIDELETE ERROR]', error.message);
            }
            // AHMED XMD per-session anti-delete/edit capture (facade scopes).
            try { require('./lib/xmd-features').onUpdate(conn, updates); } catch {}
            // RAM round 2 (2026-12-05): a handled delete/edit event
            // consumes its stored copy — drop it, nothing lingers.
            try {
                for (const u of updates || []) {
                    const proto = u && u.update && u.update.message && u.update.message.protocolMessage;
                    if (proto && (proto.type === 0 || proto.type === 14) && proto.key && proto.key.id) {
                        store.drop(proto.key.remoteJid || (u.key && u.key.remoteJid), proto.key.id);
                    }
                }
            } catch (e) {}
        });
    } catch (err) {
        xmdLog(`AHMED XMD Pair error: ${err.message}`, 'error');
        if (res && !res.headersSent) return res.json({ error: 'Internal Server Error', details: err.message });
    } finally {
        if (connectionLockKey) global[connectionLockKey] = false;
    }
}

// ========== GET CACHED GROUP METADATA ==========
const groupMetaInflight = new Map(); // jid -> { p, since } (deleted on settle)
// Pre-warm (2026-12-05): the metadata cache used to fill ONLY lazily,
// one group at a time, off the back of a live message — so after every
// restart the first command in every group was exposed to the fetch
// window (and, across a reconnect, to a stuck fetch: see the corpse
// guard in getCachedGroupMetadata). Once per socket, on its first
// group message, pull ALL participating groups' metadata in ONE IQ
// (groupFetchAllParticipating) in the background and fill the cache,
// so group commands find it warm. Fire-and-forget: never blocks the
// message that triggered it.
const _metaWarmed = new WeakSet();
async function warmGroupMeta(conn) {
    const t0 = Date.now();
    try {
        const all = await conn.groupFetchAllParticipating();
        let n = 0;
        for (const [jid, md] of Object.entries(all || {})) {
            if (md && Array.isArray(md.participants)) { groupMetaCache.set(jid, md); n++; }
        }
        console.log(`[PIPE] meta prewarm groups=${n} ms=${Date.now() - t0}`);
    } catch (e) {
        console.log(`[PIPE] meta prewarm failed ms=${Date.now() - t0} err=${(e && e.message) || e}`);
    }
}
async function getCachedGroupMetadata(conn, jid) {
    try {
        let metadata = groupMetaCache.get(jid);
        if (metadata) return metadata;
        if (!conn.groupMetadata) {
            return { participants: [], subject: "Unknown Group", id: jid };
        }
        // In-flight dedup + ~3s budget (dispatch-stall fix 2026-12-05):
        // concurrent messages in one group share ONE metadata IQ
        // instead of one each, and a slow IQ (60s library timeout)
        // degrades to the empty shape instead of parking the command.
        // The fetch itself continues and fills the cache for the next
        // message even when this caller stopped waiting.
        let slot = groupMetaInflight.get(jid);
        if (slot && Date.now() - slot.since > 10000) {
            // Corpse guard (2026-12-05): a metadata IQ issued across a
            // socket reconnect can stay unsettled until the 60s query
            // timeout; while it sits in this map EVERY group message
            // races the same dead promise and pays the full ~3s budget
            // (the consistent 3s delay Ahmed reported). Replace a
            // >10s-old in-flight entry with a fresh fetch.
            console.log(`[PIPE] meta corpse replaced ${jid.split('@')[0].slice(-8)} age=${Date.now() - slot.since}ms`);
            groupMetaInflight.delete(jid);
            slot = null;
        }
        if (!slot) {
            const pending = (async () => {
                const _mt0 = Date.now();
                let md;
                try {
                    md = await conn.groupMetadata(jid);
                } catch (e) {
                    console.log(`[PIPE] meta fetch ${jid.split('@')[0].slice(-8)} FAILED ms=${Date.now() - _mt0} err=${(e && e.message) || e}`);
                    throw e;
                }
                console.log(`[PIPE] meta fetch ${jid.split('@')[0].slice(-8)} landed ms=${Date.now() - _mt0} participants=${(md && md.participants || []).length}`);
                if (!md.participants || !Array.isArray(md.participants)) {
                    md.participants = [];
                }
                groupMetaCache.set(jid, md, 300000);
                if (config.DEBUG === "true") {
                    console.log(chalk.gray(`[ 📁 ] Group metadata cached: ${md.subject || jid}`));
                }
                return md;
            })();
            slot = { p: pending, since: Date.now() };
            groupMetaInflight.set(jid, slot);
            const clear = () => { if (groupMetaInflight.get(jid) === slot) groupMetaInflight.delete(jid); };
            pending.then(clear, clear);
        }
        const raced = await raceTimeout(slot.p, 3000);
        if (raced === RACE_TIMEOUT) {
            console.log(`[PIPE] meta race-ended ${jid.split('@')[0].slice(-8)} after ~3000ms (caller degraded, fetch may still land)`);
            return { participants: [], subject: "Unknown Group", id: jid };
        }
        return raced;
    } catch (error) {
        console.error(`[ ❌ ] Failed to fetch group metadata for ${jid}:`, error.message);
        return { participants: [], subject: "Unknown Group", id: jid };
    }
}

// ========== CALL HANDLERS ==========
async function setupCallHandlers(socket, number) {
    registerAntiCall(socket, config);
    // Fix 2026-11-26: getUserConfig was never imported into main.js —
    // every call event threw "getUserConfig is not defined" and the
    // per-user anti-call setting was never honored.
    const { getUserConfig } = require('./lib/userConfig');

    // Per-user anti-call (owner order 2026-11-26): .call on/off flips
    // THIS number's ANTI_CALL setting; when on, any incoming call is
    // rejected SILENTLY — no message is ever sent to the caller.
    socket.ev.on('call', async (calls) => {
        try {
            const userConfig = await getUserConfig(number);
            if (!userConfig || userConfig.ANTI_CALL !== 'true') return;
            for (const call of calls) {
                if (call.status !== 'offer') continue;
                await socket.rejectCall(call.id, call.from);
                xmdLog(`Auto-rejected call for ${number} from ${call.from} (silent)`, 'info');
            }
        } catch (err) {
            xmdLog(`Anti-call error for ${number}: ${err.message}`, 'error');
        }
    });
}

// ========== AUTO RESTART ==========
function setupAutoRestart(socket, number) {
    const sNum = number.replace(/[^0-9]/g, '');
    let restartAttempts = reconnectFails.get(sNum) || 0;
    const maxRestartAttempts = 5;

    socket.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const statusCode = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
            const errorMessage = lastDisconnect && lastDisconnect.error && lastDisconnect.error.message;
            xmdLog(`Connection closed for ${number}: ${statusCode} - ${errorMessage}`, 'warning');

            let errBlob = errorMessage || '';
            try {
                const errData = lastDisconnect && lastDisconnect.error && lastDisconnect.error.data;
                if (errData) errBlob += ' ' + (typeof errData === 'string' ? errData : JSON.stringify(errData));
            } catch (e) {}
            // Logout->re-pair fix 2026-12-11: a phone device-removal
            // arrives as "Stream Errored (conflict)" with data
            // {tag:'conflict',attrs:{type:'device_removed'}} — the
            // old /conflict/i test filed that CONFIRMED logout as a
            // mere conflict, preserving dead creds + host claim and
            // breaking every re-pair. classifyDisconnect checks the
            // explicit removal signal FIRST.
            const disconnectKind = classifyDisconnect(statusCode, errorMessage, lastDisconnect && lastDisconnect.error && lastDisconnect.error.data);
            // Round 4: payload type hamesha log — agli dafa wipe/conflict
            // ki wajah andazay se nahi, log se pakki hogi.
            xmdLog(`Disconnect classified for ${number}: kind=${disconnectKind} type=${disconnectType(lastDisconnect && lastDisconnect.error && lastDisconnect.error.data) || 'none'} status=${statusCode}`, 'warning');
            const isConflict = disconnectKind === 'conflict';
            if (isConflict) {
                // Another socket won this session (duplicate connect / restore race).
                // ChatGPT recheck 2026-11-25: NEVER delete creds on a conflict —
                // stop this socket, preserve the stored session, do not reconnect.
                xmdLog(`Connection conflict for ${number} — stopping this socket, session preserved`, 'warning');
                const sanitizedNumber = number.replace(/[^0-9]/g, '');
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                sessionStatus.set(sanitizedNumber, { status: 'conflict', lastActive: Date.now(), pairCode: null });
                socket.ev.removeAllListeners();
                return;
            }

            if (statusCode === 403 || statusCode === 411) {
                // Recovery fix 2026-12-17: WhatsApp 403 forbidden =
                // account/session restricted. Proven on live fleet:
                // 30 numbers looped every ~2 min forever and never
                // came back; the same session also 403s on Baileys
                // 7.0.1 and on a Safari identity, so it is NOT the
                // library version or browser tuple. Hammering a
                // restricted account every 2 minutes cannot lift the
                // restriction and may extend it. Preserve creds/data
                // (wipe only on confirmed logout), mark forbidden,
                // and retry on a long backoff (30m, then hourly)
                // forever so the bot returns by itself if WhatsApp
                // lifts the restriction. A successful open clears it.
                const sanitizedNumber = number.replace(/[^0-9]/g, '');
                const prev = sessionStatus.get(sanitizedNumber) || {};
                const carry = prev.everOpened ? { everOpened: true, lastOpenedAt: prev.lastOpenedAt } : {};
                const prevStrike = forbidden403Strikes.get(sanitizedNumber) || { count: 0, firstAt: Date.now() };
                const strike = { count: prevStrike.count + 1, firstAt: prevStrike.firstAt };
                forbidden403Strikes.set(sanitizedNumber, strike);
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                sessionStatus.set(sanitizedNumber, { status: 'forbidden', lastActive: Date.now(), pairCode: null, ...carry });
                try { socket.ev.removeAllListeners(); } catch (e) {}
                if (reconnectTimers.has(sanitizedNumber)) return;
                const wait = strike.count === 1 ? 30 * 60 * 1000 : 60 * 60 * 1000;
                xmdLog(`Forbidden ${statusCode} for ${number} — strike ${strike.count}, session preserved, retrying in ${Math.round(wait / 60000)}m (no hammering)`, 'warning');
                const timer = setTimeout(() => {
                    reconnectTimers.delete(sanitizedNumber);
                    const cur = sessionStatus.get(sanitizedNumber);
                    if (!cur || cur.status !== 'forbidden') return; // re-paired or logged out meanwhile
                    if (activeSockets.has(sanitizedNumber)) return;
                    xmdPair(sanitizedNumber, null).catch((e) => console.error('[403-backoff] retry error:', e.message));
                }, wait);
                if (timer.unref) timer.unref();
                reconnectTimers.set(sanitizedNumber, timer);
                return;
            }

            if (disconnectKind === 'explicit_logout' || statusCode === 401 || (errorMessage && errorMessage.includes('401'))) {
                // ChatGPT recheck 2026-11-25 (finding 2): a 401 does NOT reliably
                // mean a dead session — only an EXPLICIT logout signal (device
                // removed / logged out, no replaced payload) earns 'logged_out'.
                // Anything else is quarantined as 'auth_error': creds preserved,
                // no reconnect; an explicit re-pair replaces it (see xmdPair).
                const sanitizedNumber = number.replace(/[^0-9]/g, '');
                const prev = sessionStatus.get(sanitizedNumber) || {};
                const carry = prev.everOpened ? { everOpened: true, lastOpenedAt: prev.lastOpenedAt } : {};
                let dataStr = '';
                try { const d = lastDisconnect && lastDisconnect.error && lastDisconnect.error.data; if (d) dataStr = typeof d === 'string' ? d : JSON.stringify(d); } catch (e) {}
                const explicitLogout = disconnectKind === 'explicit_logout';
                if (explicitLogout) {
                    // Shared logout finalizer (GPT recheck 2026-11-27):
                    // fenced teardown + host release + site webhook.
                    // AHMED'S ORDER 2026-12-01 21:06 PKT (supersedes the
                    // 2026-11-25 quarantine): logout = FULL data wipe —
                    // deleteCreds:true routes through wipeNumberData, so
                    // a re-pair after a logout starts 100% fresh.
                    xmdLog(`Logged out for ${number} — wiping all data (fresh start on re-pair)`, 'warning');
                    finalizeLogout(sanitizedNumber, socket, { deleteCreds: true, notifySite: true, skipProtocolLogout: true }).catch(() => {});
                    return;
                }
                const st = 'auth_error';
                // AHMED'S RULE (2026-12-03, his own words): data is
                // wiped ONLY on a confirmed logout — never on a
                // WhatsApp bug. An ambiguous 401 therefore NEVER
                // wipes: the session is preserved and the connect is
                // retried with backoff (30s / 2m / 5m / 10m, then every
                // 10m, forever — the bot never gives up). A successful
                // open clears the strikes. If the session is still
                // unreachable after 24h of trying, the site is told
                // ONCE (session_expired tag) so the user knows to
                // re-pair — the data STILL stays; the re-pair itself
                // replaces the session. (Supersedes the same-day grace
                // design that wiped once the retries ran out, and the
                // 2026-12-01 wipe-on-any-401 rule.)
                const prevStrike = auth401Strikes.get(sanitizedNumber) || { count: 0, firstAt: Date.now(), tagged: false };
                const strike = { count: prevStrike.count + 1, firstAt: prevStrike.firstAt, tagged: prevStrike.tagged };
                auth401Strikes.set(sanitizedNumber, strike);
                const GRACE_DELAYS = [30000, 120000, 300000, 600000];
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                sessionStatus.set(sanitizedNumber, { status: st, lastActive: Date.now(), pairCode: null, ...carry });
                socket.ev.removeAllListeners();
                if (!strike.tagged && Date.now() - strike.firstAt > 24 * 3600 * 1000) {
                    strike.tagged = true;
                    notifySessionExpired(sanitizedNumber).catch(() => {});
                }
                const wait = GRACE_DELAYS[Math.min(strike.count - 1, GRACE_DELAYS.length - 1)];
                xmdLog(`Ambiguous 401 for ${number} — strike ${strike.count}, session preserved (wipe only on confirmed logout), retrying in ${Math.round(wait / 1000)}s`, 'warning');
                setTimeout(() => {
                    const cur = sessionStatus.get(sanitizedNumber);
                    if (!cur || cur.status !== st) return; // re-paired or logged out meanwhile
                    xmdPair(sanitizedNumber, null).catch((e) => console.error('[401-grace] retry error:', e.message));
                }, wait);
                return;
            }

            const isNormalError = statusCode === 408 || (errorMessage && errorMessage.includes('QR refs attempts ended'));
            // ChatGPT recheck 2026-11-25: a 408 on a session that was LIVE means
            // the connection dropped — retry with backoff, keep the creds. A 408
            // on a socket that never opened (pairing) is a normal closure — but
            // its corpse must be removed, or it fakes a live bot forever.
            if (isNormalError) {
                const sanitizedNumber = number.replace(/[^0-9]/g, '');
                const prev = sessionStatus.get(sanitizedNumber) || {};
                if (!prev.everOpened) {
                    xmdLog(`Normal closure for ${number}, no restart needed.`, 'info');
                    if (activeSockets.get(sanitizedNumber) === socket) {
                        activeSockets.delete(sanitizedNumber);
                        socketCreationTime.delete(sanitizedNumber);
                        sessionStatus.delete(sanitizedNumber);
                    }
                    return;
                }
                xmdLog(`Live session dropped for ${number} (408) — retrying with backoff`, 'warning');
            }

            // AHMED'S ORDER 2026-12-02 (~09:10 PKT): a live bot NEVER goes
            // off on its own. Only a WhatsApp logout/ban (401 \u2014 handled
            // above) ends a session. Every other drop (408, 500, 515,
            // network/stream errors) retries FOREVER with capped backoff
            // + jitter: no wipe, no give-up, no manual restart needed.
            // (Supersedes the 2026-12-01 "5 failed reconnects = wipe" rule
            // for recoverable drops.)
            const sanitizedNumber = number.replace(/[^0-9]/g, '');
            activeSockets.delete(sanitizedNumber);
            socketCreationTime.delete(sanitizedNumber);
            sessionStatus.delete(sanitizedNumber);
            try { socket.ev.removeAllListeners(); } catch (e) {}
            if (reconnectTimers.has(sanitizedNumber)) return;
            const scheduleReconnect = () => {
                const attempt = (reconnectFails.get(sNum) || 0) + 1;
                reconnectFails.set(sNum, attempt);
                const backoffSec = Math.min(10 * attempt, 120) + Math.floor(Math.random() * 15);
                xmdLog(`Reconnecting ${number} (attempt ${attempt}, unlimited) in ${backoffSec}s...`, 'warning');
                const timer = setTimeout(async () => {
                    reconnectTimers.delete(sanitizedNumber);
                    if (activeSockets.has(sanitizedNumber)) return; // already back another way
                    try {
                        const mockRes = { headersSent: false, send: () => {}, status: () => mockRes, setHeader: () => {}, json: () => {}, __internal: true };
                        await xmdPair(number, mockRes);
                    } catch (e) {
                        xmdLog(`Reconnection failed for ${number}: ${e.message} \u2014 will retry`, 'error');
                        if (!activeSockets.has(sanitizedNumber) && !reconnectTimers.has(sanitizedNumber)) scheduleReconnect();
                    }
                }, backoffSec * 1000);
                reconnectTimers.set(sanitizedNumber, timer);
            };
            scheduleReconnect();
            return;
        }
        if (connection === 'open') { restartAttempts = 0; reconnectFails.delete(sNum); auth401Strikes.delete(sNum); forbidden403Strikes.delete(sNum); expiredTagSent.delete(sNum); ensureAppStateKey(socket, sNum); const _rt = reconnectTimers.get(sNum); if (_rt) { clearTimeout(_rt); reconnectTimers.delete(sNum); } try { require('./lib/dbsession').preloadVoCopies(sNum).then((n) => { if (n) console.log('[DB] VO copies restored:', sNum, n) }).catch(() => {}) } catch {} try { require('./lib/dbsession').preloadVoProtos(sNum).then((rows) => { if (rows && rows.length) { try { const _pf = require('./lib/xmd-adapter').getFacade(sNum); const _w = require('./lib/xmd-features').warmVoProtos(_pf, rows); if (_w) console.log('[DB] VO protos restored:', sNum, rows.length) } catch {} } }).catch(() => {}) } catch {} try { const _f = require('./lib/xmd-adapter').getFacade(sNum); _f.sock = socket; _f.load().then(() => { if (_f.settings.alwaysOnline) { try { require('./lib/xmd-shim').startAlwaysOnline(_f) } catch {} } }).catch(() => {}) } catch {} try { require('./lib/chreact').startChreactPoller(socket, sNum, reactToChannel) } catch {} try { require('./lib/react-only-channels').startReactOnlyPoller(socket, sNum, reactToChannel) } catch {} }
    });
}

// AHMED XMD: the .connect command (plugins-xmd/connect.js) starts
// pairings in-process through the same engine the pair page uses.
global.__xmdPair = xmdPair;

// ============================================
// 🚀 API ROUTES
// ============================================

router.get('/', (req, res) => res.sendFile(path.join(__dirname, 'pair.html')));

// The pair page's share thumbnail: the current AHMED XMD banner.
router.get('/banner.jpg', (req, res) => res.sendFile(path.join(__dirname, 'assets', 'start-banner.jpg')));

// AHMED X pre-deploy settings: the website deploy flow may ride its
// toggle picks along with the pairing start (?deploy=<id>&settings=
// <json>). Stash them keyed by deploy id; the number's settings facade
// consumes them once on first load (lib/xmd-adapter load()). The
// standalone pair page sends neither param, so nothing is stashed.
function stashDeployPicks(req, number) {
    try {
        const deployId = String(req.query.deploy || '');
        if (!/^[A-Za-z0-9-]{8,64}$/.test(deployId)) return;
        let picks = {};
        if (req.query.settings) {
            try { picks = JSON.parse(String(req.query.settings)); } catch (e) { picks = {}; }
        }
        stashPendingSettings(deployId, String(number).replace(/[^0-9]/g, ''), picks).catch(() => {});
    } catch (e) {}
}

router.get('/code', async (req, res) => {
    if (!req.query.number) return res.json({ error: 'Number required' });
    // Host pool: reserve the number for THIS host BEFORE the pairing
    // socket exists — if another host already owns it, pairing here
    // would only create a rival socket. Atomic (INSERT ... DO NOTHING).
    // Round 2: a proven-dead claim on the owner host is repaired
    // (session-only replace + claim transfer) instead of bouncing
    // the user to a corpse; a live/unreachable owner still bounces.
    const n = req.query.number.replace(/[^0-9]/g, '');
    const repair = await resolveCrossHostCorpse(n);
    if (repair.action === 'reject') {
        return res.json({ error: 'number_busy_other_host' });
    }
    if (!(await claimSessionHostIfFree(n, HOST_ID))) {
        return res.json({ error: 'number_busy_other_host' });
    }
    stashDeployPicks(req, n);
    await xmdPair(req.query.number, res, 'code', { explicitRepair: true });
});

router.get('/qr-start', async (req, res) => {
    if (!req.query.number) return res.json({ error: 'Number required' });
    // Same host-pool reservation as /code (see above), including the
    // round-2 cross-host dead-claim repair.
    const n = req.query.number.replace(/[^0-9]/g, '');
    const repair = await resolveCrossHostCorpse(n);
    if (repair.action === 'reject') {
        return res.json({ error: 'number_busy_other_host' });
    }
    if (!(await claimSessionHostIfFree(n, HOST_ID))) {
        return res.json({ error: 'number_busy_other_host' });
    }
    stashDeployPicks(req, n);
    await xmdPair(req.query.number, res, 'qr', { explicitRepair: true });
});

router.get('/qr', async (req, res) => {
    const n = (req.query.number || '').replace(/[^0-9]/g, '');
    const entry = pairQr.get(n);
    if (!entry) return res.status(404).json({ error: 'no_qr' });
    if (Date.now() - entry.at > 5 * 60 * 1000) {
        pairQr.delete(n);
        return res.status(410).json({ error: 'qr_expired' });
    }
    try {
        const buf = await QRCode.toBuffer(entry.qr, { width: 320, margin: 2 });
        res.set({
            'Content-Type': 'image/png',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache'
        });
        res.send(buf);
    } catch (e) {
        res.status(500).json({ error: 'qr_render_failed' });
    }
});

// ============================================
// QR PAIRING — WhatsApp Web style (no number needed)
// A throwaway bootstrap socket shows the QR; on scan success the
// session is promoted into the normal number-keyed flow (xmdPair),
// exactly the pairing-attempt pattern ChatGPT recommended.
// ============================================
async function startQrPair(attemptId, reqNumber) {
    const sessionPath = path.join(__dirname, 'session', `session_qr_${attemptId}`);
    try { await fs.remove(sessionPath); } catch (e) {}
    fs.ensureDirSync(sessionPath);
    const delayMs = (ms) => new Promise((r) => setTimeout(r, ms));
    let reconnects = 0;
    const MAX_RECONNECTS = 5;
    const pairMode = await resolvePairMode(reqNumber);
    const wantNumber = (reqNumber || '').replace(/[^0-9]/g, '');
    let cur = null; // { conn, saveCreds, state } of the current generation

    const finishDead = async (status) => {
        const a = qrAnon.get(attemptId);
        if (a) { a.status = status; a.phase = status; }
        try { if (cur && cur.conn) { cur.conn.ev.removeAllListeners(); try { cur.conn.end(undefined); } catch (e) {} } } catch (e) {}
        try { await fs.remove(sessionPath); } catch (e) {}
    };

    const connectSocket = async () => {
        const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
        const logger = pino({ level: 'silent' });
        const conn = makeWASocket({
            auth: {
                creds: state.creds,
                // RAM round 2 (2026-12-05): bounded key cache (see xmdPair).
                keys: makeBoundedKeyStore(state.keys, 3000),
            },
            printQRInTerminal: false,
            logger: pino({ level: 'silent' }),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: ['Mac OS', 'Safari', '10.15.7'],
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            ...lightSocketOptions(),
        });
        wrapSocketI18n(conn, wantNumber);
        cur = { conn, saveCreds, state };
        const att = qrAnon.get(attemptId);
        if (att) att.conn = conn;
        conn.ev.on('creds.update', async () => {
            try { await saveCreds(); } catch (e) {}
            try {
                const a = qrAnon.get(attemptId);
                if (a && state.creds && state.creds.registered && a.phase === 'qr_pending') {
                    a.phase = 'credentials_received';
                    a.scanned = true;
                }
            } catch (e) {}
        });
        conn.ev.on('connection.update', async (update) => {
            const a = qrAnon.get(attemptId);
            if (!a || a.promoting) return;
            if (update.qr) {
                a.qr = update.qr;
                a.at = Date.now();
            }
            if (update.connection === 'open') {
                a.promoting = true;
                const realNumber = ((conn.user && conn.user.id) || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '');
                if (!realNumber) {
                    a.status = 'error';
                    return;
                }
                a.number = realNumber;
                ensureAppStateKey(conn, realNumber);
                a.qr = null;
                // GUARD (ChatGPT recheck 2026-11-25): never overwrite a live or valid
                // stored session. If this number already has a bot, reject the attempt
                // and unlink the duplicate device this scan just created on the phone.
                // A session marked logged_out/auth_error is known-dead or quarantined
                // and IS replaceable by this explicit re-pair. 'conflict' joins
                // that list (2026-12-03): a conflict-stopped socket is NOT a live
                // bot — and the usual cause of the conflict is this very re-pair
                // replacing the old device server-side. Without it, the guard
                // protected the corpse and logged out the user's brand-new
                // pairing seconds after the scan (Ahmed's live test: logout →
                // re-pair → instant logout). Cross-host takeovers stay gated
                // by the promotion's claim check below.
                const st = sessionStatus.get(realNumber);
                const stDead = !!(st && (st.status === 'logged_out' || st.status === 'auth_error' || st.status === 'conflict'));
                // A stuck pairing socket is NOT an existing bot: if this number
                // only has a pairing attempt that never opened, this fresh scan
                // (the user's newest explicit action) supersedes it. Without
                // this, the guard rejected a good scan because of a dead code
                // pairing (hit live 2026-11-25).
                let superseded = false;
                const exSock = activeSockets.get(realNumber);
                if (exSock && !(st && st.status === 'connected')) {
                    const ageMs = Date.now() - (socketCreationTime.get(realNumber) || 0);
                    const pairingState = !!(st && (st.status === 'qr_pairing' || st.status === 'paired'));
                    const stuckRestore = !!(st && st.status === 'reconnecting' && !st.everOpened && ageMs > 30000);
                    if (pairingState || stuckRestore || (!st && ageMs > 30000)) {
                        try { exSock.ev.removeAllListeners(); } catch (e) {}
                        try { exSock.end(undefined); } catch (e) {}
                        activeSockets.delete(realNumber);
                        socketCreationTime.delete(realNumber);
                        sessionStatus.delete(realNumber);
                        superseded = true;
                        xmdLog(`QR scan superseded a stuck pairing socket for ${realNumber}`, 'warning');
                    }
                }
                let hasStored = false;
                if (!stDead && !superseded) { try { hasStored = !!(await getSessionFromGitHub(realNumber)); } catch (e) {} }
                // Cross-host corpse (round 2): the stored session may
                // belong to a dead claim on ANOTHER host (this host's
                // RAM has no dead status for it). Verify with the
                // owner before logging this fresh scan out — a proven
                // dead owner state is replaced session-only and the
                // claim transfers here; anything else keeps the guard.
                let crossHostReplaced = false;
                if (!superseded && hasStored && !activeSockets.has(realNumber)) {
                    const repair = await resolveCrossHostCorpse(realNumber);
                    crossHostReplaced = repair.action === 'replaced';
                    if (crossHostReplaced) hasStored = false;
                }
                if (!superseded && (activeSockets.has(realNumber) || hasStored)) {
                    a.status = 'connected';
                    a.already = true;
                    try { await conn.logout(); } catch (e) {}
                    try { conn.end(undefined); } catch (e) {}
                    try { await fs.remove(sessionPath); } catch (e) {}
                    setTimeout(() => qrAnon.delete(attemptId), 60 * 1000);
                    return;
                }
                try {
                    const creds = JSON.parse(await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8'));
                    // 'open' is proof of registration; rc14 can leave the flag false
                    if (creds.me && creds.account && !creds.registered) creds.registered = true;
                    await saveSessionToGitHub(realNumber, creds);
                    if (pairMode === 'android' && (!wantNumber || wantNumber === realNumber)) persistPairMode(realNumber, 'android');
                    xmdLog(`QR pairing success for ${realNumber} — promoting to full session`, 'success');
                } catch (e) {
                    console.error('[QR] promote save error:', e.message);
                }
                // ORDERED HANDOVER (ChatGPT recheck 2026-11-25): the old code
                // ended the anon socket and instantly created a rival canonical
                // socket with the same creds — WhatsApp saw two live connections
                // for one device and killed the registration (401 conflict at
                // 18:20:35, device then logged out; a 90-second conflict retry
                // was REJECTED by the recheck, so there is no automatic retry).
                // Now: end the anon socket, AWAIT its real WS close (bounded
                // 4s), copy its final auth state (creds + signal keys) into the
                // canonical dir, push the final snapshot to Postgres, verify the
                // committed row, wait for any in-flight pairing lock to clear,
                // and only then create exactly one canonical socket.
                a.phase = 'promoting';
                const closedP = new Promise((resolve) => {
                    const to = setTimeout(resolve, 4000);
                    try {
                        conn.ev.on('connection.update', (u) => { if (u.connection === 'close') { clearTimeout(to); resolve(); } });
                    } catch (e) { clearTimeout(to); resolve(); }
                });
                try { conn.end(undefined); } catch (e) {}
                await closedP;
                let verified = false;
                let localCredsOk = false;
                try {
                    const finalCreds = JSON.parse(await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8'));
                    if (finalCreds.me && finalCreds.account && !finalCreds.registered) finalCreds.registered = true;
                    localCredsOk = !!(finalCreds.me && (finalCreds.registered || finalCreds.account));
                    const canonPath = path.join(__dirname, 'session', `session_${realNumber}`);
                    try { await fs.copy(sessionPath, canonPath, { overwrite: true }); } catch (e) {}
                    // DB pool timeouts (2026-12-18 live-4: verified=false
                    // aborted a good scan — WhatsApp paired, bot never
                    // started, website never showed connected). Retry
                    // save+readback; save queue is per-number serialized.
                    for (let i = 0; i < 6 && !verified; i++) {
                        if (i) await new Promise((r) => setTimeout(r, Math.min(1500 * i, 6000)));
                        await saveSessionToGitHub(realNumber, finalCreds);
                        const committed = await getSessionFromGitHub(realNumber);
                        verified = !!(committed && committed.me && (committed.registered || committed.account));
                    }
                    xmdLog(`QR promotion final snapshot for ${realNumber} — committed verified=${verified} localCredsOk=${localCredsOk}`, 'info');
                } catch (e) {
                    console.error('[QR] final snapshot error:', e.message);
                }
                try { await fs.remove(sessionPath); } catch (e) {}
                // Proven scan with valid local creds must still start
                // the bot; canonical socket reads creds from disk and
                // the queued save persists them.
                if (!verified && !localCredsOk) { a.status = 'error'; setTimeout(() => qrAnon.delete(attemptId), 60 * 1000); return; }
                if (!verified) xmdLog(`QR promotion for ${realNumber} proceeding on local creds — DB verify lagged`, 'warning');
                // A superseded code pairing may still hold the per-number lock.
                for (let i = 0; i < 10 && global[`xmd_lock_${realNumber}`]; i++) await new Promise((r) => setTimeout(r, 500));
                // Mark the attempt connected only once the canonical session is actually open.
                if (stDead) sessionStatus.delete(realNumber);
                // Host pool: this fresh QR pairing belongs to THIS host —
                // reserve it atomically before the canonical session starts
                // (the promote enters xmdPair as a restore, so the
                // pairing-state claim in the open handler would not fire
                // for it). If another host already owns the number, abort:
                // the anon socket is already ended and its temp dir removed
                // by the handover above, so only the attempt record remains
                // to clean up, exactly like the !verified abort.
                // DB timeout is 'unknown', NOT 'other host owns it'.
                // Retry unknown up to 90s while attempt stays
                // 'promoting'; abort only on proven other owner.
                const { claimWithRetry } = require('./lib/qrClaimRetry');
                const claim = await claimWithRetry(() => claimSessionHostState(realNumber, HOST_ID), { deadlineMs: 90000 });
                if (claim.state !== 'owned') {
                    xmdLog(`QR promotion aborted for ${realNumber} — claim ${claim.state} after ${claim.attempts} attempts`, 'warning');
                    a.status = 'error';
                    setTimeout(() => qrAnon.delete(attemptId), 60 * 1000);
                    return;
                }
                markPendingFreshPair(realNumber);
                xmdPair(realNumber, null).catch((e) => console.error('[QR] promote pair error:', e.message));
                const waitOpen = setInterval(() => {
                    const s = sessionStatus.get(realNumber);
                    if (s && s.status === 'connected') { a.status = 'connected'; a.phase = 'connected'; clearInterval(waitOpen); }
                }, 500);
                setTimeout(() => {
                    clearInterval(waitOpen);
                    if (a.status !== 'connected') a.status = 'error';
                }, 120000);
                setTimeout(() => qrAnon.delete(attemptId), 5 * 60 * 1000);
            }
            if (update.connection === 'close' && a.status === 'pending') {
                const lastDisconnect = update.lastDisconnect;
                const err = lastDisconnect && lastDisconnect.error;
                const statusCode = err && err.output && err.output.statusCode;
                let blob = (err && err.message) || '';
                try { const d = err && err.data; if (d) blob += ' ' + (typeof d === 'string' ? d : JSON.stringify(d)); } catch (e) {}
                const is515 = statusCode === 515 || /restart/i.test(blob);
                const is408refs = statusCode === 408 || /QR refs attempts ended/i.test(blob);
                const is401 = statusCode === 401;
                const is440 = statusCode === 440 || /conflict|replaced/i.test(blob);
                if (is440) {
                    xmdLog(`QR attempt ${attemptId}: 440/conflict — stopping, investigate competing socket`, 'warning');
                    await finishDead('error');
                    return;
                }
                if (is401) {
                    xmdLog(`QR attempt ${attemptId}: 401 during pairing — marking failed, no blind retry`, 'warning');
                    await finishDead('error');
                    return;
                }
                const scanned = !!a.scanned || is515;
                if (scanned && reconnects < MAX_RECONNECTS) {
                    // Post-scan restart (ChatGPT recheck 2026-11-25, finding 1): 515
                    // restartRequired is an EXPECTED restart after QR registration,
                    // not a failed pairing. Recreate the socket from the SAME auth
                    // dir — never fresh creds — after the registered creds have
                    // actually landed on disk. Expiring here is what killed the
                    // user's scan ("couldn't link device").
                    a.phase = 'reconnecting';
                    a.scanned = true;
                    reconnects += 1;
                    xmdLog(`QR attempt ${attemptId}: post-scan restart (${reconnects}/${MAX_RECONNECTS}) — reconnecting from same auth dir`, 'info');
                    try { conn.ev.removeAllListeners(); } catch (e) {}
                    try { conn.end(undefined); } catch (e) {}
                    try { if (cur && cur.saveCreds) await cur.saveCreds(); } catch (e) {}
                    let ok = false;
                    for (let i = 0; i < 20; i++) {
                        try {
                            const c = JSON.parse(await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8'));
                            if (c && c.me) { ok = true; break; }
                        } catch (e) {}
                        await delayMs(250);
                    }
                    if (!ok) {
                        xmdLog(`QR attempt ${attemptId}: registered creds never landed on disk — failing attempt`, 'error');
                        await finishDead('error');
                        return;
                    }
                    await delayMs(1000);
                    try { await connectSocket(); } catch (e) { await finishDead('error'); }
                    return;
                }
                if (is408refs) { await finishDead('expired'); return; }
                // Any other transient close before a scan: back off and retry.
                if (reconnects < MAX_RECONNECTS) {
                    reconnects += 1;
                    xmdLog(`QR attempt ${attemptId}: transient close (${statusCode}) — retry ${reconnects}/${MAX_RECONNECTS}`, 'warning');
                    try { conn.ev.removeAllListeners(); } catch (e) {}
                    try { conn.end(undefined); } catch (e) {}
                    await delayMs(2000 * reconnects);
                    try { await connectSocket(); } catch (e) { await finishDead('error'); }
                    return;
                }
                await finishDead('expired');
            }
        });
    };

    await connectSocket();
}

router.get('/qr-new', async (req, res) => {
    const attemptId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const reqNumber = (req.query.number || '').replace(/[^0-9]/g, '');
    qrAnon.set(attemptId, { qr: null, at: 0, status: 'pending', number: null, createdAt: Date.now(), conn: null, phase: 'qr_pending', scanned: false, promoting: false, reqNumber: reqNumber || null });
    setTimeout(() => {
        const a = qrAnon.get(attemptId);
        if (a && a.status === 'pending' && !a.scanned && !a.promoting && a.phase === 'qr_pending') {
            a.status = 'expired';
            try { if (a.conn) a.conn.end(undefined); } catch (e) {}
        }
    }, 5 * 60 * 1000);
    stashDeployPicks(req, reqNumber);
    try {
        await startQrPair(attemptId, reqNumber);
        res.json({ status: 'ok', id: attemptId });
    } catch (e) {
        qrAnon.delete(attemptId);
        res.status(500).json({ error: 'qr_start_failed' });
    }
});

router.get('/qr-img', async (req, res) => {
    const a = qrAnon.get(req.query.id || '');
    if (!a || !a.qr) return res.status(404).json({ error: 'no_qr' });
    try {
        const buf = await QRCode.toBuffer(a.qr, { width: 320, margin: 2 });
        res.set({
            'Content-Type': 'image/png',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache'
        });
        res.send(buf);
    } catch (e) {
        res.status(500).json({ error: 'qr_render_failed' });
    }
});

// Pairing code requested on the number's live QR-mode socket, so
// one pairing attempt can offer BOTH the QR and a code (the pair
// page shows both boxes, like the original AHMED XMD pair site).
router.get('/code-for-qr', async (req, res) => {
    try {
        const num = String(req.query.number || '').replace(/[^0-9]/g, '');
        if (!num) return res.status(400).json({ status: 'error', message: 'Number required' });
        const conn = activeSockets.get(num);
        if (!conn) return res.json({ status: 'no_session' });
        if (conn.authState?.creds?.registered) return res.json({ status: 'already_connected' });
        const raw = await conn.requestPairingCode(num, nextXmdPairCode());
        const code = raw?.match(/.{1,4}/g)?.join('-') || raw;
        return res.json({ status: 'code', code });
    } catch (e) {
        return res.json({ status: 'error', message: e.message });
    }
});

// Public command catalog for the website's Commands page (Ahmed's
// order 2026-12-01): generated live from the same registry the menu
// is built from, so the docs can never drift from the bot.
router.get('/commands', (req, res) => {
    try {
        const core = require('./plugins-xmd/core.js');
        if (typeof core.getCatalog !== 'function') {
            return res.status(500).json({ status: 'error', message: 'catalog unavailable' });
        }
        const catalog = core.getCatalog();
        return res.json({ status: 'success', generatedAt: new Date().toISOString(), ...catalog });
    } catch (e) {
        return res.status(500).json({ status: 'error', message: e.message });
    }
});

// Admin pair data (Ahmed's order 2026-12-01): read-only list of the
// pair-event outbox for the admin panel's Pair Data section. Owner key
// required; never returns credentials or session material.
router.get('/pair-events', async (req, res) => {
    if (req.query.key !== 'xmd_owner_2024') {
        return res.status(403).json({ status: 'error', message: 'forbidden' });
    }
    try {
        const db = require('./lib/dbsession.js');
        const rows = await db.listPairEvents(req.query.limit || 200);
        return res.json({ status: 'success', count: rows.length, events: rows });
    } catch (e) {
        return res.status(500).json({ status: 'error', message: e.message });
    }
});

router.get('/qr-status', (req, res) => {
    const a = qrAnon.get(req.query.id || '');
    if (!a) return res.status(404).json({ error: 'unknown_attempt' });
    res.json({ status: a.status, number: a.number, already: !!a.already, phase: a.phase || 'qr_pending', scanned: !!a.scanned });
});

router.get('/status', async (req, res) => {
    const { number } = req.query;
    if (!number) {
        const list = Array.from(activeSockets.keys()).map(n => {
            const s = getConnectionStatus(n);
            const status = sessionStatus.get(n) || { status: 'unknown' };
            return { 
                number: n, 
                status: s.isConnected ? 'connected' : 'disconnected',
                sessionStatus: status.status,
                connectionTime: s.connectionTime, 
                uptime: `${s.uptime} seconds`,
                pairCode: status.pairCode || null
            };
        });
        return res.json({ totalActive: activeSockets.size, connections: list });
    }
    const s = getConnectionStatus(number);
    const status = sessionStatus.get(number.replace(/[^0-9]/g, '')) || { status: 'unknown' };
    res.json({ 
        number, 
        isConnected: s.isConnected, 
        connectionTime: s.connectionTime, 
        uptime: `${s.uptime} seconds`,
        sessionStatus: status.status,
        pairCode: status.pairCode || null
    });
});

router.get('/disconnect', async (req, res) => {
    const { number, key } = req.query;
    if (!number) return res.status(400).json({ error: 'Number required' });
    
    const isOwnerReq = OWNER_NUMBER.some(on => number.includes(on));
    if (!isOwnerReq && key !== 'xmd_owner_2024') {
        return res.status(403).json({ 
            error: '🔒 This command is for the bot owner only.',
            tip: 'Add ?key=xmd_owner_2024 to bypass'
        });
    }
    
    const n = number.replace(/[^0-9]/g, '');
    if (!activeSockets.has(n)) return res.status(404).json({ error: 'Not found' });
    try {
        const socket = activeSockets.get(n);
        await socket.ws.close();
        socket.ev.removeAllListeners();
        activeSockets.delete(n);
        socketCreationTime.delete(n);
        sessionStatus.delete(n);
        await deleteSessionFromGitHub(n);
        res.json({ status: 'success', message: 'Disconnected' });
    } catch (e) {
        res.status(500).json({ error: 'Failed to disconnect' });
    }
});

// ============================================
// 🏊 HOST POOL CONTROLS (site-driven)
// Same key rule as /disconnect. Unlike /disconnect, these NEVER
// delete credentials: /pause stops this host's socket but keeps the
// session and its host assignment; /resume restarts a stored session
// on THIS host (claiming it first); /release stops the socket and
// hands the number back to the pool.
// ============================================
function hostPoolKeyOk(number, key) {
    const isOwnerReq = OWNER_NUMBER.some(on => number.includes(on));
    return isOwnerReq || key === 'xmd_owner_2024';
}

// /disconnect's teardown minus the credential delete.
async function teardownSocketOnly(n) {
    const socket = activeSockets.get(n);
    if (!socket) return false;
    try { await socket.ws.close(); } catch (e) {}
    try { socket.ev.removeAllListeners(); } catch (e) {}
    activeSockets.delete(n);
    socketCreationTime.delete(n);
    sessionStatus.delete(n);
    return true;
}

// ============================================
// 🚪 LOGOUT FINALIZER (site Logout button + the 401 close handler)
// One idempotent path that ends a WhatsApp session for real
// (ChatGPT recheck 2026-11-27): try the protocol logout first, then
// ALWAYS finish locally — unregister the socket, delete the stored
// auth state when asked (creds + signal keys together, via
// deleteSessionFromGitHub), release the host assignment and notify
// the site. The user's per-number SETTINGS are never touched.
// Generation fencing: if a NEWER socket owns the number, a stale
// caller (a delayed 401 from the old socket) aborts untouched.
// deleteCreds=false is the 401 path: its separately approved design
// (2026-11-25 recheck) keeps dead creds quarantined until an
// explicit re-pair replaces them. skipProtocolLogout is also the
// 401 path — that socket is already closed. Note: rc14 logout()
// does not await the server ack, so outcomes are reported honestly
// (logged_out = call completed, local_removed = no live socket,
// logout_failed = call threw; local cleanup finished in all cases).
// ============================================
function finalizeLogout(n, sourceSocket, { deleteCreds = true, notifySite = true, skipProtocolLogout = false } = {}) {
    if (logoutInFlight.has(n)) return logoutInFlight.get(n);
    const job = (async () => {
        // Late-wipe guard (2026-12-03): remember WHICH registration
        // this logout is ending. If a fresh pairing replaces the
        // stored session while the logout is in flight (the user
        // re-logs-in the same minute, possibly on another host), the
        // registrationId changes — and this stale logout must not
        // wipe or unclaim the NEW session.
        let startRegId = null;
        if (deleteCreds) {
            try { startRegId = await require('./lib/dbsession').getSessionRegistrationId(n); } catch (e) {}
        }
        const current = activeSockets.get(n);
        if (sourceSocket && current && current !== sourceSocket) {
            xmdLog(`Logout for ${n} fenced — a newer socket owns this number, leaving it untouched`, 'warning');
            return { state: 'fenced' };
        }
        const socket = sourceSocket || current || null;
        let outcome = socket ? 'logged_out' : 'local_removed';
        if (socket && !skipProtocolLogout) {
            // Register the close wait BEFORE calling logout.
            let onClose;
            const closed = new Promise((r) => { onClose = r; });
            try { socket.ev.on('connection.update', (u) => { if (u.connection === 'close') onClose(); }); } catch (e) {}
            try {
                await Promise.race([
                    socket.logout('AHMED X site logout'),
                    new Promise((r) => setTimeout(r, 10000)),
                ]);
                await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
            } catch (e) {
                outcome = 'logout_failed';
                xmdLog(`WhatsApp logout call failed for ${n}: ${e.message} — finishing locally`, 'warning');
            }
        }
        // A re-pair may have registered a newer socket while the
        // logout call was in flight — never delete under it.
        const nowCurrent = activeSockets.get(n);
        if (nowCurrent && socket && nowCurrent !== socket) {
            xmdLog(`Logout for ${n} fenced mid-flight — a newer socket took over, leaving it untouched`, 'warning');
            return { state: 'fenced' };
        }
        // Cross-host half of the late-wipe guard: the re-pair may
        // have landed on ANOTHER host (no newer socket here), but
        // its fresh creds are already in the shared store.
        if (deleteCreds) {
            let nowRegId = null;
            try { nowRegId = await require('./lib/dbsession').getSessionRegistrationId(n); } catch (e) {}
            if (nowRegId !== null && nowRegId !== startRegId) {
                xmdLog(`Logout for ${n} superseded — a fresh pairing already replaced the session, leaving it untouched`, 'warning');
                try { if (socket) await socket.ws.close(); } catch (e) {}
                try { if (socket) socket.ev.removeAllListeners(); } catch (e) {}
                if (socket && activeSockets.get(n) === socket) activeSockets.delete(n);
                return { state: 'fenced' };
            }
        }
        // Local cleanup is committed BEFORE the caller responds.
        try { if (socket) await socket.ws.close(); } catch (e) {}
        try { if (socket) socket.ev.removeAllListeners(); } catch (e) {}
        activeSockets.delete(n);
        socketCreationTime.delete(n);
        const prevStatus = sessionStatus.get(n) || {};
        sessionStatus.set(n, { ...prevStatus, status: 'logged_out', lastActive: Date.now(), pairCode: null });
        if (deleteCreds) {
            await wipeNumberData(n).catch(() => {});
            // The in-RAM facade must forget the wiped settings too,
            // or a same-process re-pair inherits them (see resetFacade).
            try { require('./lib/xmd-adapter').resetFacade(n); } catch (e) {}
            pairModeCache.delete(n);
            try { await fs.remove(path.join(__dirname, 'session', `session_${n}`)); } catch (e) {}
        }
        await releaseSessionHost(n).catch(() => {});
        if (notifySite && process.env.SITE_WEBHOOK_URL) {
            try {
                await fetch(process.env.SITE_WEBHOOK_URL, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-webhook-secret': process.env.SITE_WEBHOOK_SECRET || ''
                    },
                    body: JSON.stringify({ number: n, host: HOST_ID, event: 'logout' })
                }).catch(() => {});
            } catch (e) {}
        }
        xmdLog(`Logout finalized for ${n}: ${outcome} (creds ${deleteCreds ? 'deleted' : 'kept'})`, 'info');
        return { state: outcome };
    })();
    logoutInFlight.set(n, job);
    job.finally(() => { logoutInFlight.delete(n); });
    return job;
}

// ============================================
// 🪵 PAIR LOG OUTBOX FLUSHER (Admin → Pair Logs)
// recordPairEvent runs on a FRESH pairing only: it snapshots the
// account's WhatsApp name + DP (5s deadline, null tolerated — the
// admin card falls back to a default avatar) and enqueues the event
// in Postgres. flushPairEvents delivers pending events to the site
// webhook with bounded retries (the claim query enforces attempts
// and backoff). The site dedupes by eventId and by pairedAt, so a
// redelivery can never duplicate or backdate a card.
// ============================================
async function recordPairEvent(conn, number) {
    let pic = null;
    try {
        const jid = jidNormalizedUser(conn.user.id);
        pic = await Promise.race([
            conn.profilePictureUrl(jid, 'image'),
            new Promise((r) => setTimeout(() => r(null), 5000)),
        ]);
    } catch (e) { pic = null; }
    const payload = {
        event: 'connected',
        eventId: crypto.randomUUID(),
        number,
        name: (conn.user && conn.user.name) || '',
        pic: pic || null,
        host: HOST_ID,
        pairedAt: new Date().toISOString(),
    };
    const ok = await enqueuePairEvent(payload);
    console.log(`[PairLog] Enqueued pair event for ${number} (host ${HOST_ID})`);
    if (ok) flushPairEvents().catch(() => {});
}

let pairFlushRunning = false;
async function flushPairEvents() {
    if (pairFlushRunning) return;
    if (!process.env.SITE_WEBHOOK_URL) return;
    pairFlushRunning = true;
    try {
        const rows = await claimPendingPairEvents(5);
        for (const row of rows) {
            try {
                const res = await fetch(process.env.SITE_WEBHOOK_URL, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-webhook-secret': process.env.SITE_WEBHOOK_SECRET || ''
                    },
                    body: JSON.stringify(row.payload),
                    signal: AbortSignal.timeout(5000),
                });
                if (res.ok) { await markPairEventDelivered(row.event_id); console.log(`[PairLog] Delivered pair event ${row.event_id} (HTTP ${res.status})`); }
                else { await bumpPairEventAttempt(row.event_id); console.log(`[PairLog] Webhook rejected pair event ${row.event_id} (HTTP ${res.status}) — will retry`); }
            } catch (e) {
                await bumpPairEventAttempt(row.event_id).catch(() => {});
            }
        }
    } catch (e) {} finally { pairFlushRunning = false; }
}
setInterval(() => { flushPairEvents().catch(() => {}); }, 60_000);

router.get('/pause', async (req, res) => {
    const { number, key } = req.query;
    if (!number) return res.status(400).json({ error: 'Number required' });
    if (!hostPoolKeyOk(number, key)) {
        return res.status(403).json({
            error: '🔒 This command is for the bot owner only.',
            tip: 'Add ?key=xmd_owner_2024 to bypass'
        });
    }
    const n = number.replace(/[^0-9]/g, '');
    try {
        const wasActive = await teardownSocketOnly(n);
        // Persistent pause: the assignment row keeps the number but is
        // marked 'paused', so this host's boot restore skips it after a
        // restart — an in-memory stop alone would silently resurrect it.
        await setSessionHostStatus(n, 'paused');
        return res.json({ status: 'success', state: wasActive ? 'paused' : 'already_paused' });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to pause' });
    }
});

router.get('/resume', async (req, res) => {
    const { number, key } = req.query;
    if (!number) return res.status(400).json({ error: 'Number required' });
    if (!hostPoolKeyOk(number, key)) {
        return res.status(403).json({
            error: '🔒 This command is for the bot owner only.',
            tip: 'Add ?key=xmd_owner_2024 to bypass'
        });
    }
    const n = number.replace(/[^0-9]/g, '');
    if (activeSockets.has(n)) return res.json({ status: 'success', state: 'already_connected' });
    try {
        const existing = await getSessionFromGitHub(n);
        if (!existing) return res.status(404).json({ error: 'no_session' });
        // Anti-steal: a number owned by ANOTHER host is never claimed
        // or started here — the site must /release it there first (or
        // that host must die and be cleaned up). Claiming anyway would
        // put two hosts on one session.
        const ownerHost = await getSessionHost(n);
        if (ownerHost && ownerHost !== HOST_ID) {
            return res.status(409).json({ error: 'owned_by_other_host', host: ownerHost });
        }
        // Unassigned or already ours. The claim also flips the row
        // status back to 'running' (undoing a persistent /pause).
        await claimSessionHost(n, HOST_ID);
        const mockRes = { headersSent: false, send: () => {}, json: () => {}, status: () => mockRes, setHeader: () => {} };
        xmdPair(n, mockRes).catch((e) => xmdLog(`Resume failed for ${n}: ${e.message}`, 'error'));
        return res.json({ status: 'success', state: 'connecting' });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to resume' });
    }
});

router.get('/release', async (req, res) => {
    const { number, key } = req.query;
    if (!number) return res.status(400).json({ error: 'Number required' });
    if (!hostPoolKeyOk(number, key)) {
        return res.status(403).json({
            error: '🔒 This command is for the bot owner only.',
            tip: 'Add ?key=xmd_owner_2024 to bypass'
        });
    }
    const n = number.replace(/[^0-9]/g, '');
    try {
        await teardownSocketOnly(n);
        await releaseSessionHost(n);
        return res.json({ status: 'success', state: 'released' });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to release' });
    }
});

// Full WhatsApp logout for the site's My Bots Logout button: ends
// the session (protocol logout + stored auth state deleted). The
// site sends its own "logged out" notification, so the webhook
// stays silent here to avoid a confusing double message.
router.get('/logout', async (req, res) => {
    const { number, key } = req.query;
    if (!number) return res.status(400).json({ error: 'Number required' });
    if (!hostPoolKeyOk(number, key)) {
        return res.status(403).json({
            error: '🔒 This command is for the bot owner only.',
            tip: 'Add ?key=xmd_owner_2024 to bypass'
        });
    }
    const n = number.replace(/[^0-9]/g, '');
    try {
        const r = await finalizeLogout(n, null, { deleteCreds: true, notifySite: false });
        return res.json({ status: 'success', state: r.state });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to logout' });
    }
});

router.get('/active', (req, res) => {
    // Only genuinely connected bots count as live (pairing sockets included
    // in activeSockets used to inflate this — live bug 2026-11-25).
    const numbers = Array.from(activeSockets.keys()).filter((n) => (sessionStatus.get(n) || {}).status === 'connected');
    res.json({ count: numbers.length, numbers });
});

router.get('/ram', (req, res) => {
    const m = process.memoryUsage();
    // RAM round 2 evidence (2026-12-05): anti-delete/edit capture
    // store counters — stored/skipped/dropped for the gated legacy
    // store, plus the live facade _msgCache sizes.
    let antiCapture = null;
    try {
        let entries = 0, stored = 0, skipped = 0, dropped = 0, facadeCached = 0;
        for (const st of _msgStoresByNumber.values()) {
            entries += st.entryCount();
            stored += st.stats.stored; skipped += st.stats.skipped; dropped += st.stats.dropped;
        }
        const adapter = require('./lib/xmd-adapter');
        for (const n of activeSockets.keys()) {
            const f = adapter.getFacade(n);
            if (f && f._msgCache) facadeCached += f._msgCache.size;
        }
        antiCapture = { entries, stored, skipped, dropped, facadeCached };
    } catch (e) {}
    res.json({
        status: 'success',
        rssMb: Math.round(m.rss / 1048576),
        heapUsedMb: Math.round(m.heapUsed / 1048576),
        heapTotalMb: Math.round(m.heapTotal / 1048576),
        activeSessions: activeSockets.size,
        boundedCaches: _boundedCaches.length,
        antiCapture
    });
});

router.get('/ping', (req, res) => res.json({
    status: 'active',
    message: `${BOT_NAME} is running 🔥`,
    activeSessions: activeSockets.size
}));

router.get('/users', async (req, res) => {
    try {
        const allUsers = Array.from(activeSockets.keys());
        const userDetails = [];

        for (const user of allUsers) {
            const socket = activeSockets.get(user);
            const userJid = jidNormalizedUser(socket.user.id);
            const status = sessionStatus.get(user) || { status: 'unknown' };
            userDetails.push({
                number: user,
                jid: userJid,
                isAdmin: false,
                status: status.status,
                pairCode: status.pairCode || null
            });
        }

        return res.json({
            status: 'success',
            data: {
                totalUsers: allUsers.length,
                users: userDetails,
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        xmdLog(`Users error: ${error.message}`, 'error');
        return res.status(500).json({
            status: 'error',
            message: 'Failed to get users',
            error: error.message
        });
    }
});
// ============================================
// 🚀 FORCE CODE - COMPLETELY FIXED WITH SESSION SAVE
// ============================================

router.get('/force-code', async (req, res) => {
    try {
        const { number } = req.query;
        if (!number) {
            return res.status(400).json({ 
                status: 'error', 
                message: 'Number required. Example: /force-code?number=923001234567' 
            });
        }

        const sanitizedNumber = number.replace(/[^0-9]/g, '');
        xmdLog(`🔥 FORCE PAIRING requested for ${sanitizedNumber}`, 'warning');

        // ============================================
        // STEP 1: COMPLETE CLEANUP
        // ============================================
        
        if (activeSockets.has(sanitizedNumber)) {
            try {
                const socket = activeSockets.get(sanitizedNumber);
                if (socket.ws) {
                    await socket.ws.close();
                }
                socket.ev?.removeAllListeners();
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                sessionStatus.delete(sanitizedNumber);
                xmdLog(`✅ Removed from active sockets: ${sanitizedNumber}`, 'success');
            } catch (e) {
                xmdLog(`Cleanup error: ${e.message}`, 'error');
            }
        }

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        if (fs.existsSync(sessionPath)) {
            try {
                await fs.remove(sessionPath);
                xmdLog(`✅ Deleted local session: ${sanitizedNumber}`, 'success');
            } catch (e) {
                xmdLog(`Failed to delete session: ${e.message}`, 'error');
            }
        }

        try {
            await deleteSessionFromGitHub(sanitizedNumber);
            xmdLog(`✅ Deleted GitHub session: ${sanitizedNumber}`, 'success');
        } catch (e) {
            xmdLog(`GitHub delete error: ${e.message}`, 'error');
        }

        const lockKey = `xmd_lock_${sanitizedNumber}`;
        if (global[lockKey]) {
            global[lockKey] = false;
        }

        await delay(2000);

        // ============================================
        // STEP 2: CREATE FRESH SESSION
        // ============================================

        fs.ensureDirSync(sessionPath);
        xmdLog(`📁 Created fresh session folder: ${sanitizedNumber}`, 'info');

        const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
        const logger = pino({ level: 'silent' });

        // Fresh registration: the old session AND its signal keys were
        // deleted above, so this socket's keys go straight to Postgres.
        let signalStore = state.keys;
        let dbBackedKeys = false;
        if (isDbEnabled()) {
            signalStore = createDbSignalKeyStore(sanitizedNumber);
            dbBackedKeys = true;
        }

        // ============================================
        // STEP 3: CREATE SOCKET AND GET CODE
        // ============================================

        const pairMode = await resolvePairMode(sanitizedNumber);
        const conn = makeWASocket({
            auth: {
                creds: state.creds,
                // RAM round 2 (2026-12-05): ONE bounded cache layer —
                // the DB signal store already caches internally (LRU
                // 4000 in lib/dbsession), so it is passed bare; the
                // file-backed store gets the bounded wrapper instead
                // of the never-evicting stock one.
                keys: dbBackedKeys ? signalStore : makeBoundedKeyStore(signalStore, 3000),
            },
            printQRInTerminal: false,
            logger: pino({ level: 'silent' }),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: (state.creds && (state.creds.registered || (state.creds.me && state.creds.account))) ? ['Mac OS', 'Android', '13'] : ['Mac OS', 'Safari', '10.15.7'], // Android shift restored 2026-12-03 (see xmdPair note)
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            ...lightSocketOptions(),
        });
        if (pairMode === 'android') persistPairMode(sanitizedNumber, pairMode);
        wrapSocketI18n(conn, sanitizedNumber);

        // ============================================
        // STEP 4: SETUP CREDS UPDATE HANDLER (IMPORTANT!)
        // ============================================
        
        let codeReceived = false;
        let pairCode = null;

        // Listen for creds update to save session
        conn.ev.on('creds.update', async () => {
            try {
                await saveCreds();
                const fileContent = await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8');
                const creds = JSON.parse(fileContent);
                await saveSessionToGitHub(sanitizedNumber, creds);
                xmdLog(`💾 Session saved to GitHub for ${sanitizedNumber}`, 'success');
            } catch (e) {
                console.error('[GitHub] Save error:', e.message);
            }
        });

        // Listen for connection update
        conn.ev.on('connection.update', async (update) => {
            const { connection } = update;
            if (connection === 'open') {
                xmdLog(`✅ Connection opened for ${sanitizedNumber}`, 'success');
                ensureAppStateKey(conn, sanitizedNumber);
                // Save session on connection
                try {
                    await saveCreds();
                    const fileContent = await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8');
                    const creds = JSON.parse(fileContent);
                    await saveSessionToGitHub(sanitizedNumber, creds);
                    xmdLog(`💾 Session saved on connection for ${sanitizedNumber}`, 'success');
                } catch (e) {
                    console.error('[GitHub] Save on connection error:', e.message);
                }
            }
        });

        await delay(2000);

        // ============================================
        // STEP 5: GET PAIRING CODE
        // ============================================

        let code = null;
        let attempts = 0;
        const maxAttempts = 3;

        while (attempts < maxAttempts && !code) {
            try {
                attempts++;
                xmdLog(`🔄 Attempt ${attempts} to get pairing code for ${sanitizedNumber}`, 'info');
                code = await conn.requestPairingCode(sanitizedNumber, nextXmdPairCode());
                pairCode = code;
                codeReceived = true;
                xmdLog(`✅ Pairing code received: ${code}`, 'success');
                
                // Save code in session status
                sessionStatus.set(sanitizedNumber, { 
                    status: 'force_paired', 
                    lastActive: Date.now(),
                    pairCode: code 
                });
                
            } catch (error) {
                xmdLog(`❌ Attempt ${attempts} failed: ${error.message}`, 'error');
                if (attempts < maxAttempts) {
                    await delay(3000);
                }
            }
        }

        if (!code) {
            try {
                await conn.ws?.close();
                conn.ev?.removeAllListeners();
            } catch (e) {}
            
            return res.status(500).json({
                status: 'error',
                message: 'Failed to get pairing code after multiple attempts',
                error: 'Please try again or use /code?number=XXXXX for normal pairing'
            });
        }

        // ============================================
        // STEP 6: DON'T CLOSE CONNECTION - LET IT CONNECT
        // ============================================
        
        // IMPORTANT: We keep the connection open so it can fully connect
        // and save the session properly

        xmdLog(`🔥 Force pairing successful for ${sanitizedNumber}: ${code}`, 'success');

        // ============================================
        // STEP 7: SAVE TO ACTIVE SESSIONS
        // ============================================
        
        socketCreationTime.set(sanitizedNumber, Date.now());
        activeSockets.set(sanitizedNumber, conn);
        sessionStatus.set(sanitizedNumber, { 
            status: 'connecting', 
            lastActive: Date.now(),
            pairCode: code 
        });

        // Setup handlers for the connection
        setupCallHandlers(conn, sanitizedNumber);
        setupAutoRestart(conn, sanitizedNumber);

        // ============================================
        // STEP 8: RETURN RESPONSE
        // ============================================

        return res.json({
            status: 'success',
            message: 'Force pairing completed successfully!',
            data: {
                number: sanitizedNumber,
                code: code,
                status: 'force_paired',
                instructions: 'Use this 8-digit code to pair your WhatsApp with the bot.',
                autoConnect: 'Bot is connecting... Check /status',
                timestamp: new Date().toISOString(),
                checkStatus: `/status?number=${sanitizedNumber}`
            }
        });

    } catch (error) {
        xmdLog(`Force pairing error: ${error.message}`, 'error');
        return res.status(500).json({
            status: 'error',
            message: 'Force pairing failed',
            error: error.message,
            suggestion: 'Try /code?number=XXXXX for normal pairing'
        });
    }
});

router.get('/force-reset', async (req, res) => {
    try {
        const { number } = req.query;
        if (!number) {
            return res.status(400).json({ status: 'error', message: 'Number required' });
        }

        const sanitizedNumber = number.replace(/[^0-9]/g, '');
        xmdLog(`🔥 FORCE RESET requested for ${sanitizedNumber}`, 'warning');

        if (activeSockets.has(sanitizedNumber)) {
            try {
                const socket = activeSockets.get(sanitizedNumber);
                await socket.ws.close();
                socket.ev.removeAllListeners();
                activeSockets.delete(sanitizedNumber);
                socketCreationTime.delete(sanitizedNumber);
                sessionStatus.delete(sanitizedNumber);
                xmdLog(`✅ Disconnected ${sanitizedNumber}`, 'success');
            } catch (error) {
                xmdLog(`Disconnect error: ${error.message}`, 'error');
            }
        }

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        if (fs.existsSync(sessionPath)) {
            try { await fs.remove(sessionPath); } catch (error) {}
        }

        if (req.query.sessionOnly === '1') {
            // Session-only reset (logout->re-pair fix 2026-12-11):
            // the site's dead-session sweep clears a corpse session
            // (auth_error/conflict) so an explicit re-pair can start
            // fresh — settings/VO are keyed by number and MUST
            // survive (wipe only on confirmed logout). Creds +
            // signal keys + host claim go; user data stays.
            await deleteSessionFromGitHub(sanitizedNumber).catch(() => {});
            await releaseSessionHost(sanitizedNumber).catch(() => {});
            xmdLog(`Session-only reset completed for ${sanitizedNumber} — data kept by number`, 'success');
            return res.json({ status: 'success', message: 'Session reset completed. Data kept.', data: { number: sanitizedNumber, status: 'reset_complete', timestamp: new Date().toISOString() } });
        }
        // FULL wipe, not creds-only (Ahmed's order 2026-12-01 21:06 PKT):
        // a reset means the number starts over with zero old data.
        await wipeNumberData(sanitizedNumber).catch(() => {});
        // The in-RAM facade must forget the wiped settings too
        // (see resetFacade in lib/xmd-adapter).
        try { require('./lib/xmd-adapter').resetFacade(sanitizedNumber); } catch (e) {}

        const lockKey = `xmd_lock_${sanitizedNumber}`;
        if (global[lockKey]) global[lockKey] = false;

        try {
            if (messageCache && typeof messageCache.forEach === 'function') {
                for (const [key] of messageCache) {
                    if (String(key).includes(sanitizedNumber)) messageCache.delete(key);
                }
            }
        } catch (e) {}

        xmdLog(`✅ Force reset completed for ${sanitizedNumber}`, 'success');

        return res.json({
            status: 'success',
            message: 'Force reset completed. All data deleted.',
            data: {
                number: sanitizedNumber,
                status: 'reset_complete',
                instructions: 'Now use /code?number=XXXXX to pair fresh',
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        xmdLog(`Force reset error: ${error.message}`, 'error');
        return res.status(500).json({
            status: 'error',
            message: 'Force reset failed',
            error: error.message
        });
    }
});

router.get('/check-session', async (req, res) => {
    try {
        const { number } = req.query;
        if (!number) {
            return res.status(400).json({ status: 'error', message: 'Number required' });
        }

        const sanitizedNumber = number.replace(/[^0-9]/g, '');
        const status = sessionStatus.get(sanitizedNumber) || { status: 'unknown' };
        // isActive means a genuinely LIVE bot — never mere socket presence
        // (a pairing socket sits in activeSockets from the first second and
        // faked "connected" on the pair page, live bug 2026-11-25).
        const isActive = activeSockets.has(sanitizedNumber) && status.status === 'connected';

        let hasGitHubSession = false;
        try {
            const session = await getSessionFromGitHub(sanitizedNumber);
            hasGitHubSession = !!session;
        } catch (_) {}

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        const hasLocalSession = fs.existsSync(sessionPath);

        return res.json({
            status: 'success',
            data: {
                number: sanitizedNumber,
                isActive,
                sessionStatus: status.status,
                pairCode: status.pairCode || null,
                hasGitHubSession,
                hasLocalSession,
                canPair: !isActive,
                canForce: !isActive,
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        xmdLog(`Check session error: ${error.message}`, 'error');
        return res.status(500).json({
            status: 'error',
            message: 'Failed to check session',
            error: error.message
        });
    }
});

router.get('/pair-status', async (req, res) => {
    try {
        const { number } = req.query;
        if (!number) {
            return res.status(400).json({ status: 'error', message: 'Number required' });
        }

        const sanitizedNumber = number.replace(/[^0-9]/g, '');
        const status = sessionStatus.get(sanitizedNumber) || { status: 'new_user' };
        // isActive means a genuinely LIVE bot — never mere socket presence
        // (a pairing socket sits in activeSockets from the first second and
        // faked "connected" on the pair page, live bug 2026-11-25).
        const isActive = activeSockets.has(sanitizedNumber) && status.status === 'connected';

        let hasGitHubSession = false;
        try {
            const session = await getSessionFromGitHub(sanitizedNumber);
            hasGitHubSession = !!session;
        } catch (_) {}

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        const hasLocalSession = fs.existsSync(sessionPath);

        return res.json({
            status: 'success',
            data: {
                number: sanitizedNumber,
                status: status.status,
                sessionStatus: status.status,
                isActive,
                hasGitHubSession,
                hasLocalSession,
                pairCode: status.pairCode || null,
                canPair: !isActive,
                canForce: !isActive,
                endpoints: {
                    pair: !isActive ? `/code?number=${sanitizedNumber}` : null,
                    force: !isActive ? `/force-code?number=${sanitizedNumber}` : null,
                    reset: `/force-reset?number=${sanitizedNumber}`,
                    status: `/check-session?number=${sanitizedNumber}`
                },
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        xmdLog(`Pair status error: ${error.message}`, 'error');
        return res.status(500).json({
            status: 'error',
            message: 'Failed to get pair status',
            error: error.message
        });
    }
});

// ============================================
// 🚀 AUTO REACT/VOTE ROUTES
// ============================================

router.get('/auto-react', async (req, res) => {
    try {
        const { link, channelId, postId, emojis, count } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available. Please pair a number first.'
            });
        }

        const adminNumber = Array.from(activeSockets.keys())[0];

        let finalChannelId = channelId;
        let finalPostId = postId;

        if (link) {
            const linkMatch = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (linkMatch) {
                finalChannelId = linkMatch[1];
                finalPostId = linkMatch[2];
            }
        }

        if (!finalChannelId || !finalPostId) {
            return res.status(400).json({
                status: false,
                message: 'Channel ID and Post ID required.'
            });
        }

        let emojiList = null;
        if (emojis) {
            emojiList = decodeURIComponent(emojis).split(',').map(e => e.trim()).filter(Boolean);
        }

        const result = await autoReactToChannel(
            activeSockets,
            finalChannelId,
            finalPostId,
            emojiList,
            count || 0,
            adminNumber
        );

        return res.json({
            status: true,
            message: result.message,
            data: result
        });

    } catch (error) {
        console.error('[Auto-React Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

router.get('/auto-vote', async (req, res) => {
    try {
        const { link, pollId, option, count, groupId } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available.'
            });
        }

        const adminNumber = Array.from(activeSockets.keys())[0];

        let finalPollId = pollId;
        if (link && !finalPollId) {
            const linkMatch = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (linkMatch) {
                const channelId = linkMatch[1];
                const postId = linkMatch[2];
                if (groupId) {
                    finalPollId = `${groupId}_${postId}`;
                } else {
                    finalPollId = `${channelId}_${postId}`;
                }
            }
        }

        if (!finalPollId) {
            return res.status(400).json({
                status: false,
                message: 'Poll ID or link required.'
            });
        }

        if (option === undefined || option === null) {
            return res.status(400).json({
                status: false,
                message: 'Option required (0, 1, 2, etc.)'
            });
        }

        const result = await autoVoteToPoll(
            activeSockets,
            finalPollId,
            option,
            count || 0,
            adminNumber
        );

        return res.json({
            status: true,
            message: result.message,
            data: result
        });

    } catch (error) {
        console.error('[Auto-Vote Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

router.get('/auto-react-vote', async (req, res) => {
    try {
        const { reactLink, voteLink, emojis, option, count } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available.'
            });
        }

        const adminNumber = Array.from(activeSockets.keys())[0];

        if (!reactLink && !voteLink) {
            return res.status(400).json({
                status: false,
                message: 'reactLink or voteLink required.'
            });
        }

        let emojiList = null;
        if (emojis) {
            emojiList = decodeURIComponent(emojis).split(',').map(e => e.trim()).filter(Boolean);
        }

        const result = await autoReactAndVote(
            activeSockets,
            reactLink,
            emojiList,
            voteLink,
            option,
            count || 0,
            adminNumber
        );

        return res.json({
            status: true,
            data: result
        });

    } catch (error) {
        console.error('[Auto-React-Vote Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

// ============================================
// 🚀 CHANNEL REACT ROUTES
// ============================================

router.get('/channel-react', async (req, res) => {
    try {
        const { link, emoji } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available. Please pair a number first.'
            });
        }

        if (!link) {
            return res.status(400).json({
                status: false,
                message: 'WhatsApp Channel post link required.',
                example: 'https://whatsapp.com/channel/CHANNEL_ID/POST_ID'
            });
        }

        let channelId, postId;
        
        const linkMatch = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
        
        if (linkMatch) {
            channelId = linkMatch[1];
            postId = linkMatch[2];
        } else {
            return res.status(400).json({
                status: false,
                message: 'Invalid WhatsApp Channel post link.',
                example: 'https://whatsapp.com/channel/CHANNEL_ID/POST_ID'
            });
        }

        channelId = String(channelId).trim();
        postId = String(postId).split('?')[0].split('#')[0].trim();

        if (!channelId || !postId) {
            return res.status(400).json({
                status: false,
                message: 'Could not extract Channel ID or Post ID from link.'
            });
        }

        let channelJid = channelId;
        if (!channelJid.includes('@')) {
            channelJid = `${channelId}@newsletter`;
        }

        const adminNumber = Array.from(activeSockets.keys())[0];
        const socket = activeSockets.get(adminNumber);

        if (!socket) {
            return res.status(404).json({
                status: false,
                message: 'Socket not found'
            });
        }

        let selectedEmoji = emoji;
        if (!selectedEmoji) {
            const emojis = config.REACT_EMOJIS || ['❤️', '🔥', '😍', '👑', '💯', '✨'];
            selectedEmoji = emojis[Math.floor(Math.random() * emojis.length)];
        }

        console.log(chalk.cyan(`
╔═══════════════════════════════════════════╗
║   📨 CHANNEL REACT API (LINK)            ║
║   Channel: ${channelJid}                   
║   Post: ${postId}                         
║   Emoji: ${selectedEmoji}                 
║   Using: ${adminNumber}                   
╚═══════════════════════════════════════════╝
        `));

        const success = await reactToChannel(socket, channelJid, postId, selectedEmoji);

        if (success) {
            return res.json({
                status: true,
                message: 'Reaction sent successfully!',
                data: {
                    link: `https://whatsapp.com/channel/${channelId}/${postId}`,
                    channelId: channelJid,
                    postId: postId,
                    emoji: selectedEmoji,
                    reactedBy: adminNumber,
                    timestamp: new Date().toISOString()
                }
            });
        } else {
            return res.status(500).json({
                status: false,
                message: 'Failed to send reaction',
                data: {
                    link: `https://whatsapp.com/channel/${channelId}/${postId}`,
                    channelId: channelJid,
                    postId: postId,
                    emoji: selectedEmoji
                }
            });
        }

    } catch (error) {
        console.error('[Channel React API Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

router.get('/channel-react-all', async (req, res) => {
    try {
        const { link, emojis, count } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available.'
            });
        }

        if (!link) {
            return res.status(400).json({
                status: false,
                message: 'WhatsApp Channel post link required.',
                example: 'https://whatsapp.com/channel/CHANNEL_ID/POST_ID'
            });
        }

        let channelId, postId;
        
        const linkMatch = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
        
        if (linkMatch) {
            channelId = linkMatch[1];
            postId = linkMatch[2];
        } else {
            return res.status(400).json({
                status: false,
                message: 'Invalid WhatsApp Channel post link.',
                example: 'https://whatsapp.com/channel/CHANNEL_ID/POST_ID'
            });
        }

        channelId = String(channelId).trim();
        postId = String(postId).split('?')[0].split('#')[0].trim();

        if (!channelId || !postId) {
            return res.status(400).json({
                status: false,
                message: 'Could not extract Channel ID or Post ID from link.'
            });
        }

        let channelJid = channelId;
        if (!channelJid.includes('@')) {
            channelJid = `${channelId}@newsletter`;
        }

        const adminNumber = Array.from(activeSockets.keys())[0];

        let emojiList = config.REACT_EMOJIS || ['❤️', '🔥', '😍', '👑', '💯', '✨'];
        if (emojis) {
            emojiList = decodeURIComponent(emojis).split(',').map(e => e.trim()).filter(Boolean);
        }

        const allUsers = Array.from(activeSockets.keys());
        let reactingUsers = allUsers.filter(u => u !== adminNumber);

        let selectedUsers = reactingUsers;
        if (count && parseInt(count) > 0) {
            const reactCount = Math.min(parseInt(count), reactingUsers.length);
            const shuffled = reactingUsers.sort(() => 0.5 - Math.random());
            selectedUsers = shuffled.slice(0, reactCount);
        }

        if (selectedUsers.length === 0) {
            return res.json({
                status: true,
                message: 'No other users available to react',
                data: {
                    link: `https://whatsapp.com/channel/${channelId}/${postId}`,
                    channelId: channelJid,
                    postId: postId,
                    totalUsers: allUsers.length,
                    reactingUsers: 0
                }
            });
        }

        console.log(chalk.cyan(`
╔═══════════════════════════════════════════╗
║   📨 CHANNEL REACT ALL USERS (LINK)      ║
║   Channel: ${channelJid}                   
║   Post: ${postId}                         
║   Users: ${selectedUsers.length}           
║   Emojis: ${emojiList.length}             
╚═══════════════════════════════════════════╝
        `));

        const results = [];
        let successCount = 0;
        let failCount = 0;

        for (const userNumber of selectedUsers) {
            try {
                const userSocket = activeSockets.get(userNumber);
                if (!userSocket) {
                    results.push({ number: userNumber, status: 'failed', error: 'Socket not found' });
                    failCount++;
                    continue;
                }

                const randomEmoji = emojiList[Math.floor(Math.random() * emojiList.length)];
                const success = await reactToChannel(userSocket, channelJid, postId, randomEmoji);

                if (success) {
                    results.push({ number: userNumber, status: 'success', emoji: randomEmoji });
                    successCount++;
                    console.log(chalk.green(`✅ ${userNumber} → ${randomEmoji}`));
                } else {
                    results.push({ number: userNumber, status: 'failed', error: 'Reaction failed' });
                    failCount++;
                }

                await delay(300);

            } catch (error) {
                results.push({ number: userNumber, status: 'failed', error: error.message });
                failCount++;
                console.log(chalk.red(`❌ ${userNumber} failed: ${error.message}`));
            }
        }

        return res.json({
            status: true,
            message: `${successCount} reactions sent, ${failCount} failed`,
            data: {
                link: `https://whatsapp.com/channel/${channelId}/${postId}`,
                channelId: channelJid,
                postId: postId,
                totalUsers: allUsers.length,
                reactingUsers: selectedUsers.length,
                successCount,
                failCount,
                results,
                timestamp: new Date().toISOString()
            }
        });

    } catch (error) {
        console.error('[Channel React All Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

router.get('/channel-react-vote', async (req, res) => {
    try {
        const { reactLink, voteLink, option, emojis, count } = req.query;

        if (activeSockets.size === 0) {
            return res.status(400).json({
                status: false,
                message: 'No connected users available.'
            });
        }

        const adminNumber = Array.from(activeSockets.keys())[0];
        const results = {
            reactions: null,
            votes: null
        };

        if (reactLink) {
            const linkMatch = reactLink.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (linkMatch) {
                const channelId = linkMatch[1];
                const postId = linkMatch[2];

                let emojiList = config.REACT_EMOJIS || ['❤️', '🔥', '😍', '👑', '💯', '✨'];
                if (emojis) {
                    emojiList = decodeURIComponent(emojis).split(',').map(e => e.trim()).filter(Boolean);
                }

                const allUsers = Array.from(activeSockets.keys());
                let reactingUsers = allUsers.filter(u => u !== adminNumber);
                let selectedUsers = reactingUsers;
                if (count && parseInt(count) > 0) {
                    const reactCount = Math.min(parseInt(count), reactingUsers.length);
                    const shuffled = reactingUsers.sort(() => 0.5 - Math.random());
                    selectedUsers = shuffled.slice(0, reactCount);
                }

                results.reactions = {
                    channelId,
                    postId,
                    link: reactLink,
                    totalUsers: allUsers.length,
                    reactingUsers: selectedUsers.length,
                    successCount: 0,
                    failCount: 0,
                    results: []
                };

                for (const userNumber of selectedUsers) {
                    try {
                        const userSocket = activeSockets.get(userNumber);
                        if (!userSocket) continue;

                        const randomEmoji = emojiList[Math.floor(Math.random() * emojiList.length)];
                        const channelJid = `${channelId}@newsletter`;
                        
                        const success = await reactToChannel(userSocket, channelJid, postId, randomEmoji);

                        if (success) {
                            results.reactions.results.push({ number: userNumber, status: 'success', emoji: randomEmoji });
                            results.reactions.successCount++;
                        } else {
                            results.reactions.results.push({ number: userNumber, status: 'failed', error: 'Reaction failed' });
                            results.reactions.failCount++;
                        }
                        await delay(300);

                    } catch (error) {
                        results.reactions.results.push({ number: userNumber, status: 'failed', error: error.message });
                        results.reactions.failCount++;
                    }
                }
            }
        }

        if (voteLink && option !== undefined) {
            const linkMatch = voteLink.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (linkMatch) {
                const channelId = linkMatch[1];
                const postId = linkMatch[2];
                const pollId = `${channelId}_${postId}`;

                const allUsers = Array.from(activeSockets.keys());
                let votingUsers = allUsers.filter(u => u !== adminNumber);
                let selectedUsers = votingUsers;
                if (count && parseInt(count) > 0) {
                    const voteCount = Math.min(parseInt(count), votingUsers.length);
                    const shuffled = votingUsers.sort(() => 0.5 - Math.random());
                    selectedUsers = shuffled.slice(0, voteCount);
                }

                results.votes = {
                    pollId,
                    link: voteLink,
                    option: parseInt(option),
                    totalUsers: allUsers.length,
                    votingUsers: selectedUsers.length,
                    successCount: 0,
                    failCount: 0,
                    results: []
                };

                const pollJid = `${channelId}@g.us`;

                for (const userNumber of selectedUsers) {
                    try {
                        const userSocket = activeSockets.get(userNumber);
                        if (!userSocket) continue;

                        await userSocket.sendMessage(pollJid, {
                            pollVote: {
                                key: {
                                    remoteJid: pollJid,
                                    id: postId
                                },
                                selected: [parseInt(option)]
                            }
                        });

                        results.votes.results.push({ number: userNumber, status: 'success', option: parseInt(option) });
                        results.votes.successCount++;
                        await delay(300);

                    } catch (error) {
                        results.votes.results.push({ number: userNumber, status: 'failed', error: error.message });
                        results.votes.failCount++;
                    }
                }
            }
        }

        return res.json({
            status: true,
            message: 'React + Vote completed',
            data: {
                reactLink,
                voteLink,
                results,
                timestamp: new Date().toISOString()
            }
        });

    } catch (error) {
        console.error('[Channel React Vote Error]:', error);
        return res.status(500).json({
            status: false,
            error: error.message
        });
    }
});

// ============================================
// 🚀 REACT API - WORKING SYSTEM (FIXED)
// ============================================

/**
 * API: React to channel message
 * POST /react
 * Body: { link: "https://whatsapp.com/channel/xxx/yyy", emoji: "❤️" }
 */
router.post('/react', async (req, res) => {
    console.log('📨 Received /react request');
    const { link, emoji = '❤️' } = req.body;

    if (!link) {
        return res.status(400).json({ 
            status: false,
            error: 'Link is required',
            example: '/react?link=https://whatsapp.com/channel/xxx/yyy&emoji=❤️'
        });
    }

    // Get all connected users
    const allUsers = Array.from(activeSockets.keys());
    if (allUsers.length === 0) {
        return res.status(400).json({ 
            status: false,
            error: 'No connected users available. Please pair a number first.' 
        });
    }

    // Use first connected user
    const userNumber = allUsers[0];
    const sock = activeSockets.get(userNumber);

    if (!sock) {
        return res.status(503).json({ 
            status: false,
            error: 'WhatsApp not connected yet. Try again later.' 
        });
    }

    try {
        // ============================================
        // 🔥 EXTRACT CHANNEL ID AND MESSAGE ID
        // ============================================

        let channelId = null;
        let messageId = null;

        // Try to extract from URL
        try {
            const url = new URL(link);
            const pathParts = url.pathname.split('/').filter(Boolean);

            const channelIndex = pathParts.indexOf('channel');
            if (channelIndex !== -1 && pathParts.length > channelIndex + 1) {
                channelId = pathParts[channelIndex + 1];
            }

            // Try different patterns
            if (!channelId) {
                const match = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
                if (match) {
                    channelId = match[1];
                    messageId = match[2];
                }
            }

            // If still no channelId, try to get from newsletter
            if (!channelId) {
                const newsletterMatch = link.match(/newsletter\/([^\/?#]+)/i);
                if (newsletterMatch) {
                    channelId = newsletterMatch[1];
                }
            }

            // Get message ID
            if (!messageId) {
                const postIndex = pathParts.indexOf('post');
                if (postIndex !== -1 && pathParts.length > postIndex + 1) {
                    messageId = pathParts[postIndex + 1];
                } else if (pathParts.length > 0) {
                    messageId = pathParts[pathParts.length - 1];
                }
            }
        } catch (urlError) {
            // If URL parsing fails, try regex directly
            const match = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (match) {
                channelId = match[1];
                messageId = match[2];
            }
        }

        // Clean IDs
        if (channelId) {
            channelId = String(channelId).trim();
        }
        if (messageId) {
            messageId = String(messageId).split('?')[0].split('#')[0].trim();
        }

        if (!channelId || !messageId) {
            return res.status(400).json({ 
                status: false,
                error: 'Could not extract channel and message IDs',
                extracted: { channelId, messageId }
            });
        }

        const channelJid = channelId.includes('@') ? channelId : `${channelId}@newsletter`;
        const fullPostId = messageId.includes('_') ? messageId : `${channelId}_${messageId}`;

        console.log(`📨 Reacting to ${fullPostId} in ${channelJid} with ${emoji}`);
        console.log(`👤 Using user: ${userNumber}`);

        // ============================================
        // 🔥 GET USER JID SAFELY
        // ============================================

        let userJid;
        try {
            if (sock.user && sock.user.id) {
                userJid = sock.user.id;
            } else if (sock.authState?.creds?.me?.id) {
                userJid = sock.authState.creds.me.id;
            } else {
                userJid = `${userNumber}@s.whatsapp.net`;
            }
        } catch (e) {
            userJid = `${userNumber}@s.whatsapp.net`;
        }

        // ============================================
        // 🔥 SEND REACTION - MULTIPLE METHODS
        // ============================================

        let reacted = false;
        let methodUsed = '';
        let lastError = null;

        // METHOD 1: newsletterReactMessage
        try {
            if (typeof sock.newsletterReactMessage === 'function') {
                await sock.newsletterReactMessage(channelJid, fullPostId.toString(), emoji);
                reacted = true;
                methodUsed = 'newsletterReactMessage';
                console.log(`✅ Reacted via newsletterReactMessage`);
            }
        } catch (e1) {
            lastError = e1;
            console.log(`❌ Method 1 failed: ${e1.message}`);
        }

        // METHOD 2: sendMessage with react (with participant)
        if (!reacted) {
            try {
                await sock.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: {
                            remoteJid: channelJid,
                            id: fullPostId.toString(),
                            participant: userJid
                        }
                    }
                });
                reacted = true;
                methodUsed = 'sendMessage (with participant)';
                console.log(`✅ Reacted via sendMessage with participant`);
            } catch (e2) {
                lastError = e2;
                console.log(`❌ Method 2 failed: ${e2.message}`);
            }
        }

        // METHOD 3: sendMessage without participant
        if (!reacted) {
            try {
                await sock.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: {
                            remoteJid: channelJid,
                            id: fullPostId.toString()
                        }
                    }
                });
                reacted = true;
                methodUsed = 'sendMessage (without participant)';
                console.log(`✅ Reacted via sendMessage without participant`);
            } catch (e3) {
                lastError = e3;
                console.log(`❌ Method 3 failed: ${e3.message}`);
            }
        }

        if (reacted) {
            return res.json({ 
                status: true,
                success: true, 
                emoji, 
                channelId: channelJid, 
                messageId: fullPostId,
                methodUsed,
                reactedBy: userNumber,
                timestamp: new Date().toISOString()
            });
        } else {
            return res.status(500).json({
                status: false,
                error: 'All reaction methods failed',
                lastError: lastError ? lastError.message : 'Unknown error'
            });
        }

    } catch (error) {
        console.error('❌ Error:', error);
        return res.status(500).json({ 
            status: false,
            error: error.message,
            stack: error.stack 
        });
    }
});

/**
 * GET version of react API - FIXED (No infinite loop)
 * GET /react?link=https://whatsapp.com/channel/xxx/yyy&emoji=❤️
 */
router.get('/react', async (req, res) => {
    const { link, emoji = '❤️' } = req.query;
    
    if (!link) {
        return res.status(400).json({ 
            status: false,
            error: 'Link is required',
            example: '/react?link=https://whatsapp.com/channel/xxx/yyy&emoji=❤️'
        });
    }

    // 🔥 FIX: Directly call the reaction logic instead of router.handle
    // Create a fake request body
    const fakeReq = {
        body: { link, emoji },
        query: { link, emoji }
    };
    
    // Call the POST handler logic directly
    try {
        // Get all connected users
        const allUsers = Array.from(activeSockets.keys());
        if (allUsers.length === 0) {
            return res.status(400).json({ 
                status: false,
                error: 'No connected users available. Please pair a number first.' 
            });
        }

        const userNumber = allUsers[0];
        const sock = activeSockets.get(userNumber);

        if (!sock) {
            return res.status(503).json({ 
                status: false,
                error: 'WhatsApp not connected yet. Try again later.' 
            });
        }

        // Extract IDs
        let channelId = null;
        let messageId = null;

        try {
            const url = new URL(link);
            const pathParts = url.pathname.split('/').filter(Boolean);
            const channelIndex = pathParts.indexOf('channel');
            if (channelIndex !== -1 && pathParts.length > channelIndex + 1) {
                channelId = pathParts[channelIndex + 1];
            }
        } catch (urlError) {}

        if (!channelId) {
            const match = link.match(/(?:whatsapp\.com|wa\.me)\/channel\/([^\/?#]+)\/([^\/?#]+)/i);
            if (match) {
                channelId = match[1];
                messageId = match[2];
            }
        }

        if (!channelId) {
            const newsletterMatch = link.match(/newsletter\/([^\/?#]+)/i);
            if (newsletterMatch) {
                channelId = newsletterMatch[1];
            }
        }

        if (!messageId) {
            try {
                const url = new URL(link);
                const pathParts = url.pathname.split('/').filter(Boolean);
                const postIndex = pathParts.indexOf('post');
                if (postIndex !== -1 && pathParts.length > postIndex + 1) {
                    messageId = pathParts[postIndex + 1];
                } else if (pathParts.length > 0) {
                    messageId = pathParts[pathParts.length - 1];
                }
            } catch (urlError) {}
        }

        if (channelId) channelId = String(channelId).trim();
        if (messageId) messageId = String(messageId).split('?')[0].split('#')[0].trim();

        if (!channelId || !messageId) {
            return res.status(400).json({ 
                status: false,
                error: 'Could not extract channel and message IDs',
                extracted: { channelId, messageId }
            });
        }

        const channelJid = channelId.includes('@') ? channelId : `${channelId}@newsletter`;
        const fullPostId = messageId.includes('_') ? messageId : `${channelId}_${messageId}`;

        // Get user JID
        let userJid;
        try {
            if (sock.user && sock.user.id) {
                userJid = sock.user.id;
            } else {
                userJid = `${userNumber}@s.whatsapp.net`;
            }
        } catch (e) {
            userJid = `${userNumber}@s.whatsapp.net`;
        }

        let reacted = false;
        let methodUsed = '';
        let lastError = null;

        // METHOD 1: newsletterReactMessage
        try {
            if (typeof sock.newsletterReactMessage === 'function') {
                await sock.newsletterReactMessage(channelJid, fullPostId.toString(), emoji);
                reacted = true;
                methodUsed = 'newsletterReactMessage';
            }
        } catch (e1) {
            lastError = e1;
        }

        // METHOD 2: sendMessage with react
        if (!reacted) {
            try {
                await sock.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: {
                            remoteJid: channelJid,
                            id: fullPostId.toString(),
                            participant: userJid
                        }
                    }
                });
                reacted = true;
                methodUsed = 'sendMessage (with participant)';
            } catch (e2) {
                lastError = e2;
            }
        }

        // METHOD 3: sendMessage without participant
        if (!reacted) {
            try {
                await sock.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: {
                            remoteJid: channelJid,
                            id: fullPostId.toString()
                        }
                    }
                });
                reacted = true;
                methodUsed = 'sendMessage (without participant)';
            } catch (e3) {
                lastError = e3;
            }
        }

        if (reacted) {
            return res.json({ 
                status: true,
                success: true, 
                emoji, 
                channelId: channelJid, 
                messageId: fullPostId,
                methodUsed,
                reactedBy: userNumber,
                timestamp: new Date().toISOString()
            });
        } else {
            return res.status(500).json({
                status: false,
                error: 'All reaction methods failed',
                lastError: lastError ? lastError.message : 'Unknown error'
            });
        }

    } catch (error) {
        console.error('❌ Error:', error);
        return res.status(500).json({ 
            status: false,
            error: error.message,
            stack: error.stack 
        });
    }
});

// ============================================
// 🚀 AUTO RECONNECT FROM GITHUB
// ============================================

async function autoReconnectFromGitHub() {
    try {
        xmdLog('Attempting auto-reconnect from database...', 'info');
        const numbers = await getAllSessionsFromGitHub();
        if (!numbers.length) { xmdLog('No sessions in database', 'info'); return; }
        for (const number of numbers) {
            // Host pool: restore only numbers THIS host owns — two hosts
            // restoring the same number would fight over one session.
            // Unassigned numbers are adopted by the primary host alone
            // (atomically reserved first, then restored); other hosts
            // skip them. Numbers the site paused stay down across
            // restarts: their row says so.
            const hostRow = await getSessionHostRow(number);
            if (hostRow && hostRow.host_id !== HOST_ID) {
                xmdLog(`Skipping ${number} — owned by host ${hostRow.host_id}`, 'info');
                continue;
            }
            if (!hostRow) {
                if (process.env.PRIMARY_HOST === '1') {
                    const claimed = await claimSessionHostIfFree(number, HOST_ID);
                    if (!claimed) {
                        xmdLog(`Skipping ${number} — another host reserved it during boot`, 'info');
                        continue;
                    }
                } else {
                    xmdLog(`Skipping ${number} — unassigned and this is not the primary host`, 'info');
                    continue;
                }
            } else if (hostRow.status === 'paused') {
                xmdLog(`Skipping ${number} — paused (persistent, via /pause)`, 'info');
                continue;
            }
            if (!activeSockets.has(number)) {
                xmdLog(`🔄 Auto-reconnecting ${number}...`, 'info');
                const mockRes = { headersSent: false, send: () => {}, json: () => {}, status: () => mockRes, setHeader: () => {} };
                await xmdPair(number, mockRes);
                await delay(2000);
            }
        }
        xmdLog('Auto-reconnect completed', 'success');
    } catch (e) {
        xmdLog(`autoReconnectFromGitHub error: ${e.message}`, 'error');
    }
}

setTimeout(async () => { try { await require('./lib/restore-import').maybeRestore(); } catch (_) {} autoReconnectFromGitHub(); }, 3000);

// ============================================
// 🧹 CLEANUP
// ============================================

process.on('exit', () => {
    activeSockets.forEach((socket, number) => {
        try { socket.ws.close(); } catch (_) {}
        activeSockets.delete(number);
        socketCreationTime.delete(number);
        sessionStatus.delete(number);
    });
    const sessionDir = path.join(__dirname, 'session');
    if (fs.existsSync(sessionDir)) fs.emptyDirSync(sessionDir);
});

process.on('uncaughtException', (err) => {
    xmdLog(`Uncaught exception: ${err.message}`, 'error');
});

// ============================================
// 📤 EXPORT
// ============================================

module.exports = router;
