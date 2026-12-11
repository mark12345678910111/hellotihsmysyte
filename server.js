
const express = require("express");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.get("/", (req, res) => {
  res.send("SOPRANO CONTROL ONLINE");
});

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    project: "SOPRANO CONTROL"
  });
});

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
