const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const pool = require("../db");
const config = require("../config");
const { authenticate } = require("../middleware/auth");

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Quá nhiều lần thử đăng nhập. Vui lòng thử lại sau.",
  },
});

router.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      !username.trim() ||
      !password ||
      username.length > 50 ||
      password.length > 1024
    ) {
      return res.status(400).json({
        success: false,
        message: "Tên đăng nhập và mật khẩu không hợp lệ",
      });
    }

    const result = await pool.query(
      `SELECT id, username, email, full_name, password_hash, role, is_active
       FROM users
       WHERE username = $1`,
      [username.trim()]
    );

    const user = result.rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({
        success: false,
        message: "Sai tên đăng nhập hoặc mật khẩu",
      });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({
        success: false,
        message: "Sai tên đăng nhập hoặc mật khẩu",
      });
    }

    const token = jwt.sign({}, config.jwtSecret, {
      algorithm: "HS256",
      subject: String(user.id),
      expiresIn: config.jwtExpiresIn,
    });

    return res.json({
      success: true,
      access_token: token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me", authenticate, (req, res) => {
  return res.json({
    success: true,
    data: req.user,
  });
});

module.exports = router;
