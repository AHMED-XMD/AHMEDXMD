// ============================================================
// AHMED XMD — lib/style.js
// ============================================================
// AHMED XMD - STYLE HELPER
// Developer: AHMED X
// Menu style ONLY (owner order 2026-11-26): every box in the bot
// uses the menu's banner/section style and the same footer. The
// old "girl" frames and the MISHU QUEEN footer were removed.
// Function names/signatures are unchanged so plugins keep working.
// ============================================================

const config = require('../settings');
const SC_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(t) { return String(t).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC_MAP[c.toUpperCase()] : c)).join('') }


const FOOTER = '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !';

// Serif-bold (the menu's section headers, e.g. 𝐒𝐘𝐒𝐓𝐄𝐌 𝐈𝐍𝐅𝐎).
function boldSerif(str) {
    return [...String(str)]
        .map((ch) => {
            const c = ch.codePointAt(0);
            if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return SC_MAP[String.fromCharCode(c).toUpperCase()];
            if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ce + c - 48);
            return ch;
        })
        .join('');
}

// Menu-style section box. Title is used as-is (plugins pass plain
// or pre-styled titles); rows are [emoji, label, value].
function sectionBox(title, rows, footer = null) {
    const body = rows
        .map(([emoji, label, value]) => `│ ${emoji} *${label}:* ${value || ''}`)
        .join('\n');
    return [
        `┌──── *${tt(title)}* ────┐`,
        body,
        '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
        '',
        footer || FOOTER,
    ].join('\n');
}

function girlBox(title, rows, footer = null) {
    return sectionBox(title, rows, footer);
}

function girlBoxAlt(title, rows) {
    return sectionBox(title, rows);
}

function girlMessage(text, title = null) {
    const lines = String(text).split('\n').map((line) => `│ ${line}`);
    if (title) {
        return [`┌──── *${tt(title)}* ────┐`, ...lines, '└━━━━━━━━━━━━━━━━━━━━━━━━┘', '', FOOTER].join('\n');
    }
    return [
        '╭━━〔 *AHMED XMD* 〕━━╮',
        ...lines,
        '╰━━━━━━━━━━━━━━╯',
        '',
        FOOTER,
    ].join('\n');
}

function girlSuccess(message) {
    return girlMessage(`✅ ${message}`, '✅ SUCCESS');
}

function girlError(message) {
    return girlMessage(`❌ ${message}`, '❌ ERROR');
}

function girlWarning(message) {
    return girlMessage(`⚠️ ${message}`, '⚠️ WARNING');
}

function girlInfo(message) {
    return girlMessage(`📌 ${message}`, '📌 INFO');
}

function girlHelp(title, rows) {
    return sectionBox(title, rows);
}

module.exports = {
    girlBox,
    girlBoxAlt,
    girlMessage,
    girlSuccess,
    girlError,
    girlWarning,
    girlInfo,
    girlHelp,
    boldSerif,
};
