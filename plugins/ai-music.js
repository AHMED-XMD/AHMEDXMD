// ============================================================
// AHMED XMD — plugins/ai-music.js
// ============================================================
// ============================================
// AI MUSIC GENERATOR - AHMED XMD
// 👑 Developer: AHMED X
// 🔥 Generate AI Music from Prompt
// ============================================

const { xmd } = require('../xmd');
const { sendInteractiveMessage } = require('gifted-btns');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const config = require('../config');

// ============================================
// 📌 NOTE (2026-12-05): .aimusic / .aimusiclyrics REMOVED on
// Ahmed's order — the davidcyriltech music upstream is dead
// (provider-side HTTP 500, "Insufficient balance"). Only the
// .musicstyles list remains in this file.
// ============================================

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// ============================================
// Batch-8 fix (2026-12-05): the old local girlBox frame was
// replaced with the house banner box, and every raw
// `Error: ${error.message}` reply was replaced with a clean
// branded line — the davidcyriltech music upstream currently
// answers HTTP 500 ("Insufficient balance" on the provider's
// own account), which used to leak straight to the user.

const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function xmdBox(title, lines) {
    const t = String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
    return `${XMD_BANNER}\n┌──── *${t}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`;
}
function failBox(title) {
    return xmdBox(title, [
        '│ ◦ ❌ The AI music service is unavailable right now.',
        '│ ◦ Please try again later.'
    ]);
}

// ============================================
// 🎵 AI MUSIC STYLES LIST
// ============================================

xmd({
    pattern: "musicstyles",
    alias: ["aistyles", "musicgenres"],
    desc: "Show AI music styles",
    category: "ai",
    react: "🎼",
    filename: __filename
}, async (xmd, mek, m, { from, reply }) => {
    try {
        const styles = xmdBox('AI MUSIC STYLES', [
            '│ ◦ 🎸 *Rock:* Heavy beats',
            '│ ◦ 🎤 *Rap:* Hip hop flow',
            '│ ◦ 🎹 *Pop:* Catchy melodies',
            '│ ◦ 🎧 *Electronic:* Synth vibes',
            '│ ◦ 🎻 *Classical:* Orchestra',
            '│ ◦ 🎷 *Jazz:* Smooth tunes',
            '│ ◦ 🎵 *Lo-fi:* Chill beats',
            '│ ◦ 🎶 *Ambient:* Relaxing'
        ]);

        reply(styles);

    } catch (error) {
        console.error('MusicStyles Error:', error);
        reply(failBox('AI MUSIC STYLES'));
    }
});

console.log('AI MUSIC GENERATOR plugin loaded!');
