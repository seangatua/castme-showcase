// lib/requireAdmin.js
const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

function requireAdmin(req, res, next) {
  if (!ADMIN_API_KEY) {
    console.error("ADMIN_API_KEY is not set");
    return res.status(500).json({ error: "Admin config missing" });
  }
  const key = req.headers["x-admin-key"];
  if (!key || key !== ADMIN_API_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

module.exports = requireAdmin;
