// ============================================================
// AHMED XMD — plugins/get-pp.js
// ============================================================
// ============================================
// GET PP - AHMED XMD (FIXED)
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// 🔥 Reply System Working
// ============================================

const { xmd } = require('../xmd');
const { fakevCard } = require('../lib/fakevCard');
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// ============================================
const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function xmdBox(title, lines) {
    const t = String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
    return `${XMD_BANNER}\n┌──── *${t}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`;
}

// ============================================
// 🎯 TARGET RESOLVER (shared by .getpp / .savepp)
// FIX (Ahmed's report 2026-12-05): target parsing existed, but the
// reply branch read the author off the dispatcher's `quoted` object —
// which carries only { msg, type, data, mimetype, download } and NO
// author JID — so it never matched, and every call fell through to
// the sender fallback (= the bot's own number) → the bot's own DP.
// The author is now read from the raw message contextInfo, the same
// place the working group commands read it.
// Order: reply → quoted author · mention · number arg / "me" · sender.
// ============================================
async function resolvePpTarget(sock, mek, { isReply, text, sender, from, isGroup }) {
    let target = null;

    // ── 1: Reply → the quoted message's author ──
    if (isReply) {
        const msg = mek.message || {};
        const ci = msg.extendedTextMessage?.contextInfo ||
                   msg.imageMessage?.contextInfo ||
                   msg.videoMessage?.contextInfo ||
                   msg.audioMessage?.contextInfo ||
                   msg.documentMessage?.contextInfo ||
                   msg.stickerMessage?.contextInfo || null;
        if (ci) target = ci.participantAlt || ci.participant || null;
        // DM with no participant on the quote: the other party authored it.
        if (!target && !isGroup) target = from;
    }

    // ── 2: Mention ──
    if (!target) {
        const mentionedJid = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid;
        if (mentionedJid && mentionedJid.length > 0) {
            target = mentionedJid[0];
        }
    }

    // ── 3: Number argument (or "me") ──
    let invalidNumber = false;
    if (!target && text) {
        if (text.trim().toLowerCase() === 'me') {
            target = sender;
        } else {
            const input = text.replace(/[^0-9]/g, '');
            if (input.length >= 10) {
                target = `${input}@s.whatsapp.net`;
            } else {
                invalidNumber = true;
            }
        }
    }

    // ── 4: No target at all → the sender themselves ──
    if (!target && !invalidNumber) {
        target = sender;
    }

    // ── Normalize + resolve LID → phone-number JID when possible ──
    if (target) {
        try { target = jidNormalizedUser(target); } catch (e) {}
        if (target.endsWith('@lid')) {
            try {
                const pn = await sock.signalRepository?.lidMapping?.getPNForLID(target);
                if (pn) target = pn;
            } catch (e) {}
        }
    }

    return { target, invalidNumber };
}

async function ppDisplay(sock, target, fallbackName) {
    let displayName = fallbackName || 'Unknown';
    let displayNumber = '';
    try {
        const name = await sock.getName(target);
        if (name && !name.startsWith('+') && name !== 'Unknown') {
            displayName = name;
        }
    } catch (e) {}
    if (target && target.endsWith('@s.whatsapp.net')) {
        const num = target.split('@')[0];
        if (num && num.length >= 10) displayNumber = `+${num}`;
    }
    return { displayName, displayNumber };
}

xmd({
    pattern: "getpp",
    alias: ["dlpp", "profilepic", "getdp", "pp", "profile"],
    desc: "Get user profile picture",
    category: "general",
    react: "",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text, isGroup, sender, args, pushname, isReply, quoted, repliedType }) => {
    try {
        // ── Target: reply → that user · number → that number · none → sender ──
        const { target, invalidNumber } = await resolvePpTarget(xmd, mek, { isReply, text, sender, from, isGroup });
        if (invalidNumber) {
            return reply(`❌ *Use:* .getpp <number> — or reply to a user's message.`);
        }

        const { displayName, displayNumber } = await ppDisplay(xmd, target);

        // ============================================
        // 🔥 GET PROFILE PICTURE
        // ============================================

        let ppUrl = null;
        try {
            ppUrl = await xmd.profilePictureUrl(target, 'image');
        } catch (e) {
            // Try with participant format
            try {
                const participantJid = target.includes('@') ? target : `${target}@s.whatsapp.net`;
                ppUrl = await xmd.profilePictureUrl(participantJid, 'image');
            } catch (e2) {
                return reply(`❌ No profile picture found for *${displayName}*${displayNumber ? ` (${displayNumber})` : ''} — they may not have one set, or their privacy settings hide it.`);
            }
        }

        // ============================================
        // 🔥 SEND PROFILE PICTURE
        // ============================================

        const lines = [];
        if (displayName && displayName !== 'Unknown') lines.push(`│ ◦ *Name:* ${displayName}`);
        if (displayNumber) lines.push(`│ ◦ *Number:* ${displayNumber}`);
        if (!lines.length) lines.push(`│ ◦ Profile picture`);
        const caption = xmdBox('PROFILE PICTURE', lines);

        // ── Send PP ──
        await xmd.sendMessage(from, {
            image: { url: ppUrl },
            caption: caption
        }, { quoted: fakevCard });

        // ── Reaction ──
        await xmd.sendMessage(from, {
            react: { text: '', key: mek.key }
        });

    } catch (err) {
        console.error('GetPP Error:', err);
        reply(`❌ Could not fetch that profile picture. Please try again in a moment.`);
    }
});

// ============================================
// 🎀 SAVE PP COMMAND (FIXED)
// ============================================
xmd({
    pattern: "savepp",
    alias: ["savedp", "downloadpp"],
    desc: "Save profile picture to gallery",
    category: "general",
    react: "💕",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text, sender, isGroup, isOwner, isCreator, isReply, quoted }) => {
    try {
        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        // ── Same target logic as .getpp (reply → that user · number → that number) ──
        const { target, invalidNumber } = await resolvePpTarget(xmd, mek, { isReply, text, sender, from, isGroup });
        if (invalidNumber) {
            return reply(`❌ *Use:* .savepp <number> — or reply to a user's message.`);
        }

        const { displayName, displayNumber } = await ppDisplay(xmd, target, 'Your');

        // ── Get PP ──
        let ppUrl;
        try {
            ppUrl = await xmd.profilePictureUrl(target, 'image');
        } catch (e) {
            return reply(`❌ No profile picture found for *${displayName}*${displayNumber ? ` (${displayNumber})` : ''} — they may not have one set, or their privacy settings hide it.`);
        }

        const lines = [];
        if (displayName && displayName !== 'Unknown') lines.push(`│ ◦ *Name:* ${displayName}`);
        if (displayNumber) lines.push(`│ ◦ *Number:* ${displayNumber}`);
        if (!lines.length) lines.push(`│ ◦ Profile picture`);
        const caption = xmdBox('PROFILE SAVED', lines);

        await xmd.sendMessage(from, {
            image: { url: ppUrl },
            caption: caption
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, {
            react: { text: "", key: mek.key }
        });

    } catch (err) {
        console.error('SavePP Error:', err);
        reply(`❌ Could not fetch that profile picture. Please try again in a moment.`);
    }
});

console.log('GET PP Plugin Loaded!');
