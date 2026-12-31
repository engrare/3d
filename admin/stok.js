/* Engrare Admin — Makara & Filament Stok Modülü (saf ES modülü, sıfır jQuery).
   Veri: Firebase RTDB `admin/inventory/filaments` ve `admin/inventory/logs`.
   Özellikler:
   - Hibe (tick) vs Satın Alınan ayrımı: kasada 0 TL, birim maliyette güncel piyasa/yenileme değeri
   - Vakumlu paket açılma tarihi + malzeme & saklama koşuluna göre nem/kurutma uyarısı + "Kurutuldu" sıfırlama
   - Gramaj takibi (baskı düşümü, fire düşümü, tartım düzeltmesi, sipariş bağlantısı)
   - Hareket çetelesi (son işlemler + geri alma)
   - Sipariş detay modalından tek tıkla filament düşümü
   - Finans sekmesi kasa & envanter özeti + AI filament paleti (/data/filamentler.json) tek tık senkron */

const MATERIAL_TYPES = ['PLA', 'PLA+', 'Matte PLA', 'Silk PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PLA-CF', 'PETG-CF'];

// Malzeme başına açık ortam nem eşikleri (gün): [dikkat, kurutulmalı]
const HUMIDITY_THRESHOLDS = {
    'PLA':      [30, 60],
    'PLA+':     [30, 60],
    'Matte PLA':[25, 50],
    'Silk PLA': [21, 45],
    'PLA-CF':   [14, 30],
    'PETG':     [14, 28],
    'PETG-CF':  [10, 21],
    'ABS':      [21, 45],
    'ASA':      [21, 45],
    'TPU':      [5,  14]
};

const STORAGE_LABELS = {
    vakumlu: 'Vakumlu (Kapalı)',
    kapali:  'Kuru Kutu / Silika',
    acik:    'Açıkta / AMS'
};

// Hızlı seçim renk paleti (Engrare yaygın filament renkleri)
const PRESET_COLORS = [
    { name: 'Kil Beyazı', hex: '#EDE8DF' },
    { name: 'Beyaz',      hex: '#F4F4F4' },
    { name: 'Siyah',      hex: '#141416' },
    { name: 'Gri',        hex: '#9AA0A6' },
    { name: 'Gümüş',      hex: '#B8BDC2' },
    { name: 'Altın',      hex: '#C9A24A' },
    { name: 'Ten',        hex: '#E8B99A' },
    { name: 'Terrakota',  hex: '#C0714F' },
    { name: 'Kahverengi', hex: '#6A401C' },
    { name: 'Kırmızı',    hex: '#C1161C' },
    { name: 'Turuncu',    hex: '#DE5307' },
    { name: 'Sarı',       hex: '#F7B500' },
    { name: 'Yeşil',      hex: '#57A639' },
    { name: 'Koyu Yeşil', hex: '#20603D' },
    { name: 'Açık Mavi',  hex: '#4A9AD4' },
    { name: 'Lacivert',   hex: '#1E2460' },
    { name: 'Mor',        hex: '#6C4675' },
    { name: 'Pembe',      hex: '#DE4C8A' }
];

const COLOR_NAME_TO_HEX = {
    black: '#141416', siyah: '#141416', white: '#F4F4F4', beyaz: '#F4F4F4',
    'kil beyazi': '#EDE8DF', 'kil beyazı': '#EDE8DF', naturel: '#E6E1D3',
    gray: '#9AA0A6', grey: '#9AA0A6', gri: '#9AA0A6', silver: '#B8BDC2', gumus: '#B8BDC2',
    gold: '#C9A24A', altin: '#C9A24A', red: '#C1161C', kirmizi: '#C1161C',
    blue: '#2271B3', mavi: '#2271B3', green: '#57A639', yesil: '#57A639',
    yellow: '#F7B500', sari: '#F7B500', orange: '#DE5307', turuncu: '#DE5307',
    pink: '#DE4C8A', pembe: '#DE4C8A', brown: '#6A401C', kahverengi: '#6A401C',
    purple: '#6C4675', mor: '#6C4675', skin: '#E8B99A', ten: '#E8B99A'
};

let ctx = null;           // { db, ref, set, update, push, remove, getData, getOrders, getUserEmail, call, toast, audit, goPage }
let uiReady = false;
let state = {
    filter: 'active',     // active | low | wet | hibe | paid | archived | all
    search: '',
    sort: 'remaining',    // remaining | humidity | name | newest
    showLogs: true
};

const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const fmtTL = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '₺0,00';
    return '₺' + v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const fmtG = (n) => {
    const v = Math.round((Number(n) || 0) * 10) / 10;
    if (Math.abs(v) >= 1000) return `${(v / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} kg`;
    return `${v.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} g`;
};

const parseDec = (v) => {
    const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

const validHex = (h) => (typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h.trim())) ? h.trim().toUpperCase() : '';

function guessHex(raw) {
    const direct = validHex(raw && raw.hex);
    if (direct) return direct;
    const key = String((raw && (raw.name || raw.color)) || '').trim().toLowerCase();
    if (COLOR_NAME_TO_HEX[key]) return COLOR_NAME_TO_HEX[key];
    for (const [k, v] of Object.entries(COLOR_NAME_TO_HEX)) {
        if (key.includes(k)) return v;
    }
    return '#94A3B8';
}

function normalizeSpool(id, raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const initial = Math.max(1, Number(r.initial_g) || 1000);
    const remaining = Math.max(0, Number.isFinite(Number(r.remaining_g)) ? Number(r.remaining_g) : initial);
    const wasted = Math.max(0, Number(r.wasted_g) || 0);
    const hibe = Boolean(r.hibe);
    const market = Math.max(0, Number.isFinite(Number(r.market_tl)) ? Number(r.market_tl) : (Number(r.paid_tl) || 550));
    const paid = hibe ? 0 : Math.max(0, Number.isFinite(Number(r.paid_tl)) ? Number(r.paid_tl) : market);
    const type = String(r.type || 'PLA').trim() || 'PLA';
    const name = String(r.name || r.color || 'İsimsiz Filament').trim();
    const hex = guessHex(r);
    const vacuumOpened = /^\d{4}-\d{2}-\d{2}$/.test(String(r.vacuum_opened || '')) ? String(r.vacuum_opened) : '';
    const lastDried = /^\d{4}-\d{2}-\d{2}$/.test(String(r.last_dried || '')) ? String(r.last_dried) : '';
    const storage = r.storage && STORAGE_LABELS[r.storage]
        ? r.storage
        : (vacuumOpened ? 'acik' : 'vakumlu');
    const lowThreshold = Math.max(0, Number.isFinite(Number(r.low_threshold_g)) ? Number(r.low_threshold_g) : 150);
    const archived = Boolean(r.archived);

    return {
        id,
        name,
        hex,
        brand: String(r.brand || '').trim(),
        type,
        initial_g: initial,
        remaining_g: remaining,
        used_g: Math.max(0, initial - remaining),
        wasted_g: wasted,
        hibe,
        paid_tl: paid,
        market_tl: market,
        tl_per_g: market / initial,
        cash_per_g: paid / initial,
        vacuum_opened: vacuumOpened,
        last_dried: lastDried,
        storage,
        low_threshold_g: lowThreshold,
        location: String(r.location || '').trim(),
        notes: String(r.notes || '').trim(),
        archived,
        createdAt: Number(r.createdAt) || 0,
        updatedAt: Number(r.updatedAt) || 0
    };
}

function daysBetween(isoDate) {
    if (!isoDate) return null;
    const t0 = new Date(isoDate + 'T00:00:00').getTime();
    if (!Number.isFinite(t0)) return null;
    const now = new Date(todayIso() + 'T00:00:00').getTime();
    return Math.max(0, Math.floor((now - t0) / 86400000));
}

function computeHumidity(spool) {
    if (!spool.vacuum_opened || spool.storage === 'vakumlu') {
        return { level: 'sealed', label: 'Vakumlu · Kuru', days: 0, effDays: 0, pct: 0, tip: 'Vakumlu paket henüz açılmadı.' };
    }
    // Referans tarih: vakum açılma tarihi veya daha yeniyse son kurutma tarihi
    const refDate = (spool.last_dried && spool.last_dried > spool.vacuum_opened)
        ? spool.last_dried
        : spool.vacuum_opened;
    const days = daysBetween(refDate) ?? 0;
    const factor = spool.storage === 'kapali' ? 0.45 : 1.0;
    const effDays = Math.round(days * factor);
    const [warnD, wetD] = HUMIDITY_THRESHOLDS[spool.type] || [25, 50];
    const pct = Math.min(100, Math.round((effDays / wetD) * 100));
    const viaDry = Boolean(spool.last_dried && spool.last_dried > spool.vacuum_opened);
    const baseTip = `${viaDry ? 'Son kurutma' : 'Paket açılışı'}: ${formatDateTr(refDate)} (${days} gün önce) · ${STORAGE_LABELS[spool.storage]} · ${spool.type} eşiği: ${warnD}/${wetD} gün`;
    if (effDays >= wetD) {
        return { level: 'wet', label: `Kurutulmalı (${days}g)`, days, effDays, pct, tip: baseTip };
    }
    if (effDays >= warnD) {
        return { level: 'warn', label: `Nemleniyor (${days}g)`, days, effDays, pct, tip: baseTip };
    }
    return { level: 'dry', label: `Kuru (${days}g)`, days, effDays, pct, tip: baseTip };
}

function formatDateTr(iso) {
    if (!iso) return '—';
    const d = new Date(iso + 'T12:00:00');
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatTsTr(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' }) + ' ' +
        d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function getInventoryRaw() {
    const data = ctx ? ctx.getData() : null;
    return (data && data.inventory && typeof data.inventory === 'object') ? data.inventory : {};
}

export function getSpools() {
    const inv = getInventoryRaw();
    const map = (inv.filaments && typeof inv.filaments === 'object') ? inv.filaments : {};
    return Object.entries(map).map(([id, raw]) => normalizeSpool(id, raw));
}

export function getLogs() {
    const inv = getInventoryRaw();
    const map = (inv.logs && typeof inv.logs === 'object') ? inv.logs : {};
    return Object.entries(map)
        .map(([id, raw]) => ({ id, ...(raw || {}) }))
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

export function getSummary() {
    const spools = getSpools();
    const logs = getLogs();
    let activeCount = 0, archivedCount = 0, lowCount = 0, wetCount = 0, warnCount = 0, hibeCount = 0, paidCount = 0;
    let totalRemainingG = 0, totalInitialG = 0, totalWastedG = 0;
    let totalPaidTl = 0, totalMarketValueRemainingTl = 0, totalMarketInitialTl = 0, totalHibeMarketTl = 0;

    for (const s of spools) {
        totalPaidTl += s.paid_tl;
        totalMarketInitialTl += s.market_tl;
        totalWastedG += s.wasted_g;
        if (s.hibe) {
            hibeCount++;
            totalHibeMarketTl += s.market_tl;
        } else {
            paidCount++;
        }
        if (s.archived) {
            archivedCount++;
            continue;
        }
        activeCount++;
        totalRemainingG += s.remaining_g;
        totalInitialG += s.initial_g;
        totalMarketValueRemainingTl += s.remaining_g * s.tl_per_g;
        if (s.remaining_g <= s.low_threshold_g) lowCount++;
        const hum = computeHumidity(s);
        if (hum.level === 'wet') wetCount++;
        else if (hum.level === 'warn') warnCount++;
    }

    let loggedPrintG = 0, loggedWasteG = 0, loggedPrintMarketTl = 0, loggedWasteMarketTl = 0;
    for (const l of logs) {
        const g = Math.max(0, Number(l.grams) || 0);
        const c = Math.max(0, Number(l.unitCostTl) || 0);
        if (l.kind === 'print') { loggedPrintG += g; loggedPrintMarketTl += c; }
        else if (l.kind === 'waste') { loggedWasteG += g; loggedWasteMarketTl += c; }
    }

    return {
        totalCount: spools.length,
        activeCount, archivedCount, lowCount, wetCount, warnCount, hibeCount, paidCount,
        totalRemainingG, totalInitialG, totalWastedG,
        totalPaidTl, totalMarketValueRemainingTl, totalMarketInitialTl, totalHibeMarketTl,
        loggedPrintG, loggedWasteG, loggedPrintMarketTl, loggedWasteMarketTl
    };
}

// ---------- CSS (self-contained, theme-aware via existing CSS variables) ----------
function injectStyles() {
    if (document.getElementById('stok-module-styles')) return;
    const st = document.createElement('style');
    st.id = 'stok-module-styles';
    st.textContent = `
.stok-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(215px, 1fr)); gap:14px; margin-bottom:18px; }
.stok-kpi { background:var(--bg-surface); border:1px solid var(--border); border-radius:var(--radius-md); padding:15px 16px; display:flex; flex-direction:column; gap:5px; box-shadow:var(--shadow-sm); }
.stok-kpi.is-clickable { cursor:pointer; transition:border-color .15s, transform .15s; }
.stok-kpi.is-clickable:hover { border-color:var(--accent); transform:translateY(-1px); }
.stok-kpi-top { display:flex; align-items:center; justify-content:space-between; font-size:.78rem; color:var(--text-muted); font-weight:600; }
.stok-kpi-val { font-size:1.35rem; font-weight:800; color:var(--text-main); letter-spacing:-.02em; }
.stok-kpi-sub { font-size:.75rem; color:var(--text-muted); line-height:1.35; }
.stok-toolbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:14px; }
.stok-pills { display:flex; flex-wrap:wrap; gap:6px; }
.stok-pill { border:1px solid var(--border); background:var(--bg-surface); color:var(--text-secondary); padding:6px 11px; border-radius:999px; font-size:.78rem; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; gap:5px; transition:all .15s; }
.stok-pill:hover { border-color:var(--accent); color:var(--text-main); }
.stok-pill.active { background:var(--btn-primary-bg); color:var(--btn-primary-fg); border-color:var(--btn-primary-bg); }
.stok-pill .cnt { font-size:.7rem; opacity:.82; padding:1px 6px; border-radius:999px; background:rgba(127,127,127,.16); }
.stok-controls { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.stok-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(330px, 1fr)); gap:14px; }
.stok-card { background:var(--bg-surface); border:1px solid var(--border); border-radius:var(--radius-md); padding:15px; display:flex; flex-direction:column; gap:11px; box-shadow:var(--shadow-sm); position:relative; transition:border-color .15s; }
.stok-card:hover { border-color:var(--border-strong); }
.stok-card.is-low { border-left:4px solid #EF4444; }
.stok-card.is-wet { border-top:3px solid #F59E0B; }
.stok-card.is-archived { opacity:.68; }
.stok-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.stok-swatch-wrap { display:flex; align-items:center; gap:11px; min-width:0; }
.stok-swatch { width:38px; height:38px; border-radius:50%; border:2px solid rgba(0,0,0,.18); box-shadow:inset 0 2px 4px rgba(255,255,255,.35), 0 1px 3px rgba(0,0,0,.15); flex-shrink:0; position:relative; }
.stok-swatch::after { content:''; position:absolute; inset:11px; border-radius:50%; background:var(--bg-surface); border:1px solid rgba(0,0,0,.15); }
.stok-title { font-weight:700; font-size:.96rem; color:var(--text-main); line-height:1.25; }
.stok-meta { font-size:.75rem; color:var(--text-muted); margin-top:2px; display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.stok-badges { display:flex; flex-wrap:wrap; gap:5px; justify-content:flex-end; }
.stok-badge { display:inline-flex; align-items:center; gap:4px; font-size:.7rem; font-weight:700; padding:3px 8px; border-radius:999px; white-space:nowrap; }
.stok-badge.hibe { background:var(--purple-bg); color:var(--purple-text); border:1px solid var(--purple-border); }
.stok-badge.paid { background:var(--info-bg); color:var(--info-text); border:1px solid var(--info-border); }
.stok-badge.dry, .stok-badge.sealed { background:var(--success-bg); color:var(--success-text); }
.stok-badge.warn { background:var(--warning-bg); color:var(--warning-text); }
.stok-badge.wet { background:var(--danger-bg-strong); color:var(--danger-text); }
.stok-badge.low { background:var(--danger-bg-strong); color:var(--danger-text); }
.stok-bar-block { display:flex; flex-direction:column; gap:4px; }
.stok-bar-row { display:flex; justify-content:space-between; align-items:baseline; font-size:.8rem; }
.stok-bar-track { height:9px; border-radius:999px; background:var(--bg-muted); overflow:hidden; border:1px solid var(--border); }
.stok-bar-fill { height:100%; border-radius:999px; transition:width .25s ease; }
.stok-details-grid { display:grid; grid-template-columns:1fr 1fr; gap:6px 10px; background:var(--bg-subtle); border:1px solid var(--border); border-radius:var(--radius-sm); padding:8px 10px; font-size:.75rem; }
.stok-detail-item { display:flex; flex-direction:column; gap:1px; }
.stok-detail-lbl { color:var(--text-muted); font-size:.69rem; }
.stok-detail-val { color:var(--text-main); font-weight:600; }
.stok-card-actions { display:flex; flex-wrap:wrap; gap:6px; padding-top:4px; border-top:1px dashed var(--border); }
.stok-card-actions button { font-size:.75rem; padding:5px 9px; }
.stok-logs-card { margin-top:20px; background:var(--bg-surface); border:1px solid var(--border); border-radius:var(--radius-md); padding:15px 16px; }
.stok-logs-head { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px; }
.stok-log-row { display:grid; grid-template-columns:110px 1fr 90px 110px 36px; gap:8px; align-items:center; padding:7px 4px; border-bottom:1px solid var(--border); font-size:.79rem; }
.stok-log-row:last-child { border-bottom:0; }
.stok-color-presets { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.stok-preset-dot { width:24px; height:24px; border-radius:50%; border:2px solid var(--border-strong); cursor:pointer; transition:transform .12s; padding:0; }
.stok-preset-dot:hover { transform:scale(1.16); border-color:var(--accent); }
.stok-form-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.stok-form-grid .full { grid-column:1 / -1; }
.stok-check-box { display:flex; align-items:center; gap:9px; padding:10px 12px; border-radius:var(--radius-sm); background:var(--bg-subtle); border:1px solid var(--border); cursor:pointer; font-weight:600; font-size:.85rem; }
.stok-check-box input[type=checkbox] { width:18px; height:18px; accent-color:var(--accent); cursor:pointer; }
.stok-order-box { margin-top:14px; }
.stok-order-form { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:8px; }
.stok-order-form select { flex:1; min-width:170px; }
.stok-order-form input[type=number] { width:92px; }
.stok-order-list { list-style:none; padding:0; margin:8px 0 0; display:flex; flex-direction:column; gap:5px; }
.stok-order-list li { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:.78rem; background:var(--bg-subtle); border:1px solid var(--border); border-radius:6px; padding:5px 9px; }
.stok-fin-strip { margin-top:14px; display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:12px; }
@media (max-width: 680px) {
    .stok-form-grid { grid-template-columns:1fr; }
    .stok-log-row { grid-template-columns:1fr auto; }
    .stok-log-row .log-time, .stok-log-row .log-cost { display:none; }
}
    `;
    document.head.appendChild(st);
}

// ---------- Modals (Add/Edit Spool + Quick Deduct) ----------
function ensureModals() {
    if (document.getElementById('stok-spool-modal')) return;

    const presetsHtml = PRESET_COLORS.map(p =>
        `<button type="button" class="stok-preset-dot" data-preset-name="${esc(p.name)}" data-preset-hex="${esc(p.hex)}" title="${esc(p.name)} (${esc(p.hex)})" style="background:${esc(p.hex)}"></button>`
    ).join('');
    const matOptions = MATERIAL_TYPES.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');

    const wrap = document.createElement('div');
    wrap.innerHTML = `
<!-- Makara Ekle / Düzenle Modalı -->
<div id="stok-spool-modal" class="modal-overlay">
  <div class="modal-content" style="max-width:560px;">
    <div class="modal-header">
      <h3 id="stok-modal-title"><i class="fa-solid fa-compact-disc"></i> Yeni Makara Ekle</h3>
      <button type="button" class="close-modal" data-stok-close="stok-spool-modal"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <form id="stok-spool-form" class="modal-body" autocomplete="off">
      <input type="hidden" id="sf-id">
      <div class="stok-form-grid">
        <div class="form-group">
          <label for="sf-name">Renk Adı *</label>
          <input type="text" id="sf-name" class="input-box" maxlength="40" required placeholder="Örn: Kil Beyazı">
        </div>
        <div class="form-group">
          <label for="sf-hex">Renk Kodu</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="color" id="sf-color-pick" value="#EDE8DF" style="width:44px;height:38px;border:1px solid var(--border);border-radius:8px;cursor:pointer;padding:2px;background:var(--bg-surface);">
            <input type="text" id="sf-hex" class="input-box" maxlength="7" value="#EDE8DF" style="font-family:monospace;text-transform:uppercase;">
          </div>
        </div>
        <div class="form-group full" style="margin-top:-6px;">
          <small style="color:var(--text-muted);">Hızlı renk seç:</small>
          <div class="stok-color-presets" id="sf-presets">${presetsHtml}</div>
        </div>
        <div class="form-group">
          <label for="sf-brand">Marka</label>
          <input type="text" id="sf-brand" class="input-box" maxlength="40" placeholder="Porima, Bambu Lab, eSUN...">
        </div>
        <div class="form-group">
          <label for="sf-type">Malzeme</label>
          <select id="sf-type" class="select-box">${matOptions}</select>
        </div>

        <div class="form-group full">
          <label class="stok-check-box">
            <input type="checkbox" id="sf-hibe">
            <span><i class="fa-solid fa-gift" style="color:var(--purple-text);"></i> Hibe / Bedelsiz Gelen Filament</span>
            <small style="font-weight:400;color:var(--text-muted);margin-left:auto;">Kasaya 0 TL, maliyete güncel değer yazılır</small>
          </label>
        </div>

        <div class="form-group">
          <label for="sf-paid">Kasadan Ödenen (₺)</label>
          <input type="text" inputmode="decimal" id="sf-paid" class="input-box" value="600" placeholder="Örn: 599,90">
          <small id="sf-paid-hint" style="color:var(--text-muted);font-size:.72rem;">Nakit akışı (kasa) için gerçek fatura tutarı</small>
        </div>
        <div class="form-group">
          <label for="sf-market">Güncel / Yenileme Değeri (₺) *</label>
          <input type="text" inputmode="decimal" id="sf-market" class="input-box" value="600" required placeholder="Örn: 649,90">
          <small style="color:var(--text-muted);font-size:.72rem;">Ürün maliyet & envanter hesabı buradan yapılır</small>
        </div>

        <div class="form-group">
          <label for="sf-initial">Makara Toplam Gramı (g)</label>
          <input type="text" inputmode="decimal" id="sf-initial" class="input-box" value="1000" required>
        </div>
        <div class="form-group">
          <label for="sf-remaining">Kalan Gram (g)</label>
          <input type="text" inputmode="decimal" id="sf-remaining" class="input-box" value="1000" required>
        </div>

        <div class="form-group full">
          <label class="stok-check-box">
            <input type="checkbox" id="sf-sealed">
            <span><i class="fa-solid fa-box-archive" style="color:var(--success-text);"></i> Vakumlu Paket Henüz Açılmadı</span>
          </label>
        </div>

        <div class="form-group" id="sf-open-wrap">
          <label for="sf-opened">Vakum Açılma Tarihi</label>
          <input type="date" id="sf-opened" class="input-box">
        </div>
        <div class="form-group" id="sf-storage-wrap">
          <label for="sf-storage">Saklama Koşulu</label>
          <select id="sf-storage" class="select-box">
            <option value="acik">Açıkta / AMS</option>
            <option value="kapali">Kuru Kutu / Silika (yavaş nemlenir)</option>
            <option value="vakumlu">Vakumlu (Kapalı)</option>
          </select>
        </div>

        <div class="form-group">
          <label for="sf-low">Kritik Uyarı Eşiği (g)</label>
          <input type="number" id="sf-low" class="input-box" min="0" step="10" value="150">
        </div>
        <div class="form-group">
          <label for="sf-loc">Konum / AMS Slot</label>
          <input type="text" id="sf-loc" class="input-box" maxlength="40" placeholder="Örn: AMS Slot 1, Üst Raf">
        </div>
        <div class="form-group full">
          <label for="sf-notes">Not</label>
          <input type="text" id="sf-notes" class="input-box" maxlength="160" placeholder="İsteğe bağlı not (ör. hibe kaynağı, baskı sıcaklığı)">
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
        <button type="button" class="btn secondary" data-stok-close="stok-spool-modal">Vazgeç</button>
        <button type="submit" class="btn primary"><i class="fa-solid fa-floppy-disk"></i> Kaydet</button>
      </div>
    </form>
  </div>
</div>

<!-- Hızlı Gram Düş / Fire Modalı -->
<div id="stok-deduct-modal" class="modal-overlay">
  <div class="modal-content" style="max-width:440px;">
    <div class="modal-header">
      <h3 id="sd-title"><i class="fa-solid fa-minus-circle"></i> Filament Düş</h3>
      <button type="button" class="close-modal" data-stok-close="stok-deduct-modal"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <form id="stok-deduct-form" class="modal-body" autocomplete="off">
      <input type="hidden" id="sd-spool-id">
      <div id="sd-spool-banner" style="padding:10px 12px;border-radius:8px;background:var(--bg-subtle);border:1px solid var(--border);margin-bottom:12px;font-size:.84rem;"></div>
      <div class="stok-form-grid">
        <div class="form-group">
          <label for="sd-kind">İşlem Tipi</label>
          <select id="sd-kind" class="select-box">
            <option value="print">Sipariş / Baskı Sarfiyatı</option>
            <option value="waste">Fire / Hatalı Baskı</option>
            <option value="adjust">Manuel Tartım (Kalan g yaz)</option>
          </select>
        </div>
        <div class="form-group">
          <label for="sd-grams" id="sd-grams-lbl">Harcanan Gram (g) *</label>
          <input type="text" inputmode="decimal" id="sd-grams" class="input-box" required placeholder="Örn: 50,5">
        </div>
        <div class="form-group full" id="sd-order-wrap">
          <label for="sd-order">Sipariş No (İsteğe bağlı)</label>
          <select id="sd-order" class="select-box"></select>
        </div>
        <div class="form-group full">
          <label for="sd-note">Açıklama</label>
          <input type="text" id="sd-note" class="input-box" maxlength="120" placeholder="Örn: 8 cm büst + isim plakası">
        </div>
      </div>
      <div id="sd-preview" style="margin-top:10px;font-size:.78rem;color:var(--text-muted);"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
        <button type="button" class="btn secondary" data-stok-close="stok-deduct-modal">Vazgeç</button>
        <button type="submit" class="btn primary"><i class="fa-solid fa-check"></i> Onayla & Düş</button>
      </div>
    </form>
  </div>
</div>
    `;
    document.body.appendChild(wrap);

    // Close handlers
    document.querySelectorAll('[data-stok-close]').forEach(btn => {
        btn.addEventListener('click', () => {
            const m = document.getElementById(btn.getAttribute('data-stok-close'));
            if (m) m.classList.remove('open');
        });
    });
    ['stok-spool-modal', 'stok-deduct-modal'].forEach(mid => {
        const el = document.getElementById(mid);
        el.addEventListener('click', (e) => { if (e.target === el) el.classList.remove('open'); });
    });

    // Color picker & presets sync
    const colorPick = document.getElementById('sf-color-pick');
    const hexInput = document.getElementById('sf-hex');
    const nameInput = document.getElementById('sf-name');
    colorPick.addEventListener('input', () => { hexInput.value = colorPick.value.toUpperCase(); });
    hexInput.addEventListener('input', () => {
        const h = validHex(hexInput.value);
        if (h) colorPick.value = h;
    });
    document.getElementById('sf-presets').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-preset-hex]');
        if (!btn) return;
        const h = btn.getAttribute('data-preset-hex');
        const n = btn.getAttribute('data-preset-name');
        hexInput.value = h;
        colorPick.value = h;
        if (!nameInput.value.trim() || PRESET_COLORS.some(p => p.name === nameInput.value.trim())) {
            nameInput.value = n;
        }
    });

    // Hibe tick behavior: sets paid=0 & disables paid input while keeping market_tl editable
    const hibeCb = document.getElementById('sf-hibe');
    const paidIn = document.getElementById('sf-paid');
    const marketIn = document.getElementById('sf-market');
    const paidHint = document.getElementById('sf-paid-hint');
    function syncHibeUi() {
        if (hibeCb.checked) {
            paidIn.value = '0';
            paidIn.disabled = true;
            paidHint.textContent = 'Hibe seçili: kasaya 0 TL işlenir, güncel değer sağdan alınır.';
        } else {
            paidIn.disabled = false;
            if ((parseDec(paidIn.value) || 0) === 0 && (parseDec(marketIn.value) || 0) > 0) paidIn.value = marketIn.value;
            paidHint.textContent = 'Nakit akışı (kasa) için gerçek fatura tutarı';
        }
    }
    hibeCb.addEventListener('change', syncHibeUi);
    paidIn.addEventListener('input', () => {
        if (!hibeCb.checked && !document.getElementById('sf-id').value) {
            marketIn.value = paidIn.value;
        }
    });

    // Sealed (vakumlu) tick behavior
    const sealedCb = document.getElementById('sf-sealed');
    const openedIn = document.getElementById('sf-opened');
    const storageSel = document.getElementById('sf-storage');
    function syncSealedUi() {
        if (sealedCb.checked) {
            openedIn.value = '';
            openedIn.disabled = true;
            storageSel.value = 'vakumlu';
            storageSel.disabled = true;
        } else {
            openedIn.disabled = false;
            if (!openedIn.value) openedIn.value = todayIso();
            storageSel.disabled = false;
            if (storageSel.value === 'vakumlu') storageSel.value = 'acik';
        }
    }
    sealedCb.addEventListener('change', syncSealedUi);

    // Initial gram -> mirror remaining when adding new
    const initIn = document.getElementById('sf-initial');
    const remIn = document.getElementById('sf-remaining');
    initIn.addEventListener('input', () => {
        if (!document.getElementById('sf-id').value) remIn.value = initIn.value;
    });

    // Save spool submit
    document.getElementById('stok-spool-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await saveSpoolForm();
    });

    // Deduct modal live preview
    const sdKind = document.getElementById('sd-kind');
    const sdGrams = document.getElementById('sd-grams');
    const updateDeductPreview = () => {
        const sp = getSpools().find(s => s.id === document.getElementById('sd-spool-id').value);
        if (!sp) return;
        const kind = sdKind.value;
        const g = Math.max(0, round1(parseDec(sdGrams.value) || 0));
        document.getElementById('sd-grams-lbl').textContent = kind === 'adjust' ? 'Yeni Kalan Gram (g) *' : 'Harcanan Gram (g) *';
        document.getElementById('sd-order-wrap').style.display = kind === 'adjust' ? 'none' : '';
        const prev = document.getElementById('sd-preview');
        if (kind === 'adjust') {
            const diff = g - sp.remaining_g;
            prev.innerHTML = `Mevcut: <strong>${sp.remaining_g} g</strong> → Yeni: <strong>${g} g</strong> (${diff >= 0 ? '+' : ''}${diff} g)`;
        } else {
            const next = Math.max(0, sp.remaining_g - g);
            const costM = g * sp.tl_per_g;
            const costC = g * sp.cash_per_g;
            prev.innerHTML = `Kalan: <strong>${sp.remaining_g} g → ${next} g</strong> · Yenileme maliyeti: <strong>${fmtTL(costM)}</strong>${sp.hibe ? ' · <span style="color:var(--purple-text)">Hibe (kasa 0 TL)</span>' : ` · Kasa payı: ${fmtTL(costC)}`}`;
        }
    };
    sdKind.addEventListener('change', updateDeductPreview);
    sdGrams.addEventListener('input', updateDeductPreview);

    document.getElementById('stok-deduct-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await submitDeductForm();
    });
}

function openSpoolModal(spoolId = null) {
    ensureModals();
    const sp = spoolId ? getSpools().find(s => s.id === spoolId) : null;
    document.getElementById('stok-modal-title').innerHTML = sp
        ? `<i class="fa-solid fa-pen"></i> Makarayı Düzenle — ${esc(sp.name)}`
        : `<i class="fa-solid fa-plus-circle"></i> Yeni Makara Ekle`;
    document.getElementById('sf-id').value = sp ? sp.id : '';
    document.getElementById('sf-name').value = sp ? sp.name : '';
    document.getElementById('sf-hex').value = sp ? sp.hex : '#EDE8DF';
    document.getElementById('sf-color-pick').value = sp ? sp.hex : '#EDE8DF';
    document.getElementById('sf-brand').value = sp ? sp.brand : 'Porima';
    document.getElementById('sf-type').value = sp && MATERIAL_TYPES.includes(sp.type) ? sp.type : 'PLA';
    document.getElementById('sf-hibe').checked = sp ? sp.hibe : false;
    document.getElementById('sf-paid').value = sp ? sp.paid_tl : 600;
    document.getElementById('sf-paid').disabled = sp ? sp.hibe : false;
    document.getElementById('sf-market').value = sp ? sp.market_tl : 600;
    document.getElementById('sf-initial').value = sp ? sp.initial_g : 1000;
    document.getElementById('sf-remaining').value = sp ? sp.remaining_g : 1000;
    const isSealed = sp ? (!sp.vacuum_opened || sp.storage === 'vakumlu') : false;
    document.getElementById('sf-sealed').checked = isSealed;
    document.getElementById('sf-opened').value = isSealed ? '' : (sp ? sp.vacuum_opened : todayIso());
    document.getElementById('sf-opened').disabled = isSealed;
    document.getElementById('sf-storage').value = isSealed ? 'vakumlu' : (sp ? sp.storage : 'acik');
    document.getElementById('sf-storage').disabled = isSealed;
    document.getElementById('sf-low').value = sp ? sp.low_threshold_g : 150;
    document.getElementById('sf-loc').value = sp ? sp.location : '';
    document.getElementById('sf-notes').value = sp ? sp.notes : '';
    document.getElementById('stok-spool-modal').classList.add('open');
    setTimeout(() => document.getElementById('sf-name').focus(), 40);
}

async function saveSpoolForm() {
    if (!ctx) return;
    const id = document.getElementById('sf-id').value.trim();
    const name = document.getElementById('sf-name').value.trim();
    const hex = validHex(document.getElementById('sf-hex').value) || '#94A3B8';
    const brand = document.getElementById('sf-brand').value.trim();
    const type = document.getElementById('sf-type').value || 'PLA';
    const hibe = document.getElementById('sf-hibe').checked;
    const marketRaw = parseDec(document.getElementById('sf-market').value);
    const paidRaw = parseDec(document.getElementById('sf-paid').value);
    const market = Math.max(0, round2(Number.isFinite(marketRaw) ? marketRaw : 0));
    const paid = hibe ? 0 : Math.max(0, round2(Number.isFinite(paidRaw) ? paidRaw : 0));
    const initial = Math.max(10, round1(parseDec(document.getElementById('sf-initial').value) || 1000));
    const remRaw = parseDec(document.getElementById('sf-remaining').value);
    const remaining = Math.max(0, round1(Number.isFinite(remRaw) ? remRaw : 0));
    const sealed = document.getElementById('sf-sealed').checked;
    const opened = sealed ? '' : (document.getElementById('sf-opened').value || todayIso());
    const storage = sealed ? 'vakumlu' : (document.getElementById('sf-storage').value || 'acik');
    const low = Math.max(0, Math.round(Number(document.getElementById('sf-low').value) || 150));
    const loc = document.getElementById('sf-loc').value.trim();
    const notes = document.getElementById('sf-notes').value.trim();
    if (!name) { ctx.toast('Renk adı gerekli.', 'error'); return; }

    const now = Date.now();
    const existing = id ? getSpools().find(s => s.id === id) : null;
    const targetId = id || ('fil_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6));
    const payload = {
        name,
        color: name,        // geriye dönük uyumluluk
        hex,
        brand,
        type,
        initial_g: initial,
        remaining_g: remaining,
        wasted_g: existing ? existing.wasted_g : 0,
        hibe,
        paid_tl: paid,
        market_tl: market,
        vacuum_opened: opened,
        last_dried: existing ? existing.last_dried : '',
        storage,
        low_threshold_g: low,
        location: loc,
        notes,
        archived: existing ? existing.archived : false,
        createdAt: existing && existing.createdAt ? existing.createdAt : now,
        updatedAt: now
    };

    try {
        await ctx.set(ctx.ref(ctx.db, `admin/inventory/filaments/${targetId}`), payload);
        if (!existing) {
            await addLog({
                spoolId: targetId, spoolName: name, hex, kind: 'add', grams: remaining,
                orderId: '', unitCostTl: market, cashCostTl: paid,
                note: `${hibe ? 'Hibe makara' : 'Satın alındı'} (${brand || type}, ${initial}g)`
            });
        }
        document.getElementById('stok-spool-modal').classList.remove('open');
        ctx.toast(existing ? `${name} güncellendi.` : `${name} stoğa eklendi.`, 'success');
        ctx.audit(existing ? 'stok_duzenle' : 'stok_ekle', targetId, `${name} (${remaining}g, ${hibe ? 'Hibe' : fmtTL(paid)})`);
    } catch (err) {
        console.error('saveSpoolForm:', err);
        ctx.toast('Kaydedilemedi: ' + (err.message || err), 'error');
    }
}

function populateOrderSelect(selEl, preselectOrderId = '') {
    const orders = (ctx && ctx.getOrders()) || {};
    const list = Object.entries(orders)
        .map(([k, o]) => ({
            id: String(k).replace(/^#/, ''),
            name: (o && o.shippingInfo && (o.shippingInfo.fullname || o.shippingInfo.name)) || (o && o.customerName) || '',
            ts: (o && (o.createdAt || o.timestamp || 0)) || 0,
            status: (o && o.status) || ''
        }))
        .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
        .slice(0, 40);
    selEl.innerHTML = `<option value="">— Sipariş seçme (genel) —</option>` + list.map(o =>
        `<option value="${esc(o.id)}" ${o.id === preselectOrderId ? 'selected' : ''}>#${esc(o.id)}${o.name ? ' · ' + esc(o.name) : ''}${o.status ? ' (' + esc(o.status) + ')' : ''}</option>`
    ).join('');
}

function openDeductModal(spoolId, defaultKind = 'print', preselectOrderId = '') {
    ensureModals();
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) return;
    document.getElementById('sd-spool-id').value = sp.id;
    document.getElementById('sd-kind').value = defaultKind;
    document.getElementById('sd-grams').value = defaultKind === 'adjust' ? String(sp.remaining_g) : '';
    document.getElementById('sd-note').value = '';
    document.getElementById('sd-spool-banner').innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="width:18px;height:18px;border-radius:50%;background:${esc(sp.hex)};border:1px solid #0004;display:inline-block;flex-shrink:0;"></span>
        <div>
          <strong>${esc(sp.name)}</strong> <span style="color:var(--text-muted);">(${esc(sp.brand ? sp.brand + ' · ' : '')}${esc(sp.type)})</span>
          <div style="font-size:.76rem;color:var(--text-muted);">Kalan: <strong>${sp.remaining_g} g</strong> / ${sp.initial_g} g · ${fmtTL(sp.tl_per_g * 100)} / 100g</div>
        </div>
      </div>
    `;
    populateOrderSelect(document.getElementById('sd-order'), preselectOrderId);
    document.getElementById('sd-kind').dispatchEvent(new Event('change'));
    document.getElementById('stok-deduct-modal').classList.add('open');
    setTimeout(() => document.getElementById('sd-grams').focus(), 40);
}

async function addLog(entry) {
    if (!ctx) return;
    const logRef = ctx.push(ctx.ref(ctx.db, 'admin/inventory/logs'));
    await ctx.set(logRef, {
        at: Date.now(),
        by: (ctx.getUserEmail && ctx.getUserEmail()) || '',
        ...entry
    });
}

export async function recordConsumption({ spoolId, grams, kind = 'print', orderId = '', note = '' }) {
    if (!ctx) return false;
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) { ctx.toast('Makara bulunamadı.', 'error'); return false; }
    const g = Math.max(0, round1(parseDec(grams) || 0));
    if (kind !== 'adjust' && g <= 0) { ctx.toast('Geçerli bir gram girin.', 'error'); return false; }

    let nextRem = sp.remaining_g;
    let nextWaste = sp.wasted_g;
    let deltaG = g;
    if (kind === 'adjust') {
        nextRem = g;
        deltaG = round1(g - sp.remaining_g);
    } else {
        nextRem = Math.max(0, round1(sp.remaining_g - g));
        if (kind === 'waste') nextWaste = round1(sp.wasted_g + g);
    }

    const unitCostTl = kind === 'adjust' ? 0 : Number((g * sp.tl_per_g).toFixed(2));
    const cashCostTl = kind === 'adjust' ? 0 : Number((g * sp.cash_per_g).toFixed(2));

    await ctx.update(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`), {
        remaining_g: nextRem,
        wasted_g: nextWaste,
        updatedAt: Date.now()
    });
    await addLog({
        spoolId: sp.id,
        spoolName: sp.name,
        hex: sp.hex,
        kind,
        grams: deltaG,
        orderId: String(orderId || '').replace(/^#/, ''),
        unitCostTl,
        cashCostTl,
        note: String(note || '').trim().slice(0, 140)
    });

    const msg = kind === 'adjust'
        ? `${sp.name} kalan gramı ${nextRem} g olarak güncellendi.`
        : `${sp.name}: −${g} g (${kind === 'waste' ? 'Fire' : 'Baskı'}) · Kalan: ${nextRem} g`;
    ctx.toast(msg, 'success');
    ctx.audit('stok_sarf', sp.id, `${msg}${orderId ? ' · Sipariş #' + orderId : ''}`);
    return true;
}

async function submitDeductForm() {
    const ok = await recordConsumption({
        spoolId: document.getElementById('sd-spool-id').value,
        kind: document.getElementById('sd-kind').value,
        grams: document.getElementById('sd-grams').value,
        orderId: document.getElementById('sd-order').value,
        note: document.getElementById('sd-note').value
    });
    if (ok) document.getElementById('stok-deduct-modal').classList.remove('open');
}

async function markDried(spoolId) {
    if (!ctx) return;
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) return;
    const today = todayIso();
    await ctx.update(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`), {
        last_dried: today,
        vacuum_opened: sp.vacuum_opened || today,
        storage: sp.storage === 'vakumlu' ? 'acik' : sp.storage,
        updatedAt: Date.now()
    });
    await addLog({
        spoolId: sp.id, spoolName: sp.name, hex: sp.hex,
        kind: 'dry', grams: 0, orderId: '', unitCostTl: 0, cashCostTl: 0,
        note: `Kurutuldu (${formatDateTr(today)})`
    });
    ctx.toast(`${sp.name} kurutuldu olarak işaretlendi — nem sayacı sıfırlandı.`, 'success');
    ctx.audit('stok_kurut', sp.id, `${sp.name} kurutuldu`);
}

async function openVacuumPack(spoolId) {
    if (!ctx) return;
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) return;
    const today = todayIso();
    await ctx.update(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`), {
        vacuum_opened: today,
        storage: 'acik',
        updatedAt: Date.now()
    });
    ctx.toast(`${sp.name} paketi bugün (${formatDateTr(today)}) açıldı olarak kaydedildi.`, 'success');
}

async function toggleArchive(spoolId) {
    if (!ctx) return;
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) return;
    const next = !sp.archived;
    await ctx.update(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`), {
        archived: next,
        updatedAt: Date.now()
    });
    ctx.toast(next ? `${sp.name} arşive alındı.` : `${sp.name} tekrar aktife alındı.`, 'success');
}

async function deleteSpool(spoolId) {
    if (!ctx) return;
    const sp = getSpools().find(s => s.id === spoolId);
    if (!sp) return;
    if (!confirm(`"${sp.name}" makarasını kalıcı olarak silmek istiyor musunuz?\n(Bitmişse silmek yerine "Arşivle" kullanmanız önerilir.)`)) return;
    await ctx.remove(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`));
    ctx.toast(`${sp.name} silindi.`, 'success');
    ctx.audit('stok_sil', sp.id, sp.name);
}

async function undoLog(logId) {
    if (!ctx) return;
    const log = getLogs().find(l => l.id === logId);
    if (!log) return;
    if (!confirm(`Bu kaydı silip gramı geri almak istiyor musunuz?\n(${log.spoolName || ''} · ${log.grams || 0}g)`)) return;
    const sp = getSpools().find(s => s.id === log.spoolId);
    if (sp && (log.kind === 'print' || log.kind === 'waste')) {
        const g = Math.max(0, Number(log.grams) || 0);
        await ctx.update(ctx.ref(ctx.db, `admin/inventory/filaments/${sp.id}`), {
            remaining_g: sp.remaining_g + g,
            wasted_g: log.kind === 'waste' ? Math.max(0, sp.wasted_g - g) : sp.wasted_g,
            updatedAt: Date.now()
        });
    }
    await ctx.remove(ctx.ref(ctx.db, `admin/inventory/logs/${logId}`));
    ctx.toast('Kayıt geri alındı.', 'success');
}

async function syncAiPalette() {
    if (!ctx || !ctx.call) return;
    const active = getSpools().filter(s => !s.archived && s.remaining_g >= Math.max(50, s.low_threshold_g));
    const seen = new Set();
    const list = [];
    for (const s of active) {
        const key = s.hex.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ ad: s.name.slice(0, 30), hex: key });
    }
    if (list.length < 2) {
        ctx.toast('AI palet senkronu için stokta en az 2 farklı aktif renk olmalı.', 'error');
        return;
    }
    if (!confirm(`Stokta yeterli gramı olan ${list.length} renk AI filament paletine (/data/filamentler.json) yazılsın mı?\n\n${list.map(x => '• ' + x.ad + ' (' + x.hex + ')').join('\n')}`)) return;
    try {
        await ctx.call('portreFilamanlar', { filamentler: list });
        ctx.toast(`AI paleti güncellendi (${list.length} stoktaki renk).`, 'success');
        ctx.audit('stok_palet_sync', 'filamentler', `${list.length} renk`);
    } catch (err) {
        ctx.toast('Palet senkronu başarısız: ' + (err.message || err), 'error');
    }
}

// ---------- Main Stock Section Render ----------
function ensureSectionShell() {
    const sec = document.getElementById('stock-section');
    if (!sec || uiReady) return;
    uiReady = true;
    sec.innerHTML = `
      <div class="section-header" style="flex-wrap:wrap;gap:12px;">
        <div>
          <h2>Filament & Makara Stoğu</h2>
          <p class="section-desc">Gramaj çetelesi, hibe/nakit ayrımı, vakum açılma &amp; nem takibi ve sipariş bazlı sarfiyat.</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" id="stok-btn-sync-ai" class="btn secondary" title="Stoktaki renkleri AI figür/teklif paletine aktar"><i class="fa-solid fa-palette"></i> AI Paletine Aktar</button>
          <button type="button" id="stok-btn-add" class="btn primary"><i class="fa-solid fa-plus"></i> Yeni Makara Ekle</button>
        </div>
      </div>

      <div class="stok-kpi-grid" id="stok-kpi-grid"></div>

      <div class="stok-toolbar">
        <div class="stok-pills" id="stok-filter-pills"></div>
        <div class="stok-controls">
          <input type="search" id="stok-search" class="input-box" placeholder="Renk, marka, malzeme ara..." style="width:205px;">
          <select id="stok-sort" class="select-box" aria-label="Sıralama">
            <option value="remaining">Kalan Gram (Az → Çok)</option>
            <option value="humidity">Nem Riski (Yüksek → Düşük)</option>
            <option value="name">Ada Göre (A–Z)</option>
            <option value="newest">En Yeni Eklenen</option>
          </select>
        </div>
      </div>

      <div class="stok-grid" id="stok-cards-grid"></div>

      <div class="stok-logs-card">
        <div class="stok-logs-head">
          <div>
            <h4 style="margin:0;"><i class="fa-solid fa-clock-rotate-left"></i> Son Sarfiyat &amp; Stok Hareketleri</h4>
            <small style="color:var(--text-muted);">Sipariş baskıları, fireler, kurutmalar ve makara girişleri</small>
          </div>
          <button type="button" id="stok-toggle-logs" class="btn-sm secondary">Gizle</button>
        </div>
        <div id="stok-logs-list"></div>
      </div>
    `;

    document.getElementById('stok-btn-add').addEventListener('click', () => openSpoolModal(null));
    document.getElementById('stok-btn-sync-ai').addEventListener('click', syncAiPalette);
    document.getElementById('stok-search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
    document.getElementById('stok-sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
    document.getElementById('stok-toggle-logs').addEventListener('click', () => {
        state.showLogs = !state.showLogs;
        document.getElementById('stok-logs-list').style.display = state.showLogs ? '' : 'none';
        document.getElementById('stok-toggle-logs').textContent = state.showLogs ? 'Gizle' : 'Göster';
    });

    // Delegated click handlers inside stock section
    sec.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-stok-filter]');
        if (pill) {
            state.filter = pill.getAttribute('data-stok-filter');
            render();
            return;
        }
        const act = e.target.closest('[data-stok-act]');
        if (!act) return;
        const kind = act.getAttribute('data-stok-act');
        const id = act.getAttribute('data-id');
        if (kind === 'deduct') openDeductModal(id, 'print');
        else if (kind === 'waste') openDeductModal(id, 'waste');
        else if (kind === 'adjust') openDeductModal(id, 'adjust');
        else if (kind === 'dry') markDried(id);
        else if (kind === 'open-pack') openVacuumPack(id);
        else if (kind === 'edit') openSpoolModal(id);
        else if (kind === 'archive') toggleArchive(id);
        else if (kind === 'delete') deleteSpool(id);
        else if (kind === 'undo-log') undoLog(id);
    });
}

export function render() {
    if (!ctx) return;
    injectStyles();
    ensureModals();
    ensureSectionShell();

    const spools = getSpools();
    const logs = getLogs();
    const sum = getSummary();

    // Per-spool order usage stats from logs
    const spoolStats = new Map();
    for (const l of logs) {
        if (!l.spoolId) continue;
        const cur = spoolStats.get(l.spoolId) || { orders: new Set(), printG: 0, wasteG: 0 };
        if (l.kind === 'print') {
            cur.printG += Math.max(0, Number(l.grams) || 0);
            if (l.orderId) cur.orders.add(l.orderId);
        } else if (l.kind === 'waste') {
            cur.wasteG += Math.max(0, Number(l.grams) || 0);
        }
        spoolStats.set(l.spoolId, cur);
    }

    // 1) KPI cards
    const kpiEl = document.getElementById('stok-kpi-grid');
    if (kpiEl) {
        kpiEl.innerHTML = `
          <div class="stok-kpi is-clickable" data-stok-filter="active">
            <div class="stok-kpi-top"><span>Aktif Filament Stoğu</span><i class="fa-solid fa-cubes-stacked" style="color:var(--accent);"></i></div>
            <div class="stok-kpi-val">${fmtG(sum.totalRemainingG)}</div>
            <div class="stok-kpi-sub">${sum.activeCount} aktif makara${sum.lowCount ? ` · <strong style="color:var(--danger-text);">${sum.lowCount} kritik (&lt;eşik)</strong>` : ' · tümü yeterli'}</div>
          </div>
          <div class="stok-kpi is-clickable" data-stok-filter="hibe">
            <div class="stok-kpi-top"><span>Raftaki Envanter Değeri</span><i class="fa-solid fa-gem" style="color:var(--success-text);"></i></div>
            <div class="stok-kpi-val">${fmtTL(sum.totalMarketValueRemainingTl)}</div>
            <div class="stok-kpi-sub">Güncel yenileme değeri · <strong>${sum.hibeCount}</strong> hibe (${fmtTL(sum.totalHibeMarketTl)})</div>
          </div>
          <div class="stok-kpi is-clickable" data-stok-filter="paid">
            <div class="stok-kpi-top"><span>Makara Nakit Çıkışı (Kasa)</span><i class="fa-solid fa-wallet" style="color:var(--purple-text);"></i></div>
            <div class="stok-kpi-val">${fmtTL(sum.totalPaidTl)}</div>
            <div class="stok-kpi-sub">${sum.paidCount} satın alınan makara (hibeler 0 ₺) · Baskı: ${fmtG(sum.loggedPrintG)} · Fire: ${fmtG(sum.loggedWasteG)}</div>
          </div>
          <div class="stok-kpi is-clickable" data-stok-filter="wet">
            <div class="stok-kpi-top"><span>Nem / Kurutma Durumu</span><i class="fa-solid fa-droplet" style="color:${sum.wetCount ? '#EF4444' : sum.warnCount ? '#F59E0B' : '#10B981'};"></i></div>
            <div class="stok-kpi-val">${sum.wetCount ? `${sum.wetCount} Kurutulmalı` : sum.warnCount ? `${sum.warnCount} Dikkat` : 'Tümü Kuru'}</div>
            <div class="stok-kpi-sub">${sum.wetCount} kırmızı · ${sum.warnCount} sarı · ${Math.max(0, sum.activeCount - sum.wetCount - sum.warnCount)} kuru/vakumlu</div>
          </div>
        `;
    }

    // 2) Filter pills
    const pillsEl = document.getElementById('stok-filter-pills');
    if (pillsEl) {
        const pill = (key, label, count) =>
            `<button type="button" class="stok-pill${state.filter === key ? ' active' : ''}" data-stok-filter="${key}">${label}<span class="cnt">${count}</span></button>`;
        pillsEl.innerHTML = [
            pill('active', 'Aktif', sum.activeCount),
            pill('low', 'Kritik Stok', sum.lowCount),
            pill('wet', 'Nemli / Dikkat', sum.wetCount + sum.warnCount),
            pill('hibe', 'Hibe', sum.hibeCount),
            pill('paid', 'Satın Alınan', sum.paidCount),
            pill('archived', 'Arşiv', sum.archivedCount),
            pill('all', 'Tümü', sum.totalCount)
        ].join('');
    }

    // 3) Filter & sort spools
    const q = state.search.trim().toLocaleLowerCase('tr');
    let list = spools.filter(s => {
        if (state.filter === 'active' && s.archived) return false;
        if (state.filter === 'archived' && !s.archived) return false;
        if (state.filter === 'low' && (s.archived || s.remaining_g > s.low_threshold_g)) return false;
        if (state.filter === 'hibe' && !s.hibe) return false;
        if (state.filter === 'paid' && s.hibe) return false;
        if (state.filter === 'wet') {
            if (s.archived) return false;
            const h = computeHumidity(s);
            if (h.level !== 'wet' && h.level !== 'warn') return false;
        }
        if (q) {
            const hay = `${s.name} ${s.brand} ${s.type} ${s.location} ${s.notes} ${s.hex}`.toLocaleLowerCase('tr');
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    list.sort((a, b) => {
        if (state.sort === 'humidity') return computeHumidity(b).pct - computeHumidity(a).pct;
        if (state.sort === 'name') return a.name.localeCompare(b.name, 'tr');
        if (state.sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0);
        return a.remaining_g - b.remaining_g;
    });

    // 4) Render spool cards
    const gridEl = document.getElementById('stok-cards-grid');
    if (gridEl) {
        if (!list.length) {
            gridEl.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;padding:34px 16px;color:var(--text-muted);">
              <i class="fa-solid fa-compact-disc" style="font-size:2rem;opacity:.45;margin-bottom:8px;display:block;"></i>
              Bu filtrede makara bulunamadı. Sağ üstten <strong>Yeni Makara Ekle</strong> ile mevcut makaralarını girebilirsin.
            </div>`;
        } else {
            gridEl.innerHTML = list.map(s => {
                const pct = Math.max(0, Math.min(100, Math.round((s.remaining_g / s.initial_g) * 100)));
                const isLow = !s.archived && s.remaining_g <= s.low_threshold_g;
                const hum = computeHumidity(s);
                const st = spoolStats.get(s.id) || { orders: new Set(), printG: 0, wasteG: 0 };
                const remVal = s.remaining_g * s.tl_per_g;
                const usedVal = s.used_g * s.tl_per_g;
                const barColor = isLow ? '#EF4444' : (pct < 35 ? '#F59E0B' : s.hex);

                return `
                  <div class="stok-card${isLow ? ' is-low' : ''}${hum.level === 'wet' ? ' is-wet' : ''}${s.archived ? ' is-archived' : ''}">
                    <div class="stok-card-head">
                      <div class="stok-swatch-wrap">
                        <div class="stok-swatch" style="background:${esc(s.hex)};"></div>
                        <div style="min-width:0;">
                          <div class="stok-title">${esc(s.name)}</div>
                          <div class="stok-meta">
                            <span>${esc(s.brand || 'Markasız')}</span>
                            <span>·</span>
                            <strong>${esc(s.type)}</strong>
                            ${s.location ? `<span>· <i class="fa-solid fa-location-dot"></i> ${esc(s.location)}</span>` : ''}
                          </div>
                        </div>
                      </div>
                      <div class="stok-badges">
                        ${s.hibe
                            ? `<span class="stok-badge hibe" title="Kasadan 0 TL çıktı; birim maliyet güncel değerden hesaplanır"><i class="fa-solid fa-gift"></i> Hibe</span>`
                            : `<span class="stok-badge paid" title="Satın alınan makara">${fmtTL(s.paid_tl)}</span>`}
                        <span class="stok-badge ${hum.level}" title="${esc(hum.tip)}"><i class="fa-solid ${hum.level === 'sealed' ? 'fa-box-archive' : 'fa-droplet'}"></i> ${esc(hum.label)}</span>
                        ${isLow ? `<span class="stok-badge low"><i class="fa-solid fa-triangle-exclamation"></i> Azaldı</span>` : ''}
                      </div>
                    </div>

                    <div class="stok-bar-block">
                      <div class="stok-bar-row">
                        <span><strong>${s.remaining_g.toLocaleString('tr-TR')} g</strong> <span style="color:var(--text-muted);">/ ${s.initial_g.toLocaleString('tr-TR')} g (%${pct})</span></span>
                        <span style="color:var(--text-muted);font-size:.75rem;">${fmtTL(s.tl_per_g * 100)} / 100g</span>
                      </div>
                      <div class="stok-bar-track">
                        <div class="stok-bar-fill" style="width:${pct}%;background:${esc(barColor)};"></div>
                      </div>
                    </div>

                    <div class="stok-details-grid">
                      <div class="stok-detail-item">
                        <span class="stok-detail-lbl">Vakum Açılma / Saklama</span>
                        <span class="stok-detail-val">${s.vacuum_opened ? `${formatDateTr(s.vacuum_opened)} · ${STORAGE_LABELS[s.storage]}` : 'Kapalı / Vakumlu'}</span>
                      </div>
                      <div class="stok-detail-item">
                        <span class="stok-detail-lbl">Kalan Stok Değeri (Yenileme)</span>
                        <span class="stok-detail-val">${fmtTL(remVal)} <span style="font-weight:400;color:var(--text-muted);">(${fmtTL(s.market_tl)}/makara)</span></span>
                      </div>
                      <div class="stok-detail-item">
                        <span class="stok-detail-lbl">Harcanan / Fire</span>
                        <span class="stok-detail-val">${s.used_g} g${s.wasted_g ? ` <span style="color:var(--danger-text);">(Fire: ${s.wasted_g} g)</span>` : ''} · ${st.orders.size} sipariş</span>
                      </div>
                      <div class="stok-detail-item">
                        <span class="stok-detail-lbl">${s.hibe ? 'Kasa / Yenileme Payı' : 'Kasa / Harcanan Pay'}</span>
                        <span class="stok-detail-val">${s.hibe ? `Kasa 0 ₺ · Değer: ${fmtTL(usedVal)}` : `Ödenen ${fmtTL(s.paid_tl)} · Çıkan: ${fmtTL(usedVal)}`}</span>
                      </div>
                    </div>

                    ${s.notes ? `<div style="font-size:.74rem;color:var(--text-muted);"><i class="fa-regular fa-note-sticky"></i> ${esc(s.notes)}</div>` : ''}

                    <div class="stok-card-actions">
                      <button type="button" class="btn-sm primary" data-stok-act="deduct" data-id="${esc(s.id)}"><i class="fa-solid fa-minus"></i> Gram Düş</button>
                      <button type="button" class="btn-sm secondary" data-stok-act="waste" data-id="${esc(s.id)}" title="Hatalı baskı / fire kaydet"><i class="fa-solid fa-fire"></i> Fire</button>
                      ${!s.vacuum_opened || s.storage === 'vakumlu'
                          ? `<button type="button" class="btn-sm secondary" data-stok-act="open-pack" data-id="${esc(s.id)}" title="Paketi bugün açıldı olarak işaretle"><i class="fa-solid fa-box-open"></i> Paketi Aç</button>`
                          : `<button type="button" class="btn-sm secondary" data-stok-act="dry" data-id="${esc(s.id)}" title="Kurutucuya alındı, nem sayacını sıfırla"><i class="fa-solid fa-sun"></i> Kurutuldu</button>`}
                      <button type="button" class="btn-sm secondary" data-stok-act="adjust" data-id="${esc(s.id)}" title="Tartı ile kalan gramı düzelt"><i class="fa-solid fa-scale-unbalanced"></i> Tartım</button>
                      <button type="button" class="btn-sm secondary" data-stok-act="edit" data-id="${esc(s.id)}" title="Düzenle"><i class="fa-solid fa-pen"></i></button>
                      <button type="button" class="btn-sm secondary" data-stok-act="archive" data-id="${esc(s.id)}" title="${s.archived ? 'Aktife Al' : 'Arşivle'}"><i class="fa-solid ${s.archived ? 'fa-box-open' : 'fa-archive'}"></i></button>
                      <button type="button" class="btn-sm danger" data-stok-act="delete" data-id="${esc(s.id)}" title="Kalıcı Sil"><i class="fa-solid fa-trash"></i></button>
                    </div>
                  </div>
                `;
            }).join('');
        }
    }

    // 5) Recent logs list
    const logsEl = document.getElementById('stok-logs-list');
    if (logsEl) {
        const recent = logs.slice(0, 30);
        if (!recent.length) {
            logsEl.innerHTML = `<div style="padding:12px 0;color:var(--text-muted);font-size:.82rem;">Henüz stok hareketi yok.</div>`;
        } else {
            const kindBadge = {
                print: `<span class="stok-badge paid">Baskı</span>`,
                waste: `<span class="stok-badge wet">Fire</span>`,
                adjust: `<span class="stok-badge warn">Tartım</span>`,
                dry: `<span class="stok-badge dry">Kurutuldu</span>`,
                add: `<span class="stok-badge hibe">Yeni Makara</span>`
            };
            logsEl.innerHTML = recent.map(l => {
                const g = Number(l.grams) || 0;
                const gStr = l.kind === 'dry' ? '—' : (l.kind === 'add' ? `+${g} g` : (l.kind === 'adjust' ? `${g >= 0 ? '+' : ''}${g} g` : `−${g} g`));
                return `
                  <div class="stok-log-row">
                    <span class="log-time" style="color:var(--text-muted);font-size:.74rem;">${formatTsTr(l.at)}</span>
                    <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0;">
                      ${l.hex ? `<i style="width:10px;height:10px;border-radius:50%;background:${esc(l.hex)};border:1px solid #0004;display:inline-block;"></i>` : ''}
                      <strong>${esc(l.spoolName || 'Makara')}</strong>
                      ${kindBadge[l.kind] || ''}
                      ${l.orderId ? `<span style="font-family:monospace;font-weight:700;color:var(--accent);">#${esc(l.orderId)}</span>` : ''}
                      ${l.note ? `<span style="color:var(--text-muted);">${esc(l.note)}</span>` : ''}
                    </div>
                    <strong style="text-align:right;color:${l.kind === 'waste' ? 'var(--danger-text)' : 'var(--text-main)'};">${gStr}</strong>
                    <span class="log-cost" style="text-align:right;color:var(--text-muted);font-size:.75rem;">${l.unitCostTl ? fmtTL(l.unitCostTl) : '—'}</span>
                    <button type="button" class="btn-icon" data-stok-act="undo-log" data-id="${esc(l.id)}" title="Kaydı geri al" style="color:var(--text-muted);"><i class="fa-solid fa-rotate-left"></i></button>
                  </div>
                `;
            }).join('');
        }
    }

    // 6) Update Finance summary strip if present
    renderFinanceStrip(sum);

    // 7) Update sidebar badge for low/wet alerts
    const navBadge = document.getElementById('stock-nav-badge');
    if (navBadge) {
        const alertCount = sum.lowCount + sum.wetCount;
        navBadge.textContent = String(alertCount);
        navBadge.hidden = alertCount === 0;
    }
}

// ---------- Order Detail Modal Box ("Filament Düş") ----------
export function renderOrderFilamentBox(orderId) {
    if (!ctx) return;
    injectStyles();
    const box = document.getElementById('modal-filament-box');
    if (!box) return;
    const cleanId = String(orderId || '').replace(/^#/, '');
    const spools = getSpools().filter(s => !s.archived);
    const logs = getLogs().filter(l => String(l.orderId || '').replace(/^#/, '') === cleanId && (l.kind === 'print' || l.kind === 'waste'));
    const totalG = logs.reduce((acc, l) => acc + Math.max(0, Number(l.grams) || 0), 0);
    const totalMarket = logs.reduce((acc, l) => acc + Math.max(0, Number(l.unitCostTl) || 0), 0);
    const totalCash = logs.reduce((acc, l) => acc + Math.max(0, Number(l.cashCostTl) || 0), 0);

    const opts = spools.length
        ? spools.map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.type)} · kalan ${s.remaining_g}g${s.hibe ? ' · Hibe' : ''})</option>`).join('')
        : `<option value="">Aktif makara yok (önce Stok sekmesinden ekleyin)</option>`;

    const listHtml = logs.length
        ? `<ul class="stok-order-list">${logs.map(l => `
            <li>
              <span>
                ${l.hex ? `<i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${esc(l.hex)};border:1px solid #0004;margin-right:5px;vertical-align:-1px;"></i>` : ''}
                <strong>${esc(l.spoolName || '')}</strong> · ${l.kind === 'waste' ? '<span style="color:var(--danger-text);">Fire</span>' : 'Baskı'} <strong>${l.grams} g</strong>
                · Yenileme: ${fmtTL(l.unitCostTl)}${l.note ? ` · <span style="color:var(--text-muted);">${esc(l.note)}</span>` : ''}
              </span>
              <button type="button" class="btn-icon" data-order-fil-undo="${esc(l.id)}" title="Geri al"><i class="fa-solid fa-xmark"></i></button>
            </li>`).join('')}</ul>
           <div style="margin-top:6px;font-size:.76rem;color:var(--text-muted);">
             Bu sipariş toplamı: <strong>${totalG} g</strong> · Yenileme maliyeti: <strong>${fmtTL(totalMarket)}</strong> · Kasa payı: <strong>${fmtTL(totalCash)}</strong>
           </div>`
        : `<div class="order-extra-text">Bu sipariş için henüz filament sarfiyatı düşülmedi.</div>`;

    box.innerHTML = `
      <h4 class="order-extra-h"><i class="fa-solid fa-compact-disc"></i> Filament Sarfiyatı <small>(stoktan düş)</small></h4>
      ${listHtml}
      <div class="stok-order-form">
        <select id="of-spool" class="select-box">${opts}</select>
        <input type="text" inputmode="decimal" id="of-grams" class="input-box" style="width:96px;" placeholder="Gram (50,5)">
        <select id="of-kind" class="select-box" style="width:110px;">
          <option value="print">Baskı</option>
          <option value="waste">Fire</option>
        </select>
        <button type="button" id="of-submit" class="btn-sm primary" ${spools.length ? '' : 'disabled'}><i class="fa-solid fa-minus"></i> Stoktan Düş</button>
      </div>
    `;

    const btn = box.querySelector('#of-submit');
    if (btn) {
        btn.addEventListener('click', async () => {
            const spoolId = box.querySelector('#of-spool').value;
            const grams = box.querySelector('#of-grams').value;
            const kind = box.querySelector('#of-kind').value;
            const ok = await recordConsumption({ spoolId, grams, kind, orderId: cleanId, note: `Sipariş #${cleanId}` });
            if (ok) renderOrderFilamentBox(cleanId);
        });
    }
    box.querySelectorAll('[data-order-fil-undo]').forEach(ub => {
        ub.addEventListener('click', async () => {
            await undoLog(ub.getAttribute('data-order-fil-undo'));
            renderOrderFilamentBox(cleanId);
        });
    });
}

// ---------- Finance Section Strip ----------
export function renderFinanceStrip(sumArg) {
    const el = document.getElementById('fin-filament-strip');
    if (!el) return;
    const sum = sumArg || getSummary();
    el.innerHTML = `
      <div class="card" style="padding:14px 16px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <h4 style="margin:0;"><i class="fa-solid fa-compact-disc"></i> Filament &amp; Makara Kasa Özeti</h4>
            <small style="color:var(--text-muted);">Hibe makaralar kasadan 0 TL çıkar ama raftaki envanter &amp; birim maliyette güncel değeriyle izlenir.</small>
          </div>
          <button type="button" id="fin-go-stock" class="btn-sm secondary"><i class="fa-solid fa-cubes-stacked"></i> Stok Sekmesine Git</button>
        </div>
        <div class="stok-fin-strip">
          <div class="stok-kpi">
            <div class="stok-kpi-top"><span>Satın Alınan Makara (Kasa)</span></div>
            <div class="stok-kpi-val">${fmtTL(sum.totalPaidTl)}</div>
            <div class="stok-kpi-sub">${sum.paidCount} makara · Hibeler (0 ₺): ${sum.hibeCount} adet</div>
          </div>
          <div class="stok-kpi">
            <div class="stok-kpi-top"><span>Raftaki Kalan Envanter</span></div>
            <div class="stok-kpi-val">${fmtTL(sum.totalMarketValueRemainingTl)}</div>
            <div class="stok-kpi-sub">${fmtG(sum.totalRemainingG)} aktif stok (${sum.activeCount} makara)</div>
          </div>
          <div class="stok-kpi">
            <div class="stok-kpi-top"><span>Kayıtlı Baskı + Fire Sarfiyatı</span></div>
            <div class="stok-kpi-val">${fmtTL(sum.loggedPrintMarketTl + sum.loggedWasteMarketTl)}</div>
            <div class="stok-kpi-sub">Baskı: ${fmtG(sum.loggedPrintG)} (${fmtTL(sum.loggedPrintMarketTl)}) · Fire: ${fmtG(sum.loggedWasteG)} (${fmtTL(sum.loggedWasteMarketTl)})</div>
          </div>
        </div>
      </div>
    `;
    const btn = document.getElementById('fin-go-stock');
    if (btn && ctx && ctx.goPage) btn.addEventListener('click', () => ctx.goPage('stock'));
}

export function init(context) {
    ctx = context;
    render();
}
