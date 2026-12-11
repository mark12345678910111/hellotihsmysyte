
const express = require("express");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "10kb" }));

// Разрешаем запросы с нашего сайта
app.use((req, res, next) => {
  const origin = "https://mark12345678910111.github.io";

  if (req.headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Announce-Password");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  }

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.get("/", (req, res) => {
  res.send("SOPRANO CONTROL ONLINE");
});

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    project: "SOPRANO CONTROL"
  });
});

// Отправка объявления с сайта в семейную беседу
app.post("/api/announce", async (req, res) => {
  const password = req.headers["x-announce-password"] || "";
  const savedPassword = process.env.SITE_ANNOUNCE_PASSWORD || "";

  if (!savedPassword || !password) {
    return res.status(401).json({ error: "Нет доступа" });
  }

  const supplied = Buffer.from(password);
  const saved = Buffer.from(savedPassword);

  if (
    supplied.length !== saved.length ||
    !crypto.timingSafeEqual(supplied, saved)
  ) {
    return res.status(401).json({ error: "Неверный пароль" });
  }

  const message = req.body?.message;

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 3000
  ) {
    return res.status(400).json({
      error: "Текст пустой или слишком длинный"
    });
  }

  try {
    const params = new URLSearchParams({
      access_token: process.env.VK_ACCESS_TOKEN || "",
      peer_id: "2000000001",
      random_id: String(Date.now()),
      message: message.trim(),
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

    const result = await response.json();

    if (result.error) {
      console.error("Ошибка VK:", result.error);
      return res.status(502).json({
        error: "VK не смог отправить объявление"
      });
    }

    console.log("Объявление отправлено в беседу:", result.response);

    return res.json({ success: true });
  } catch (error) {
    console.error("Ошибка отправки объявления:", error);
    return res.status(500).json({
      error: "Ошибка сервера"
    });
  }
});

// Получение сообщений от VK
app.post("/vk/callback", async (req, res) => {
  const event = req.body;

  if (event.type === "confirmation") {
    return res.send(process.env.VK_CONFIRMATION_CODE || "");
  }

  res.send("ok");

  if (event.type === "message_new") {
    const message = event.object?.message;
    if (!message) return;

    const text = (message.text || "").trim().toLowerCase();

    console.log("Новое сообщение VK:", text);

    if (text.includes("бот")) {
      try {
        const params = new URLSearchParams({
          access_token: process.env.VK_ACCESS_TOKEN || "",
          peer_id: String(message.peer_id),
          random_id: "0",
          message: "SOPRANO CONTROL на связи! ♛",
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

        const result = await response.json();

        if (result.error) {
          console.error("Ошибка VK:", result.error);
        } else {
          console.log("Ответ отправлен!", result.response);
        }
      } catch (error) {
        console.error("Ошибка отправки:", error);
      }
    }
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("SOPRANO CONTROL server started");
});
