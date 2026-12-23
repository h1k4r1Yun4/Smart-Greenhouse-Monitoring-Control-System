const express = require("express");
const cors = require("cors");
const config = require("./config");
const { authenticate } = require("./middleware/auth");

const healthRoutes = require("./routes/health");
const authRoutes = require("./routes/auth");
const dashboardRoutes = require("./routes/dashboard");
const deviceRoutes = require("./routes/devices");
const sensorRoutes = require("./routes/sensors");
const alertRoutes = require("./routes/alerts");
const automationRoutes = require("./routes/automation");
const aiRoutes = require("./routes/ai");

const app = express();

app.use(cors({ origin: config.clientOrigin }));
app.use(express.json({ limit: "32kb" }));

// Public routes
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);

// Protected routes
app.use("/api/dashboard", authenticate, dashboardRoutes);
app.use("/api/sensors", authenticate, sensorRoutes);
app.use("/api/alerts", authenticate, alertRoutes);
app.use("/api/automation-rules", authenticate, automationRoutes);
app.use("/api/ai", authenticate, aiRoutes);
app.use("/api", authenticate, deviceRoutes);

// 404 handler
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// Error handler
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) {
    console.error("[HTTP] Unhandled error:", err.message);
  }
  return res.status(status).json({
    success: false,
    message:
      err.type === "entity.parse.failed"
        ? "Dữ liệu yêu cầu không hợp lệ"
        : err.message || "Internal server error",
  });
});

module.exports = app;
