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
const { createSessionLocks, hasRegisteredAuth, isSocketConnected, classifyPairStart, mayRestore, mayReplaceStoredAuth, runBounded } = require('./lib/session-lifecycle');
const sessionLocks = createSessionLocks();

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
const OWNER_NUMBER = config.OWNER_NUMBER || ['923216479192'];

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
    const row = await getSessionHostRow(n);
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
    '120363401537659292@newsletter' // AHMED X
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
const groupMetaCache = require('./lib/group-metadata-scope').createGroupMetadataScope();
const userCache = new SmartCache(200, 300000);

// ========== LIGHT-SYSTEM BOUNDED CACHES (2026-12-04, TEST FIRST) ==========
// Small TTL/LRU maps for Baileys' socket caches. The library defaults
// (NodeCache with no entry cap) grow for the life of the process;
// these stay bounded, and the memory guard below can flush them all.
const _boundedCaches = new Set();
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
        close() { map.clear(); _boundedCaches.delete(cache); },
        mget(keys) { const out = {}; for (const k of keys) out[k] = cache.get(k); return out; },
        mset(entries) { for (const { key, value } of entries) cache.set(key, value); },
        mdel(keys) { for (const k of keys) map.delete(k); },
    };
    _boundedCaches.add(cache);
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
const { parseCommandHead, normalizeInteractiveBody, registeredCommand, dispatchBatch, makeDispatchOnce, allowsCommandMode } =
    require('./lib/command-dispatch-policy');
const dispatchOnce = makeDispatchOnce(makeBoundedCache(2000, 10 * 60 * 1000));
// Shared light socket options for every makeWASocket call.
// getMessage returns ONLY a real sent proto (RAM cache hit, else
// the persisted sent-proto store), and undefined on a miss —
// never an empty substitute.
// shouldSyncHistoryMessage is intentionally NOT set: the library
// default/selective behaviour stays, so protocol-critical LID sync
// still arrives. syncFullHistory stays false.
// Pairing-readiness gate (2026-12-09, Baileys 7.2.0 upgrade): the old
// flow fired requestPairingCode on a blind 1.5-2s timer. Baileys'
// sendRawMessage only checks that the WebSocket is open — a
// companion_hello sent after the WS opens but before the noise
// handshake + registration payload complete leaves as a raw
// unencrypted frame (the noise handler passes data through until the
// transport cipher exists) and poisons the registration: the site
// showed a code, but WhatsApp never notified the phone, and 7.0.1's
// fire-and-forget requestPairingCode hid the failure completely.
// Wait for the first connection.update carrying pairing refs (qr) or
// an open connection; if neither lands in time, fall through anyway
// and let 7.2.0's awaited requestPairingCode surface the server's
// real refusal in the logs.
function waitPairReady(conn, timeoutMs = 30000) {
    return new Promise((resolve) => {
        const startedAt = Date.now();
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            try { conn.ev.off('connection.update', onUpdate); } catch (e) {}
            resolve();
        };
        const onUpdate = (u) => {
            if (u && (u.qr || u.connection === 'open')) finish();
        };
        try { conn.ev.on('connection.update', onUpdate); } catch (e) { resolve(); return; }
        const iv = setInterval(() => {
            if (settled) { clearInterval(iv); return; }
            const elapsed = Date.now() - startedAt;
            // Refs may have been emitted before we started listening:
            // an open WS + a short settle means the registration
            // payload is already on the wire (it precedes the refs).
            if ((conn.ws && conn.ws.isOpen && elapsed >= 1500) || elapsed >= timeoutMs) {
                clearInterval(iv);
                finish();
            }
        }, 250);
    });
}

// Baileys logger: silent EXCEPT app-state sync failures. The stock
// silent logger hid 'app-state page failed' entirely, so .clear
// failing with "collection is not synchronized" showed no reason
// in logs (2026-12-19). Only warn/error lines mentioning app-state
// (or carrying a sync collection name) reach the console.
function makeSocketLogger() {
    const print = (level) => (obj, msg) => {
        try {
            const text = typeof obj === 'string' ? obj : (msg || '')
            const errMsg = obj && obj.err ? String(obj.err.message || obj.err) : ''
            if (!/app-state|app state|syncd|lthash/i.test(text + ' ' + errMsg)) return
            console.error(`[BAILEYS-${level}]`, text, errMsg,
                obj && obj.name ? `collection=${obj.name}` : '',
                obj && obj.attempts ? `attempts=${obj.attempts}` : '',
                obj && obj.version !== undefined ? `version=${obj.version}` : '')
        } catch (e) {}
    }
    const logger = {
        level: 'warn',
        trace: () => {}, debug: () => {}, info: () => {},
        warn: print('warn'), error: print('error'), fatal: print('fatal'),
        child: () => logger,
    }
    return logger
}

const socketRuntime = new WeakMap();
const socketCacheNames = ['msgRetryCounterCache', 'userDevicesCache', 'callOfferCache', 'placeholderResendCache'];
function makeLightSocket(options) {
    const groupScope = groupMetaCache.open();
    const additional = lightSocketOptions(groupScope);
    const caches = socketCacheNames.map(name => additional[name]);
    try {
        const socket = makeWASocket({ ...options, ...additional });
        socketRuntime.set(socket, { caches, facade: null, groupScope });
        socket.ev.on('connection.update', ({ connection }) => {
            if (connection === 'close') closeSocketCaches(socket);
        });
        return socket;
    } catch (e) {
        groupScope.close();
        for (const cache of caches) cache.close();
        throw e;
    }
}
function closeSocketCaches(socket) {
    const state = socketRuntime.get(socket);
    if (!state) return;
    state.groupScope.close();
    for (const cache of state.caches) cache.close();
    state.caches = [];
}
function lightSocketOptions(groupScope) {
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
        // Baileys 7.2.0: the stock recent-message cache dropped to 256
        // entries with no TTL (7.0.x kept 512 for 5 minutes) — pin the
        // old shape so retry resends keep the same first-line coverage.
        recentMessageCache: { maxMessages: 512, ttlMs: 300000 },
        generateHighQualityLinkPreview: false,
        keepAliveIntervalMs: 30000,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        maxMsgRetryCount: 3,
        retryRequestDelayMs: 1000,
        enableAutoSessionRecreation: true,
        syncFullHistory: false,
        msgRetryCounterCache: makeBoundedCache(500, 10 * 60 * 1000),
        // Conservative trims: keep TTLs and leave message retry/placeholder
        // caches unchanged (reconnect and history recovery).
        userDevicesCache: makeBoundedCache(320, 5 * 60 * 1000),
        callOfferCache: makeBoundedCache(100, 5 * 60 * 1000),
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
        cachedGroupMetadata: async (jid) => groupScope.get(jid),
    };
}
// Thresholds depend on the actual dyno plan; leave disabled unless supplied.
const cacheFlushRssMb = Number(process.env.XMD_CACHE_FLUSH_RSS_MB || 0);
const restartRssMb = Number(process.env.XMD_RESTART_RSS_MB || 0);
let sessionShuttingDown = false;
const memoryGuard = setInterval(() => {
    const rssMb = process.memoryUsage().rss / 1048576;
    if (restartRssMb > 0 && rssMb >= restartRssMb) {
        console.warn('[MEM-GUARD] Configured RSS threshold reached; draining');
        void drainSessionRuntime(1);
    } else if (cacheFlushRssMb > 0 && rssMb >= cacheFlushRssMb) {
        flushBoundedCaches();
    }
}, 30000);
memoryGuard.unref();

// ========== ACTIVE SESSIONS ==========
const activeSockets = new Map();
// Logout finalize jobs by number (declared here so xmdPair can wait
// for a logout to finish before an explicit re-pair — 2026-12-17).
const logoutInFlight = new Map();
// MEM watch (2026-12-03, Ahmed's scale question): log process memory
// every 5 min so the per-bot RAM cost is measured, not guessed.
setInterval(() => { try { const m = process.memoryUsage(); console.log(`[MEM] rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB external=${Math.round(m.external / 1048576)}MB buffers=${Math.round(m.arrayBuffers / 1048576)}MB sockets=${activeSockets.size}`); } catch (e) {} }, 300000);
const socketCreationTime = new Map();
const processedMessages = new Set();

// ============================================
// 🔥 FIX: SESSION STATUS TRACKING (ADDED)
// ============================================
const sessionStatus = new Map();
// AHMED-XMD pair-counting fix restored (owner order 2026-12-23, lost in
// the 2026-12-23 live rollout; original 2026-12-12): a FRESH pairing
// never reaches 'open' with a pairing status — WhatsApp closes the
// pairing socket with 515 (restartRequired) right after registration,
// the reconnect enters xmdPair as a restore ('reconnecting'), and QR
// promotion also enters as a restore. So the freshPair gate
// (pre-open status paired/qr_pairing) never fires: no pair-log card,
// counting stops while bots keep pairing. Marker: set when a NEW
// pairing actually starts (code issued / QR mode / QR promotion),
// consumed on the first 'open' within 30 min. Bounded: stale markers
// are swept on set.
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
let reconnectStarts = 0;
const { createExpiryNotification } = require('./lib/expiry-notification');
async function notifySessionExpired(n, strike) {
    if (!process.env.SITE_WEBHOOK_URL || !process.env.SITE_WEBHOOK_SECRET) return;
    const outcome = await strike.notify(() => fetch(process.env.SITE_WEBHOOK_URL, {
        method: 'POST',
        redirect: 'error',
        headers: {
            'Content-Type': 'application/json',
            'x-webhook-secret': process.env.SITE_WEBHOOK_SECRET
        },
        body: JSON.stringify({ number: n, host: HOST_ID, event: 'session_expired' }),
        signal: AbortSignal.timeout(5000),
    }));
    if (auth401Strikes.get(n) !== strike) return;
    if (outcome === 'delivered') xmdLog('Site acknowledged session expiry', 'warning');
    if (outcome === 'rejected' || outcome === 'unavailable') {
        xmdLog('Site did not acknowledge session expiry', 'warning');
    }
}
// NO-ERROR RULE (owner 2026-11-29): the user only pairs — getting
// the app-state key is the BOT's job. If a session connects without
// the key (chatModify commands would fail), keep nudging the
// app-state sync in the background until the phone shares it.
function ensureAppStateKey(conn, number) {
    try {
        const { nudgeAppStateSync, hasAppStateKey } = require('./lib/no-error');
        // AHMED-XMD 2026-12-10 permanent key fix: creds.myAppStateKeyId
        // alone proves nothing — restored sessions reference a keyId
        // whose material was never persisted, and the old check
        // returned early for exactly those broken sessions. Verify
        // the key MATERIAL; if missing, the nudge now sends an
        // APP_STATE_SYNC_KEY_REQUEST to the phone (see lib/no-error).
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
const qrAnon = new Map(); // Anonymous QR attempts; terminal results are retained briefly for clients.
const qrRetention = require('./lib/qr-attempt-retention').createQrAttemptRetention(qrAnon);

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

// One capture store per socket, shared by legacy and feature handlers.
const { captureStoreForSocket, closeCaptureForSocket, adoptCaptureForSocket } = require('./lib/bounded-capture-store');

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

function getConnectionStatus(number, fallback = 'unknown') {
    const n = number.replace(/[^0-9]/g, '');
    const label = sessionStatus.get(n)?.status || fallback;
    const isConnected = isSocketConnected(activeSockets.get(n), label);
    const connectionTime = socketCreationTime.get(n);
    return {
        isConnected,
        status: label === 'connected' && !isConnected ? 'disconnected' : label,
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
    const sanitizedNumber = typeof number === 'string' ? number.replace(/[^0-9]/g, '') : '';
    const respond = (state, payload = { status: state }, http = 200) => {
        if (res && !res.headersSent) {
            if (http !== 200 && typeof res.status === 'function') res.status(http);
            res.json(payload);
        }
        return { state };
    };
    if (!sanitizedNumber) return respond('invalid_number', { error: 'Number required' }, 400);
    if (sessionShuttingDown) return respond('draining', { error: 'Service temporarily unavailable' }, 503);
    const release = sessionLocks.acquire(sanitizedNumber);
    if (!release) return respond('connection_in_progress');

    let createdSocket = null;
    try {
        if (logoutInFlight.has(sanitizedNumber)) return respond('connection_in_progress');
        const existing = activeSockets.get(sanitizedNumber);
        const previousStatus = sessionStatus.get(sanitizedNumber);
        const status = previousStatus?.status;
        if (previousStatus?.restoreRequired) opts = { restoreOnly: true };
        const start = classifyPairStart({
            existing,
            status,
            ageMs: Date.now() - (socketCreationTime.get(sanitizedNumber) || Date.now()),
            explicitlyRequested: opts.explicitRepair,
        });
        if (start === 'already_connected') {
            return respond(start, { status: start, message: 'Number is already connected' });
        }
        if (start === 'connection_in_progress') return respond(start);
        if (start === 'recover_stale') {
            // Only positive closed-transport evidence can retire a previously connected socket.
            // Treat this as a restore, never as permission to issue a fresh code or delete auth.
            opts = { restoreOnly: true };
            await teardownSocketOnly(sanitizedNumber, true);
            sessionStatus.set(sanitizedNumber, {
                ...previousStatus, status: 'disconnected', pairCode: null, restoreRequired: true,
            });
        } else if (start === 'cleanup_attempt') {
            await teardownSocketOnly(sanitizedNumber);
        }

        // Internal reconnects never issue new pair requests or change ownership.
        if (opts.restoreOnly) {
            const row = await getSessionHostRow(sanitizedNumber);
            if (!mayRestore(row, HOST_ID)) return respond('not_owned');
        }
        if (opts.reserveHost || (opts.explicitRepair && !status)) {
            const repair = await resolveCrossHostCorpse(sanitizedNumber);
            if (repair.action === 'reject') return respond('not_owned', { error: 'number_busy_other_host' });
            if (opts.reserveHost) {
                const claim = await claimSessionHostState(sanitizedNumber, HOST_ID);
                if (claim === 'unknown') return respond('retryable', { error: 'Service temporarily unavailable' }, 503);
                if (claim !== 'owned') return respond('not_owned', { error: 'number_busy_other_host' });
            }
        }

        const sessionPath = path.join(__dirname, 'session', `session_${sanitizedNumber}`);
        // Explicit re-pair may replace an auth-error session; automatic
        // backoff never destroys stored authentication, even after 401.
        if (mayReplaceStoredAuth(status, opts.explicitRepair)) {
            await deleteSessionFromGitHub(sanitizedNumber);
            if (fs.existsSync(sessionPath)) await fs.remove(sessionPath);
            sessionStatus.delete(sanitizedNumber);
        }
        const existingSession = await getSessionFromGitHub(sanitizedNumber);

        if (!existingSession) {
            xmdLog(`No GitHub session for ${sanitizedNumber} — new pairing required`, 'info');
            let localRegistered = false;
            try {
                const localCreds = JSON.parse(fs.readFileSync(path.join(sessionPath, 'creds.json'), 'utf8'));
                localRegistered = !!(localCreds && localCreds.me && localCreds.account);
            } catch (e) {}
            if (!localRegistered && opts.restoreOnly) return respond('no_stored_session');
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
        if (opts.restoreOnly && !hasRegisteredAuth(state.creds)) return respond('no_stored_session');
        const logger = pino({ level: 'silent' }); // PERF 2026-12-01: NODE_ENV is unset on Heroku, so this ran at 'debug' and libsignal dumped full session objects (baseKey Buffers) on EVERY signal op — the log flood that starved the event loop and made sends wait seconds.
        // AHMED XMD pairing (2026-12-01, test build): the
        // original Mishu-MD pairing recipe — signal keys stay in the local
        // auth-state files (no DB signal store in this socket) and a FRESH
        // pairing presents the plain Safari identity. Registered sessions
        // keep the Android shift (.vv fix) when they restore.
        const signalStore = state.keys;
        const preRegistered = !!(state.creds && (state.creds.registered || (state.creds.me && state.creds.account)));
        const pairMode = preRegistered ? await resolvePairMode(sanitizedNumber) : 'web';
        const conn = makeLightSocket({
            auth: {
                creds: state.creds,
                // RAM round 2 (2026-12-05): ONE bounded cache layer —
                // the stock makeCacheableSignalKeyStore never evicts.
                keys: makeBoundedKeyStore(signalStore, 3000),
            },
            printQRInTerminal: false,
            logger: makeSocketLogger(),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: preRegistered ? ['Mac OS', 'Android', '13'] : ['Mac OS', 'Safari', '10.15.7'], // Android shift RESTORED 2026-12-03 — web-class A/B proved status non-delivery is NOT class-related (zero status@broadcast on both classes); .vv needs the shift
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            
        });
        createdSocket = conn;
        if (pairMode === 'android') persistPairMode(sanitizedNumber, pairMode);
        wrapSocketI18n(conn, sanitizedNumber);

        socketCreationTime.set(sanitizedNumber, Date.now());
        activeSockets.set(sanitizedNumber, conn);
        const captureFacade = require('./lib/xmd-adapter').getFacade(sanitizedNumber);
        const store = adoptCaptureForSocket(conn, captureFacade, opts.restoreOnly === true);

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
                await waitPairReady(conn);
                const code = await conn.requestPairingCode(sanitizedNumber, nextXmdPairCode());
                markPendingFreshPair(sanitizedNumber);
                xmdLog('Pairing code issued', 'success');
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
                    res.status(500).send({ error: 'Failed to get pairing code', status: 'error', message: 'Please try again.' });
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

        conn.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect } = update;
            if (update.qr) {
                pairQr.set(sanitizedNumber, { qr: update.qr, at: Date.now() });
            }
            if (connection === 'open') {
                if (activeSockets.get(sanitizedNumber) !== conn) return;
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
                
                // Leave channel membership under the WhatsApp user's control.
                // Connecting or restoring this socket never follows channels.

                // START MESSAGE (owner-approved design 2026-12-06): plain
                // image + caption via sendMessage to the user's own inbox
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
                if (activeSockets.get(sanitizedNumber) !== conn || !Array.isArray(msg?.messages) || msg.messages.length === 0) return;
                if (msg.messages.length > 1) return await dispatchBatch(msg, handleUpsert);
                const first = msg.messages[0];
                if (!first) return;
                // History backfill must not trigger visible status receipts or replies.
                if (first.key?.remoteJid === 'status@broadcast' &&
                    (msg.type !== 'notify' || activeSockets.get(sanitizedNumber) !== conn)) return;
                if (msg.type === 'append') {
                    const ts = Number(first.messageTimestamp || 0);
                    if (!ts || Date.now() - ts * 1000 <= 120000) {
                        return await handleUpsert({ ...msg, type: 'notify' });
                    }
                    // Older history remains capture-only. Do not mark its
                    // identity as dispatched in case a real notify follows.
                    try { require('./lib/xmd-features').onUpsert(conn, msg); } catch {}
                    return;
                }
                if (!dispatchOnce(first.key, sanitizedNumber)) return;
                const responseKeys = Object.keys(first.message || {});
                const isInteractive = responseKeys.some((k) =>
                    /ResponseMessage$/.test(k) || k === 'templateButtonReplyMessage');
                // All menu, ping, interactive and typed entries now use
                // the normal session policy and command registry below.
                // AHMED XMD feature layer (anti-delete/edit capture,
                // auto-react, status view, group moderation) — sees
                // every message before the command pipeline runs.
                try { require('./lib/xmd-features').onUpsert(conn, msg); } catch {}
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

                // The per-session feature layer handles live status preferences once.
                if (mek.key?.remoteJid === 'status@broadcast') return;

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

                const m = sms(conn, mek);
                if (quoted) {
                    m.quoted = quoted;
                    m.isReply = isReply;
                    m.repliedType = repliedType;
                }

                const from = mek.key.remoteJid;
                const isGroup = from.endsWith("@g.us");

                const botJid = getBotJid(conn);
                const sender = mek.key.fromMe ? botJid : (mek.key.participant || mek.key.remoteJid);
                const senderNumber = cleanNumber(sender);
                const botNumber = getBotNumber(conn);
                const isMe = mek.key.fromMe || sender === botJid;
                const facade = require('./lib/xmd-adapter').getFacade(botNumber);
                const rawBody = extractMessageBody(mek);
                // A slow DB never strands commands indefinitely. If access policy
                // is unknown, do not guess a public mode or run a command.
                if (await raceTimeout(facade.load(), 2500) !== true) {
                    if (isMe && (isInteractive || rawBody?.startsWith(prefix))) {
                        await conn.sendMessage(from, { text: 'Bot settings are temporarily unavailable. Please try again.' }, { quoted: mek }).catch(() => {});
                    }
                    return;
                }
                const settings = facade.settings;
                const sp = settings.prefix;
                const cmdPrefix = typeof sp === 'string' && sp.length <= 10 ? sp : prefix;
                const selection = isInteractive ? (extractButtonId(mek) || rawBody || ' ') : null;
                const body = normalizeInteractiveBody(rawBody, selection, cmdPrefix, events.commands);
                const _head = parseCommandHead(body, cmdPrefix);
                const isCmd = _head.isCmd;

                if (!mek.key.fromMe && settings.autoReadMessages === true) {
                    // Receipts are optional background work, not a command gate.
                    Promise.resolve().then(() => conn.readMessages([mek.key])).catch(() => {});
                }
                const senderPn = isMe ? null : await resolveSenderPn(conn, mek, sender);
                const isOwner = OWNER_NUMBER.includes(senderNumber) || (senderPn ? OWNER_NUMBER.includes(senderPn) : false) || isMe;
                const sudoHit = Boolean(senderPn && Array.isArray(settings.sudo)
                    && settings.sudo.some(s => cleanNumber(s) === senderPn));
                const isPrivileged = isOwner || sudoHit;
                if (!allowsCommandMode(settings.mode, { isGroup, isPrivileged })) return;
                const pBanned = Array.isArray(settings.banned) ? settings.banned : [];
                if (!isPrivileged && pBanned.some(b => {
                    const d = cleanNumber(String(b));
                    return d && (d === senderNumber || (senderPn && d === senderPn));
                })) return;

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

                if (activeSockets.get(sanitizedNumber) !== conn) return;
                if (isCmd) {
                    const cmdName = _head.cmdName;
                    const cmd = registeredCommand(events.commands, cmdName);

                    if (cmd) {
                        if (cmd.react) {
                            Promise.resolve().then(() => conn.sendMessage(from, { react: { text: cmd.react, key: mek.key } })).catch(() => {});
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
                                prefix: cmdPrefix,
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
                            console.error("[command] An authorized handler failed");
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
        const { observeChatClearAnchors } = require('./lib/chat-clear');
        conn.ev.on('messages.upsert', event => observeChatClearAnchors(conn, event));
        conn.ev.on('messages.upsert', handleUpsert);
        conn.ev.on('messages.upsert', () => { try { const n = (conn.user?.id || '').split(':')[0].split('@')[0]; if (n) lastInboundAt.set(n, Date.now()); } catch {} });
        // Toxic LID seeding (owner order 2026-12-17): learn every
        // LID<->PN pair riding on message keys + lidMapping update
        // events, so .lookup shows the number like Toxic-MD does.
        try {
            const lidResolver = require('./lib/lid-resolver');
            lidResolver.wireLidMappingUpdates(conn);
            lidResolver.wireAllSurfaces(conn);
            conn.ev.on('messages.upsert', ({ messages }) => {
                try { for (const m of messages || []) lidResolver.seedFromKey(conn, m && m.key); } catch {}
            });
        } catch {}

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
        conn.ev.on('groups.update', updates => {
            const local = socketRuntime.get(conn)?.groupScope;
            for (const update of updates || []) if (update?.id) local?.invalidate(update.id);
        });
        conn.ev.on('group-participants.update', async (update) => {
            if (update?.id) socketRuntime.get(conn)?.groupScope?.invalidate(update.id);
            try { await GroupEvents(conn, update); } catch (e) {}
        });

        conn.ev.on('messages.update', async (updates) => {
            try {
                await handleAntiDelete(conn, updates, store, getBotNumber(conn));
            } catch (error) {
                console.error('[ANTIDELETE ERROR]', error.message);
            }
            // Keep legacy lookup before the feature layer consumes the same original.
            try { await require('./lib/xmd-features').onUpdate(conn, updates); } catch {}
        });
        return { state: 'started' };
    } catch (err) {
        xmdLog('Session start failed', 'error');
        if (createdSocket && activeSockets.get(sanitizedNumber) === createdSocket) {
            await teardownSocketOnly(sanitizedNumber);
        }
        return respond('retryable', { error: 'Service temporarily unavailable' }, 503);
    } finally {
        release();
    }
}

// ========== GET CACHED GROUP METADATA ==========
async function getCachedGroupMetadata(conn, jid) {
    const local = socketRuntime.get(conn)?.groupScope;
    const fallback = { participants: [], subject: 'Unknown Group', id: jid };
    if (!local || typeof conn.groupMetadata !== 'function') return fallback;
    const cached = local.get(jid);
    if (cached) return cached;
    const value = await raceTimeout(local.fetch(jid, () => conn.groupMetadata(jid)), 1800);
    return value === RACE_TIMEOUT || !value ? fallback : value;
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

// ========== SOCKET LIFECYCLE ==========
function cancelSessionReconnect(number) {
    const timer = reconnectTimers.get(number);
    if (timer) clearTimeout(timer);
    reconnectTimers.delete(number);
}

function queueSessionReconnect(number, delayMs) {
    if (sessionShuttingDown || reconnectTimers.has(number)) return;
    const attempt = (reconnectFails.get(number) || 0) + 1;
    const wait = delayMs ?? (Math.min(120000, 10000 * attempt) + Math.floor(Math.random() * 15000));
    const timer = setTimeout(async () => {
        if (reconnectTimers.get(number) !== timer) return;
        reconnectTimers.delete(number);
        if (sessionShuttingDown || activeSockets.has(number)) return;
        if (reconnectStarts >= 2) return queueSessionReconnect(number, 2000 + Math.floor(Math.random() * 3000));
        reconnectStarts++;
        try {
            const result = await xmdPair(number, null, 'code', { restoreOnly: true });
            if (result.state === 'retryable' || result.state === 'connection_in_progress') {
                reconnectFails.set(number, attempt);
                queueSessionReconnect(number);
            } else if (result.state !== 'started') {
                reconnectFails.delete(number);
            }
        } finally {
            reconnectStarts--;
        }
    }, wait);
    timer.unref();
    reconnectTimers.set(number, timer);
}

function stopSocketRuntime(number, socket, preserveCapture = false) {
    closeSocketCaches(socket);
    const runtime = socketRuntime.get(socket);
    const facade = runtime?.facade;
    closeCaptureForSocket(socket, facade, preserveCapture);
    if (facade) {
        try {
            const shim = require('./lib/xmd-shim');
            Promise.resolve(shim.stopScheduleRunner?.(facade, socket)).catch(() => {});
            if (facade.sock === socket) {
                shim.stopAlwaysOnline?.(facade);
                facade.sock = null;
            }
        } catch {}
    }
    socketRuntime.delete(socket);
    if (activeSockets.get(number) === socket) {
        pairQr.delete(number);
        lastInboundAt.delete(number);
    }
}

function setupAutoRestart(socket, number) {
    const n = number.replace(/[^0-9]/g, '');
    socket.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (activeSockets.get(n) !== socket || sessionShuttingDown) return;

        if (connection === 'open') {
            cancelSessionReconnect(n);
            reconnectFails.delete(n);
            auth401Strikes.delete(n);
            ensureAppStateKey(socket, n);
            const db = require('./lib/dbsession');
            db.preloadVoCopies(n).catch(() => {});
            db.preloadVoProtos(n).then(rows => {
                if (activeSockets.get(n) !== socket || !rows?.length) return;
                const f = require('./lib/xmd-adapter').getFacade(n);
                require('./lib/xmd-features').warmVoProtos(f, rows);
            }).catch(() => {});
            try {
                const f = require('./lib/xmd-adapter').getFacade(n);
                const runtime = socketRuntime.get(socket);
                if (runtime) runtime.facade = f;
                f.sock = socket;
                const shim = require('./lib/xmd-shim');
                // The scheduler independently loads settings and can recover
                // from an initial DB outage without creating another socket.
                shim.startScheduleRunner?.(f, socket);
                f.load().then(loaded => {
                    if (loaded !== true || activeSockets.get(n) !== socket || f.sock !== socket) return;
                    if (f.settings.alwaysOnline) shim.startAlwaysOnline(f);
                }).catch(() => {});
            } catch {}
            try { require('./lib/chreact').startChreactPoller(socket, n, reactToChannel); } catch {}
            try { require('./lib/react-only-channels').startReactOnlyPoller(socket, n, reactToChannel); } catch {}
            return;
        }

        if (connection !== 'close') return;
        const error = lastDisconnect?.error;
        const statusCode = error?.output?.statusCode;
        const kind = classifyDisconnect(statusCode, error?.message, error?.data);
        const previous = sessionStatus.get(n) || {};
        const carried = { everOpened: !!previous.everOpened, lastOpenedAt: previous.lastOpenedAt };
        const remember = status => sessionStatus.set(n, { ...carried, status, lastActive: Date.now(), pairCode: null });
        const hasStoredIdentity = hasRegisteredAuth(socket.authState?.creds);
        stopSocketRuntime(n, socket, hasStoredIdentity &&
            kind !== 'explicit_logout' && kind !== 'conflict' && statusCode !== 403 && statusCode !== 411);
        if (kind === 'explicit_logout') {
            finalizeLogout(n, socket, { deleteCreds: true, notifySite: true, skipProtocolLogout: true }).catch(() => {});
            return;
        }

        activeSockets.delete(n);
        socketCreationTime.delete(n);
        try { socket.ev.removeAllListeners(); } catch {}
        xmdLog(`Session closed (kind=${kind}, status=${statusCode || 'unknown'})`, 'warning');

        if (kind === 'conflict') { remember('conflict'); return; }
        // Respect a platform restriction. Keep data, no automated retry.
        if (statusCode === 403 || statusCode === 411) { remember('forbidden'); return; }
        if (!previous.everOpened && !hasStoredIdentity) {
            sessionStatus.delete(n);
            return;
        }
        if (statusCode === 401 || String(error?.message || '').includes('401')) {
            remember('auth_error');
            const strike = auth401Strikes.get(n) || { count: 0, firstAt: Date.now(), notify: createExpiryNotification() };
            strike.count++;
            auth401Strikes.set(n, strike);
            if (Date.now() - strike.firstAt > 24 * 3600 * 1000) {
                notifySessionExpired(n, strike).catch(() => {});
            }
            const delays = [30000, 120000, 300000, 600000];
            queueSessionReconnect(n, delays[Math.min(strike.count - 1, delays.length - 1)] + Math.floor(Math.random() * 15000));
            return;
        }
        reconnectFails.set(n, (reconnectFails.get(n) || 0) + 1);
        remember('reconnecting');
        queueSessionReconnect(n);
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
    if (typeof req.query.number !== 'string') return res.status(400).json({ error: 'Number required' });
    stashDeployPicks(req, req.query.number);
    await xmdPair(req.query.number, res, 'code', { explicitRepair: true, reserveHost: true });
});

router.get('/qr-start', async (req, res) => {
    if (typeof req.query.number !== 'string') return res.status(400).json({ error: 'Number required' });
    stashDeployPicks(req, req.query.number);
    await xmdPair(req.query.number, res, 'qr', { explicitRepair: true, reserveHost: true });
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
    const attempt = qrAnon.get(attemptId);
    if (!attempt) return;
    const delayMs = (ms) => new Promise((r) => setTimeout(r, ms));
    let reconnects = 0;
    const MAX_RECONNECTS = 5;
    const wantNumber = (reqNumber || '').replace(/[^0-9]/g, '');
    let cur = null; // { conn, saveCreds, state } of the current generation
    let loadingAuth = null;
    const pendingSaves = new Set();

    const finishDead = async (status) => {
        if (!qrRetention.finish(attemptId, status)) return;
        const closing = cur?.conn;
        cur = null;
        if (closing) {
            try { closeSocketCaches(closing); } catch {}
            try { closing.ev.removeAllListeners(); } catch {}
            try { closing.end(undefined); } catch {}
        }
        // Do not remove the temporary directory underneath queued local writes.
        await Promise.allSettled([loadingAuth, ...pendingSaves]);
        try { await fs.remove(sessionPath); } catch {}
    };

    attempt.expire = finishDead;
    try { await fs.remove(sessionPath); } catch {}
    if (attempt.terminal) return;
    fs.ensureDirSync(sessionPath);
    const pairMode = await resolvePairMode(reqNumber);

    const connectSocket = async () => {
        if (attempt.terminal) return;
        loadingAuth = useMultiFileAuthState(sessionPath);
        const { state, saveCreds } = await loadingAuth;
        loadingAuth = null;
        if (attempt.terminal) return;
        const logger = pino({ level: 'silent' });
        const conn = makeLightSocket({
            auth: {
                creds: state.creds,
                // RAM round 2 (2026-12-05): bounded key cache (see xmdPair).
                keys: makeBoundedKeyStore(state.keys, 3000),
            },
            printQRInTerminal: false,
            logger: makeSocketLogger(),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: ['Mac OS', 'Safari', '10.15.7'],
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            
        });
        wrapSocketI18n(conn, wantNumber);
        cur = { conn, saveCreds, state };
        const att = qrAnon.get(attemptId);
        if (att) att.conn = conn;
        conn.ev.on('creds.update', async () => {
            if (attempt.terminal) return;
            const saving = Promise.resolve().then(saveCreds);
            pendingSaves.add(saving);
            try { await saving; } catch {} finally { pendingSaves.delete(saving); }
            try {
                const a = qrAnon.get(attemptId);
                if (a && !a.terminal && state.creds && state.creds.registered && a.phase === 'qr_pending') {
                    a.phase = 'credentials_received';
                    a.scanned = true;
                }
            } catch (e) {}
        });
        conn.ev.on('connection.update', async (update) => {
            const a = qrAnon.get(attemptId);
            if (!a || a.terminal || a.promoting) return;
            if (update.qr) {
                a.qr = update.qr;
                a.at = Date.now();
            }
            if (update.connection === 'open') {
                a.promoting = true;
                const realNumber = ((conn.user && conn.user.id) || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '');
                if (!realNumber) {
                    await finishDead('error');
                    return;
                }
                if (wantNumber && wantNumber !== realNumber) {
                    await finishDead('error');
                    return;
                }
                const releasePromotion = sessionLocks.acquire(realNumber);
                if (!releasePromotion) { await finishDead('error'); return; }
                a.number = realNumber;
                a.qr = null;
                a.phase = 'promoting';
                try {
                    if (sessionShuttingDown || logoutInFlight.has(realNumber)) {
                        await finishDead('error');
                        return;
                    }
                    const current = activeSockets.get(realNumber);
                    const currentStatus = sessionStatus.get(realNumber)?.status;
                    if (current) {
                        if (isSocketConnected(current, currentStatus)) {
                            await finishDead('connected');
                            a.already = true;
                        } else {
                            await finishDead('error');
                        }
                        return;
                    }

                    let stored = await getSessionFromGitHub(realNumber);
                    const repair = await resolveCrossHostCorpse(realNumber);
                    if (repair.action === 'reject') { await finishDead('error'); return; }
                    if (repair.action === 'replaced') stored = null;
                    if (hasRegisteredAuth(stored) && !mayReplaceStoredAuth(currentStatus, true)) {
                        await finishDead('error');
                        return;
                    }

                    // Ownership comes first: neither disk nor shared session data
                    // may be overwritten if another host wins or DB is unavailable.
                    const { claimWithRetry } = require('./lib/qrClaimRetry');
                    const claim = await claimWithRetry(() => claimSessionHostState(realNumber, HOST_ID), { deadlineMs: 90000 });
                    if (claim.state !== 'owned') { await finishDead('error'); return; }
                    ensureAppStateKey(conn, realNumber);
                    const closed = new Promise(resolve => {
                        const t = setTimeout(() => resolve(false), 4000);
                        conn.ev.on('connection.update', (u) => {
                            if (u.connection === 'close') { clearTimeout(t); resolve(true); }
                        });
                    });
                    try { conn.end(undefined); } catch {}
                    if (!await closed) { await finishDead('error'); return; }
                    await saveCreds();
                    const creds = JSON.parse(await fs.readFile(path.join(sessionPath, 'creds.json'), 'utf8'));
                    if (!hasRegisteredAuth(creds)) { await finishDead('error'); return; }
                    if (creds.me && creds.account && !creds.registered) creds.registered = true;
                    const canonPath = path.join(__dirname, 'session', `session_${realNumber}`);
                    if (stored && mayReplaceStoredAuth(currentStatus, true)) {
                        await deleteSessionFromGitHub(realNumber);
                        if (fs.existsSync(canonPath)) await fs.remove(canonPath);
                    }
                    await fs.copy(sessionPath, canonPath, { overwrite: true });
                    if (!(await saveSessionToGitHub(realNumber, creds))) throw new Error('QR session save failed');
                    if (pairMode === 'android') persistPairMode(realNumber, 'android');
                    sessionStatus.delete(realNumber);
                    try { await fs.remove(sessionPath); } catch {}
                } catch {
                    await finishDead('error');
                    return;
                } finally {
                    releasePromotion();
                }
                markPendingFreshPair(realNumber);
                // Synchronously reacquire the lock in the canonical path
                // before yielding to another in-process operation.
                const started = await xmdPair(realNumber, null, 'code', { restoreOnly: true });
                if (started.state === 'retryable') queueSessionReconnect(realNumber);
                else if (started.state !== 'started' && started.state !== 'already_connected') {
                    await finishDead('error');
                    return;
                }
                const waitOpen = setInterval(() => {
                    if (getConnectionStatus(realNumber).isConnected) {
                        qrRetention.finish(attemptId, 'connected');
                        clearInterval(waitOpen);
                        clearTimeout(waitOpenDeadline);
                    }
                }, 500);
                const waitOpenDeadline = setTimeout(() => {
                    clearInterval(waitOpen);
                    qrRetention.finish(attemptId, 'error');
                }, 120000);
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
                    closeSocketCaches(conn);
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
                    closeSocketCaches(conn);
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
    const entry = qrAnon.get(attemptId);
    entry.expiryTimer = setTimeout(() => {
        const a = qrAnon.get(attemptId);
        if (a === entry && a.status === 'pending' && !a.scanned && !a.promoting && a.phase === 'qr_pending') {
            void a.expire?.('expired');
        }
    }, 5 * 60 * 1000);
    entry.expiryTimer.unref();
    stashDeployPicks(req, reqNumber);
    try {
        await startQrPair(attemptId, reqNumber);
        res.json({ status: 'ok', id: attemptId });
    } catch (e) {
        await entry.expire?.('error');
        qrAnon.delete(attemptId);
        res.status(500).json({ error: 'qr_start_failed' });
    }
});

router.get('/qr-img', async (req, res) => {
    const id = req.query.id || '';
    const qr = qrRetention.image(id);
    if (!qr) return res.status(404).json({ error: 'no_qr' });
    try {
        const buf = await QRCode.toBuffer(qr, { width: 320, margin: 2 });
        if (qrRetention.image(id) !== qr) return res.status(404).json({ error: 'no_qr' });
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
        if (hasRegisteredAuth(conn.authState?.creds)) {
            return res.json({ status: getConnectionStatus(num).isConnected ? 'already_connected' : 'connection_in_progress' });
        }
        if (conn.ws?.isClosed === true) return res.json({ status: 'no_session' });
        const raw = await conn.requestPairingCode(num, nextXmdPairCode());
        markPendingFreshPair(num);
        const code = raw?.match(/.{1,4}/g)?.join('-') || raw;
        return res.json({ status: 'code', code });
    } catch (e) {
        return res.json({ status: 'error', message: e.message });
    }
});


// TEST pair gateway (2026-12-19): mounted only when explicitly enabled on test1.
router.post('/internal/test-pair/:action', async (req, res) => {
    const { createTestPairBoundary } = require('./lib/test-pair-boundary');
    const { createTestPairAdapter } = require('./lib/test-pair-adapter');
    const dbsession = require('./lib/dbsession');
    const mockRes = () => { const r={body:null,statusCode:200}; r.status=(c)=>{r.statusCode=c;return r;}; r.json=(b)=>{r.body=b;return r;}; r.send=(b)=>{r.body=b;return r;}; return r; };
    if (!global.__testPairAdapter) global.__testPairAdapter = createTestPairAdapter({
        dbsession,
        startCode: async (number) => { const r=mockRes(); await xmdPair(number, r, 'code', { explicitRepair:true, reserveHost:true }); return r.body?.code || r.body?.pairCode || null; },
        startQr: async (attemptId, number) => { qrAnon.set(attemptId,{qr:null,at:0,status:'pending',number:null,createdAt:Date.now(),conn:null,phase:'qr_pending',scanned:false,promoting:false,reqNumber:number||null}); await startQrPair(attemptId, number||''); },
        readStatus: async (a) => { const q=qrAnon.get(a.generation); if(q){ if(q.status==='connected'||q.number) return 'linked'; if(q.status==='expired'||q.status==='error') return 'expired'; return 'pending'; } if(a.number && getConnectionStatus(a.number).isConnected) return 'linked'; return 'pending'; },
        readQr: async (a) => { const qr=qrRetention.image(a.generation); if(!qr) return null; return QRCode.toBuffer(qr,{width:320,margin:2}); },
        logout: async (number) => { await finalizeLogout(number, null, { deleteCreds:true, notifySite:false }); },
    });
    const adapter = global.__testPairAdapter;
    const handle = createTestPairBoundary({ enabled: process.env.XMD_TEST_PAIR_ENABLED==='true', appName: process.env.HEROKU_APP_NAME || HOST_ID, getToken: () => process.env.SESSION_MANAGEMENT_TOKEN, adapter });
    const out = await handle({ method:req.method, action:req.params.action, authorization:req.headers.authorization, body:req.body });
    res.status(out.status).set(out.headers); return Buffer.isBuffer(out.body) ? res.send(out.body) : res.json(out.body);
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
router.get('/pair-events', (_req, res) => res.status(403).json({ error: 'forbidden' }));

router.get('/qr-status', (req, res) => {
    const a = qrAnon.get(req.query.id || '');
    if (!a) return res.status(404).json({ error: 'unknown_attempt' });
    res.json({ status: a.status, number: a.number, already: !!a.already, phase: a.phase || 'qr_pending', scanned: !!a.scanned });
});

router.get('/status', (req, res) => {
    if (!Object.hasOwn(req.query || {}, 'number')) return res.json({ totalActive: activeSockets.size });
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const number = req.query.number.replace(/[^0-9]/g, '');
    const s = getConnectionStatus(number);
    return res.json({ isConnected: s.isConnected, sessionStatus: s.status });
});

router.get('/disconnect', async (req, res) => {
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const n = req.query.number.replace(/[^0-9]/g, '');
    if (!activeSockets.has(n)) return res.status(404).json({ error: 'not_found' });
    try {
        await finalizeLogout(n, null, { deleteCreds: true, notifySite: false });
        return res.json({ status: 'success', message: 'Disconnected' });
    } catch {
        return res.status(500).json({ error: 'request_failed' });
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
// /disconnect's teardown minus the credential delete.
async function teardownSocketOnly(n, preserveCapture = false) {
    cancelSessionReconnect(n);
    const socket = activeSockets.get(n);
    if (!socket) return false;
    stopSocketRuntime(n, socket, preserveCapture);
    try { socket.ev.removeAllListeners(); } catch {}
    activeSockets.delete(n);
    socketCreationTime.delete(n);
    sessionStatus.delete(n);
    try { socket.end(undefined); } catch {}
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
        cancelSessionReconnect(n);
        if (socket) stopSocketRuntime(n, socket);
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
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const n = req.query.number.replace(/[^0-9]/g, '');
    try {
        if (!(await setSessionHostStatus(n, 'paused'))) {
            return res.status(503).json({ error: 'Failed to persist pause' });
        }
        const wasActive = await teardownSocketOnly(n);
        return res.json({ status: 'success', state: wasActive ? 'paused' : 'already_paused' });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to pause' });
    }
});

router.get('/resume', async (req, res) => {
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const n = req.query.number.replace(/[^0-9]/g, '');
    try {
        const socket = activeSockets.get(n);
        const previous = sessionStatus.get(n);
        if (socket || previous?.restoreRequired) {
            const label = previous?.status;
            if (isSocketConnected(socket, label)) return res.json({ status: 'success', state: 'already_connected' });
            if (socket && (label !== 'connected' || socket.ws?.isClosed !== true)) {
                return res.json({ status: 'success', state: 'connecting' });
            }
            // The locked start path can recover a closed socket without changing its assignment.
            const result = await xmdPair(n, null, 'code', { restoreOnly: true });
            if (result.state === 'not_owned') return res.status(409).json({ error: 'not_owned' });
            if (result.state === 'no_stored_session') return res.status(404).json({ error: 'no_session' });
            if (result.state === 'already_connected') return res.json({ status: 'success', state: result.state });
            if (result.state === 'started' || result.state === 'connection_in_progress') {
                return res.json({ status: 'success', state: 'connecting' });
            }
            return res.status(503).json({ error: 'temporarily_unavailable' });
        }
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
        xmdPair(n, mockRes, 'code', { restoreOnly: true }).catch((e) => xmdLog(`Resume failed for ${n}: ${e.message}`, 'error'));
        return res.json({ status: 'success', state: 'connecting' });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to resume' });
    }
});

router.get('/release', async (req, res) => {
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const n = req.query.number.replace(/[^0-9]/g, '');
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
    if (!res.locals.sessionOwnerVerified) return res.status(403).json({ error: 'forbidden' });
    const n = req.query.number.replace(/[^0-9]/g, '');
    try {
        const r = await finalizeLogout(n, null, { deleteCreds: true, notifySite: false });
        return res.json({ status: 'success', state: r.state });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to logout' });
    }
});

router.get('/active', (_req, res) => {
    let count = 0;
    for (const n of activeSockets.keys()) {
        if (sessionStatus.get(n)?.status === 'connected') count++;
    }
    return res.json({ count });
});

// AHMED X Ban Checker app (TEST ONLY, owner order 2026-12-16).
// Honest check only: WhatsApp registered hai ya nahi (onWhatsApp).
// Permanent/temporary ban ka koi official signal nahi milta — fake
// claim nahi. Number kahin store/log nahi hota. Rate limit per IP.
const _banCheckHits = new Map();
router.get('/ban-checker', (req, res) => res.sendFile(path.join(__dirname, 'ban-checker.html')));
// AHMED XMD live uptime page (TEST ONLY, owner order 2026-12-16):
// asal live web page — seconds har lamha chalte hain, stats har 2s
// server se fresh aate hain. Koi fake number nahi.
router.get('/uptime', (req, res) => res.sendFile(path.join(__dirname, 'uptime.html')));
router.get('/uptime-stats', (req, res) => {
    try {
        const botsLive = Array.from(activeSockets.keys()).filter((n) => (sessionStatus.get(n) || {}).status === 'connected').length;
        res.set('Cache-Control', 'no-store');
        res.json(require('./lib/uptime-card').gatherStats({ botsLive }));
    } catch (e) { res.status(500).json({ error: 'stats_failed' }); }
});
router.get('/ban-checker-manifest.json', (req, res) => res.sendFile(path.join(__dirname, 'ban-checker-manifest.json')));
router.get('/ban-checker-sw.js', (req, res) => res.sendFile(path.join(__dirname, 'ban-checker-sw.js')));
router.get('/ban-check', async (req, res) => {
    try {
        const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
        const now = Date.now();
        const hits = (_banCheckHits.get(ip) || []).filter((t) => now - t < 60000);
        if (hits.length >= 10) return res.status(429).json({ status: 'rate_limited' });
        hits.push(now);
        _banCheckHits.set(ip, hits);
        if (_banCheckHits.size > 5000) _banCheckHits.clear();

        const num = String(req.query.number || '').replace(/\D/g, '');
        if (num.length < 7 || num.length > 15) return res.status(400).json({ status: 'invalid_number' });

        // Koi connected bot socket chahiye onWhatsApp ke liye.
        let sock = null;
        for (const [n, s] of activeSockets.entries()) {
            if ((sessionStatus.get(n) || {}).status === 'connected' && s && typeof s.onWhatsApp === 'function') { sock = s; break; }
        }
        if (!sock) return res.json({ status: 'engine_offline' });

        const withTimeout = (p, ms) => Promise.race([
            Promise.resolve(p).catch(() => null),
            new Promise((r) => setTimeout(() => r(null), ms)),
        ]);
        const result = await withTimeout(sock.onWhatsApp(num), 15000);
        const hit = Array.isArray(result) ? result[0] : result;
        if (!hit || typeof hit.exists !== 'boolean') return res.json({ status: 'check_failed' });
        if (!hit.exists) return res.json({ status: 'not_on_whatsapp' });

        const jid = hit.jid || `${num}@s.whatsapp.net`;
        const [dp, st] = await Promise.all([
            withTimeout(sock.profilePictureUrl(jid, 'image'), 6000),
            withTimeout(sock.fetchStatus(jid), 6000),
        ]);
        const about = st && st.status ? String(st.status).slice(0, 80) : null;
        return res.json({ status: 'active', profilePicture: !!dp, about });
    } catch (e) {
        return res.json({ status: 'check_failed' });
    }
});

router.get('/ram', (req, res) => {
    const m = process.memoryUsage();
    let antiCapture = null;
    try {
        let entries = 0, stored = 0, skipped = 0, dropped = 0;
        for (const socket of activeSockets.values()) {
            const st = captureStoreForSocket(socket);
            entries += st.messages.size;
            stored += st.stats.stored;
            skipped += st.stats.skipped;
            dropped += st.stats.dropped;
        }
        antiCapture = { entries, stored, skipped, dropped, facadeCached: entries };
    } catch (e) {}
    res.json({
        status: 'success',
        rssMb: Math.round(m.rss / 1048576),
        heapUsedMb: Math.round(m.heapUsed / 1048576),
        heapTotalMb: Math.round(m.heapTotal / 1048576),
        activeSessions: activeSockets.size,
        boundedCaches: _boundedCaches.size,
        antiCapture
    });
});

router.get('/ping', (req, res) => res.json({
    status: 'active',
    message: `${BOT_NAME} is running 🔥`,
    activeSessions: activeSockets.size
}));

router.get('/users', (_req, res) => res.json({
    status: 'success',
    data: { totalUsers: activeSockets.size },
}));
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
        const conn = makeLightSocket({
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
            logger: makeSocketLogger(),
            emitOwnEvents: false,
            fireInitQueries: true,
            markOnlineOnConnect: true,
            browser: (state.creds && (state.creds.registered || (state.creds.me && state.creds.account))) ? ['Mac OS', 'Android', '13'] : ['Mac OS', 'Safari', '10.15.7'], // Android shift restored 2026-12-03 (see xmdPair note)
            ...(pairMode === 'android' ? { companionMode: 'android' } : {}),
            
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

        await waitPairReady(conn);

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
                // Baileys 7.2.0 throws the server's real refusal (7.0.1
                // swallowed it): a rate-overlimit refusal only gets
                // longer if we keep hammering — stop and surface it.
                if (/overlimit/i.test(error.message || '')) break;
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
        const status = sessionStatus.get(sanitizedNumber) || {};
        const connection = getConnectionStatus(sanitizedNumber);
        const isActive = connection.isConnected;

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
                sessionStatus: connection.status,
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
        const status = sessionStatus.get(sanitizedNumber) || {};
        const connection = getConnectionStatus(sanitizedNumber, 'new_user');
        const isActive = connection.isConnected;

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
                status: connection.status,
                sessionStatus: connection.status,
                isActive,
                hasGitHubSession,
                hasLocalSession,
                lastActive: status.lastActive || null,
                everOpened: !!status.everOpened,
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

async function restoreHostSessions(attempt = 0) {
    if (sessionShuttingDown) return;
    try {
        const primary = process.env.PRIMARY_HOST === '1';
        // Keep the existing store selection and public DB interface.
        // An empty legacy result can also mean an unavailable store.
        const numbers = await getAllSessionsFromGitHub();
        if (!numbers.length) {
            if (attempt < 3) queueHostRestore(attempt + 1);
            return;
        }
        const limit = Math.max(1, Math.min(4, Number.parseInt(process.env.XMD_BOOT_CONCURRENCY, 10) || 2));
        let enrolled = 0;
        await runBounded(numbers, limit, async (number) => {
            if (sessionShuttingDown || activeSockets.has(number)) return;
            try {
                const row = await getSessionHostRow(number);
                if (row && !mayRestore(row, HOST_ID)) return;
                if (!row) {
                    // Claim only if the existing store confirms a free
                    // slot; never adopt another host's known assignment.
                    if (!primary || !(await claimSessionHostIfFree(number, HOST_ID))) return;
                    if (!mayRestore(await getSessionHostRow(number), HOST_ID)) return;
                }
                enrolled++;
                const result = await xmdPair(number, null, 'code', { restoreOnly: true });
                if (result.state === 'retryable') queueSessionReconnect(number);
            } catch {
                if (attempt < 3) queueHostRestore(attempt + 1);
            }
        });
        xmdLog(`Host restore pass processed ${enrolled} enrolled sessions`, 'info');
    } catch {
        xmdLog('Host restore storage unavailable; retrying', 'warning');
        if (attempt < 3) queueHostRestore(attempt + 1);
    }
}

let hostRestoreTimer = null;
function queueHostRestore(attempt) {
    if (sessionShuttingDown || hostRestoreTimer) return;
    const wait = Math.min(60000, 3000 * (2 ** Math.min(attempt, 6))) + Math.floor(Math.random() * 1000);
    hostRestoreTimer = setTimeout(() => {
        hostRestoreTimer = null;
        void restoreHostSessions(attempt);
    }, wait);
    hostRestoreTimer.unref();
}
queueHostRestore(0);

async function drainSessionRuntime(exitCode) {
    if (sessionShuttingDown) return;
    sessionShuttingDown = true;
    clearTimeout(hostRestoreTimer);
    clearInterval(memoryGuard);
    for (const n of reconnectTimers.keys()) cancelSessionReconnect(n);
    const cutoff = setTimeout(() => process.exit(exitCode), 20_000);
    try {
        const shim = require('./lib/xmd-shim');
        const scheduled = shim.stopAllScheduleRunners?.();
        await Promise.allSettled([scheduled]);
        await Promise.allSettled([...activeSockets.keys()].map(teardownSocketOnly));
    } finally {
        clearTimeout(cutoff);
        process.exit(exitCode);
    }
}
process.once('SIGTERM', () => { void drainSessionRuntime(0); });
process.once('SIGINT', () => { void drainSessionRuntime(0); });
process.once('uncaughtException', () => {
    xmdLog('Uncaught process error; draining before restart', 'error');
    void drainSessionRuntime(1);
});

// ============================================
// 📤 EXPORT
// ============================================

module.exports = router;
