const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../lib/helpers');

function isAdminRequest(req) {
    const token = String(req.headers['authorization'] || '').split(' ')[1];
    if (!token) return false;
    try {
        const user = jwt.verify(token, JWT_SECRET);
        if (user.role !== 'admin') return false;
        req.user = user;
        return true;
    } catch {
        return false;
    }
}

function verifyToken(req, res, next) {
    if (!isAdminRequest(req)) return res.status(401).json({ error: 'يرجى تسجيل دخول المشرف' });
    next();
}

module.exports = verifyToken;
module.exports.isAdminRequest = isAdminRequest;
