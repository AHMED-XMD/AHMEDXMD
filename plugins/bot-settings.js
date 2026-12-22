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
const SETTINGS_UNAVAILABLE = 'Settings are temporarily unavailable. Please try again.';
async function privateSetting({ isOwner, reply, args, botNumber }, key, title, icon, command) {
    if (!isOwner) return reply(OWNER_ONLY);
    if (!botNumber) return reply(SETTINGS_UNAVAILABLE);
    const facade = getFacade(botNumber);
    if ((await facade.load()) !== true) return reply(SETTINGS_UNAVAILABLE);
    const status = args?.[0]?.toLowerCase();
    if (status !== 'on' && status !== 'off') {
        return reply(xmdBox(title, [
            `│ ◦ ${icon} *Status:* ${facade.settings[key] === true ? 'ON' : 'OFF'}`,
            '│',
            `│ ◦ *Use:* .${command} on / .${command} off`
        ]));
    }
    if (!(await facade.setPrivateAutomation(key, status === 'on'))) {
        return reply(SETTINGS_UNAVAILABLE);
    }
    return reply(xmdBox(title, [`│ ◦ ${icon} *Status:* ${status === 'on' ? 'ON' : 'OFF'}`]));
}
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
}, async (_sock, _mek, _m, { args, isOwner, reply, botNumber }) => {
    if (!isOwner) return reply(OWNER_ONLY);
    if (!botNumber) return reply(SETTINGS_UNAVAILABLE);
    const facade = getFacade(botNumber);
    if ((await facade.load()) !== true) return reply(SETTINGS_UNAVAILABLE);
    const value = args?.[0]?.toLowerCase();
    const usage = 'Usage: .mode private/public/groups/inbox';
    if (!value) return reply(`📌 Current mode: *${facade.settings.mode === 'self' ? 'private' : facade.settings.mode}*\n\n${usage}`);
    if (!['private', 'self', 'public', 'groups', 'inbox'].includes(value)) return reply('❌ Invalid mode. ' + usage);
    if (!(await facade.setCommandMode(value === 'private' ? 'self' : value))) return reply(SETTINGS_UNAVAILABLE);
    return reply(`✅ Bot mode set to *${(value === 'self' ? 'private' : value).toUpperCase()}*`);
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
// (.autostatus, per-number facade setting autoStatusViewOptIn).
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
}, async (_sock, _mek, _m, ctx) => privateSetting(ctx, 'autoReadMessages', 'AUTO READ', '📖', 'read'));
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
}, async (_sock, _mek, _m, ctx) => privateSetting(ctx, 'autoStatusReply', 'STATUS REPLY', '📢', 'statusreply'));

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
}, async (xmd, mek, m, { isOwner, reply, botNumber }) => {
    if (!isOwner) return reply("*Access Denied!*");
    if (!botNumber) return reply(SETTINGS_UNAVAILABLE);
    const facade = getFacade(botNumber);
    if ((await facade.load()) !== true) return reply(SETTINGS_UNAVAILABLE);

    const s = facade.settings;
    const onOff = value => value === true ? "ON" : "OFF";
    const list = `┌─── ❖ *𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒* ❖ ───┐
│ 🔧 *Prefix:* ${s.prefix === '' ? '(none)' : s.prefix}
│ 📌 *Mode:* ${s.mode}
│ ⌨️ *Auto Typing:* ${onOff(s.autoTyping)}
│ 🟢 *Always Online:* ${onOff(s.alwaysOnline)}
│ 🎙️ *Auto Recording:* ${onOff(s.autoRecording)}
│ 👁️ *Auto Seen:* ${facade.settings.autoStatusViewOptIn === true ? 'ON' : 'OFF'}
│ ❤️ *Status React:* ${onOff(s.autoStatusReact)}
│ 📖 *Auto Read:* ${facade.settings.autoReadMessages === true ? 'ON' : 'OFF'}
│ 🚫 *Anti Bad Word:* ${config.ANTI_BAD_WORD || 'off'}
│ ❤️ *Auto React:* ${onOff(s.autoReact)}
│ *Heart React:* ${config.HEART_REACT || 'off'}
│ 📢 *Status Reply:* ${facade.settings.autoStatusReply === true ? 'ON' : 'OFF'}
│ 🚫 *Anti Link:* ${config.ANTI_LINK || 'off'}
│ 🤖 *Anti Bot:* ${antibotAction || 'off'}
└━━━━━━━━━━━━━━━━━━━━━━━━┘

*To change: .<command> on/off*
> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

    return reply(list);
});

console.log('AHMED XMD - Bot Commands Loaded!');
