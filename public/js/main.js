/* ============================================================
   NewLife — main.js  (Customer-facing store)
   Cinema-grade Gaming Catalog UI with Hero Showcase & Live Counts
   ============================================================ */

// ── PWA ──────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .then(r => console.log('[SW] Registered', r.scope))
      .catch(e => console.warn('[SW] Failed:', e));
  });
}

// ── حماية: أي نص جاي من الزبون أو قاعدة البيانات ينعرض كنص وليس ككود ──
function esc(v) {
  return String(v ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}
// قيمة آمنة داخل onclick="fn(...)"
const jsArg = v => esc(JSON.stringify(String(v ?? '')));

// الحجم: إذا مكتوب رقم بس ينعرض وياه GB
function sizeText(v) {
  const s = String(v ?? '').trim();
  return /^[\d٠-٩]+([.٫][\d٠-٩]+)?$/.test(s) ? s + ' GB' : s;
}

// ── State ─────────────────────────────────────────────────────
let allGames          = [];
let cart              = JSON.parse(localStorage.getItem('nl_cart') || '[]');
let searchQuery       = '';
let activeCategory    = 'all';
let activePlatform    = 'all';
let currentSort       = 'newest';
let featuredGames     = [];
let currentHeroIndex  = 0;
let heroInterval      = null;
let currentRenderLimit = 36;

// Store Offer & Customer Loyalty State
let storeOfferConfig  = { bundleEnabled: true, bundleEveryN: 6, hasPromoCode: false };
let customerPoints    = 0;
let appliedPromoCode  = '';
let appliedPromoDisc  = 0;

// ── Category Dictionary ───────────────────────────────────────
const catLabel = {
  Action: 'أكشن وحركة',
  Adventure: 'مغامرة',
  Sports: 'رياضة',
  RPG: 'تقمص الأدوار',
  Fighting: 'قتال',
  Shooter: 'تصويب',
  Racing: 'سباق',
  Horror: 'رعب',
  CoOp: 'ألعاب زوجية'
};

// ── DOM Refs ──────────────────────────────────────────────────
const gamesGrid         = document.getElementById('gamesGrid');
const cartBadge         = document.getElementById('cartBadge');
const navCartBadge      = document.getElementById('navCartBadge');
const cartOverlay       = document.getElementById('cartOverlay');
const cartItems         = document.getElementById('cartItems');
const cartTotal         = document.getElementById('cartTotal');
const searchInput       = document.getElementById('searchInput');
const searchClearBtn    = document.getElementById('searchClearBtn');
const gamesCountBadge   = document.getElementById('gamesCountBadge');
const filterTabs        = document.getElementById('filterTabs');
const trailerOverlay    = document.getElementById('trailerModalOverlay');
const trailerTitle      = document.getElementById('trailerModalTitle');
const trailerBody       = document.getElementById('trailerModalBody');

// ── Init ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  updateCartBadge();
  loadStoreOfferConfig();
  fetchGames();
  setupListeners();

  // استرجاع رقم هاتف الزبون المحفوظ للتعرف على نقاطه تلقائياً
  const savedPhone = localStorage.getItem('customer_phone');
  const phoneInput = document.getElementById('customerPhone');
  if (savedPhone && phoneInput) {
    phoneInput.value = savedPhone;
    const nameInput = document.getElementById('customerName');
    if (nameInput) nameInput.value = localStorage.getItem('customer_name') || '';
  }
});

async function loadStoreOfferConfig() {
  try {
    const res = await fetch('/api/orders/settings/public');
    if (res.ok) {
      storeOfferConfig = await res.json();
      const promoBox = document.getElementById('promoCodeContainer');
      if (promoBox) promoBox.style.display = storeOfferConfig.hasPromoCode ? 'block' : 'none';
    }
  } catch (e) {}
}

// ── Sorting Helpers ───────────────────────────────────────────
function getGameDisplayName(game) {
  return ((game.nameAr && game.nameAr.trim()) ? game.nameAr.trim() : (game.name || '')).trim();
}

function sortGamesList(list, sortType = currentSort) {
  return list.slice().sort((a, b) => {
    if (sortType === 'alpha') {
      const nameA = getGameDisplayName(a);
      const nameB = getGameDisplayName(b);
      return nameA.localeCompare(nameB, ['ar', 'en'], { numeric: true, sensitivity: 'base' });
    }
    if (sortType === 'newest') {
      if (b.isNew !== a.isNew) return b.isNew ? 1 : -1;
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateB - dateA;
    }
    if (sortType === 'priceAsc') {
      return (Number(a.price) || 0) - (Number(b.price) || 0);
    }
    if (sortType === 'priceDesc') {
      return (Number(b.price) || 0) - (Number(a.price) || 0);
    }
    return 0;
  });
}

function handleSortChange(newSort) {
  currentSort = newSort;
  renderGames(true);
}

// ── Fetch Games ───────────────────────────────────────────────
async function fetchGames() {
  if (gamesGrid) {
    gamesGrid.innerHTML = Array(12).fill(0).map(() => `
      <div class="game-card-skeleton" style="aspect-ratio:2/3; position:relative; min-height:280px;">
        <div class="skeleton-shimmer" style="width:100%; height:100%; border-radius:var(--radius-lg);"></div>
      </div>
    `).join('');
  }

  try {
    const res  = await fetch('/api/games?limit=2000');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.data)) throw new Error('games');
    allGames   = data.data;
    syncCartWithCatalog();

    // إعداد ألعاب الهيرو المميزة (5 ألعاب ذات بوسترات واضحة)
    setupFeaturedGames();
    initHeroShowcase();

    // إعداد كبسولات التصنيفات مع العدادات الحية
    renderCategoryPills();

    // عرض شبكة الألعاب
    renderGames();

    // فتح تفاصيل لعبة محددة إذا كان هناك رابط مشاركة مباشر (?game=id)
    const params = new URLSearchParams(window.location.search);
    const sharedGameId = params.get('game');
    if (sharedGameId && allGames.some(g => g.id === sharedGameId)) {
      setTimeout(() => openGameDetailModal(sharedGameId), 300);
    }
  } catch (e) {
    if (gamesGrid) {
      gamesGrid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1; text-align:center; padding:3rem 0;">
          <div class="empty-state__icon" style="font-size:2.5rem; color:var(--clr-danger); margin-bottom:1rem;"><i class="fas fa-wifi"></i></div>
          <div class="empty-state__title" style="font-size:1.2rem; font-weight:800;">تعذر الاتصال بالخادم</div>
          <p style="color:var(--clr-text-muted);font-size:0.88rem; margin-top:0.4rem;">يرجى التحقق من اتصال الإنترنت أو تحديث الصفحة</p>
          <button type="button" class="btn btn-gold empty-action" onclick="fetchGames()">حاول مرة ثانية</button>
        </div>`;
    }
  }
}

// ── تحديث السلة المحفوظة بآخر الأسعار والتوفر ──────────────────
function syncCartWithCatalog() {
  if (cart.length === 0) return;
  let removed = 0, repriced = 0;
  cart = cart.reduce((list, item) => {
    const game = allGames.find(g => g.id === item.id);
    if (!game || game.available === false) { removed++; return list; }
    if (Number(game.price) !== Number(item.price)) repriced++;
    list.push(game);
    return list;
  }, []);
  saveCart();
  updateCartBadge();
  if (removed) showToast(`${removed} من ألعاب سلتك ما عادت متوفرة وانشالت`, 'info');
  if (repriced) showToast('تحدثت أسعار بعض الألعاب بسلتك', 'info');
}

// ── Setup Featured Games ──────────────────────────────────────
function setupFeaturedGames() {
  if (!allGames || allGames.length === 0) return;

  const visibleGames = allGames.filter(g => g.available !== false);
  // تفضيل الألعاب الجديدة والمميزة التي تمتلك صور ووصف أو مقطع
  const withImages = visibleGames.filter(g => g.image && !g.image.includes('placehold.co'));
  const newGames   = withImages.filter(g => g.isNew);
  const others     = withImages.filter(g => !g.isNew);

  featuredGames = [...newGames, ...others].slice(0, 5);

  if (featuredGames.length < 5) {
    const remaining = visibleGames.filter(g => !featuredGames.some(f => f.id === g.id));
    featuredGames = [...featuredGames, ...remaining].slice(0, 5);
  }
}

// ── Hero Showcase (Slider & Spotlight) ────────────────────────
function initHeroShowcase() {
  if (!featuredGames || featuredGames.length === 0) return;

  const thumbsContainer = document.getElementById('heroThumbnails');
  if (thumbsContainer) {
    thumbsContainer.innerHTML = featuredGames.map((game, i) => `
      <div 
        class="hero-thumb ${i === 0 ? 'active' : ''}" 
        onclick="selectHeroGame(${i})" 
        data-index="${i}"
        title="${esc(game.nameAr || game.name)}"
      >
        <img 
          src="${esc(game.image || '')}" 
          alt="${esc(game.nameAr || game.name)}"
          loading="lazy"
          onerror="this.src='https://placehold.co/400x600/110e20/7c3aed?text=🎮'"
        >
      </div>
    `).join('');
  }

  // عرض اللعبة الأولى
  setHeroGame(0);

  // تشغيل التبديل التلقائي السلس كل 6 ثوانٍ
  startHeroAutoSlide();
}

function startHeroAutoSlide() {
  if (heroInterval) clearInterval(heroInterval);
  heroInterval = setInterval(() => {
    if (!featuredGames || featuredGames.length <= 1) return;
    const nextIndex = (currentHeroIndex + 1) % featuredGames.length;
    setHeroGame(nextIndex);
  }, 6500);
}

function selectHeroGame(index) {
  setHeroGame(index);
  // إعادة تشغيل المؤقت عند نقر المستخدم
  startHeroAutoSlide();
}

function setHeroGame(index) {
  if (!featuredGames || !featuredGames[index]) return;
  currentHeroIndex = index;
  const game = featuredGames[index];

  // الخلفية السينمائية
  const backdrop = document.getElementById('heroBackdrop');
  if (backdrop) {
    backdrop.style.backgroundImage = `url('${esc(game.image || '')}')`;
  }

  // الوسم
  const heroTagText = document.getElementById('heroTagText');
  if (heroTagText) {
    heroTagText.textContent = game.isNew ? 'أضيف حديثاً 🔥' : 'لعبة مميزة ⭐';
  }

  // العناوين
  const titleEl = document.getElementById('heroTitle');
  if (titleEl) {
    titleEl.textContent = game.name || game.nameAr || '';
  }

  const subTitleEl = document.getElementById('heroSubtitle');
  if (subTitleEl) {
    if (game.nameAr && game.nameAr.trim() !== '' && game.nameAr !== game.name) {
      subTitleEl.textContent = game.nameAr;
      subTitleEl.style.display = 'block';
    } else {
      subTitleEl.style.display = 'none';
    }
  }

  // الحجم
  const sizeEl = document.getElementById('heroSize');
  if (sizeEl) {
    sizeEl.textContent = sizeText(game.size) || 'متوفر';
    sizeEl.classList.toggle('gb', Boolean(game.size));
  }

  // التاجات والتصنيف
  const genreContainer = document.getElementById('heroGenreTags');
  if (genreContainer) {
    const catName = catLabel[game.category] || game.category || 'عام';
    const hardDriveText = game.hardDrive ? `هارد ${game.hardDrive}` : '';
    genreContainer.innerHTML = `
      <span class="hero-genre-pill"><i class="fas fa-gamepad" style="margin-left:4px;"></i>${esc(catName)}</span>
      ${hardDriveText ? `<span class="hero-genre-pill" style="color:var(--clr-gold);"><i class="fas fa-hdd" style="margin-left:4px;"></i>${esc(hardDriveText)}</span>` : ''}
    `;
  }

  // النبذة
  const descEl = document.getElementById('heroDesc');
  if (descEl) {
    descEl.textContent = game.description && game.description.trim() !== ''
      ? game.description
      : `استمتع بتجربة ألعاب لا تُنسى مع لعبة ${game.nameAr || game.name}. متوفرة الآن للطلب المباشر وتثبيت سريع على جهازك.`;
  }

  // تحديث حالة زر السلة في الهيرو
  const inCart = cart.some(c => c.id === game.id);
  const heroCartBtnText = document.getElementById('heroCartBtnText');
  const heroCartBtn = document.getElementById('heroCartBtn');
  if (heroCartBtnText && heroCartBtn) {
    if (inCart) {
      heroCartBtnText.textContent = 'في السلة ✓';
      heroCartBtn.style.background = 'var(--grad-gold)';
      heroCartBtn.style.color = '#07050f';
    } else {
      heroCartBtnText.textContent = 'أضف للسلة';
      heroCartBtn.style.background = 'var(--grad-primary)';
      heroCartBtn.style.color = '#fff';
    }
  }

  // تحديث تمييز المصغّر النشط
  document.querySelectorAll('.hero-thumb').forEach((thumb, i) => {
    thumb.classList.toggle('active', i === index);
  });
}

function openHeroTrailer() {
  const game = featuredGames[currentHeroIndex];
  if (!game) return;
  openTrailerModal(game.nameAr || game.name, game.trailer, game.image);
}

function openHeroDetails() {
  const game = featuredGames[currentHeroIndex];
  if (game) openGameDetailModal(game.id);
}

function addHeroToCart() {
  const game = featuredGames[currentHeroIndex];
  if (game) {
    handleCardAction(game.id);
    const inCart = cart.some(c => c.id === game.id);
    const heroCartBtnText = document.getElementById('heroCartBtnText');
    const heroCartBtn = document.getElementById('heroCartBtn');
    if (heroCartBtnText && heroCartBtn) {
      if (inCart) {
        heroCartBtnText.textContent = 'في السلة ✓';
        heroCartBtn.style.background = 'var(--grad-gold)';
        heroCartBtn.style.color = '#07050f';
      } else {
        heroCartBtnText.textContent = 'أضف للسلة';
        heroCartBtn.style.background = 'var(--grad-primary)';
        heroCartBtn.style.color = '#fff';
      }
    }
  }
}

// ── Video Trailer Modal (Cinema Popup) ────────────────────────
function formatTrailerEmbedUrl(url) {
  if (!url || typeof url !== 'string') return '';
  url = url.trim();

  // YouTube standard watch URL: https://www.youtube.com/watch?v=XYZ
  const watchMatch = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
  if (watchMatch && watchMatch[1]) {
    return `https://www.youtube.com/embed/${watchMatch[1]}?autoplay=1&rel=0&modestbranding=1`;
  }

  return /^(https?:)?\/\//i.test(url) || url.startsWith('/') ? url : '';
}

function openTrailerModal(title, trailerUrl, poster = '') {
  if (!trailerOverlay || !trailerBody) return;

  if (trailerTitle) {
    trailerTitle.textContent = title ? `العرض الترويجي: ${title}` : 'العرض الترويجي للعبة';
  }

  if (trailerUrl && trailerUrl.trim() !== '') {
    const embedUrl = formatTrailerEmbedUrl(trailerUrl);

    if (trailerUrl.endsWith('.mp4') || trailerUrl.endsWith('.webm')) {
      trailerBody.innerHTML = `
        <video 
          src="${esc(trailerUrl)}" 
          controls 
          autoplay 
          poster="${esc(poster)}"
          style="position:absolute; inset:0; width:100%; height:100%; background:#000;"
        ></video>`;
    } else {
      trailerBody.innerHTML = `
        <iframe 
          src="${esc(embedUrl)}" 
          title="${esc(title)}"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
          allowfullscreen
          style="position:absolute; inset:0; width:100%; height:100%; border:none;"
        ></iframe>`;
    }
  } else {
    // في حال عدم وجود رابط تريلر مباشر، عرض بحث يوتيوب مباشر أو بطاقة سينمائية
    const cleanSearchTitle = encodeURIComponent(title + ' official game trailer');
    const ytSearchUrl = `https://www.youtube.com/embed?listType=search&list=${cleanSearchTitle}&autoplay=1`;
    trailerBody.innerHTML = `
      <iframe 
        src="${ytSearchUrl}" 
        title="${esc(title)}"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
        allowfullscreen
        style="position:absolute; inset:0; width:100%; height:100%; border:none;"
      ></iframe>`;
  }

  trailerOverlay.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeTrailerModal() {
  if (trailerOverlay) {
    trailerOverlay.classList.remove('active');
  }
  if (trailerBody) {
    // تفريغ الفيديو فوراً لإيقاف الصوت
    trailerBody.innerHTML = '';
  }
  document.body.style.overflow = '';
}

function handleTrailerOverlayClick(e) {
  if (e.target.id === 'trailerModalOverlay') {
    closeTrailerModal();
  }
}

// ── Dynamic Category Navigation with Live Counts ──────────────
function renderCategoryPills() {
  if (!filterTabs) return;

  const availableGames = allGames.filter(g => {
    if (g.available === false) return false;
    if (activePlatform !== 'all' && (g.platform || 'PS4').toUpperCase() !== activePlatform) return false;
    return true;
  });

  const totalCount  = availableGames.length;
  const newCount    = availableGames.filter(g => g.isNew).length;
  const arabicCount = availableGames.filter(g => g.isArabic).length;

  // الفئات المدعومة
  const categoriesList = [
    { key: 'all', label: 'الكل', count: totalCount },
    { key: 'isNew', label: 'أحدث الإضافات 🔥', count: newCount },
    { key: 'isArabic', label: 'ألعاب معربة 🇸🇦', count: arabicCount },
    { key: 'Action', label: 'حركة وأكشن', count: availableGames.filter(g => g.category === 'Action').length },
    { key: 'Adventure', label: 'مغامرة', count: availableGames.filter(g => g.category === 'Adventure').length },
    { key: 'CoOp', label: 'ألعاب زوجية', count: availableGames.filter(g => g.category === 'CoOp').length },
    { key: 'Shooter', label: 'تصويب', count: availableGames.filter(g => g.category === 'Shooter').length },
    { key: 'RPG', label: 'آر بي جي', count: availableGames.filter(g => g.category === 'RPG').length },
    { key: 'Horror', label: 'رعب', count: availableGames.filter(g => g.category === 'Horror').length },
    { key: 'Fighting', label: 'قتال', count: availableGames.filter(g => g.category === 'Fighting').length },
    { key: 'Racing', label: 'سباق', count: availableGames.filter(g => g.category === 'Racing').length },
    { key: 'Sports', label: 'رياضة', count: availableGames.filter(g => g.category === 'Sports').length }
  ];

  const visibleCats = categoriesList.filter(cat => cat.count > 0 || cat.key === 'all');
  if (!visibleCats.some(cat => cat.key === activeCategory)) {
    activeCategory = 'all';
  }

  filterTabs.innerHTML = visibleCats
    .map(cat => `
      <button 
        class="cat-pill ${activeCategory === cat.key ? 'active' : ''}" 
        data-cat="${cat.key}"
        onclick="selectCategory('${cat.key}', this)"
      >
        <span>${cat.label}</span>
        <span class="cat-count">(${cat.count})</span>
      </button>
    `).join('');
}

function selectCategory(categoryKey, btnEl) {
  activeCategory = categoryKey;
  if (filterTabs) {
    filterTabs.querySelectorAll('.cat-pill').forEach(b => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
  }
  renderGames(true);
}

function selectPlatform(platformKey, btnEl) {
  activePlatform = platformKey;
  const container = document.getElementById('platformTabs');
  if (container) {
    container.querySelectorAll('.cat-pill').forEach(b => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
  }
  renderCategoryPills();
  renderGames(true);
}

function scrollCategories(distance) {
  if (filterTabs) {
    filterTabs.scrollBy({ left: distance, behavior: 'smooth' });
  }
}

// ── Search Handlers ───────────────────────────────────────────
function clearSearch() {
  if (searchInput) {
    searchInput.value = '';
    searchQuery = '';
    document.body.classList.remove('is-searching');
    if (searchClearBtn) searchClearBtn.style.display = 'none';
    renderGames(true);
    searchInput.focus();
  }
}

// ── Render Games Grid ─────────────────────────────────────────
function renderGames(resetLimit = true) {
  if (resetLimit) currentRenderLimit = 36;
  const q = searchQuery;
  const found = q ? new Set(searchGames(allGames, q)) : null;

  const filtered = allGames.filter(g => {
    // فلتر التوفر
    if (g.available === false) return false;

    // فلتر المنصة (PS4 / PS5)
    if (activePlatform !== 'all' && (g.platform || 'PS4').toUpperCase() !== activePlatform) {
      return false;
    }

    // فلتر البحث
    const matchSearch = !q || found.has(g);

    // فلتر التصنيف
    let matchCat = true;
    if (q) {
      // البحث يشمل كل التصنيفات
    } else if (activeCategory === 'isNew') {
      matchCat = Boolean(g.isNew);
    } else if (activeCategory === 'isArabic') {
      matchCat = Boolean(g.isArabic);
    } else if (activeCategory !== 'all') {
      matchCat = g.category === activeCategory;
    }

    return matchSearch && matchCat;
  });

  const listTitle = document.querySelector('.catalog-main-title');
  if (listTitle) listTitle.textContent = q ? 'نتائج البحث' : 'جميع الألعاب';

  // تحديث عداد الألعاب
  if (gamesCountBadge) {
    gamesCountBadge.innerHTML = `<i class="fas fa-gamepad" style="margin-left:4px;"></i> ${filtered.length} لعبة`;
  }

  if (filtered.length === 0) {
    gamesGrid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1; text-align:center; padding:3rem 1rem;">
        <div class="empty-state__icon" style="font-size:2.5rem; color:var(--clr-gold); margin-bottom:0.75rem;"><i class="fas fa-search"></i></div>
        <div class="empty-state__title" style="font-size:1.25rem; font-weight:800; color:#fff;">لا توجد ألعاب مطابقة</div>
        <p style="color:var(--clr-text-muted);font-size:0.9rem; margin-top:0.35rem;">${q ? 'جرب كلمة أقصر، أو راسلنا واتساب ونشوفها إلك' : 'اختر تصنيفاً مختلفاً'}</p>
        ${q ? '<button type="button" class="btn btn-gold empty-action" onclick="clearSearch()">عرض كل الألعاب</button>' : ''}
      </div>`;
    return;
  }

  // ترتيب الألعاب
  const sorted = sortGamesList(filtered, currentSort);

  // عند النزول تنضاف الألعاب الجديدة فقط، بدون إعادة رسم الموجود
  let from = 0;
  if (resetLimit) {
    gamesGrid.innerHTML = '';
  } else {
    document.getElementById('loadMoreTrigger')?.remove();
    from = gamesGrid.querySelectorAll('.game-card').length;
  }

  sorted.slice(from, currentRenderLimit).forEach((game, i) => {
    const inCart = cart.some(c => c.id === game.id);
    const card   = buildGameCard(game, inCart, i);
    gamesGrid.appendChild(card);
    if (!q) animateCardIn(card);
  });

  // Infinite Scroll Trigger
  if (currentRenderLimit < sorted.length) {
    const loadMoreWrapper = document.createElement('div');
    loadMoreWrapper.id = 'loadMoreTrigger';
    loadMoreWrapper.style.gridColumn = '1 / -1';
    loadMoreWrapper.style.textAlign = 'center';
    loadMoreWrapper.style.padding = '2rem 0';

    loadMoreWrapper.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; gap:8px; color:var(--clr-text-muted);">
        <i class="fas fa-spinner fa-spin" style="font-size: 1.5rem; color:var(--clr-gold);"></i>
        <div style="font-size:0.9rem; font-weight:700; color:#fff;">جاري تحميل المزيد من الألعاب...</div>
        <div style="font-size:0.78rem;">عرض ${currentRenderLimit} من أصل ${sorted.length} لعبة</div>
      </div>
    `;
    gamesGrid.appendChild(loadMoreWrapper);

    if (window.infiniteScrollObserver) {
      window.infiniteScrollObserver.disconnect();
    }

    window.infiniteScrollObserver = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        window.infiniteScrollObserver.disconnect();
        loadMoreGames();
      }
    }, { rootMargin: '300px' });

    window.infiniteScrollObserver.observe(loadMoreWrapper);
  }
}

// ── دخول خفيف للكروت من توصل للشاشة ───────────────────────────
const cardObserver = ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ? new IntersectionObserver(entries => {
      entries.filter(e => e.isIntersecting).forEach((e, i) => {
        cardObserver.unobserve(e.target);
        e.target.style.animationDelay = `${Math.min(i, 5) * 45}ms`;
        e.target.classList.replace('wait', 'enter');
        e.target.addEventListener('animationend', () => e.target.classList.remove('enter'), { once: true });
      });
    }, { rootMargin: '0px 0px 60px 0px' })
  : null;

function animateCardIn(card) {
  if (!cardObserver) return;
  card.classList.add('wait');
  cardObserver.observe(card);
}

function loadMoreGames() {
  currentRenderLimit += 36;
  renderGames(false);
}

// ── Build Game Card ───────────────────────────────────────────
function buildGameCard(game, inCart, index) {
  const card = document.createElement('div');
  const isNew = Boolean(game.isNew);
  const isArabic = Boolean(game.isArabic);
  const platform = (game.platform || 'PS4').toUpperCase();
  card.className = `game-card ${inCart ? 'in-cart' : ''} ${isNew ? 'is-new' : ''}`;
  card.setAttribute('role', 'listitem');
  card.setAttribute('data-id', game.id);

  card.innerHTML = `
    <div class="game-card__img-wrap" onclick="openGameDetailModal('${esc(game.id)}')">
      <img
        class="game-card__img"
        src="${esc(game.image || '')}"
        alt="${esc(game.nameAr || game.name)}"
        loading="lazy"
        onload="this.classList.add('loaded')"
        onerror="this.src='https://placehold.co/400x600/110e20/7c3aed?text=🎮'"
      >
      ${isNew ? `
        <div class="game-card__badge-new" title="لعبة جديدة مضافة حديثاً">
          <i class="fas fa-fire-flame-curved"></i>
          <span>جديد</span>
        </div>
      ` : ''}
      ${isArabic ? `
        <div style="position:absolute; top:2.4rem; right:0.5rem; z-index:3; background:linear-gradient(135deg, #10b981, #059669); color:#fff; font-size:0.68rem; font-weight:800; padding:0.18rem 0.5rem; border-radius:var(--radius-full); box-shadow:0 4px 12px rgba(16,185,129,0.4); display:inline-flex; align-items:center; gap:3px;">
          <i class="fas fa-language"></i> معربة
        </div>
      ` : ''}
      <div class="game-card__badge">
        <i class="fas fa-hdd" style="font-size:0.65rem;margin-left:3px;"></i>
        هارد ${esc(game.hardDrive || '1')}${platform === 'PS5' ? ' • PS5' : ''}
      </div>
      <div class="game-card__in-cart" title="في السلة">
        <i class="fas fa-check"></i>
      </div>
      <div class="game-card__overlay">
        <button
          class="game-card__add-btn"
          onclick="event.stopPropagation(); handleCardAction('${esc(game.id)}')"
          id="card-btn-${esc(game.id)}"
          aria-label="${inCart ? 'إزالة من السلة' : 'إضافة للسلة'}"
        >
          <i class="fas ${inCart ? 'fa-check' : 'fa-cart-plus'}"></i>
          ${inCart ? 'في السلة ✓' : 'إضافة للسلة'}
        </button>
      </div>
    </div>
    <div class="game-card__body" onclick="openGameDetailModal('${esc(game.id)}')">
      <div class="game-card__title">
        ${esc(game.nameAr || game.name)}
        ${isNew ? '<span class="game-card__new-tag" style="margin-right:6px;"><i class="fas fa-fire"></i> جديد</span>' : ''}
      </div>
      <div class="game-card__meta">
        <span><i class="fas fa-tag" style="font-size:0.65rem;margin-left:3px;"></i>${esc(catLabel[game.category] || game.category)}</span>
        <span class="gb">${esc(sizeText(game.size))}</span>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.4rem;">
        <div class="game-card__price" style="margin-top:0;">
          ${Number(game.price).toLocaleString()} <span style="font-size:0.75rem;font-weight:600;">دينار</span>
        </div>
        <button 
          class="btn btn-gold btn-sm"
          style="padding:0.3rem 0.65rem; border-radius:8px; font-size:0.85rem;"
          onclick="event.stopPropagation(); handleCardAction('${esc(game.id)}')"
          id="body-btn-${esc(game.id)}"
          title="${inCart ? 'في السلة' : 'إضافة للسلة'}"
          aria-label="${inCart ? 'في السلة، افتح السلة' : 'إضافة للسلة'}: ${esc(game.nameAr || game.name)}"
        >
          <i class="fas ${inCart ? 'fa-check' : 'fa-cart-plus'}"></i>
        </button>
      </div>
    </div>`;

  return card;
}

// ── Card Action ───────────────────────────────────────────────
function handleCardAction(id) {
  if (cart.some(c => c.id === id)) {
    openCart();
  } else {
    addToCart(id);
  }
}

// ── Cart Operations ───────────────────────────────────────────
function addToCart(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;
  if (cart.some(c => c.id === id)) {
    showToast('اللعبة موجودة في السلة مسبقاً', 'info');
    return;
  }

  cart.push(game);
  saveCart();
  updateCartBadge();
  updateCardState(id, true);
  showToast(`انضافت للسلة: \u2068${game.nameAr || game.name}\u2069`);
}

function removeFromCart(id) {
  cart = cart.filter(c => c.id !== id);
  saveCart();
  updateCartBadge();
  updateCardState(id, false);
  renderCartItems();
}

function saveCart() {
  localStorage.setItem('nl_cart', JSON.stringify(cart));
}

function updateCardState(id, inCart) {
  const card = document.querySelector(`[data-id="${id}"]`);
  if (!card) return;
  const btn = card.querySelector('.game-card__add-btn');
  const bodyBtn = document.getElementById(`body-btn-${id}`);

  if (inCart) {
    card.classList.add('in-cart');
    if (btn) btn.innerHTML = '<i class="fas fa-check"></i> في السلة ✓';
    if (bodyBtn) {
      bodyBtn.innerHTML = '<i class="fas fa-check"></i>';
      bodyBtn.title = 'في السلة';
    }
  } else {
    card.classList.remove('in-cart');
    if (btn) btn.innerHTML = '<i class="fas fa-cart-plus"></i> إضافة للسلة';
    if (bodyBtn) {
      bodyBtn.innerHTML = '<i class="fas fa-cart-plus"></i>';
      bodyBtn.title = 'إضافة للسلة';
    }
  }
}

// ── Cart Badges ───────────────────────────────────────────────
function updateCartBadge() {
  const count = cart.length;
  if (cartBadge) {
    cartBadge.textContent = count;
    cartBadge.classList.toggle('visible', count > 0);
  }
  if (navCartBadge) {
    navCartBadge.textContent = count;
  }
}

// ── Cart Drawer ───────────────────────────────────────────────
function openCart() {
  renderCartItems();
  if (cartOverlay) cartOverlay.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeCart() {
  if (cartOverlay) cartOverlay.classList.remove('active');
  document.body.style.overflow = '';
}

function handleOverlayClick(e) {
  if (e.target === cartOverlay) closeCart();
}

// ── Size Calculator ───────────────────────────────────────────
function parseSizeToGB(sizeStr) {
  const s = String(sizeStr || '')
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
    .replace('٫', '.')
    .toLowerCase();
  const m = s.match(/\d+(\.\d+)?/);
  if (!m) return 0;
  const n = parseFloat(m[0]);
  if (/tb|تيرا|تيرة|\d\s*ت\s*$/.test(s)) return n * 1024;
  if (/mb|مي[جغكق]ا|\d\s*م\s*$/.test(s)) return n / 1024;
  return n;
}

function formatTotalSize(games) {
  if (!games || games.length === 0) return null;
  const hasSizes = games.some(g => (g.size || g.gameSize) && parseSizeToGB(g.size || g.gameSize) > 0);
  if (!hasSizes) return null;
  const total = games.reduce((s, g) => s + parseSizeToGB(g.size || g.gameSize || ''), 0);
  if (total === 0) return null;
  if (total >= 1024) return `${(total / 1024).toFixed(1)} TB`;
  if (total < 1) return `${Math.round(total * 1024)} MB`;
  return `${Number.isInteger(total) ? total : total.toFixed(1)} GB`;
}

// ── Interactive HDD Capacity Meter in Cart ────────────────────
function updateCartHddMeter() {
  const hddBox = document.getElementById('cartHddCapacityBox');
  if (!hddBox) return;

  if (!cart || cart.length === 0) {
    hddBox.style.display = 'none';
    return;
  }

  const totalGB = cart.reduce((s, g) => s + parseSizeToGB(g.size || g.gameSize || ''), 0);
  if (totalGB <= 0) {
    hddBox.style.display = 'none';
    return;
  }

  hddBox.style.display = 'block';
  const selectEl = document.getElementById('customerHddSelect');
  const usableGB = selectEl ? (parseFloat(selectEl.value) || 850) : 850;

  const fillPct = Math.min(100, Math.round((totalGB / usableGB) * 100));
  const isOver = totalGB > usableGB;
  const remainingGB = Math.max(0, usableGB - totalGB);

  const fillBar = document.getElementById('cartHddFillBar');
  const statusText = document.getElementById('cartHddStatusText');

  if (fillBar) {
    fillBar.style.width = `${fillPct}%`;
    fillBar.style.background = isOver
      ? 'var(--clr-danger)'
      : (fillPct >= 85 ? 'var(--clr-gold)' : 'linear-gradient(90deg, #14b8a6, #7c3aed)');
  }

  if (statusText) {
    statusText.innerHTML = `
      <span style="color:#fff; font-weight:700;">المستخدم: <span class="gb">${totalGB.toFixed(1)} GB</span> (${fillPct}%)</span>
      <span style="color:${isOver ? 'var(--clr-danger)' : 'var(--clr-teal)'}; font-weight:700;">
        ${isOver ? `⚠️ يتجاوز السعة بـ <span class="gb">${(totalGB - usableGB).toFixed(1)} GB</span>` : `متبقي: <span class="gb">${remainingGB.toFixed(0)} GB</span>`}
      </span>
    `;
  }
}

// ── Apply Promo Code ──────────────────────────────────────────
async function applyPromoCode() {
  const input = document.getElementById('promoCodeInput');
  const code = input ? input.value.trim() : '';
  if (!code) {
    showToast('يرجى كتابة كود الخصم أولاً', 'info');
    return;
  }
  try {
    const res = await fetch('/api/orders/settings/verify-promo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await res.json();
    if (res.ok && data.valid) {
      appliedPromoCode = data.code;
      appliedPromoDisc = parseInt(data.discount) || 0;
      showToast(`🎉 تم تفعيل كود الخصم (${appliedPromoDisc.toLocaleString()} د.ع)!`);
      renderCartItems();
    } else {
      appliedPromoCode = '';
      appliedPromoDisc = 0;
      showToast(data.message || 'كود الخصم غير صالح', 'error');
      renderCartItems();
    }
  } catch (e) {
    showToast('تعذر التحقق من الكود', 'error');
  }
}

function renderCartItems() {
  if (!cartItems) return;

  const hddBox = document.getElementById('cartHddCapacityBox');
  const bundleBanner = document.getElementById('cartBundleBanner');

  if (cart.length === 0) {
    cartItems.innerHTML = `
      <div class="cart-empty" style="text-align:center; padding:3rem 1rem;">
        <div class="cart-empty__icon" style="font-size:3rem; color:var(--clr-text-faint); margin-bottom:1rem;"><i class="fas fa-shopping-basket"></i></div>
        <p style="font-weight:700; font-size:1.1rem; color:#fff;">سلة المشتريات فارغة</p>
        <p style="font-size:0.85rem; color:var(--clr-text-muted); margin-top:0.3rem;">تصفح الكتالوج وأضف الألعاب التي تريدها</p>
      </div>`;
    if (cartTotal) cartTotal.textContent = '0 دينار';
    if (hddBox) hddBox.style.display = 'none';
    if (bundleBanner) bundleBanner.style.display = 'none';
    const sizeEl = document.getElementById('cartSizeTotal');
    if (sizeEl) sizeEl.style.display = 'none';
    return;
  }

  cartItems.innerHTML = cart.map(item => `
    <div class="cart-item">
      <img
        class="cart-item__img"
        src="${esc(item.image || '')}"
        alt="${esc(item.nameAr || item.name)}"
        onerror="this.src='https://placehold.co/54x72/110e20/7c3aed?text=🎮'"
      >
      <div class="cart-item__info">
        <div class="cart-item__name">${esc(item.nameAr || item.name)}</div>
        <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
          <div class="cart-item__price">${Number(item.price).toLocaleString()} دينار</div>
          <span style="font-size:0.71rem;background:rgba(255,255,255,0.06);color:var(--clr-text-muted);border-radius:4px;padding:0.1rem 0.4rem;">هارد ${esc(item.hardDrive || '1')}</span>
          ${item.size ? `<span style="font-size:0.73rem;background:rgba(124,58,237,0.15);color:var(--clr-primary-light);border-radius:4px;padding:0.1rem 0.4rem;font-weight:600;"><i class="fas fa-hdd" style="font-size:0.65rem;margin-left:2px;"></i><span class="gb">${esc(sizeText(item.size))}</span></span>` : ''}
        </div>
      </div>
      <button class="cart-item__remove" onclick="removeFromCart('${esc(item.id)}')" aria-label="حذف ${esc(item.nameAr || item.name)}">
        <i class="fas fa-trash-alt"></i>
      </button>
    </div>
  `).join('');

  // تحديث حاسبة سعة الهارد
  updateCartHddMeter();

  const subtotal = cart.reduce((s, g) => s + Number(g.price), 0);

  // حساب عرض الباقة التلقائي
  let bundleDiscount = 0;
  const everyN = parseInt(storeOfferConfig.bundleEveryN) || 6;
  if (storeOfferConfig.bundleEnabled && everyN >= 2) {
    const freeCount = Math.floor(cart.length / everyN);
    const rem = cart.length % everyN;
    if (freeCount > 0) {
      const sortedPrices = cart.map(g => Number(g.price) || 0).sort((a, b) => a - b);
      for (let i = 0; i < freeCount; i++) bundleDiscount += sortedPrices[i] || 0;
    }

    if (bundleBanner) {
      bundleBanner.style.display = 'block';
      if (freeCount > 0) {
        bundleBanner.innerHTML = `<i class="fas fa-gift" style="color:var(--clr-gold);margin-left:4px;"></i> <strong>عرض الباقة مفعّل!</strong> حصلت على <strong>${freeCount} لعبة مجاناً</strong> (خصم ${bundleDiscount.toLocaleString()} د.ع) 🎉`;
      } else if (everyN - rem <= 2) {
        bundleBanner.innerHTML = `<i class="fas fa-fire" style="color:var(--clr-gold);margin-left:4px;"></i> <strong>عرض خاص:</strong> أضف <strong>${everyN - rem} لعبة أخرى</strong> واحصل على لعبة مجاناً! 🎁`;
      } else {
        bundleBanner.innerHTML = `<i class="fas fa-tags" style="color:var(--clr-primary-light);margin-left:4px;"></i> عرض المتجر: كل <strong>${everyN} ألعاب</strong> تحصل على لعبة مجاناً (${cart.length}/${everyN})`;
      }
    }
  } else if (bundleBanner) {
    bundleBanner.style.display = 'none';
  }

  const totalDiscount = Math.min(subtotal, bundleDiscount + appliedPromoDisc);
  const finalPrice = Math.max(0, subtotal - totalDiscount);

  if (cartTotal) {
    if (totalDiscount > 0) {
      cartTotal.innerHTML = `
        <span style="font-size:0.78rem; color:var(--clr-text-muted); text-decoration:line-through; margin-left:6px;">${subtotal.toLocaleString()}</span>
        <span>${finalPrice.toLocaleString()} دينار</span>
      `;
    } else {
      cartTotal.textContent = `${subtotal.toLocaleString()} دينار`;
    }
  }
}

// ── Submit Order ──────────────────────────────────────────────
async function submitOrder(e) {
  e.preventDefault();
  if (cart.length === 0) { showToast('السلة فارغة!', 'error'); return; }

  const name  = document.getElementById('customerName').value.trim();
  const phone = document.getElementById('customerPhone').value.trim();
  const notes = document.getElementById('customerNotes') ? document.getElementById('customerNotes').value.trim() : '';

  if (!name || !phone) { showToast('يرجى إدخال الاسم ورقم الهاتف', 'error'); return; }

  const total = cart.reduce((s, g) => s + Number(g.price), 0);
  const payload = {
    customer_name:    name,
    customer_phone:   phone,
    customer_address: '',
    notes:            notes,
    promo_code:       appliedPromoCode || '',
    games: cart.map(g => ({
      id:        g.id,
      name:      g.name,
      name_ar:   g.nameAr || g.name_ar || '',
      price:     g.price,
      size:      g.size || '',
      hardDrive: g.hardDrive || g.hard_drive || '1'
    })),
    total_price: total
  };

  const btn = document.getElementById('checkoutBtn');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الإرسال...';

  try {
    const res = await fetch('/api/orders', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload)
    });

    if (res.ok) {
      const resData = await res.json().catch(() => ({}));
      localStorage.setItem('customer_phone', phone);
      localStorage.setItem('customer_name', name);
      // رقم الطلب المحفوظ بالجهاز هو الذي يفتح تفاصيل الطلب بصفحة "طلباتي"
      try {
        const ids = JSON.parse(localStorage.getItem('nl_order_ids') || '[]');
        localStorage.setItem('nl_order_ids', JSON.stringify([resData.order_id, ...ids].slice(0, 30)));
      } catch (e) {}
      cart = [];
      appliedPromoCode = '';
      appliedPromoDisc = 0;
      saveCart();
      updateCartBadge();
      document.querySelectorAll('.game-card.in-cart').forEach(c => {
        c.classList.remove('in-cart');
        const b = c.querySelector('.game-card__add-btn');
        if (b) b.innerHTML = '<i class="fas fa-cart-plus"></i> إضافة للسلة';
        const body = document.getElementById(`body-btn-${c.dataset.id}`);
        if (body) body.innerHTML = '<i class="fas fa-cart-plus"></i>';
      });
      closeCart();
      document.getElementById('checkoutForm').reset();
      document.getElementById('customerPhone').value = phone;
      document.getElementById('customerName').value = name;
      showToast(`تم إرسال طلبك #${resData.order_id || ''} بنجاح! شكراً لك 🎮`);
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || 'حدث خطأ أثناء إرسال الطلب', 'error');
      if (err.code === 'CATALOG_CHANGED') { await fetchGames(); renderCartItems(); }
    }
  } catch {
    showToast('فشل الاتصال بالخادم', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

// ── Share Game Link ───────────────────────────────────────────
function shareGameLink(gameId) {
  const game = allGames.find(g => g.id === gameId);
  if (!game) return;
  const shareUrl = `${window.location.origin}/?game=${encodeURIComponent(gameId)}`;
  if (navigator.share) {
    navigator.share({
      title: `${game.nameAr || game.name} — NewLife`,
      text: `شاهد لعبة ${game.nameAr || game.name} في متجر NewLife للألعاب 🎮`,
      url: shareUrl
    }).catch(() => {});
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast('تم نسخ رابط اللعبة بنجاح! 🔗');
    });
  }
}

// ── Game Details Modal ─────────────────────────────────────────
function openGameDetailModal(gameId) {
  const game = allGames.find(g => g.id === gameId);
  if (!game) return;

  const overlay = document.getElementById('gameDetailOverlay');
  const title   = document.getElementById('gameDetailTitle');
  const body    = document.getElementById('gameDetailBody');
  if (!overlay || !body) return;

  const inCart = cart.some(c => c.id === game.id);

  title.innerHTML = `
    <i class="fas fa-compact-disc" style="color:var(--clr-gold); margin-left:0.5rem;"></i>
    ${esc(game.nameAr || game.name)}
  `;

  let videoHtml = '';
  if (game.trailer) {
    if (game.trailer.endsWith('.mp4') || game.trailer.endsWith('.webm')) {
      videoHtml = `
        <div style="width:100%; border-radius:var(--radius-lg); overflow:hidden; background:#000;">
          <video src="${esc(game.trailer)}" controls style="width:100%; max-height:280px;" poster="${esc(game.image || '')}"></video>
        </div>`;
    } else {
      const embedUrl = formatTrailerEmbedUrl(game.trailer);
      videoHtml = `
        <div style="position:relative; padding-bottom:56.25%; height:0; overflow:hidden; border-radius:var(--radius-lg);">
          <iframe src="${esc(embedUrl)}" style="position:absolute; top:0; left:0; width:100%; height:100%; border:0;" allowfullscreen></iframe>
        </div>`;
    }
  }

  const isNew = Boolean(game.isNew);
  const isArabic = Boolean(game.isArabic);
  const platform = (game.platform || 'PS4').toUpperCase();

  body.innerHTML = `
    ${isNew ? `
      <div class="game-detail__new-alert" style="background:linear-gradient(135deg,rgba(239,68,68,0.15),rgba(245,158,11,0.15)); border:1px solid rgba(245,158,11,0.3); border-radius:12px; padding:0.8rem 1rem; display:flex; gap:0.75rem; align-items:center;">
        <i class="fas fa-fire-flame-curved" style="color:var(--clr-gold); font-size:1.3rem;"></i>
        <div>
          <div style="font-weight:800; font-size:0.95rem; color:#fff;">لعبة جديدة مضافة حديثاً! 🔥</div>
          <div style="font-size:0.8rem; color:rgba(255,255,255,0.7); margin-top:2px;">تمت إضافة هذه اللعبة مؤخراً إلى مكتبة الألعاب.</div>
        </div>
      </div>
    ` : ''}

    <div style="display:flex; gap:1.25rem; align-items:flex-start; flex-wrap:wrap;">
      <img
        src="${esc(game.image || '')}"
        alt="${esc(game.nameAr || game.name)}"
        style="width:140px; height:195px; object-fit:cover; border-radius:var(--radius-lg); box-shadow:0 12px 28px rgba(0,0,0,0.6); border:1px solid rgba(255,255,255,0.1);"
        onerror="this.src='https://placehold.co/400x600/110e20/7c3aed?text=🎮'"
      >
      <div style="flex:1; min-width:200px; display:flex; flex-direction:column; gap:0.5rem;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
          <h3 style="font-size:1.3rem; font-weight:900; color:#fff;">${esc(game.nameAr || game.name)}</h3>
          <button type="button" class="btn btn-ghost btn-sm" onclick="shareGameLink('${esc(game.id)}')" title="مشاركة رابط اللعبة" style="padding:0.3rem 0.55rem;">
            <i class="fas fa-share-nodes"></i>
          </button>
        </div>
        <div style="font-size:0.9rem; color:var(--clr-text-muted); font-family:var(--font-en);">${esc(game.name)}</div>
        
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-top:0.35rem;">
          ${isNew ? `<span class="badge" style="background:var(--grad-amber); color:#07050f; font-weight:800; font-size:0.75rem;"><i class="fas fa-fire" style="margin-left:3px;"></i>جديد</span>` : ''}
          ${isArabic ? `<span class="badge" style="background:rgba(16,185,129,0.18); color:#10b981; border:1px solid rgba(16,185,129,0.35); font-weight:800; font-size:0.75rem;"><i class="fas fa-language" style="margin-left:3px;"></i>معربة 🇸🇦</span>` : ''}
          <span class="badge" style="background:rgba(59,130,246,0.15); color:#60a5fa; border:1px solid rgba(59,130,246,0.3); font-size:0.75rem;"><i class="fab fa-playstation" style="margin-left:3px;"></i>${esc(platform)}</span>
          <span class="badge badge-pending" style="font-size:0.75rem;"><i class="fas fa-tag" style="margin-left:3px;"></i>${esc(catLabel[game.category] || game.category)}</span>
          <span class="badge badge-confirmed" style="font-size:0.75rem;"><i class="fas fa-hdd" style="margin-left:3px;"></i>هارد ${esc(game.hardDrive || '1')}</span>
          <span class="badge badge-delivered" style="font-size:0.75rem;"><i class="fas fa-database" style="margin-left:3px;"></i><span class="gb">${esc(sizeText(game.size))}</span></span>
        </div>

        <div style="font-size:1.45rem; font-weight:900; color:var(--clr-gold); margin-top:0.5rem;">
          ${Number(game.price).toLocaleString()} <span style="font-size:0.85rem; font-weight:700;">دينار</span>
        </div>
      </div>
    </div>

    ${videoHtml}

    ${game.description ? `
      <div style="background:var(--clr-surface); padding:1rem 1.25rem; border-radius:var(--radius-lg); border:1px solid rgba(255,255,255,0.08);">
        <h4 style="font-size:0.95rem; font-weight:800; margin-bottom:0.4rem; color:var(--clr-gold);">
          <i class="fas fa-info-circle" style="margin-left:4px;"></i> نبذة عن اللعبة
        </h4>
        <p style="font-size:0.9rem; color:rgba(255,255,255,0.78); line-height:1.7;">${esc(game.description)}</p>
      </div>` : ''}

    <button
      class="btn btn-gold btn-full btn-lg"
      onclick="handleCardAction('${esc(game.id)}'); closeGameDetailModal();"
      style="margin-top:0.5rem; font-weight:800;"
    >
      <i class="fas ${inCart ? 'fa-check' : 'fa-cart-plus'}"></i>
      ${inCart ? 'في السلة — افتح السلة' : 'إضافة إلى سلة المشتريات'}
    </button>
  `;

  overlay.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeGameDetailModal() {
  const overlay = document.getElementById('gameDetailOverlay');
  if (overlay) overlay.classList.remove('active');
  document.body.style.overflow = '';
}

function handleGameDetailOverlayClick(e) {
  if (e.target.id === 'gameDetailOverlay') closeGameDetailModal();
}

// ── زر الرجوع بالموبايل يسد النافذة المفتوحة بدل ما يطلع من الصفحة ──
function setupBackButton() {
  const layers = [cartOverlay, document.getElementById('gameDetailOverlay'), trailerOverlay].filter(Boolean);
  const anyOpen = () => layers.some(l => l.classList.contains('active'));
  let pushed = false, ownBack = false;

  const sync = () => {
    const open = anyOpen();
    document.body.style.overflow = open ? 'hidden' : '';
    if (open && !pushed && !ownBack) { pushed = true; history.pushState({ nlLayer: 1 }, ''); }
    else if (!open && pushed) {
      pushed = false; ownBack = true;
      history.back();
      setTimeout(() => { if (ownBack) { ownBack = false; sync(); } }, 400);
    }
  };
  const watcher = new MutationObserver(sync);
  layers.forEach(l => watcher.observe(l, { attributes: true, attributeFilter: ['class'] }));

  window.addEventListener('popstate', () => {
    if (ownBack) { ownBack = false; sync(); return; }
    if (!pushed) return;
    pushed = false;
    closeCart(); closeGameDetailModal(); closeTrailerModal();
  });
}

// ── Search & Filter Listeners ─────────────────────────────────
function setupListeners() {
  // Live search in navbar
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      searchQuery = e.target.value.trim();
      if (searchClearBtn) {
        searchClearBtn.style.display = searchQuery ? 'flex' : 'none';
      }
      const started = Boolean(searchQuery) && !document.body.classList.contains('is-searching');
      document.body.classList.toggle('is-searching', Boolean(searchQuery));
      renderGames(true);
      if (started || searchQuery) window.scrollTo(0, 0);
    });
  }

  setupBackButton();

  // Close modals on Escape
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (cartOverlay && cartOverlay.classList.contains('active')) closeCart();
      const detailOverlay = document.getElementById('gameDetailOverlay');
      if (detailOverlay && detailOverlay.classList.contains('active')) closeGameDetailModal();
      if (trailerOverlay && trailerOverlay.classList.contains('active')) closeTrailerModal();
    }
  });
}

// ── Toast Notifications ───────────────────────────────────────
function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  container.replaceChildren(); // رسالة وحدة بالشاشة، ما تتراكم
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
  toast.innerHTML = `<i class="fas ${icons[type] || 'fa-check-circle'}"></i> `;
  toast.append(msg);
  container.appendChild(toast);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => toast.classList.add('show'));
  });

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 400);
  }, 3200);
}

// ── PWA Installation Logic ────────────────────────────────────
// The browser never allows a silent install: the user must tap "Install".
// So the goal is to show the install bar immediately (especially after a QR scan)
// and call the native install dialog with one tap.
const PWA_DISMISS_KEY = 'nl_pwa_dismissed_at';
const PWA_DISMISS_MS  = 24 * 60 * 60 * 1000; // hide for 1 day after the user closes it

function pwaIsStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
function pwaIsIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
         (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function pwaIsInAppBrowser() {
  return /FBAN|FBAV|Instagram|Snapchat|TikTok|Line\/|Telegram|WhatsApp|; wv\)/i.test(navigator.userAgent);
}
function pwaCameFromQR() {
  return new URLSearchParams(location.search).get('source') === 'qr';
}

function showPWABanner() {
  const banner = document.getElementById('pwaInstallBanner');
  if (!banner || pwaIsStandalone()) return;
  banner.style.display = 'block';
  requestAnimationFrame(() => requestAnimationFrame(() => { banner.style.transform = 'translateY(0)'; }));
}
function hidePWABanner() {
  const banner = document.getElementById('pwaInstallBanner');
  if (!banner) return;
  banner.style.transform = 'translateY(110%)';
  setTimeout(() => { banner.style.display = 'none'; }, 450);
}
function dismissPWABanner() {
  try { localStorage.setItem(PWA_DISMISS_KEY, String(Date.now())); } catch (e) {}
  hidePWABanner();
}

function showPWAHelp() {
  const help = document.getElementById('pwaHelp');
  if (!help) return;
  let html;
  if (pwaIsInAppBrowser()) {
    html = '⚠️ أنت فاتح الرابط من داخل تطبيق (كاميرا / واتساب...) والتثبيت غير متاح هنا.<br>اضغط <b>⋮</b> أو <b>مشاركة</b> ثم <b>«فتح في المتصفح»</b> (Chrome / Safari) وبعدها اضغط تثبيت.';
  } else if (pwaIsIOS()) {
    html = '📱 على الآيفون (من Safari):<br>1) اضغط زر المشاركة <i class="fas fa-arrow-up-from-bracket"></i> بالأسفل<br>2) اختر <b>«إضافة إلى الشاشة الرئيسية»</b><br>3) اضغط <b>إضافة</b>';
  } else {
    html = '📱 على الأندرويد (Chrome):<br>1) اضغط النقاط الثلاث <b>⋮</b> أعلى المتصفح<br>2) اختر <b>«تثبيت التطبيق»</b> أو <b>«إضافة إلى الشاشة الرئيسية»</b>';
  }
  help.innerHTML = html;
  help.style.display = 'block';
}

function triggerPWAInstall() {
  const promptEvent = window.__pwaPrompt;
  if (!promptEvent) { showPWAHelp(); return; }   // iOS, in-app browsers, or prompt not offered yet
  promptEvent.prompt();
  promptEvent.userChoice.then(choice => {
    window.__pwaPrompt = null;
    if (choice.outcome === 'accepted') {
      hidePWABanner();
      showToast('جاري تثبيت التطبيق... 🎉');
    }
  });
}

window.addEventListener('appinstalled', () => {
  window.__pwaPrompt = null;
  hidePWABanner();
  showToast('تم تثبيت التطبيق بنجاح! 🎉');
});

(function initPWAInstallBanner() {
  if (pwaIsStandalone()) return;            // already running as the installed app

  // Visitors who scanned the QR always see the bar; others only if they did not close it recently
  let dismissedRecently = false;
  try {
    const t = parseInt(localStorage.getItem(PWA_DISMISS_KEY) || '0', 10);
    dismissedRecently = t && (Date.now() - t) < PWA_DISMISS_MS;
  } catch (e) {}
  if (dismissedRecently && !pwaCameFromQR()) return;

  // Show the install bar right away; games keep loading underneath
  setTimeout(showPWABanner, 400);

  // iPhone/in-app browsers never fire beforeinstallprompt -> show the steps directly after a QR scan
  if (pwaCameFromQR() && (pwaIsIOS() || pwaIsInAppBrowser())) {
    setTimeout(showPWAHelp, 900);
  }
})();
