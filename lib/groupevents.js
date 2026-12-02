// ============================================================
// AHMED XMD — lib/groupevents.js
// ============================================================
// ============================================
// 📁 lib/groupevents.js - FIXED
// ============================================

// ========== FIX: Check if config exists ==========
const config = require('../config');
const { sms } = require('./msg');

// ========== FIX: Safely require ==========
let GroupEvents = {};

try {
    // Your group events logic here
    GroupEvents = async (conn, update) => {
        try {
            // Owner order 2026-11-27: the bot sends NO group announcements
            // on its own — the old global GROUP_WELCOME default fired
            // welcome/goodbye notes for strangers joining/leaving groups
            // all morning in a link group and got the bot removed.
            const { id, participants, action } = update;

            // Per-group toggles (owner order 2026-11-27): welcome/goodbye
            // fire ONLY in a group where they were turned on in THAT group
            // (.welcome on / .goodbye on). Default OFF in every group —
            // the global GROUP_WELCOME config no longer applies.
            let gs = null;
            try {
                const { getFacade } = require('./xmd-adapter');
                const num = String(conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
                const facade = num ? getFacade(num) : null;
                gs = facade?.settings?.groups?.[id] || null;
            } catch (e) {}
            const welcomeOn = !!(gs && gs.welcome === true);
            const goodbyeOn = !!(gs && gs.goodbye === true);

            // TEST BUILD (2026-11-29): .adminlock enforcement —
            // Toxic's antipromote + antidemote, merged, to Ahmed's spec:
            //  - admin demotes someone  -> bot re-promotes them AND
            //    demotes the admin who did it.
            //  - admin promotes a user  -> bot demotes that user AND
            //    demotes the admin who did it.
            //  - the bot NEVER demotes itself or a sudo number, and the
            //    bot's / sudo's own actions are never undone. Identity is
            //    checked in BOTH number and LID form — a LID-form author
            //    once made the bot demote ITSELF (Ahmed saw it live).
            //  - every action is announced in the group, tagging all
            //    admins, saying who did what and what the bot did.
            try {
                const lock = gs && gs.adminlock;
                if (lock && (action === 'promote' || action === 'demote') && update.author) {
                    const digitsOf = (v) => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '');
                    const pnDigits = async (jid) => {
                        const raw = String(jid || '');
                        if (!raw.endsWith('@lid')) return digitsOf(raw);
                        try {
                            const pn = await conn.signalRepository?.lidMapping?.getPNForLID(raw);
                            return pn ? digitsOf(pn) : digitsOf(raw);
                        } catch { return digitsOf(raw); }
                    };
                    const botPn = digitsOf(conn.user?.id);
                    const botLidD = digitsOf(conn.authState?.creds?.me?.lid || conn.user?.lid || '');
                    let sudoList = [];
                    try {
                        const { getFacade } = require('./xmd-adapter');
                        const num2 = digitsOf(conn.user?.id);
                        const fac2 = num2 ? getFacade(num2) : null;
                        sudoList = (fac2 && fac2.settings && fac2.settings.sudo) || [];
                    } catch {}
                    const sudoSet = new Set(sudoList.map(digitsOf).filter(Boolean));
                    const isProtected = (d) => !!d && (d === botPn || (botLidD && d === botLidD) || sudoSet.has(d));
                    const authorD = await pnDigits(update.author);
                    const targetObjs = (participants || []).map((p) => (typeof p === 'string' ? { id: p } : p)).filter((p) => p && p.id);
                    if (authorD && !isProtected(authorD) && targetObjs.length) {
                        const enabled = action === 'demote' ? lock.antidemote : lock.antipromote;
                        if (enabled) {
                            const meta = await conn.groupMetadata(id).catch(() => null);
                            const parts = (meta && meta.participants) || [];
                            const sendJid = (p) => (p.phoneNumber ? `${digitsOf(p.phoneNumber)}@s.whatsapp.net` : p.id);
                            const findPart = async (d, rawId) => parts.find((p) => digitsOf(p.phoneNumber || '') === d || digitsOf(p.id) === d || (rawId && p.id === rawId));
                            const authorPart = await findPart(authorD, update.author);
                            const authorJid = authorPart ? sendJid(authorPart) : (String(update.author).endsWith('@lid') ? `${authorD}@s.whatsapp.net` : update.author);
                            // Display digits come from group metadata's
                            // phoneNumber — the LID mapping store does not
                            // resolve these LIDs, so pnDigits falls back to
                            // raw LID digits (wrong numbers in the notice).
                            const authorDisplay = digitsOf((authorPart && authorPart.phoneNumber) || '') || authorD;
                            const targets = [];
                            for (const p of targetObjs) {
                                const td = p.phoneNumber ? digitsOf(p.phoneNumber) : await pnDigits(p.id);
                                if (isProtected(td)) continue;
                                const mp = await findPart(td, p.id);
                                targets.push({ jid: mp ? sendJid(mp) : p.id, digits: digitsOf((mp && mp.phoneNumber) || '') || td });
                            }
                            if (targets.length) {
                                const targetJids = targets.map((t) => t.jid);
                                const targetText = targets.map((t) => `@${t.digits}`).join(', ');
                                let actionLine = '';
                                if (action === 'demote') {
                                    await conn.groupParticipantsUpdate(id, targetJids, 'promote').catch(() => {});
                                    await conn.groupParticipantsUpdate(id, [authorJid], 'demote').catch(() => {});
                                    actionLine = `${targetText} promoted back, and @${authorDisplay} demoted`;
                                } else {
                                    await conn.groupParticipantsUpdate(id, targetJids, 'demote').catch(() => {});
                                    await conn.groupParticipantsUpdate(id, [authorJid], 'demote').catch(() => {});
                                    actionLine = `${targetText} demoted, and @${authorDisplay} demoted too`;
                                }
                                // Same moment: mute the group (only admins
                                // can send) — Ahmed's order 2026-11-29. The
                                // await MUST sit inside try/catch: a sync
                                // throw from this call previously killed the
                                // whole block and the notice never sent.
                                let muted = false;
                                try { await conn.groupSettingUpdate(id, 'announcement'); muted = true; } catch (e) {}
                                const adminParts = parts.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
                                const adminJids = adminParts.map(sendJid);
                                // Notice in English; all admins stay tagged
                                // via mentions only — no visible admin list
                                // (Ahmed's order 2026-11-29).
                                const lines = [
                                    '🔒 *ᴀᴅᴍɪɴ ʟᴏᴄᴋ*',
                                    `🚫 @${authorDisplay} ${action === 'demote' ? 'demoted' : 'promoted'} ${targetText}`,
                                    `⚡ *Bot action:* ${actionLine}`,
                                    ...(muted ? ['🔇 *Group muted* — only admins can send messages now'] : []),
                                ];
                                lines.push('', '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !');
                                const mentions = [...new Set([authorJid, ...targetJids, ...adminJids])];
                                await conn.sendMessage(id, { text: lines.join('\n'), mentions }).catch(() => {});
                            }
                        }
                    }
                }
            } catch (e) {}

            if (action === 'add' && !welcomeOn) return;
            if (action === 'remove' && !goodbyeOn) return;
            if ((action === 'promote' || action === 'demote') && !welcomeOn) return;
            
            if (!id || !participants) return;
            
            // Get group metadata
            let groupMetadata;
            try {
                groupMetadata = await conn.groupMetadata(id);
            } catch (e) {
                return;
            }
            
            // Get group admins
            const admins = groupMetadata.participants
                .filter(p => p.admin === 'admin' || p.admin === 'superadmin')
                .map(p => p.id);
            
            // Bot JID
            const botJid = conn.user.id.split(':')[0] + '@s.whatsapp.net';
            
            // Check if bot is admin
            const isBotAdmin = admins.includes(botJid);
            
            // Process each participant
            for (const participant of participants) {
                const userJid = participant.id || participant;
                
                if (action === 'add') {
                    // New member added — only when THIS group opted in.
                    if (welcomeOn) {
                        const welcomeMsg = config.WELCOME_MESSAGE || 'Welcome to the group!';
                        await conn.sendMessage(id, {
                            text: `┌──── *ᴡᴇʟᴄᴏᴍᴇ* ────┐\n│ 👋 @${userJid.split('@')[0]}\n│ 🏰 *${groupMetadata.subject || 'Group'}*\n│ ${welcomeMsg}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'remove') {
                    // Member removed — only when THIS group opted in.
                    if (goodbyeOn) {
                        const goodbyeMsg = config.GOODBYE_MESSAGE || 'Goodbye!';
                        await conn.sendMessage(id, {
                            text: `┌──── *ɢᴏᴏᴅʙʏᴇ* ────┐\n│ 👋 @${userJid.split('@')[0]}\n│ ${goodbyeMsg}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'promote') {
                    // Member promoted to admin
                    if (isBotAdmin) {
                        await conn.sendMessage(id, {
                            text: `@${userJid.split('@')[0]} is now an admin! 👑`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'demote') {
                    // Member demoted from admin
                    if (isBotAdmin) {
                        await conn.sendMessage(id, {
                            text: `@${userJid.split('@')[0]} is no longer an admin.`,
                            mentions: [userJid]
                        });
                    }
                }
            }
            
        } catch (error) {
            console.error('[GroupEvents] Error:', error.message);
        }
    };
    
} catch (error) {
    console.error('[GroupEvents] Load error:', error.message);
    GroupEvents = async () => {};
}

module.exports = GroupEvents;
