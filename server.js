
const express = require("express");
const crypto = require("crypto");

const app = express();
app.use(express.json({ limit: "10kb" }));

// Разрешаем запросы с сайта
app.use((req, res, next) => {
  const origin = "https://mark12345678910111.github.io";

  if (req.headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Announce-Password, X-News-Password, X-Link-Owner-Password, X-Member-Management-Password"
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS"
    );
  }

  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const {
  VK_ACCESS_TOKEN,
  VK_CONFIRMATION_CODE,
  SITE_ANNOUNCE_PASSWORD,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  MODERATOR_ADMIN_PASSWORD,
  MEMBER_MANAGEMENT_PASSWORD,
  LINK_OWNER_PASSWORD,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_WEBHOOK_SECRET,
  TELEGRAM_CHAT_ID
} = process.env;

function checkModeratorPassword(req, res, next) {
  if (
    !MODERATOR_ADMIN_PASSWORD ||
    req.headers["x-announce-password"] !== MODERATOR_ADMIN_PASSWORD
  ) {
    return res.status(401).json({
      error: "Неверный пароль администратора"
    });
  }
  next();
}

function checkMemberManagementPassword(req, res, next) {
  const suppliedPassword = req.headers["x-member-management-password"];
  const memberPasswordMatches =
    MEMBER_MANAGEMENT_PASSWORD && suppliedPassword === MEMBER_MANAGEMENT_PASSWORD;
  const adminPasswordMatches =
    MODERATOR_ADMIN_PASSWORD && suppliedPassword === MODERATOR_ADMIN_PASSWORD;
  if (!memberPasswordMatches && !adminPasswordMatches) {
    return res.status(401).json({ error: "Неверный пароль модератора состава" });
  }
  next();
}

app.get("/api/member-management/verify", checkMemberManagementPassword, (req, res) => {
  res.json({ ok: true });
});

function checkLinkOwnerPassword(req, res, next) {
  if (
    !LINK_OWNER_PASSWORD ||
    req.headers["x-link-owner-password"] !== LINK_OWNER_PASSWORD
  ) {
    return res.status(401).json({
      error: "Подтверждать привязки может только владелец сайта"
    });
  }
  next();
}

app.get("/api/admin/verify", checkModeratorPassword, (req, res) => {
  res.json({ ok: true });
});

// Универсальный запрос к Supabase
async function supabaseRequest(table, path = "", options = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase не настроен в Render");
  }

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}${path}`,
    {
      ...options,
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        ...options.headers
      }
    }
  );

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Supabase: ${text}`);
  }

  return text ? JSON.parse(text) : null;
}

// Отправка сообщения в VK
async function sendVkMessage(peerId, message) {
  const params = new URLSearchParams({
    peer_id: String(peerId),
    message,
    random_id: String(Date.now()),
    access_token: VK_ACCESS_TOKEN || "",
    v: "5.199"
  });

  const response = await fetch(
    "https://api.vk.com/method/messages.send",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: params
    }
  );

  return response.json();
}



// Удаление сообщения участника, находящегося в муте
async function deleteVkMessage(peerId, conversationMessageId) {
  const params = new URLSearchParams({
    peer_id: String(peerId),
    cmids: String(conversationMessageId),
    delete_for_all: "1",
    access_token: VK_ACCESS_TOKEN || "",
    v: "5.199"
  });
  const response = await fetch("https://api.vk.com/method/messages.delete", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params
  });
  return response.json();
}

// Исключение пользователя из семейной беседы VK
async function removeVkChatUser(chatId, userId) {
  const params = new URLSearchParams({
    chat_id: String(chatId),
    member_id: String(userId),
    access_token: VK_ACCESS_TOKEN || "",
    v: "5.199"
  });
  const response = await fetch("https://api.vk.com/method/messages.removeChatUser", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params
  });
  return response.json();
}

// Публичные аватарки VK для участников сайта (токен остаётся только на сервере).
const vkAvatarCache = new Map();
app.get("/api/avatars", async (req, res) => {
  try {
    const ids = [...new Set(String(req.query.ids || "").split(",").map(x => x.trim()).filter(x => /^\d{1,15}$/.test(x)))].slice(0, 100);
    if (!ids.length || !VK_ACCESS_TOKEN) return res.json({ avatars: {}, profiles: {} });
    const now = Date.now();
    const avatars = {};
    const profiles = {};
    const missing = [];
    for (const id of ids) {
      const cached = vkAvatarCache.get(id);
      if (cached && cached.expiresAt > now) {
        avatars[id] = cached.avatar;
        profiles[id] = cached.name;
      } else missing.push(id);
    }
    if (missing.length) {
      const params = new URLSearchParams({ user_ids: missing.join(","), fields: "photo_100,domain", access_token: VK_ACCESS_TOKEN, v: "5.199" });
      const response = await fetch("https://api.vk.com/method/users.get", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: params });
      const result = await response.json();
      if (result.error) throw new Error(result.error.error_msg || "VK API error");
      for (const user of result.response || []) {
        const id = String(user.id);
        const avatar = user.photo_100 || "";
        const name = [user.first_name, user.last_name].filter(Boolean).join(" ");
        const profile = { name, domain: user.domain || "" };
        avatars[id] = avatar;
        profiles[id] = profile;
        vkAvatarCache.set(id, { avatar, name: profile, expiresAt: now + 10 * 60 * 1000 });
      }
      for (const id of missing) if (!(id in avatars)) {
        avatars[id] = "";
        profiles[id] = { name: "", domain: "" };
        vkAvatarCache.set(id, { avatar: "", name: profiles[id], expiresAt: now + 2 * 60 * 1000 });
      }
    }
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ avatars, profiles });
  } catch (error) {
    console.error("VK avatars error:", error);
    res.status(502).json({ error: "Не удалось загрузить данные профилей VK" });
  }
});

// Telegram profile photos are proxied so the bot token never reaches the browser.
const telegramAvatarCache = new Map();
app.get("/api/telegram-avatars/:id", async (req, res) => {
  try {
    const id = String(req.params.id || "");
    if (!/^\d{1,20}$/.test(id) || !TELEGRAM_BOT_TOKEN) return res.sendStatus(404);
    const now = Date.now();
    let cached = telegramAvatarCache.get(id);
    if (!cached || cached.expiresAt <= now) {
      const photosResponse = await fetch("https://api.telegram.org/bot" + TELEGRAM_BOT_TOKEN + "/getUserProfilePhotos?user_id=" + encodeURIComponent(id) + "&limit=1");
      const photosResult = await photosResponse.json();
      if (!photosResult.ok || !photosResult.result?.photos?.length) {
        telegramAvatarCache.set(id, { missing: true, expiresAt: now + 2 * 60 * 1000 });
        return res.sendStatus(404);
      }
      const sizes = photosResult.result.photos[0];
      const photo = sizes[sizes.length - 1];
      const fileResponse = await fetch("https://api.telegram.org/bot" + TELEGRAM_BOT_TOKEN + "/getFile?file_id=" + encodeURIComponent(photo.file_id));
      const fileResult = await fileResponse.json();
      if (!fileResult.ok || !fileResult.result?.file_path) return res.sendStatus(404);
      const imageResponse = await fetch("https://api.telegram.org/file/bot" + TELEGRAM_BOT_TOKEN + "/" + fileResult.result.file_path);
      if (!imageResponse.ok) return res.sendStatus(404);
      cached = { data: Buffer.from(await imageResponse.arrayBuffer()), type: imageResponse.headers.get("content-type") || "image/jpeg", expiresAt: now + 10 * 60 * 1000 };
      telegramAvatarCache.set(id, cached);
    }
    if (cached.missing) return res.sendStatus(404);
    res.setHeader("Content-Type", cached.type);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(cached.data);
  } catch (error) {
    console.error("Telegram avatar error:", error);
    res.sendStatus(502);
  }
});

// Telegram Bot API
async function sendTelegramMessage(chatId, text, options = {}) {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("Telegram bot token is not configured");
  const response = await fetch("https://api.telegram.org/bot" + TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, ...options })
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || "Telegram sendMessage failed");
  return result;
}

async function telegramApi(method, payload = {}) {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("Telegram bot token is not configured");
  const response = await fetch("https://api.telegram.org/bot" + TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || ("Telegram " + method + " failed"));
  return result.result;
}

async function sendTelegramChunks(chatId, text) {
  const chunks = [];
  let current = "";
  for (const line of String(text).split("\n")) {
    if (current.length + line.length + 1 > 3800 && current) {
      chunks.push(current);
      current = "";
    }
    current += (current ? "\n" : "") + line;
  }
  if (current) chunks.push(current);
  for (const chunk of chunks) await sendTelegramMessage(chatId, chunk);
}

async function handleTelegramGroupMessage(message) {
  if (!message || !message.chat || !message.from || message.from.is_bot || !message.text) return;
  const chatId = message.chat.id;
  const text = message.text.trim().replace(/^\/(mute|unmute|start|help|id|chatid|link)@[A-Za-z0-9_]+/i, "/$1");
  const senderId = Number(message.from.id);
  const isFamilyGroup = TELEGRAM_CHAT_ID && String(chatId) === String(TELEGRAM_CHAT_ID);
  const normalized = text.toLowerCase().replace(/ё/g, "е").trim();
  const command = text.split(/\s+/, 1)[0].split("@")[0].toLowerCase();

  if (message.from.username) {
    const username = String(message.from.username).replace(/^@/, "");
    try {
      await supabaseRequest("family_members", "?telegram_id=eq." + senderId, {
        method: "PATCH", body: JSON.stringify({ telegram_username: username })
      });
      await supabaseRequest("moderators", "?telegram_id=eq." + senderId, {
        method: "PATCH", body: JSON.stringify({ telegram_username: username })
      });
    } catch (error) {
      console.error("Telegram username sync failed:", error.message);
    }
  }

  if (command === "/start" || command === "/help" || command === "/chatid" || command === "/id") {
    if (command === "/start") return sendTelegramMessage(chatId, "♛ SOPRANO CONTROL на связи!\nДобро пожаловать в семью Soprano. Напиши /help.");
    if (command === "/chatid") return sendTelegramMessage(chatId, "ID этого чата: " + chatId);
    if (command === "/id") {
      const username = message.from.username ? "@" + String(message.from.username).replace(/^@/, "") : "не задан";
      try {
        const members = await supabaseRequest("family_members", "?telegram_id=eq." + senderId + "&select=id,nickname,telegram_id,telegram_username");
        const moderators = await supabaseRequest("moderators", "?telegram_id=eq." + senderId + "&select=id,telegram_id,telegram_username");
        const memberInfo = members.length
          ? "Запись участника: " + members.map(m => m.nickname + " (username в БД: " + (m.telegram_username || "пусто") + ")").join(", ")
          : "Запись участника по этому ID не найдена.";
        const moderatorInfo = moderators.length
          ? "Запись модератора найдена (username в БД: " + (moderators[0].telegram_username || "пусто") + ")."
          : "Запись модератора по этому ID не найдена.";
        return sendTelegramMessage(chatId, "Твой Telegram ID: " + senderId + "\nТвой username: " + username + "\n\n" + memberInfo + "\n" + moderatorInfo);
      } catch (error) {
        console.error("Telegram /id diagnostic failed:", error.message);
        return sendTelegramMessage(chatId, "Твой Telegram ID: " + senderId + "\nUsername: " + username + "\nОшибка проверки базы: " + error.message);
      }
    }
    return sendTelegramMessage(chatId,
      "♛ СОПРАНЧИК — КОМАНДЫ ♛\n\n" +
      "/mute 15m Ник Причина — мут на 15 минут\n" +
      "/mute 2h Ник Причина — мут на 2 часа\n" +
      "/unmute Ник — снять мут\n" +
      "Повышение рангов через чат временно отключено.\n" +
      "сопранчик состав — список семьи\n" +
      "сопранчик устав — правила семьи\n" +
      "сопранчик help — эта справка\n\n" +
      "Для привязки модератора отправь /link КОД. Команды модерации доступны привязанным модераторам."
    );
  }

  // /link принимается и в личном чате с ботом, и в семейной группе.
  const linkParts = text.trim().split(/\s+/);
  if (linkParts[0].toLowerCase() === "/link") {
    if (linkParts.length === 1) {
      return sendTelegramMessage(chatId, "♛ Привязка Telegram к SOPRANO CONTROL\n\n1. На сайте открой раздел модераторов и создай код привязки.\n2. Отправь мне: /link КОД\n\nКод действует 10 минут. После отправки владелец сайта должен подтвердить запрос.");
    }
    if (linkParts.length !== 2 || !/^[a-f0-9]{8}$/i.test(linkParts[1])) {
      return sendTelegramMessage(chatId, "Формат команды: /link КОД (8 символов).");
    }
    const code = linkParts[1].toLowerCase();
    const requests = await supabaseRequest("moderator_link_codes", "?code=eq." + encodeURIComponent(code) + "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) + "&used_at=is.null&telegram_id=is.null&select=code");
    if (!requests.length) return sendTelegramMessage(chatId, "Код не найден, истёк или уже использован. Создай новый код на сайте.");
    const telegramUsername = message.from.username ? String(message.from.username).replace(/^@/, "") : null;
    const updated = await supabaseRequest("moderator_link_codes", "?code=eq." + encodeURIComponent(code) + "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) + "&telegram_id=is.null&used_at=is.null", { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ telegram_id: senderId, telegram_username: telegramUsername }) });
    if (!updated || !updated.length) return sendTelegramMessage(chatId, "Этот код уже использован. Создай новый код на сайте.");
    return sendTelegramMessage(chatId, "✅ Запрос на привязку Telegram получен! ♛ Владелец сайта должен подтвердить его в разделе заявок.");
  }

  if (!isFamilyGroup) {
    if (normalized.startsWith("сопранчик") || command === "/mute" || command === "/unmute" || text.toLowerCase().startsWith("привязка ")) {
      await sendTelegramMessage(chatId, "⛔ Команды семьи работают только в основной Telegram-группе. Для привязки используй /link КОД в личке с ботом.");
    }
    return;
  }

  // Удаляем сообщения участников с действующим мутом до разбора команд.
  if (senderId > 0) {
    const moderators = await supabaseRequest("moderators", "?telegram_id=eq." + senderId + "&select=id");
    if (!moderators.length) {
      const active = await supabaseRequest("mutes",
        "?telegram_id=eq." + senderId + "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) + "&select=telegram_id");
      if (active.length) {
        try { await telegramApi("deleteMessage", { chat_id: chatId, message_id: message.message_id }); }
        catch (error) { console.error("Telegram muted-message deletion failed:", error.message); }
        return;
      }
    }
  }

  const isModerator = async () => {
    const rows = await supabaseRequest("moderators", "?telegram_id=eq." + senderId + "&select=id");
    return rows.length > 0;
  };

  const unmute = text.match(/^\/unmute\s+(.+)$/i);
  if (unmute) {
    if (!(await isModerator())) return sendTelegramMessage(chatId, "⛔ /unmute доступна только привязанным модераторам.");
    const targetInput = unmute[1].trim();
    const numeric = /^\d+$/.test(targetInput);
    const targets = await supabaseRequest("family_members",
      (numeric ? "?telegram_id=eq." : "?nickname=eq.") + encodeURIComponent(targetInput) + "&select=id,nickname,telegram_id");
    if (!targets.length) return sendTelegramMessage(chatId, "Участник не найден. Укажи точный игровой ник или Telegram ID.");
    if (targets.length > 1) return sendTelegramMessage(chatId, "Найдено несколько участников. Укажи точный Telegram ID.");
    const target = targets[0];
    if (!target.telegram_id) return sendTelegramMessage(chatId, "У участника «" + target.nickname + "» не указан Telegram ID.");
    try {
      await telegramApi("restrictChatMember", { chat_id: chatId, user_id: Number(target.telegram_id), permissions: { can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true, can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true, can_add_web_page_previews: true, can_change_info: false, can_invite_users: true, can_pin_messages: false, can_manage_topics: false } });
    } catch (error) {
      return sendTelegramMessage(chatId, "Не удалось снять ограничения Telegram. Проверь, что бот — администратор с правом блокировать участников. Ошибка: " + error.message);
    }
    await supabaseRequest("mutes", "?telegram_id=eq." + Number(target.telegram_id), { method: "DELETE" });
    return sendTelegramMessage(chatId, "🔊 Мут с «" + target.nickname + "» снят.");
  }

  const mute = text.match(/^\/mute\s+(\d{1,5}[mh])\s+(\S+)\s+(.+)$/i);
  if (mute) {
    if (!(await isModerator())) return sendTelegramMessage(chatId, "⛔ /mute доступна только привязанным модераторам.");
    const token = mute[1].toLowerCase();
    const amount = Number(token.slice(0, -1));
    const duration = amount * (token.endsWith("h") ? 60 : 1);
    if (!Number.isSafeInteger(duration) || duration < 1 || duration > 43200) return sendTelegramMessage(chatId, "Срок мута: от 1 минуты до 30 дней. Пример: /mute 2h Nick Причина");
    const targetInput = mute[2].trim();
    const reason = mute[3].trim().slice(0, 300);
    const numeric = /^\d+$/.test(targetInput);
    const targets = await supabaseRequest("family_members",
      (numeric ? "?telegram_id=eq." : "?nickname=eq.") + encodeURIComponent(targetInput) + "&select=id,nickname,telegram_id");
    if (!targets.length) return sendTelegramMessage(chatId, "Участник не найден в составе семьи. Укажи точный ник или Telegram ID.");
    if (targets.length > 1) return sendTelegramMessage(chatId, "Найдено несколько участников. Укажи точный Telegram ID.");
    const target = targets[0];
    const targetId = Number(target.telegram_id);
    if (!Number.isSafeInteger(targetId) || targetId <= 0) return sendTelegramMessage(chatId, "У участника «" + target.nickname + "» не указан Telegram ID.");
    const targetModerator = await supabaseRequest("moderators", "?telegram_id=eq." + targetId + "&select=id");
    if (targetModerator.length) return sendTelegramMessage(chatId, "⛔ Нельзя выдать мут привязанному модератору.");
    const until = Math.floor(Date.now() / 1000) + duration * 60;
    try {
      await telegramApi("restrictChatMember", { chat_id: chatId, user_id: targetId, permissions: { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false }, until_date: until });
    } catch (error) {
      return sendTelegramMessage(chatId, "Не удалось выдать мут. Проверь, что бот — администратор с правом блокировать участников. Ошибка: " + error.message);
    }
    const expiresAt = new Date(Date.now() + duration * 60000).toISOString();
    await supabaseRequest("mutes", "?on_conflict=telegram_id", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ telegram_id: targetId, reason, expires_at: expiresAt })
    });
    return sendTelegramMessage(chatId, "🔇 «" + target.nickname + "» получил мут на " + duration + " мин.\nПричина: " + reason);
  }

  const promotion = text.match(/^сопранчик[!,.?;:]?\s+повысить\s+(.+?)\s+(\d{1,2})\s+(\S+)\s*$/i);
  if (normalized.startsWith("сопранчик повысить")) {
    return sendTelegramMessage(chatId, "⛔ Повышение рангов через Telegram временно отключено.");
    if (!promotion) return sendTelegramMessage(chatId, "Формат: сопранчик повысить игровой_ник 5 ПАРОЛЬ (ранг от 1 до 10). Пароль задаётся в Render: RANK_PROMOTION_PASSWORD.");
    if (!process.env.RANK_PROMOTION_PASSWORD) return sendTelegramMessage(chatId, "⛔ Выдача рангов отключена: администратор не настроил RANK_PROMOTION_PASSWORD в Render.");
    if (promotion[3] !== process.env.RANK_PROMOTION_PASSWORD) return sendTelegramMessage(chatId, "⛔ Неверный пароль выдачи рангов.");
    if (!(await isModerator())) return sendTelegramMessage(chatId, "⛔ Повышать ранг могут только привязанные модераторы.");
    const targetName = promotion[1].trim();
    const rank = Number(promotion[2]);
    if (rank < 1 || rank > 10) return sendTelegramMessage(chatId, "Укажи новый ранг от 1 до 10.");
    const targets = await supabaseRequest("family_members", "?nickname=eq." + encodeURIComponent(targetName) + "&select=id,nickname,rank");
    if (!targets.length) return sendTelegramMessage(chatId, "Участник не найден в составе семьи.");
    if (targets.length > 1) return sendTelegramMessage(chatId, "Найдено несколько участников с таким ником.");
    if (rank <= Number(targets[0].rank)) return sendTelegramMessage(chatId, "Новый ранг должен быть выше текущего. Сейчас: " + targets[0].rank + ".");
    await supabaseRequest("family_members", "?id=eq." + targets[0].id, { method: "PATCH", body: JSON.stringify({ rank }) });
    return sendTelegramMessage(chatId, "♛ «" + targets[0].nickname + "» повышен с " + targets[0].rank + " на " + rank + " ранг!\n✓ Сайт SOPRANO CONTROL обновлён.");
  }

  if (normalized === "сопранчик состав") {
    const members = await supabaseRequest("family_members", "?select=nickname,rank,telegram_id&order=rank.asc,nickname.asc");
    if (!members.length) return sendTelegramMessage(chatId, "♛ Состав семьи пока пуст.");
    const lines = members.map(m => m.nickname + " — Ранг " + m.rank + (m.telegram_id ? " · TG ID " + m.telegram_id : ""));
    return sendTelegramChunks(chatId, "♛ СОСТАВ СЕМЬИ ♛\nВсего участников: " + members.length + "\n\n" + lines.join("\n"));
  }

  if (normalized === "сопранчик устав") {
    return sendTelegramMessage(chatId, "🕴 ДОБРО ПОЖАЛОВАТЬ В SOPRANO MAFIA! 🕴\n\nТы оказался здесь не случайно. Семья Soprano — это не просто объединение игроков, а единое сообщество, в основе которого лежат уважение, верность, честность и взаимовыручка.\n\n🥃 НАШИ ПРИНЦИПЫ\n🕴 Относись к каждому члену семьи с уважением — мы одна команда.\n🕴 Держи слово и отвечай за свои поступки.\n🕴 Не опускайся до дешёвых провокаций и бессмысленных конфликтов.\n🕴 Не используй имя семьи для решения личных разногласий.\n🕴 Не втягивай семью в чужие разборки и не оскорбляй близких других участников.\n🕴 Поддерживай братьев и сестёр, когда им нужна помощь.\n🕴 Вноси свой вклад в развитие семьи и укрепление её авторитета.\n\n⚠️ ПРАВИЛА СЕМЬИ\n✔️ Каждый участник обязан соблюдать установленные правила и требования.\n✔️ Объявления о покупке и продаже разрешены не чаще одного раза в 20 минут. Копии игровых рекламных сообщений (например, /vr продам...) запрещены.\n❌ Флуд, спам и реклама без разрешения запрещены.\n❌ Оскорбления и провокации недопустимы.\n❌ Злоупотребление ненормативной лексикой запрещено. Первое нарушение — предупреждение, три предупреждения — исключение из семьи.\n\n💎 ЧТО МЫ ПРЕДЛАГАЕМ\n🔵 Все семейные улучшения приобретены: x2 к заработку, увеличенный депозит и ускоренная оплата налогов.\n🔵 Семейное поместье — особняк №1533 в Las Venturas. Квесты, обмен семейных талонов и монет доступны возле поместья.\n🔵 Автопарк из редких и топовых лимитированных автомобилей.\n🔵 Много бизнесов со скидками: закусочные, магазины 24/7, АЗС, Ammu-Nation и другие. Полный список — на сайте семьи.\n🔵 Возможность вступить в семейную организацию La Cosa Nostra по желанию.\n🔵 Поддержка, помощь и общение в VK, Discord и Telegram.\n\n🤝 ЧТО МЫ ЖДЁМ ОТ ТЕБЯ\n🔴 Адекватности и уважительного отношения к окружающим.\n🔴 Соблюдения семейных правил и обязанностей.\n🔴 Активной игры и участия в жизни семьи.\n🔴 Ответственности за свои слова и действия.\n🔴 Желания развиваться вместе с Soprano.\n\n🖥 НАШИ РЕСУРСЫ\n🌐 Сайт семьи: https://mark12345678910111.github.io/hellotihsmysyte/\n💬 Сообщество VK: https://vk.ru/club244136566\n\nSOPRANO MAFIA — одна семья, единые принципы, общая репутация.\nСемья начинается с доверия. Её сила — в каждом из нас. 🕴");
  }

  if (normalized === "сопранчик help" || normalized === "сопранчик помощь" || normalized === "сопранчик команды") {
    return sendTelegramMessage(chatId, "♛ СОПРАНЧИК — СПРАВКА ♛\n\n🔇 /mute 15m Ник Причина — мут на 15 минут\n/mute 2h Ник Причина — мут на 2 часа\n🔊 /unmute Ник — снять мут\n♛ сопранчик повысить Ник 5 — повысить ранг\n👥 сопранчик состав — список семьи\n📜 сопранчик устав — правила семьи\n🔗 /link КОД — привязать Telegram к модератору\n\nУкажи точный ник из состава или Telegram ID. Модерация и повышение доступны только привязанным модераторам.");
  }

  if (normalized === "сопранчик" || normalized.startsWith("сопранчик ")) {
    return sendTelegramMessage(chatId, "Сопранчик на связи! ♛ Напиши «сопранчик help», чтобы увидеть команды.");
  }
}

app.post("/telegram/webhook", async (req, res) => {
  if (!TELEGRAM_WEBHOOK_SECRET || req.headers["x-telegram-bot-api-secret-token"] !== TELEGRAM_WEBHOOK_SECRET) {
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  try {
    const message = req.body && (req.body.message || req.body.edited_message);
    if (message) await handleTelegramGroupMessage(message);
  } catch (error) {
    console.error("Telegram webhook error:", error);
  }
});

async function configureTelegramWebhook() {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET) {
    console.log("Telegram webhook not configured: set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET");
    return;
  }
  try {
    const response = await fetch("https://api.telegram.org/bot" + TELEGRAM_BOT_TOKEN + "/setWebhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://hellotihsmysyte.onrender.com/telegram/webhook",
        secret_token: TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ["message"]
      })
    });
    const result = await response.json();
    if (!result.ok) throw new Error(result.description || "setWebhook failed");
    console.log("Telegram webhook configured:", result.description || "ok");
  } catch (error) {
    console.error("Telegram webhook setup error:", error.message);
  }
}

// Проверка сервера
app.get("/api/status", (req, res) => {
  res.json({
    ok: true,
    message: "SOPRANO CONTROL работает"
  });
});

// Список модераторов
app.get("/api/moderators", async (req, res) => {
  try {
    const data = await supabaseRequest(
      "moderators",
      "?select=id,nickname,rank,created_at,vk_id,telegram_id,telegram_username&order=rank.desc,nickname.asc"
    );

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Не удалось загрузить модераторов"
    });
  }
});

// Добавление модератора
app.post("/api/moderators", checkModeratorPassword, async (req, res) => {
  try {
    const { nickname, rank } = req.body;

    if (
      typeof nickname !== "string" ||
      !nickname.trim() ||
      nickname.trim().length > 50 ||
      ![9, 10].includes(Number(rank))
    ) {
      return res.status(400).json({
        error: "Проверь ник и ранг (9 или 10)"
      });
    }

    const data = await supabaseRequest("moderators", "", {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        nickname: nickname.trim(),
        rank: Number(rank)
      })
    });

    res.status(201).json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Не удалось добавить модератора"
    });
  }
});

// Изменение модератора
app.put("/api/moderators/:id", checkModeratorPassword, async (req, res) => {
  try {
    const id = req.params.id;
    const { nickname, rank } = req.body;

    if (!/^\d+$/.test(id)) {
      return res.status(400).json({
        error: "Некорректный ID"
      });
    }

    if (
      typeof nickname !== "string" ||
      !nickname.trim() ||
      nickname.trim().length > 50 ||
      ![9, 10].includes(Number(rank))
    ) {
      return res.status(400).json({
        error: "Проверь ник и ранг (9 или 10)"
      });
    }

    const data = await supabaseRequest(
      "moderators",
      `?id=eq.${id}`,
      {
        method: "PATCH",
        headers: {
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          nickname: nickname.trim(),
          rank: Number(rank)
        })
      }
    );

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Не удалось изменить модератора"
    });
  }
});

// Удаление модератора
app.delete("/api/moderators/:id", checkModeratorPassword, async (req, res) => {
  try {
    const id = req.params.id;

    if (!/^\d+$/.test(id)) {
      return res.status(400).json({
        error: "Некорректный ID"
      });
    }

    const data = await supabaseRequest(
      "moderators",
      `?id=eq.${id}`,
      {
        method: "DELETE",
        headers: {
          Prefer: "return=representation"
        }
      }
    );

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Не удалось удалить модератора"
    });
  }
});

// Создание одноразового кода привязки
app.post(
  "/api/moderators/:id/link-code",
  checkModeratorPassword,
  async (req, res) => {
    try {
      const id = req.params.id;

      if (!/^\d+$/.test(id)) {
        return res.status(400).json({
          error: "Некорректный ID модератора"
        });
      }

      const moderator = await supabaseRequest(
        "moderators",
        `?id=eq.${id}&select=id,nickname`
      );

      if (!moderator.length) {
        return res.status(404).json({
          error: "Модератор не найден"
        });
      }

      const code = crypto.randomBytes(4).toString("hex");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      await supabaseRequest("moderator_link_codes", "", {
        method: "POST",
        body: JSON.stringify({
          code,
          moderator_id: Number(id),
          expires_at: expiresAt
        })
      });

      res.json({
        ok: true,
        code,
        nickname: moderator[0].nickname,
        expires_at: expiresAt
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: "Не удалось создать код привязки"
      });
    }
  }
);

// Список запросов на подтверждение
app.get("/api/link-requests", checkLinkOwnerPassword, async (req, res) => {
  try {
    const requests = await supabaseRequest(
      "moderator_link_codes",
      "?select=code,moderator_id,expires_at,vk_id,telegram_id&or=(vk_id.not.is.null,telegram_id.not.is.null)&used_at=is.null"
    );

    const result = [];

    for (const request of requests) {
      const moderator = await supabaseRequest(
        "moderators",
        `?id=eq.${request.moderator_id}&select=nickname,rank`
      );

      result.push({
        ...request,
        nickname: moderator[0]?.nickname || "Неизвестный модератор",
        rank: moderator[0]?.rank || null
      });
    }

    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Не удалось загрузить запросы"
    });
  }
});

// Подтверждение привязки
app.post(
  "/api/link-requests/:code/approve",
  checkLinkOwnerPassword,
  async (req, res) => {
    try {
      const code = req.params.code;

      const requests = await supabaseRequest(
        "moderator_link_codes",
        `?code=eq.${encodeURIComponent(code)}&used_at=is.null&select=code,moderator_id,vk_id,telegram_id,expires_at`
      );

      if (!requests.length || (!requests[0].vk_id && !requests[0].telegram_id)) {
        return res.status(404).json({
          error: "Запрос не найден или уже обработан"
        });
      }

      const request = requests[0];

      if (new Date(request.expires_at) < new Date()) {
        return res.status(400).json({
          error: "Срок действия кода истёк"
        });
      }

      const platformField = request.telegram_id ? "telegram_id" : "vk_id";
      const platformId = request[platformField];
      const existing = await supabaseRequest("moderators", `?${platformField}=eq.${platformId}&select=id`);
      if (existing.length) {
        return res.status(409).json({ error: platformField === "telegram_id" ? "Этот Telegram ID уже привязан к другому модератору" : "Этот VK ID уже привязан к другому модератору" });
      }
      const linkedFields = { [platformField]: platformId };
      if (platformField === "telegram_id" && request.telegram_username) linkedFields.telegram_username = request.telegram_username;
      await supabaseRequest("moderators", `?id=eq.${request.moderator_id}`, {
        method: "PATCH", body: JSON.stringify(linkedFields)
      });

      await supabaseRequest(
        "moderator_link_codes",
        `?code=eq.${encodeURIComponent(code)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            used_at: new Date().toISOString()
          })
        }
      );

      res.json({
        ok: true,
        message: platformField === "telegram_id" ? "Telegram ID успешно привязан" : "VK ID успешно привязан"
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: "Не удалось подтвердить привязку"
      });
    }
  }
);

// Отклонение запроса
app.delete(
  "/api/link-requests/:code",
  checkLinkOwnerPassword,
  async (req, res) => {
    try {
      await supabaseRequest(
        "moderator_link_codes",
        `?code=eq.${encodeURIComponent(req.params.code)}`,
        {
          method: "DELETE"
        }
      );

      res.json({
        ok: true,
        message: "Запрос отклонён"
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: "Не удалось отклонить запрос"
      });
    }
  }
);



// Состав семьи
app.get("/api/members", async (req, res) => {
  try {
    const data = await supabaseRequest(
      "family_members",
      "?select=id,nickname,rank,vk_id,telegram_id,telegram_username,created_at&order=rank.desc,nickname.asc"
    );
    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить состав семьи" });
  }
});

app.post("/api/members", checkMemberManagementPassword, async (req, res) => {
  try {
    const nickname = typeof req.body.nickname === "string" ? req.body.nickname.trim() : "";
    const rank = Number(req.body.rank);
    const rawVkId = req.body.vk_id;
    const vkId = rawVkId === "" || rawVkId == null ? null : Number(rawVkId);
    const rawTelegramId = req.body.telegram_id;
    const telegramId = rawTelegramId === "" || rawTelegramId == null ? null : Number(rawTelegramId);
    if (!nickname || nickname.length > 50 || !Number.isInteger(rank) || rank < 1 || rank > 10 ||
        (vkId !== null && (!Number.isSafeInteger(vkId) || vkId <= 0)) || (telegramId !== null && (!Number.isSafeInteger(telegramId) || telegramId <= 0))) {
      return res.status(400).json({ error: "Проверь ник, ранг от 1 до 10 и VK ID" });
    }
    const existingMembers = await supabaseRequest("family_members", "?select=id,nickname,vk_id,telegram_id");
    const duplicate = existingMembers.find(member =>
      ((vkId !== null && member.vk_id !== null && String(member.vk_id) === String(vkId)) ||
       (telegramId !== null && member.telegram_id !== null && String(member.telegram_id) === String(telegramId)))
    );
    if (duplicate) {
      return res.status(409).json({
        error: "Этот VK ID или Telegram ID уже привязан к участнику " + duplicate.nickname + ". Вторую запись создать нельзя."
      });
    }
    const data = await supabaseRequest("family_members", "", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ nickname, rank, vk_id: vkId, telegram_id: telegramId })
    });
    res.status(201).json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось добавить участника" });
  }
});

app.put("/api/members/:id", checkMemberManagementPassword, async (req, res) => {
  try {
    if (!/^[0-9]+$/.test(req.params.id)) return res.status(400).json({ error: "Некорректный ID" });
    const nickname = typeof req.body.nickname === "string" ? req.body.nickname.trim() : "";
    const rank = Number(req.body.rank);
    const rawVkId = req.body.vk_id;
    const vkId = rawVkId === "" || rawVkId == null ? null : Number(rawVkId);
    const rawTelegramId = req.body.telegram_id;
    const telegramId = rawTelegramId === "" || rawTelegramId == null ? null : Number(rawTelegramId);
    if (!nickname || nickname.length > 50 || !Number.isInteger(rank) || rank < 1 || rank > 10 ||
        (vkId !== null && (!Number.isSafeInteger(vkId) || vkId <= 0)) ||
        (telegramId !== null && (!Number.isSafeInteger(telegramId) || telegramId <= 0))) {
      return res.status(400).json({ error: "Проверь ник, ранг от 1 до 10 и VK ID" });
    }
    const existingMembers = await supabaseRequest("family_members", "?select=id,nickname,vk_id,telegram_id");
    const duplicate = existingMembers.find(member =>
      String(member.id) !== String(req.params.id || "") &&
      ((vkId !== null && member.vk_id !== null && String(member.vk_id) === String(vkId)) ||
       (telegramId !== null && member.telegram_id !== null && String(member.telegram_id) === String(telegramId)))
    );
    if (duplicate) {
      return res.status(409).json({
        error: "Этот VK ID или Telegram ID уже привязан к участнику " + duplicate.nickname + ". Вторую запись создать нельзя."
      });
    }
    const data = await supabaseRequest("family_members", "?id=eq." + req.params.id, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ nickname, rank, vk_id: vkId, telegram_id: telegramId })
    });
    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось изменить участника" });
  }
});

app.delete("/api/members/:id", checkMemberManagementPassword, async (req, res) => {
  try {
    if (!/^[0-9]+$/.test(req.params.id)) return res.status(400).json({ error: "Некорректный ID" });
    const data = await supabaseRequest("family_members", "?id=eq." + req.params.id, {
      method: "DELETE",
      headers: { Prefer: "return=representation" }
    });
    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось удалить участника" });
  }
});

// Список активных мутов
app.get("/api/mutes", checkModeratorPassword, async (req, res) => {
  try {
    const data = await supabaseRequest(
      "mutes",
      "?select=vk_id,telegram_id,reason,expires_at,created_at&expires_at=gt." +
        encodeURIComponent(new Date().toISOString()) +
        "&order=expires_at.asc"
    );
    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить список мутов" });
  }
});

// Выдать мут
app.post("/api/mutes", checkModeratorPassword, async (req, res) => {
  try {
    const platform = req.body.platform === "telegram" ? "telegram" : "vk";
    const field = platform === "telegram" ? "telegram_id" : "vk_id";
    const targetId = Number(platform === "telegram" ? req.body.telegram_id : req.body.vk_id);
    const duration = Number(req.body.duration_minutes);
    const reason = typeof req.body.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || ![15, 60, 1440, 10080].includes(duration)) {
      return res.status(400).json({ error: "Проверь ID участника и длительность мута" });
    }
    const moderators = await supabaseRequest("moderators", `?${field}=eq.${targetId}&select=id,nickname`);
    if (moderators.length) return res.status(400).json({ error: "Нельзя выдать мут привязанному модератору" });
    const expiresAt = new Date(Date.now() + duration * 60000).toISOString();
    await supabaseRequest("mutes", `?on_conflict=${field}`, {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ [field]: targetId, reason, expires_at: expiresAt })
    });
    res.status(201).json({ ok: true, [field]: targetId, expires_at: expiresAt });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось выдать мут" });
  }
});

// Снять мут
app.delete("/api/mutes/:vk_id", checkModeratorPassword, async (req, res) => {
  try {
    if (!/^\d+$/.test(req.params.vk_id)) return res.status(400).json({ error: "Некорректный ID" });
    const field = req.query.platform === "telegram" ? "telegram_id" : "vk_id";
    await supabaseRequest("mutes", `?${field}=eq.${req.params.vk_id}`, { method: "DELETE" });
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось снять мут" });
  }
});

// Публикация объявления в VK
app.post("/api/announce", async (req, res) => {
  try {
    if (
      !SITE_ANNOUNCE_PASSWORD ||
      req.headers["x-news-password"] !== SITE_ANNOUNCE_PASSWORD
    ) {
      return res.status(401).json({
        error: "Публикация доступна только модераторам 9–10 ранга. Введи отдельный пароль публикации."
      });
    }

    const { message, platform = "vk" } = req.body;
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Введите текст объявления" });
    }

    if (platform === "telegram") {
      if (!TELEGRAM_CHAT_ID) {
        return res.status(503).json({ error: "Telegram-группа ещё не настроена на сервере" });
      }
      const result = await sendTelegramMessage(TELEGRAM_CHAT_ID, message.trim());
      return res.json({ ok: true, platform: "telegram", message_id: result.result?.message_id });
    }

    if (platform !== "vk") {
      return res.status(400).json({ error: "Неизвестная платформа публикации" });
    }

    const result = await sendVkMessage(2000000001, message.trim());
    if (result.error) {
      console.error("VK error:", result.error);
      return res.status(502).json({ error: "VK не принял объявление" });
    }

    res.json({ ok: true, platform: "vk", result: result.response });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Ошибка публикации объявления" });
  }
});

// Callback API VK
app.post("/vk/callback", async (req, res) => {
  const body = req.body || {};
  console.log("VK callback received:", body.type || "unknown");

  if (body.type === "confirmation") {
    return res.send(VK_CONFIRMATION_CODE || "");
  }

  if (body.type === "message_new") {
    try {
      const message = body.object?.message || body.object || {};
      const text = (message.text || "").trim();
      const senderId = Number(message.from_id);
      const peerId = Number(message.peer_id);
      const conversationMessageId = Number(message.conversation_message_id);

      console.log("VK message_new:", {
        senderId,
        peerId,
        conversationMessageId
      });

      // Проверяем мут до обработки команд и обычных сообщений
      if (peerId === 2000000001 && senderId > 0) {
        const moderator = await supabaseRequest(
          "moderators",
          "?vk_id=eq." + senderId + "&select=id"
        );
        console.log("Mute check - moderator matches:", moderator.length);

        if (!moderator.length) {
          const activeMutes = await supabaseRequest(
            "mutes",
            "?vk_id=eq." + senderId +
              "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) +
              "&select=vk_id,expires_at"
          );
          console.log("Mute check - active mute matches:", activeMutes.length);

          if (activeMutes.length) {
            if (conversationMessageId > 0) {
              const deletion = await deleteVkMessage(peerId, conversationMessageId);
              console.log("VK delete response:", JSON.stringify(deletion));
            } else {
              console.error("VK delete skipped: conversation_message_id is missing", {
                peerId,
                senderId,
                messageKeys: Object.keys(message)
              });
            }
            return res.send("ok");
          }
        }
      } else {
        console.log("Mute check skipped: message is not from target conversation or sender ID is invalid", {
          peerId,
          senderId
        });
      }

      // Команда /unmute: снять мут по VK ID или нику.
      const unmuteCommand = text.match(/^\/unmute\s+(\S+)$/i);
      if (unmuteCommand && peerId === 2000000001 && senderId > 0) {
        const moderator = await supabaseRequest(
          "moderators",
          "?vk_id=eq." + senderId + "&select=id"
        );
        if (!moderator.length) {
          await sendVkMessage(peerId, "⛔ Команда /unmute доступна только привязанным модераторам.");
          return res.send("ok");
        }
        const targetInput = unmuteCommand[1].trim();
        const isVkId = /^[0-9]+$/.test(targetInput);
        const targets = await supabaseRequest(
          "family_members",
          (isVkId
            ? "?vk_id=eq." + encodeURIComponent(targetInput)
            : "?nickname=eq." + encodeURIComponent(targetInput)) + "&select=id,nickname,vk_id"
        );
        if (!targets.length) {
          await sendVkMessage(peerId, isVkId
            ? "Не нашёл участника с VK ID " + targetInput + " в составе семьи на сайте."
            : "Не нашёл участника с ником «" + targetInput + "» в составе семьи.");
          return res.send("ok");
        }
        if (targets.length > 1) {
          await sendVkMessage(peerId, "Нашёл несколько участников с таким значением. Укажи точный VK ID.");
          return res.send("ok");
        }
        const target = targets[0];
        const targetVkId = Number(target.vk_id);
        if (!Number.isSafeInteger(targetVkId) || targetVkId <= 0) {
          await sendVkMessage(peerId, "У участника «" + target.nickname + "» не указан корректный VK ID.");
          return res.send("ok");
        }
        await supabaseRequest("mutes", "?vk_id=eq." + targetVkId, { method: "DELETE" });
        await sendVkMessage(peerId, "🔊 Мут с «" + target.nickname + "» снят.");
        return res.send("ok");
      }

      // Команда /mute: доступна только привязанным модераторам.
      // Срок: число с суффиксом m (минуты) или h (часы).
      const moderationCommand = text.match(/^\/mute\s+(\d{1,5}(?:[mh])?)\s+(\S+)\s+(.+)$/i);
      if (moderationCommand && peerId === 2000000001 && senderId > 0) {
        const moderator = await supabaseRequest(
          "moderators",
          "?vk_id=eq." + senderId + "&select=id"
        );
        if (!moderator.length) {
          await sendVkMessage(peerId, "⛔ Команда /mute доступна только привязанным модераторам.");
          return res.send("ok");
        }

        const durationToken = moderationCommand[1].toLowerCase();
        const unitMatch = durationToken.match(/[mh]$/);
        if (!unitMatch) {
          await sendVkMessage(peerId, "Для мута обязательно указывай единицу времени: например /mute 15m Nick Причина или /mute 2h Nick Причина.");
          return res.send("ok");
        }
        const amount = Number(durationToken.replace(/[mh]$/, ""));
        const unit = unitMatch[0];
        const duration = amount * (unit === "h" ? 60 : 1);
        const targetInput = moderationCommand[2].trim();
        const reason = moderationCommand[3].trim().slice(0, 300);

        if (!Number.isSafeInteger(duration) || duration < 1 || duration > 43200) {
          await sendVkMessage(peerId, "Укажи срок от 1 минуты до 30 дней. Пример: /mute 1h Nick Причина");
          return res.send("ok");
        }

        // Цель можно указать точным ником из состава семьи или числовым VK ID.
        const isVkId = /^[0-9]+$/.test(targetInput);
        const targets = await supabaseRequest(
          "family_members",
          (isVkId
            ? "?vk_id=eq." + encodeURIComponent(targetInput)
            : "?nickname=eq." + encodeURIComponent(targetInput)) + "&select=id,nickname,vk_id"
        );
        if (!targets.length) {
          await sendVkMessage(peerId, isVkId
            ? "Не нашёл участника с VK ID " + targetInput + " в составе семьи на сайте."
            : "Не нашёл участника с ником «" + targetInput + "» в составе семьи.");
          return res.send("ok");
        }
        if (targets.length > 1) {
          await sendVkMessage(peerId, "Нашёл несколько участников с таким значением. Укажи точный VK ID участника.");
          return res.send("ok");
        }

        const target = targets[0];
        const targetVkId = Number(target.vk_id);
        const targetName = target.nickname || ("VK ID " + targetVkId);
        if (!Number.isSafeInteger(targetVkId) || targetVkId <= 0) {
          await sendVkMessage(peerId, "У участника «" + targetName + "» не указан корректный VK ID на сайте.");
          return res.send("ok");
        }
        const targetModerator = await supabaseRequest(
          "moderators",
          "?vk_id=eq." + targetVkId + "&select=id"
        );
        if (targetModerator.length) {
          await sendVkMessage(peerId, "⛔ Нельзя выдать мут привязанному модератору.");
          return res.send("ok");
        }

        const expiresAt = new Date(Date.now() + duration * 60 * 1000).toISOString();
        await supabaseRequest("mutes", "?on_conflict=vk_id", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=representation" },
          body: JSON.stringify({
            vk_id: targetVkId,
            reason,
            expires_at: expiresAt
          })
        });
        await sendVkMessage(peerId, "🔇 «" + targetName + "» получил мут на " + duration + " мин.\nПричина: " + reason);
        return res.send("ok");
      }

      // Команда привязки: привязка 1234abcd
      const match = text.match(/^привязка\s+([a-f0-9]{8})$/i);

      if (match && senderId > 0) {
        const code = match[1].toLowerCase();

        const requests = await supabaseRequest(
          "moderator_link_codes",
          `?code=eq.${encodeURIComponent(code)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&used_at=is.null&vk_id=is.null&select=code`
        );

        if (requests.length) {
          await supabaseRequest(
            "moderator_link_codes",
            `?code=eq.${encodeURIComponent(code)}&vk_id=is.null&used_at=is.null`,
            {
              method: "PATCH",
              body: JSON.stringify({
                vk_id: senderId
              })
            }
          );

          await sendVkMessage(
            message.peer_id,
            "Запрос на привязку получен! ♛ Администратор сайта должен подтвердить его."
          );
        } else {
          await sendVkMessage(
            message.peer_id,
            "Код не найден, уже использован или срок его действия истёк."
          );
        }
      } else {
        const normalizedText = text.toLowerCase().replace(/ё/g, "е").trim();
        const sopranchikMatch = normalizedText.match(/^сопранчик(?:[!,.?;:]?)(?:\s+(.*))?$/i);
        if (sopranchikMatch) {
          const request = (sopranchikMatch[1] || "").trim().replace(/[!?.,]+$/g, "").toLowerCase();
          const promotionMatch = text.match(/^сопранчик[!,.?;:]?\s+повысить\s+(.+?)\s+(\d{1,2})\s+(\S+)\s*$/i);
          if (request.startsWith("повысить")) {
            await sendVkMessage(peerId, "⛔ Повышение рангов через VK временно отключено.");
            return res.send("ok");
            if (peerId !== 2000000001) {
              await sendVkMessage(peerId, "⛔ Команда повышения доступна только в семейной беседе.");
              return res.send("ok");
            }
            if (!promotionMatch) {
              await sendVkMessage(peerId, "♛ Формат: сопранчик повысить ник 5 ПАРОЛЬ или сопранчик повысить @упоминание 5 ПАРОЛЬ. Пароль задаётся в Render: RANK_PROMOTION_PASSWORD.");
              return res.send("ok");
            }
            if (!process.env.RANK_PROMOTION_PASSWORD) {
              await sendVkMessage(peerId, "⛔ Выдача рангов отключена: администратор не настроил RANK_PROMOTION_PASSWORD в Render.");
              return res.send("ok");
            }
            if (promotionMatch[3] !== process.env.RANK_PROMOTION_PASSWORD) {
              await sendVkMessage(peerId, "⛔ Неверный пароль выдачи рангов.");
              return res.send("ok");
            }
            const callerModerators = await supabaseRequest(
              "moderators",
              "?vk_id=eq." + senderId + "&select=id"
            );
            if (!callerModerators.length) {
              await sendVkMessage(peerId, "⛔ Повышать ранг могут только привязанные модераторы.");
              return res.send("ok");
            }
            const targetSpecifier = promotionMatch[1].trim();
            const mentionMatch = targetSpecifier.match(/^\[id(\d+)\|[^\]]+\]$|^@(?:id)?(\d+)(?:\s*\([^)]*\))?$/i);
            const targetVkId = mentionMatch ? Number(mentionMatch[1] || mentionMatch[2]) : null;
            const newRank = Number(promotionMatch[2]);
            if ((mentionMatch && (!Number.isSafeInteger(targetVkId) || targetVkId <= 0)) || !Number.isInteger(newRank) || newRank < 1 || newRank > 10) {
              await sendVkMessage(peerId, "⛔ Проверь ник или @упоминание и укажи ранг от 1 до 10.");
              return res.send("ok");
            }
            const targets = await supabaseRequest(
              "family_members",
              (mentionMatch ? "?vk_id=eq." + targetVkId : "?nickname=eq." + encodeURIComponent(targetSpecifier)) + "&select=id,nickname,rank,vk_id"
            );
            if (!targets.length) {
              await sendVkMessage(peerId, "⛔ Участник не найден в составе семьи на сайте. Проверь точность ника или упоминания.");
              return res.send("ok");
            }
            if (targets.length > 1) {
              await sendVkMessage(peerId, "⛔ Найдено несколько участников с таким значением. Укажи точный ник или @упоминание.");
              return res.send("ok");
            }
            const target = targets[0];
            if (newRank <= Number(target.rank)) {
              await sendVkMessage(peerId, "⛔ Новый ранг должен быть выше текущего. Сейчас у участника ранг " + target.rank + ".");
              return res.send("ok");
            }
            await supabaseRequest(
              "family_members",
              "?id=eq." + target.id,
              {
                method: "PATCH",
                headers: { Prefer: "return=representation" },
                body: JSON.stringify({ rank: newRank })
              }
            );
            const targetLabel = target.vk_id ? "[id" + target.vk_id + "|" + target.nickname + "]" : target.nickname;
            await sendVkMessage(
              peerId,
              "♛ " + targetLabel + " повышен с " + target.rank + " на " + newRank + " ранг!\n✓ Ранг на сайте SOPRANO CONTROL обновлён."
            );
            return res.send("ok");
          } else if (request === "устав") {
            await sendVkMessage(message.peer_id, "🕴 ДОБРО ПОЖАЛОВАТЬ В SOPRANO MAFIA! 🕴\n\nТы оказался здесь не случайно. Семья Soprano — это не просто объединение игроков, а единое сообщество, в основе которого лежат уважение, верность, честность и взаимовыручка.\n\nЗдесь ценят не громкие слова, а поступки. Каждый участник — часть семьи, а значит, от его поведения зависит репутация всех нас.\n\n🥃 НАШИ ПРИНЦИПЫ\n🕴 Относись к каждому члену семьи с уважением — мы одна команда.\n🕴 Держи слово и отвечай за свои поступки.\n🕴 Не опускайся до дешёвых провокаций и бессмысленных конфликтов.\n🕴 Не используй имя семьи для решения личных разногласий.\n🕴 Не втягивай семью в чужие разборки и не оскорбляй близких других участников.\n🕴 Поддерживай братьев и сестёр, когда им нужна помощь.\n🕴 Вноси свой вклад в развитие семьи и укрепление её авторитета.\n\n⚠️ ПРАВИЛА СЕМЬИ\n✔️ Каждый участник обязан соблюдать установленные правила и требования.\n✔️ Объявления о покупке и продаже разрешены не чаще одного раза в 20 минут. Копии игровых рекламных сообщений (например, /vr продам...) запрещены.\n❌ Флуд, спам и реклама без разрешения запрещены.\n❌ Оскорбления и провокации недопустимы.\n❌ Злоупотребление ненормативной лексикой запрещено. Первое нарушение — предупреждение, три предупреждения — исключение из семьи.\n\n💎 ЧТО МЫ ПРЕДЛАГАЕМ\n🔵 Все семейные улучшения приобретены: x2 к заработку, увеличенный депозит и ускоренная оплата налогов.\n🔵 Семейное поместье — особняк №1533 в Las Venturas. Квесты, обмен семейных талонов и монет доступны возле поместья.\n🔵 Автопарк из редких и топовых лимитированных автомобилей.\n🔵 Много бизнесов со скидками: закусочные, магазины 24/7, АЗС, Ammu-Nation и другие. Полный список — на сайте семьи.\n🔵 Возможность вступить в семейную организацию La Cosa Nostra по желанию.\n🔵 Поддержка, помощь и общение в VK, Discord и Telegram.\n\n🤝 ЧТО МЫ ЖДЁМ ОТ ТЕБЯ\n🔴 Адекватности и уважительного отношения к окружающим.\n🔴 Соблюдения семейных правил и обязанностей.\n🔴 Активной игры и участия в жизни семьи.\n🔴 Ответственности за свои слова и действия.\n🔴 Желания развиваться вместе с Soprano.\n\n🖥 НАШИ РЕСУРСЫ\n🌐 Сайт семьи: https://mark12345678910111.github.io/hellotihsmysyte/\n💬 Сообщество VK: https://vk.ru/club244136566\n\nSOPRANO MAFIA — одна семья, единые принципы, общая репутация.\nСемья начинается с доверия. Её сила — в каждом из нас. 🕴");
          } else if (request === "состав") {
            const members = await supabaseRequest(
              "family_members",
              "?select=nickname,rank,vk_id&order=rank.asc,nickname.asc"
            );
            if (!members.length) {
              await sendVkMessage(message.peer_id, "♛ Состав семьи пока пуст.");
            } else {
              const lines = members.map(member => {
                const nickname = member.vk_id
                  ? "[id" + member.vk_id + "|" + member.nickname + "]"
                  : member.nickname;
                return nickname + " — Ранг " + member.rank;
              });
              const header = "♛ СОСТАВ СЕМЬИ ♛\nВсего участников: " + members.length + "\n\n";
              const chunks = [];
              let current = header;
              for (const line of lines) {
                const addition = line + "\n";
                if (current.length + addition.length > 3500 && current !== header) {
                  chunks.push(current.trimEnd());
                  current = "♛ СОСТАВ СЕМЬИ — ПРОДОЛЖЕНИЕ ♛\n\n";
                }
                current += addition;
              }
              if (current.trim()) chunks.push(current.trimEnd());
              for (const chunk of chunks) {
                await sendVkMessage(message.peer_id, chunk);
              }
            }
          } else if (request === "help" || request === "помощь" || request === "команды") {
            await sendVkMessage(
              message.peer_id,
              "♛ СОПРАНЧИК — СПРАВКА ♛\n\n" +
              "━━━━━━━━━━━━━━━━━━\n" +
              "🔇 МУТ\n" +
              "/mute 15m *ник или айди* Причина\n" +
              "Мут на 15 минут.\n\n" +
              "/mute 2h *ник или айди* Причина\n" +
              "Мут на 2 часа.\n\n" +
              "🔊 СНЯТИЕ МУТА\n" +
              "/unmute *ник или айди*\n" +
              "Снять мут с участника.\n\n" +
              "━━━━━━━━━━━━━━━━━━\n" +
              "♛ ПОВЫШЕНИЕ РАНГА\n" +
              "сопранчик повысить ник 5 или @упоминание 5\n" +
              "Повысить участника до указанного ранга (от 1 до 10).\n\n" +
              "━━━━━━━━━━━━━━━━━━\n" +
              "⏱ ФОРМАТ ВРЕМЕНИ\n" +
              "m — минуты, h — часы.\n" +
              "Максимальный срок — 30 дней.\n\n" +
              "Укажи вместо *ник или айди* точный ник участника или его VK ID.\n\n" +
              "━━━━━━━━━━━━━━━━━━\n" +
              "📜 УСТАВ СЕМЬИ\n" +
              "сопранчик устав\n" +
              "Показать правила, принципы и привилегии семьи.\n\n" +
              "━━━━━━━━━━━━━━━━━━\n" +
              "👥 СОСТАВ СЕМЬИ\n" +
              "сопранчик состав\n" +
              "Показать кликабельные ники участников и их ранги.\n\n" +
              "🔐 Команды доступны только привязанным модераторам."
            );
          } else {
            await sendVkMessage(message.peer_id, "Сопранчик на связи! ♛ Напиши «сопранчик help», чтобы увидеть команды.");
          }
        }
      }
    } catch (error) {
      console.error("VK callback error:", error);
    }
  }

  res.send("ok");
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`SOPRANO CONTROL запущен на порту ${PORT}`);
  configureTelegramWebhook();
});
