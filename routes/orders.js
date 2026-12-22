const express = require('express');
const https = require('https');
const pool = require('../db');
const verifyToken = require('../middleware/auth');
const { isAdminRequest } = verifyToken;
const {
    clientIp, createLimiter, toLatinDigits, normalizePhone, cleanText,
    parseSizeToGB, gameKey, bundleDiscount, newOrderId
} = require('../lib/helpers');
const router = express.Router();

// ─── Helper: Load Store & Telegram Settings from DB ───
async function getStoreSettings() {
    const defaults = {
        telegram_bot_token: process.env.TELEGRAM_BOT_TOKEN || '',
        telegram_chat_id: process.env.TELEGRAM_CHAT_ID || '',
        bundle_enabled: 'true',
        bundle_every_n: '6', // مثلاً: كل 6 ألعاب السادسة مجاناً (أقلها سعراً)
        promo_code: '',
        promo_discount: '0'
    };
    try {
        const res = await pool.query('SELECT key, value FROM system_settings');
        for (const row of res.rows) {
            if (row.key in defaults && row.value !== null) {
                defaults[row.key] = row.value;
            }
        }
    } catch (e) {
        console.warn('getStoreSettings warning:', e.message);
    }
    return defaults;
}

// ─── Helper: Send Telegram Message ───
function sendTelegramMessage(botToken, chatId, text) {
    return new Promise((resolve) => {
        if (!botToken || !chatId) return resolve({ ok: false, error: 'Missing token or chat_id' });

        const payload = JSON.stringify({
            chat_id: chatId.trim(),
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true
        });

        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${botToken.trim()}/sendMessage`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
            },
            timeout: 10000
        }, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch {
                    resolve({ ok: false });
                }
            });
        });

        req.on('error', (err) => resolve({ ok: false, error: err.message }));
        req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'Timeout' }); });
        req.write(payload);
        req.end();
    });
}

function escapeTelegramHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

async function sendTelegramOrderAlert(order, eventType = 'new') {
    try {
        const settings = await getStoreSettings();
        const botToken = settings.telegram_bot_token;
        const chatId = settings.telegram_chat_id;
        if (!botToken || !chatId) return;

        // Group games by Hard Drive for easy installation
        const byDrive = {};
        let totalGB = 0;
        (order.games || []).forEach(g => {
            const hd = g.hardDrive || g.hard_drive || '1';
            if (!byDrive[hd]) byDrive[hd] = [];
            byDrive[hd].push(g);
            totalGB += parseSizeToGB(g.size);
        });

        const sortedDrives = Object.keys(byDrive).sort((a, b) => Number(a) - Number(b));
        const gamesFormatted = sortedDrives.map(hd => {
            const list = byDrive[hd].map(g => `   • ${escapeTelegramHtml(g.name_ar || g.nameAr || g.name)} (${escapeTelegramHtml(g.size || '—')})`).join('\n');
            return `💿 <b>هارد ${escapeTelegramHtml(hd)}:</b>\n${list}`;
        }).join('\n\n');

        const header = eventType === 'new'
            ? `🔔 <b>طلب جديد في متجر NewLife!</b>`
            : `✏️ <b>تعديل طلب من الزبون (#${escapeTelegramHtml(order.orderId)})</b>`;

        const finalPrice = Math.max(0, (parseFloat(order.totalPrice) || 0) - (parseFloat(order.discount) || 0));
        let cleanPhone = String(order.customerPhone || '').replace(/[^0-9]/g, '');
        if (cleanPhone.startsWith('07')) cleanPhone = '964' + cleanPhone.slice(1);

        const msg = `${header}\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `🧾 <b>رقم الطلب:</b> <code>#${escapeTelegramHtml(order.orderId)}</code>\n` +
            `👤 <b>الزبون:</b> ${escapeTelegramHtml(order.customerName)}\n` +
            `📱 <b>الهاتف:</b> <code>${escapeTelegramHtml(order.customerPhone)}</code>\n` +
            (order.notes ? `📝 <b>ملاحظات:</b> ${escapeTelegramHtml(order.notes)}\n` : '') +
            `━━━━━━━━━━━━━━━━━━\n` +
            `🎮 <b>الألعاب المطلوبة (${(order.games || []).length}):</b>\n\n${gamesFormatted}\n\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `💾 <b>إجمالي الحجم:</b> ${totalGB > 0 ? totalGB.toFixed(1) + ' GB' : 'غير محدد'}\n` +
            (order.discount > 0 ? `🎁 <b>الخصم:</b> ${Number(order.discount).toLocaleString()} د.ع\n` : '') +
            `💰 <b>المبلغ النهائي:</b> <b>${finalPrice.toLocaleString()} دينار</b>\n\n` +
            `💬 <a href="https://wa.me/${cleanPhone}">فتح محادثة واتساب مع الزبون</a>`;

        await sendTelegramMessage(botToken, chatId, msg);
    } catch (e) {
        console.warn('Telegram alert error:', e.message);
    }
}

// ─── Helper: جلب الألعاب وأسعارها من قاعدة البيانات فقط ───
// الألعاب الموجودة أصلاً بالطلب (keep) تبقى بسعرها وقت الطلب حتى لو انحذفت أو انخفت لاحقاً
async function resolveGames(client, rawGames, keep = []) {
    const list = rawGames.slice(0, 500).filter(g => g && typeof g === 'object');
    const ids = list.map(g => g.id).filter(id => typeof id === 'string' && id);
    const dbRes = await client.query(
        'SELECT id, name, name_ar, price, size, hard_drive, image, available FROM games WHERE id = ANY($1)',
        [ids]
    );
    const dbMap = new Map(dbRes.rows.map(r => [r.id, r]));
    const keepMap = new Map(keep.map(g => [gameKey(g), g]));
    const seen = new Set();
    const games = [];
    const rejected = [];

    for (const item of list) {
        const key = gameKey(item);
        if (seen.has(key)) continue;
        seen.add(key);

        const db = dbMap.get(item.id);
        if (keepMap.has(key)) {
            games.push(keepMap.get(key));
        } else if (db && db.available !== false) {
            games.push({
                id: db.id,
                name: db.name,
                name_ar: db.name_ar || db.name,
                nameAr: db.name_ar || db.name,
                price: parseFloat(db.price) || 0,
                size: db.size || '',
                hardDrive: db.hard_drive || '1',
                image: db.image || ''
            });
        } else {
            rejected.push(key);
        }
    }
    return { games, rejected };
}

// ─── Public Store Offer & Bundle Config ───
router.get('/settings/public', async (req, res) => {
    try {
        const s = await getStoreSettings();
        res.json({
            bundleEnabled: s.bundle_enabled === 'true',
            bundleEveryN: parseInt(s.bundle_every_n) || 6,
            hasPromoCode: Boolean(s.promo_code && s.promo_code.trim() !== '')
        });
    } catch (e) {
        res.json({ bundleEnabled: true, bundleEveryN: 6, hasPromoCode: false });
    }
});

// ─── Verify Promo Code (Public) ───
const promoLimit = createLimiter(20, 10 * 60 * 1000);
router.post('/settings/verify-promo', async (req, res) => {
    try {
        const ip = clientIp(req);
        if (promoLimit.blocked(ip)) return res.status(429).json({ valid: false, message: 'محاولات كثيرة، حاول بعد قليل' });
        const code = String((req.body || {}).code || '');
        if (!code) return res.status(400).json({ valid: false, message: 'يرجى إدخال كود الخصم' });
        const s = await getStoreSettings();
        if (s.promo_code && s.promo_code.trim().toLowerCase() === code.trim().toLowerCase()) {
            const discount = parseInt(s.promo_discount) || 0;
            return res.json({ valid: true, discount, code: s.promo_code.trim() });
        }
        promoLimit.hit(ip);
        return res.status(400).json({ valid: false, message: 'كود الخصم غير صالح أو منتهي الصلاحية' });
    } catch (e) {
        res.status(500).json({ valid: false, message: 'خطأ في التحقق من الكود' });
    }
});

// ─── Admin Store & Telegram Settings ───
router.get('/settings/config', verifyToken, async (req, res) => {
    try {
        const s = await getStoreSettings();
        res.json(s);
    } catch (e) {
        res.status(500).json({ error: 'Failed to load settings' });
    }
});

router.post('/settings/config', verifyToken, async (req, res) => {
    try {
        const allowedKeys = [
            'telegram_bot_token',
            'telegram_chat_id',
            'bundle_enabled',
            'bundle_every_n',
            'promo_code',
            'promo_discount'
        ];
        for (const key of allowedKeys) {
            if (req.body[key] !== undefined) {
                await pool.query(
                    `INSERT INTO system_settings (key, value) VALUES ($1, $2)
                     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
                    [key, String(req.body[key]).trim()]
                );
            }
        }
        res.json({ success: true, message: 'تم حفظ الإعدادات بنجاح' });
    } catch (e) {
        console.error('Save settings error:', e);
        res.status(500).json({ error: 'فشل حفظ الإعدادات' });
    }
});

router.post('/settings/test-telegram', verifyToken, async (req, res) => {
    try {
        const { telegram_bot_token, telegram_chat_id, botToken, chatId: altChatId } = req.body;
        const s = await getStoreSettings();
        const rawToken = telegram_bot_token !== undefined ? telegram_bot_token : botToken;
        const rawChatId = telegram_chat_id !== undefined ? telegram_chat_id : altChatId;
        const token = rawToken !== undefined ? rawToken : s.telegram_bot_token;
        const chatId = rawChatId !== undefined ? rawChatId : s.telegram_chat_id;

        if (!token || !chatId) {
            return res.status(400).json({ error: 'يرجى إدخال Bot Token و Chat ID أولاً' });
        }

        const result = await sendTelegramMessage(
            token,
            chatId,
            `✅ <b>تجربة إشعار ناجحة من متجر NewLife!</b>\nسيتم إرسال كافة الطلبات الجديدة وتعديلات الزبائن إلى هذا الحساب فوراً 🎮🔥`
        );

        if (result && result.ok) {
            return res.json({ success: true, message: 'تم إرسال الرسالة التجريبية إلى التلكرام بنجاح!' });
        }
        return res.status(400).json({ error: 'فشل الإرسال: تأكد من صحة التوكن والـ Chat ID وأنك ضغطت Start في البوت' });
    } catch (e) {
        res.status(500).json({ error: 'حدث خطأ أثناء الاتصال بالتلكرام' });
    }
});

// ─── أدوات الطلبات ───
const lookupLimit = createLimiter(120, 10 * 60 * 1000);  // بحث عن طلبات / IP
const guessLimit  = createLimiter(40, 15 * 60 * 1000);   // أرقام طلبات غلط / هاتف
const createLimit = createLimiter(60, 10 * 60 * 1000);   // طلبات جديدة / IP
const STATUSES = ['pending', 'confirmed', 'delivered', 'cancelled'];

// آخر 10 أرقام من الهاتف مهما كانت الصيغة القديمة (07 / +964 / أرقام عربية)
const PHONE_TAIL_SQL = `right(regexp_replace(translate(customer_phone, '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g'), 10)`;

const parseJson = v => (typeof v === 'string' ? JSON.parse(v) : v) || [];

function mapOrder(row) {
    return {
        orderId: row.order_id,
        customerName: row.customer_name,
        customerPhone: row.customer_phone,
        customerAddress: row.customer_address || '',
        notes: row.notes,
        games: parseJson(row.games),
        totalPrice: parseFloat(row.total_price),
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedGames: row.completed_games || [],
        cancelledGames: row.cancelled_games || [],
        adminNotes: row.admin_notes || '',
        discount: row.discount || 0,
        verified: true
    };
}

// نسخة بدون معلومات شخصية: لمن يعرف رقم الهاتف فقط
function maskOrder(o) {
    return {
        ...o,
        orderId: '',
        customerName: '',
        customerPhone: '',
        customerAddress: '',
        notes: '',
        adminNotes: '',
        verified: false
    };
}

// عدد ألعاب العرض المطبق على الطلب. الطلبات القديمة ما بيها هذا الحقل فنستنتجه
function orderBundleN(row, activeGames, settings) {
    if (row.bundle_every_n !== null && row.bundle_every_n !== undefined) return row.bundle_every_n;
    const n = settings.bundle_enabled === 'true' ? (parseInt(settings.bundle_every_n) || 0) : 0;
    return bundleDiscount(activeGames, n) <= (row.discount || 0) ? n : 0;
}

const activeOf = (games, cancelled) => {
    const ids = new Set(cancelled.map(c => c.id));
    return games.filter(g => !ids.has(gameKey(g)));
};

// Get orders: الأدمن يشوف الكل، والزبون يبحث برقم هاتفه
router.get('/', async (req, res) => {
    try {
        const phoneQuery = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';

        if (!phoneQuery) {
            if (!isAdminRequest(req)) return res.status(401).json({ error: 'يرجى تسجيل دخول المشرف' });
            const all = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
            return res.json({ data: all.rows.map(mapOrder) });
        }

        const ip = clientIp(req);
        if (lookupLimit.blocked(ip)) return res.status(429).json({ error: 'محاولات كثيرة، حاول بعد قليل' });
        lookupLimit.hit(ip);

        const phone = normalizePhone(phoneQuery);
        if (!phone) return res.json({ data: [] });

        const result = await pool.query(
            `SELECT * FROM orders WHERE ${PHONE_TAIL_SQL} = $1 ORDER BY created_at DESC`,
            [phone.slice(1)]
        );
        const orders = result.rows.map(mapOrder);
        if (isAdminRequest(req)) return res.json({ data: orders });

        // أرقام الطلبات التي يعرفها جهاز الزبون هي إثبات الملكية
        const known = [...new Set(String(req.headers['x-order-ids'] || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 30);
        const mine = new Set(guessLimit.blocked(phone) ? [] : known);
        const wrong = known.filter(id => !orders.some(o => o.orderId === id)).length;
        if (wrong) guessLimit.hit(phone, wrong);

        res.json({ data: orders.map(o => mine.has(o.orderId) ? { ...o, adminNotes: '' } : maskOrder(o)) });
    } catch (error) {
        console.error('Error fetching orders:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// Get orders statistics (Admin)
router.get('/stats/overview', verifyToken, async (req, res) => {
    try {
        const r = (await pool.query(`
            SELECT COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE status = 'pending') AS pending,
                   COUNT(*) FILTER (WHERE status = 'confirmed') AS confirmed,
                   COUNT(*) FILTER (WHERE status = 'delivered') AS delivered,
                   COALESCE(SUM(GREATEST(total_price - COALESCE(discount, 0), 0)) FILTER (WHERE status != 'cancelled'), 0) AS revenue
            FROM orders`)).rows[0];
        res.json({
            total: parseInt(r.total),
            pending: parseInt(r.pending),
            confirmed: parseInt(r.confirmed),
            delivered: parseInt(r.delivered),
            revenue: parseFloat(r.revenue)
        });
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// Get single order (Admin)
router.get('/:id', verifyToken, async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM orders WHERE order_id = $1', [req.params.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Order not found' });
        res.json(mapOrder(result.rows[0]));
    } catch (error) {
        console.error('Error fetching order:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// Create new order (Customer)
router.post('/', async (req, res) => {
    try {
        const body = req.body || {};
        const { games } = body;
        const cleanName = cleanText(body.customer_name, 100);
        const notes = cleanText(body.notes, 500);
        const address = cleanText(body.customer_address, 300);
        const promo = String(body.promo_code || '').trim().toLowerCase();

        if (!cleanName || !Array.isArray(games) || games.length === 0) {
            return res.status(400).json({ error: 'يرجى إدخال الاسم ورقم الهاتف واختيار لعبة واحدة على الأقل' });
        }
        const cleanPhone = normalizePhone(body.customer_phone);
        if (!cleanPhone) {
            return res.status(400).json({ error: 'رقم الهاتف غير صحيح، اكتبه بهذا الشكل: 07xxxxxxxxx' });
        }

        const ip = clientIp(req);
        if (createLimit.blocked(ip)) return res.status(429).json({ error: 'طلبات كثيرة، حاول بعد قليل' });

        const settings = await getStoreSettings();
        const client = await pool.connect();

        try {
            await client.query('BEGIN');

            const { games: validatedGames, rejected } = await resolveGames(client, games);
            if (rejected.length > 0) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    code: 'CATALOG_CHANGED',
                    error: 'بعض الألعاب بالسلة ما عادت متوفرة، حدّثنا السلة. راجعها وأرسل الطلب مرة ثانية'
                });
            }
            const subtotalPrice = validatedGames.reduce((sum, g) => sum + g.price, 0);

            // إذا الزبون شاف سعر قديم نوقف الطلب بدل ما ينحسب عليه سعر ثاني
            if (body.total_price !== undefined && Math.abs(Number(body.total_price) - subtotalPrice) > 0.5) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    code: 'CATALOG_CHANGED',
                    error: 'أسعار بعض الألعاب تغيرت، حدّثنا السلة. راجع المجموع وأرسل الطلب مرة ثانية'
                });
            }

            const bundleN = settings.bundle_enabled === 'true' ? (parseInt(settings.bundle_every_n) || 0) : 0;
            const bundle = bundleDiscount(validatedGames, bundleN);
            const promoDiscount = promo && settings.promo_code && promo === settings.promo_code.trim().toLowerCase()
                ? Math.max(0, parseInt(settings.promo_discount) || 0)
                : 0;
            const totalDiscount = Math.round(Math.min(subtotalPrice, bundle + promoDiscount));

            await client.query(
                'INSERT INTO customers (phone, name) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name',
                [cleanPhone, cleanName]
            );

            // رقم عشوائي، وإذا صادف متكرر نجرب غيره
            let orderId = null;
            for (let i = 0; i < 6 && !orderId; i++) {
                const candidate = newOrderId();
                const ins = await client.query(
                    `INSERT INTO orders (order_id, customer_name, customer_phone, customer_address, notes, games, total_price, discount, bundle_every_n, status, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', NOW())
                     ON CONFLICT (order_id) DO NOTHING`,
                    [candidate, cleanName, cleanPhone, address, notes, JSON.stringify(validatedGames), subtotalPrice, totalDiscount, bundleN]
                );
                if (ins.rowCount === 1) orderId = candidate;
            }
            if (!orderId) throw new Error('Could not allocate order id');

            await client.query('COMMIT');
            createLimit.hit(ip);

            sendTelegramOrderAlert({
                orderId, customerName: cleanName, customerPhone: cleanPhone, notes,
                games: validatedGames, totalPrice: subtotalPrice, discount: totalDiscount
            }, 'new');

            res.json({
                success: true,
                order_id: orderId,
                total_price: subtotalPrice,
                discount: totalDiscount,
                final_price: Math.max(0, subtotalPrice - totalDiscount),
                message: 'Order created successfully'
            });
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('Error creating order:', error);
        res.status(500).json({ error: 'حدث خطأ في السيرفر، حاول مرة ثانية' });
    }
});

// إلغاء/إرجاع لعبة داخل الطلب مع تعديل المبلغ.
// deducted = المبلغ الذي انخصم فعلاً، حتى التراجع يرجّع نفس المبلغ (الطلبات القديمة ما انخصم منها شي)
function applyCancelledGames(row, incoming, settings) {
    const games = parseJson(row.games);
    const before = row.cancelled_games || [];
    const byId = new Map(before.map(c => [c.id, c]));
    let total = parseFloat(row.total_price) || 0;
    const after = [];

    for (const item of incoming) {
        const id = item && item.id;
        if (after.some(c => c.id === id)) continue;
        if (byId.has(id)) { after.push(byId.get(id)); continue; }
        const game = games.find(g => gameKey(g) === id);
        if (!game) continue;
        const deducted = Math.min(total, parseFloat(game.price) || 0);
        total -= deducted;
        after.push({ id, reason: cleanText(item.reason, 200) || 'بدون سبب', deducted });
    }
    for (const c of before) {
        if (!after.some(a => a.id === c.id)) total += parseFloat(c.deducted) || 0;
    }

    // الألعاب الملغاة سابقاً بدون خصم تبقى محسوبة مثل ما كانت
    const counted = list => activeOf(games, list.filter(c => c.deducted !== undefined));
    const n = orderBundleN(row, counted(before), settings);
    const other = Math.max(0, (row.discount || 0) - bundleDiscount(counted(before), n));
    const discount = Math.round(Math.min(total, other + bundleDiscount(counted(after), n)));
    return { cancelled: after, total, discount, bundleN: n };
}

async function updateOrderLogic(id, updateData, res) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const found = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [id]);
        if (found.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Order not found' });
        }
        const row = found.rows[0];
        const set = {};
        const money = v => Math.max(0, Number(v) || 0);

        if (updateData.customerName !== undefined) set.customer_name = cleanText(updateData.customerName, 100) || row.customer_name;
        if (updateData.customerPhone !== undefined) {
            set.customer_phone = normalizePhone(updateData.customerPhone) || cleanText(updateData.customerPhone, 50) || row.customer_phone;
        }
        if (updateData.notes !== undefined) set.notes = cleanText(updateData.notes, 500);
        if (updateData.adminNotes !== undefined) set.admin_notes = cleanText(updateData.adminNotes, 1000);
        if (updateData.status !== undefined) {
            if (!STATUSES.includes(updateData.status)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'حالة الطلب غير صحيحة' });
            }
            set.status = updateData.status;
        }
        if (updateData.totalPrice !== undefined) set.total_price = money(updateData.totalPrice);
        if (updateData.discount !== undefined) {
            set.discount = Math.round(money(updateData.discount));
            // خصم يدوي جديد: العرض التلقائي ما يغيره بعدين
            if (set.discount !== (row.discount || 0)) set.bundle_every_n = 0;
        }
        if (Array.isArray(updateData.completedGames)) set.completed_games = JSON.stringify(updateData.completedGames);
        if (Array.isArray(updateData.cancelledGames)) {
            const r = applyCancelledGames(row, updateData.cancelledGames, await getStoreSettings());
            set.cancelled_games = JSON.stringify(r.cancelled);
            set.total_price = r.total;
            set.discount = r.discount;
            set.bundle_every_n = r.bundleN;
        }

        const cols = Object.keys(set);
        if (cols.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'No fields to update' });
        }
        const updated = await client.query(
            `UPDATE orders SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = NOW()
             WHERE order_id = $${cols.length + 1} RETURNING *`,
            [...cols.map(c => set[c]), id]
        );
        await client.query('COMMIT');
        res.json({ success: true, message: 'Order updated successfully', order: mapOrder(updated.rows[0]) });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error updating order:', error);
        res.status(500).json({ error: 'Database error' });
    } finally {
        client.release();
    }
}

// Update order (Admin protected)
router.put('/:id', verifyToken, async (req, res) => {
    await updateOrderLogic(req.params.id, req.body || {}, res);
});

// Update order status specifically (Admin protected)
router.put('/:id/status', verifyToken, async (req, res) => {
    await updateOrderLogic(req.params.id, { status: String((req.body || {}).status) }, res);
});

// يتأكد أن رقم الطلب والهاتف متطابقين، بدون كشف أيهما الغلط
async function findCustomerOrder(client, req, res) {
    const phone = normalizePhone((req.body || {}).phone);
    const ip = clientIp(req);
    if (!phone) { res.status(400).json({ error: 'رقم الهاتف غير صحيح' }); return null; }
    if (guessLimit.blocked(phone) || guessLimit.blocked(ip)) {
        res.status(429).json({ error: 'محاولات كثيرة، انتظر ربع ساعة وحاول مجدداً' });
        return null;
    }
    const r = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [req.params.id]);
    const row = r.rows[0];
    if (!row || toLatinDigits(row.customer_phone).replace(/\D/g, '').slice(-10) !== phone.slice(1)) {
        guessLimit.hit(phone);
        guessLimit.hit(ip);
        res.status(404).json({ error: 'رقم الطلب غير مطابق لرقم الهاتف' });
        return null;
    }
    return row;
}

// ─── تعديل ألعاب الطلب من قِبَل الزبون ───
router.put('/:id/customer-update', async (req, res) => {
    const client = await pool.connect();
    try {
        const { games } = req.body || {};
        if (!Array.isArray(games) || games.length === 0) {
            return res.status(400).json({ error: 'يجب أن يحتوي الطلب على لعبة واحدة على الأقل' });
        }

        await client.query('BEGIN');
        const row = await findCustomerOrder(client, req, res);
        if (!row) return await client.query('ROLLBACK');
        if (row.status !== 'pending') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'لا يمكن تعديل الطلب بعد تأكيده من قِبَل المتجر' });
        }

        const oldGames = parseJson(row.games);
        const { games: newGames, rejected } = await resolveGames(client, games, oldGames);
        if (rejected.length > 0 || newGames.length === 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'بعض الألعاب المختارة ما عادت متوفرة، احذفها وحاول مجدداً' });
        }

        const settings = await getStoreSettings();
        const oldCancelled = row.cancelled_games || [];
        const oldActive = activeOf(oldGames, oldCancelled);
        const cancelled = oldCancelled
            .filter(c => newGames.some(g => gameKey(g) === c.id))
            .map(c => ({ ...c, deducted: parseFloat((newGames.find(g => gameKey(g) === c.id) || {}).price) || 0 }));
        const active = activeOf(newGames, cancelled);
        const totalPrice = active.reduce((s, g) => s + (parseFloat(g.price) || 0), 0);

        // نحافظ على كود الخصم أو الخصم اليدوي، ونعيد حساب عرض الباقة فقط
        const n = orderBundleN(row, oldActive, settings);
        const other = Math.max(0, (row.discount || 0) - bundleDiscount(oldActive, n));
        const discount = Math.round(Math.min(totalPrice, other + bundleDiscount(active, n)));

        await client.query(
            `UPDATE orders SET games = $1, total_price = $2, discount = $3, cancelled_games = $4, bundle_every_n = $5, updated_at = NOW()
             WHERE order_id = $6`,
            [JSON.stringify(newGames), totalPrice, discount, JSON.stringify(cancelled), n, row.order_id]
        );
        await client.query('COMMIT');

        sendTelegramOrderAlert({
            orderId: row.order_id, customerName: row.customer_name, customerPhone: row.customer_phone,
            notes: row.notes || '', games: active, totalPrice, discount
        }, 'edit');

        res.json({ success: true, totalPrice, discount, message: 'تم تعديل طلبك بنجاح' });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error updating order by customer:', error);
        res.status(500).json({ error: 'حدث خطأ في السيرفر' });
    } finally {
        client.release();
    }
});

// Cancel order (Customer: phone + order number)
router.post('/:id/cancel', async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const row = await findCustomerOrder(client, req, res);
        if (!row) return await client.query('ROLLBACK');
        if (row.status !== 'pending') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'لا يمكن إلغاء الطلب بعد تأكيده' });
        }
        await client.query("UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1", [row.order_id]);
        await client.query('COMMIT');
        res.json({ success: true, message: 'تم إلغاء الطلب بنجاح' });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error cancelling order:', error);
        res.status(500).json({ error: 'Database error' });
    } finally {
        client.release();
    }
});

// Delete order (Admin only)
router.delete('/:id', verifyToken, async (req, res) => {
    try {
        await pool.query('DELETE FROM orders WHERE order_id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting order:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

module.exports = router;
