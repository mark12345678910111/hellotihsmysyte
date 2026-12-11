
const express = require("express");
const crypto = require("crypto");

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

// VK Callback API
app.post("/vk/callback", (req, res) => {
  const event = req.body;

  if (event.type === "confirmation") {
    return res.send(process.env.VK_CONFIRMATION_CODE || "");
  }

  if (event.type === "message_new") {
    const message = event.object?.message;
    const text = message?.text || "";

    console.log("Новое сообщение VK:", text);
  }

  res.send("ok");
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("SOPRANO CONTROL server started");
});
