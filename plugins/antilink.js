// ============================================================
// AHMED XMD — plugins/antilink.js
// ============================================================
// ============================================
// ANTI-LINK - AHMED XMD (FIXED)
// 👑 Developer: AHMED X
// 🔥 Delete Links Only - No Remove
// ============================================

const { xmd } = require('../xmd');
const config = require('../settings');

// ════════════════════════════════════════════════════════════
// 📁 ANTILINK - In-Memory Storage
// ════════════════════════════════════════════════════════════
const antilinkGroups = new Map();
const antilinkWarnings = new Map();

// ============================================
// 🔗 LINK DETECTION PATTERNS
// ============================================
const linkPatterns = [
    // WhatsApp
    /https?:\/\/(?:chat\.whatsapp\.com|wa\.me)\/\S+/gi,
    /https?:\/\/(?:www\.)?whatsapp\.com\/channel\/\S+/gi,
    /wa\.me\/\S+/gi,
    // Telegram
    /https?:\/\/(?:t\.me|telegram\.me)\/\S+/gi,
    // Social Media
    /https?:\/\/(?:www\.)?youtube\.com\/\S+/gi,
    /https?:\/\/youtu\.be\/\S+/gi,
    /https?:\/\/(?:www\.)?facebook\.com\/\S+/gi,
    /https?:\/\/fb\.me\/\S+/gi,
    /https?:\/\/(?:www\.)?instagram\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?twitter\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?x\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?tiktok\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?linkedin\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?snapchat\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?pinterest\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?reddit\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?discord\.gg\/\S+/gi,
    /https?:\/\/(?:www\.)?discord\.com\/\S+/gi,
    /https?:\/\/(?:www\.)?twitch\.tv\/\S+/gi,
    // Shorteners
    /https?:\/\/bit\.ly\/\S+/gi,
    /https?:\/\/tinyurl\.com\/\S+/gi,
    /https?:\/\/t\.co\/\S+/gi,
    // Generic URL
    /https?:\/\/\S+\.\S{2,6}(\/\S*)?/gi,
];

// ============================================
// 🎀 GIRL STYLE MESSAGE HELPER
// ============================================
function boldSerif(str) {
    return [...String(str)]
        .map((ch) => {
            const c = ch.codePointAt(0);
            if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d400 + c - 65);
            if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d41a + c - 97);
            if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ce + c - 48);
            return ch;
        })
        .join('');
}

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// 2026-12-05 sweep: the old ❖-frame girlMessage was converted
// to the menu house style, same (title, value, status) shape.
// ============================================
const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function _tt(title) {
    return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
}
function xmdPanel(title, lines) {
    return `${XMD_BANNER}\n┌──── *${_tt(title)}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`;
}
function girlMessage(title, value, status) {
    return xmdPanel(title, [`│ ◦ 📋 ${value}`, `│ ◦ ${status}`]);
}

// ============================================
// 👑 ANTI-LINK ON/OFF COMMAND
// ============================================
xmd({
    pattern: "antilink",
    alias: ["al", "linkprotect", "nolink"],
    desc: "Enable/disable antilink (delete links + warn)",
    category: "group",
    react: "",
    use: ".antilink on/off",
    filename: __filename
},
async (xmd, mek, m, { from, args, isGroup, isOwner, isCreator, isAdmins, isBotAdmins, reply }) => {
    try {
        if (!isGroup) return reply(girlMessage('ANTI-LINK', 'Groups only', '❌'));
        if (!isOwner && !isCreator && !isAdmins) return reply(girlMessage('ANTI-LINK', '🔒 This command is for group admins only.', '❌'));
        if (!isBotAdmins) return reply(girlMessage('ANTI-LINK', '🔒 This command is for group admins only.', '❌'));

        const action = (args[0] || '').toLowerCase();
        if (!['on', 'off', 'status'].includes(action)) {
            const status = antilinkGroups.get(from) ? '🟢 ENABLED' : '🔴 DISABLED';
            return reply(girlMessage('ANTI-LINK STATUS', status, `📌 Use: .antilink on/off`));
        }

        if (action === 'on') {
            antilinkGroups.set(from, true);
            reply(girlMessage('ANTI-LINK', 'Enabled ✅', '🟢 Protection Active'));
        } else if (action === 'off') {
            antilinkGroups.set(from, false);
            for (const key of antilinkWarnings.keys()) {
                if (key.startsWith(from + ':')) antilinkWarnings.delete(key);
            }
            reply(girlMessage('ANTI-LINK', 'Disabled ❌', '🔴 Protection Inactive'));
        } else {
            const status = antilinkGroups.get(from) ? '🟢 ENABLED' : '🔴 DISABLED';
            reply(girlMessage('ANTI-LINK STATUS', status, '📌 Use: .antilink on/off'));
        }

    } catch (e) {
        console.error('Anti-Link cmd error:', e);
        reply(girlMessage('ANTI-LINK', 'Error occurred', '❌'));
    }
});

// ============================================
// 🛡️ ANTI-LINK DETECTOR (Delete Only - No Remove)
// ============================================
xmd({
    on: "body"
},
async (xmd, mek, m, { from, body, sender, isGroup, isAdmins, isBotAdmins, reply, isOwner }) => {
    try {
        // ── Skip if not group ──
        if (!isGroup) return;
        
        // ── Skip if sender is admin ──
        if (isAdmins) return;
        
        // ── Skip if bot is not admin ──
        if (!isBotAdmins) return;
        
        // ── Skip if antilink is not enabled ──
        if (!antilinkGroups.get(from)) return;

        // ── Check if body exists ──
        const msgText = (body || '').toString();
        if (!msgText) return;

        // ── Check for links ──
        let hasLink = false;
        for (const pattern of linkPatterns) {
            pattern.lastIndex = 0;
            if (pattern.test(msgText)) {
                hasLink = true;
                break;
            }
        }

        if (!hasLink) return;

        // ── Get sender JID ──
        const senderJid = sender || mek.key?.participant || mek.key?.remoteJid;
        if (!senderJid) return;

        // ═══════════════════════════════════════════
        // 🔥 FIXED: Delete Only - No Remove
        // ═══════════════════════════════════════════

        // ── Delete the message ──
        try { 
            await xmd.sendMessage(from, { delete: mek.key }); 
            console.log(`[AntiLink] Deleted link from ${senderJid.split('@')[0]}`);
        } catch (e) {
            console.error('[AntiLink] Delete error:', e.message);
        }

        // ── Send warning (without remove threat) ──
        const warnKey = `${from}:${senderJid}`;
        const userWarnings = antilinkWarnings.get(warnKey) || 0;
        antilinkWarnings.set(warnKey, userWarnings + 1);

        let warningText = '';
        if (userWarnings === 0) {
            warningText = `⚠️ Warning ${userWarnings + 1}/3`;
        } else if (userWarnings === 1) {
            warningText = `⚠️⚠️ Warning ${userWarnings + 1}/3`;
        } else {
            warningText = `⚠️⚠️⚠️ Warning ${userWarnings + 1}/3 (Final Warning!)`;
        }

        await xmd.sendMessage(from, {
            text: xmdPanel('LINK DETECTED', [
                `│ ◦ 👤 @${senderJid.split('@')[0]}`,
                '│ ◦ 🔗 Links are not allowed!',
                '│ ◦ 🗑️ Message deleted',
                `│ ◦ ${warningText}`,
                '│ ◦ 💡 Please avoid sending links'
            ]),
            mentions: [senderJid]
        });

    } catch (e) {
        console.error('Anti-Link detect error:', e);
    }
});

// ============================================
// 🔄 RESET WARNINGS COMMAND
// ============================================
xmd({
    pattern: "resetwarnings",
    alias: ["resetwarn", "clearwarn", "rw"],
    desc: "Reset user warnings in group",
    category: "group",
    react: "🔄",
    filename: __filename
},
async (xmd, mek, m, { from, reply, isGroup, isAdmins, isOwner, isCreator, sender, isReply, quoted }) => {
    try {
        if (!isGroup) return reply(girlMessage('RESET WARNINGS', 'Groups only', '❌'));
        if (!isOwner && !isCreator && !isAdmins) return reply(girlMessage('RESET WARNINGS', '🔒 This command is for group admins only.', '❌'));

        let targetUser = sender;
        
        // ── Check if replying to someone ──
        if (isReply && quoted) {
            const quotedMsg = quoted.msg || quoted;
            if (quotedMsg?.sender) {
                targetUser = quotedMsg.sender;
            } else if (quotedMsg?.key?.participant) {
                targetUser = quotedMsg.key.participant;
            }
        } else {
            // ── Check if mentioned someone ──
            const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid;
            if (mentioned && mentioned.length > 0) {
                targetUser = mentioned[0];
            }
        }

        const warnKey = `${from}:${targetUser}`;
        if (antilinkWarnings.has(warnKey)) {
            antilinkWarnings.delete(warnKey);
            await xmd.sendMessage(from, {
                text: xmdPanel('WARNINGS RESET', [
                    `│ ◦ 👤 @${targetUser.split('@')[0]}`,
                    '│ ◦ ✅ *Warnings:* Cleared'
                ]),
                mentions: [targetUser]
            });
        } else {
            await xmd.sendMessage(from, {
                text: `@${targetUser.split('@')[0]} has no warnings!`,
                mentions: [targetUser]
            });
        }

    } catch (error) {
        console.error("Reset Warnings Error:", error);
        reply(girlMessage('ERROR', 'Something went wrong. Please try again.', '❌'));
    }
});

// ============================================
// 📊 ANTI-LINK STATUS COMMAND
// ============================================
xmd({
    pattern: "antilinkstatus",
    alias: ["alstatus", "alcheck"],
    desc: "Check antilink status in group",
    category: "group",
    react: "📊",
    filename: __filename
},
async (xmd, mek, m, { from, reply, isGroup, isAdmins, isOwner, isCreator }) => {
    try {
        if (!isGroup) return reply(girlMessage('ANTI-LINK STATUS', 'Groups only', '❌'));
        if (!isOwner && !isCreator && !isAdmins) return reply(girlMessage('ANTI-LINK STATUS', '🔒 This command is for group admins only.', '❌'));

        const isEnabled = antilinkGroups.get(from) || false;
        const status = isEnabled ? '🟢 ENABLED' : '🔴 DISABLED';
        
        let warnCount = 0;
        for (const key of antilinkWarnings.keys()) {
            if (key.startsWith(from + ':')) warnCount++;
        }

        reply(xmdPanel('ANTI-LINK STATUS', [
            `│ ◦ ${status}`,
            `│ ◦ ⚠️ *Active Warnings:* ${warnCount}`,
            '│ ◦ 🔗 *Links:* Blocked & Deleted',
            '│ ◦ 🚫 *Remove:* DISABLED (Only Warnings)'
        ]));

    } catch (error) {
        console.error("Anti-Link Status Error:", error);
        reply(girlMessage('ERROR', 'Something went wrong. Please try again.', '❌'));
    }
});

console.log('ANTI-LINK plugin loaded! (Delete Only - No Remove)');
