const jwt = require("jsonwebtoken");
const pool = require("../db");
const config = require("../config");

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Yêu cầu đăng nhập để tiếp tục",
      });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Token không hợp lệ",
      });
    }

    const payload = jwt.verify(token, config.jwtSecret, {
      algorithms: ["HS256"],
    });

    const result = await pool.query(
      `SELECT id, username, email, full_name, role, is_active
       FROM users
       WHERE id = $1`,
      [payload.sub]
    );

    const user = result.rows[0];
    if (!user || user.is_active !== true) {
      return res.status(401).json({
        success: false,
        message: "Tài khoản không khả dụng",
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError" ||
      error.name === "NotBeforeError"
    ) {
      return res.status(401).json({
        success: false,
        message: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn",
      });
    }

    console.error("[AUTH] Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Bạn không có quyền thực hiện thao tác này",
      });
    }
    next();
  };
}

module.exports = {
  authenticate,
  requireRole,
};
