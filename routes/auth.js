const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { JWT_SECRET, clientIp, createLimiter } = require('../lib/helpers');

const router = express.Router();
const failed = createLimiter(10, 15 * 60 * 1000);

const sha = v => crypto.createHash('sha256').update(String(v ?? '')).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

router.post('/login', (req, res) => {
    const { username, password } = req.body || {};
    const adminUser = process.env.ADMIN_USERNAME || 'admin';
    const adminPass = process.env.ADMIN_PASSWORD;

    if (!adminPass || adminPass === 'admin') {
        return res.status(503).json({
            success: false,
            message: 'الدخول متوقف للأمان: اضبط ADMIN_PASSWORD بكلمة مرور قوية من Variables في Railway'
        });
    }

    const ip = clientIp(req);
    if (failed.blocked(ip)) {
        return res.status(429).json({ success: false, message: 'محاولات كثيرة، انتظر 15 دقيقة وحاول مجدداً' });
    }

    const userOk = same(username, adminUser);
    const passOk = same(password, adminPass);
    if (userOk && passOk) {
        failed.clear(ip);
        const token = jwt.sign({ username: adminUser, role: 'admin' }, JWT_SECRET, { expiresIn: '24h' });
        return res.json({ success: true, token });
    }

    failed.hit(ip);
    return res.status(401).json({ success: false, message: 'كلمة المرور أو اسم المستخدم غير صحيح' });
});

module.exports = router;
