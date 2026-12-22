// أدوات مشتركة: الأمان، أرقام الهواتف، الأحجام، حساب العروض
const crypto = require('crypto');

// إذا JWT_SECRET ناقص نولّد مفتاح عشوائي بدل مفتاح ثابت مكشوف بالكود
// (الأدمن يحتاج يسجل دخول من جديد بعد كل إعادة تشغيل إلى أن ينضبط المتغير)
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    console.warn('⚠️ JWT_SECRET غير مضبوط: تم استخدام مفتاح مؤقت. اضبطه من Variables في Railway.');
}

function clientIp(req) {
    return String(req.headers['x-real-ip'] || req.ip || 'unknown');
}

// محدد محاولات بسيط في الذاكرة
function createLimiter(max, windowMs) {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    }, 60000).unref();
    return {
        blocked(key) {
            const h = hits.get(key);
            return Boolean(h && h.reset > Date.now() && h.count >= max);
        },
        hit(key, n = 1) {
            const now = Date.now();
            const h = hits.get(key);
            if (!h || h.reset <= now) hits.set(key, { count: n, reset: now + windowMs });
            else h.count += n;
        },
        clear(key) { hits.delete(key); }
    };
}

function toLatinDigits(v) {
    return String(v ?? '')
        .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
        .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0);
}

// يرجع الرقم بصيغة 07xxxxxxxxx أو null إذا غير صالح
function normalizePhone(v) {
    let p = toLatinDigits(v).replace(/\D/g, '');
    if (p.startsWith('00964')) p = p.slice(5);
    else if (p.startsWith('964')) p = p.slice(3);
    if (p.startsWith('0')) p = p.slice(1);
    return /^7\d{9}$/.test(p) ? '0' + p : null;
}

function cleanText(v, max = 255) {
    return String(v ?? '').replace(/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function parseSizeToGB(v) {
    const s = toLatinDigits(v).toLowerCase().replace('٫', '.');
    const m = s.match(/\d+(\.\d+)?/);
    if (!m) return 0;
    const n = parseFloat(m[0]);
    if (/tb|تيرا|تيرة|\d\s*ت\s*$/.test(s)) return n * 1024;
    if (/mb|مي[جغكق]ا|\d\s*م\s*$/.test(s)) return n / 1024;
    return n;
}

const gameKey = g => g.id || g.name || g.nameAr || g.name_ar || '';

// كل N لعبة، الأرخص مجاناً
function bundleDiscount(games, everyN) {
    if (!(everyN >= 2)) return 0;
    const prices = games.map(g => parseFloat(g.price) || 0).sort((a, b) => a - b);
    return prices.slice(0, Math.floor(prices.length / everyN)).reduce((s, p) => s + p, 0);
}

const newOrderId = () => 'ORD-' + crypto.randomInt(10000000, 100000000);
const newGameId = () => 'ps4_' + crypto.randomBytes(6).toString('hex');

module.exports = {
    JWT_SECRET, clientIp, createLimiter, toLatinDigits, normalizePhone, cleanText,
    parseSizeToGB, gameKey, bundleDiscount, newOrderId, newGameId
};
