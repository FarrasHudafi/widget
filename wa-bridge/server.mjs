import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadContentFromMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  jidNormalizedUser,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";

const DATA_DIR = process.argv[2] || path.join(process.cwd(), ".wa-data");
const AUTH_DIR = path.join(DATA_DIR, "auth");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const AVATARS_DIR = path.join(DATA_DIR, "avatars");
const MEDIA_DIR = path.join(DATA_DIR, "media");
const MEDIA_META_DIR = path.join(DATA_DIR, "media-meta");

const MAX_CHATS = 60;
const MAX_MESSAGES_PER_CHAT = 70;
const MAX_MEDIA_CACHE_BYTES = 160 * 1024 * 1024; // 160 MB disk cache cap
const MAX_MEDIA_CACHE_FILES = 240;
const AVATAR_REFRESH_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const AVATAR_RETRY_COOLDOWN_MS = 25 * 60 * 1000; // 25 minutes for contacts without photo

fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(AVATARS_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(MEDIA_META_DIR, { recursive: true });

// Random per-session token securing the loopback-only media/avatar HTTP server
const MEDIA_TOKEN = crypto.randomBytes(20).toString("hex");
let mediaBaseUrl = "";

// Keep stdout 100% reserved for single-line JSON protocol frames
const silentLogger = pino({ level: "silent" });
const writeLine = (obj) => {
  try {
    process.stdout.write(`${JSON.stringify(obj)}\n`);
  } catch {
    // ignore broken pipe on shutdown
  }
};

// Redirect any stray console.log inside third-party dependencies to stderr
console.log = (...args) => {
  process.stderr.write(`[wa-bridge] ${args.map(String).join(" ")}\n`);
};

let sock = null;
let status = "disconnected"; // disconnected | connecting | qr | connected
let qrDataUrl = null;
let lastError = null;
let accountName = "";
let phoneNumber = "";
let reconnectTimer = null;
let reconnectAttempts = 0;
let manualDisconnect = false;
let socketGeneration = 0;

// Lightweight persisted store
const store = {
  contacts: {}, // jid -> { name, notify, avatarUrl, avatarFile, avatarCheckedAt, avatarFailedAt }
  aliases: {}, // lid -> pn jid
  chats: {}, // canonicalJid -> { jid, name, isGroup, unreadCount, lastMessage, lastTimestamp, lastFromMe, avatarUrl }
  messages: {}, // canonicalJid -> Array<{ id, jid, fromMe, senderName, text, timestamp, status, rawKey, media? }>
  mutes: {}, // canonicalJid -> number (-1 = forever, >0 = unix ms expiry)
  archives: {}, // canonicalJid -> boolean
  mutesHydrated: false,
};

let saveTimer = null;
let stateEmitTimer = null;

function sha1Hex(input) {
  return crypto.createHash("sha1").update(String(input)).digest("hex").slice(0, 20);
}

function safeIdForFilename(id) {
  const cleaned = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (cleaned.length >= 6 && cleaned.length <= 64) return cleaned;
  return sha1Hex(id || Math.random().toString());
}

function extFromMime(mimeType, kind) {
  const m = String(mimeType || "").toLowerCase().split(";")[0].trim();
  if (m === "image/png") return "png";
  if (m === "image/webp") return "webp";
  if (m === "image/gif") return "gif";
  if (m === "image/jpeg" || m === "image/jpg") return "jpg";
  if (m === "video/mp4") return "mp4";
  if (m === "video/webm") return "webm";
  if (m === "video/quicktime") return "mov";
  if (m === "audio/ogg" || m === "application/ogg") return "ogg";
  if (m === "audio/mpeg" || m === "audio/mp3") return "mp3";
  if (m === "audio/mp4" || m === "audio/aac" || m === "audio/m4a" || m === "audio/x-m4a") {
    return "m4a";
  }
  if (m === "audio/wav" || m === "audio/x-wav") return "wav";
  if (m === "audio/webm") return "webm";
  if (kind === "video") return "mp4";
  if (kind === "sticker") return "webp";
  if (kind === "audio") return "ogg";
  return "jpg";
}

function mimeFromExt(ext) {
  switch (String(ext || "").toLowerCase()) {
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "ogg":
      return "audio/ogg";
    case "mp3":
      return "audio/mpeg";
    case "m4a":
      return "audio/mp4";
    case "wav":
      return "audio/wav";
    default:
      return "image/jpeg";
  }
}

function toBufferSafe(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val === "string") {
    try {
      return Buffer.from(val, "base64");
    } catch {
      return null;
    }
  }
  if (typeof val === "object") {
    if (val.type === "Buffer" && Array.isArray(val.data)) {
      return Buffer.from(val.data);
    }
    const keys = Object.keys(val);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      const arr = new Uint8Array(keys.length);
      for (let i = 0; i < keys.length; i++) arr[i] = val[i] & 0xff;
      return Buffer.from(arr);
    }
  }
  return null;
}

function makeThumbnailDataUrl(rawThumb, mime = "image/jpeg") {
  const buf = toBufferSafe(rawThumb);
  if (!buf || buf.length < 32 || buf.length > 48_000) return null;
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function buildAvatarHttpUrl(fileName, versionTs = 0) {
  if (!mediaBaseUrl || !fileName) return null;
  return `${mediaBaseUrl}/avatar/${encodeURIComponent(fileName)}?t=${MEDIA_TOKEN}&v=${versionTs || 1}`;
}

function buildMediaHttpUrl(safeId) {
  if (!mediaBaseUrl || !safeId) return "";
  return `${mediaBaseUrl}/media/${encodeURIComponent(safeId)}?t=${MEDIA_TOKEN}`;
}

function resolvePublicAvatarUrl(jid) {
  const canon = canonicalizeJid(jid);
  const contact = store.contacts[canon];
  if (contact?.avatarFile) {
    const filePath = path.join(AVATARS_DIR, contact.avatarFile);
    if (fs.existsSync(filePath)) {
      return buildAvatarHttpUrl(contact.avatarFile, contact.avatarCheckedAt || 1);
    }
  }
  return null;
}

function loadStoreFromDisk() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (parsed.contacts && typeof parsed.contacts === "object") store.contacts = parsed.contacts;
      if (parsed.aliases && typeof parsed.aliases === "object") store.aliases = parsed.aliases;
      if (parsed.chats && typeof parsed.chats === "object") store.chats = parsed.chats;
      if (parsed.messages && typeof parsed.messages === "object") store.messages = parsed.messages;
      if (parsed.mutes && typeof parsed.mutes === "object") store.mutes = parsed.mutes;
      if (parsed.archives && typeof parsed.archives === "object") store.archives = parsed.archives;
      if (typeof parsed.mutesHydrated === "boolean") store.mutesHydrated = parsed.mutesHydrated;
    }
  } catch {
    // start fresh if store file was corrupted
  }
}

function scheduleSaveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      pruneStore();
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(store), "utf8");
    } catch {
      // ignore disk write failures
    }
  }, 1500);
}

function pruneStore() {
  const sortedJids = Object.values(store.chats)
    .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
    .slice(0, MAX_CHATS)
    .map((c) => c.jid);
  const keepSet = new Set(sortedJids);
  for (const jid of Object.keys(store.chats)) {
    if (!keepSet.has(jid)) {
      delete store.chats[jid];
      delete store.messages[jid];
    }
  }
  for (const jid of Object.keys(store.messages)) {
    if (!keepSet.has(jid)) {
      delete store.messages[jid];
    } else if (store.messages[jid].length > MAX_MESSAGES_PER_CHAT) {
      store.messages[jid] = store.messages[jid].slice(-MAX_MESSAGES_PER_CHAT);
    }
  }
}

function pruneMediaCacheIfNeeded() {
  try {
    const entries = fs
      .readdirSync(MEDIA_DIR)
      .map((name) => {
        const full = path.join(MEDIA_DIR, name);
        const st = fs.statSync(full);
        return { full, size: st.size, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    let totalBytes = entries.reduce((s, e) => s + e.size, 0);
    let remaining = entries.length;

    for (const item of entries) {
      if (totalBytes <= MAX_MEDIA_CACHE_BYTES && remaining <= MAX_MEDIA_CACHE_FILES) break;
      try {
        fs.unlinkSync(item.full);
        totalBytes -= item.size;
        remaining -= 1;
      } catch {
        // ignore locked file
      }
    }
  } catch {
    // ignore cache prune errors
  }
}

function isIgnoredJid(jid) {
  if (!jid || typeof jid !== "string") return true;
  if (jid === "status@broadcast") return true;
  if (isJidStatusBroadcast(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) return true;
  return false;
}

function normalizeJid(jid) {
  if (!jid || typeof jid !== "string") return "";
  try {
    return jidNormalizedUser(jid);
  } catch {
    return jid;
  }
}

function canonicalizeJid(jid, altJid) {
  const norm = normalizeJid(jid);
  const alt = altJid ? normalizeJid(altJid) : "";

  // Record LID <-> PN alias mapping introduced in WhatsApp Multi-Device / Baileys v7
  if (norm.endsWith("@lid") && alt.endsWith("@s.whatsapp.net")) {
    store.aliases[norm] = alt;
    mergeAliasIntoCanonical(norm, alt);
    return alt;
  }
  if (alt.endsWith("@lid") && norm.endsWith("@s.whatsapp.net")) {
    store.aliases[alt] = norm;
    mergeAliasIntoCanonical(alt, norm);
    return norm;
  }
  if (norm.endsWith("@lid") && store.aliases[norm]) {
    return store.aliases[norm];
  }
  return norm;
}

function mergeAliasIntoCanonical(oldJid, newJid) {
  if (!oldJid || !newJid || oldJid === newJid) return;
  if (store.contacts[oldJid]) {
    store.contacts[newJid] = { ...store.contacts[oldJid], ...(store.contacts[newJid] || {}) };
    delete store.contacts[oldJid];
  }
  if (store.mutes[oldJid] !== undefined) {
    if (store.mutes[newJid] === undefined) store.mutes[newJid] = store.mutes[oldJid];
    delete store.mutes[oldJid];
  }
  if (store.archives[oldJid] !== undefined) {
    if (store.archives[newJid] === undefined) store.archives[newJid] = store.archives[oldJid];
    delete store.archives[oldJid];
  }
  if (store.chats[oldJid]) {
    const prev = store.chats[oldJid];
    const cur = store.chats[newJid];
    if (!cur) {
      store.chats[newJid] = { ...prev, jid: newJid };
    } else {
      store.chats[newJid] = {
        ...prev,
        ...cur,
        jid: newJid,
        unreadCount: Math.max(prev.unreadCount || 0, cur.unreadCount || 0),
        lastTimestamp: Math.max(prev.lastTimestamp || 0, cur.lastTimestamp || 0),
      };
    }
    delete store.chats[oldJid];
  }
  if (store.messages[oldJid]) {
    const combined = [...(store.messages[oldJid] || []), ...(store.messages[newJid] || [])];
    const seen = new Set();
    store.messages[newJid] = combined
      .filter((m) => {
        if (!m?.id || seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      })
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
      .slice(-MAX_MESSAGES_PER_CHAT);
    delete store.messages[oldJid];
  }
}

function formatPhoneFromJid(jid) {
  const user = (jid || "").split("@")[0].split(":")[0].replace(/[^\d]/g, "");
  if (!user) return "Kontak WhatsApp";
  if (user.startsWith("62") && user.length >= 10) {
    return `+62 ${user.slice(2, 5)}-${user.slice(5, 9)}-${user.slice(9)}`;
  }
  return `+${user}`;
}

function resolveDisplayName(jid, fallbackPushName = "") {
  const canon = canonicalizeJid(jid);
  const contact = store.contacts[canon] || store.contacts[jid];
  const chat = store.chats[canon];
  const candidate =
    contact?.name ||
    chat?.customName ||
    contact?.notify ||
    fallbackPushName ||
    chat?.name;
  if (candidate && candidate.trim() && !candidate.includes("@")) {
    return candidate.trim();
  }
  return formatPhoneFromJid(canon || jid);
}

function toUnixMs(ts) {
  if (!ts) return Date.now();
  const num = typeof ts === "object" && typeof ts.toNumber === "function" ? ts.toNumber() : Number(ts);
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  return num < 10_000_000_000 ? num * 1000 : num;
}

function unwrapMessageContent(raw) {
  if (!raw || typeof raw !== "object") return null;
  let content = raw;
  for (let i = 0; i < 4; i++) {
    if (content.ephemeralMessage?.message) {
      content = content.ephemeralMessage.message;
    } else if (content.viewOnceMessage?.message) {
      content = content.viewOnceMessage.message;
    } else if (content.viewOnceMessageV2?.message) {
      content = content.viewOnceMessageV2.message;
    } else if (content.viewOnceMessageV2Extension?.message) {
      content = content.viewOnceMessageV2Extension.message;
    } else if (content.documentWithCaptionMessage?.message) {
      content = content.documentWithCaptionMessage.message;
    } else if (content.editedMessage?.message) {
      content = content.editedMessage.message;
    } else {
      break;
    }
  }
  return content;
}

function parseLongNumber(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "object" && typeof val.toNumber === "function") {
    return val.toNumber();
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function extractMessagePayload(rawMessage, msgId, rawKey) {
  const content = unwrapMessageContent(rawMessage);
  if (!content) return null;

  if (typeof content.conversation === "string" && content.conversation.trim()) {
    return { text: content.conversation.trim(), media: null, mediaMeta: null };
  }
  if (content.extendedTextMessage?.text) {
    return { text: content.extendedTextMessage.text.trim(), media: null, mediaMeta: null };
  }

  if (content.imageMessage) {
    const img = content.imageMessage;
    const caption = img.caption?.trim() || "";
    const safeId = safeIdForFilename(msgId);
    const mimeType = img.mimetype || "image/jpeg";
    const previewUrl = makeThumbnailDataUrl(img.jpegThumbnail, "image/jpeg");
    const mediaKeyBuf = toBufferSafe(img.mediaKey);
    const canDownload = Boolean(mediaKeyBuf && (img.directPath || img.url));

    return {
      text: caption ? `[Foto] ${caption}` : "[Foto]",
      media: {
        kind: "image",
        safeId,
        previewUrl,
        mimeType,
        width: parseLongNumber(img.width),
        height: parseLongNumber(img.height),
        durationSec: null,
        isGif: false,
        caption: caption || null,
        downloadable: canDownload,
      },
      mediaMeta: canDownload
        ? {
            safeId,
            kind: "image",
            mimeType,
            url: img.url || null,
            directPath: img.directPath || null,
            mediaKeyB64: mediaKeyBuf.toString("base64"),
            fileSha256B64: toBufferSafe(img.fileSha256)?.toString("base64") || null,
            fileEncSha256B64: toBufferSafe(img.fileEncSha256)?.toString("base64") || null,
            fileLength: parseLongNumber(img.fileLength),
            rawKey,
          }
        : null,
    };
  }

  if (content.videoMessage) {
    const vid = content.videoMessage;
    const caption = vid.caption?.trim() || "";
    const safeId = safeIdForFilename(msgId);
    const mimeType = vid.mimetype || "video/mp4";
    const previewUrl = makeThumbnailDataUrl(vid.jpegThumbnail, "image/jpeg");
    const mediaKeyBuf = toBufferSafe(vid.mediaKey);
    const canDownload = Boolean(mediaKeyBuf && (vid.directPath || vid.url));
    const isGif = Boolean(vid.gifPlayback);

    return {
      text: caption ? `[${isGif ? "GIF" : "Video"}] ${caption}` : isGif ? "[GIF]" : "[Video]",
      media: {
        kind: "video",
        safeId,
        previewUrl,
        mimeType,
        width: parseLongNumber(vid.width),
        height: parseLongNumber(vid.height),
        durationSec: parseLongNumber(vid.seconds),
        isGif,
        caption: caption || null,
        downloadable: canDownload,
      },
      mediaMeta: canDownload
        ? {
            safeId,
            kind: "video",
            mimeType,
            url: vid.url || null,
            directPath: vid.directPath || null,
            mediaKeyB64: mediaKeyBuf.toString("base64"),
            fileSha256B64: toBufferSafe(vid.fileSha256)?.toString("base64") || null,
            fileEncSha256B64: toBufferSafe(vid.fileEncSha256)?.toString("base64") || null,
            fileLength: parseLongNumber(vid.fileLength),
            rawKey,
          }
        : null,
    };
  }

  if (content.stickerMessage) {
    const stk = content.stickerMessage;
    const safeId = safeIdForFilename(msgId);
    const mimeType = stk.mimetype || "image/webp";
    const previewUrl =
      makeThumbnailDataUrl(stk.pngThumbnail, "image/png") ||
      makeThumbnailDataUrl(stk.jpegThumbnail, "image/jpeg");
    const mediaKeyBuf = toBufferSafe(stk.mediaKey);
    const canDownload = Boolean(mediaKeyBuf && (stk.directPath || stk.url));

    return {
      text: "[Stiker]",
      media: {
        kind: "sticker",
        safeId,
        previewUrl,
        mimeType,
        width: parseLongNumber(stk.width),
        height: parseLongNumber(stk.height),
        durationSec: null,
        isGif: Boolean(stk.isAnimated),
        caption: null,
        downloadable: canDownload,
      },
      mediaMeta: canDownload
        ? {
            safeId,
            kind: "sticker",
            mimeType,
            url: stk.url || null,
            directPath: stk.directPath || null,
            mediaKeyB64: mediaKeyBuf.toString("base64"),
            fileSha256B64: toBufferSafe(stk.fileSha256)?.toString("base64") || null,
            fileEncSha256B64: toBufferSafe(stk.fileEncSha256)?.toString("base64") || null,
            fileLength: parseLongNumber(stk.fileLength),
            rawKey,
          }
        : null,
    };
  }

  if (content.audioMessage) {
    const aud = content.audioMessage;
    const safeId = safeIdForFilename(msgId);
    const isPtt = Boolean(aud.ptt);
    const mimeType = aud.mimetype || "audio/ogg; codecs=opus";
    const mediaKeyBuf = toBufferSafe(aud.mediaKey);
    const canDownload = Boolean(mediaKeyBuf && (aud.directPath || aud.url));

    // Downsample WhatsApp's built-in 64-point PTT waveform into 24 crisp bars (10..100)
    const rawWave = toBufferSafe(aud.waveform);
    let waveform = null;
    if (rawWave && rawWave.length > 0) {
      const bars = 24;
      waveform = [];
      for (let i = 0; i < bars; i++) {
        const idx = Math.min(rawWave.length - 1, Math.floor((i * rawWave.length) / bars));
        waveform.push(Math.max(12, Math.min(100, rawWave[idx])));
      }
    }

    return {
      text: isPtt ? "[Pesan Suara]" : "[Audio]",
      media: {
        kind: "audio",
        safeId,
        previewUrl: null,
        mimeType,
        width: null,
        height: null,
        durationSec: parseLongNumber(aud.seconds),
        isGif: false,
        isPtt,
        waveform,
        caption: null,
        downloadable: canDownload,
      },
      mediaMeta: canDownload
        ? {
            safeId,
            kind: "audio",
            baileysType: "audio",
            mimeType,
            url: aud.url || null,
            directPath: aud.directPath || null,
            mediaKeyB64: mediaKeyBuf.toString("base64"),
            fileSha256B64: toBufferSafe(aud.fileSha256)?.toString("base64") || null,
            fileEncSha256B64: toBufferSafe(aud.fileEncSha256)?.toString("base64") || null,
            fileLength: parseLongNumber(aud.fileLength),
            rawKey,
          }
        : null,
    };
  }
  if (content.documentMessage) {
    const doc = content.documentMessage;
    const fname = doc.fileName?.trim();
    const mimeType = String(doc.mimetype || "").toLowerCase();
    const isDocImg = mimeType.startsWith("image/");
    const isDocVid = mimeType.startsWith("video/");
    if (isDocImg || isDocVid) {
      const safeId = safeIdForFilename(msgId);
      const caption = doc.caption?.trim() || "";
      const previewUrl = makeThumbnailDataUrl(doc.jpegThumbnail, "image/jpeg");
      const mediaKeyBuf = toBufferSafe(doc.mediaKey);
      const canDownload = Boolean(mediaKeyBuf && (doc.directPath || doc.url));
      const kind = isDocVid ? "video" : "image";
      return {
        text: caption
          ? `[${isDocVid ? "Video" : "Foto"}] ${caption}`
          : fname
          ? `[${isDocVid ? "Video" : "Foto"}] ${fname}`
          : isDocVid
          ? "[Video]"
          : "[Foto]",
        media: {
          kind,
          safeId,
          previewUrl,
          mimeType: doc.mimetype || (isDocVid ? "video/mp4" : "image/jpeg"),
          width: null,
          height: null,
          durationSec: null,
          isGif: false,
          caption: caption || fname || null,
          downloadable: canDownload,
        },
        mediaMeta: canDownload
          ? {
              safeId,
              kind,
              baileysType: "document",
              mimeType: doc.mimetype || (isDocVid ? "video/mp4" : "image/jpeg"),
              url: doc.url || null,
              directPath: doc.directPath || null,
              mediaKeyB64: mediaKeyBuf.toString("base64"),
              fileSha256B64: toBufferSafe(doc.fileSha256)?.toString("base64") || null,
              fileEncSha256B64: toBufferSafe(doc.fileEncSha256)?.toString("base64") || null,
              fileLength: parseLongNumber(doc.fileLength),
              rawKey,
            }
          : null,
      };
    }
    return {
      text: fname ? `[Dokumen] ${fname}` : "[Dokumen]",
      media: null,
      mediaMeta: null,
    };
  }
  if (content.locationMessage || content.liveLocationMessage) {
    return { text: "[Lokasi]", media: null, mediaMeta: null };
  }
  if (content.contactMessage || content.contactsArrayMessage) {
    return { text: "[Kontak]", media: null, mediaMeta: null };
  }
  if (content.pollCreationMessage || content.pollCreationMessageV3) {
    const pollName =
      content.pollCreationMessage?.name || content.pollCreationMessageV3?.name || "";
    return {
      text: pollName ? `[Polling] ${pollName}` : "[Polling]",
      media: null,
      mediaMeta: null,
    };
  }
  return null;
}

function saveMediaMetaToDisk(meta) {
  if (!meta?.safeId) return;
  try {
    fs.writeFileSync(
      path.join(MEDIA_META_DIR, `${meta.safeId}.json`),
      JSON.stringify(meta),
      "utf8"
    );
  } catch {
    // ignore disk write error
  }
}

function loadMediaMetaFromDisk(safeId) {
  try {
    const p = path.join(MEDIA_META_DIR, `${safeId}.json`);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function findCachedMediaFile(safeId) {
  try {
    const files = fs.readdirSync(MEDIA_DIR);
    const match = files.find((f) => f.startsWith(`${safeId}.`));
    if (!match) return null;
    const full = path.join(MEDIA_DIR, match);
    const ext = path.extname(match).slice(1);
    return { filePath: full, mimeType: mimeFromExt(ext) };
  } catch {
    return null;
  }
}

const mediaDownloadsInFlight = new Map();

async function ensureMediaDownloaded(safeId) {
  const existing = findCachedMediaFile(safeId);
  if (existing) return existing;

  if (mediaDownloadsInFlight.has(safeId)) {
    return mediaDownloadsInFlight.get(safeId);
  }

  const job = (async () => {
    const meta = loadMediaMetaFromDisk(safeId);
    if (!meta || !meta.mediaKeyB64 || (!meta.directPath && !meta.url)) {
      throw new Error("Media metadata unavailable");
    }

    const mediaKey = Buffer.from(meta.mediaKeyB64, "base64");
    const fileSha256 = meta.fileSha256B64 ? Buffer.from(meta.fileSha256B64, "base64") : undefined;
    const fileEncSha256 = meta.fileEncSha256B64
      ? Buffer.from(meta.fileEncSha256B64, "base64")
      : undefined;

    const baileysType = meta.baileysType || meta.kind;
    const mediaField =
      baileysType === "document"
        ? "documentMessage"
        : meta.kind === "video"
        ? "videoMessage"
        : meta.kind === "sticker"
        ? "stickerMessage"
        : meta.kind === "audio"
        ? "audioMessage"
        : "imageMessage";

    const innerObj = {
      url: meta.url || undefined,
      directPath: meta.directPath || undefined,
      mediaKey,
      mimetype: meta.mimeType || undefined,
      fileSha256,
      fileEncSha256,
      fileLength: meta.fileLength || undefined,
    };

    let buffer = null;

    // Strategy 1: downloadMediaMessage with automatic reupload request when connected!
    if (sock && status === "connected" && meta.rawKey) {
      try {
        const fakeWaMsg = {
          key: meta.rawKey,
          message: { [mediaField]: innerObj },
        };
        const out = await downloadMediaMessage(
          fakeWaMsg,
          "buffer",
          {},
          {
            logger: silentLogger,
            reuploadRequest: sock.updateMediaMessage.bind(sock),
          }
        );
        if (Buffer.isBuffer(out) && out.length > 0) {
          buffer = out;
        }
      } catch {
        // fallback to direct downloadContentFromMessage below
      }
    }

    // Strategy 2: direct decrypted stream download via Baileys
    if (!buffer) {
      const stream = await downloadContentFromMessage(
        {
          url: meta.url || undefined,
          directPath: meta.directPath || undefined,
          mediaKey,
        },
        baileysType
      );
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      buffer = Buffer.concat(chunks);
    }

    if (!buffer || buffer.length === 0) {
      throw new Error("Empty decrypted media buffer");
    }

    const ext = extFromMime(meta.mimeType, meta.kind);
    const outPath = path.join(MEDIA_DIR, `${safeId}.${ext}`);
    fs.writeFileSync(outPath, buffer);
    pruneMediaCacheIfNeeded();

    return { filePath: outPath, mimeType: meta.mimeType || mimeFromExt(ext) };
  })();

  mediaDownloadsInFlight.set(safeId, job);
  try {
    return await job;
  } finally {
    mediaDownloadsInFlight.delete(safeId);
  }
}

function streamFileWithRanges(req, res, filePath, mimeType) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const total = stat.size;
  const baseHeaders = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
    "Access-Control-Allow-Origin": "*",
  };

  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < total) {
        res.writeHead(206, {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": end - start + 1,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    ...baseHeaders,
    "Content-Length": total,
  });
  fs.createReadStream(filePath).pipe(res);
}

function startLocalMediaServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const parsed = new URL(req.url || "/", "http://127.0.0.1");
        if (parsed.searchParams.get("t") !== MEDIA_TOKEN) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }

        const parts = parsed.pathname.split("/").filter(Boolean);
        if (parts[0] === "avatar" && parts[1]) {
          const safeFile = path.basename(decodeURIComponent(parts[1]));
          const avatarPath = path.join(AVATARS_DIR, safeFile);
          if (!fs.existsSync(avatarPath)) {
            res.writeHead(404);
            res.end("Avatar not found");
            return;
          }
          streamFileWithRanges(req, res, avatarPath, "image/jpeg");
          return;
        }

        if (parts[0] === "media" && parts[1]) {
          const safeId = safeIdForFilename(decodeURIComponent(parts[1]));
          const { filePath, mimeType } = await ensureMediaDownloaded(safeId);
          streamFileWithRanges(req, res, filePath, mimeType);
          return;
        }

        res.writeHead(404);
        res.end("Not found");
      } catch {
        if (!res.headersSent) {
          res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
          res.end("Media unavailable");
        }
      }
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        mediaBaseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve(server);
    });
  });
}

/**
 * Updates mute map from WhatsApp App State (`fromAppState = true`, where 0/-1 means muted forever and null means unmuted)
 * or Conversation History (`fromAppState = false`, where 0/undefined means not muted and -1/future ts means muted).
 */
function applyMuteEndTime(jid, rawVal, fromAppState) {
  if (!jid || isIgnoredJid(jid)) return;
  const canon = canonicalizeJid(jid);

  if (rawVal === null) {
    delete store.mutes[canon];
    return;
  }
  if (rawVal === undefined) return;

  const num = parseLongNumber(rawVal);
  if (num === null) return;

  if (num < 0) {
    store.mutes[canon] = -1;
    return;
  }
  if (num === 0) {
    if (fromAppState) {
      store.mutes[canon] = -1;
    } else {
      delete store.mutes[canon];
    }
    return;
  }

  const endMs = num < 10_000_000_000 ? num * 1000 : num;
  if (endMs > Date.now()) {
    store.mutes[canon] = endMs;
  } else {
    delete store.mutes[canon];
  }
}

function isChatMutedNow(jid) {
  const canon = canonicalizeJid(jid);
  const val = store.mutes[canon];
  if (val === undefined || val === null) return false;
  if (val < 0) return true;
  if (val > Date.now()) return true;
  delete store.mutes[canon];
  return false;
}

function isChatArchivedNow(jid) {
  const canon = canonicalizeJid(jid);
  return Boolean(store.archives[canon]);
}

function buildPublicState() {
  const chats = Object.values(store.chats)
    .filter((c) => !isIgnoredJid(c.jid))
    .map((c) => {
      const muted = isChatMutedNow(c.jid);
      const archived = isChatArchivedNow(c.jid);
      return {
        jid: c.jid,
        name: resolveDisplayName(c.jid),
        isGroup: Boolean(c.isGroup || isJidGroup(c.jid)),
        unreadCount: Math.max(0, Number(c.unreadCount || 0)),
        lastMessage: c.lastMessage || "",
        lastTimestamp: Number(c.lastTimestamp || 0),
        lastFromMe: Boolean(c.lastFromMe),
        avatarUrl: resolvePublicAvatarUrl(c.jid),
        muted,
        archived,
      };
    })
    .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
    .slice(0, MAX_CHATS);

  const unreadTotal = chats.reduce(
    (sum, c) => sum + (c.muted || c.archived ? 0 : c.unreadCount || 0),
    0
  );

  return {
    status,
    accountName,
    phoneNumber,
    qrDataUrl: status === "qr" ? qrDataUrl : null,
    chats,
    unreadTotal,
    error: lastError,
  };
}

function emitStateNow() {
  if (stateEmitTimer) {
    clearTimeout(stateEmitTimer);
    stateEmitTimer = null;
  }
  writeLine({ type: "state", data: buildPublicState() });
}

function emitStateSoon() {
  if (stateEmitTimer) return;
  stateEmitTimer = setTimeout(() => {
    stateEmitTimer = null;
    writeLine({ type: "state", data: buildPublicState() });
  }, 160);
}

function getCleanMessagesForChat(jid) {
  const canon = canonicalizeJid(jid);
  const list = store.messages[canon] || [];
  return list.map((m) => {
    let publicMedia = null;
    if (m.media && m.media.kind) {
      const safeId = m.media.safeId || safeIdForFilename(m.id);
      const hasMetaOrFile =
        Boolean(findCachedMediaFile(safeId)) ||
        fs.existsSync(path.join(MEDIA_META_DIR, `${safeId}.json`));
      publicMedia = {
        kind: m.media.kind,
        url: hasMetaOrFile ? buildMediaHttpUrl(safeId) : "",
        previewUrl: m.media.previewUrl || null,
        mimeType: m.media.mimeType || null,
        width: m.media.width || null,
        height: m.media.height || null,
        durationSec: m.media.durationSec ?? null,
        isGif: Boolean(m.media.isGif),
        isPtt: Boolean(m.media.isPtt),
        waveform: Array.isArray(m.media.waveform) ? m.media.waveform : null,
        caption: m.media.caption || null,
      };
    }

    return {
      id: m.id,
      jid: canon,
      fromMe: Boolean(m.fromMe),
      senderName: m.senderName || resolveDisplayName(canon),
      text: m.text,
      timestamp: m.timestamp,
      status: m.status || "sent",
      media: publicMedia,
    };
  });
}

function emitChatMessages(jid) {
  const canon = canonicalizeJid(jid);
  writeLine({
    type: "messages",
    jid: canon,
    messages: getCleanMessagesForChat(canon),
  });
}

function upsertContact(c) {
  if (!c?.id || isIgnoredJid(c.id)) return;
  const canon = canonicalizeJid(c.id, c.phoneNumber || c.jid);
  const prev = store.contacts[canon] || {};
  const changedImg = c.imgUrl === "changed";
  const directImgUrl =
    typeof c.imgUrl === "string" && c.imgUrl.startsWith("http")
      ? c.imgUrl
      : prev.avatarUrl || null;

  store.contacts[canon] = {
    ...prev,
    name: c.name || c.verifiedName || prev.name || "",
    notify: c.notify || prev.notify || "",
    avatarUrl: changedImg ? null : directImgUrl,
  };
  if (store.chats[canon]) {
    store.chats[canon].name = resolveDisplayName(canon);
  }
  if (changedImg || (directImgUrl && !prev.avatarFile)) {
    enqueueAvatarFetch(canon, changedImg);
  }
}

function upsertMessageRecord(msg, isLiveNotify) {
  const rawRemote = msg?.key?.remoteJid;
  if (!rawRemote || isIgnoredJid(rawRemote)) return null;

  const msgId = msg.key.id || `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rawKey = {
    remoteJid: rawRemote,
    id: msgId,
    fromMe: Boolean(msg.key.fromMe),
    participant: msg.key.participant || undefined,
  };

  const payload = extractMessagePayload(msg.message, msgId, rawKey);
  if (!payload) return null;

  if (payload.mediaMeta) {
    saveMediaMetaToDisk(payload.mediaMeta);
  }

  const canonJid = canonicalizeJid(rawRemote, msg.key.remoteJidAlt);
  const isGroup = isJidGroup(canonJid);
  const fromMe = Boolean(msg.key.fromMe);
  const timestamp = toUnixMs(msg.messageTimestamp);

  // Learn contact pushName cleanly
  if (!fromMe && msg.pushName && !isGroup) {
    const prevContact = store.contacts[canonJid] || {};
    if (!prevContact.notify) {
      store.contacts[canonJid] = { ...prevContact, notify: msg.pushName };
    }
  }
  if (!fromMe && isGroup && msg.key.participant && msg.pushName) {
    const partJid = canonicalizeJid(msg.key.participant, msg.key.participantAlt);
    const prevPart = store.contacts[partJid] || {};
    if (!prevPart.notify) {
      store.contacts[partJid] = { ...prevPart, notify: msg.pushName };
    }
  }

  const senderName = fromMe
    ? "Anda"
    : isGroup
    ? resolveDisplayName(
        canonicalizeJid(msg.key.participant || "", msg.key.participantAlt),
        msg.pushName || ""
      )
    : resolveDisplayName(canonJid, msg.pushName || "");

  const list = store.messages[canonJid] || (store.messages[canonJid] = []);
  const existingIdx = list.findIndex((m) => m.id === msgId);
  if (existingIdx >= 0) {
    // Enrich older message record if we just obtained media metadata/thumbnail for it!
    if (!list[existingIdx].media && payload.media) {
      list[existingIdx].media = payload.media;
      scheduleSaveStore();
      return { record: list[existingIdx], chat: store.chats[canonJid], updatedOnly: true };
    }
    return null;
  }

  const record = {
    id: msgId,
    jid: canonJid,
    fromMe,
    senderName,
    text: payload.text,
    timestamp,
    status: fromMe ? "sent" : "received",
    rawKey,
    ...(payload.media ? { media: payload.media } : {}),
  };

  list.push(record);
  list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    store.messages[canonJid] = list.slice(-MAX_MESSAGES_PER_CHAT);
  }

  const prevChat = store.chats[canonJid] || {
    jid: canonJid,
    name: resolveDisplayName(canonJid, !isGroup ? msg.pushName || "" : ""),
    isGroup,
    unreadCount: 0,
    lastMessage: "",
    lastTimestamp: 0,
    lastFromMe: false,
    avatarUrl: null,
  };

  const isNewer = timestamp >= (prevChat.lastTimestamp || 0);
  if (isNewer) {
    prevChat.lastMessage = payload.text;
    prevChat.lastTimestamp = timestamp;
    prevChat.lastFromMe = fromMe;
  }
  if (isLiveNotify && !fromMe) {
    prevChat.unreadCount = (prevChat.unreadCount || 0) + 1;
  } else if (fromMe && isLiveNotify) {
    prevChat.unreadCount = 0;
  }
  prevChat.name = resolveDisplayName(canonJid, !isGroup ? msg.pushName || "" : "");
  store.chats[canonJid] = prevChat;

  scheduleSaveStore();
  return { record, chat: prevChat, updatedOnly: false };
}

// --- Robust Rate-Limited Avatar Fetcher & Local Disk Cache ---
const avatarQueue = [];
const avatarQueuedSet = new Set();
let avatarWorkersActive = 0;
const AVATAR_MAX_CONCURRENCY = 3;

function getAlternateJidsForAvatar(canon) {
  const list = [canon];
  for (const [lid, pn] of Object.entries(store.aliases)) {
    if (pn === canon && !list.includes(lid)) list.push(lid);
    if (lid === canon && !list.includes(pn)) list.push(pn);
  }
  return list;
}

function enqueueAvatarFetch(jid, force = false) {
  const canon = canonicalizeJid(jid);
  if (!canon || isIgnoredJid(canon)) return;

  const contact = store.contacts[canon] || {};
  const now = Date.now();
  const hasCachedFile = Boolean(
    contact.avatarFile && fs.existsSync(path.join(AVATARS_DIR, contact.avatarFile))
  );

  if (!force) {
    if (hasCachedFile && now - (contact.avatarCheckedAt || 0) < AVATAR_REFRESH_TTL_MS) {
      return;
    }
    if (!hasCachedFile && now - (contact.avatarFailedAt || 0) < AVATAR_RETRY_COOLDOWN_MS) {
      return;
    }
  }

  if (avatarQueuedSet.has(canon)) return;
  avatarQueuedSet.add(canon);
  avatarQueue.push({ canon, force });
  pumpAvatarQueue();
}

function enqueueAllChatAvatars(force = false) {
  const sorted = Object.values(store.chats)
    .filter((c) => !isIgnoredJid(c.jid))
    .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
    .slice(0, MAX_CHATS);
  for (const c of sorted) {
    enqueueAvatarFetch(c.jid, force);
    if (c.isGroup) void prefetchGroupSubjectIfNeeded(c.jid);
  }
}

const mediaHydratedIds = new Set();
const historyFetchAtByJid = new Map();

async function hydrateChatMedia(jid, force = false) {
  if (!sock || status !== "connected") return;
  const canon = canonicalizeJid(jid);
  if (!canon || isIgnoredJid(canon)) return;

  const list = store.messages[canon] || [];
  const legacyMedia = list
    .filter(
      (m) =>
        !m.media &&
        m.rawKey?.id &&
        m.rawKey?.remoteJid &&
        /^\[(Foto|Video|Stiker|GIF|Pesan Suara|Audio)\]/.test(m.text || "")
    )
    .slice(-10)
    .reverse();

  // 1) Request on-demand history chunk for this chat (returns older messages + media keys in batch!)
  if (typeof sock.fetchMessageHistory === "function" && list.length > 0) {
    const lastReq = historyFetchAtByJid.get(canon) || 0;
    if (force || Date.now() - lastReq > 120_000) {
      const anchor = [...list].reverse().find((m) => m.rawKey?.id && m.rawKey?.remoteJid);
      if (anchor) {
        historyFetchAtByJid.set(canon, Date.now());
        void sock
          .fetchMessageHistory(35, anchor.rawKey, anchor.timestamp || Date.now())
          .catch(() => {});
      }
    }
  }

  // 2) Ask primary phone to resend full payload (thumbnail + mediaKey) for legacy [Foto]/[Video]/[Stiker]
  if (typeof sock.requestPlaceholderResend !== "function" || legacyMedia.length === 0) return;

  const toFetch = legacyMedia.filter((m) => force || !mediaHydratedIds.has(m.id)).slice(0, 8);
  if (toFetch.length === 0) return;

  for (const m of toFetch) mediaHydratedIds.add(m.id);

  // Fire in small parallel chunks (each requestPlaceholderResend has a built-in 2s delay)
  for (let i = 0; i < toFetch.length; i += 4) {
    const batch = toFetch.slice(i, i + 4);
    await Promise.allSettled(
      batch.map((m) => sock.requestPlaceholderResend(m.rawKey).catch(() => {}))
    );
  }
}

function pumpAvatarQueue() {
  if (!sock || status !== "connected") return;
  while (avatarWorkersActive < AVATAR_MAX_CONCURRENCY && avatarQueue.length > 0) {
    const item = avatarQueue.shift();
    if (!item) break;
    avatarWorkersActive += 1;
    void fetchAndCacheAvatar(item.canon)
      .catch(() => {})
      .finally(() => {
        avatarQueuedSet.delete(item.canon);
        setTimeout(() => {
          avatarWorkersActive = Math.max(0, avatarWorkersActive - 1);
          pumpAvatarQueue();
        }, 120);
      });
  }
}

async function downloadAvatarToDisk(canon, remoteUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(remoteUrl, { signal: controller.signal });
    if (!resp.ok) return null;
    const arrBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (buf.length < 100) return null;
    const fileName = `${sha1Hex(canon)}.jpg`;
    fs.writeFileSync(path.join(AVATARS_DIR, fileName), buf);
    return fileName;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAndCacheAvatar(canon) {
  if (!sock || status !== "connected") return;
  const candidates = getAlternateJidsForAvatar(canon);
  let remoteUrl = null;

  for (const targetJid of candidates) {
    // Try "preview" first (faster, higher success rate on groups & contacts), then "image"
    for (const type of ["preview", "image"]) {
      try {
        const url = await sock.profilePictureUrl(targetJid, type);
        if (url && typeof url === "string" && url.startsWith("http")) {
          remoteUrl = url;
          break;
        }
      } catch {
        // 404/401/not-authorized -> try fallback type/alias
      }
    }
    if (remoteUrl) break;
  }

  // Fallback to direct contact imgUrl if WhatsApp provided one during contact sync
  if (!remoteUrl) {
    const knownUrl = store.contacts[canon]?.avatarUrl;
    if (typeof knownUrl === "string" && knownUrl.startsWith("http")) {
      remoteUrl = knownUrl;
    }
  }

  const now = Date.now();
  if (remoteUrl) {
    const savedFile = await downloadAvatarToDisk(canon, remoteUrl);
    if (savedFile) {
      store.contacts[canon] = {
        ...(store.contacts[canon] || {}),
        avatarUrl: remoteUrl,
        avatarFile: savedFile,
        avatarCheckedAt: now,
        avatarFailedAt: 0,
      };
      scheduleSaveStore();
      emitStateSoon();
      return;
    }
  }

  // Mark cooldown so contacts who hide profile pictures aren't spammed every second
  store.contacts[canon] = {
    ...(store.contacts[canon] || {}),
    avatarFailedAt: now,
  };
  scheduleSaveStore();
}

const groupMetaInFlight = new Set();
async function prefetchGroupSubjectIfNeeded(jid) {
  if (!sock || status !== "connected" || !isJidGroup(jid)) return;
  if (store.chats[jid]?.customName || groupMetaInFlight.has(jid)) return;
  groupMetaInFlight.add(jid);
  try {
    const meta = await sock.groupMetadata(jid);
    if (meta?.subject) {
      store.chats[jid] = {
        ...(store.chats[jid] || { jid, isGroup: true }),
        customName: meta.subject,
        name: meta.subject,
      };
      scheduleSaveStore();
      emitStateSoon();
    }
  } catch {
    // ignore
  } finally {
    groupMetaInFlight.delete(jid);
  }
}

async function startSocket() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  manualDisconnect = false;
  const myGen = ++socketGeneration;

  if (sock) {
    try {
      sock.end(undefined);
    } catch {
      // ignore
    }
    sock = null;
  }

  status = "connecting";
  qrDataUrl = null;
  lastError = null;
  emitStateNow();

  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });

    if (!store.mutesHydrated && fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
      for (const col of ["regular_high", "regular_low"]) {
        const verFile = path.join(AUTH_DIR, `app-state-sync-version-${col}.json`);
        try {
          if (fs.existsSync(verFile)) fs.unlinkSync(verFile);
        } catch {
          // ignore
        }
      }
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest?.version;
    } catch {
      // fallback to Baileys bundled WA Web version
    }

    if (myGen !== socketGeneration) return;

    const nextSock = makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      logger: silentLogger,
      browser: Browsers.windows("Sela Notch"),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      shouldSyncHistoryMessage: () => true,
      getMessage: async (key) => {
        const canon = canonicalizeJid(key.remoteJid || "");
        const found = (store.messages[canon] || []).find((m) => m.id === key.id);
        return found ? { conversation: found.text } : undefined;
      },
    });

    sock = nextSock;

    nextSock.ev.on("creds.update", saveCreds);

    nextSock.ev.on("connection.update", async (update) => {
      if (myGen !== socketGeneration) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          qrDataUrl = await QRCode.toDataURL(qr, {
            width: 280,
            margin: 1,
            errorCorrectionLevel: "M",
            color: { dark: "#111116", light: "#ffffff" },
          });
          status = "qr";
          lastError = null;
          emitStateNow();
        } catch {
          lastError = "Gagal membuat gambar QR";
          emitStateNow();
        }
      }

      if (connection === "open") {
        reconnectAttempts = 0;
        status = "connected";
        qrDataUrl = null;
        lastError = null;
        const me = nextSock.user;
        accountName = me?.name || "WhatsApp";
        phoneNumber = me?.id ? formatPhoneFromJid(me.id) : "";
        emitStateNow();

        if (!store.mutesHydrated && typeof nextSock.resyncAppState === "function") {
          void nextSock
            .resyncAppState(["regular_high", "regular_low"], false)
            .then(() => {
              store.mutesHydrated = true;
              scheduleSaveStore();
              emitStateSoon();
            })
            .catch(() => {});
        }

        // Hydrate avatars for ALL chats + gently backfill media in top recent chats!
        enqueueAllChatAvatars(false);
        pumpAvatarQueue();
        const topForMedia = Object.values(store.chats)
          .filter((c) => !isIgnoredJid(c.jid))
          .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
          .slice(0, 4);
        for (const c of topForMedia) {
          void hydrateChatMedia(c.jid, false);
        }
      }

      if (connection === "close") {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        if (manualDisconnect) {
          status = "disconnected";
          qrDataUrl = null;
          emitStateNow();
          return;
        }

        if (isLoggedOut) {
          clearAuthAndStore();
          status = "disconnected";
          qrDataUrl = null;
          accountName = "";
          phoneNumber = "";
          lastError = "Perangkat diputuskan dari HP. Scan ulang QR untuk terhubung.";
          emitStateNow();
          return;
        }

        if (statusCode === DisconnectReason.restartRequired) {
          status = "connecting";
          qrDataUrl = null;
          emitStateNow();
          reconnectTimer = setTimeout(() => {
            void startSocket();
          }, 350);
          return;
        }

        reconnectAttempts += 1;
        const delayMs = Math.min(15_000, 1500 * Math.pow(1.6, Math.min(reconnectAttempts, 5)));
        status = "connecting";
        lastError = "Offline — menunggu koneksi internet...";
        emitStateNow();
        reconnectTimer = setTimeout(() => {
          void startSocket();
        }, delayMs);
      }
    });

    nextSock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
      if (myGen !== socketGeneration) return;

      for (const c of contacts || []) {
        upsertContact(c);
      }

      for (const ch of chats || []) {
        if (!ch?.id || isIgnoredJid(ch.id)) continue;
        const canon = canonicalizeJid(ch.id, ch.pnJid);
        if (ch.muteEndTime !== undefined) {
          applyMuteEndTime(canon, ch.muteEndTime, false);
        }
        if (typeof ch.archived === "boolean") {
          store.archives[canon] = ch.archived;
        }
        const prev = store.chats[canon] || {};
        const convTs = ch.conversationTimestamp ? toUnixMs(ch.conversationTimestamp) : 0;
        store.chats[canon] = {
          jid: canon,
          customName: ch.name || prev.customName || "",
          name: ch.name || resolveDisplayName(canon),
          isGroup: isJidGroup(canon),
          unreadCount:
            typeof ch.unreadCount === "number" ? Math.max(0, ch.unreadCount) : prev.unreadCount || 0,
          lastMessage: prev.lastMessage || "",
          lastTimestamp: Math.max(prev.lastTimestamp || 0, convTs),
          lastFromMe: prev.lastFromMe || false,
          avatarUrl: null,
        };
      }

      const touchedHistoryJids = new Set();
      for (const m of messages || []) {
        const res = upsertMessageRecord(m, false);
        if (res?.chat?.jid) touchedHistoryJids.add(res.chat.jid);
      }

      scheduleSaveStore();
      emitStateSoon();
      for (const jid of touchedHistoryJids) {
        emitChatMessages(jid);
      }
      // Immediately queue avatars & group names for all synced chats!
      enqueueAllChatAvatars(false);
    });

    nextSock.ev.on("contacts.upsert", (contacts) => {
      if (myGen !== socketGeneration) return;
      for (const c of contacts || []) upsertContact(c);
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("contacts.update", (updates) => {
      if (myGen !== socketGeneration) return;
      for (const c of updates || []) upsertContact(c);
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("groups.update", (updates) => {
      if (myGen !== socketGeneration) return;
      for (const g of updates || []) {
        if (!g?.id || isIgnoredJid(g.id)) continue;
        const canon = canonicalizeJid(g.id);
        if (g.subject && store.chats[canon]) {
          store.chats[canon].customName = g.subject;
          store.chats[canon].name = g.subject;
        }
        enqueueAvatarFetch(canon, false);
      }
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("chats.update", (updates) => {
      if (myGen !== socketGeneration) return;
      for (const ch of updates || []) {
        if (!ch?.id || isIgnoredJid(ch.id)) continue;
        const canon = canonicalizeJid(ch.id);

        if ("muteEndTime" in ch) {
          applyMuteEndTime(canon, ch.muteEndTime, true);
          store.mutesHydrated = true;
        }
        if (typeof ch.archived === "boolean") {
          store.archives[canon] = ch.archived;
          store.mutesHydrated = true;
        }

        const prev = store.chats[canon];
        if (!prev) continue;
        if (typeof ch.unreadCount === "number") {
          prev.unreadCount = Math.max(0, ch.unreadCount);
        }
        if (ch.name) {
          prev.customName = ch.name;
          prev.name = ch.name;
        }
      }
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (myGen !== socketGeneration) return;
      const isLiveNotify = type === "notify";
      const touchedJids = new Set();

      for (const msg of messages || []) {
        const res = upsertMessageRecord(msg, isLiveNotify);
        if (!res || !res.chat) continue;
        const { record, chat, updatedOnly } = res;
        touchedJids.add(chat.jid);

        enqueueAvatarFetch(chat.jid, false);
        if (chat.isGroup) void prefetchGroupSubjectIfNeeded(chat.jid);

        const silencedInWa = isChatMutedNow(chat.jid) || isChatArchivedNow(chat.jid);
        if (!updatedOnly && isLiveNotify && !record.fromMe && !silencedInWa) {
          writeLine({
            type: "incoming_message",
            data: {
              id: record.id,
              jid: chat.jid,
              senderName: chat.isGroup ? record.senderName : resolveDisplayName(chat.jid),
              chatName: resolveDisplayName(chat.jid),
              isGroup: Boolean(chat.isGroup),
              avatarUrl: resolvePublicAvatarUrl(chat.jid),
              text: record.text,
              timestamp: record.timestamp,
            },
          });
        }
      }

      if (touchedJids.size > 0) {
        emitStateSoon();
        for (const jid of touchedJids) {
          emitChatMessages(jid);
        }
      }
    });

    nextSock.ev.on("call", (calls) => {
      if (myGen !== socketGeneration) return;
      for (const call of calls || []) {
        if (call.offline) continue;
        const canonJid = canonicalizeJid(call.from || call.chatId || "", call.callerPn);
        const callerName = resolveDisplayName(canonJid);
        const avatarUrl = resolvePublicAvatarUrl(canonJid);

        writeLine({
          type: "incoming_call",
          data: {
            callId: call.id,
            jid: canonJid,
            rawFrom: call.from || call.chatId || canonJid,
            callerName,
            avatarUrl,
            isVideo: Boolean(call.isVideo),
            isGroup: Boolean(call.isGroup),
            status: call.status,
            timestamp: call.date ? new Date(call.date).getTime() : Date.now(),
          },
        });
      }
    });
  } catch (err) {
    status = "disconnected";
    qrDataUrl = null;
    lastError = err instanceof Error ? err.message : "Gagal menghubungkan ke WhatsApp";
    emitStateNow();
  }
}

function clearAuthAndStore() {
  for (const dir of [AUTH_DIR, AVATARS_DIR, MEDIA_DIR, MEDIA_META_DIR]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // ignore
    }
  }
  try {
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  } catch {
    // ignore
  }
  store.contacts = {};
  store.aliases = {};
  store.chats = {};
  store.messages = {};
  store.mutes = {};
  store.archives = {};
  store.mutesHydrated = false;
}

async function handleCommand(cmd) {
  if (!cmd || typeof cmd !== "object") return;

  switch (cmd.cmd) {
    case "get_state": {
      emitStateNow();
      break;
    }

    case "connect": {
      if (status === "connected" || status === "qr" || status === "connecting") {
        emitStateNow();
        return;
      }
      await startSocket();
      break;
    }

    case "disconnect": {
      manualDisconnect = true;
      socketGeneration += 1;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const curSock = sock;
      sock = null;
      if (curSock) {
        try {
          if (cmd.logout) {
            await curSock.logout();
          } else {
            curSock.end(undefined);
          }
        } catch {
          try {
            curSock.end(undefined);
          } catch {
            // ignore
          }
        }
      }
      if (cmd.logout) {
        clearAuthAndStore();
        accountName = "";
        phoneNumber = "";
      }
      status = "disconnected";
      qrDataUrl = null;
      lastError = null;
      emitStateNow();
      break;
    }

    case "get_messages": {
      if (typeof cmd.jid === "string" && cmd.jid) {
        emitChatMessages(cmd.jid);
        enqueueAvatarFetch(cmd.jid, false);
        void hydrateChatMedia(cmd.jid, false);
      }
      break;
    }

    case "resync_chat": {
      if (typeof cmd.jid === "string" && cmd.jid) {
        enqueueAvatarFetch(cmd.jid, true);
        void hydrateChatMedia(cmd.jid, true);
      }
      break;
    }

    case "send_message": {
      const jid = canonicalizeJid(cmd.jid || "");
      const text = String(cmd.text || "").trim();
      if (!sock || status !== "connected" || !jid || !text) {
        writeLine({
          type: "command_error",
          cmd: "send_message",
          error: "WhatsApp belum terhubung",
        });
        return;
      }
      try {
        const sent = await sock.sendMessage(jid, { text });
        if (sent) {
          upsertMessageRecord(sent, true);
        } else {
          const fakeId = `local-${Date.now()}`;
          const list = store.messages[jid] || (store.messages[jid] = []);
          list.push({
            id: fakeId,
            jid,
            fromMe: true,
            senderName: "Anda",
            text,
            timestamp: Date.now(),
            status: "sent",
          });
          if (store.chats[jid]) {
            store.chats[jid].lastMessage = text;
            store.chats[jid].lastTimestamp = Date.now();
            store.chats[jid].lastFromMe = true;
            store.chats[jid].unreadCount = 0;
          }
        }
        emitChatMessages(jid);
        emitStateSoon();
      } catch (err) {
        writeLine({
          type: "command_error",
          cmd: "send_message",
          error: err instanceof Error ? err.message : "Gagal mengirim pesan",
        });
      }
      break;
    }

    case "mark_read": {
      const jid = canonicalizeJid(cmd.jid || "");
      if (!jid) return;
      if (store.chats[jid]) {
        store.chats[jid].unreadCount = 0;
        scheduleSaveStore();
        emitStateNow();
      }
      if (sock && status === "connected") {
        const unreadKeys = (store.messages[jid] || [])
          .filter((m) => !m.fromMe && m.rawKey)
          .slice(-5)
          .map((m) => m.rawKey);
        if (unreadKeys.length > 0) {
          try {
            await sock.readMessages(unreadKeys);
          } catch {
            // ignore receipt errors
          }
        }
      }
      break;
    }

    case "reject_call": {
      const callId = String(cmd.callId || "");
      const from = String(cmd.from || "");
      if (sock && status === "connected" && callId && from) {
        try {
          await sock.rejectCall(callId, from);
        } catch {
          // ignore if call already ended
        }
      }
      break;
    }

    case "fetch_avatar": {
      if (typeof cmd.jid === "string" && cmd.jid) {
        enqueueAvatarFetch(cmd.jid, true);
      }
      break;
    }

    case "set_mute": {
      const jid = canonicalizeJid(cmd.jid || "");
      const muted = Boolean(cmd.muted);
      if (!jid) return;
      if (muted) {
        store.mutes[jid] = -1;
      } else {
        delete store.mutes[jid];
      }
      scheduleSaveStore();
      emitStateNow();

      if (sock && status === "connected" && typeof sock.chatModify === "function") {
        try {
          await sock.chatModify({ mute: muted ? -1 : null }, jid);
        } catch (err) {
          writeLine({
            type: "command_error",
            cmd: "set_mute",
            error: err instanceof Error ? err.message : "Gagal sinkron mute ke WhatsApp",
          });
        }
      }
      break;
    }

    case "sync_mutes": {
      // Refresh WhatsApp mute/archive states, all missing/stale profile pictures, AND recent media!
      enqueueAllChatAvatars(true);
      const recentForMedia = Object.values(store.chats)
        .filter((c) => !isIgnoredJid(c.jid))
        .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
        .slice(0, 6);
      for (const c of recentForMedia) {
        void hydrateChatMedia(c.jid, false);
      }
      if (sock && status === "connected" && typeof sock.resyncAppState === "function") {
        try {
          for (const col of ["regular_high", "regular_low"]) {
            const verFile = path.join(AUTH_DIR, `app-state-sync-version-${col}.json`);
            if (fs.existsSync(verFile)) fs.unlinkSync(verFile);
          }
          await sock.resyncAppState(["regular_high", "regular_low"], false);
          store.mutesHydrated = true;
          scheduleSaveStore();
          emitStateNow();
        } catch {
          // ignore transient sync error
        }
      }
      break;
    }
  }
}

loadStoreFromDisk();

const mediaServer = await startLocalMediaServer();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    void handleCommand(parsed);
  } catch {
    // ignore malformed input lines
  }
});

rl.on("close", () => {
  try {
    mediaServer.close();
    if (sock) sock.end(undefined);
  } catch {
    // ignore
  }
  process.exit(0);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

// Emit initial readiness + cached chats immediately on boot
writeLine({ type: "ready" });
emitStateNow();
