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
    cleanupOldSessions
};
