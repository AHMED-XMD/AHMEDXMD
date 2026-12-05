// ============================================================
// AHMED XMD — plugins/group.js
// ============================================================
// ============================================
// AHMED XMD - GROUP COMMANDS (FIXED)
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// 🔧 FIXED: Bot self-kick prevention
// ============================================

const { xmd } = require('../xmd');
const config = require('../settings');
const { sleep } = require('../lib/functions');
const { isUrl } = require('../lib/functions');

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
function failBox(title) {
    return xmdBox(title, [
        '│ ◦ ❌ Something went wrong while running that command.',
        '│ ◦ Please try again in a moment.'
    ]);
}

// ============================================
// 🔧 HELPER: GET TARGET USERS
// ============================================
function getTargetUsers(mek, m, mentionedJid) {
    let users = [];
    
    // 1. Check mentionedJid (direct from command)
    if (mentionedJid && mentionedJid.length > 0) {
        users = mentionedJid;
    }
    
    // 2. Check from message contextInfo (mentions in text)
    if (users.length === 0 && m.message?.extendedTextMessage?.contextInfo?.mentionedJid) {
        users = m.message.extendedTextMessage.contextInfo.mentionedJid;
    }
    
    // 3. Check quoted message
    if (users.length === 0 && mek.quoted && mek.quoted.sender) {
        users = [mek.quoted.sender];
    }
    
    // 4. Check from quoted message in contextInfo
    if (users.length === 0 && m.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
        const quotedSender = m.message.extendedTextMessage.contextInfo.participant;
        if (quotedSender) {
            users = [quotedSender];
        }
    }
    
    return users;
}

// ============================================
// 🚫 KICK COMMAND (FIXED - Bot Self-Kick Prevention)
// ============================================
xmd({
  pattern: "kick",
  alias: ["k", "remove"],
  desc: "Remove a user from the group",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  isGroup,
  quoted,
  reply,
  mentionedJid,
  sender,
  isOwner,
  isCreator,
  isAdmins,
  isBotAdmins
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");
    if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
    if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

    let users = getTargetUsers(mek, m, mentionedJid);

    if (users.length === 0) {
      return reply("Please mention or quote a user to remove!\nExample: .kick @user");
    }

    users = [...new Set(users.filter(user => user && user.includes('@')))];
    if (users.length === 0) return reply("Couldn't determine target user!");

    // 🔧 FIX: Get bot JID and remove it from users array
    const botJid = xmd.user.id;
    const botNumber = botJid.split(':')[0].split('@')[0];
    
    // 🔧 FIX: Filter out bot's JID from users
    users = users.filter(user => {
        const userNumber = user.split('@')[0];
        return user !== botJid && userNumber !== botNumber;
    });

    // 🔧 FIX: Also filter out owner's JID if trying to remove owner
    const ownerNumber = config.OWNER_NUMBER || '923714628395';
    users = users.filter(user => {
        const userNumber = user.split('@')[0];
        return userNumber !== ownerNumber;
    });

    if (users.length === 0) {
      return reply("Cannot remove bot or owner!");
    }

    if (users.includes(sender) && !isOwner && !isCreator) {
      return reply("You can't kick yourself!");
    }

    try {
      await xmd.groupParticipantsUpdate(from, users, "remove");
      
      if (users.length === 1) {
        reply(`✅ Successfully removed @${users[0].split('@')[0]} from group.`, { mentions: users });
      } else {
        reply(`✅ Successfully removed ${users.length} users from group.`, { mentions: users });
      }
    } catch (kickError) {
      if (kickError.message.includes("not authorized") || kickError.message.includes("admin")) {
        reply("🔒 This command is for group admins only.");
      } else {
        reply('❌ Failed to kick that member. Please try again.');
      }
    }

  } catch (err) {
    console.error("Kick Error:", err);
    reply(failBox('KICK'));
  }
});

// ============================================
// 👑 PROMOTE COMMAND
// ============================================
xmd({
  pattern: "promote",
  alias: ["p", "giveadmin", "makeadmin"],
  desc: "Promote a user to admin",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  isGroup,
  quoted,
  reply,
  mentionedJid,
  sender,
  isOwner,
  isCreator,
  isAdmins,
  isBotAdmins
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");
    if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
    if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

    let users = getTargetUsers(mek, m, mentionedJid);

    if (users.length === 0) {
      return reply("Please mention or quote a user to promote!\nExample: .promote @user");
    }

    users = [...new Set(users.filter(user => user && user.includes('@')))];
    if (users.length === 0) return reply("Couldn't determine target user!");

    try {
      await xmd.groupParticipantsUpdate(from, users, "promote");
      
      if (users.length === 1) {
        reply(`✅ Successfully promoted @${users[0].split('@')[0]} to admin.`, { mentions: users });
      } else {
        reply(`✅ Successfully promoted ${users.length} users to admin.`, { mentions: users });
      }
    } catch (promoteError) {
      if (promoteError.message.includes("not authorized") || promoteError.message.includes("admin")) {
        reply("🔒 This command is for group admins only.");
      } else if (promoteError.message.includes("already")) {
        reply("User is already an admin!");
      } else {
        reply('❌ Failed to promote that member. Please try again.');
      }
    }

  } catch (err) {
    console.error("Promote Error:", err);
    reply(failBox('PROMOTE'));
  }
});

// ============================================
// ⬇️ DEMOTE COMMAND
// ============================================
xmd({
  pattern: "demote",
  alias: ["d", "dismiss", "removeadmin"],
  desc: "Demote a group admin",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  isGroup,
  quoted,
  reply,
  mentionedJid,
  sender,
  isOwner,
  isCreator,
  isAdmins,
  isBotAdmins
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");
    if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
    if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

    let users = getTargetUsers(mek, m, mentionedJid);

    if (users.length === 0) {
      return reply("Please mention or quote an admin to demote!\nExample: .demote @admin");
    }

    users = [...new Set(users.filter(user => user && user.includes('@')))];
    if (users.length === 0) return reply("Couldn't determine target user!");

    try {
      await xmd.groupParticipantsUpdate(from, users, "demote");
      
      if (users.length === 1) {
        reply(`✅ Successfully demoted @${users[0].split('@')[0]} from admin.`, { mentions: users });
      } else {
        reply(`✅ Successfully demoted ${users.length} admins.`, { mentions: users });
      }
    } catch (demoteError) {
      if (demoteError.message.includes("not authorized") || demoteError.message.includes("admin")) {
        reply("🔒 This command is for group admins only.");
      } else if (demoteError.message.includes("not admin")) {
        reply("User is not an admin!");
      } else {
        reply('❌ Failed to demote that member. Please try again.');
      }
    }

  } catch (err) {
    console.error("Demote Error:", err);
    reply(failBox('DEMOTE'));
  }
});

// ============================================
// ➕ ADD COMMAND
// ============================================
xmd({
  pattern: "add",
  alias: ["adduser", "addmember"],
  desc: "Add user to group",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  isGroup,
  reply,
  isOwner,
  isCreator,
  isAdmins,
  isBotAdmins,
  args = [],
  mentionedJid,
  text,
  body
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");
    if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
    if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

    let users = getTargetUsers(mek, m, mentionedJid);

    if (users.length === 0 && text) {
      const textString = String(text || "").trim();
      const directNumbers = textString.match(/\d{10,15}/g);
      if (directNumbers) {
        users = directNumbers.map(num => {
          let cleanNum = num.replace(/\D/g, '');
          if (cleanNum.startsWith('3')) {
            cleanNum = '92' + cleanNum;
          }
          if (cleanNum.length >= 10) {
            return cleanNum + '@s.whatsapp.net';
          }
          return null;
        }).filter(Boolean);
      }
    }

    if (users.length === 0 && body) {
      const bodyString = String(body);
      const numbers = bodyString.match(/\d{10,15}/g);
      if (numbers) {
        users = numbers.map(num => {
          let cleanNum = num.replace(/\D/g, '');
          if (cleanNum.startsWith('3')) {
            cleanNum = '92' + cleanNum;
          }
          return cleanNum + '@s.whatsapp.net';
        }).filter(num => num.length >= 10);
      }
    }

    if (users.length === 0) {
      return reply(`Please mention users or provide phone numbers!\n\nExamples:\n• .add @user (mention someone)\n• .add 923001234567\n• .add 3001234567\n• .add @user1 @user2`);
    }

    users = [...new Set(users)];
    const validUsers = users.filter(user => {
      const num = user.split('@')[0];
      return num.length >= 10 && num.length <= 16;
    });

    if (validUsers.length === 0) {
      return reply("Invalid phone numbers! Please provide valid 10-16 digit numbers.");
    }

    try {
      await xmd.groupParticipantsUpdate(from, validUsers, "add");
      reply(`✅ ${validUsers.length} user(s) added to the group.\n\nAdded: ${validUsers.map(u => u.split('@')[0]).join(', ')}`);
    } catch (addError) {
      if (addError.message.includes("not authorized") || addError.message.includes("admin")) {
        reply("🔒 This command is for group admins only.");
      } else if (addError.message.includes("not in contacts")) {
        reply("Some users are not in your contacts. Please add them to your WhatsApp contacts first.");
      } else if (addError.message.includes("invite")) {
        reply("Cannot add users. Group may have restrictions or users have privacy settings.");
      } else {
        reply('❌ Failed to add that user. Please try again.');
      }
    }

  } catch (err) {
    console.error("Add Error:", err);
    reply(failBox('ADD'));
  }
});

// ============================================
// 📢 TAGALL COMMAND
// ============================================
xmd({
  pattern: "tagall",
  alias: ["gc_tagall", "mentionall"],
  desc: "Tag all members",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  participants,
  reply,
  isGroup,
  body,
  command
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");

    let message = body.slice(body.indexOf(command) + command.length).trim();
    if (!message) message = "Attention Everyone!";

    let text = `📢 *TAG ALL*\n\n📝 Message: ${message}\n\n`;
    
    participants.forEach((member, i) => {
      text += `${i+1}. @${member.id.split('@')[0]}\n`;
    });
    
    text += `\n✅ Total: ${participants.length} members`;

    await xmd.sendMessage(from, {
      text: text,
      mentions: participants.map(p => p.id)
    }, { quoted: mek });

  } catch (err) {
    console.error("TagAll Error:", err);
    reply(failBox('TAG ALL'));
  }
});

// ============================================
// 🔍 ADMIN CHECK COMMAND
// ============================================
xmd({
  pattern: "admincheck",
  alias: ["checkadmin", "admintest"],
  desc: "Check admin status",
  category: "group",
  react: "",
  filename: __filename
}, async (xmd, mek, m, {
  from,
  isGroup,
  reply,
  sender,
  isOwner,
  isCreator,
  isAdmins,
  isBotAdmins,
  participants
}) => {
  try {
    if (!isGroup) return reply("This command only works in groups!");

    let message = xmdBox('ADMIN STATUS', [
      `│ ◦ 👤 *You:* @${sender.split('@')[0]}`,
      `│ ◦ 👑 *Owner:* ${isCreator ? '✅ YES' : '❌ NO'}`,
      `│ ◦ 👥 *Members:* ${participants?.length || 'N/A'}`,
      `│ ◦ 🤖 *Bot Admin:* ${isBotAdmins ? '✅ YES' : '❌ NO'}`,
      `│ ◦ 👤 *You Admin:* ${isAdmins ? '✅ YES' : '❌ NO'}`
    ]);

    await xmd.sendMessage(from, {
      text: message,
      mentions: [sender]
    }, { quoted: mek });

  } catch (err) {
    console.error("Admin Check Error:", err);
    reply(failBox('ADMIN STATUS'));
  }
});

// ============================================
// 🚫 REMOVE NON-ADMIN MEMBERS
// ============================================
xmd({
    pattern: "removemembers",
    alias: ["kickall", "endgc", "endgroup"],
    desc: "Remove all non-admin members from the group",
    react: "",
    category: "group",
    filename: __filename,
}, 
async (xmd, mek, m, {
    from,
    isGroup,
    isOwner,
    isCreator,
    isBotAdmins,
    groupMetadata,
    groupAdmins,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isOwner && !isCreator) return reply("🔒 This command is for the bot owner only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        const allParticipants = groupMetadata.participants || [];
        const nonAdminParticipants = allParticipants.filter(member => !groupAdmins.includes(member.id));

        if (nonAdminParticipants.length === 0) {
            return reply(xmdBox('REMOVE MEMBERS', ['│ ◦ No non-admin members to remove.']));
        }

        await reply(xmdBox('REMOVE MEMBERS', [`│ ◦ ⏳ *Removing:* ${nonAdminParticipants.length} non-admin members…`]));

        let removed = 0;
        for (let participant of nonAdminParticipants) {
            try {
                await xmd.groupParticipantsUpdate(from, [participant.id], "remove");
                await sleep(2000);
                removed++;
            } catch (e) {
                console.error(`Failed to remove ${participant.id}:`, e);
            }
        }

        reply(xmdBox('REMOVE MEMBERS', [`│ ◦ ✅ *Removed:* ${removed} non-admin members`]));
    } catch (e) {
        console.error("Remove Members Error:", e);
        reply(failBox('REMOVE MEMBERS'));
    }
});

// ============================================
// 👑 REMOVE ADMINS (Excluding Bot & Owner)
// ============================================
xmd({
    pattern: "removeadmins",
    alias: ["kickadmins", "kickall3", "deladmins"],
    desc: "Remove all admins except bot and owner",
    react: "",
    category: "group",
    filename: __filename,
}, 
async (xmd, mek, m, {
    from,
    isGroup,
    isOwner,
    isCreator,
    isBotAdmins,
    senderNumber,
    groupMetadata,
    groupAdmins,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isOwner && !isCreator) return reply("🔒 This command is for the bot owner only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        const botOwner = xmd.user.id.split(":")[0];
        const allParticipants = groupMetadata.participants || [];
        
        const adminParticipants = allParticipants.filter(member => 
            groupAdmins.includes(member.id) && 
            member.id !== xmd.user.id && 
            member.id !== `${botOwner}@s.whatsapp.net`
        );

        if (adminParticipants.length === 0) {
            return reply(xmdBox('REMOVE ADMINS', ['│ ◦ No admins to remove.']));
        }

        await reply(xmdBox('REMOVE ADMINS', [`│ ◦ ⏳ *Removing:* ${adminParticipants.length} admins…`]));

        let removed = 0;
        for (let participant of adminParticipants) {
            try {
                await xmd.groupParticipantsUpdate(from, [participant.id], "remove");
                await sleep(2000);
                removed++;
            } catch (e) {
                console.error(`Failed to remove ${participant.id}:`, e);
            }
        }

        reply(xmdBox('REMOVE ADMINS', [`│ ◦ ✅ *Removed:* ${removed} admins (excluding bot and owner)`]));
    } catch (e) {
        console.error("Remove Admins Error:", e);
        reply(failBox('REMOVE ADMINS'));
    }
});

// ============================================
// 🎯 REMOVE ALL MEMBERS (Excluding Bot & Owner)
// ============================================
xmd({
    pattern: "removeall2",
    alias: ["kickall2", "endgc2", "endgroup2"],
    desc: "Remove all members excluding bot and owner",
    react: "",
    category: "group",
    filename: __filename,
}, 
async (xmd, mek, m, {
    from,
    isGroup,
    isOwner,
    isCreator,
    isBotAdmins,
    senderNumber,
    groupMetadata,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isOwner && !isCreator) return reply("🔒 This command is for the bot owner only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        const botOwner = xmd.user.id.split(":")[0];
        const allParticipants = groupMetadata.participants || [];

        if (allParticipants.length === 0) {
            return reply(xmdBox('REMOVE ALL', ['│ ◦ This group has no members.']));
        }

        const participantsToRemove = allParticipants.filter(
            participant => participant.id !== xmd.user.id && 
                          participant.id !== `${botOwner}@s.whatsapp.net`
        );

        if (participantsToRemove.length === 0) {
            return reply(xmdBox('REMOVE ALL', ['│ ◦ No members to remove after excluding the bot and owner.']));
        }

        await reply(xmdBox('REMOVE ALL', [`│ ◦ ⏳ *Removing:* ${participantsToRemove.length} members…`]));

        let removed = 0;
        for (let participant of participantsToRemove) {
            try {
                await xmd.groupParticipantsUpdate(from, [participant.id], "remove");
                await sleep(2000);
                removed++;
            } catch (e) {
                console.error(`Failed to remove ${participant.id}:`, e);
            }
        }

        reply(xmdBox('REMOVE ALL', [`│ ◦ ✅ *Removed:* ${removed} members (excluding bot and owner)`]));
    } catch (e) {
        console.error("Remove All Error:", e);
        reply(failBox('REMOVE ALL'));
    }
});

// ============================================
// 🔄 REVOKE COMMAND
// ============================================
xmd({
    pattern: "revoke",
    alias: ["revokegrouplink", "resetglink", "revokelink"],
    desc: "Reset the group link",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupRevokeInvite(from);
        reply(`✅ Group link has been reset successfully!`);

    } catch (err) {
        console.error("Revoke Error:", err);
        reply(failBox('REVOKE'));
    }
});

// ============================================
// 🚫 OUT COMMAND (Country Kick)
// ============================================
xmd({
    pattern: "out",
    alias: ["ck", "countrykick"],
    desc: "Remove members with specific country code from group",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    q,
    isGroup,
    isBotAdmins,
    isOwner,
    isCreator,
    reply,
    groupMetadata
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isOwner && !isCreator) return reply("🔒 This command is for the bot owner only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        if (!q) return reply(xmdBox('COUNTRY KICK', [
            '│ ◦ 📌 *Usage:* .out <country code>',
            '│ ◦ 📌 *Example:* .out 92'
        ]));

        const countryCode = q.trim();
        if (!/^\d+$/.test(countryCode)) {
            return reply(xmdBox('COUNTRY KICK', ['│ ◦ ❌ Invalid country code — numbers only (e.g. 92 for +92 numbers).']));
        }

        const participants = groupMetadata.participants || [];
        const targets = participants.filter(
            participant => participant.id.startsWith(countryCode) && 
                         !participant.admin // Don't remove admins
        );

        if (targets.length === 0) {
            return reply(xmdBox('COUNTRY KICK', [`│ ◦ No members found with country code +${countryCode}.`]));
        }

        const jids = targets.map(p => p.id);
        await xmd.groupParticipantsUpdate(from, jids, "remove");

        reply(xmdBox('COUNTRY KICK', [`│ ◦ ✅ *Removed:* ${targets.length} members with country code +${countryCode}`]));

    } catch (error) {
        console.error("Out Error:", error);
        reply(failBox('OUT'));
    }
});

// ============================================
// NEW GROUP CREATE — Ahmed's spec (2026-12-05): typing .newgc
// makes the bot create a group with the bot itself + the sender,
// subject exactly "your new gc", and nothing else — no arguments,
// no participant lists, no extra steps.
// ============================================
xmd({
    pattern: "newgc",
    alias: ["creategroup", "makegc"],
    desc: "Create a new group with the bot and you",
    category: "group",
    react: "",
    filename: __filename
}, async (xmd, mek, m, {
    from,
    sender,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        // Participants: the command sender only (the bot is the group
        // creator, so it is in by default). If the sender IS the bot
        // number itself, the list stays empty — a solo bot group.
        const botNum = String(xmd.user?.id || '').split('@')[0].split(':')[0];
        let participants = [];
        if (sender) {
            let senderJid = String(sender);
            if (senderJid.endsWith('@lid')) {
                try {
                    const pn = await xmd.signalRepository?.lidMapping?.getPNForLID(senderJid);
                    if (pn) senderJid = pn;
                } catch (e) {}
            }
            const senderNum = senderJid.split('@')[0].split(':')[0];
            if (senderNum && senderNum !== botNum) {
                participants = [`${senderNum}@s.whatsapp.net`];
            }
        }

        await xmd.groupCreate("your new gc", participants);

        reply(xmdBox('NEW GROUP', [
            `│ ◦ *Name:* your new gc`,
            `│ ◦ Created successfully — check your chats.`
        ]));

    } catch (e) {
        console.error("New GC Error:", e);
        reply(`❌ Could not create the group. Please try again.`);
    }
});

// ============================================
// 🔇 MUTE COMMAND
// ============================================
xmd({
    pattern: "mute",
    alias: ["close"],
    desc: "Mute the group (Only admins can send messages)",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupSettingUpdate(from, "announcement");
        await xmd.sendMessage(from, { react: { text: '🔇', key: mek.key } });
        reply("🔇 Group muted! Only admins can send messages now.");

    } catch (e) {
        const msg = (e.message || '').toLowerCase();
        if (msg.includes('not-authorized') || msg.includes('forbidden') || msg.includes('403')) {
            return reply("🔒 This command is for group admins only.");
        }
        console.error("Mute Error:", e.message);
        reply('❌ Failed to mute the group. Please try again.');
    }
});

// ============================================
// 🔊 UNMUTE COMMAND
// ============================================
xmd({
    pattern: "unmute",
    alias: ["open"],
    desc: "Unmute the group (Everyone can send messages)",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupSettingUpdate(from, "not_announcement");
        await xmd.sendMessage(from, { react: { text: '🔊', key: mek.key } });
        reply("🔊 Group unmuted! Everyone can send messages now.");

    } catch (e) {
        const msg = (e.message || '').toLowerCase();
        if (msg.includes('not-authorized') || msg.includes('forbidden') || msg.includes('403')) {
            return reply("🔒 This command is for group admins only.");
        }
        console.error("Unmute Error:", e.message);
        reply('❌ Failed to unmute the group. Please try again.');
    }
});

// ============================================
// 🔒 LOCK COMMAND
// ============================================
xmd({
    pattern: "lockgc",
    alias: ["lock"],
    desc: "Lock the group (Prevents new members from joining)",
    category: "group",
    react: "",
    filename: __filename
},           
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupSettingUpdate(from, "locked");
        reply("🔒 Group has been locked. New members cannot join.");

    } catch (e) {
        console.error("Lock Error:", e);
        reply('❌ Failed to lock the group. Please try again.');
    }
});

// ============================================
// 🔓 UNLOCK COMMAND
// ============================================
xmd({
    pattern: "unlockgc",
    alias: ["unlock"],
    desc: "Unlock the group (Allows new members)",
    category: "group",
    react: "",
    filename: __filename
},           
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupSettingUpdate(from, "unlocked");
        reply("🔓 Group has been unlocked. New members can now join.");

    } catch (e) {
        console.error("Unlock Error:", e);
        reply('❌ Failed to unlock the group. Please try again.');
    }
});

// ============================================
// 🔗 INVITE COMMAND
// ============================================
xmd({
    pattern: "invite",
    alias: ["glink", "grouplink"],
    desc: "Get group invite link",
    category: "group",
    react: "",
    filename: __filename
}, async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This feature is only for groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        const inviteCode = await xmd.groupInviteCode(from);
        if (!inviteCode) return reply("❌ Couldn't get the invite link right now. Please try again.");

        const inviteLink = `https://chat.whatsapp.com/${inviteCode}`;
        return reply(xmdBox('GROUP INVITE', [
            `│ ◦ 🔗 *Link:* ${inviteLink}`
        ]));

    } catch (error) {
        console.error("Invite Error:", error);
        reply(`❌ Couldn't get the invite link right now. Please try again.`);
    }
});

// ============================================
// 👋 LEAVE COMMAND
// ============================================
xmd({
    pattern: "leave",
    alias: ["left", "leftgc", "leavegc"],
    desc: "Leave the group",
    category: "owner",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) {
            return reply("This command only works in groups!");
        }

        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        await reply("👋 Leaving group...\nGoodbye everyone!");
        await sleep(1500);
        await xmd.groupLeave(from);
        
    } catch (e) {
        console.error("Leave Error:", e);
        reply(failBox('LEAVE'));
    }
});

// ============================================
// ➕ JOIN COMMAND
// ============================================
xmd({
    pattern: "join",
    alias: ["joinme", "f_join"],
    desc: "Join a group from invite link",
    category: "group",
    react: "",
    filename: __filename
}, async (xmd, mek, m, {
    from,
    quoted,
    q,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        // Only allow the creator/owner to use the command
        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        // If there's no input, check if the message is a reply with a link
        if (!q && !quoted) return reply("Please write the Group Link 🖇️\n\nExample: .join https://chat.whatsapp.com/xxxxx");

        let groupLink;

        // If the message is a reply to a group invite link
        if (quoted && quoted.type === 'conversation' && isUrl(quoted.text)) {
            groupLink = quoted.text.split('https://chat.whatsapp.com/')[1];
        } else if (q && isUrl(q)) {
            // If the user provided the link in the command
            groupLink = q.split('https://chat.whatsapp.com/')[1];
        }

        if (!groupLink) return reply("Invalid Group Link 🖇️\n\nPlease provide a valid WhatsApp group invite link.");

        // Accept the group invite
        await xmd.groupAcceptInvite(groupLink);
        await xmd.sendMessage(from, { 
            text: `Successfully Joined the group!\n\n👑 Powered by AHMED XMD`
        }, { quoted: mek });

    } catch (e) {
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
        console.log("Join Error:", e);
        reply(failBox('JOIN'));
    }
});

// ============================================
// 📋 GROUP INFO
// ============================================
xmd({
    pattern: "ginfo",
    alias: ["groupinfo"],
    desc: "Get group information",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply,
    groupMetadata,
    participants
}) => {
    try {
        if (!isGroup) return reply(`This command only works in groups!`);
        if (!isAdmins && !isOwner && !isCreator) return reply(`🔒 This command is for group admins only.`);
        if (!isBotAdmins) return reply(`🔒 This command is for group admins only.`);

        let ppUrl;
        try {
            ppUrl = await xmd.profilePictureUrl(from, 'image');
        } catch {
            ppUrl = 'https://xmd.ahmedxmd.com/banner.jpg';
        }

        const metadata = await xmd.groupMetadata(from);
        const groupAdmins = participants.filter(p => p.admin);
        const listAdmin = groupAdmins.map((v, i) => `${i + 1}. @${v.id.split('@')[0]}`).join('\n');
        const owner = metadata.owner || groupAdmins[0]?.id || "unknown";

        const gdata = `
┌─── ❖ *𝐆𝐑𝐎𝐔𝐏 𝐈𝐍𝐅𝐎* ❖ ───┐
│ 📛 *Name:* ${metadata.subject}
│ 🆔 *ID:* ${metadata.id}
│ 👥 *Members:* ${metadata.size}
│ 👑 *Creator:* @${owner.split('@')[0]}
│ 📝 *Desc:* ${metadata.desc?.toString() || 'No description'}
│ 👑 *Admins (${groupAdmins.length}):*
${groupAdmins.map(v => `│ 👤 @${v.id.split('@')[0]}`).join('\n')}
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        await xmd.sendMessage(from, {
            image: { url: ppUrl },
            caption: gdata,
            mentions: groupAdmins.map(v => v.id).concat([owner])
        }, { quoted: mek });

    } catch (e) {
        console.error("GInfo Error:", e);
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
        reply(failBox('GROUP INFO'));
    }
});

// ============================================
// 📝 UPDATE GROUP NAME
// ============================================
xmd({
    pattern: "updategname",
    alias: ["upgname", "gname"],
    desc: "Change the group name",
    category: "group",
    react: "",
    filename: __filename
},           
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    q,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");
        if (!q) return reply("Please provide a new group name!");

        await xmd.groupUpdateSubject(from, q);
        reply(xmdBox('GROUP NAME', [
            `│ ◦ *New name:* ${q}`
        ]));

    } catch (e) {
        console.error("Update Group Name Error:", e);
        reply(`❌ Could not update the group name. Please try again.`);
    }
});

// ============================================
// 📜 UPDATE GROUP DESCRIPTION
// ============================================
xmd({
    pattern: "updategdesc",
    alias: ["upgdesc", "gdesc"],
    desc: "Change the group description",
    category: "group",
    react: "",
    filename: __filename
},           
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    q,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");
        if (!q) return reply("Please provide a new group description!");

        await xmd.groupUpdateDescription(from, q);
        reply(xmdBox('GROUP DESCRIPTION', [
            `│ ◦ The group description has been updated.`
        ]));

    } catch (e) {
        console.error("Update Group Description Error:", e);
        reply(`❌ Could not update the group description. Please try again.`);
    }
});

// ============================================
// 📋 REQUEST LIST
// ============================================
xmd({
    pattern: "requestlist",
    desc: "Shows pending group join requests",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        await xmd.sendMessage(from, { react: { text: '', key: m.key } });

        if (!isGroup) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("This command can only be used in groups!");
        }
        if (!isAdmins && !isOwner && !isCreator) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }
        if (!isBotAdmins) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }

        const requests = await xmd.groupRequestParticipantsList(from);
        
        if (requests.length === 0) {
            await xmd.sendMessage(from, { react: { text: 'ℹ️', key: m.key } });
            return reply(xmdBox('JOIN REQUESTS', ['│ ◦ No pending join requests.']));
        }

        let text = xmdBox('JOIN REQUESTS', [
            `│ ◦ 📋 *Pending:* ${requests.length}`,
            '│',
            ...requests.map((user, i) => `│ ◦ ${i + 1}. @${user.jid.split('@')[0]}`)
        ]);

        await xmd.sendMessage(from, { react: { text: '', key: m.key } });
        return reply(text, { mentions: requests.map(u => u.jid) });
    } catch (error) {
        console.error("Request List Error:", error);
        await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
        return reply("Failed to fetch join requests!");
    }
});

// ============================================
// ✅ ACCEPT ALL
// ============================================
xmd({
    pattern: "acceptall",
    desc: "Accepts all pending group join requests",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        await xmd.sendMessage(from, { react: { text: '', key: m.key } });

        if (!isGroup) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("This command can only be used in groups!");
        }
        if (!isAdmins && !isOwner && !isCreator) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }
        if (!isBotAdmins) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }

        const requests = await xmd.groupRequestParticipantsList(from);
        
        if (requests.length === 0) {
            await xmd.sendMessage(from, { react: { text: 'ℹ️', key: m.key } });
            return reply("No pending join requests to accept!");
        }

        const jids = requests.map(u => u.jid);
        await xmd.groupRequestParticipantsUpdate(from, jids, "approve");

        await xmd.sendMessage(from, { react: { text: '', key: m.key } });
        return reply(xmdBox('ACCEPT ALL', [
            `│ ◦ *Accepted:* ${requests.length} join requests`
        ]));
    } catch (error) {
        console.error("Accept All Error:", error);
        await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
        return reply("❌ Could not accept the join requests. Please try again.");
    }
});

// ============================================
// ❌ REJECT ALL
// ============================================
xmd({
    pattern: "rejectall",
    desc: "Rejects all pending group join requests",
    category: "group",
    react: "",
    filename: __filename
},
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        await xmd.sendMessage(from, { react: { text: '', key: m.key } });

        if (!isGroup) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("This command can only be used in groups!");
        }
        if (!isAdmins && !isOwner && !isCreator) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }
        if (!isBotAdmins) {
            await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("🔒 This command is for group admins only.");
        }

        const requests = await xmd.groupRequestParticipantsList(from);
        
        if (requests.length === 0) {
            await xmd.sendMessage(from, { react: { text: 'ℹ️', key: m.key } });
            return reply("No pending join requests to reject!");
        }

        const jids = requests.map(u => u.jid);
        await xmd.groupRequestParticipantsUpdate(from, jids, "reject");

        await xmd.sendMessage(from, { react: { text: '', key: m.key } });
        return reply(xmdBox('REJECT ALL', [
            `│ ◦ *Rejected:* ${requests.length} join requests`
        ]));
    } catch (error) {
        console.error("Reject All Error:", error);
        await xmd.sendMessage(from, { react: { text: '❌', key: m.key } });
        return reply("❌ Could not reject the join requests. Please try again.");
    }
});

// ============================================
// 🔓 UNLOCK COMMAND (Added separately)
// ============================================
xmd({
    pattern: "unlockgc",
    alias: ["unlock"],
    desc: "Unlock the group (Allows new members)",
    category: "group",
    react: "",
    filename: __filename
},           
async (xmd, mek, m, {
    from,
    isGroup,
    isAdmins,
    isBotAdmins,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) return reply("This command only works in groups!");
        if (!isAdmins && !isOwner && !isCreator) return reply("🔒 This command is for group admins only.");
        if (!isBotAdmins) return reply("🔒 This command is for group admins only.");

        await xmd.groupSettingUpdate(from, "unlocked");
        reply("🔓 Group has been unlocked. New members can now join.");

    } catch (e) {
        console.error("Unlock Error:", e);
        reply('❌ Failed to unlock the group. Please try again.');
    }
});

console.log('AHMED XMD - Group commands loaded!');
