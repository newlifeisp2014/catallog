// لازم أول سطر حتى db.js يقرأ إعدادات ملف .env
require('dotenv').config();
const express = require('express');
const path = require('path');
const pool = require('./db');

const authRoutes = require('./routes/auth');
const gamesRoutes = require('./routes/games');
const ordersRouter = require('./routes/orders');
const statsRouter = require('./routes/stats');
const customersRouter = require('./routes/customers');

const app = express();
const PORT = process.env.PORT || 3000;

// Security Headers Middleware
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
        'Content-Security-Policy',
        [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
            "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:",
            "img-src 'self' data: https: blob:",
            "media-src 'self' https: data: blob:",
            "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
            "connect-src 'self' https:",
            "object-src 'none'",
            "base-uri 'self'",
            "frame-ancestors 'self'"
        ].join('; ')
    );
    next();
});

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use('/.well-known', express.static(path.join(__dirname, 'public', '.well-known')));
app.use(express.static(path.join(__dirname, 'public')));

// Seed default games if database is empty and never seeded before
async function initDB() {
    try {
        await pool.ready;

        // مرة واحدة فقط: نثبت علامة "معربة" على الألعاب التي كانت تنكشف من الاسم،
        // وبعدها قرار الأدمن هو الذي يمشي
        const arCheck = await pool.query("SELECT 1 FROM system_settings WHERE key = 'arabic_flags_migrated'");
        if (arCheck.rows.length === 0) {
            const all = await pool.query('SELECT id, name, name_ar, description, notes FROM games WHERE is_arabic IS NOT TRUE');
            const ids = all.rows
                .filter(g => gamesRoutes.detectArabicGame(g.name, g.name_ar, g.description, g.notes))
                .map(g => g.id);
            await pool.query('UPDATE games SET is_arabic = true WHERE id = ANY($1)', [ids]);
            await pool.query("INSERT INTO system_settings (key, value) VALUES ('arabic_flags_migrated', 'true') ON CONFLICT (key) DO NOTHING");
        }

        const seedCheck = await pool.query("SELECT value FROM system_settings WHERE key = 'default_games_seeded'");
        if (seedCheck.rows.length === 0) {
            const gamesCount = await pool.query('SELECT COUNT(*) FROM games');
            if (parseInt(gamesCount.rows[0].count) === 0) {
                const defaultGames = [
                    { id: "ps4_001", name: "Grand Theft Auto V", nameAr: "قراند 5", price: 15000, size: "50 GB", category: "Action", image: "https://upload.wikimedia.org/wikipedia/en/a/a5/Grand_Theft_Auto_V.png", hardDrive: "1" },
                    { id: "ps4_002", name: "EA Sports FC 24", nameAr: "فيفا 24", price: 12000, size: "45 GB", category: "Sports", image: "https://upload.wikimedia.org/wikipedia/en/3/3f/EA_Sports_FC_24_cover.jpg", hardDrive: "1" },
                    { id: "ps4_003", name: "Call of Duty: Modern Warfare", nameAr: "كول اوف ديوتي", price: 18000, size: "80 GB", category: "Shooter", image: "https://upload.wikimedia.org/wikipedia/en/1/1f/Call_of_Duty_Modern_Warfare_%282019%29_cover.png", hardDrive: "2" },
                    { id: "ps4_004", name: "Marvel's Spider-Man", nameAr: "سبايدر مان", price: 14000, size: "45 GB", category: "Action", image: "https://upload.wikimedia.org/wikipedia/en/e/e1/Spider-Man_PS4_cover.jpg", hardDrive: "2" },
                    { id: "ps4_005", name: "God of War", nameAr: "جود اوف وور", price: 16000, size: "35 GB", category: "Action", image: "https://upload.wikimedia.org/wikipedia/en/a/a7/God_of_War_4_cover.jpg", hardDrive: "3" },
                    { id: "ps4_006", name: "Red Dead Redemption 2", nameAr: "ريد ديد 2", price: 20000, size: "100 GB", category: "Adventure", image: "https://upload.wikimedia.org/wikipedia/en/4/44/Red_Dead_Redemption_II.jpg", hardDrive: "3" },
                    { id: "ps4_007", name: "The Last of Us Part II", nameAr: "ذي لاست اوف اس 2", price: 17000, size: "60 GB", category: "Action", image: "https://upload.wikimedia.org/wikipedia/en/4/4f/The_Last_of_Us_Part_II_cover.jpg", hardDrive: "4" },
                    { id: "ps4_008", name: "Horizon Zero Dawn", nameAr: "هورايزن", price: 13000, size: "40 GB", category: "Adventure", image: "https://upload.wikimedia.org/wikipedia/en/9/93/Horizon_Zero_Dawn.jpg", hardDrive: "4" },
                    { id: "ps4_009", name: "Uncharted 4", nameAr: "انشارتد 4", price: 14000, size: "50 GB", category: "Adventure", image: "https://upload.wikimedia.org/wikipedia/en/1/1a/Uncharted_4_box_artwork.jpg", hardDrive: "5" },
                    { id: "ps4_010", name: "Bloodborne", nameAr: "بلادبورن", price: 15000, size: "30 GB", category: "RPG", image: "https://upload.wikimedia.org/wikipedia/en/6/68/Bloodborne_Cover_Wallpaper.jpg", hardDrive: "5" },
                    { id: "ps4_011", name: "Mortal Kombat 11", nameAr: "مورتال كومبات 11", price: 11000, size: "40 GB", category: "Fighting", image: "https://upload.wikimedia.org/wikipedia/en/2/21/Mortal_Kombat_11_cover_art.png", hardDrive: "6" },
                    { id: "ps4_012", name: "NBA 2K24", nameAr: "ان بي ايه 2K24", price: 10000, size: "80 GB", category: "Sports", image: "https://upload.wikimedia.org/wikipedia/en/6/6a/NBA_2K24_cover_art.jpg", hardDrive: "6" },
                    { id: "ps4_013", name: "It Takes Two", nameAr: "ات تيكس تو", price: 16000, size: "45 GB", category: "CoOp", image: "https://upload.wikimedia.org/wikipedia/en/a/aa/It_Takes_Two_cover_art.png", hardDrive: "7" },
                    { id: "ps4_014", name: "A Way Out", nameAr: "اي واي أوت", price: 14000, size: "25 GB", category: "CoOp", image: "https://upload.wikimedia.org/wikipedia/en/a/a3/A_Way_Out_cover_art.png", hardDrive: "7" }
                ];

                for (const game of defaultGames) {
                    await pool.query(
                        'INSERT INTO games (id, name, name_ar, price, size, category, image, hard_drive, is_new) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false) ON CONFLICT (id) DO NOTHING',
                        [game.id, game.name, game.nameAr, game.price, game.size, game.category, game.image, game.hardDrive]
                    );
                }
            }
            await pool.query("INSERT INTO system_settings (key, value) VALUES ('default_games_seeded', 'true') ON CONFLICT (key) DO NOTHING");
            console.log('Default games initial seeding completed');
        }
    } catch (error) {
        console.error('Database seeding error:', error);
    }
}

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/games', gamesRoutes);
app.use('/api/orders', ordersRouter);
app.use('/api/stats', statsRouter);
app.use('/api/customers', customersRouter);

// Main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'حدث خطأ في الخادم!' });
});

// Start server
app.listen(PORT, async () => {
    await initDB();
    console.log(`PS4 Catalog Server running on port ${PORT}`);
});
