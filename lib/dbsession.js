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
const zlib = require('zlib');

// AHMED-XMD 2026-12-02: XMD_DATABASE_URL points every app at the ONE
// shared Heroku Postgres (an app's own DATABASE_URL add-on var cannot
// be repointed via the API — it is add-on managed).
const USE_DB = !!(process.env.XMD_DATABASE_URL || process.env.DATABASE_URL);
let pool = null;
let schemaReady = null;
// Generation fencing (TEST adapter 2026-12-19): every queued save captures
// the generation active at enqueue time; a tombstoned generation writes
// nothing, so a queued save cannot resurrect a logged-out session.
const _genByNumber = new Map();
const _tombstoned = new Set();
function currentGeneration(number){ return _genByNumber.get(String(number)) || null; }
function reserveGeneration(number, gen){ _genByNumber.set(String(number), gen); _tombstoned.delete(gen); return gen; }
function isGenerationActive(number, gen){ return !!gen && !_tombstoned.has(gen) && _genByNumber.get(String(number))===gen; }
async function consumeGenerationAtomically(number, gen){
  const num=String(number);
  if(!isGenerationActive(num,gen)) return false;
  if(USE_DB){
    await ensureSchema();
    const client=await getPool().connect();
    try{
      await client.query('BEGIN');
      await client.query(`CREATE TABLE IF NOT EXISTS xmd_session_generations (number text PRIMARY KEY, generation text NOT NULL, tombstoned boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now())`);
      const r=await client.query('SELECT generation,tombstoned FROM xmd_session_generations WHERE number=$1 FOR UPDATE',[num]);
      if(r.rows.length && (r.rows[0].generation!==gen || r.rows[0].tombstoned)){ await client.query('ROLLBACK'); return false; }
      await client.query(`INSERT INTO xmd_session_generations(number,generation,tombstoned,updated_at) VALUES($1,$2,true,now()) ON CONFLICT(number) DO UPDATE SET generation=EXCLUDED.generation,tombstoned=true,updated_at=now()`,[num,gen]);
      await client.query('COMMIT');
    }catch(e){ try{await client.query('ROLLBACK');}catch(_){} throw e; } finally{ client.release(); }
  }
  _tombstoned.add(gen);
  if(_genByNumber.get(num)===gen) _genByNumber.delete(num);
  return true;
}


// ============================================
// MONGODB SESSION STORE (Ahmed's architecture order 2026-12-01)
// When MONGODB_URI is set, the WhatsApp AUTH STATE — creds and
// Signal keys, the two halves that must never be separated —
// lives in MongoDB Atlas, OUTSIDE Heroku, so deleting every
// Heroku app can no longer kill a single session. Values are
// gzip-compressed before storage (sessions are small; the free
// 512 MB tier then holds many thousands of bots). Everything
// else (host claims, files, pair events, VO store) stays in
// Postgres as before. Reads fall back to Postgres, so existing
// sessions migrate organically: first load reads Postgres, the
// next save lands in Mongo. A Mongo write failure falls back
// to a Postgres write — a save is never lost.
// ============================================
const USE_MONGO = !!process.env.MONGODB_URI;
let mongoDbPromise = null;

function getMongoDb() {
    if (!mongoDbPromise) {
        mongoDbPromise = (async () => {
            const { MongoClient } = require('mongodb');
            const client = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 5 });
            await client.connect();
            console.log('[MONGO] Connected — auth state store is MongoDB');
            return client.db(process.env.MONGODB_DB || 'ahmedxmd');
        })().catch((e) => {
            mongoDbPromise = null;
            throw e;
        });
    }
    return mongoDbPromise;
}

function packValue(str) {
    return zlib.gzipSync(Buffer.from(String(str), 'utf8'));
}

function unpackValue(bin) {
    const buf = Buffer.isBuffer(bin) ? bin : Buffer.from(bin.buffer || bin.value());
    return zlib.gunzipSync(buf).toString('utf8');
}

function getPool() {
    if (!pool) {
        const { Pool } = require('pg');
        pool = new Pool({
            connectionString: process.env.XMD_DATABASE_URL || process.env.DATABASE_URL,
            ssl: { rejectUnauthorized: false },
            max: parseInt(process.env.PG_POOL_MAX || '5', 10),
            // Dispatch-stall fix 2026-12-05: the pool had NO timeouts,
            // so any Postgres slowness queued every cache-miss read
            // indefinitely and parked command dispatch fleet-wide per
            // app. A timed-out read now degrades to a cache miss.
            connectionTimeoutMillis: parseInt(process.env.PG_CONN_TIMEOUT_MS || '5000', 10),
            query_timeout: parseInt(process.env.PG_QUERY_TIMEOUT_MS || '15000', 10),
            statement_timeout: parseInt(process.env.PG_STATEMENT_TIMEOUT_MS || '15000', 10),
            idleTimeoutMillis: 30000
        });
        // Idle-client errors must never crash the bot (pg emits
        // 'error' on the pool for idle clients; unhandled it throws).
        pool.on('error', (e) => console.error('[DB] pool idle client error:', e.message));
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
            // enforced on save: 3 days, newest 100 per number.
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
            // Proto-only .vv persistence (Ahmed's order 2026-12-04):
            // the arrival PROTO record (KBs of JSON — never media
            // bytes) persisted so .vv survives restarts. Before this,
            // protos lived only in RAM and every restart/dyno cycle
            // turned pre-restart view-once into "Expired". Retention
            // enforced on save: 3 days, newest 120 per number (the
            // same bounds as the RAM proto store).
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_vo_protos (
                number text NOT NULL,
                msg_id text NOT NULL,
                proto jsonb NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (number, msg_id)
            )`);
            // Sent-proto persistence for getMessage (retry fix
            // 2026-12-05): the bot's OWN sent message protos (JSON —
            // never media bytes) so a WhatsApp retry receipt can
            // still be answered after a restart; before this, the
            // proto lived only in a 150-slot RAM cache shared by
            // every number on the app, and a miss left the peer on
            // "Waiting for this message". Same bounds as the VO
            // proto store: 3 days, newest 120 per number.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_sent_protos (
                number text NOT NULL,
                msg_id text NOT NULL,
                proto jsonb NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (number, msg_id)
            )`);
            // Per-number bot settings (owner order 2026-12-02): the
            // whole settings object as one JSONB row — RAM cache in
            // the adapter, Postgres is the durable copy that
            // survives restarts. Wiped on session death (re-pair
            // starts fresh) — unlike VO copies, which survive.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_settings (
                number text PRIMARY KEY,
                settings jsonb NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now()
            )`);
            // .chreact job queue (owner order 2026-12-06): the owner
            // queues a channel post once (from the test bot's command);
            // every bot polls for jobs it has not done and reacts.
            // Jobs live 24h; the done table is the per-bot receipt.
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_chreact_jobs (
                id serial PRIMARY KEY,
                channel_jid text NOT NULL,
                server_id text NOT NULL,
                emoji text,
                created_by text,
                created_at timestamptz NOT NULL DEFAULT now()
            )`);
            await p.query(`CREATE TABLE IF NOT EXISTS xmd_chreact_done (
                job_id int NOT NULL,
                bot_number text NOT NULL,
                reacted_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (job_id, bot_number)
            )`);
            // Data API grants for Supabase-hosted databases (rule from
            // 2026-10-30: new public tables get NO automatic grants).
            // Wrapped so a database WITHOUT the Supabase roles (plain
            // Heroku Postgres) simply skips them — never a boot error.
            await p.query(`DO $$ BEGIN
                GRANT SELECT ON public.xmd_chreact_jobs TO anon;
                GRANT SELECT, INSERT, UPDATE, DELETE ON public.xmd_chreact_jobs TO authenticated;
                GRANT SELECT, INSERT, UPDATE, DELETE ON public.xmd_chreact_jobs TO service_role;
                GRANT SELECT ON public.xmd_chreact_done TO anon;
                GRANT SELECT, INSERT, UPDATE, DELETE ON public.xmd_chreact_done TO authenticated;
                GRANT SELECT, INSERT, UPDATE, DELETE ON public.xmd_chreact_done TO service_role;
            EXCEPTION WHEN OTHERS THEN NULL;
            END $$`);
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
// ============================================
// RAM FILE STORE (Ahmed's order 2026-12-02: session-only database)
// Per-number files (settings, rank, pair-mode) live in PROCESS
// MEMORY only — like file-based bots, they reset to
// defaults on restart. The database holds ONLY auth sessions
// (creds + signal keys) and host claims, so a logout/wipe that
// deletes the session leaves nothing behind anywhere.
// ============================================
const _ramFiles = new Map();
function _ramClone(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
}

async function getGitHubFile(p) {
    return _ramFiles.has(p) ? _ramClone(_ramFiles.get(p)) : null;
}

async function saveGitHubFile(p, data, message) {
    _ramFiles.set(p, _ramClone(data));
    return { ok: true };
}

async function deleteGitHubFile(p, message) {
    return _ramFiles.delete(p);
}

async function listGitHubFiles(directory) {
    const out = [];
    for (const p of _ramFiles.keys()) {
        if (p.startsWith(directory + '/')) out.push({ name: p.split('/').pop(), path: p });
    }
    return out;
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
    const gen = currentGeneration(key);
    const prev = saveQueues.get(key) || Promise.resolve();
    const next = prev.then(() => (gen && !isGenerationActive(key, gen)) ? false : saveSessionNow(number, creds)).catch(() => false);
    saveQueues.set(key, next);
    return next;
}

async function saveSessionNow(number, creds) {
    const json = JSON.stringify(creds);
    if (USE_MONGO) {
        try {
            const db = await getMongoDb();
            await db.collection('sessions').updateOne(
                { _id: String(number) },
                { $set: { creds: packValue(json), updatedAt: new Date() } },
                { upsert: true }
            );
            console.log(`[MONGO] Session saved for ${number}`);
            return true;
        } catch (error) {
            console.error('[MONGO] Save session error (falling back to Postgres):', error.message);
        }
    }
    try {
        if (USE_DB) {
            await ensureSchema();
            await getPool().query(
                `INSERT INTO xmd_sessions (number, creds, updated_at) VALUES ($1, $2, now())
                 ON CONFLICT (number) DO UPDATE SET creds = EXCLUDED.creds, updated_at = now()`,
                [String(number), json]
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
    if (USE_MONGO) {
        try {
            const db = await getMongoDb();
            const doc = await db.collection('sessions').findOne({ _id: String(number) });
            if (doc && doc.creds) {
                console.log(`[MONGO] Session loaded for ${number}`);
                return JSON.parse(unpackValue(doc.creds));
            }
        } catch (error) {
            console.error('[MONGO] Get session error (falling back to Postgres):', error.message);
        }
    }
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

// The registrationId of the stored creds, or null. A fresh pairing
// always generates a NEW registrationId, while ordinary creds saves
// (key rotations) keep it — so it tells a re-pair apart from the old
// session merely re-saving itself. Used by the logout finalizer's
// late-wipe guard (2026-12-03).
async function getSessionRegistrationId(number) {
    try {
        const creds = await getSessionFromGitHub(String(number).replace(/[^0-9]/g, ''));
        if (!creds) return null;
        return (creds.registrationId !== undefined && creds.registrationId !== null) ? creds.registrationId : null;
    } catch (e) { return null; }
}

async function deleteSessionFromGitHub(number) {
    // Logout rule (Ahmed): a deleted session must die in EVERY
    // store — Mongo and Postgres — or it could resurrect later.
    let deleted = false;
    if (USE_MONGO) {
        try {
            const db = await getMongoDb();
            const r = await db.collection('sessions').deleteOne({ _id: String(number) });
            await db.collection('signal_keys').deleteMany({ number: String(number) });
            if (r.deletedCount > 0) {
                console.log(`[MONGO] Session deleted for ${number}`);
                deleted = true;
            }
        } catch (error) {
            console.error('[MONGO] Delete session error:', error.message);
        }
    }
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('DELETE FROM xmd_sessions WHERE number = $1', [String(number)]);
            // The Signal keys belong to the same auth state: when the
            // session goes, its encryption state must go too, or a fresh
            // registration would inherit stale keys (the exact creds/keys
            // mismatch behind the Bad MAC floods).
            await getPool().query('DELETE FROM xmd_signal_keys WHERE number = $1', [String(number)]);
            if (r.rowCount > 0) {
                console.log(`[DB] Session deleted for ${number}`);
                deleted = true;
            }
            return deleted;
        }
        return deleted || deleteFileStore(`users/${number}/creds.json`);
    } catch (error) {
        console.error('[DB] Delete session error:', error.message);
        return deleted;
    }
}

// ============================================
// 🧹 FULL NUMBER WIPE (Ahmed's order 2026-12-01)
// Explicit logout deletes EVERYTHING a number owns, in every
// store, so a later re-pair starts 100% clean and no stale
// state (above all a saved pair-mode=android file — the trap
// that poisoned Ahmed's own pairing all day on 2026-12-01)
// can leak into the new pairing. This is ONLY for explicit
// logout: the 401/session-death path never calls this (dead
// creds stay quarantined there by the 2026-11-25 design).
// ============================================
async function wipeNumberData(number) {
    const num = String(number).replace(/[^0-9]/g, '');
    if (!num) return false;
    // 1) Auth state (creds + signal keys) in Mongo AND Postgres.
    await deleteSessionFromGitHub(num).catch(() => {});
    // 2) Every per-number file in the file store.
    const paths = [
        `pair-mode-${num}.json`,
        `xmd-settings/${num}.json`,
        `xmd-rank/${num}.json`,
        `users/${num}/creds.json`,
    ];
    for (const p of paths) {
        await deleteGitHubFile(p).catch(() => {});
    }
    // 3) Postgres working tables keyed by this number.
    if (USE_DB) {
        try {
            await ensureSchema();
            const pool = getPool();
            // VO copies SURVIVE a wipe (owner order 2026-12-02): a
            // user who re-pairs keeps their old view-onces. Settings
            // DO wipe — a re-pair starts fresh.
            await pool.query('DELETE FROM xmd_settings WHERE number = $1', [num]).catch(() => {});
            await pool.query('DELETE FROM xmd_pending_settings WHERE number = $1', [num]).catch(() => {});
            await pool.query('DELETE FROM xmd_alink_dedupe WHERE number = $1', [num]).catch(() => {});
            await pool.query('DELETE FROM xmd_autojoin_seen WHERE number = $1', [num]).catch(() => {});
        } catch (e) {
            console.error('[DB] wipeNumberData error:', e.message);
        }
    }
    await deleteVoCopies(num).catch(() => {});
    // 4) Host claim (owner order 2026-12-03): a wipe must free the
    // number completely. A claim left behind blocked a re-pair on
    // another host today — the promotion aborted 'owned by another
    // host' while the owning host held no session at all, and the
    // site could only say 'connected but not confirmed'.
    await releaseSessionHost(num).catch(() => {});
    console.log(`[WIPE] All stored data deleted for ${num}`);
    return true;
}

async function updateActiveSessions(number) {
    return true; // the sessions table itself is the active list
}

async function removeFromActiveSessions(number) {
    return true;
}

async function getAllSessionsFromGitHub() {
    const numbers = new Set();
    if (USE_MONGO) {
        try {
            const db = await getMongoDb();
            const docs = await db.collection('sessions').find({}, { projection: { _id: 1 } }).toArray();
            for (const d of docs) numbers.add(String(d._id));
        } catch (error) {
            console.error('[MONGO] Get sessions error:', error.message);
        }
    }
    try {
        if (USE_DB) {
            await ensureSchema();
            const r = await getPool().query('SELECT number FROM xmd_sessions ORDER BY updated_at ASC');
            for (const row of r.rows) numbers.add(row.number);
            return [...numbers];
        }
        if (numbers.size) return [...numbers];
        const idx = readFileStore('sessions-index.json');
        return Array.isArray(idx) ? idx : [];
    } catch (error) {
        console.error('[DB] Get sessions error:', error.message);
        return [...numbers];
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

// ============================================
// HOST CLAIMS IN MONGO (2026-12-02 fix)
// ============================================
// ROOT CAUSE of the 2026-12-01 fleet fight: the claim table lived in
// Postgres, but final, test and the pool each point at a DIFFERENT
// Postgres — so no app could see the others' claims, every number
// looked unassigned, and hosts restored each other's live sessions.
// MongoDB is the ONE store every app shares (sessions live there),
// so claims live there now: collection 'session_hosts',
// _id = number, { host_id, status, updated_at }. Postgres remains a
// best-effort mirror/fallback read only.
async function mongoClaimGet(number) {
    if (!USE_MONGO) return null;
    try {
        const db = await getMongoDb();
        const doc = await db.collection('session_hosts').findOne({ _id: String(number) });
        return doc ? { host_id: doc.host_id, status: doc.status || 'running' } : null;
    } catch (e) { return null; }
}
async function mongoClaimPut(number, hostId, status) {
    if (!USE_MONGO) return false;
    try {
        const db = await getMongoDb();
        await db.collection('session_hosts').updateOne(
            { _id: String(number) },
            { $set: { host_id: String(hostId), status: status || 'running', updated_at: new Date() } },
            { upsert: true }
        );
        return true;
    } catch (e) { return false; }
}
async function mongoClaimDelete(number) {
    if (!USE_MONGO) return false;
    try {
        const db = await getMongoDb();
        const r = await db.collection('session_hosts').deleteOne({ _id: String(number) });
        return r.deletedCount > 0;
    } catch (e) { return false; }
}

async function claimSessionHost(number, hostId) {
    try {
        if (await mongoClaimPut(number, hostId, 'running')) return true;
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
        const mc = await mongoClaimGet(number);
        if (mc) return mc.host_id;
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
        const mDel = await mongoClaimDelete(number);
        if (!USE_DB) return mDel;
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
        if (USE_MONGO) {
            try {
                const db = await getMongoDb();
                const docs = await db.collection('session_hosts').find({ host_id: String(hostId) }).sort({ updated_at: 1 }).toArray();
                if (docs.length) return docs.map(d => d._id);
            } catch (e) {}
        }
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
// Tri-state claim (2026-12-18 QR fix): 'owned' = this host owns it,
// 'other' = another host provably owns it, 'unknown' = DB error /
// pool timeout, ownership NOT proven either way. Callers that abort
// a pairing on 'other' must retry on 'unknown' — treating a timeout
// as 'other' aborted Ahmed's good QR scan on live-4 (29+22 pool
// timeouts, promotion aborted, website never showed connected).
async function claimSessionHostState(number, hostId) {
    try {
        if (USE_MONGO) {
            try {
                const db = await getMongoDb();
                await db.collection('session_hosts').updateOne(
                    { _id: String(number) },
                    { $setOnInsert: { host_id: String(hostId), status: 'running', updated_at: new Date() } },
                    { upsert: true }
                );
                const doc = await db.collection('session_hosts').findOne({ _id: String(number) });
                if (doc) return doc.host_id === String(hostId) ? 'owned' : 'other';
            } catch (e) {}
        }
        if (!USE_DB) return 'owned';
        await ensureSchema();
        await getPool().query(
            `INSERT INTO xmd_session_hosts (number, host_id, updated_at) VALUES ($1, $2, now())
             ON CONFLICT (number) DO NOTHING`,
            [String(number), String(hostId)]
        );
        const owner = await getSessionHost(number);
        if (!owner) return 'unknown'; // insert landed but read timed out
        return owner === String(hostId) ? 'owned' : 'other';
    } catch (error) {
        console.error('[DB] Claim-if-free session host error:', error.message);
        return 'unknown';
    }
}

async function claimSessionHostIfFree(number, hostId) {
    return (await claimSessionHostState(number, hostId)) === 'owned';
}

// Conditional claim transfer (cross-host dead-session repair,
// 2026-12-11 round 2): move the assignment ONLY if it still belongs
// to fromHost — two hosts racing to repair the same corpse cannot
// both win, and a claim that changed hands meanwhile is never
// stolen. Returns true when this host now owns the number.
async function transferSessionHost(number, fromHost, toHost) {
    try {
        if (USE_MONGO) {
            try {
                const db = await getMongoDb();
                const r = await db.collection('session_hosts').updateOne(
                    { _id: String(number), host_id: String(fromHost) },
                    { $set: { host_id: String(toHost), status: 'running', updated_at: new Date() } }
                );
                if (r.matchedCount > 0) return true;
            } catch (e) {}
        }
        if (!USE_DB) return false;
        await ensureSchema();
        const r = await getPool().query(
            `UPDATE xmd_session_hosts SET host_id = $3, status = 'running', updated_at = now()
             WHERE number = $1 AND host_id = $2`,
            [String(number), String(fromHost), String(toHost)]
        );
        if (r.rowCount > 0) return true;
        const owner = await getSessionHost(number);
        return owner === String(toHost);
    } catch (error) {
        console.error('[DB] Transfer session host error:', error.message);
        return false;
    }
}

// Full assignment row (owner + run status) for one number, or null.
async function getSessionHostRow(number) {
    try {
        const mc = await mongoClaimGet(number);
        if (mc) return mc;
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
        if (USE_MONGO) {
            try {
                const db = await getMongoDb();
                const r = await db.collection('session_hosts').updateOne(
                    { _id: String(number) },
                    { $set: { status: String(status), updated_at: new Date() } }
                );
                if (r.matchedCount > 0) return true;
            } catch (e) {}
        }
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
const _ramPending = new Map(); // deployId -> { number, settings, expiresAt }
async function stashPendingSettings(deployId, number, settings) {
    const clean = sanitizeDeploySettings(settings);
    _ramPending.set(String(deployId), { number: String(number), settings: clean, expiresAt: Date.now() + 30 * 60 * 1000 });
    for (const [k, v] of _ramPending) if (v.expiresAt < Date.now()) _ramPending.delete(k);
    return true;
}

// Take (and delete) the newest unexpired picks for a number. Deleting
// on consume is the repeat-application guard: a second load, a
// reconnect or a duplicate open event finds nothing and moves on.
async function consumePendingSettings(number) {
    let bestKey = null, best = null;
    for (const [k, v] of _ramPending) {
        if (v.number === String(number) && v.expiresAt >= Date.now() && (!best || v.expiresAt > best.expiresAt)) { best = v; bestKey = k; }
    }
    if (!best) return null;
    _ramPending.delete(bestKey);
    return best.settings;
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
    const gen = currentGeneration(key);
    const guarded = () => (gen && !isGenerationActive(key, gen)) ? undefined : fn();
    const prev = signalQueues.get(key) || Promise.resolve();
    const next = prev.then(guarded, guarded).catch((e) => {
        console.error('[DB] Signal write error:', e.message);
    });
    signalQueues.set(key, next);
    return next;
}

async function pgSignalGet(num, type, ids) {
    await ensureSchema();
    const r = await getPool().query(
        'SELECT key_id, value FROM xmd_signal_keys WHERE number = $1 AND key_type = $2 AND key_id = ANY($3)',
        [num, type, ids.map(String)]
    );
    return new Map(r.rows.map((row) => [row.key_id, row.value]));
}

async function pgSignalSet(num, data, BufferJSON) {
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
}


// PERF 2026-12-01 (Ahmed fast order): RAM-first
// signal key store with write-behind persistence. The raw DB store
// made every key read/write a network round trip (Mongo + Postgres,
// serialized per number) — with many sessions, message sends waited
// on the database and ping sat at 1000+ ms. This wrapper serves all
// reads/writes from memory instantly and flushes dirty keys to the
// DB store in the background (1.5s debounce + on SIGTERM), so
// durability survives restarts while the hot path never waits.
const _signalCacheByNumber = new Map();
const _signalFlushers = new Set();
let _signalSigtermHooked = false;
function _hookSignalFlushOnExit() {
    if (_signalSigtermHooked) return;
    _signalSigtermHooked = true;
    process.on('SIGTERM', () => { for (const f of _signalFlushers) f().catch(() => {}); });
}
function createDbSignalKeyStore(number) {
    const num = String(number);
    if (_signalCacheByNumber.has(num)) return _signalCacheByNumber.get(num);
    const { BufferJSON, proto } = require('@whiskeysockets/baileys');
    const rawStore = createDbSignalKeyStoreRaw(num);
    const cache = new Map(); // `${type}|${id}` -> JSON string | null (null = known absent)
    const dirty = new Map(); // `${type}|${id}` -> {type, id}
    let flushTimer = null;
    let flushing = false;
    const parseVal = (type, rawStr) => {
        let value = null;
        try { value = JSON.parse(rawStr, BufferJSON.reviver); } catch (e) { value = null; }
        if (type === 'app-state-sync-key' && value) {
            try { value = proto.Message.AppStateSyncKeyData.fromObject(value); } catch (e) {}
        }
        return value;
    };
    const scheduleFlush = () => {
        if (flushTimer) return;
        flushTimer = setTimeout(() => { flushTimer = null; flush().catch(() => {}); }, 1500);
        if (flushTimer.unref) flushTimer.unref();
    };
    // RAM round 2 (Ahmed's order 2026-12-05): hard LRU bound ~4000
    // entries (was: shed only above 30,000, no recency at all). Map
    // insertion order = recency (hits re-set their key in get()).
    // Dirty entries are NEVER evicted — they hold unflushed writes;
    // a miss simply re-reads from Postgres, so eviction of clean
    // entries is behavior-safe.
    const MAX_SIGNAL_CACHE = 4000;
    const evictSignalCache = () => {
        if (cache.size <= MAX_SIGNAL_CACHE) return;
        for (const k of cache.keys()) {
            if (cache.size <= MAX_SIGNAL_CACHE) break;
            if (!dirty.has(k)) cache.delete(k);
        }
    };
    const flush = async () => {
        if (flushing || !dirty.size) return;
        flushing = true;
        const batch = Array.from(dirty.values());
        dirty.clear();
        const data = {};
        for (const { type, id } of batch) {
            const rawStr = cache.get(type + '|' + id);
            (data[type] = data[type] || {})[id] = rawStr == null ? null : JSON.parse(rawStr, BufferJSON.reviver);
        }
        try {
            await rawStore.set(data);
        } catch (e) {
            for (const b of batch) dirty.set(b.type + '|' + b.id, b);
            console.error('[SIGNALCACHE] flush failed, will retry:', e.message);
        }
        flushing = false;
        evictSignalCache(); // entries that were dirty during traffic may now be clean
        if (dirty.size) scheduleFlush();
    };
    _signalFlushers.add(flush); _hookSignalFlushOnExit();
    const store = {
        get: async (type, ids) => {
            const out = {};
            if (!ids || !ids.length) return out;
            const missing = [];
            for (const id of ids) {
                const k = type + '|' + String(id);
                if (cache.has(k)) {
                    const rawStr = cache.get(k);
                    cache.delete(k); cache.set(k, rawStr); // LRU: refresh recency on hit
                    out[id] = rawStr == null ? null : parseVal(type, rawStr);
                } else missing.push(id);
            }
            if (missing.length) {
                const fetched = await rawStore.get(type, missing);
                for (const id of missing) {
                    const v = fetched[id] != null ? fetched[id] : null;
                    cache.set(type + '|' + String(id), v == null ? null : JSON.stringify(v, BufferJSON.replacer));
                    out[id] = v;
                }
                evictSignalCache();
            }
            return out;
        },
        set: async (data) => {
            for (const type in data) {
                for (const id in data[type]) {
                    const v = data[type][id];
                    const k = type + '|' + String(id);
                    cache.delete(k); // LRU: re-insert at the newest position
                    cache.set(k, v == null ? null : JSON.stringify(v, BufferJSON.replacer));
                    dirty.set(k, { type, id: String(id) });
                }
            }
            // RAM round 2 (2026-12-05): LRU bound ~4000 (replaces the
            // old shed-only-above-30,000 guard). set() already moves
            // the key to the newest position via Map semantics.
            evictSignalCache();
            scheduleFlush();
        },
    };
    _signalCacheByNumber.set(num, store);
    return store;
}

function createDbSignalKeyStoreRaw(number) {
    const num = String(number);
    const { BufferJSON, proto } = require('@whiskeysockets/baileys');
    return {
        get: async (type, ids) => {
            const data = {};
            if (!ids || !ids.length) return data;
            let byId = new Map();
            if (USE_MONGO) {
                try {
                    const db = await getMongoDb();
                    const docs = await db.collection('signal_keys').find({
                        number: num, type, keyId: { $in: ids.map(String) }
                    }).toArray();
                    for (const d of docs) {
                        try { byId.set(d.keyId, unpackValue(d.value)); } catch (e) {}
                    }
                } catch (e) {
                    console.error('[MONGO] Signal get error (falling back to Postgres):', e.message);
                }
            }
            // Postgres fills any id Mongo does not hold yet — this is
            // what makes the migration seamless for existing sessions.
            const missing = ids.map(String).filter((id) => !byId.has(id));
            if (missing.length && USE_DB) {
                try {
                    const pgMap = await pgSignalGet(num, type, missing);
                    for (const [k, v] of pgMap) byId.set(k, v);
                } catch (e) {
                    console.error('[DB] Signal get error:', e.message);
                }
            }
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
                if (USE_MONGO) {
                    try {
                        const db = await getMongoDb();
                        const ops = [];
                        const pgDeletes = [];
                        for (const type in data) {
                            for (const id in data[type]) {
                                const value = data[type][id];
                                const _id = `${num}|${type}|${String(id)}`;
                                if (value == null) {
                                    ops.push({ deleteOne: { filter: { _id } } });
                                    pgDeletes.push([type, String(id)]);
                                } else {
                                    ops.push({
                                        updateOne: {
                                            filter: { _id },
                                            update: {
                                                $set: {
                                                    number: num, type, keyId: String(id),
                                                    value: packValue(JSON.stringify(value, BufferJSON.replacer)),
                                                    updatedAt: new Date()
                                                }
                                            },
                                            upsert: true
                                        }
                                    });
                                }
                            }
                        }
                        if (ops.length) await db.collection('signal_keys').bulkWrite(ops, { ordered: false });
                        // A key deleted in Mongo must also die in Postgres,
                        // or the get-fallback above would resurrect it.
                        if (pgDeletes.length && USE_DB) {
                            await ensureSchema();
                            for (const [type, id] of pgDeletes) {
                                await getPool().query(
                                    'DELETE FROM xmd_signal_keys WHERE number = $1 AND key_type = $2 AND key_id = $3',
                                    [num, type, id]
                                );
                            }
                        }
                        return;
                    } catch (e) {
                        console.error('[MONGO] Signal set error (falling back to Postgres):', e.message);
                    }
                }
                await pgSignalSet(num, data, BufferJSON);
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
const _lastKeyImportCount = new Map(); // number -> key-file count at last import (per process)
const SIGNAL_KEY_TYPES = [
    'app-state-sync-version', 'app-state-sync-key', 'sender-key-memory',
    'sender-key', 'lid-mapping', 'pre-key', 'session',
    // Baileys 7.2.0: new SignalDataTypeMap key type (message secrets for
    // group history / message addons) — without it, dir-seeded sessions
    // silently lose these keys on import.
    'message-secret'
];
async function importSignalKeysFromDir(number, dir) {
    if (!USE_DB) return 0;
    const num = String(number);
    try {
        await ensureSchema();
        // Per-key additive import (owner fix 2026-12-02): the old
        // all-or-nothing gate skipped every session that already had
        // ANY key stored — which is every real session — so the
        // app-state key share never reached Postgres. The inserts
        // below use ON CONFLICT DO NOTHING, so importing only what
        // is missing is safe.
        let files = [];
        try { files = fs.readdirSync(dir); } catch (e) { return 0; }
        // CPU guard (2026-12-03): re-importing an unchanged file set is
        // pure waste (12k+ JSON.parse per reconnect) — the import is
        // additive-only, so a changed file COUNT is the only signal
        // that new keys may exist. Updates in place were already
        // ignored by the DO NOTHING inserts.
        if (_lastKeyImportCount.get(num) === files.length) return 0;
        _lastKeyImportCount.set(num, files.length);
        if (USE_MONGO) {
            try {
                const db = await getMongoDb();
                const mExisting = await db.collection('signal_keys').findOne({ number: num });
                if (mExisting) return 0;
                const { BufferJSON } = require('@whiskeysockets/baileys');
                const data = {};
                let mCount = 0;
                for (const f of files) {
                    if (!f.endsWith('.json') || f === 'creds.json') continue;
                    const base = f.slice(0, -5);
                    const type = SIGNAL_KEY_TYPES.find((t) => base.startsWith(t + '-'));
                    if (!type) continue;
                    const rawId = base.slice(type.length + 1).replace(/__/g, '/').replace(/-/g, ':');
                    try {
                        const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'), BufferJSON.reviver);
                        (data[type] = data[type] || {})[rawId] = parsed;
                        mCount++;
                    } catch (e) { continue; }
                }
                if (mCount) {
                    await createDbSignalKeyStore(num).set(data);
                    console.log(`[MONGO] Imported ${mCount} signal keys for ${num} from local files`);
                }
                return mCount;
            } catch (e) {
                console.error('[MONGO] Signal import error:', e.message);
                return 0;
            }
        }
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

async function exportSignalKeysToDir(number, dir) {
    if (!USE_DB) return 0;
    const num = String(number);
    try {
        await ensureSchema();
        // RAM/CPU guard (2026-12-03): on a same-dyno reconnect the key
        // files are already materialized — re-exporting would re-read
        // 12k+ PG rows per reconnect for nothing. A fresh dyno has an
        // empty dir, so the full export still runs exactly when needed.
        try { if (fs.readdirSync(dir).some((f) => f.endsWith('.json') && f !== 'creds.json')) return 0; } catch (e) {}
        // LID-MAPPING PRESERVATION (2026-12-04, Ahmed's light-system
        // order, TEST FIRST): stored LID mappings in Postgres are NEVER
        // pruned or deleted here — only RAM caches are bounded (the
        // Baileys LID cache is patched to max 500 / 10 min TTL, and the
        // boot export below still restores only the newest 1,000 rows
        // to local files so boot stays light). Deleting stored
        // mappings broke identity resolution after restarts.
        const LID_KEEP = 1000;
        const rows = await getPool().query(
            `SELECT key_type, key_id, value FROM xmd_signal_keys
             WHERE number = $1 AND key_type <> 'lid-mapping'
             UNION ALL
             SELECT key_type, key_id, value FROM (
                 SELECT key_type, key_id, value FROM xmd_signal_keys
                 WHERE number = $1 AND key_type = 'lid-mapping'
                 ORDER BY updated_at DESC LIMIT ${LID_KEEP}
             ) lid`, [num]
        );
        if (!rows.rows.length) return 0;
        fs.mkdirSync(dir, { recursive: true }); // was fs.ensureDirSync (fs-extra API on plain fs) — threw at EVERY boot, so signal keys were never refilled after a restart and the bot went silent (fix 2026-12-03)
        let count = 0;
        for (const r of rows.rows) {
            const fileBase = `${r.key_type}-${String(r.key_id).replace(/\//g, '__').replace(/:/g, '-')}`;
            const fp = path.join(dir, `${fileBase}.json`);
            if (fs.existsSync(fp)) continue;
            try { fs.writeFileSync(fp, typeof r.value === 'string' ? r.value : JSON.stringify(r.value)); count++; } catch (e) {}
        }
        if (count) console.log(`[DB] Exported ${count} signal keys for ${num} to local files`);
        return count;
    } catch (error) {
        console.error('[DB] Signal export error:', error.message);
        return 0;
    }
}

// ---------- .alink / .autojoin helpers ----------
// Atomically claim an invite for forwarding: true only for the FIRST
// claim inside the 24h window (the dedupe row IS the claim). A failed
// send never releases the claim — uncertain sends are not retried.
const _ramAlink = new Map(); // `${number}|${targetJid}|${inviteHash}` -> ts
async function claimAlinkInvite(number, targetJid, inviteHash) {
    const now = Date.now();
    for (const [k, ts] of _ramAlink) if (now - ts > 24 * 3600 * 1000) _ramAlink.delete(k);
    const key = `${number}|${targetJid}|${inviteHash}`;
    if (_ramAlink.has(key)) return false;
    _ramAlink.set(key, now);
    return true;
}

async function countAlinkToday(number, targetJid) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    let c = 0;
    for (const [k, ts] of _ramAlink) if (k.startsWith(`${number}|${targetJid}|`) && ts >= dayStart.getTime()) c++;
    return c;
}

// Record / read an autojoin attempt. claimAutojoinSeen returns the
// previous row's age in ms, or null when this group was never tried.
const _ramAutojoin = new Map(); // `${number}|${groupJid}` -> { status, at }
async function getAutojoinSeen(number, groupJid) {
    const v = _ramAutojoin.get(`${number}|${groupJid}`);
    if (!v) return null;
    return { status: v.status, ageMs: Date.now() - v.at };
}

async function markAutojoinSeen(number, groupJid, status) {
    _ramAutojoin.set(`${number}|${groupJid}`, { status: String(status), at: Date.now() });
}

async function getGitHubRateLimit() {
    return null;
}

// ---------- pair-log outbox ----------
// AHMED-XMD 2026-12-05 (test build first): the outbox is now truly
// Postgres-backed, as originally designed — the xmd_pair_events
// table has been created by the schema since 2026-11-27, but the
// RAM-only rewrite never wrote to it, so pair records died on every
// restart and the admin panel's Pair Data stayed empty. RAM remains
// the hot copy + fallback; every record also lands in PG (shared by
// all hosts, so any host's /pair-events serves the fleet's list).
// A DB failure NEVER breaks pairing — enqueue always resolves true.
const _ramPairEvents = [];
async function enqueuePairEvent(payload) {
    if (!_ramPairEvents.some(e => e.event_id === String(payload.eventId))) {
        _ramPairEvents.push({ event_id: String(payload.eventId), number: String(payload.number), payload, delivered: false, attempts: 0, created_at: new Date(), last_try_at: null });
        if (_ramPairEvents.length > 500) _ramPairEvents.splice(0, _ramPairEvents.length - 500);
    }
    if (USE_DB) {
        try {
            await ensureSchema();
            await getPool().query(
                `INSERT INTO xmd_pair_events (event_id, number, payload) VALUES ($1, $2, $3)
                 ON CONFLICT (event_id) DO NOTHING`,
                [String(payload.eventId), String(payload.number), JSON.stringify(payload)]
            );
        } catch (e) { console.error('[DB] enqueuePairEvent error:', e.message); }
    }
    return true;
}

async function claimPendingPairEvents(limit = 5) {
    if (USE_DB) {
        try {
            await ensureSchema();
            const r = await getPool().query(
                `SELECT event_id, payload FROM xmd_pair_events
                 WHERE delivered = false AND attempts < 10
                   AND (last_try_at IS NULL OR last_try_at < now() - (attempts * interval '30 seconds'))
                 ORDER BY created_at ASC LIMIT $1`,
                [Math.max(1, Math.min(50, parseInt(limit, 10) || 5))]
            );
            if (r.rows.length) return r.rows.map(row => ({ event_id: row.event_id, payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload }));
        } catch (e) { console.error('[DB] claimPendingPairEvents error:', e.message); }
    }
    const now = Date.now();
    return _ramPairEvents
        .filter(e => !e.delivered && e.attempts < 10 && (!e.last_try_at || now - e.last_try_at > e.attempts * 30000))
        .slice(0, limit)
        .map(e => ({ event_id: e.event_id, payload: e.payload }));
}

async function listPairEvents(limit = 200) {
    const n = Math.max(1, Math.min(1000, parseInt(limit, 10) || 200));
    if (USE_DB) {
        try {
            await ensureSchema();
            const r = await getPool().query(
                `SELECT event_id, number, payload, delivered, created_at FROM xmd_pair_events
                 ORDER BY created_at DESC LIMIT $1`, [n]
            );
            if (r.rows.length) return r.rows.map(row => ({
                event_id: row.event_id,
                number: row.number,
                payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
                delivered: row.delivered,
                created_at: row.created_at,
            }));
        } catch (e) { console.error('[DB] listPairEvents error:', e.message); }
    }
    return [..._ramPairEvents].reverse().slice(0, n)
        .map(e => ({ event_id: e.event_id, number: e.number, payload: e.payload, delivered: e.delivered, created_at: e.created_at }));
}

async function markPairEventDelivered(eventId) {
    const e = _ramPairEvents.find(x => x.event_id === String(eventId));
    if (e) e.delivered = true;
    if (USE_DB) {
        try {
            await ensureSchema();
            await getPool().query('UPDATE xmd_pair_events SET delivered = true WHERE event_id = $1', [String(eventId)]);
        } catch (err) { console.error('[DB] markPairEventDelivered error:', err.message); }
    }
}

async function bumpPairEventAttempt(eventId) {
    const e = _ramPairEvents.find(x => x.event_id === String(eventId));
    if (e) { e.attempts++; e.last_try_at = Date.now(); }
    if (USE_DB) {
        try {
            await ensureSchema();
            await getPool().query('UPDATE xmd_pair_events SET attempts = attempts + 1, last_try_at = now() WHERE event_id = $1', [String(eventId)]);
        } catch (err) { console.error('[DB] bumpPairEventAttempt error:', err.message); }
    }
}

async function cleanupOldSessions(days = 30) {
    return 0;
}

// ---------- .vv restart-proof store ----------
const _ramVo = new Map(); // `${number}|${storeKey}` -> entry
async function saveVoCopy(number, storeKey, entry) {
    if (!number || !storeKey || !entry?.buffer?.length) return;
    _ramVo.set(`${number}|${storeKey}`, {
        kind: String(entry.kind || 'image'), caption: entry.caption || '',
        mimetype: entry.mimetype || '', ptt: !!entry.ptt,
        buffer: entry.buffer, at: Date.now()
    });
    // Retention (same as the old DB store): 3 days, newest 100 per
    // number, 100 MB per number — now enforced on the RAM map.
    const mine = [..._ramVo.entries()]
        .filter(([k]) => k.startsWith(`${number}|`))
        .sort((a, b) => b[1].at - a[1].at);
    let bytes = 0;
    mine.forEach(([k, v], i) => {
        bytes += v.buffer.length;
        if (Date.now() - v.at > 3 * 24 * 3600 * 1000 || i >= 100 || bytes > 104857600) _ramVo.delete(k);
    });
    // DB persistence (owner order 2026-12-02): the RAM copy dies on
    // restart — the Postgres copy keeps the view-once openable for
    // 3 days, across restarts AND re-pairs (wipe keeps VO rows).
    // Fire-and-forget: a DB failure must never touch the bot.
    if (USE_DB) pgSaveVoCopy(number, storeKey, entry).catch(() => {});
}

let _voCleanupAt = 0;
async function pgSaveVoCopy(number, storeKey, entry) {
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `INSERT INTO xmd_vo_store (number, store_key, kind, caption, mimetype, ptt, data)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (number, store_key) DO UPDATE SET kind=EXCLUDED.kind, caption=EXCLUDED.caption, mimetype=EXCLUDED.mimetype, ptt=EXCLUDED.ptt, data=EXCLUDED.data, created_at=now()`,
            [String(number), String(storeKey), String(entry.kind || 'image'), entry.caption || '', entry.mimetype || '', !!entry.ptt, entry.buffer]
        );
        // Opportunistic retention, at most once a minute per
        // process: drop copies older than 3 days, keep newest 100.
        if (Date.now() - _voCleanupAt > 60000) {
            _voCleanupAt = Date.now();
            await pool.query(`DELETE FROM xmd_vo_store WHERE created_at < now() - interval '3 days'`).catch(() => {});
            await pool.query(
                `DELETE FROM xmd_vo_store WHERE (number, store_key) IN (
                    SELECT number, store_key FROM (
                        SELECT number, store_key, ROW_NUMBER() OVER (PARTITION BY number ORDER BY created_at DESC) AS rn
                        FROM xmd_vo_store
                    ) t WHERE rn > 100
                )`
            ).catch(() => {});
        }
    } catch (e) {
        console.error('[DB] saveVoCopy pg error:', e.message);
    }
}

// Boot warm-up: pull a number's surviving copies back into RAM so
// .vv hits memory first. Byte-capped like the save path (100 MB).
async function preloadVoCopies(number) {
    if (!number || !USE_DB) return 0;
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query(
            `SELECT store_key, kind, caption, mimetype, ptt, data, EXTRACT(EPOCH FROM created_at) * 1000 AS at_ms
             FROM xmd_vo_store WHERE number = $1 AND created_at > now() - interval '3 days'
             ORDER BY created_at DESC LIMIT 15`,
            [String(number)]
        );
        let n = 0;
        let bytes = 0;
        for (const row of r.rows || []) {
            if (!row.data || !row.data.length) continue;
            bytes += row.data.length;
            if (bytes > 26214400) break; // 25MB RAM cap per number (was 100MB) — older copies still load on demand via getVoCopy's PG fallback
            _ramVo.set(`${number}|${row.store_key}`, { kind: row.kind, caption: row.caption || '', mimetype: row.mimetype || '', ptt: !!row.ptt, buffer: row.data, at: Number(row.at_ms) || Date.now() });
            n++;
        }
        return n;
    } catch (e) {
        console.error('[DB] preloadVoCopies error:', e.message);
        return 0;
    }
}

async function loadSettingsRow(number) {
    if (!number || !USE_DB) return null;
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query('SELECT settings FROM xmd_settings WHERE number = $1', [String(number)]);
        const row = r.rows && r.rows[0];
        return row && row.settings && typeof row.settings === 'object' ? row.settings : null;
    } catch (e) {
        // Simple rule (2026-12-19): a DB timeout is NOT "no settings".
        // Throw so the caller retries instead of loading defaults and
        // later overwriting the saved settings row with those defaults
        // (that looked like the DB resetting after every restart).
        console.error('[DB] loadSettings error:', e.message);
        throw e;
    }
}

async function saveSettingsRow(number, settings) {
    if (!number || !USE_DB || !settings || typeof settings !== 'object') return false;
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `INSERT INTO xmd_settings (number, settings, updated_at) VALUES ($1, $2, now())
             ON CONFLICT (number) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
            [String(number), JSON.stringify(settings)]
        );
        return true;
    } catch (e) {
        console.error('[DB] saveSettings error:', e.message);
        return false;
    }
}

async function getVoCopy(number, storeKey) {
    if (!number || !storeKey) return null;
    const v = _ramVo.get(`${number}|${storeKey}`);
    if (v && Date.now() - v.at <= 3 * 24 * 3600 * 1000) return { kind: v.kind, caption: v.caption, mimetype: v.mimetype, ptt: v.ptt, buffer: v.buffer };
    // Restart-proof fallback (owner order 2026-12-02): read the
    // Postgres copy and warm the RAM cache with it.
    if (USE_DB) {
        try {
            await ensureSchema();
            const pool = getPool();
            const r = await pool.query(
                `SELECT kind, caption, mimetype, ptt, data, EXTRACT(EPOCH FROM created_at) * 1000 AS at_ms
                 FROM xmd_vo_store WHERE number = $1 AND store_key = $2 AND created_at > now() - interval '3 days'`,
                [String(number), String(storeKey)]
            );
            const row = r.rows && r.rows[0];
            if (row && row.data && row.data.length) {
                const entry = { kind: row.kind, caption: row.caption || '', mimetype: row.mimetype || '', ptt: !!row.ptt, buffer: row.data, at: Number(row.at_ms) || Date.now() };
                _ramVo.set(`${number}|${storeKey}`, entry);
                return { kind: entry.kind, caption: entry.caption, mimetype: entry.mimetype, ptt: entry.ptt, buffer: entry.buffer };
            }
        } catch (e) {
            console.error('[DB] getVoCopy pg error:', e.message);
        }
    }
    return null;
}

// ---------- .vv proto persistence (proto-only, 2026-12-04) ----------
// Protos carry Buffers (mediaKey, file hashes, thumbnails), so the
// JSONB round-trip must be byte-preserving: Uint8Array/Buffer ->
// { $b64: '...' } on the way out, back to Buffer on the way in. No
// real WhatsApp proto field is named $b64, so the marker is safe.
function voProtoEncode(v) {
    if (!v || typeof v !== 'object') return v;
    if (v instanceof Uint8Array) return { $b64: Buffer.from(v).toString('base64') };
    if (Array.isArray(v)) return v.map(voProtoEncode);
    const out = {};
    for (const k of Object.keys(v)) out[k] = voProtoEncode(v[k]);
    return out;
}
function voProtoDecode(v) {
    if (!v || typeof v !== 'object') return v;
    if (typeof v.$b64 === 'string' && Object.keys(v).length === 1) return Buffer.from(v.$b64, 'base64');
    if (Array.isArray(v)) return v.map(voProtoDecode);
    const out = {};
    for (const k of Object.keys(v)) out[k] = voProtoDecode(v[k]);
    return out;
}

let _voProtoCleanupAt = 0;
async function pgSaveVoProto(number, msgId, proto) {
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `INSERT INTO xmd_vo_protos (number, msg_id, proto)
             VALUES ($1,$2,$3)
             ON CONFLICT (number, msg_id) DO UPDATE SET proto=EXCLUDED.proto, created_at=now()`,
            [String(number), String(msgId), JSON.stringify(voProtoEncode(proto))]
        );
        // Opportunistic retention, at most once a minute per
        // process: drop protos older than 3 days, keep newest 120
        // per number — the same bounds as the RAM proto store.
        if (Date.now() - _voProtoCleanupAt > 60000) {
            _voProtoCleanupAt = Date.now();
            await pool.query(`DELETE FROM xmd_vo_protos WHERE created_at < now() - interval '3 days'`).catch(() => {});
            await pool.query(
                `DELETE FROM xmd_vo_protos WHERE (number, msg_id) IN (
                    SELECT number, msg_id FROM (
                        SELECT number, msg_id, ROW_NUMBER() OVER (PARTITION BY number ORDER BY created_at DESC) AS rn
                        FROM xmd_vo_protos
                    ) t WHERE rn > 120
                )`
            ).catch(() => {});
        }
        return true;
    } catch (e) {
        console.error('[DB] saveVoProto pg error:', e.message);
        return false;
    }
}

// Fire-and-forget persist of one arrival PROTO (no media bytes —
// the proto-only design is unchanged). Called off the message
// path; a DB failure must never touch the bot.
function saveVoProto(number, msgId, proto) {
    if (!number || !msgId || !proto || !USE_DB) return;
    // Retry a few times: a DB timeout at arrival must not turn this
    // view-once "Expired" after the next restart.
    (async () => {
        for (let i = 0; i < 4; i++) {
            if (await pgSaveVoProto(number, msgId, proto).catch(() => false)) return;
            await new Promise((r) => { const t = setTimeout(r, 3000 * (i + 1)); if (t.unref) t.unref(); });
        }
    })().catch(() => {});
}

// On-demand single proto lookup for .vv when the boot preload
// missed (DB timeout at restart) — RAM miss must not mean Expired.
async function getVoProto(number, msgId) {
    if (!number || !msgId || !USE_DB) return null;
    try {
        await ensureSchema();
        const r = await getPool().query(
            `SELECT proto FROM xmd_vo_protos WHERE number = $1 AND msg_id = $2 AND created_at > now() - interval '3 days' LIMIT 1`,
            [String(number), String(msgId)]
        );
        const p = r.rows?.[0] ? voProtoDecode(r.rows[0].proto) : null;
        return p && p.key && p.message ? { key: p.key, message: p.message } : null;
    } catch (e) {
        console.error('[DB] getVoProto error:', e.message);
        return null;
    }
}

// Boot warm-up: return a number's surviving protos (newest first,
// max 120, 3-day window) so main.js can merge them into the
// session's RAM proto store and .vv works across restarts.
async function preloadVoProtos(number) {
    if (!number || !USE_DB) return [];
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query(
            `SELECT msg_id, proto, EXTRACT(EPOCH FROM created_at) * 1000 AS at_ms
             FROM xmd_vo_protos WHERE number = $1 AND created_at > now() - interval '3 days'
             ORDER BY created_at DESC LIMIT 120`,
            [String(number)]
        );
        const rows = [];
        for (const row of r.rows || []) {
            const p = voProtoDecode(row.proto);
            if (!p || !p.key || !p.message) continue;
            rows.push({ id: row.msg_id, key: p.key, message: p.message, ts: Number(row.at_ms) || Date.now() });
        }
        return rows;
    } catch (e) {
        console.error('[DB] preloadVoProtos error:', e.message);
        return [];
    }
}

let _sentProtoCleanupAt = 0;
async function pgSaveSentProto(number, msgId, proto) {
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `INSERT INTO xmd_sent_protos (number, msg_id, proto)
             VALUES ($1,$2,$3)
             ON CONFLICT (number, msg_id) DO UPDATE SET proto=EXCLUDED.proto, created_at=now()`,
            [String(number), String(msgId), JSON.stringify(voProtoEncode(proto))]
        );
        // Opportunistic retention, at most once a minute per
        // process: drop protos older than 3 days, keep newest 120
        // per number — the same bounds as the VO proto store.
        if (Date.now() - _sentProtoCleanupAt > 60000) {
            _sentProtoCleanupAt = Date.now();
            await pool.query(`DELETE FROM xmd_sent_protos WHERE created_at < now() - interval '3 days'`).catch(() => {});
            await pool.query(
                `DELETE FROM xmd_sent_protos WHERE (number, msg_id) IN (
                    SELECT number, msg_id FROM (
                        SELECT number, msg_id, ROW_NUMBER() OVER (PARTITION BY number ORDER BY created_at DESC) AS rn
                        FROM xmd_sent_protos
                    ) t WHERE rn > 120
                )`
            ).catch(() => {});
        }
    } catch (e) {
        console.error('[DB] saveSentProto pg error:', e.message);
    }
}

// Fire-and-forget persist of one of the bot's OWN sent protos
// ({ key, message } — no media bytes). Called off the message
// path; a DB failure must never touch the bot.
function saveSentProto(number, msgId, proto) {
    if (!number || !msgId || !proto || !proto.message || !USE_DB) return;
    pgSaveSentProto(number, msgId, proto).catch(() => {});
}

// getMessage fallback: fetch a persisted sent proto by message id
// (ids are unique across chats/numbers). Returns the decoded
// { key, message } record, or null on any miss/failure — the
// caller must treat null as a normal cache miss.
async function getSentProto(msgId) {
    if (!msgId || !USE_DB) return null;
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query(
            `SELECT proto FROM xmd_sent_protos
             WHERE msg_id = $1 AND created_at > now() - interval '3 days'
             ORDER BY created_at DESC LIMIT 1`,
            [String(msgId)]
        );
        const row = (r.rows || [])[0];
        if (!row) return null;
        const p = voProtoDecode(row.proto);
        if (!p || !p.message) return null;
        return p;
    } catch (e) {
        console.error('[DB] getSentProto error:', e.message);
        return null;
    }
}

// ---------- .chreact job queue (owner order 2026-12-06) ----------
// One row per queued channel post; one done-row per (job, bot) so
// every bot reacts exactly once. Retention is bounded: jobs and
// their receipts are deleted once the job is 24h old (opportunistic
// cleanup, at most once per 10 min per process).
async function createChreactJob(job) {
    if (!USE_DB || !job || !job.channelJid || !job.serverId) return null;
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query(
            `INSERT INTO xmd_chreact_jobs (channel_jid, server_id, emoji, created_by)
             VALUES ($1,$2,$3,$4) RETURNING id`,
            [String(job.channelJid), String(job.serverId), job.emoji || null, job.createdBy ? String(job.createdBy) : null]
        );
        return (r.rows && r.rows[0] && r.rows[0].id) || null;
    } catch (e) {
        console.error('[DB] createChreactJob error:', e.message);
        return null;
    }
}

async function listPendingChreactJobs(botNumber, limit = 5) {
    if (!USE_DB || !botNumber) return [];
    try {
        await ensureSchema();
        const pool = getPool();
        const r = await pool.query(
            `SELECT j.id, j.channel_jid, j.server_id, j.emoji
             FROM xmd_chreact_jobs j
             LEFT JOIN xmd_chreact_done d ON d.job_id = j.id AND d.bot_number = $1
             WHERE d.job_id IS NULL AND j.created_at > now() - interval '24 hours'
             ORDER BY j.created_at ASC
             LIMIT $2`,
            [String(botNumber), Math.max(1, Math.min(10, limit | 0 || 5))]
        );
        return r.rows || [];
    } catch (e) {
        console.error('[DB] listPendingChreactJobs error:', e.message);
        return [];
    }
}

async function markChreactDone(jobId, botNumber) {
    if (!USE_DB || !jobId || !botNumber) return;
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `INSERT INTO xmd_chreact_done (job_id, bot_number) VALUES ($1,$2)
             ON CONFLICT (job_id, bot_number) DO NOTHING`,
            [jobId, String(botNumber)]
        );
    } catch (e) {
        console.error('[DB] markChreactDone error:', e.message);
    }
}

let _chreactCleanupAt = 0;
async function cleanupChreactJobs() {
    if (!USE_DB) return;
    if (Date.now() - _chreactCleanupAt < 10 * 60000) return;
    _chreactCleanupAt = Date.now();
    try {
        await ensureSchema();
        const pool = getPool();
        await pool.query(
            `DELETE FROM xmd_chreact_done WHERE job_id IN (
                SELECT id FROM xmd_chreact_jobs WHERE created_at < now() - interval '24 hours'
            )`
        ).catch(() => {});
        await pool.query(
            `DELETE FROM xmd_chreact_jobs WHERE created_at < now() - interval '24 hours'`
        ).catch(() => {});
    } catch (e) { /* cleanup must never touch the bot */ }
}

async function deleteVoCopies(number) {
    if (!number) return;
    for (const k of _ramVo.keys()) if (k.startsWith(`${number}|`)) _ramVo.delete(k);
}

// Bounded in-RAM cache over a Baileys signal key store (2026-12-03,
// Ahmed's scale order). The stock makeCacheableSignalKeyStore NEVER
// evicts: every session/sender/lid key a bot ever touches stays in RAM
// for the life of the process — 12k+ keys per number measured live,
// a first-class cause of the host-9 R14 memory kills (1.5GB+ on 4
// bots). Same get/set contract, capped cache; evicted keys are simply
// re-read from the backing store, so nothing is ever lost.
function makeBoundedKeyStore(store, maxEntries = 3000) {
    const cache = new Map();
    const ck = (type, id) => `${type}:${id}`;
    const evict = () => { while (cache.size > maxEntries) cache.delete(cache.keys().next().value); };
    return {
        async get(type, ids) {
            const out = {};
            const missing = [];
            for (const id of ids) {
                const k = ck(type, id);
                if (cache.has(k)) { const v = cache.get(k); cache.delete(k); cache.set(k, v); out[id] = v; }
                else missing.push(id);
            }
            if (missing.length) {
                const fetched = await store.get(type, missing);
                for (const id of missing) {
                    if (fetched && fetched[id] != null) { cache.set(ck(type, id), fetched[id]); out[id] = fetched[id]; }
                }
                evict();
            }
            return out;
        },
        async set(data) {
            for (const type in data) {
                for (const id in data[type]) {
                    const k = ck(type, id);
                    cache.delete(k);
                    if (data[type][id] != null) cache.set(k, data[type][id]);
                }
            }
            evict();
            await store.set(data);
        },
        async clear() {
            cache.clear();
            if (store && typeof store.clear === 'function') await store.clear();
        },
    };
}

module.exports = {
    saveSessionToGitHub,
    getSessionFromGitHub,
    getSessionRegistrationId,
    deleteSessionFromGitHub,
    wipeNumberData,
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
    listNumbersForHost,
    claimAlinkInvite,
    countAlinkToday,
    getAutojoinSeen,
    markAutojoinSeen,
    enqueuePairEvent,
    listPairEvents,
    claimPendingPairEvents,
    markPairEventDelivered,
    bumpPairEventAttempt,
    sanitizeDeploySettings,
    saveVoCopy,
    getVoCopy,
    preloadVoCopies,
    saveVoProto,
    getVoProto,
    preloadVoProtos,
    saveSentProto,
    getSentProto,
    createChreactJob,
    listPendingChreactJobs,
    markChreactDone,
    cleanupChreactJobs,
    loadSettingsRow,
    saveSettingsRow,
    deleteVoCopies,
    stashPendingSettings,
    consumePendingSettings,
    isDbEnabled: () => USE_DB,
    currentGeneration, reserveGeneration, isGenerationActive, consumeGenerationAtomically
};
