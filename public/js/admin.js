/* ============================================================
   NewLife — admin.js  (Admin dashboard)
   ============================================================ */

// ── حماية: أي نص جاي من الزبون أو قاعدة البيانات ينعرض كنص وليس ككود ──
function esc(v) {
  return String(v ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}
// قيمة آمنة داخل onclick="fn(...)"
const jsArg = v => esc(JSON.stringify(String(v ?? '')));

// ── Auth ──────────────────────────────────────────────────────
let token = localStorage.getItem('nl_admin_token');
if (!token) window.location.href = '/login.html';

// ── State ─────────────────────────────────────────────────────
let allGames     = [];
let allOrders    = [];
let allCustomers = [];
let currentTab   = 'dashboard';
let orderFilter  = 'all';

// ── حساب مجموع الأحجام ───────────────────────────────────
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
  const hasSizes = games.some(g => (g.size || g.gameSize || '') && parseSizeToGB(g.size || g.gameSize || '') > 0);
  if (!hasSizes) return null;
  const total = games.reduce((s, g) => s + parseSizeToGB(g.size || g.gameSize || ''), 0);
  if (total === 0) return null;
  if (total >= 1024) return `${(total / 1024).toFixed(1)} TB`;
  if (total < 1) return `${Math.round(total * 1024)} MB`;
  return `${Number.isInteger(total) ? total : total.toFixed(1)} GB`;
}

// ── Fetch Interceptor (JWT) ───────────────────────────────────
const _fetch = window.fetch;
window.fetch = async function(...args) {
  let [url, cfg] = args;
  if (typeof url === 'string' && url.startsWith('/api/') && !url.includes('/auth/')) {
    cfg = cfg || {};
    cfg.headers = cfg.headers || {};
    cfg.headers['Authorization'] = 'Bearer ' + token;
  }
  const res = await _fetch(url, cfg);
  if (res.status === 401 || res.status === 403) {
    localStorage.removeItem('nl_admin_token');
    window.location.href = '/login.html';
  }
  return res;
};

// ── Tab Switching ─────────────────────────────────────────────
function switchTab(tabId, el) {
  // Nav items
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');

  // Content sections
  document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));
  const section = document.getElementById(tabId + 'Tab');
  if (section) section.classList.add('active');

  // Header
  const titles = {
    dashboard: 'لوحة القيادة',
    orders:    'الطلبات',
    games:     'إدارة الألعاب',
    customers: 'الزبائن'
  };
  document.getElementById('pageTitle').textContent = titles[tabId] || tabId;

  const addBtn = document.getElementById('addGameBtn');
  if (addBtn) addBtn.style.display = tabId === 'games' ? 'flex' : 'none';

  currentTab = tabId;
  loadData();
  closeSidebar();
}

// ── Load Data & Polling ───────────────────────────────────────
let pollingInterval = null;
let lastKnownPendingIds = new Set();

async function loadData() {
  try {
    const promises = [];

    if (allGames.length === 0 || ['dashboard', 'games'].includes(currentTab)) {
      promises.push(
        fetch('/api/games?limit=2000').then(r => r.json()).then(d => {
          allGames = d.data || [];
          if (currentTab === 'games') renderGames();
        })
      );
    }

    if (['dashboard', 'orders'].includes(currentTab)) {
      promises.push(
        fetch('/api/orders').then(r => r.json()).then(d => {
          allOrders = d.data || d.orders || d || [];
          if (currentTab === 'orders') renderOrders();
        })
      );
    }

    if (['dashboard', 'customers'].includes(currentTab)) {
      promises.push(
        fetch('/api/customers').then(r => r.json()).then(d => {
          allCustomers = d.data || d || [];
          if (currentTab === 'customers') renderCustomers();
        })
      );
    }

    await Promise.all(promises);

    if (currentTab === 'dashboard') {
      updateDashboardStats();
      renderRecentOrders();
    }

    if (!pollingInterval) initPolling();

  } catch (e) {
    console.error('[Admin] loadData error', e);
    showToast('خطأ في جلب البيانات', 'error');
  }
}

function initPolling() {
  if (pollingInterval) clearInterval(pollingInterval);
  allOrders.filter(o => o.status === 'pending').forEach(o => lastKnownPendingIds.add(o.id || o.order_id || o.orderId));

  pollingInterval = setInterval(async () => {
    try {
      const res = await fetch('/api/orders');
      if (!res.ok) return;
      const data = await res.json();
      const freshOrders = data.data || data.orders || data || [];
      const freshPending = freshOrders.filter(o => o.status === 'pending');
      
      let newOrdersCount = 0;
      freshPending.forEach(o => {
        const id = o.id || o.order_id || o.orderId;
        if (!lastKnownPendingIds.has(id)) {
          newOrdersCount++;
          lastKnownPendingIds.add(id);
        }
      });

      if (newOrdersCount > 0) {
        playNotificationSound();
        showToast(`🔔 تنبيه: تم استلام ${newOrdersCount} طلب جديد!`, 'info');
      }

      // Create a hash of orders to check for meaningful changes (status, total, games count, or updates)
      const orderHash = o => [
        o.id || o.order_id || o.orderId,
        o.status,
        o.totalPrice || o.total_price || 0,
        (o.games || []).length,
        o.updatedAt || o.updated_at || ''
      ].join('_');
      const currentHash = allOrders.map(orderHash).join('|');
      const freshHash = freshOrders.map(orderHash).join('|');

      if (currentHash !== freshHash) {
        allOrders = freshOrders;
        if (currentTab === 'orders') renderOrders();
        if (currentTab === 'dashboard') {
          updateDashboardStats();
          renderRecentOrders();
        } else {
          updateDashboardStats();
        }
      }
    } catch (e) {}
  }, 15000); // 15 seconds
}

function playNotificationSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(800, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) {}
}

// ── Dashboard Stats ───────────────────────────────────────────
function updateDashboardStats() {
  const pending   = allOrders.filter(o => o.status === 'pending').length;
  const completed = allOrders.filter(o => o.status === 'delivered').length;

  setEl('statGames',           allGames.length);
  setEl('statPendingOrders',   pending);
  setEl('statCompletedOrders', completed);
  setEl('statCustomers',       allCustomers.length);

  // Pending badge on nav
  const badge = document.getElementById('pendingBadge');
  if (badge) {
    badge.textContent = pending;
    badge.style.display = pending > 0 ? 'inline-flex' : 'none';
  }

  if (currentTab === 'dashboard') {
    renderDashboardCharts();
    renderTopGames();
  }
}

let salesChartInstance = null;
let statusChartInstance = null;

function renderDashboardCharts() {
  if (typeof Chart === 'undefined') return;

  const salesCtx = document.getElementById('salesChart');
  if (salesCtx) {
    const last7Days = [];
    const salesData = [];
    
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toLocaleDateString('ar-IQ', { month: 'short', day: 'numeric' });
      last7Days.push(dateStr);
      
      let dayTotal = 0;
      allOrders.forEach(o => {
        const orderDate = new Date(o.createdAt || o.created_at || o.date);
        if (
          orderDate.getDate() === d.getDate() &&
          orderDate.getMonth() === d.getMonth() &&
          orderDate.getFullYear() === d.getFullYear() &&
          o.status !== 'cancelled'
        ) {
          const price = parseFloat(o.totalPrice || o.total_price || o.total || 0);
          const disc  = parseFloat(o.discount || 0);
          dayTotal += Math.max(0, price - disc);
        }
      });
      salesData.push(dayTotal);
    }

    if (salesChartInstance) salesChartInstance.destroy();
    salesChartInstance = new Chart(salesCtx, {
      type: 'bar',
      data: {
        labels: last7Days,
        datasets: [{
          label: 'المبيعات (دينار)',
          data: salesData,
          backgroundColor: '#7c3aed',
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a1a1aa', font: { family: 'Space Grotesk' } } },
          x: { grid: { display: false }, ticks: { color: '#a1a1aa', font: { family: 'Cairo' } } }
        }
      }
    });
  }

  const statusCtx = document.getElementById('statusChart');
  if (statusCtx) {
    let pending = 0, confirmed = 0, delivered = 0, cancelled = 0;
    allOrders.forEach(o => {
      if (o.status === 'pending') pending++;
      else if (o.status === 'confirmed') confirmed++;
      else if (o.status === 'delivered') delivered++;
      else if (o.status === 'cancelled') cancelled++;
    });

    if (statusChartInstance) statusChartInstance.destroy();
    statusChartInstance = new Chart(statusCtx, {
      type: 'doughnut',
      data: {
        labels: ['قيد الانتظار', 'مؤكد', 'مكتمل', 'ملغي'],
        datasets: [{
          data: [pending, confirmed, delivered, cancelled],
          backgroundColor: ['#f59e0b', '#3b82f6', '#10b981', '#ef4444'],
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: { position: 'bottom', labels: { color: '#e4e4e7', font: { family: 'Cairo' } } }
        }
      }
    });
  }
}


function setEl(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ── Recent Orders (Dashboard) ─────────────────────────────────
function renderRecentOrders() {
  const tbody = document.getElementById('recentOrdersBody');
  if (!tbody) return;

  const recent = [...allOrders]
    .sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0))
    .slice(0, 8);

  if (recent.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--clr-text-muted);">لا توجد طلبات حتى الآن</td></tr>`;
    return;
  }

  tbody.innerHTML = recent.map(o => orderRow(o, false)).join('');
}

// ── Orders Table ──────────────────────────────────────────────
let ordersSearchQ = '';

function renderOrders() {
  const tbody = document.getElementById('ordersTableBody');
  if (!tbody) return;

  const q = ordersSearchQ.toLowerCase();
  const filtered = allOrders.filter(o => {
    const matchStatus = orderFilter === 'all' || o.status === orderFilter;
    const custName  = (o.customerName || o.customer_name || '').toLowerCase();
    const custPhone = String(o.customerPhone || o.customer_phone || '');
    const ordId     = String(o.orderId || o.order_id || o.id || '').toLowerCase();
    const matchSearch = !q ||
      custName.includes(q) ||
      custPhone.includes(q) ||
      (/^0\d{10}$/.test(q) && custPhone.replace(/\D/g, '').slice(-10) === q.slice(1)) ||
      ordId.includes(q);
    return matchStatus && matchSearch;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--clr-text-muted);">لا توجد نتائج</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0))
    .map(o => orderRow(o, true))
    .join('');
}

function orderRow(o, showActions) {
  const id            = o.orderId || o.order_id || o.id;
  const customerName  = o.customerName || o.customer_name || 'زبون';
  const customerPhone = o.customerPhone || o.customer_phone || '';
  const totalPrice    = parseFloat(o.totalPrice || o.total_price || o.total || 0);
  const discount      = parseFloat(o.discount || 0);
  const finalPrice    = Math.max(0, totalPrice - discount);
  const status        = o.status || 'pending';
  const s             = STATUS_MAP[status] || STATUS_MAP.pending;
  const dateObj       = new Date(o.createdAt || o.created_at || o.date);
  const date          = isNaN(dateObj.getTime()) ? 'اليوم' : dateObj.toLocaleDateString('ar-IQ');

  return `<tr>
    <td class="td-id">#${esc(id)}</td>
    <td class="td-customer"><strong>${esc(customerName)}</strong><small>${esc(customerPhone)}</small></td>
    <td style="color:var(--clr-text-muted);font-size:0.82rem;">${date}</td>
    <td class="td-amount">
      ${discount > 0 ? `
        <span style="font-size:0.72rem;color:var(--clr-text-muted);text-decoration:line-through;display:block;">${totalPrice.toLocaleString()}</span>
        <span style="color:var(--clr-gold);font-weight:800;">${finalPrice.toLocaleString()}</span>
        <span style="font-size:0.65rem;color:var(--clr-success);display:block;">خصم ${discount.toLocaleString()} د</span>
      ` : `${finalPrice.toLocaleString()}`}
      <span style="font-size:0.72rem;font-weight:500;">دينار</span>
    </td>
    <td><span class="badge ${s.cls}">${s.label}</span></td>
    ${showActions ? `<td class="td-actions">
      <div style="display:flex;gap:0.35rem;align-items:center;">
        <button class="btn btn-ghost btn-sm" onclick="viewOrder('${esc(id)}')" title="عرض التفاصيل والتعديل">
          <i class="fas fa-eye"></i>
        </button>
        <button class="btn btn-sm" style="background:#25D366;color:white;border:none;padding:0.35rem 0.6rem;border-radius:var(--radius-sm);" onclick="sendWhatsAppNotification('${esc(id)}')" title="إرسال رسالة واتساب للزبون">
          <i class="fab fa-whatsapp"></i>
        </button>
        <button class="btn btn-sm" style="background:rgba(245,158,11,0.15);color:var(--clr-gold);border:1px solid rgba(245,158,11,0.3);padding:0.35rem 0.6rem;border-radius:var(--radius-sm);" onclick="printOrderReceipt('${esc(id)}')" title="طباعة وصل الاستلام (فاتورة)">
          <i class="fas fa-print"></i>
        </button>
      </div>
    </td>` : ''}
  </tr>`;
}

function filterOrders(q) {
  ordersSearchQ = q;
  renderOrders();
}

function setOrderFilter(status, el) {
  orderFilter = status;
  document.querySelectorAll('[data-status]').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
  renderOrders();
}

const STATUS_MAP = {
  pending:   { label: 'قيد الانتظار', cls: 'badge-pending' },
  confirmed: { label: 'مؤكد',         cls: 'badge-confirmed' },
  delivered: { label: 'مكتمل',        cls: 'badge-delivered' },
  cancelled: { label: 'ملغي',         cls: 'badge-cancelled' }
};

// ── View & Edit Order Modal ──────────────────────────────────
function viewOrder(id) {
  const o = allOrders.find(x => (x.orderId || x.order_id || x.id) === id);
  if (!o) return;

  const orderId       = o.orderId || o.order_id || o.id;
  const customerName  = o.customerName || o.customer_name || 'زبون';
  const customerPhone = o.customerPhone || o.customer_phone || '';
  const totalPrice    = parseFloat(o.totalPrice || o.total_price || o.total || 0);
  const status        = o.status || 'pending';
  const s             = STATUS_MAP[status] || STATUS_MAP.pending;

  document.getElementById('orderModalId').textContent = '#' + orderId;

  const completedGames = o.completedGames || o.completed_games || [];
  const cancelledGames = o.cancelledGames || o.cancelled_games || [];
  
  const totalGames     = (o.games || []).length;
  const cancelledCount = cancelledGames.length;
  const validGames     = Math.max(1, totalGames - cancelledCount);
  
  const completedCount = (o.games || []).filter(g => completedGames.includes(g.id || g.name || g.nameAr)).length;
  const progressPct    = totalGames > 0 ? Math.min(100, Math.round((completedCount / validGames) * 100)) : 0;

  const content = `
    <div class="order-detail-section">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h4>معلومات الزبون</h4>
        <button class="btn btn-ghost btn-sm" onclick="editOrderModal('${esc(orderId)}')" style="color:var(--clr-gold);font-size:0.8rem;">
          <i class="fas fa-edit"></i> تعديل بيانات الطلب
        </button>
      </div>
      <div style="display:flex;flex-direction:column;gap:0.5rem;font-size:0.9rem;margin-top:0.5rem;">
        <div><i class="fas fa-user" style="color:var(--clr-primary-light);width:18px;margin-left:6px;"></i><strong>الاسم:</strong> ${esc(customerName)}</div>
        <div><i class="fas fa-phone" style="color:var(--clr-primary-light);width:18px;margin-left:6px;"></i><strong>الهاتف:</strong> ${esc(customerPhone)}</div>
        <div style="margin-top:0.25rem;"><strong>الحالة:</strong> <span class="badge ${s.cls}" style="margin-right:0.3rem;">${s.label}</span></div>
      </div>
    </div>

    <div class="order-detail-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.6rem;">
        <h4 style="margin:0;">تحديد الألعاب المنجزة (${completedCount} / ${totalGames})</h4>
        <span style="font-size:0.8rem;font-weight:700;color:var(--clr-gold);">${progressPct}% مكتمل</span>
      </div>

      <!-- Progress Bar -->
      <div style="width:100%;height:8px;background:var(--clr-surface-2);border-radius:10px;overflow:hidden;margin-bottom:0.8rem;">
        <div style="width:${progressPct}%;height:100%;background:linear-gradient(90deg, #7c3aed, #f59e0b);transition:width 0.3s ease;"></div>
      </div>

      <div style="display:flex;flex-direction:column;gap:0.75rem;">
        ${(() => {
          // تجميع الألعاب حسب رقم الهارد لتسهيل التنصيب السريع بدون فصل وربط الهاردات عشوائياً
          const byDrive = {};
          (o.games || []).forEach(g => {
            const catalogGame = allGames.find(ag => ag.id === g.id || ag.name === g.name || ag.nameAr === (g.name_ar || g.nameAr));
            const hd = g.hardDrive || g.hard_drive || (catalogGame && catalogGame.hardDrive) || '1';
            if (!byDrive[hd]) byDrive[hd] = [];
            byDrive[hd].push({ ...g, _catalogGame: catalogGame, _hd: hd });
          });

          const sortedDrives = Object.keys(byDrive).sort((a, b) => Number(a) - Number(b));
          return sortedDrives.map(hd => {
            const driveGames = byDrive[hd];
            const driveDoneCount = driveGames.filter(g => completedGames.includes(g.id || g.name || g.nameAr)).length;
            const allDriveDone = driveDoneCount === driveGames.length && driveGames.length > 0;

            const gamesHtml = driveGames.map(g => {
              const gId   = g.id || g.name || g.nameAr;
              const isDone = completedGames.includes(gId);

              const cancelledGamesArr = o.cancelledGames || o.cancelled_games || [];
              const cancelObj = cancelledGamesArr.find(x => x.id === gId);
              const isCancelled = !!cancelObj;

              const catalogGame = g._catalogGame;
              const gameSize = g.size || (catalogGame && catalogGame.size) || '';

              let borderColor = 'var(--clr-border-light)';
              if (isDone) borderColor = 'rgba(34,197,94,0.3)';
              else if (isCancelled) borderColor = 'rgba(239,68,68,0.3)';

              return `
                <div class="order-game-item" style="display:flex;flex-direction:column;gap:0.4rem;padding:0.65rem 0.8rem;background:var(--clr-surface-2);border-radius:var(--radius-md);border:1px solid ${borderColor};">
                  <div style="display:flex;align-items:center;justify-content:space-between;">
                    <label style="display:flex;align-items:center;gap:0.6rem;cursor:${isCancelled ? 'not-allowed' : 'pointer'};flex:1;margin:0;opacity:${isCancelled ? '0.6' : '1'}">
                      <input type="checkbox" ${isDone ? 'checked' : ''} ${isCancelled ? 'disabled' : ''}
                        onchange="toggleGameCompleted('${esc(orderId)}', ${jsArg(gId)}, this.checked)"
                        style="width:18px;height:18px;cursor:pointer;accent-color:var(--clr-gold);">
                      <span style="font-size:0.92rem;font-weight:${isDone ? '700' : '500'};color:${isDone ? 'var(--clr-success)' : isCancelled ? 'var(--clr-danger)' : 'var(--clr-text)'};text-decoration:${isDone || isCancelled ? 'line-through' : 'none'};">
                        ${esc(g.name_ar || g.nameAr || g.name)}
                      </span>
                    </label>
                    <div style="display:flex;align-items:center;gap:0.5rem;">
                      ${gameSize ? `<span style="font-size:0.72rem;background:rgba(124,58,237,0.15);color:var(--clr-primary-light);border-radius:4px;padding:0.15rem 0.45rem;font-weight:600;"><i class="fas fa-hdd" style="font-size:0.62rem;margin-left:2px;"></i>${esc(gameSize)}</span>` : ''}
                      ${isCancelled ?
                        `<button class="btn btn-ghost btn-sm" style="color:var(--clr-text-muted);padding:0.2rem 0.4rem;" onclick="toggleGameCancelled('${esc(orderId)}', ${jsArg(gId)}, true)" title="تراجع عن الإلغاء"><i class="fas fa-undo"></i></button>` :
                        `<button class="btn btn-ghost btn-sm" style="color:var(--clr-danger);padding:0.2rem 0.4rem;" onclick="toggleGameCancelled('${esc(orderId)}', ${jsArg(gId)})" title="إلغاء اللعبة"><i class="fas fa-times"></i></button>`
                      }
                    </div>
                  </div>
                  ${isCancelled ? `<div style="font-size:0.8rem;color:var(--clr-danger);background:rgba(239,68,68,0.1);padding:0.3rem 0.5rem;border-radius:4px;"><i class="fas fa-info-circle"></i> تم الإلغاء: ${esc(cancelObj.reason)}</div>` : ''}
                </div>
              `;
            }).join('');

            return `
              <div style="background:rgba(255,255,255,0.02); border:1px solid ${allDriveDone ? 'rgba(34,197,94,0.35)' : 'var(--clr-border-light)'}; border-radius:var(--radius-md); padding:0.65rem;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem; padding:0 0.25rem;">
                  <span style="font-size:0.84rem; font-weight:800; color:${allDriveDone ? 'var(--clr-success)' : 'var(--clr-gold)'};">
                    <i class="fas fa-hdd" style="margin-left:5px;"></i>هارد رقم ${esc(hd)} (${driveGames.length} ألعاب)
                  </span>
                  <span style="font-size:0.75rem; color:var(--clr-text-muted);">${driveDoneCount}/${driveGames.length} منجز</span>
                </div>
                <div style="display:flex; flex-direction:column; gap:0.4rem;">
                  ${gamesHtml}
                </div>
              </div>
            `;
          }).join('');
        })()}
      </div>

      ${(() => {
        const gamesWithSize = (o.games || []).filter(g => !cancelledGames.some(c => c.id === (g.id || g.name || g.nameAr))).map(g => {
          const cg = allGames.find(ag => ag.id === g.id || ag.name === g.name);
          return { ...g, size: g.size || (cg && cg.size) || '' };
        });
        const totalSize = formatTotalSize(gamesWithSize);
        const totalGB = gamesWithSize.reduce((s, g) => s + parseSizeToGB(g.size || ''), 0);

        let capacityAnalysisHtml = '';
        if (totalGB > 0) {
          let targetDrive = 500;
          let usableSpace = 400;
          if (totalGB > 400) { targetDrive = 1000; usableSpace = 850; }

          const fillPct = Math.min(100, Math.round((totalGB / usableSpace) * 100));
          const remainingGB = Math.max(0, Math.round(usableSpace - totalGB));
          const isOver = totalGB > usableSpace;

          capacityAnalysisHtml = `
            <div style="background:rgba(20,184,166,0.08);border:1px solid rgba(20,184,166,0.25);border-radius:var(--radius-md);padding:0.75rem 1rem;margin-top:0.6rem;">
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.85rem;margin-bottom:0.4rem;">
                <span><i class="fas fa-microchip" style="color:var(--clr-teal);margin-left:4px;"></i><strong>تحليل السعة التقديري:</strong> هارد ${targetDrive >= 1000 ? (targetDrive/1000) + 'TB' : targetDrive + 'GB'}</span>
                <strong style="color:${isOver ? 'var(--clr-danger)' : 'var(--clr-teal)'};">${fillPct}% ممتلئ</strong>
              </div>
              <div style="width:100%;height:7px;background:rgba(255,255,255,0.08);border-radius:4px;overflow:hidden;">
                <div style="width:${fillPct}%;height:100%;background:${isOver ? 'var(--clr-danger)' : 'linear-gradient(90deg, #14b8a6, #f59e0b)'};"></div>
              </div>
              <div style="font-size:0.78rem;color:var(--clr-text-muted);margin-top:0.35rem;display:flex;justify-content:space-between;">
                <span>إجمالي الحجم: ${totalGB.toFixed(1)} GB</span>
                <span>${isOver ? '⚠️ يتجاوز السعة الموصى بها!' : `المساحة المتبقية تقريباً: ~${remainingGB} GB`}</span>
              </div>
            </div>`;
        }

        return totalSize ? `
          <div style="display:flex;align-items:center;justify-content:space-between;background:rgba(124,58,237,0.08);border:1px solid rgba(124,58,237,0.2);border-radius:var(--radius-md);padding:0.55rem 0.85rem;margin-top:0.6rem;">
            <span style="font-size:0.88rem;color:var(--clr-text-muted);"><i class="fas fa-hdd" style="margin-left:6px;color:var(--clr-primary-light);"></i>إجمالي حجم الألعاب</span>
            <strong style="font-size:1rem;color:var(--clr-primary-light);">${totalSize}</strong>
          </div>
          ${capacityAnalysisHtml}` : '';
      })()}
    </div>

    <div class="order-detail-section" style="background:rgba(245,158,11,0.06);border:1px solid rgba(245,158,11,0.15);">
      <h4>المجموع الكلي</h4>
      ${o.discount > 0 ? `
        <div style="font-size:0.9rem;color:var(--clr-text-muted);text-decoration:line-through;">
          المبلغ الأصلي: ${totalPrice.toLocaleString()} دينار
        </div>
        <div style="font-size:0.9rem;color:var(--clr-success);margin-bottom:0.2rem;">
          الخصم: ${o.discount.toLocaleString()} دينار
        </div>
      ` : ''}
      <div style="font-size:1.35rem;font-weight:800;color:var(--clr-gold);">
        ${Math.max(0, totalPrice - (o.discount || 0)).toLocaleString()} دينار
      </div>
    </div>

    ${o.notes ? `<div class="order-detail-section">
      <h4>الملاحظات</h4>
      <p style="font-size:0.88rem;color:var(--clr-text-muted);">${esc(o.notes)}</p>
    </div>` : ''}
    
    <div class="order-detail-section">
      <h4>ملاحظات ترسل للزبون (واتساب)</h4>
      <textarea id="whatsappCustomerNotes" class="form-input" rows="2" placeholder="اكتب ملاحظات إضافية ترسل للزبون مع رسالة الجاهزية..."></textarea>
    </div>
  `;

  document.getElementById('orderDetailsContent').innerHTML = content;

  // Actions
  let actions = `<button class="btn btn-ghost" onclick="closeOrderModal()" style="flex:1;min-width:45%;">إغلاق</button>`;
  actions += `
    <button class="btn" style="background:#25D366;color:white;font-weight:700;flex:1;min-width:45%;" onclick="sendWhatsAppNotification('${esc(orderId)}')">
      <i class="fab fa-whatsapp"></i> إرسال واتساب
    </button>
    <button class="btn btn-gold" style="flex:1;min-width:45%;font-weight:700;" onclick="printOrderReceipt('${esc(orderId)}')" title="طباعة وصل استلام حراري للزبون">
      <i class="fas fa-print"></i> طباعة الوصل (فاتورة)
    </button>`;

  if (status === 'pending') {
    actions += `
      <button class="btn btn-primary" style="flex:1;min-width:45%;" onclick="updateOrderStatus('${esc(orderId)}','confirmed')">
        <i class="fas fa-check"></i> تأكيد الطلب
      </button>
      <button class="btn btn-danger" style="flex:1;min-width:45%;" onclick="updateOrderStatus('${esc(orderId)}','cancelled')">
        <i class="fas fa-times"></i> إلغاء الطلب
      </button>`;
  } else if (status === 'confirmed') {
    actions += `
      <button class="btn btn-primary" style="flex:1;min-width:100%;" onclick="updateOrderStatus('${esc(orderId)}','delivered')">
        <i class="fas fa-flag-checkered"></i> تم التثبيت والتسليم
      </button>`;
  }

  // Delete button always visible to admin
  actions += `
    <button class="btn btn-danger" onclick="deleteOrder('${esc(orderId)}')" title="حذف الطلب نهائياً" style="width:100%;background:rgba(239,68,68,0.2);color:var(--clr-danger);border:1px solid rgba(239,68,68,0.3);">
      <i class="fas fa-trash-alt"></i> حذف الطلب نهائياً
    </button>`;

  const actionsContainer = document.getElementById('orderModalActions');
  actionsContainer.style.display = 'flex';
  actionsContainer.style.flexWrap = 'wrap';
  actionsContainer.style.gap = '8px';
  actionsContainer.innerHTML = actions;
  
  document.getElementById('orderModal').classList.add('active');
}

// ── Delete Order ──────────────────────────────────────────────
async function deleteOrder(orderId) {
  if (!confirm(`هل أنت متأكد من حذف الطلب #${orderId} نهائياً؟\nلا يمكن التراجع عن هذا الإجراء!`)) return;

  try {
    const token = localStorage.getItem('nl_admin_token');
    const res = await fetch(`/api/orders/${orderId}`, {
      method:  'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error();
    showToast('تم حذف الطلب بنجاح 🗑️');
    closeOrderModal();
    allOrders = allOrders.filter(o => (o.orderId || o.order_id || o.id) !== orderId);
    renderOrders();
  } catch {
    showToast('فشل حذف الطلب', 'error');
  }
}

async function toggleGameCompleted(orderId, gameId, isChecked) {
  const o = allOrders.find(x => (x.orderId || x.order_id || x.id) === orderId);
  if (!o) return;

  let completedGames = [...(o.completedGames || o.completed_games || [])];
  if (isChecked) {
    if (!completedGames.includes(gameId)) completedGames.push(gameId);
  } else {
    completedGames = completedGames.filter(id => id !== gameId);
  }

  o.completedGames = completedGames;
  o.completed_games = completedGames;

  try {
    const res = await fetch(`/api/orders/${orderId}`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ completedGames })
    });
    if (!res.ok) throw new Error();
    
    const totalGames = (o.games || []).length;
    const cancelledIds = new Set((o.cancelledGames || o.cancelled_games || []).map(x => x.id));
    const validGames = Math.max(1, totalGames - cancelledIds.size);
    const activeDoneCount = (o.games || []).filter(g => {
      const gId = g.id || g.name || g.nameAr;
      return !cancelledIds.has(gId) && completedGames.includes(gId);
    }).length;

    if (activeDoneCount >= validGames && totalGames > 0) {
      showToast('🎉 تم تثبيت وإنجاز جميع ألعاب الطلب (بما فيها الملغاة)!');
      if (confirm('تهانينا! تم إنجاز جميع الألعاب. هل تريد تحويل حالة الطلب إلى "مكتمل" وإرسال رسالة إشعار للزبون عبر الواتساب؟')) {
        updateOrderStatus(orderId, 'delivered');
      } else {
        viewOrder(orderId);
      }
    } else {
      showToast(isChecked ? 'تم تحديد اللعبة كـ مكتملة ✅' : 'تم إلغاء تحديد اللعبة');
      viewOrder(orderId);
    }
  } catch (e) {
    showToast('فشل حفظ حالة الإنجاز', 'error');
  }
}

async function toggleGameCancelled(orderId, gameId, undo = false) {
  const o = allOrders.find(x => (x.orderId || x.order_id || x.id) === orderId);
  if (!o) return;

  let cancelledGames = [...(o.cancelledGames || o.cancelled_games || [])];
  
  if (undo) {
    cancelledGames = cancelledGames.filter(x => x.id !== gameId);
  } else {
    const reason = prompt('يرجى كتابة سبب الإلغاء (مثلاً: غير متوفرة، الهارد ممتلئ):');
    if (reason === null) return; // User cancelled
    
    // Remove from completed if it was completed
    let completedGames = [...(o.completedGames || o.completed_games || [])];
    if (completedGames.includes(gameId)) {
      completedGames = completedGames.filter(id => id !== gameId);
      o.completedGames = completedGames;
      o.completed_games = completedGames;
      
      // Update completed games first
      await fetch(`/api/orders/${orderId}`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ completedGames })
      });
    }

    if (!cancelledGames.find(x => x.id === gameId)) {
      cancelledGames.push({ id: gameId, reason: reason || 'بدون سبب' });
    }
  }

  try {
    const res = await fetch(`/api/orders/${orderId}`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ cancelledGames })
    });
    if (!res.ok) throw new Error();
    // السيرفر هو الذي يحسب المبلغ الجديد بعد الإلغاء أو التراجع
    Object.assign(o, (await res.json()).order);
    
    showToast(undo ? 'تم التراجع عن الإلغاء ورجع مبلغ اللعبة' : 'تم إلغاء اللعبة وانخصم مبلغها من الطلب');
    if (currentTab === 'orders') renderOrders(); else renderRecentOrders();
    viewOrder(orderId);
  } catch (e) {
    showToast('فشل حفظ حالة الإلغاء', 'error');
  }
}

function editOrderModal(id) {
  const o = allOrders.find(x => (x.orderId || x.order_id || x.id) === id);
  if (!o) return;

  const currentName  = o.customerName || o.customer_name || '';
  const currentPhone = o.customerPhone || o.customer_phone || '';
  const currentNotes = o.notes || '';
  const currentTotal = parseFloat(o.totalPrice || o.total_price || o.total || 0);
  const currentDiscount = parseFloat(o.discount || 0);

  const content = `
    <div class="order-detail-section">
      <h4>تعديل بيانات الطلب</h4>
      <div class="form-group" style="margin-top:1rem;">
        <label>اسم الزبون</label>
        <input type="text" id="editOrderName" class="form-input" value="${esc(currentName)}">
      </div>
      <div class="form-group">
        <label>رقم الهاتف</label>
        <input type="text" id="editOrderPhone" class="form-input" value="${esc(currentPhone)}">
      </div>
      <div class="form-group">
        <label>المبلغ الكلي والخصم</label>
        <div style="display:flex; gap:10px;">
          <input type="number" id="editOrderTotal" class="form-input" value="${currentTotal}" placeholder="المبلغ الكلي">
          <input type="number" id="editOrderDiscount" class="form-input" value="${currentDiscount}" placeholder="الخصم (إن وجد)" style="border-color:var(--clr-gold);">
        </div>
      </div>
      <div class="form-group">
        <label>الملاحظات</label>
        <textarea id="editOrderNotes" class="form-input" rows="3">${esc(currentNotes)}</textarea>
      </div>
    </div>
  `;

  document.getElementById('orderDetailsContent').innerHTML = content;

  let actions = `
    <button class="btn btn-ghost" onclick="viewOrder('${esc(id)}')" style="flex:1;">إلغاء التعديل</button>
    <button class="btn btn-primary" onclick="submitOrderEdit('${esc(id)}')" style="flex:1;">
      <i class="fas fa-save"></i> حفظ التعديلات
    </button>
  `;
  document.getElementById('orderModalActions').innerHTML = actions;
}

function submitOrderEdit(id) {
  const newName = document.getElementById('editOrderName').value;
  const newPhone = document.getElementById('editOrderPhone').value;
  const newTotal = parseFloat(document.getElementById('editOrderTotal').value) || 0;
  const newDiscount = parseFloat(document.getElementById('editOrderDiscount').value) || 0;
  const newNotes = document.getElementById('editOrderNotes').value;

  updateOrderData(id, {
    customerName:  newName.trim(),
    customerPhone: newPhone.trim(),
    notes:         newNotes.trim(),
    totalPrice:    newTotal,
    discount:      newDiscount
  });
}

async function updateOrderData(id, updateData) {
  try {
    const res = await fetch(`/api/orders/${id}`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(updateData)
    });
    if (!res.ok) throw new Error();
    showToast('تم تعديل الطلب بنجاح! ✨');
    closeOrderModal();
    loadData();
  } catch (e) {
    showToast('فشل تعديل الطلب', 'error');
  }
}

function closeOrderModal() {
  document.getElementById('orderModal').classList.remove('active');
}

async function updateOrderStatus(id, status) {
  try {
    const res = await fetch(`/api/orders/${id}/status`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ status })
    });
    if (!res.ok) throw new Error();
    showToast('تم تحديث حالة الطلب');
    closeOrderModal();

    if (status === 'delivered' || status === 'confirmed') {
      const question = status === 'delivered'
        ? 'هل تريد إرسال إشعار جاهزية للزبون عبر الواتساب الآن؟'
        : 'هل تريد إبلاغ الزبون عبر الواتساب بأن طلبه تأكد؟';
      if (confirm(question)) {
        sendWhatsAppNotification(id, status);
      }
    }

    loadData();
  } catch {
    showToast('فشل تحديث الحالة', 'error');
  }
}

// ── WhatsApp Integration ──────────────────────────────────────
function formatWhatsAppPhone(phone) {
  let cleaned = (phone || '').replace(/[^0-9]/g, '');
  if (cleaned.startsWith('07')) {
    cleaned = '964' + cleaned.substring(1);
  } else if (cleaned.startsWith('7') && cleaned.length === 10) {
    cleaned = '964' + cleaned;
  }
  return cleaned;
}

function sendWhatsAppNotification(orderId, newStatus) {
  const o = allOrders.find(x => (x.orderId || x.order_id || x.id) === orderId);
  if (!o) return;

  const customerName  = o.customerName || o.customer_name || 'الزبون';
  const customerPhone = o.customerPhone || o.customer_phone || '';
  const totalPrice    = parseFloat(o.totalPrice || o.total_price || o.total || 0);
  const discount      = parseFloat(o.discount || 0);
  const finalPrice    = Math.max(0, totalPrice - discount);

  const phone = formatWhatsAppPhone(customerPhone);
  
  const completedGames = o.completedGames || o.completed_games || [];
  const cancelledGames = o.cancelledGames || o.cancelled_games || [];
  
  const status = newStatus || o.status || 'pending';
  const cancelledIds = new Set(cancelledGames.map(c => c.id));
  const activeGames = (o.games || []).filter(g => !cancelledIds.has(g.id || g.name || g.nameAr));
  const listOf = games => games.map(g => `• ${g.name_ar || g.nameAr || g.name}`).join('\n');

  // الرسالة حسب حالة الطلب
  let text = `أهلاً بك *${customerName}* 👋\n\n`;
  if (status === 'delivered') {
    text += `تم إكمال تجهيز وتثبيت ألعابك بنجاح في *مكتبة NewLife* 🎮:\n\n${listOf(activeGames)}\n\n`;
  } else if (status === 'confirmed') {
    const done = activeGames.filter(g => completedGames.includes(g.id || g.name || g.nameAr)).length;
    text += `تم تأكيد طلبك #${orderId} في *مكتبة NewLife* ✅\n\n${listOf(activeGames)}\n\n`;
    text += done > 0 ? `جاهز منها ${done} من ${activeGames.length} لحد الآن.\n\n` : '';
  } else if (status === 'cancelled') {
    text += `نعتذر، تم إلغاء طلبك #${orderId} في *مكتبة NewLife*.\n\n`;
  } else {
    text += `وصلنا طلبك #${orderId} في *مكتبة NewLife* 🎮 وراح نأكده قريباً:\n\n${listOf(activeGames)}\n\n`;
  }

  if (cancelledGames.length > 0) {
      const cancelledText = cancelledGames.map(cg => {
          const gameInfo = (o.games || []).find(g => (g.id || g.name || g.nameAr) === cg.id);
          const name = gameInfo ? (gameInfo.name_ar || gameInfo.nameAr || gameInfo.name) : cg.id;
          return `❌ ${name} (السبب: ${cg.reason})`;
      }).join('\n');
      text += `*الألعاب التي تم إلغاؤها:*\n${cancelledText}\n\n`;
  }
  
  const customerNotesEl = document.getElementById('whatsappCustomerNotes');
  if (customerNotesEl && customerNotesEl.value.trim() !== '') {
      text += `📝 *ملاحظة:* ${customerNotesEl.value.trim()}\n\n`;
  }

  if (status !== 'cancelled') {
    if (discount > 0) text += `🎁 *تم إضافة خصم خاص لك بقيمة ${discount.toLocaleString()} دينار!*\n`;
    text += `💰 المبلغ الكلي المطلوب: *${finalPrice.toLocaleString()} دينار*\n\n`;
  }
  if (status === 'delivered') text += '📌 يمكنك الحضور الآن لاستلام هاردك/جهازك.\n';
  else if (status !== 'cancelled') text += '⏳ راح نبلغك أول ما يجهز.\n';
  text += 'شكراً لتسوقك معنا! ❤️';

  const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank');
}

// ── Top Games Analytics ───────────────────────────────────────
async function renderTopGames() {
  const container = document.getElementById('topGamesList');
  if (!container) return;

  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const statsData = await res.json();
    const topGames = statsData.topGames || [];

    if (topGames.length === 0) {
      container.innerHTML = `<div style="grid-column:1/-1; color:var(--clr-text-muted); font-size:0.88rem; padding:1.5rem; text-align:center;">لا توجد طلبات كافية بعد لإظهار إحصائيات الألعاب الأكثر طلباً.</div>`;
      return;
    }

    const maxCount = Math.max(...topGames.map(g => g.count), 1);
    const medals = ['🥇', '🥈', '🥉'];

    container.innerHTML = topGames.map((g, idx) => {
      const pct = Math.round((g.count / maxCount) * 100);
      const medal = medals[idx] || `#${idx + 1}`;
      return `
        <div style="background:var(--clr-surface-2); border:1px solid var(--clr-border-light); border-radius:var(--radius-md); padding:0.85rem 1rem; display:flex; flex-direction:column; gap:0.4rem;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <div style="display:flex; align-items:center; gap:0.5rem; min-width:0;">
              <span style="font-size:1.1rem; flex-shrink:0;">${medal}</span>
              <strong style="font-size:0.92rem; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${esc(g.name)}">${esc(g.name)}</strong>
            </div>
            <span style="font-size:0.8rem; font-weight:800; color:var(--clr-gold); background:rgba(245,158,11,0.12); padding:0.2rem 0.55rem; border-radius:var(--radius-full); flex-shrink:0;">${g.count} طلب</span>
          </div>
          <div style="width:100%; height:6px; background:rgba(255,255,255,0.06); border-radius:4px; overflow:hidden; margin-top:2px;">
            <div style="width:${pct}%; height:100%; background:linear-gradient(90deg, #f59e0b, #ea580c); border-radius:4px;"></div>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.warn('renderTopGames error:', e);
  }
}

// ── Print Order Receipt (Thermal POS / Standard) ──────────────
async function printOrderReceipt(orderId) {
  let o = allOrders.find(x => (x.orderId || x.order_id || x.id) === orderId);
  if (!o) {
    try {
      const res = await fetch(`/api/orders/${orderId}`);
      if (res.ok) o = await res.json();
    } catch {}
  }
  if (!o) {
    showToast('الطلب غير موجود', 'error');
    return;
  }

  // Ensure allGames is loaded for size and price matching
  if (!allGames || allGames.length === 0) {
    try {
      const gRes = await fetch('/api/games?limit=2000');
      const gData = await gRes.json();
      allGames = gData.data || [];
    } catch (e) {
      console.warn('Could not load allGames:', e);
    }
  }

  const customerName = o.customerName || o.customer_name || 'زبون';
  const customerPhone = o.customerPhone || o.customer_phone || '';
  const customerAddress = o.customerAddress || o.customer_address || '';
  const orderNotes = o.notes || o.adminNotes || o.admin_notes || '';
  const rawDate = o.createdAt || o.created_at || o.date;
  const dateObj = rawDate ? new Date(rawDate) : new Date();
  const orderDate = !isNaN(dateObj.getTime())
    ? dateObj.toLocaleString('ar-IQ', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—';

  const statusKey = o.status || 'pending';
  const statusLabel = (STATUS_MAP[statusKey] && STATUS_MAP[statusKey].label) || statusKey;

  const receiptCancelled = new Set((o.cancelledGames || o.cancelled_games || []).map(c => c.id));
  let calculatedGamesTotal = 0;
  const gamesDetailed = (o.games || []).map((g, idx) => {
    const cg = (allGames || []).find(ag =>
      (g.id && (String(ag.id) === String(g.id) || String(ag._id) === String(g.id))) ||
      (g.name && ag.name && ag.name.trim().toLowerCase() === g.name.trim().toLowerCase()) ||
      (g.name_ar && ag.name_ar && ag.name_ar.trim() === g.name_ar.trim())
    );
    const size = g.size || (cg && cg.size) || '';
    const price = (g.price !== undefined && g.price !== null && g.price !== '') ? Number(g.price) : ((cg && Number(cg.price)) || 0);
    const isCancelled = receiptCancelled.has(g.id || g.name || g.nameAr);
    if (!isCancelled) calculatedGamesTotal += price;
    const hardDrive = g.hardDrive || g.hard_drive || (cg && (cg.hard_drive || cg.hardDrive)) || '1';
    return {
      ...g,
      idx: idx + 1,
      name: g.name || (cg && cg.name) || '',
      name_ar: g.name_ar || g.nameAr || (cg && (cg.name_ar || cg.nameAr)) || '',
      size,
      price,
      isCancelled,
      hardDrive
    };
  }).sort((a, b) => (parseInt(a.hardDrive) || 1) - (parseInt(b.hardDrive) || 1)).map((g, i) => ({ ...g, idx: i + 1 }));

  const parsedTotal = parseFloat(o.totalPrice ?? o.total_price ?? o.total);
  const receiptActive = gamesDetailed.filter(g => !g.isCancelled);
  const totalPrice = Number.isFinite(parsedTotal) ? parsedTotal : calculatedGamesTotal;
  const discount = parseFloat(o.discount || 0);
  const finalPrice = Math.max(0, totalPrice - discount);
  const totalSize = formatTotalSize(receiptActive) || 'غير محدد';

  // QR tracking link
  const trackingUrl = `${window.location.origin}/orders.html?phone=${encodeURIComponent(customerPhone)}`;
  const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=130x130&margin=0&data=${encodeURIComponent(trackingUrl)}`;

  // Construct printable HTML calibrated for 80mm thermal receipt (70mm printable width)
  const receiptHtml = `
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>وصل طلب #${esc(orderId)} — NewLife</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box !important;
      margin: 0;
      padding: 0;
    }
    html, body {
      width: 100% !important;
      background: #fff;
      color: #000;
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.35;
      direction: rtl;
    }
    .ticket {
      width: 70mm;
      max-width: 70mm;
      margin: 0 auto;
      padding: 5mm 2.5mm;
    }
    .store-header {
      text-align: center;
      margin-bottom: 5px;
    }
    .store-name {
      font-size: 16px;
      font-weight: 900;
      letter-spacing: 0.5px;
      margin-bottom: 2px;
    }
    .store-sub {
      font-size: 10px;
      color: #222;
      margin-bottom: 3px;
    }
    .store-phone {
      font-size: 12px;
      font-weight: bold;
      direction: ltr;
      display: inline-block;
      margin-bottom: 4px;
    }
    .divider-dash {
      border-top: 1px dashed #000;
      margin: 5px 0;
    }
    .info-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
      margin-bottom: 4px;
    }
    .info-table td {
      padding: 2px 1px;
      vertical-align: top;
    }
    .info-table .lbl {
      font-weight: bold;
      white-space: nowrap;
      width: 65px;
      color: #222;
    }
    .games-table {
      width: 100%;
      border-collapse: collapse;
      margin: 5px 0;
      table-layout: fixed;
    }
    .games-table th {
      border-top: 1.5px solid #000;
      border-bottom: 1.5px solid #000;
      padding: 3px 1px;
      font-size: 9.5px;
      font-weight: 900;
    }
    .games-table td {
      padding: 3px 1px;
      border-bottom: 1px dotted #aaa;
      font-size: 9.5px;
      vertical-align: middle;
      word-break: break-word;
    }
    .col-num { width: 14px; text-align: center; }
    .col-title { width: auto; text-align: right; }
    .col-hdd { width: 34px; text-align: center; }
    .col-sz { width: 38px; text-align: center; }
    .col-pr { width: 44px; text-align: left; }

    .summary-box {
      border: 1px dashed #444;
      border-radius: 4px;
      padding: 4px 6px;
      margin: 6px 0;
      background: #fafafa;
    }
    .summary-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 2px 0;
      font-size: 10.5px;
    }
    .total-banner {
      border: 1.5px solid #000;
      background: #000;
      color: #fff;
      padding: 5px 4px;
      text-align: center;
      border-radius: 4px;
      margin: 6px 0;
    }
    .total-banner-lbl { font-size: 10px; font-weight: normal; margin-bottom: 1px; }
    .total-banner-val { font-size: 15px; font-weight: 900; }

    .qr-block {
      text-align: center;
      margin: 6px 0 3px 0;
    }
    .qr-block img {
      width: 100px;
      height: 100px;
      display: block;
      margin: 0 auto;
    }
    .qr-title {
      font-size: 8.5px;
      font-weight: bold;
      margin-top: 3px;
    }
    .footer-note {
      text-align: center;
      font-size: 8.5px;
      color: #333;
      margin-top: 5px;
      line-height: 1.35;
    }
  </style>
</head>
<body>
  <div class="ticket">
    <div class="store-header">
      <div class="store-name">NewLife GAMES</div>
      <div class="store-sub">مركز تنصيب وصيانة وألعاب البلايستيشن</div>
      <div class="store-phone">📞 07732521767</div>
    </div>

    <div class="divider-dash"></div>

    <table class="info-table">
      <tr>
        <td class="lbl">رقم الوصل:</td>
        <td><strong>#${esc(orderId)}</strong></td>
      </tr>
      <tr>
        <td class="lbl">التاريخ:</td>
        <td>${orderDate}</td>
      </tr>
      <tr>
        <td class="lbl">الزبون:</td>
        <td><strong>${esc(customerName)}</strong></td>
      </tr>
      <tr>
        <td class="lbl">الهاتف:</td>
        <td style="direction:ltr; text-align:right;">${esc(customerPhone)}</td>
      </tr>
      <tr>
        <td class="lbl">الحالة:</td>
        <td><strong>${statusLabel}</strong></td>
      </tr>
      ${customerAddress ? `
      <tr>
        <td class="lbl">العنوان:</td>
        <td>${esc(customerAddress)}</td>
      </tr>
      ` : ''}
      ${orderNotes ? `
      <tr>
        <td class="lbl">ملاحظات:</td>
        <td>${esc(orderNotes)}</td>
      </tr>
      ` : ''}
    </table>

    <table class="games-table">
      <thead>
        <tr>
          <th class="col-num">#</th>
          <th class="col-title">اللعبة</th>
          <th class="col-hdd">الهارد</th>
          <th class="col-sz">الحجم</th>
          <th class="col-pr">السعر</th>
        </tr>
      </thead>
      <tbody>
        ${gamesDetailed.map(g => `
          <tr style="${g.isCancelled ? 'text-decoration:line-through;color:#777;' : ''}">
            <td class="col-num">${g.idx}</td>
            <td class="col-title">
              <strong>${esc(g.name_ar || g.name)}</strong>
              ${(g.name_ar && g.name && g.name !== g.name_ar) ? `<div style="font-size:8px; color:#555;">${esc(g.name)}</div>` : ''}
            </td>
            <td class="col-hdd">هارد ${esc(g.hardDrive)}</td>
            <td class="col-sz">${esc(g.size || '—')}</td>
            <td class="col-pr"><strong>${g.isCancelled ? 'ملغاة' : g.price.toLocaleString()}</strong></td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <div class="summary-box">
      <div class="summary-row">
        <span>عدد الألعاب:</span>
        <strong>${receiptActive.length} ألعاب</strong>
      </div>
      <div class="summary-row">
        <span>إجمالي حجم الألعاب:</span>
        <strong>${totalSize}</strong>
      </div>
      ${discount > 0 ? `
        <div class="summary-row">
          <span>المبلغ الأصلي:</span>
          <span>${totalPrice.toLocaleString()} د.ع</span>
        </div>
        <div class="summary-row" style="font-weight:bold;">
          <span>الخصم الممنوح:</span>
          <span>-${discount.toLocaleString()} د.ع</span>
        </div>
      ` : ''}
    </div>

    <div class="total-banner">
      <div class="total-banner-lbl">المجموع الكلي الواجب دفعه:</div>
      <div class="total-banner-val">${finalPrice.toLocaleString()} دينار</div>
    </div>

    <div class="qr-block">
      <img src="${qrImgUrl}" alt="QR Code">
      <div class="qr-title">امسح الباركود بهاتفك لمتابعة حالة طلبك 📱</div>
    </div>

    <div class="divider-dash"></div>

    <div class="footer-note">
      يرجى إبراز هذا الوصل عند استلام جهازك<br>
      شكراً لاختياركم NewLife GAMES 🎮<br>
      - - - - - - - - - - - - - - - - - - - - -
    </div>
  </div>
</body>
</html>
  `;

  let printIframe = document.getElementById('printReceiptIframe');
  if (!printIframe) {
    printIframe = document.createElement('iframe');
    printIframe.id = 'printReceiptIframe';
    printIframe.style.position = 'fixed';
    printIframe.style.right = '0';
    printIframe.style.bottom = '0';
    printIframe.style.width = '0';
    printIframe.style.height = '0';
    printIframe.style.border = 'none';
    document.body.appendChild(printIframe);
  }

  const doc = printIframe.contentWindow.document;
  doc.open();
  doc.write(receiptHtml);
  doc.close();

  setTimeout(() => {
    printIframe.contentWindow.focus();
    printIframe.contentWindow.print();
  }, 450);
}

// ── Games ─────────────────────────────────────────────────────
let adminFilterNew = false;

function toggleAdminFilterNew() {
  adminFilterNew = !adminFilterNew;
  const btn = document.getElementById('adminFilterNewBtn');
  if (btn) {
    if (adminFilterNew) {
      btn.classList.add('active');
      btn.style.background = 'var(--clr-gold)';
      btn.style.color = '#07050f';
      btn.style.fontWeight = '700';
    } else {
      btn.classList.remove('active');
      btn.style.background = '';
      btn.style.color = '';
      btn.style.fontWeight = '';
    }
  }
  renderGames();
}

function renderGames() {
  const grid  = document.getElementById('adminGamesGrid');
  const input = document.getElementById('adminSearchInput');
  const hdSelect = document.getElementById('adminFilterHardDrive');
  const availSelect = document.getElementById('adminFilterAvailable');
  if (!grid) return;

  const catLabel = {
    Action: 'أكشن', Adventure: 'مغامرة', Sports: 'رياضة',
    RPG: 'آر بي جي', Fighting: 'قتال', Shooter: 'تصويب',
    Racing: 'سباق', Horror: 'رعب', CoOp: 'ألعاب زوجية'
  };

  const q = (input ? input.value : '').toLowerCase();
  const filterHd = hdSelect ? hdSelect.value : 'all';
  const filterAvail = availSelect ? availSelect.value : 'all';

  let filtered = allGames.filter(g => {
    const matchSearch = !q ||
      g.name.toLowerCase().includes(q) ||
      (g.nameAr || '').toLowerCase().includes(q);
    const matchNew = !adminFilterNew || Boolean(g.isNew);
    const matchHd = filterHd === 'all' || String(g.hardDrive || '1') === String(filterHd);
    let matchAvail = true;
    if (filterAvail === 'available') matchAvail = g.available !== false;
    else if (filterAvail === 'hidden') matchAvail = g.available === false;
    else if (filterAvail === 'arabic') matchAvail = Boolean(g.isArabic);
    return matchSearch && matchNew && matchHd && matchAvail;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div class="empty-state__icon"><i class="fas fa-search"></i></div>
        <div class="empty-state__title">لا توجد نتائج</div>
      </div>`;
    return;
  }

  // Sort alphabetically by default
  const sorted = [...filtered].sort((a, b) => {
    const nameA = ((a.nameAr && a.nameAr.trim()) ? a.nameAr.trim() : (a.name || '')).trim();
    const nameB = ((b.nameAr && b.nameAr.trim()) ? b.nameAr.trim() : (b.name || '')).trim();
    return nameA.localeCompare(nameB, ['ar', 'en'], { numeric: true, sensitivity: 'base' });
  });

  grid.innerHTML = sorted.map(game => `
    <div class="admin-game-card ${game.isNew ? 'is-new' : ''}" style="${game.available === false ? 'opacity:0.62;border-color:rgba(239,68,68,0.45);' : ''}">
      <img
        class="admin-game-card__img"
        src="${esc(game.image || '')}"
        alt="${esc(game.nameAr || game.name)}"
        onerror="this.src='https://placehold.co/400x140/110e20/7c3aed?text=🎮'"
        loading="lazy"
      >
      <div class="admin-game-card__body">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; flex-wrap:wrap;">
          <div class="admin-game-card__name">${esc(game.nameAr || game.name)}</div>
          <div style="display:flex; gap:4px; flex-wrap:wrap;">
            ${game.available === false ? '<span style="background:rgba(239,68,68,0.2);color:#f87171;border:1px solid rgba(239,68,68,0.4);padding:0.1rem 0.45rem;border-radius:12px;font-size:0.68rem;font-weight:700;">مخفية</span>' : ''}
            ${game.isArabic ? '<span style="background:rgba(16,185,129,0.2);color:#34d399;border:1px solid rgba(16,185,129,0.4);padding:0.1rem 0.45rem;border-radius:12px;font-size:0.68rem;font-weight:700;">معربة 🇸🇦</span>' : ''}
            ${String(game.platform || 'PS4').toUpperCase() === 'PS5' ? '<span style="background:rgba(59,130,246,0.25);color:#60a5fa;border:1px solid rgba(59,130,246,0.45);padding:0.1rem 0.45rem;border-radius:12px;font-size:0.68rem;font-weight:700;">PS5</span>' : ''}
            ${game.isNew ? '<span class="admin-badge-new"><i class="fas fa-fire"></i> جديد</span>' : ''}
          </div>
        </div>
        <div class="admin-game-card__meta">
          <span><i class="fas fa-hdd" style="font-size:0.65rem;margin-left:3px;"></i>هارد ${esc(game.hardDrive || '1')}</span>
          <span>${esc(game.size || '')}</span>
          <span>${esc(catLabel[game.category] || game.category || '')}</span>
        </div>
        <div class="admin-game-card__price">${Number(game.price).toLocaleString()} دينار</div>
      </div>
      <div class="admin-game-card__actions" style="flex-wrap:wrap;">
        <button class="btn btn-ghost btn-sm" style="flex:1;" onclick="openEditGameModal('${game.id}')">
          <i class="fas fa-edit"></i> تعديل
        </button>
        <button 
          class="btn btn-ghost btn-sm btn-toggle-new ${game.isNew ? 'active' : ''}" 
          onclick="quickToggleNew('${game.id}')" 
          title="${game.isNew ? 'إلغاء تمييز اللعبة كـ جديدة' : 'تمييز اللعبة كـ جديدة للزبائن'}"
        >
          <i class="fas fa-fire" style="color:${game.isNew ? 'var(--clr-gold)' : 'var(--clr-text-muted)'};"></i>
          ${game.isNew ? 'جديد 🔥' : 'عادي'}
        </button>
        <button 
          class="btn btn-ghost btn-sm" 
          onclick="quickToggleArabic('${game.id}')" 
          title="تبديل حالة التعريب 🇸🇦"
          style="${game.isArabic ? 'border-color:#10b981;color:#34d399;' : ''}"
        >
          🇸🇦
        </button>
        <button 
          class="btn btn-ghost btn-sm" 
          onclick="quickToggleAvailable('${game.id}')" 
          title="${game.available === false ? 'إظهار اللعبة في المتجر' : 'إخفاء اللعبة مؤقتاً'}"
          style="${game.available === false ? 'border-color:#ef4444;color:#f87171;' : ''}"
        >
          <i class="fas ${game.available === false ? 'fa-eye-slash' : 'fa-eye'}"></i>
        </button>
        <button class="btn btn-ghost btn-sm" onclick="refreshGameImage('${game.id}')" title="تحديث الصورة والشرح تلقائياً">
          <i class="fas fa-sync-alt"></i>
        </button>
        <button class="btn btn-danger btn-sm" onclick="deleteGame('${game.id}')" title="حذف اللعبة">
          <i class="fas fa-trash-alt"></i>
        </button>
      </div>
    </div>
  `).join('');
}

async function quickToggleNew(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;

  try {
    const res = await fetch(`/api/games/${id}/toggle-new`, { method: 'PATCH' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل تحديث الحالة');

    game.isNew = data.isNew;
    renderGames();
    showToast(data.isNew ? 'تم تمييز اللعبة كـ جديدة 🔥' : 'تم إلغاء وسم اللعبة الجديدة');
  } catch (err) {
    showToast(err.message || 'خطأ أثناء التحديث', 'error');
  }
}

async function quickToggleArabic(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;

  try {
    const res = await fetch(`/api/games/${id}/toggle-arabic`, { method: 'PATCH' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل تحديث التعريب');

    game.isArabic = data.isArabic;
    renderGames();
    showToast(data.isArabic ? 'تم تمييز اللعبة كـ معربة 🇸🇦' : 'تم إلغاء وسم التعريب');
  } catch (err) {
    showToast(err.message || 'خطأ أثناء التحديث', 'error');
  }
}

async function quickToggleAvailable(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;

  try {
    const res = await fetch(`/api/games/${id}/toggle-available`, { method: 'PATCH' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل تحديث التوفر');

    game.available = data.available;
    renderGames();
    showToast(data.available ? 'تم إظهار اللعبة للزبائن ✅' : 'تم إخفاء اللعبة مؤقتاً 👁️‍🗨️');
  } catch (err) {
    showToast(err.message || 'خطأ أثناء التحديث', 'error');
  }
}

// ── Category Predictor ────────────────────────────────────────
const GENRE_RULES = [
  { cat: 'Horror', regex: /\b(resident evil|silent hill|outlast|dead space|the evil within|amnesia|alien isolation|fnaf|five nights|alan wake|fatal frame|fear|dying light|left 4 dead|the last of us|phasmophobia|the medium|call of cthulhu|man of medan|little nightmares|layers of fear|until dawn|the quarry|slender|visage|tormented souls|رعب|زومبي|مخيف|وحوش)\b/i },
  { cat: 'Fighting', regex: /\b(mortal kombat|tekken|street fighter|injustice|dragon ball|naruto|guilty gear|smash bros|soulcalibur|king of fighters|dead or alive|jump force|wwe|ufc|boxing|brawlhalla|قتال|مصارعة|ملاكمة|حلبة)\b/i },
  { cat: 'Sports', regex: /\b(fifa|fc 24|fc 25|pes|efootball|nba|wwe|tony hawk|skate|tennis|golf|f1|formula|madden|كرة قدم|رياضة|سلة|فيفا|بيس)\b/i },
  { cat: 'Racing', regex: /\b(forza|need for speed|nfs|gran turismo|dirt|f1|burnout|asphalt|grid|the crew|project cars|assetto corsa|moto|kart|سباق|سيارات|هجولة)\b/i },
  { cat: 'Shooter', regex: /\b(call of duty|cod|battlefield|doom|wolfenstein|halo|counter strike|csgo|cs2|valorant|overwatch|rainbow six|far cry|metro|titanfall|borderlands|destiny|pubg|warzone|apex legends|sniper|payday|تصويب|شوتر|اطلاق نار|قنص)\b/i },
  { cat: 'CoOp', regex: /\b(it takes two|a way out|overcooked|unravel two|portal 2|cuphead|human fall flat|moving out|brothers|lovers in|helldivers|army of two|زوجي|لعب مشترك|تعاوني|شخصين)\b/i },
  { cat: 'RPG', regex: /\b(witcher|elden ring|dark souls|bloodborne|sekiro|skyrim|fallout|final fantasy|persona|monster hunter|baldurs gate|diablo|dragon age|mass effect|cyberpunk|starfield|hogwarts legacy|lies of p|demon souls|آر بي جي|تقمص)\b/i },
  { cat: 'Adventure', regex: /\b(uncharted|tomb raider|assassin's creed|assassins creed|zelda|ghost of tsushima|red dead|rdr2|horizon|death stranding|shadow of the colossus|stray|god of war|journey|kotor|مغامرة|مغامرات)\b/i },
  { cat: 'Action', regex: /\b(devil may cry|dmc|batman|spider-man|spiderman|gta|grand theft auto|yakuza|just cause|sleeping dogs|mad max|watch dogs|prototype|bayonetta|hitman|mafia|أكشن|اكشن|حركة)\b/i }
];

function predictCategory(text) {
  if (!text) return null;
  for (const rule of GENRE_RULES) {
    if (rule.regex.test(text)) return rule.cat;
  }
  return null;
}

function handleGameNameInput() {
  const isEditing = Boolean(document.getElementById('gameEditId')?.value);
  if (isEditing) return;

  const nameEn = document.getElementById('gameName')?.value || '';
  const nameAr = document.getElementById('gameNameAr')?.value || '';
  const cat = predictCategory(`${nameEn} ${nameAr}`);
  const catInput = document.getElementById('gameCategory');
  const badge = document.getElementById('autoCategoryBadge');

  if (cat && catInput) {
    catInput.value = cat;
    if (badge) {
      badge.style.display = 'inline-flex';
      const catLabel = {
        Horror: 'رعب', Fighting: 'قتال', Sports: 'رياضة', Racing: 'سباق',
        Shooter: 'تصويب', CoOp: 'ألعاب زوجية', RPG: 'آر بي جي',
        Adventure: 'مغامرة', Action: 'أكشن'
      };
      badge.innerHTML = `<i class="fas fa-magic" style="margin-left:4px;"></i> تلقائي: ${catLabel[cat] || cat}`;
    }
  }
}

function openGameModal() {
  document.getElementById('gameForm').reset();
  document.getElementById('gameEditId').value = '';
  document.getElementById('gameModalTitle').textContent = 'إضافة لعبة جديدة';
  if (document.getElementById('gameIsNew')) {
    document.getElementById('gameIsNew').checked = true; // New games default to checked!
  }
  if (document.getElementById('gameAvailable')) {
    document.getElementById('gameAvailable').checked = true;
  }
  if (document.getElementById('gameIsArabic')) {
    document.getElementById('gameIsArabic').checked = false;
  }
  if (document.getElementById('gamePlatform')) {
    document.getElementById('gamePlatform').value = 'PS4';
  }
  const autoBadge = document.getElementById('autoCategoryBadge');
  if (autoBadge) autoBadge.style.display = 'none';
  // إخفاء المعاينة عند فتح نموذج جديد
  const preview = document.getElementById('gameImagePreview');
  if (preview) preview.style.display = 'none';
  const fileInput = document.getElementById('customImageUpload');
  if (fileInput) fileInput.value = '';
  document.getElementById('gameModal').classList.add('active');
}

function closeGameModal() {
  document.getElementById('gameModal').classList.remove('active');
}

function openEditGameModal(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;

  document.getElementById('gameEditId').value     = game.id;
  document.getElementById('gameName').value       = game.name;
  document.getElementById('gameNameAr').value     = game.nameAr || '';
  document.getElementById('gamePrice').value      = game.price;
  document.getElementById('gameSize').value       = game.size;
  document.getElementById('gameCategory').value   = game.category;
  document.getElementById('gameHardDrive').value  = game.hardDrive || '1';
  document.getElementById('gameImage').value      = game.image || '';
  if (document.getElementById('gameTrailer')) {
      document.getElementById('gameTrailer').value = game.trailer || '';
  }
  document.getElementById('gameDescription').value = game.description || '';
  if (document.getElementById('gameIsNew')) {
    document.getElementById('gameIsNew').checked = Boolean(game.isNew);
  }
  if (document.getElementById('gameAvailable')) {
    document.getElementById('gameAvailable').checked = game.available !== false;
  }
  if (document.getElementById('gameIsArabic')) {
    document.getElementById('gameIsArabic').checked = Boolean(game.isArabic);
  }
  if (document.getElementById('gamePlatform')) {
    document.getElementById('gamePlatform').value = String(game.platform || 'PS4').toUpperCase();
  }

  const autoBadge = document.getElementById('autoCategoryBadge');
  if (autoBadge) autoBadge.style.display = 'none';

  // معاينة الصورة الحالية
  const isCustom = game.image && game.image.startsWith('/images/games/custom_');
  const isDb = game.image && game.image.includes('/api/games/image/');
  const isPspkg = game.image && game.image.includes('pspkg.com');
  updateImagePreview(game.image || '', isDb ? '💾 قاعدة البيانات' : (isPspkg ? '🎮 غلاف PSPKG' : (isCustom ? '📸 صورة مخصصة' : '')));

  document.getElementById('gameModalTitle').textContent = 'تعديل اللعبة';
  document.getElementById('gameModal').classList.add('active');
}

async function fetchGameDetailsOnline() {
  const nameInput = document.getElementById('gameName');
  const catInput  = document.getElementById('gameCategory');
  const query     = nameInput.value.trim();
  if (!query) {
    showToast('يرجى كتابة الاسم بالإنجليزي أولاً', 'info');
    return;
  }

  showToast('جاري البحث عن تفاصيل وصورة وتصنيف اللعبة (PSPKG / RAWG)...', 'info');

  try {
    const res  = await fetch(`/api/games/search-image?q=${encodeURIComponent(query)}&category=${encodeURIComponent(catInput.value)}`);
    const data = await res.json();

    if (data && data.image) {
      document.getElementById('gameImage').value = data.image;
      if (data.description && !document.getElementById('gameDescription').value) {
        document.getElementById('gameDescription').value = data.description;
      }
      if (data.category) {
        catInput.value = data.category;
        const badge = document.getElementById('autoCategoryBadge');
        if (badge) {
          const catLabel = {
            Horror: 'رعب', Fighting: 'قتال', Sports: 'رياضة', Racing: 'سباق',
            Shooter: 'تصويب', CoOp: 'ألعاب زوجية', RPG: 'آر بي جي',
            Adventure: 'مغامرة', Action: 'أكشن'
          };
          badge.style.display = 'inline-flex';
          badge.innerHTML = `<i class="fas fa-magic" style="margin-left:4px;"></i> تم التحديد تلقائياً: ${esc(catLabel[data.category] || data.category)}`;
        }
      }
      // معاينة الصورة المجلوبة تلقائياً (من الداتابيز أو PSPKG مباشرة)
      const isDbImage = data.image.includes('/api/games/image/');
      const isPspkg = data.source === 'pspkg' || data.image.includes('pspkg.com');
      updateImagePreview(data.image, isDbImage ? '💾 قاعدة البيانات' : (isPspkg ? '🎮 غلاف PSPKG رسمي' : 'تلقائي'));
      showToast('تم جلب صورة وتفاصيل وتصنيف اللعبة بنجاح! ✨');
    } else {
      showToast('لم يتم العثور على صورة تلقائية للعبة', 'info');
    }
  } catch (e) {
    console.error('fetchGameDetailsOnline error:', e);
    showToast('تعذر جلب تفاصيل اللعبة', 'error');
  }
}

// معاينة الصورة عند كتابة أو لصق رابط يدوياً
function updateImagePreview(url, sourceBadge = '') {
  const preview    = document.getElementById('gameImagePreview');
  const previewImg = document.getElementById('gameImagePreviewImg');
  const badge      = document.getElementById('imageSourceBadge');

  if (!url || url.trim() === '') {
    preview.style.display = 'none';
    return;
  }

  const cleanUrl = url.trim();

  // إذا تم لصق رابط صفحة لعبة من pspkg.com (مثل https://pspkg.com/ps4/...)
  if (cleanUrl.includes('pspkg.com/') && !cleanUrl.includes('img.pspkg.com')) {
    if (badge) badge.textContent = '⏳ جاري استخراج الغلاف من PSPKG...';
    preview.style.display = 'block';
    fetch(`/api/games/search-image?q=${encodeURIComponent(cleanUrl)}`)
      .then(r => r.json())
      .then(d => {
        if (d && d.image) {
          document.getElementById('gameImage').value = d.image;
          updateImagePreview(d.image, '🎮 غلاف PSPKG رسمي');
          showToast('تم استخراج غلاف اللعبة من PSPKG بنجاح! 🌟');
        }
      }).catch(() => {});
    return;
  }

  previewImg.src = cleanUrl;
  previewImg.onerror = () => { preview.style.display = 'none'; };
  previewImg.onload  = () => { preview.style.display = 'block'; };

  if (badge) {
    if (!sourceBadge && cleanUrl.includes('img.pspkg.com')) {
      sourceBadge = '🎮 غلاف PSPKG رسمي';
    }
    badge.textContent = sourceBadge;
  }
}

// حذف الصورة ومسح المعاينة
function clearGameImage() {
  document.getElementById('gameImage').value = '';
  document.getElementById('gameImagePreview').style.display = 'none';
  document.getElementById('gameImagePreviewImg').src = '';
  const badge = document.getElementById('imageSourceBadge');
  if (badge) badge.textContent = '';
  // إعادة تعيين input file حتى يمكن رفع نفس الصورة مرة ثانية
  const fileInput = document.getElementById('customImageUpload');
  if (fileInput) fileInput.value = '';
}

// رفع صورة مخصصة من الجهاز
async function handleCustomImageUpload(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];

  // التحقق من الحجم (أقصى 5MB)
  if (file.size > 5 * 1024 * 1024) {
    showToast('حجم الصورة كبير جداً! الحد الأقصى 5MB', 'error');
    return;
  }

  const progressContainer = document.getElementById('uploadProgressBar');
  const progressFill      = document.getElementById('uploadProgressFill');
  const progressText      = document.getElementById('uploadProgressText');

  // إظهار شريط التقدم
  progressContainer.style.display = 'block';
  progressFill.style.width = '20%';
  progressText.textContent = 'جاري قراءة الصورة...';

  try {
    // تحويل الصورة إلى base64
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload  = e => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    progressFill.style.width = '55%';
    progressText.textContent = 'جاري رفع الصورة للخادم...';

    // إظهار معاينة محلية فورية
    const previewImg = document.getElementById('gameImagePreviewImg');
    const preview    = document.getElementById('gameImagePreview');
    const badge      = document.getElementById('imageSourceBadge');
    previewImg.src           = base64;
    preview.style.display    = 'block';
    if (badge) badge.textContent = '📸 مخصصة (جاري الرفع)';

    // رفع base64 للخادم
    const safeName = document.getElementById('gameName').value.trim().replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30) || 'game';
    const res = await fetch('/api/games/upload-custom-image', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ imageData: base64, fileName: safeName })
    });

    const data = await res.json();

    progressFill.style.width = '100%';

    if (res.ok && data.path) {
      // تحديث حقل الصورة بالمسار الدائم
      document.getElementById('gameImage').value = data.path;
      previewImg.src = data.path;
      if (badge) badge.textContent = '📸 صورة مخصصة';
      progressText.textContent = '✅ تم رفع الصورة بنجاح!';
      showToast('تم رفع صورتك المخصصة بنجاح! 🌟', 'success');
    } else {
      throw new Error(data.error || 'فشل رفع الصورة');
    }
  } catch (err) {
    progressText.textContent = '❌ حدث خطأ!';
    showToast(err.message || 'تعذر رفع الصورة', 'error');
  } finally {
    setTimeout(() => {
      progressContainer.style.display = 'none';
      progressFill.style.width = '0%';
    }, 2500);
  }
}

async function refreshGameImage(id) {
  const game = allGames.find(g => g.id === id);
  if (!game) return;

  showToast(`جاري جلب غلاف وتفاصيل "${game.nameAr || game.name}" من PSPKG...`, 'info');

  try {
    const res = await fetch(`/api/games/refresh-image/${id}`, { method: 'POST' });
    const data = await res.json();

    if (res.ok && data.success) {
      showToast(data.imageUpdated ? 'تم تحديث غلاف اللعبة بنجاح! ✨' : 'ما لكينا غلاف جديد، بس كمّلنا الوصف أو الفيديو الناقص');
      loadData();
    } else {
      showToast(data.error || 'فشل تحديث الصورة', 'error');
    }
  } catch (e) {
    showToast('حدث خطأ أثناء التحديث', 'error');
  }
}

async function bulkRefreshImages(type) {
  const typeText = type === 'images' ? 'الصور (من موقع PSPKG)' : 'الفيديوهات (التريلرات)';
  if (!confirm(`هل أنت متأكد من رغبتك في فحص وجلب ${typeText} لجميع الألعاب؟ سيتم الاعتماد على PSPKG كمصدر رئيسي للأغلفة.`)) return;
  
  const btn = document.querySelector(`button[onclick="bulkRefreshImages('${type}')"]`);
  const originalHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري التحضير...';
  }

  // Create Progress UI
  const progressId = 'bulkProgressContainer';
  let progressContainer = document.getElementById(progressId);
  if (!progressContainer) {
    progressContainer = document.createElement('div');
    progressContainer.id = progressId;
    progressContainer.innerHTML = `
      <div style="position:fixed; bottom:20px; left:20px; background:var(--clr-surface); padding:20px; border-radius:10px; box-shadow:0 10px 25px rgba(0,0,0,0.2); z-index:99999; width: 350px; border:1px solid var(--clr-border-light);">
          <h4 style="margin-top:0; color:var(--clr-text); font-family: 'Space Grotesk', 'Cairo', sans-serif;">جاري جلب ${typeText}...</h4>
          <div style="width:100%; background:var(--clr-border-light); height:10px; border-radius:5px; margin-bottom:10px; overflow:hidden;">
              <div id="bulkProgressBar" style="width:0%; background:var(--clr-primary); height:100%; transition:width 0.3s ease;"></div>
          </div>
          <div id="bulkProgressText" style="font-size:0.9rem; color:var(--clr-text-muted);">جاري فحص الألعاب...</div>
      </div>
    `;
    document.body.appendChild(progressContainer);
  }

  const progressBar = document.getElementById('bulkProgressBar');
  const progressText = document.getElementById('bulkProgressText');

  try {
    // 1. Fetch games that need updates
    const res = await fetch(`/api/games/needs-refresh?type=${type}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    
    if (!res.ok) throw new Error('فشل جلب قائمة الألعاب');
    
    const data = await res.json();
    const games = data.games || [];
    
    if (games.length === 0) {
      showToast(`لا توجد ألعاب تحتاج إلى تحديث ${typeText}.`, 'info');
      document.body.removeChild(progressContainer);
      if (btn) { btn.disabled = false; btn.innerHTML = originalHtml; }
      return;
    }

    let updated = 0;
    let failed = 0;
    const total = games.length;

    // 2. Loop and update one by one
    for (let i = 0; i < total; i++) {
      const game = games[i];
      const percentage = Math.round(((i) / total) * 100);
      progressBar.style.width = `${percentage}%`;
      progressText.innerHTML = `جاري جلب: <strong>${esc(game.name)}</strong> (${i + 1} من ${total})`;

      try {
        const updateRes = await fetch(`/api/games/refresh-specific/${game.id}`, {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ type })
        });
        
        if (updateRes.ok) {
          updated++;
        } else {
          failed++;
        }
      } catch (err) {
        failed++;
      }
      
      // Small delay to prevent rate limiting
      await new Promise(r => setTimeout(r, 2000));
    }

    progressBar.style.width = `100%`;
    progressText.innerHTML = `اكتمل التحديث!`;
    showToast(`✅ اكتمل التحديث! تم تحديث ${updated}، وفشل ${failed}.`);
    loadData();
    
    setTimeout(() => {
        if (document.body.contains(progressContainer)) {
            document.body.removeChild(progressContainer);
        }
    }, 3000);

  } catch (e) {
    showToast('حدث خطأ في الاتصال بالسيرفر أثناء التحديث', 'error');
    if (document.body.contains(progressContainer)) {
        document.body.removeChild(progressContainer);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

async function autoCategorizeAllGames() {
  if (!confirm('هل تريد تصنيف جميع ألعاب المتجر تلقائياً حسب نوعها (رعب، قتال، رياضة، سباق، ألخ)؟\nسيقوم النظام بفحص جميع الألعاب وتصنيفها فوراً.')) return;

  const btn = document.querySelector('button[onclick="autoCategorizeAllGames()"]');
  const origText = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري التصنيف...';
  }

  try {
    showToast('جاري تصنيف جميع الألعاب تلقائياً...', 'info');
    const res = await fetch('/api/games/auto-categorize-all', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل التصنيف التلقائي');

    showToast(`⚡ اكتمل التصنيف بنجاح! تم تحديث ${data.updatedCount || 0} لعبة.`);
    await loadData();
  } catch (err) {
    console.error('autoCategorizeAllGames error:', err);
    showToast(err.message || 'حدث خطأ أثناء التصنيف', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  }
}

async function syncImagesToDB() {
  if (!confirm('هل تريد حفظ وتأمين جميع صور الألعاب داخل قاعدة البيانات (PostgreSQL) بشكل دائمي؟\nهذا يضمن بقاء جميع الصور حتى بعد أي تعديل أو إعادة نشر للمشروع.')) return;

  const btn = document.querySelector('button[onclick="syncImagesToDB()"]');
  const origText = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري حفظ وتأمين الصور...';
  }

  showToast('بدء فحص وتخزين الصور داخل قاعدة البيانات...', 'info');

  try {
    const res = await fetch('/api/games/sync-images-to-db', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل حفظ الصور');

    showToast(`💾 تم تأمين الصور بنجاح! تم حفظ وتحديث ${data.savedCount || 0} صورة في قاعدة البيانات.`);
    await loadData();
  } catch (err) {
    console.error('syncImagesToDB error:', err);
    showToast(err.message || 'حدث خطأ أثناء حفظ الصور', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  }
}

async function saveGame(e) {
  e.preventDefault();
  const id     = document.getElementById('gameEditId').value;
  const nameEn = document.getElementById('gameName').value.trim();
  const nameAr = document.getElementById('gameNameAr').value.trim();
  const sizeVal = document.getElementById('gameSize').value.trim();

  if (!nameEn || !sizeVal) {
    showToast('يرجى ملء الاسم بالإنجليزي والحجم', 'error');
    return;
  }

  const body = {
    name:        nameEn,
    nameAr:      nameAr || nameEn,
    price:       Math.max(0, parseInt(document.getElementById('gamePrice').value) || 0),
    size:        sizeVal,
    category:    document.getElementById('gameCategory').value,
    hardDrive:   document.getElementById('gameHardDrive').value,
    image:       document.getElementById('gameImage').value.trim(),
    trailer:     document.getElementById('gameTrailer') ? document.getElementById('gameTrailer').value.trim() : '',
    description: document.getElementById('gameDescription').value.trim(),
    isNew:       document.getElementById('gameIsNew') ? document.getElementById('gameIsNew').checked : true,
    available:   document.getElementById('gameAvailable') ? document.getElementById('gameAvailable').checked : true,
    isArabic:    document.getElementById('gameIsArabic') ? document.getElementById('gameIsArabic').checked : false,
    platform:    document.getElementById('gamePlatform') ? document.getElementById('gamePlatform').value : 'PS4'
  };

  const btn  = e.target.querySelector('button[type="submit"]') ||
               document.querySelector('[form="gameForm"]');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الحفظ...'; }

  try {
    const res = await fetch(id ? `/api/games/${id}` : '/api/games', {
      method:  id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body)
    });
    const responseData = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(responseData.error || 'حدث خطأ أثناء الحفظ');
    }

    showToast(id ? 'تم تعديل اللعبة' : 'تمت إضافة اللعبة');
    closeGameModal();
    loadData();
  } catch (err) {
    showToast(err.message || 'حدث خطأ أثناء الحفظ', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save"></i> حفظ اللعبة'; }
  }
}

async function deleteGame(id) {
  const game = allGames.find(g => g.id === id);
  const name = game ? (game.nameAr || game.name) : id;
  if (!confirm(`هل أنت متأكد من حذف "${name}"؟`)) return;

  try {
    const res = await fetch(`/api/games/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error();
    showToast('تم حذف اللعبة');
    allGames = allGames.filter(g => g.id !== id);
    renderGames();
    updateDashboardStats();
  } catch {
    showToast('خطأ في الحذف', 'error');
  }
}

// ── Bulk Edit Games Modal ─────────────────────────────────────
function openBulkEditModal() {
  const form = document.getElementById('bulkEditForm');
  if (form) form.reset();
  const currentHd = document.getElementById('adminFilterHardDrive')?.value;
  if (currentHd && currentHd !== 'all' && document.getElementById('bulkTargetHardDrive')) {
    document.getElementById('bulkTargetHardDrive').value = currentHd;
  }
  document.getElementById('bulkEditModal')?.classList.add('active');
}

function closeBulkEditModal() {
  document.getElementById('bulkEditModal')?.classList.remove('active');
}

async function submitBulkEditGames(e) {
  e.preventDefault();
  const targetHardDrive = document.getElementById('bulkTargetHardDrive')?.value || 'all';
  const targetCategory  = document.getElementById('bulkTargetCategory')?.value || 'all';
  const newPrice        = document.getElementById('bulkNewPrice')?.value || '';
  const newHardDrive    = document.getElementById('bulkNewHardDrive')?.value || 'keep';
  const setAvailable    = document.getElementById('bulkSetAvailable')?.value || 'keep';

  if (newPrice === '' && newHardDrive === 'keep' && setAvailable === 'keep') {
    showToast('يرجى اختيار تعديل واحد على الأقل لتطبيقه', 'info');
    return;
  }

  if (!confirm('هل أنت متأكد من تطبيق التعديل الجماعي على الألعاب المحددة؟')) return;

  try {
    const res = await fetch('/api/games/bulk-update', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ targetHardDrive, targetCategory, newPrice, newHardDrive, setAvailable })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل التعديل الجماعي');

    showToast(`✅ تم تحديث ${data.updatedCount || 0} لعبة بنجاح!`);
    closeBulkEditModal();
    await loadData();
  } catch (err) {
    showToast(err.message || 'خطأ أثناء التعديل الجماعي', 'error');
  }
}

// ── Store Settings & Telegram Modal ───────────────────────────
async function openSettingsModal() {
  const modal = document.getElementById('settingsModal');
  if (!modal) return;
  modal.classList.add('active');

  try {
    const res = await fetch('/api/orders/settings/config', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const s = (data && data.settings) ? data.settings : data;
    if (s && typeof s === 'object') {
      if (document.getElementById('setTelegramToken')) document.getElementById('setTelegramToken').value = s.telegram_bot_token || '';
      if (document.getElementById('setTelegramChatId')) document.getElementById('setTelegramChatId').value = s.telegram_chat_id || '';
      if (document.getElementById('setBundleEnabled')) document.getElementById('setBundleEnabled').value = s.bundle_enabled === 'false' ? 'false' : 'true';
      if (document.getElementById('setBundleEveryN')) document.getElementById('setBundleEveryN').value = s.bundle_every_n || '6';
      if (document.getElementById('setPromoCode')) document.getElementById('setPromoCode').value = s.promo_code || '';
      if (document.getElementById('setPromoDiscount')) document.getElementById('setPromoDiscount').value = s.promo_discount || '0';
    }
  } catch (err) {
    console.warn('Could not load settings config:', err);
  }
}

function closeSettingsModal() {
  document.getElementById('settingsModal')?.classList.remove('active');
}

async function saveStoreSettings(e) {
  e.preventDefault();
  const payload = {
    telegram_bot_token: document.getElementById('setTelegramToken')?.value.trim() || '',
    telegram_chat_id:   document.getElementById('setTelegramChatId')?.value.trim() || '',
    bundle_enabled:     document.getElementById('setBundleEnabled')?.value || 'true',
    bundle_every_n:     document.getElementById('setBundleEveryN')?.value || '6',
    promo_code:         document.getElementById('setPromoCode')?.value.trim() || '',
    promo_discount:     document.getElementById('setPromoDiscount')?.value || '0'
  };

  try {
    const res = await fetch('/api/orders/settings/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل حفظ الإعدادات');
    showToast('✅ تم حفظ إعدادات المتجر والتلكرام بنجاح!');
    closeSettingsModal();
  } catch (err) {
    showToast(err.message || 'خطأ في حفظ الإعدادات', 'error');
  }
}

async function testTelegramAlert() {
  const botToken = document.getElementById('setTelegramToken')?.value.trim() || '';
  const chatId   = document.getElementById('setTelegramChatId')?.value.trim() || '';
  if (!botToken || !chatId) {
    showToast('يرجى إدخال Bot Token و Chat ID أولاً', 'info');
    return;
  }

  showToast('جاري إرسال إشعار تجريبي إلى التلكرام...', 'info');
  try {
    const res = await fetch('/api/orders/settings/test-telegram', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ telegram_bot_token: botToken, telegram_chat_id: chatId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل إرسال الرسالة');
    showToast('✈️ تم إرسال الرسالة التجريبية إلى التلكرام بنجاح!');
  } catch (err) {
    showToast(err.message || 'تأكد من صحة التوكن والـ Chat ID', 'error');
  }
}

// ── Customers ─────────────────────────────────────────────────
function renderCustomers() {
  const tbody = document.getElementById('customersTableBody');
  if (!tbody) return;

  if (allCustomers.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:2rem;color:var(--clr-text-muted);">لا يوجد زبائن مسجلون</td></tr>`;
    return;
  }

  tbody.innerHTML = allCustomers.map((c, i) => {
    return `<tr>
      <td><span class="customer-rank">${i + 1}</span></td>
      <td style="font-family:var(--font-en);font-size:0.85rem;">${esc(c.phone)}</td>
      <td><strong>${esc(c.name)}</strong></td>
      <td>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
          <button class="btn btn-ghost btn-sm" onclick="viewCustomerOrders(${jsArg(c.phone)})" title="عرض طلبات الزبون">
            <i class="fas fa-shopping-bag"></i> الطلبات
          </button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function viewCustomerOrders(phone) {
  switchTab('orders', document.getElementById('nav-orders'));
  const searchInput = document.getElementById('ordersSearch');
  if (searchInput) {
    searchInput.value = phone;
    filterOrders(phone);
  }
}

// ── Sidebar (Mobile) ──────────────────────────────────────────
function toggleSidebar() {
  const sidebar  = document.getElementById('sidebar');
  const overlay  = document.getElementById('sidebarOverlay');
  const isOpen   = sidebar.classList.contains('open');
  sidebar.classList.toggle('open', !isOpen);
  if (overlay) overlay.style.display = isOpen ? 'none' : 'block';
}

function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  sidebar.classList.remove('open');
  if (overlay) overlay.style.display = 'none';
}

// ── Modal Click Outside ───────────────────────────────────────
function handleModalClick(e, modalId) {
  if (e.target.id === modalId) {
    document.getElementById(modalId).classList.remove('active');
  }
}

// ── Logout ────────────────────────────────────────────────────
function logout() {
  if (!confirm('هل تريد تسجيل الخروج؟')) return;
  localStorage.removeItem('nl_admin_token');
  window.location.href = '/login.html';
}

// ── Toast ─────────────────────────────────────────────────────
function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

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

// ── Admin PWA Installation Logic & Service Worker ──────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

let deferredAdminPWAInstallPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredAdminPWAInstallPrompt = e;
  const btn = document.getElementById('adminPwaInstallBtn');
  if (btn) btn.style.display = 'inline-flex';
});

function triggerAdminPWAInstall() {
  if (deferredAdminPWAInstallPrompt) {
    deferredAdminPWAInstallPrompt.prompt();
    deferredAdminPWAInstallPrompt.userChoice.then(choice => {
      if (choice.outcome === 'accepted') {
        showToast('تم تثبيت تطبيق لوحة التحكم بنجاح! 🎉');
      }
      deferredAdminPWAInstallPrompt = null;
      const btn = document.getElementById('adminPwaInstallBtn');
      if (btn) btn.style.display = 'none';
    });
  } else {
    alert('📱 لتثبيت تطبيق لوحة الأدمن كبرنامج كامل على جهازك:\n\n• على الأندرويد/الحاسوب: اضغط خيارات المتصفح (⋮) ثم اختر "تثبيت التطبيق (Install App)"\n• على الآيفون: اضغط زر المشاركة (⎕↑) ثم اختر "إضافة إلى الشاشة الرئيسية"');
  }
}

// ── Init ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  switchTab('dashboard', document.getElementById('nav-dashboard'));
});
