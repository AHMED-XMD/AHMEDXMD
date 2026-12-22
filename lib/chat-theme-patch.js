// ============================================================
// AHMED XMD (TEST BUILD) — lib/chat-theme-patch.js
// ============================================================
'use strict'

/*
 * Runtime proto patch for WhatsApp CHAT THEMES — powers the test
 * build's .setwallpaper and .settheme commands.
 *
 * Older Baileys builds do not know the chat-theme protocol
 * message: ProtocolMessage.Type has no CHAT_THEME_SETTING, the
 * ProtocolMessage proto has no chatThemeSetting field, and the
 * media maps have no 'chat-wallpaper-image' type. Toxic-MD's fork
 * (xhclintohn/Baileys) has all three. The exact wire format below
 * was extracted from the fork's generated WAProto code (read as
 * text, never executed):
 *
 *   ProtocolMessage.Type.CHAT_THEME_SETTING        = 34
 *   ProtocolMessage.chatThemeSetting               = field 30 (length-delimited)
 *   ChatThemeSetting.settingTimestampMs            = field 1  (int64)
 *   ChatThemeSetting.clearTheme                    = field 2  (bool)
 *   ChatThemeSetting.colorSchemeId                 = field 3  (string)
 *   ChatThemeSetting.defaultWallpaper              = field 10 (message, unused here)
 *   ChatThemeSetting.solidColor                    = field 11 (ChatSolidColorWallpaper)
 *   ChatThemeSetting.stockImage                    = field 12 (message, unused here)
 *   ChatThemeSetting.customImage                   = field 13 (ChatCustomImageWallpaper)
 *   ChatThemeSetting.animatedWallpaper             = field 14 (message, unused here)
 *   ChatSolidColorWallpaper.backgroundLightArgb    = field 1  (fixed32)
 *   ChatSolidColorWallpaper.backgroundDarkArgb     = field 2  (fixed32)
 *   ChatSolidColorWallpaper.isDoodleEnabled        = field 3  (bool)
 *   ChatCustomImageWallpaper.directPath            = field 1  (string)
 *   ChatCustomImageWallpaper.mediaKey              = field 2  (bytes)
 *   ChatCustomImageWallpaper.fileEncSha256         = field 3  (bytes)
 *   ChatCustomImageWallpaper.fileSha256            = field 4  (bytes)
 *   ChatCustomImageWallpaper.dimLevel              = field 5  (float)
 *   MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] = 'Chat Wallpaper'
 *     (HKDF info string: "WhatsApp Chat Wallpaper Keys")
 *   MEDIA_PATH_MAP['chat-wallpaper-image']         = '/mms/chat-wallpaper-image'
 *
 * The patch mutates only in-memory objects of the already-loaded
 * Baileys module (nothing in node_modules is touched):
 *   1. adds the enum value (both directions),
 *   2. adds the two media-map entries (so waUploadToServer can
 *      upload wallpaper media),
 *   3. wraps ProtocolMessage.encode / .fromObject so a
 *      `chatThemeSetting` property is hand-encoded as field 30
 *      (protobufjs would otherwise silently drop the unknown key).
 *
 * On newer builds the native codec is checked and left intact. A
 * byte-level self-test runs at startup; commands refuse unless it passes.
 */

const crypto = require('crypto')
const { withMessageSecret } = require('./relay-secret')
const fs = require('fs')
const os = require('os')
const path = require('path')

let applied = false
let ready = false
let wallpaperUploadReady = false
let reason = 'not attempted'

// ---------- minimal protobuf writer ----------
function varintBytes(value) {
  let v = BigInt(value)
  const out = []
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}
function tagBytes(field, wire) {
  return varintBytes((BigInt(field) << 3n) | BigInt(wire))
}
function fieldVarint(field, value) {
  return Buffer.concat([tagBytes(field, 0), varintBytes(value)])
}
function fieldBytes(field, buf) {
  return Buffer.concat([tagBytes(field, 2), varintBytes(buf.length), buf])
}
function fieldString(field, s) {
  return fieldBytes(field, Buffer.from(String(s), 'utf8'))
}
function fieldFixed32(field, num) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(num >>> 0, 0)
  return Buffer.concat([tagBytes(field, 5), b])
}
function fieldFloat(field, num) {
  const b = Buffer.alloc(4)
  b.writeFloatLE(Number(num) || 0, 0)
  return Buffer.concat([tagBytes(field, 5), b])
}
function fieldBool(field, bool) {
  return fieldVarint(field, bool ? 1 : 0)
}

function encodeChatCustomImage(img) {
  const parts = []
  if (img.directPath != null) parts.push(fieldString(1, img.directPath))
  if (img.mediaKey != null) parts.push(fieldBytes(2, Buffer.from(img.mediaKey)))
  if (img.fileEncSha256 != null) parts.push(fieldBytes(3, Buffer.from(img.fileEncSha256)))
  if (img.fileSha256 != null) parts.push(fieldBytes(4, Buffer.from(img.fileSha256)))
  if (img.dimLevel != null) parts.push(fieldFloat(5, img.dimLevel))
  return Buffer.concat(parts)
}

function encodeChatSolidColor(sc) {
  const parts = []
  if (sc.backgroundLightArgb != null) parts.push(fieldFixed32(1, sc.backgroundLightArgb))
  if (sc.backgroundDarkArgb != null) parts.push(fieldFixed32(2, sc.backgroundDarkArgb))
  if (sc.isDoodleEnabled != null) parts.push(fieldBool(3, sc.isDoodleEnabled))
  return Buffer.concat(parts)
}

function encodeChatThemeSetting(ts) {
  const parts = []
  if (ts.settingTimestampMs != null) parts.push(fieldVarint(1, ts.settingTimestampMs))
  if (ts.clearTheme != null) parts.push(fieldBool(2, ts.clearTheme))
  if (ts.colorSchemeId != null) parts.push(fieldString(3, ts.colorSchemeId))
  if (ts.solidColor != null) parts.push(fieldBytes(11, encodeChatSolidColor(ts.solidColor)))
  if (ts.customImage != null) parts.push(fieldBytes(13, encodeChatCustomImage(ts.customImage)))
  return Buffer.concat(parts)
}

// ---------- minimal protobuf reader (self-test only) ----------
function readFields(buf) {
  const fields = new Map()
  let off = 0
  const readVarint = () => {
    let shift = 0n
    let result = 0n
    while (off < buf.length) {
      const b = buf[off++]
      result |= BigInt(b & 0x7f) << shift
      if (!(b & 0x80)) return result
      shift += 7n
    }
    return result
  }
  while (off < buf.length) {
    const tag = readVarint()
    const field = Number(tag >> 3n)
    const wire = Number(tag & 7n)
    let value
    if (wire === 0) value = readVarint()
    else if (wire === 2) {
      const len = Number(readVarint())
      value = buf.subarray(off, off + len)
      off += len
    } else if (wire === 5) {
      value = buf.subarray(off, off + 4)
      off += 4
    } else if (wire === 1) {
      value = buf.subarray(off, off + 8)
      off += 8
    } else break
    if (!fields.has(field)) fields.set(field, [])
    fields.get(field).push({ wire, value })
  }
  return fields
}

function selfTest(proto) {
  try {
    const PM = proto.Message.ProtocolMessage
    // variant 1: custom image wallpaper
    const obj = {
      type: 34,
      chatThemeSetting: {
        settingTimestampMs: 1700000000123,
        customImage: {
          directPath: '/mms/test-path',
          mediaKey: Buffer.alloc(32, 7),
          fileEncSha256: Buffer.alloc(32, 8),
          fileSha256: Buffer.alloc(32, 9),
          dimLevel: 0,
        },
      },
    }
    const bytes = Buffer.from(PM.encode(obj).finish())
    const fields = readFields(bytes)
    if (!fields.get(2) || fields.get(2)[0].value !== 34n) return false
    const tsField = fields.get(30)
    if (!tsField) return false
    const ts = readFields(tsField[0].value)
    if (!ts.get(1) || ts.get(1)[0].value !== 1700000000123n) return false
    const ci = ts.get(13)
    if (!ci) return false
    const img = readFields(ci[0].value)
    if (!img.get(1) || img.get(1)[0].value.toString('utf8') !== '/mms/test-path') return false
    if (!img.get(2) || img.get(2)[0].value.length !== 32) return false
    if (!img.get(3) || !img.get(4)) return false
    // variant 2: string enum via fromObject + colorSchemeId
    const conv = PM.fromObject({
      type: 'CHAT_THEME_SETTING',
      chatThemeSetting: { settingTimestampMs: 5, colorSchemeId: 'Emerald@Minimal' },
    })
    if (conv.type !== 34) return false
    const b2 = Buffer.from(PM.encode(conv).finish())
    const ts2 = readFields(readFields(b2).get(30)[0].value)
    if (!ts2.get(3) || ts2.get(3)[0].value.toString('utf8') !== 'Emerald@Minimal') return false
    // variant 3: solid color + clearTheme
    const conv3 = PM.fromObject({
      type: 34,
      chatThemeSetting: {
        settingTimestampMs: 7,
        solidColor: { backgroundLightArgb: 0xff112233, backgroundDarkArgb: 0xff445566, isDoodleEnabled: true },
      },
    })
    const b3 = Buffer.from(PM.encode(conv3).finish())
    const ts3 = readFields(readFields(b3).get(30)[0].value)
    const sc = ts3.get(11)
    if (!sc) return false
    const scf = readFields(sc[0].value)
    if (!scf.get(1) || scf.get(1)[0].value.readUInt32LE(0) !== 0xff112233) return false
    if (!scf.get(3) || scf.get(3)[0].value !== 1n) return false
    return true
  } catch {
    return false
  }
}

function applyChatThemePatch() {
  if (applied) return { ready, reason }
  applied = true
  try {
    const B = require('@whiskeysockets/baileys')
    const proto = B.proto
    const PM = proto && proto.Message && proto.Message.ProtocolMessage
    if (!PM || typeof PM.encode !== 'function' || typeof PM.fromObject !== 'function') {
      reason = 'ProtocolMessage encode/fromObject not found in this Baileys build'
      return { ready, reason }
    }
    // Register the upload route even when the SDK can encode the native
    // theme proto. The protobuf schema and media upload map are independent.
    try {
      const defaults = require('@whiskeysockets/baileys/lib/Defaults/index.js')
      if (defaults.MEDIA_PATH_MAP) {
        defaults.MEDIA_PATH_MAP['chat-wallpaper-image'] = '/mms/chat-wallpaper-image'
        wallpaperUploadReady = defaults.MEDIA_PATH_MAP['chat-wallpaper-image'] === '/mms/chat-wallpaper-image'
      }
      if (defaults.MEDIA_HKDF_KEY_MAPPING) {
        defaults.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] = 'Chat Wallpaper'
      }
    } catch {}
    if (PM.Type?.CHAT_THEME_SETTING === 34 && typeof proto.Message.ChatThemeSetting?.encode === 'function') {
      ready = selfTest(proto)
      reason = ready ? 'native theme proto verified' : 'native theme proto self-test failed'
      return { ready, reason }
    }

    // Legacy fallback only: don't replace a current native codec.
    PM.Type.CHAT_THEME_SETTING = 34
    PM.Type[34] = 'CHAT_THEME_SETTING'
    // 3) encode wrap — append field 30 after the stock fields
    const origEncode = PM.encode
    PM.encode = function (m, w) {
      const ts = m && m.chatThemeSetting
      let mm = m
      if (ts) {
        mm = { ...m }
        delete mm.chatThemeSetting
      }
      const writer = origEncode(mm, w)
      if (ts) {
        writer.uint32(242) // field 30, wire type 2
        writer.bytes(encodeChatThemeSetting(ts))
      }
      return writer
    }
    // 4) fromObject wrap — keep chatThemeSetting attached after
    // conversion, and pre-convert a string type through the patched
    // enum (the stock fromObject only knows the stock enum names,
    // so 'CHAT_THEME_SETTING' would otherwise be dropped).
    const origFromObject = PM.fromObject
    PM.fromObject = function (o) {
      const ts = o && o.chatThemeSetting
      let oo = o
      if (o && (ts || typeof o.type === 'string')) {
        oo = { ...o }
        if (ts) delete oo.chatThemeSetting
        if (typeof oo.type === 'string' && typeof PM.Type[oo.type] === 'number') {
          oo.type = PM.Type[oo.type]
        }
      }
      const out = origFromObject(oo)
      if (ts) out.chatThemeSetting = ts
      return out
    }
    // 5) byte-level self-test decides readiness — never fake it
    ready = selfTest(proto)
    reason = ready
      ? 'proto self-test passed (field 30 roundtrip verified)'
      : 'proto self-test FAILED — theme messages would not encode correctly'
  } catch (e) {
    ready = false
    reason = String((e && e.message) || e)
  }
  return { ready, reason }
}

function chatThemeStatus() {
  if (!applied) applyChatThemePatch()
  return { ready, reason }
}

// Locked Baileys 7.2.4 accepts encMediaType as a relay option and puts it
// on the encrypted message nodes. Its standard type detector does not know
// chatThemeSetting. Use the explicit option rather than relying on an older
// SDK patch to stamp it. A server ACK is not a handset/render receipt.
// Send a CHAT_THEME_SETTING protocol message to a chat/group.
async function sendChatTheme(sock, jid, chatThemeSetting) {
  const st = chatThemeStatus()
  if (!st.ready) throw new Error(`chat theme support unavailable: ${st.reason}`)
  let messageId
  try {
    const B = require('@whiskeysockets/baileys')
    messageId = B.generateMessageIDV2(sock.user && sock.user.id)
  } catch {
    messageId = crypto.randomBytes(10).toString('hex').toUpperCase()
  }
  await sock.relayMessage(
    jid,
    withMessageSecret({
      protocolMessage: {
        type: 34, // CHAT_THEME_SETTING (patched enum value)
        chatThemeSetting: { settingTimestampMs: Date.now(), ...chatThemeSetting },
      },
    }),
    { messageId, additionalAttributes: { type: 'media' }, encMediaType: 'chat_theme', awaitServerAck: true }
  )
}

// Encrypt an image as WhatsApp chat-wallpaper media and upload it.
// Mirrors Baileys' encryptedStream + waUploadToServer for the
// 'chat-wallpaper-image' media type (enabled by the map patch above).
async function encryptAndUploadWallpaper(sock, imageBuffer) {
  if (!chatThemeStatus().ready || !wallpaperUploadReady) throw new Error('wallpaper upload is not available')
  const B = require('@whiskeysockets/baileys')
  const mediaKey = crypto.randomBytes(32)
  let expanded
  if (typeof B.hkdf === 'function') {
    expanded = B.hkdf(mediaKey, 112, { info: 'WhatsApp Chat Wallpaper Keys' })
  } else {
    expanded = Buffer.from(
      crypto.hkdfSync('sha256', mediaKey, Buffer.alloc(32), 'WhatsApp Chat Wallpaper Keys', 112)
    )
  }
  const iv = expanded.subarray(0, 16)
  const cipherKey = expanded.subarray(16, 48)
  const macKey = expanded.subarray(48, 80)
  const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
  const enc = Buffer.concat([cipher.update(imageBuffer), cipher.final()])
  const mac = crypto
    .createHmac('sha256', macKey)
    .update(Buffer.concat([iv, enc]))
    .digest()
    .subarray(0, 10)
  const fileEnc = Buffer.concat([enc, mac])
  const fileSha256 = crypto.createHash('sha256').update(imageBuffer).digest()
  const fileEncSha256 = crypto.createHash('sha256').update(fileEnc).digest()
  const tmp = path.join(os.tmpdir(), `xmd-wallpaper-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.enc`)
  fs.writeFileSync(tmp, fileEnc)
  try {
    const uploaded = await sock.waUploadToServer(tmp, {
      mediaType: 'chat-wallpaper-image',
      fileEncSha256B64: fileEncSha256.toString('base64'),
    })
    if (!uploaded || !uploaded.directPath) throw new Error('wallpaper upload returned no directPath')
    return { directPath: uploaded.directPath, mediaKey, fileEncSha256, fileSha256 }
  } finally {
    fs.unlink(tmp, () => {})
  }
}

module.exports = {
  applyChatThemePatch,
  chatThemeStatus,
  sendChatTheme,
  encryptAndUploadWallpaper,
  // exposed for verification tooling
  _internals: { encodeChatThemeSetting, readFields },
}
