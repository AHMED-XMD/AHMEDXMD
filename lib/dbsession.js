// ============================================================
// AHMED XMD — lib/dbsession.js
// ============================================================
// ============================================
// DATABASE SESSION + FILE STORE (AHMED XMD)
// Drop-in replacement for lib/githubSession.js:
// same exported names and behaviour, but sessions and
// user config files live in Postgres (DATABASE_URL)
// instead of a GitHub repo. File fallback when no DB.
// ============================================
const fs = require('fs');
const path = require('path');

const USE_DB = !!process.env.DATABASE_URL;
let pool = null;
let schemaReady = null;

function getPool() {
    if (!pool) {
        const { Pool } = require('pg');
        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: { rejectUnauthorized: false },
            max: parseInt(process.env.PG_POOL_MAX || '5', 10)
        });
    }
    return pool;
}

function ensureSchema() {
    if (!schemaReady) {
        schemaReady = (async () => {
            const p = getPool();
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_sessions (
                number text PRIMARY KEY,
                creds text NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now()
            )`);
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_files (
                path text PRIMARY KEY,
                content text NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now()
            )`);
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_signal_keys (
                number text NOT NULL,
                key_type text NOT NULL,
                key_id text NOT NULL,
                value text NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (number, key_type, key_id)
            )`);
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_session_hosts (
                number text PRIMARY KEY,
                host_id text NOT NULL,
                status text NOT NULL DEFAULT 'running',
                updated_at timestamptz DEFAULT now()
            )`);
            // Tables created before the status column existed (persistent
            // pause) get it here; IF NOT EXISTS makes this a no-op after.
            await p.query(`ALTER TABLE xmd_session_hosts ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'running'`);
            // AHMED X pre-deploy settings: toggles a user picks on the
            // website BEFORE pairing, stashed by the host that takes the
            // pairing and consumed once by that number's settings facade
            // on its first load (first-deploy-only initialization;
            // ChatGPT recheck 2026-11-27). Keyed by deployment id so two
            // simultaneous attempts for one number never overwrite each
            // other's picks.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_pending_settings (
                deploy_id text PRIMARY KEY,
                number text NOT NULL,
                settings jsonb NOT NULL DEFAULT '{}'::jsonb,
                created_at timestamptz NOT NULL DEFAULT now(),
                expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes')
            )`);
            // .alink dedupe (ChatGPT recheck 2026-11-27): one row per
            // forwarded invite, keyed by a HASH of the invite code (the
            // code itself is a join secret — never stored), 24h expiry.
            // Postgres, not a local file, so dedupe survives restarts
            // and host migrations.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_alink_dedupe (
                number text NOT NULL,
                target_jid text NOT NULL,
                invite_hash text NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
                PRIMARY KEY (number, target_jid, invite_hash)
            )`);
            // .autojoin attempt memory: one row per (number, group) so
            // the bot never re-joins / re-requests the same group in a
            // loop; retried only after 7 days (checked by the caller).
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_autojoin_seen (
                number text NOT NULL,
                group_jid text NOT NULL,
                status text NOT NULL DEFAULT 'joined',
                created_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (number, group_jid)
            )`);
            // Admin pair-log OUTBOX (GPT recheck 2026-11-27): a fresh
            // pairing is recorded here atomically, then delivered to
            // the site webhook asynchronously with bounded retries —
            // never fire-and-forget from the connection handler.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_pair_events (
                event_id text PRIMARY KEY,
                number text NOT NULL,
                payload jsonb NOT NULL,
                delivered boolean NOT NULL DEFAULT false,
                attempts integer NOT NULL DEFAULT 0,
                created_at timestamptz NOT NULL DEFAULT now(),
                last_try_at timestamptz
            )`);
            // .vv restart-proof store (Ahmed's order 2026-11-30):
            // the arrival saver persists each view-once buffer in
            // the SESSION database so it survives restarts and the
            // user can still open it 2-3 days later. Retention is
            // enforced on save: 3 days, newest 100 per number,
            // 100 MB hard cap per number.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_vo_store (
                number text NOT NULL,
                store_key text NOT NULL,
                kind text NOT NULL,
                caption text,
                mimetype text,
                ptt boolean NOT NULL DEFAULT false,
                data bytea NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (number, store_key)
            )`);
        })();
    }
    return schemaReady;
}

// ---------- file fallback ----------
const STORE_DIR = path.join(__dirname, '..', 'session-store');
function filePathFor(p) {
    return path.join(STORE_DIR, p.replace(/[^\w.\-]/g, '_'));
}
function readFileStore(p) {
    try {
        const f = filePathFor(p);
        if (!fs.existsSync(f)) return null;
        return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) { return null; }
}
function writeFileStore(p, data) {
    try {
        fs.mkdirSync(STORE_DIR, { recursive: true });
        fs.writeFileSync(filePathFor(p), JSON.stringify(data, null, 2));
        return true;
    } catch (e) { return false; }
}
function deleteFileStore(p) {
    try { fs.rmSync(filePathFor(p), { force: true }); return true; } catch (e) { return false; }
}

// ============================================
// GENERIC FILE FUNCTIONS (path -> JSON document)
// ============================================
async function getGitHubFile(p) {
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('SELECT content FROM xmd_files WHERE path = $1', [p]);
            if (r.rows.length) return JSON.parse(r.rows[0].content);
            return null;
        }
        return readFileStore(p);
    } catch (error) {
        console.error('[DB] Get file error:', error.message);
        return null;
    }
}

async function saveGitHubFile(p, data, message) {
    try {
        if (USE_DB) {
            await ensureSchema();
            await getPool().query(
                `INSERT INTO xmd_files (path, content, updated_at) VALUES ($1, $2, now())
                 ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`,
                [p, JSON.stringify(data)]
            );
            const mm = /^xmd-settings\/(\d+)\.json$/.exec(p) || /^pair-mode-(\d+)\.json$/.exec(p);
            if (mm) markMirrorDirty(mm[1]);
            return { ok: true };
        }
        return writeFileStore(p, data) ? { ok: true } : null;
    } catch (error) {
        console.error('[DB] Save file error:', error.message);
        return null;
    }
}

async function deleteGitHubFile(p, message) {
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('DELETE FROM xmd_files WHERE path = $1', [p]);
            return r.rowCount > 0;
        }
        return deleteFileStore(p);
    } catch (error) {
        console.error('[DB] Delete file error:', error.message);
        return false;
    }
}

async function listGitHubFiles(directory) {
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('SELECT path FROM xmd_files WHERE path LIKE $1', [directory + '/%']);
            return r.rows.map(row => ({ name: row.path.split('/').pop(), path: row.path }));
        }
        return [];
    } catch (error) {
        return [];
    }
}

async function createGitHubDirectory(directory) {
    return true; // no directories in a key-value store
}

// ============================================
// SESSION FUNCTIONS
// ============================================
// Serialize creds writes per number: a stale socket must never
// overwrite newer creds with an older snapshot (ChatGPT recheck
// 2026-11-25, 515-reconnect race).
const saveQueues = new Map();
function saveSessionToGitHub(number, creds) {
    const key = String(number);
    const prev = saveQueues.get(key) || Promise.resolve();
    const next = prev.then(() => saveSessionNow(number, creds)).catch(() => false);
    saveQueues.set(key, next);
    return next;
}

async function saveSessionNow(number, creds) {
    try {
        if (USE_DB) {
            await ensureSchema();
            await getPool().query(
                `INSERT INTO xmd_sessions (number, creds, updated_at) VALUES ($1, $2, now())
                 ON CONFLICT (number) DO UPDATE SET creds = EXCLUDED.creds, updated_at = now()`,
                [String(number), JSON.stringify(creds)]
            );
            console.log(`[DB] Session saved for ${number}`);
            markMirrorDirty(number);
            return true;
        }
        return writeFileStore(`users/${number}/creds.json`, creds);
    } catch (error) {
        console.error('[DB] Save session error:', error.message);
        return false;
    }
}

async function getSessionFromGitHub(number) {
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('SELECT creds FROM xmd_sessions WHERE number = $1', [String(number)]);
            if (r.rows.length) {
                console.log(`[DB] Session loaded for ${number}`);
                return JSON.parse(r.rows[0].creds);
            }
            return null;
        }
        return readFileStore(`users/${number}/creds.json`);
    } catch (error) {
        console.error('[DB] Get session error:', error.message);
        return null;
    }
}

async function deleteSessionFromGitHub(number) {
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('DELETE FROM xmd_sessions WHERE number = $1', [String(number)]);
            // The Signal keys belong to the same auth state: when the
            // session goes, its encryption state must go too, or a fresh
            // registration would inherit stale keys (the exact creds/keys
            // mismatch behind the Bad MAC floods).
            await getPool().query('DELETE FROM xmd_signal_keys WHERE number = $1', [String(number)]);
            // The backup copy must die with the session: a logged-out
            // bot must never be resurrected by a restore (owner rule
            // 2026-11-29 — no retries on logged-out / removed bots).
            await mirrorDelete(number);
            if (r.rowCount > 0) console.log(`[DB] Session deleted for ${number}`);
            return r.rowCount > 0;
        }
        return deleteFileStore(`users/${number}/creds.json`);
    } catch (error) {
        console.error('[DB] Delete session error:', error.message);
        return false;
    }
}

async function updateActiveSessions(number) {
    return true; // the sessions table itself is the active list
}

async function removeFromActiveSessions(number) {
    return true;
}

async function getAllSessionsFromGitHub() {
    try {
        if (USE_DB) {
            await ensureSchema();
            await restoreMirrorOnce();
            const r = await getPool().query('SELECT number FROM xmd_sessions ORDER BY updated_at ASC');
            return r.rows.map(row => row.number);
        }
        const idx = readFileStore('sessions-index.json');
        return Array.isArray(idx) ? idx : [];
    } catch (error) {
        console.error('[DB] Get sessions error:', error.message);
        return [];
    }
}

async function autoReconnectAllSessions() {
    const numbers = await getAllSessionsFromGitHub();
    console.log(`[DB] Found ${numbers.length} sessions to reconnect`);
    return numbers;
}

// ============================================
// HOST POOL ASSIGNMENTS (AHMED XMD)
// ============================================
// The bot runs on several Heroku apps (hosts) sharing ONE database.
// A number must be owned by exactly ONE host at a time, or two hosts
// would open rival sockets for the same session (conflict / logout).
// xmd_session_hosts records the current owner; hosts claim on pairing
// and on boot (primary only), and release on logout / site request.
// File fallback mode has a single host by definition, so every helper
// is a safe no-op when DATABASE_URL is unset.
async function claimSessionHost(number, hostId) {
    try {
        if (!USE_DB) return false;
        await ensureSchema();
        await getPool().query(
            `INSERT INTO xmd_session_hosts (number, host_id, status, updated_at) VALUES ($1, $2, 'running', now())
             ON CONFLICT (number) DO UPDATE SET host_id = EXCLUDED.host_id, status = 'running', updated_at = now()`,
            [String(number), String(hostId)]
        );
        return true;
    } catch (error) {
        console.error('[DB] Claim session host error:', error.message);
        return false;
    }
}

async function getSessionHost(number) {
    try {
        if (!USE_DB) return null;
        await ensureSchema();
        const r = await getPool().query('SELECT host_id FROM xmd_session_hosts WHERE number = $1', [String(number)]);
        return r.rows.length ? r.rows[0].host_id : null;
    } catch (error) {
        console.error('[DB] Get session host error:', error.message);
        return null;
    }
}

async function releaseSessionHost(number) {
    try {
        if (!USE_DB) return false;
        await ensureSchema();
        const r = await getPool().query('DELETE FROM xmd_session_hosts WHERE number = $1', [String(number)]);
        return r.rowCount > 0;
    } catch (error) {
        console.error('[DB] Release session host error:', error.message);
        return false;
    }
}

async function listNumbersForHost(hostId) {
    try {
        if (!USE_DB) return [];
        await ensureSchema();
        const r = await getPool().query('SELECT number FROM xmd_session_hosts WHERE host_id = $1 ORDER BY updated_at ASC', [String(hostId)]);
        return r.rows.map(row => row.number);
    } catch (error) {
        console.error('[DB] List host numbers error:', error.message);
        return [];
    }
}

// Atomic reservation: insert ONLY if the number has no owner row yet,
// then report whether the row is ours. Two hosts racing to pair the
// same number cannot both win — the loser's INSERT is a no-op and its
// follow-up read names the other host. File fallback has a single
// host by definition, so it always wins.
async function claimSessionHostIfFree(number, hostId) {
    try {
        if (!USE_DB) return true;
        await ensureSchema();
        await getPool().query(
            `INSERT INTO xmd_session_hosts (number, host_id, updated_at) VALUES ($1, $2, now())
             ON CONFLICT (number) DO NOTHING`,
            [String(number), String(hostId)]
        );
        const owner = await getSessionHost(number);
        return owner === String(hostId);
    } catch (error) {
        console.error('[DB] Claim-if-free session host error:', error.message);
        return false;
    }
}

// Full assignment row (owner + run status) for one number, or null.
async function getSessionHostRow(number) {
    try {
        if (!USE_DB) return null;
        await ensureSchema();
        const r = await getPool().query('SELECT host_id, status FROM xmd_session_hosts WHERE number = $1', [String(number)]);
        return r.rows.length ? r.rows[0] : null;
    } catch (error) {
        console.error('[DB] Get session host row error:', error.message);
        return null;
    }
}

// Flip the persistent run status ('running' / 'paused') WITHOUT
// touching the assignment — this is what makes /pause survive a
// restart: boot restore reads the row and skips paused numbers.
async function setSessionHostStatus(number, status) {
    try {
        if (!USE_DB) return false;
        await ensureSchema();
        const r = await getPool().query(
            'UPDATE xmd_session_hosts SET status = $2, updated_at = now() WHERE number = $1',
            [String(number), String(status)]
        );
        return r.rowCount > 0;
    } catch (error) {
        console.error('[DB] Set session host status error:', error.message);
        return false;
    }
}

// ============================================
// PRE-DEPLOY SETTINGS (AHMED X website toggles)
// ============================================
// The ONLY keys the website may preset. Everything else in the
// per-number settings stays bot-controlled; never accept arbitrary
// fields from the deploy request (ChatGPT recheck 2026-11-27).
const DEPLOY_SETTING_KEYS = ['alwaysOnline', 'autoTyping', 'autoRecording', 'autoReact', 'autoStatusView'];

function sanitizeDeploySettings(input) {
    const out = {};
    if (!input || typeof input !== 'object') return out;
    for (const k of DEPLOY_SETTING_KEYS) {
        if (typeof input[k] === 'boolean') out[k] = input[k];
    }
    return out;
}

// Stash one deploy attempt's picks. Keyed by deploy_id (upsert), so a
// retry of the SAME attempt refreshes its own row only.
async function stashPendingSettings(deployId, number, settings) {
    try {
        if (!USE_DB) return false;
        await ensureSchema();
        const clean = sanitizeDeploySettings(settings);
        await getPool().query(
            `INSERT INTO xmd_pending_settings (deploy_id, number, settings)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (deploy_id) DO UPDATE SET number = EXCLUDED.number, settings = EXCLUDED.settings, created_at = now(), expires_at = now() + interval '30 minutes'`,
            [String(deployId), String(number), JSON.stringify(clean)]
        );
        // Opportunistic cleanup of abandoned attempts.
        await getPool().query('DELETE FROM xmd_pending_settings WHERE expires_at < now()');
        return true;
    } catch (error) {
        console.error('[DB] Stash pending settings error:', error.message);
        return false;
    }
}

// Take (and delete) the newest unexpired picks for a number. Deleting
// on consume is the repeat-application guard: a second load, a
// reconnect or a duplicate open event finds nothing and moves on.
async function consumePendingSettings(number) {
    try {
        if (!USE_DB) return null;
        await ensureSchema();
        const r = await getPool().query(
            `DELETE FROM xmd_pending_settings
             WHERE deploy_id = (
                 SELECT deploy_id FROM xmd_pending_settings
                 WHERE number = $1 AND expires_at >= now()
                 ORDER BY created_at DESC LIMIT 1
             )
             RETURNING settings`,
            [String(number)]
        );
        if (!r.rows.length) return null;
        const s = r.rows[0].settings;
        return typeof s === 'string' ? JSON.parse(s) : s;
    } catch (error) {
        console.error('[DB] Consume pending settings error:', error.message);
        return null;
    }
}

// ============================================
// SIGNAL KEY STORE (Postgres) — AHMED XMD
// ============================================
// Baileys auth state has TWO halves: creds (identity) and Signal keys
// (sessions, pre-keys, sender keys, app-state keys, LID mappings).
// Creds already live in Postgres, but the keys used to live only in
// dyno-local files — every restart/deploy wiped them while the creds
// survived, so incoming messages could no longer be decrypted
// ("Bad MAC" floods, bot connected but never responding; ChatGPT
// recheck 2026-11-26). This store persists ALL key types in Postgres
// with the exact get/set contract of Baileys' file store:
// BufferJSON serialization, null value = DELETE, and set() resolves
// only after the writes have committed. Writes are serialized per
// number, same as creds, so an old socket cannot overwrite newer keys.
const signalQueues = new Map();
function enqueueSignalWrite(number, fn) {
    const key = String(number);
    const prev = signalQueues.get(key) || Promise.resolve();
    const next = prev.then(fn, fn).catch((e) => {
        console.error('[DB] Signal write error:', e.message);
    });
    signalQueues.set(key, next);
    return next;
}

function createDbSignalKeyStore(number) {
    const num = String(number);
    const { BufferJSON, proto } = require('@whiskeysockets/baileys');
    return {
        get: async (type, ids) => {
            const data = {};
            if (!ids || !ids.length) return data;
            await ensureSchema();
            const r = await getPool().query(
                'SELECT key_id, value FROM xmd_signal_keys WHERE number = $1 AND key_type = $2 AND key_id = ANY($3)',
                [num, type, ids.map(String)]
            );
            const byId = new Map(r.rows.map((row) => [row.key_id, row.value]));
            for (const id of ids) {
                let value = null;
                const raw = byId.get(String(id));
                if (raw != null) {
                    try { value = JSON.parse(raw, BufferJSON.reviver); } catch (e) { value = null; }
                    if (type === 'app-state-sync-key' && value) {
                        value = proto.Message.AppStateSyncKeyData.fromObject(value);
                    }
                }
                data[id] = value;
            }
            return data;
        },
        set: async (data) => {
            await enqueueSignalWrite(num, async () => {
                await ensureSchema();
                const client = await getPool().connect();
                try {
                    await client.query('BEGIN');
                    for (const type in data) {
                        for (const id in data[type]) {
                            const value = data[type][id];
                            if (value == null) {
                                await client.query(
                                    'DELETE FROM xmd_signal_keys WHERE number = $1 AND key_type = $2 AND key_id = $3',
                                    [num, type, String(id)]
                                );
                            } else {
                                await client.query(
                                    `INSERT INTO xmd_signal_keys (number, key_type, key_id, value, updated_at)
                                     VALUES ($1, $2, $3, $4, now())
                                     ON CONFLICT (number, key_type, key_id)
                                     DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
                                    [num, type, String(id), JSON.stringify(value, BufferJSON.replacer)]
                                );
                            }
                        }
                    }
                    await client.query('COMMIT');
                } catch (e) {
                    try { await client.query('ROLLBACK'); } catch (_) {}
                    throw e;
                } finally {
                    client.release();
                }
            });
            markMirrorDirty(num);
        }
    };
}

// ============================================
// SESSION MIRROR — disaster backup OUTSIDE Heroku (owner order 2026-11-29)
// ============================================
// On 2026-11-29 the pool's shared Heroku Postgres was destroyed together
// with a deleted host app and EVERY session was lost — sessions lived
// only inside Heroku. Now every session is also mirrored to the site's
// own database (POST/GET/DELETE /api/xmd/mirror on the webhook origin,
// same shared secret), which no Heroku incident can touch:
// - creds / signal-key / settings writes mark the number dirty; a
//   debounced flush uploads a full snapshot (creds + signal keys +
//   per-number settings + pair mode + host assignment).
// - on boot, getAllSessionsFromGitHub first pulls this host's snapshots
//   back into an empty local database — a fresh Heroku app (any account)
//   brings its bots back exactly as they were, no re-pairing.
// - logout / session delete removes the mirror copy too, and restores
//   never retry a number that is not in the mirror (owner rule: no
//   retries on logged-out or removed bots).
// The mirror is best-effort by design: every call fails silently so a
// backup outage can never break or block a live bot.
const MIRROR_DEBOUNCE_MS = 45 * 1000;
const mirrorTimers = new Map();
const mirrorFlushing = new Set();
let mirrorRestored = false;

function mirrorOrigin() {
    const u = process.env.SITE_WEBHOOK_URL || '';
    if (!u || !process.env.SITE_WEBHOOK_SECRET) return null;
    try { return new URL(u).origin; } catch (e) { return null; }
}

async function mirrorFetch(method, pathQ, body) {
    const origin = mirrorOrigin();
    if (!origin) return null;
    try {
        const res = await fetch(origin + pathQ, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'x-webhook-secret': process.env.SITE_WEBHOOK_SECRET
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) return null;
        return await res.json().catch(() => ({}));
    } catch (e) {
        return null;
    }
}

function markMirrorDirty(number) {
    if (!USE_DB || !mirrorOrigin()) return;
    const num = String(number);
    if (mirrorTimers.has(num)) return; // a flush is already scheduled
    const t = setTimeout(() => {
        mirrorTimers.delete(num);
        flushMirror(num).catch(() => {});
    }, MIRROR_DEBOUNCE_MS);
    if (t.unref) t.unref();
    mirrorTimers.set(num, t);
}

async function flushMirror(number) {
    const num = String(number);
    if (mirrorFlushing.has(num)) { markMirrorDirty(num); return; }
    mirrorFlushing.add(num);
    try {
        await ensureSchema();
        const p = getPool();
        const s = await p.query('SELECT creds FROM xmd_sessions WHERE number = $1', [num]);
        if (!s.rows.length) return; // gone locally — nothing to back up
        const k = await p.query('SELECT key_type, key_id, value FROM xmd_signal_keys WHERE number = $1', [num]);
        const h = await p.query('SELECT host_id, status FROM xmd_session_hosts WHERE number = $1', [num]);
        const settings = await getGitHubFile(`xmd-settings/${num}.json`).catch(() => null);
        const pairMode = await getGitHubFile(`pair-mode-${num}.json`).catch(() => null);
        await mirrorFetch('POST', '/api/xmd/mirror', {
            number: num,
            host_app: h.rows.length ? h.rows[0].host_id : (process.env.HOST_ID || null),
            host_status: h.rows.length ? h.rows[0].status : 'running',
            creds: s.rows[0].creds,
            signal_keys: k.rows,
            settings,
            pair_mode: pairMode
        });
    } catch (e) {
        // Backup must never break the bot — the real error stays in logs.
        console.error('[MIRROR] flush error:', e.message);
    } finally {
        mirrorFlushing.delete(num);
    }
}

async function mirrorDelete(number) {
    const num = String(number);
    const t = mirrorTimers.get(num);
    if (t) { clearTimeout(t); mirrorTimers.delete(num); }
    await mirrorFetch('DELETE', '/api/xmd/mirror?number=' + encodeURIComponent(num));
}

async function restoreMirrorOnce() {
    if (mirrorRestored) return;
    mirrorRestored = true;
    if (!USE_DB || !mirrorOrigin()) return;
    const host = process.env.HOST_ID || '';
    if (!host) return;
    try {
        const data = await mirrorFetch('GET', '/api/xmd/mirror?host=' + encodeURIComponent(host));
        const list = data && Array.isArray(data.sessions) ? data.sessions : [];
        if (!list.length) return;
        await ensureSchema();
        const p = getPool();
        let restored = 0;
        for (const e of list) {
            const num = String(e.number || '');
            if (!num || !e.creds) continue;
            const cur = await p.query('SELECT 1 FROM xmd_sessions WHERE number = $1', [num]);
            if (cur.rows.length) continue; // a local copy exists and is fresher
            await p.query(
                `INSERT INTO xmd_sessions (number, creds, updated_at) VALUES ($1, $2, now())
                 ON CONFLICT (number) DO NOTHING`,
                [num, typeof e.creds === 'string' ? e.creds : JSON.stringify(e.creds)]
            );
            const keys = Array.isArray(e.signal_keys) ? e.signal_keys : [];
            for (const k of keys) {
                await p.query(
                    `INSERT INTO xmd_signal_keys (number, key_type, key_id, value, updated_at)
                     VALUES ($1, $2, $3, $4, now())
                     ON CONFLICT (number, key_type, key_id) DO NOTHING`,
                    [num, String(k.key_type), String(k.key_id), typeof k.value === 'string' ? k.value : JSON.stringify(k.value)]
                );
            }
            if (e.settings) await saveGitHubFile(`xmd-settings/${num}.json`, e.settings).catch(() => {});
            if (e.pair_mode) await saveGitHubFile(`pair-mode-${num}.json`, e.pair_mode).catch(() => {});
            await p.query(
                `INSERT INTO xmd_session_hosts (number, host_id, status, updated_at) VALUES ($1, $2, $3, now())
                 ON CONFLICT (number) DO NOTHING`,
                [num, host, e.host_status === 'paused' ? 'paused' : 'running']
            );
            restored++;
        }
        if (restored) console.log(`[MIRROR] Restored ${restored} session(s) from backup for host ${host}`);
    } catch (e) {
        console.error('[MIRROR] restore error:', e.message);
    }
}

// One-time migration: if the DB holds no keys for this number yet but
// the local session dir has key files (e.g. a QR-promoted session whose
// auth state was copied as files), seed the DB from them. File names
// follow Baileys' fixFileName: `${type}-${id}.json` with '/' -> '__'
// and ':' -> '-' applied to the whole name; the inversion below is
// exact for every id shape Baileys produces (digits, JIDs, base64).
const SIGNAL_KEY_TYPES = [
    'app-state-sync-version', 'app-state-sync-key', 'sender-key-memory',
    'sender-key', 'lid-mapping', 'pre-key', 'session'
];
async function importSignalKeysFromDir(number, dir) {
    if (!USE_DB) return 0;
    const num = String(number);
    try {
        await ensureSchema();
        const existing = await getPool().query(
            'SELECT 1 FROM xmd_signal_keys WHERE number = $1 LIMIT 1', [num]
        );
        if (existing.rows.length) return 0;
        let files = [];
        try { files = fs.readdirSync(dir); } catch (e) { return 0; }
        let count = 0;
        const client = await getPool().connect();
        try {
            await client.query('BEGIN');
            for (const f of files) {
                if (!f.endsWith('.json') || f === 'creds.json') continue;
                const base = f.slice(0, -5);
                const type = SIGNAL_KEY_TYPES.find((t) => base.startsWith(t + '-'));
                if (!type) continue;
                const rawId = base.slice(type.length + 1).replace(/__/g, '/').replace(/-/g, ':');
                let content = null;
                try {
                    content = fs.readFileSync(path.join(dir, f), 'utf8');
                    JSON.parse(content);
                } catch (e) { continue; }
                await client.query(
                    `INSERT INTO xmd_signal_keys (number, key_type, key_id, value, updated_at)
                     VALUES ($1, $2, $3, $4, now())
                     ON CONFLICT (number, key_type, key_id) DO NOTHING`,
                    [num, type, rawId, content]
                );
                count++;
            }
            await client.query('COMMIT');
        } catch (e) {
            try { await client.query('ROLLBACK'); } catch (_) {}
            console.error('[DB] Signal import error:', e.message);
            return 0;
        } finally {
            client.release();
        }
        if (count) console.log(`[DB] Imported ${count} signal keys for ${num} from local files`);
        return count;
    } catch (error) {
        console.error('[DB] Signal import error:', error.message);
        return 0;
    }
}

// ---------- .alink / .autojoin helpers ----------
// Atomically claim an invite for forwarding: true only for the FIRST
// claim inside the 24h window (the dedupe row IS the claim). A failed
// send never releases the claim — uncertain sends are not retried.
async function claimAlinkInvite(number, targetJid, inviteHash) {
    if (!USE_DB) return true;
    try {
        await ensureSchema();
        const p = getPool();
        await p.query(`DELETE FROM xmd_alink_dedupe WHERE expires_at < now()`);
        const r = await p.query(
            `INSERT INTO xmd_alink_dedupe (number, target_jid, invite_hash)
             VALUES ($1, $2, $3)
             ON CONFLICT (number, target_jid, invite_hash) DO NOTHING
             RETURNING 1`,
            [String(number), String(targetJid), String(inviteHash)]
        );
        return r.rows.length > 0;
    } catch (e) {
        console.error('[DB] claimAlinkInvite error:', e.message);
        return false;
    }
}

async function countAlinkToday(number, targetJid) {
    if (!USE_DB) return 0;
    try {
        await ensureSchema();
        const r = await getPool().query(
            `SELECT COUNT(*)::int AS c FROM xmd_alink_dedupe
             WHERE number = $1 AND target_jid = $2 AND created_at >= date_trunc('day', now())`,
            [String(number), String(targetJid)]
        );
        return r.rows[0]?.c || 0;
    } catch (e) {
        return 0;
    }
}

// Record / read an autojoin attempt. claimAutojoinSeen returns the
// previous row's age in ms, or null when this group was never tried.
async function getAutojoinSeen(number, groupJid) {
    if (!USE_DB) return null;
    try {
        await ensureSchema();
        const r = await getPool().query(
            `SELECT status, created_at FROM xmd_autojoin_seen WHERE number = $1 AND group_jid = $2`,
            [String(number), String(groupJid)]
        );
        if (!r.rows.length) return null;
        return { status: r.rows[0].status, ageMs: Date.now() - new Date(r.rows[0].created_at).getTime() };
    } catch (e) {
        return null;
    }
}

async function markAutojoinSeen(number, groupJid, status) {
    if (!USE_DB) return;
    try {
        await ensureSchema();
        await getPool().query(
            `INSERT INTO xmd_autojoin_seen (number, group_jid, status)
             VALUES ($1, $2, $3)
             ON CONFLICT (number, group_jid) DO UPDATE SET status = EXCLUDED.status, created_at = now()`,
            [String(number), String(groupJid), String(status)]
        );
    } catch (e) {
        console.error('[DB] markAutojoinSeen error:', e.message);
    }
}

async function getGitHubRateLimit() {
    return null;
}

// ---------- pair-log outbox ----------
async function enqueuePairEvent(payload) {
    if (!USE_DB) return false;
    try {
        await ensureSchema();
        await getPool().query(
            'INSERT INTO xmd_pair_events (event_id, number, payload) VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING',
            [String(payload.eventId), String(payload.number), JSON.stringify(payload)]
        );
        return true;
    } catch (e) { return false; }
}

async function claimPendingPairEvents(limit = 5) {
    if (!USE_DB) return [];
    try {
        await ensureSchema();
        const r = await getPool().query(
            `SELECT event_id, payload FROM xmd_pair_events
             WHERE delivered = false AND attempts < 10
               AND (last_try_at IS NULL OR last_try_at < now() - (attempts * interval '30 seconds'))
             ORDER BY created_at ASC LIMIT $1`,
            [limit]
        );
        return r.rows;
    } catch (e) { return []; }
}

async function markPairEventDelivered(eventId) {
    if (!USE_DB) return;
    try {
        await getPool().query('UPDATE xmd_pair_events SET delivered = true WHERE event_id = $1', [String(eventId)]);
    } catch (e) {}
}

async function bumpPairEventAttempt(eventId) {
    if (!USE_DB) return;
    try {
        await getPool().query(
            'UPDATE xmd_pair_events SET attempts = attempts + 1, last_try_at = now() WHERE event_id = $1',
            [String(eventId)]
        );
    } catch (e) {}
}

async function cleanupOldSessions(days = 30) {
    return 0;
}

// ---------- .vv restart-proof store ----------
async function saveVoCopy(number, storeKey, entry) {
    if (!USE_DB || !number || !storeKey || !entry?.buffer?.length) return;
    try {
        await ensureSchema();
        const p = getPool();
        await p.query(
            `INSERT INTO xmd_vo_store (number, store_key, kind, caption, mimetype, ptt, data)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (number, store_key) DO UPDATE SET
               kind = EXCLUDED.kind, caption = EXCLUDED.caption,
               mimetype = EXCLUDED.mimetype, ptt = EXCLUDED.ptt,
               data = EXCLUDED.data, created_at = now()`,
            [String(number), String(storeKey), String(entry.kind || 'image'),
             entry.caption || null, entry.mimetype || null, !!entry.ptt, entry.buffer]
        );
        // Retention: 3 days, newest 100 per number.
        await p.query(
            `DELETE FROM xmd_vo_store WHERE number = $1 AND created_at < now() - interval '3 days'`,
            [String(number)]
        );
        await p.query(
            `DELETE FROM xmd_vo_store WHERE number = $1 AND store_key NOT IN
               (SELECT store_key FROM xmd_vo_store WHERE number = $1 ORDER BY created_at DESC LIMIT 100)`,
            [String(number)]
        );
        // Hard byte cap per number (100 MB): drop the oldest copies
        // until the newest ones fit — the store can never fill the
        // database no matter how many videos arrive.
        await p.query(
            `DELETE FROM xmd_vo_store WHERE number = $1 AND store_key IN
               (SELECT store_key FROM
                  (SELECT store_key, SUM(OCTET_LENGTH(data)) OVER (ORDER BY created_at DESC) AS cum
                   FROM xmd_vo_store WHERE number = $1) t
                WHERE t.cum > 104857600)`,
            [String(number)]
        );
    } catch (e) {
        console.error('[DB] saveVoCopy error:', e.message);
    }
}

async function getVoCopy(number, storeKey) {
    if (!USE_DB || !number || !storeKey) return null;
    try {
        await ensureSchema();
        const p = getPool();
        const r = await p.query(
            `SELECT kind, caption, mimetype, ptt, data FROM xmd_vo_store
             WHERE number = $1 AND store_key = $2 AND created_at > now() - interval '3 days'`,
            [String(number), String(storeKey)]
        );
        if (!r.rows.length) return null;
        const row = r.rows[0];
        return {
            kind: row.kind,
            caption: row.caption || '',
            mimetype: row.mimetype || '',
            ptt: !!row.ptt,
            buffer: row.data,
        };
    } catch (e) {
        console.error('[DB] getVoCopy error:', e.message);
        return null;
    }
}

async function deleteVoCopies(number) {
    if (!USE_DB || !number) return;
    try {
        await ensureSchema();
        await getPool().query(`DELETE FROM xmd_vo_store WHERE number = $1`, [String(number)]);
    } catch (e) {
        console.error('[DB] deleteVoCopies error:', e.message);
    }
}

module.exports = {
    saveSessionToGitHub,
    getSessionFromGitHub,
    deleteSessionFromGitHub,
    getAllSessionsFromGitHub,
    autoReconnectAllSessions,
    getGitHubFile,
    saveGitHubFile,
    deleteGitHubFile,
    listGitHubFiles,
    createGitHubDirectory,
    updateActiveSessions,
    removeFromActiveSessions,
    getGitHubRateLimit,
    cleanupOldSessions,
    createDbSignalKeyStore,
    importSignalKeysFromDir,
    claimSessionHost,
    claimSessionHostIfFree,
    getSessionHost,
    getSessionHostRow,
    setSessionHostStatus,
    releaseSessionHost,
    listNumbersForHost,
    claimAlinkInvite,
    countAlinkToday,
    getAutojoinSeen,
    markAutojoinSeen,
    enqueuePairEvent,
    claimPendingPairEvents,
    markPairEventDelivered,
    bumpPairEventAttempt,
    sanitizeDeploySettings,
    saveVoCopy,
    getVoCopy,
    deleteVoCopies,
    stashPendingSettings,
    consumePendingSettings,
    isDbEnabled: () => USE_DB
};
