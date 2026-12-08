// ============================================================
// AHMED XMD — one-shot session restore (2026-12-09 incident)
// Runs at boot ONLY when xmd_sessions is empty: imports the
// bundled restore-data.json (sessions + host claims captured
// by the hourly backup) into the shared Postgres, then never
// runs again. Any failure is logged and swallowed — boot must
// never break because of the restore.
// ============================================================
const fs = require('fs');
const path = require('path');

let done = false;

async function maybeRestore() {
    if (done) return;
    done = true;
    const url = process.env.XMD_DATABASE_URL || process.env.DATABASE_URL;
    if (!url) return;
    const dataFile = path.join(__dirname, '..', 'restore-data.json');
    if (!fs.existsSync(dataFile)) return;
    let Pool;
    try { ({ Pool } = require('pg')); } catch (_) { return; }
    const pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 2 });
    try {
        await pool.query(`CREATE TABLE IF NOT EXISTS xmd_sessions (
            number text PRIMARY KEY,
            creds text NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
        )`);
        await pool.query(`CREATE TABLE IF NOT EXISTS xmd_session_hosts (
            number text PRIMARY KEY,
            host_id text NOT NULL,
            status text NOT NULL DEFAULT 'running',
            updated_at timestamptz DEFAULT now()
        )`);
        const c = await pool.query('SELECT count(*)::int AS n FROM xmd_sessions');
        if (c.rows[0].n > 0) {
            console.log(`[RESTORE] skipped — ${c.rows[0].n} sessions already present`);
            return;
        }
        const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
        let s = 0, h = 0;
        for (const row of data.sessions || []) {
            const r = await pool.query(
                'INSERT INTO xmd_sessions (number, creds, updated_at) VALUES ($1, $2, COALESCE($3::timestamptz, now())) ON CONFLICT (number) DO NOTHING',
                [String(row.number), String(row.creds), row.updated_at || null]);
            s += r.rowCount;
        }
        for (const row of data.claims || []) {
            const r = await pool.query(
                'INSERT INTO xmd_session_hosts (number, host_id, status, updated_at) VALUES ($1, $2, $3, COALESCE($4::timestamptz, now())) ON CONFLICT (number) DO NOTHING',
                [String(row.number), String(row.host_id), String(row.status || 'running'), row.updated_at || null]);
            h += r.rowCount;
        }
        console.log(`[RESTORE] imported ${s} sessions, ${h} host claims`);
    } catch (e) {
        console.error('[RESTORE] failed (boot continues):', e.message);
    } finally {
        try { await pool.end(); } catch (_) {}
    }
}

module.exports = { maybeRestore };
