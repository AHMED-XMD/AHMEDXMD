// ============================================================
// AHMED XMD — plugins/bot-settings.js
// ============================================================
// ============================================
// AHMED XMD - BOT COMMANDS
// 👑 Settings + Group Management
// Girl Power Mode: ON
// ============================================

const { xmd } = require('../xmd');
const config = require('../settings');
const { sleep } = require('../lib/functions');
const { getFacade } = require('../lib/xmd-adapter');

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
const OWNER_ONLY = '🔒 This command is for the bot owner only.';
// ============================================

// ============================================
// 📌 VARIABLES
// ============================================
let antibotAction = "off";
let warnings = {};

// ============================================
// 📌 MODE COMMAND
// ============================================
xmd({
    pattern: "mode",
    desc: "Set bot mode",
    category: "settings",
    react: "📌",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply("*Access Denied!*");

    if (!args[0]) {
        return reply(`📌 Current mode: *${config.MODE || 'public'}*\n\nUsage: .mode private/public/groups/inbox`);
    }

    const mode = args[0].toLowerCase();
    if (["private", "public", "groups", "inbox"].includes(mode)) {
        config.MODE = mode;
        return reply(`✅ Bot mode set to *${mode.toUpperCase()}*`);
    }
    return reply("❌ Invalid mode. Use: private, public, groups, inbox");
});

// ============================================
// ⌨️ AUTO TYPING
// ============================================
xmd({
    pattern: "autotyping",
    desc: "Enable/disable auto-typing",
    category: "settings",
    react: "⌨️",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply("*Access Denied!*");

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) return reply("Usage: .autotyping on/off");

    config.AUTO_TYPING = status === "on" ? "true" : "false";
    return reply(`✅ Auto typing ${status === "on" ? "enabled" : "disabled"}`);
});

// ============================================
// 🟢 ALWAYS ONLINE
// ============================================
xmd({
    pattern: "alwaysonline",
    desc: "Enable/disable always online",
    category: "settings",
    react: "🟢",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply, from }) => {
    if (!isOwner) return reply("*Access Denied!*");

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) return reply("Usage: .alwaysonline on/off");

    config.ALWAYS_ONLINE = status === "on" ? "true" : "false";
    await xmd.sendPresenceUpdate(status === "on" ? "available" : "unavailable", from);
    return reply(`✅ Bot is now ${status === "on" ? "online" : "offline"}`);
});

// ============================================
// 🎙️ AUTO RECORDING
// ============================================
xmd({
    pattern: "autorecording",
    desc: "Enable/disable auto-recording",
    category: "settings",
    react: "🎙️",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply, from }) => {
    if (!isOwner) return reply("*Access Denied!*");

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) return reply("Usage: .autorecording on/off");

    config.AUTO_RECORDING = status === "on" ? "true" : "false";
    await xmd.sendPresenceUpdate(status === "on" ? "recording" : "available", from);
    return reply(`✅ Auto recording ${status === "on" ? "enabled" : "disabled"}`);
});

// ============================================
// 👁️ AUTO SEEN — REMOVED (owner order 2026-12-05, Batch 8):
// .autoseen deleted; auto status view lives in our own system
// (.autostatus, per-number facade setting autoStatusView).
// ============================================

// ============================================
// ❤️ STATUS REACT
// ============================================
// Batch-8 wiring fix (2026-12-05): this toggle used to write the
// global config.AUTO_STATUS_REACT (RAM-only, shared by every
// number, reset on restart) — the per-number status pipeline in
// lib/xmd-features.js never read it, so ON did nothing durable.
// It now reads/writes the per-number facade setting
// `autoStatusReact`, the ONE source of truth the status handler
// in lib/xmd-features.js reads.
xmd({
    pattern: "statusreact",
    desc: "Enable/disable auto status reaction",
    category: "settings",
    react: "❤️",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply, botNumber }) => {
    if (!isOwner) return reply(OWNER_ONLY);

    const facade = getFacade(botNumber);
    await facade.load();
    const s = facade.settings;

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) {
        return reply(xmdBox('STATUS REACT', [
            `│ ◦ ❤️ *Status:* ${s.autoStatusReact ? 'ON' : 'OFF'}`,
            '│',
            '│ ◦ *Use:* .statusreact on / .statusreact off'
        ]));
    }

    s.autoStatusReact = status === "on";
    facade.saveSettings();
    return reply(xmdBox('STATUS REACT', [
        `│ ◦ ❤️ *Status:* ${status === "on" ? 'ON' : 'OFF'}`
    ]));
});

// ============================================
// 📖 AUTO READ (.read — renamed from .readmessage,
// owner order 2026-12-05, Batch 8)
// ============================================
xmd({
    pattern: "read",
    alias: ["autoread"],
    desc: "Enable/disable auto read",
    category: "settings",
    react: "📖",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply(OWNER_ONLY);

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) {
        return reply(xmdBox('AUTO READ', [
            `│ ◦ 📖 *Status:* ${config.READ_MESSAGE === 'true' ? 'ON' : 'OFF'}`,
            '│',
            '│ ◦ *Use:* .read on / .read off'
        ]));
    }

    config.READ_MESSAGE = status === "on" ? "true" : "false";
    return reply(xmdBox('AUTO READ', [
        `│ ◦ 📖 *Status:* ${status === "on" ? 'ON' : 'OFF'}`
    ]));
});
// ============================================
// HEART REACT
// ============================================
xmd({
    pattern: "heartreact",
    alias: ["heart"],
    desc: "Enable/disable heart react",
    category: "settings",
    react: "",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply(OWNER_ONLY);

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) {
        return reply(xmdBox('HEART REACT', [
            `│ ◦ ❤️ *Status:* ${String(config.HEART_REACT) === 'true' ? 'ON' : 'OFF'}`,
            '│',
            '│ ◦ *Use:* .heartreact on / .heartreact off'
        ]));
    }

    config.HEART_REACT = status === "on" ? "true" : "false";
    return reply(xmdBox('HEART REACT', [
        `│ ◦ ❤️ *Status:* ${status === "on" ? 'ON' : 'OFF'}`
    ]));
});

// ============================================
// 📢 STATUS REPLY
// ============================================
xmd({
    pattern: "statusreply",
    alias: ["autostatusreply"],
    desc: "Enable/disable status reply",
    category: "settings",
    react: "📢",
    filename: __filename
}, async (xmd, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply(OWNER_ONLY);

    const status = args[0]?.toLowerCase();
    if (!["on", "off"].includes(status)) {
        return reply(xmdBox('STATUS REPLY', [
            `│ ◦ 📢 *Status:* ${config.AUTO_STATUS_REPLY === 'true' ? 'ON' : 'OFF'}`,
            '│',
            '│ ◦ *Use:* .statusreply on / .statusreply off'
        ]));
    }

    config.AUTO_STATUS_REPLY = status === "on" ? "true" : "false";
    return reply(xmdBox('STATUS REPLY', [
        `│ ◦ 📢 *Status:* ${status === "on" ? 'ON' : 'OFF'}`
    ]));
});

// ============================================
// 🤖 ANTI BOT (Group)
// ============================================
xmd({
    pattern: "antibot",
    desc: "Anti-bot protection in groups",
    category: "group",
    react: "🤖",
    filename: __filename
}, async (xmd, mek, m, { args, reply }) => {
    const action = args[0]?.toLowerCase();
    if (!["off", "warn", "delete", "kick"].includes(action)) {
        return reply(`Current: ${antibotAction.toUpperCase()}\n\nUsage: .antibot off/warn/delete/kick`);
    }

    antibotAction = action;
    return reply(`✅ Antibot set to: ${action.toUpperCase()}`);
});

// ============================================
// 📢 BROADCAST
// ============================================
xmd({
    pattern: "broadcast",
    desc: "Send broadcast to all groups",
    category: "owner",
    react: "📢",
    filename: __filename
}, async (xmd, mek, m, { from, text, isOwner, reply }) => {
    if (!isOwner) return reply("*Access Denied!*");
    if (!text) return reply("Usage: .broadcast <message>");

    try {
        const groups = await xmd.groupFetchAllParticipating();
        const ids = Object.keys(groups);

        reply(`📢 Sending to ${ids.length} groups...`);

        let sent = 0;
        for (const id of ids) {
            try {
                await xmd.sendMessage(id, { text });
                sent++;
                await sleep(1000);
            } catch (e) {}
        }

        return reply(`✅ Sent to ${sent}/${ids.length} groups!`);
    } catch (e) {
        console.error('Broadcast Error:', e);
        reply('❌ Something went wrong. Please try again.');
    }
});

// ============================================
// 📋 SETTINGS LIST
// ============================================
xmd({
    pattern: "settings",
    alias: ["cmdlist", "setlist"],
    desc: "List all settings",
    category: "settings",
    react: "📋",
    filename: __filename
}, async (xmd, mek, m, { isOwner, reply }) => {
    if (!isOwner) return reply("*Access Denied!*");

    const list = `┌─── ❖ *𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒* ❖ ───┐
│ 🔧 *Prefix:* ${config.PREFIX || '.'}
│ 📌 *Mode:* ${config.MODE || 'public'}
│ ⌨️ *Auto Typing:* ${config.AUTO_TYPING || 'off'}
│ 🟢 *Always Online:* ${config.ALWAYS_ONLINE || 'off'}
│ 🎙️ *Auto Recording:* ${config.AUTO_RECORDING || 'off'}
│ 👁️ *Auto Seen:* ${config.AUTO_STATUS_SEEN || 'off'}
│ ❤️ *Status React:* ${config.AUTO_STATUS_REACT || 'off'}
│ 📖 *Auto Read:* ${config.READ_MESSAGE || 'off'}
│ 🚫 *Anti Bad Word:* ${config.ANTI_BAD_WORD || 'off'}
│ ❤️ *Auto React:* ${config.AUTO_REACT || 'off'}
│ *Heart React:* ${config.HEART_REACT || 'off'}
│ 📢 *Status Reply:* ${config.AUTO_STATUS_REPLY || 'off'}
│ 🚫 *Anti Link:* ${config.ANTI_LINK || 'off'}
│ 🤖 *Anti Bot:* ${antibotAction || 'off'}
└━━━━━━━━━━━━━━━━━━━━━━━━┘

*To change: .<command> on/off*
> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

    return reply(list);
});

console.log('AHMED XMD - Bot Commands Loaded!');
