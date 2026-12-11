
const express = require("express");

const app = express();
app.use(express.json({ limit: "10kb" }));

// Разрешаем запросы с сайта
app.use((req, res, next) => {
  const origin = "https://mark12345678910111.github.io";

  if (req.headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Announce-Password"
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
  MODERATOR_ADMIN_PASSWORD
} = process.env;

const SUPABASE_TABLE = "/rest/v1/moderators";

function checkModeratorPassword(req, res, next) {
  if (
    !MODERATOR_ADMIN_PASSWORD ||
    req.headers["x-announce-password"] !== MODERATOR_ADMIN_PASSWORD
  ) {
    return res.status(401).json({ error: "Неверный пароль администратора" });
  }
  next();
}

async function supabaseRequest(path, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase не настроен в переменных Render");
  }

  const response = await fetch(`${SUPABASE_URL}${SUPABASE_TABLE}${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      ...options.headers
    }
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Supabase: ${text}`);
  }

  return text ? JSON.parse(text) : null;
}

// Проверка сервера
app.get("/api/status", (req, res) => {
  res.json({ ok: true, message: "SOPRANO CONTROL работает" });
});

// Публичный список модераторов
app.get("/api/moderators", async (req, res) => {
  try {
    const data = await supabaseRequest(
      "?select=id,nickname,rank,created_at&order=rank.desc,nickname.asc"
    );
    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить модераторов" });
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
      return res.status(400).json({ error: "Проверь ник и ранг (9 или 10)" });
    }

    const data = await supabaseRequest("", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        nickname: nickname.trim(),
        rank: Number(rank)
      })
    });

    res.status(201).json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось добавить модератора" });
  }
});

// Изменение модератора
app.put("/api/moderators/:id", checkModeratorPassword, async (req, res) => {
  try {
    const id = req.params.id;
    const { nickname, rank } = req.body;

    if (!/^\d+$/.test(id)) {
      return res.status(400).json({ error: "Некорректный ID" });
    }

    if (
      typeof nickname !== "string" ||
      !nickname.trim() ||
      nickname.trim().length > 50 ||
      ![9, 10].includes(Number(rank))
    ) {
      return res.status(400).json({ error: "Проверь ник и ранг (9 или 10)" });
    }

    const data = await supabaseRequest(`?id=eq.${id}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        nickname: nickname.trim(),
        rank: Number(rank)
      })
    });

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось изменить модератора" });
  }
});

// Удаление модератора
app.delete("/api/moderators/:id", checkModeratorPassword, async (req, res) => {
  try {
    const id = req.params.id;

    if (!/^\d+$/.test(id)) {
      return res.status(400).json({ error: "Некорректный ID" });
    }

    const data = await supabaseRequest(`?id=eq.${id}`, {
      method: "DELETE",
      headers: { Prefer: "return=representation" }
    });

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось удалить модератора" });
  }
});

// Публикация объявления в VK
app.post("/api/announce", async (req, res) => {
  try {
    if (
      !SITE_ANNOUNCE_PASSWORD ||
      req.headers["x-announce-password"] !== SITE_ANNOUNCE_PASSWORD
    ) {
      return res.status(401).json({ error: "Неверный пароль публикации" });
    }

    const { message } = req.body;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Введите текст объявления" });
    }

    const params = new URLSearchParams({
      peer_id: "2000000001",
      message: message.trim(),
      random_id: String(Date.now()),
      access_token: VK_ACCESS_TOKEN || "",
      v: "5.199"
    });

    const response = await fetch(
      "https://api.vk.com/method/messages.send",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params
      }
    );

    const result = await response.json();

    if (result.error) {
      console.error("VK error:", result.error);
      return res.status(502).json({ error: "VK не принял объявление" });
    }

    res.json({ ok: true, result: result.response });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Ошибка публикации объявления" });
  }
});

// Callback API VK
app.post("/vk/callback", async (req, res) => {
  const body = req.body;

  if (body.type === "confirmation") {
    return res.send(VK_CONFIRMATION_CODE || "");
  }

  if (body.type === "message_new") {
    try {
      const message = body.object.message;
      const text = (message.text || "").toLowerCase();

      if (text.includes("бот")) {
        const params = new URLSearchParams({
          peer_id: String(message.peer_id),
          message: "SOPRANO CONTROL на связи! ♛",
          random_id: String(Date.now()),
          access_token: VK_ACCESS_TOKEN || "",
          v: "5.199"
        });

        await fetch("https://api.vk.com/method/messages.send", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params
        });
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
});
