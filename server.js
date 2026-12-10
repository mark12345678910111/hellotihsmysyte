const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(__dirname));

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    project: "SOPRANO CONTROL"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("SOPRANO CONTROL server started");
});
