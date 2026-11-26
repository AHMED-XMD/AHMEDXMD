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
            max: 5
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
            // TEMP instrumentation (2026-11-26): self-LID session reads.
            if (type === 'session') {
                for (const id of ids) {
                    if (String(id).startsWith('212962463744239')) {
                        const raw = byId.get(String(id));
                        console.log(`[SELFKEY] get session ${id} found=${raw != null} size=${raw ? raw.length : 0}`);
                    }
                }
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
                            // TEMP instrumentation (2026-11-26, GPT recheck): watch the
                            // bot account's own LID session records — op + size only,
                            // never key material. Remove after the Bad MAC diagnosis.
                            if (String(id).startsWith('212962463744239')) {
                                try {
                                    const ex = await client.query(
                                        'SELECT 1 FROM xmd_signal_keys WHERE number = $1 AND key_type = $2 AND key_id = $3',
                                        [num, type, String(id)]
                                    );
                                    console.log(`[SELFKEY] ${value == null ? 'delete' : 'set'} ${type} ${id} size=${value == null ? 0 : JSON.stringify(value, BufferJSON.replacer).length} existed=${ex.rowCount > 0}`);
                                } catch (_) {}
                            }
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
        }
    };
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

async function getGitHubRateLimit() {
    return null;
}

async function cleanupOldSessions(days = 30) {
    return 0;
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
    isDbEnabled: () => USE_DB
};
