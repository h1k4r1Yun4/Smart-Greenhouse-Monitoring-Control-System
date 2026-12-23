const express = require("express");
const { rateLimit } = require("express-rate-limit");
const ai = require("../services/ai");

const router = express.Router();

const aiChatLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Bạn gửi yêu cầu AI quá nhanh. Vui lòng thử lại sau ít phút.",
  },
});

router.get("/status", (req, res) => {
  return res.json({
    success: true,
    data: ai.status(),
  });
});

router.post("/chat", aiChatLimiter, async (req, res, next) => {
  try {
    const data = await ai.chat(req.body || {});
    return res.json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
