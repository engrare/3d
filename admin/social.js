/* Sosyal Medya & Reklam sekmesi: Instagram rakamları, Reels performans analizi, YouTube Shorts, AI öğrenimleri, reklam.
   YouTube (2026-11-28): aynı videolar edit.engrare.com'dan Instagram'la birlikte Shorts olarak da yüklenir; sunucu kanalın
   rakamlarını Instagram'la aynı yenilemede çeker (data.youtube). Reels tablosunda YouTube izlenmesi ayrı sütun + "Toplam
   izlenme" (Instagram görüntüleme + YouTube izlenme). Puan ve AI öğrenimi yalnız Instagram'a göre: YouTube Data API
   izleme süresi / geçme oranı vermiyor, karıştırmak puanı bozardı. Günlük YouTube izlenmesi her gece kaydedilen toplamların farkı.
   Veri edit.engrare.com sunucusunda durur (AI Stüdyo da oradan öğrenir). Panel iki fonksiyonla okur:
   socialStats (kayıtlı veri, Meta'ya gidilmez) ve socialRefresh (Yenile: Meta'dan yeniden çeker).
   Sunucu ayrıca her gece 00:00'da yeniler. Panel kendiliğinden yenilemez; yalnız arka planda video incelemesi
   ya da AI yorumu sürerken kayıtlı veriyi 20 sn'de bir okur (en çok 15 dk, sekme açıkken).
   Grafikler satır içi SVG: tek eksen, ölçeği farklı ölçümler ayrı küçük grafiklerde, dokunulan noktada açıklama,
   her grafiğin tablo görünümü var. Renkler: mavi #2a78d6 + turuncu #eb6834 (beyaz zeminde renk körlüğü
   kontrolünden geçti); yazılar her zaman metin rengi. */

const CACHE = 'engrare_social_cache';
const POLL_MS = 20000, POLL_MAX_MS = 15 * 60 * 1000;
const COL = {
    s1: '#2a78d6', s2: '#eb6834', grid: 'var(--border)', base: 'var(--border-strong)', ink: 'var(--text-main)', muted: 'var(--text-muted)',
    surface: 'var(--bg-surface)', track: 'var(--chart-track)', scene: ['var(--chart-scene-a)', 'var(--chart-scene-b)'], voice: '#3987e5'
};
const PARTS = [
    ['hook', 'Açılış', "İlk 3 sn'de geçmeyenlerin oranı"],
    ['hold', 'İzlenme', 'Ortalama izleme süresi / video süresi'],
    ['value', 'Değer', 'Kaydet + paylaş / erişim (%2 = 100)'],
    ['engage', 'Etkileşim', 'Etkileşim / erişim (%8 = 100)'],
    ['reach', 'Dağıtım', 'Erişim / hesabın ortalaması (2 katı = 100)']
];
const VERDICT = {
    'iyi': ['badge-success', 'fa-circle-check', 'İyi'],
    'orta': ['badge-warning', 'fa-circle-minus', 'Orta'],
    'zayıf': ['badge-danger', 'fa-circle-xmark', 'Zayıf']
};
const RL_CURVE = {
    going_viral: ['badge-success', 'fa-fire', 'Going viral', 'Güçlü tutma ve paylaşım — viral potansiyel'],
    one_bad_moment: ['badge-warning', 'fa-bolt', 'One bad moment', 'İyi başladı ama belirli bir saniyede ani düşüş'],
    bad_cta: ['badge-warning', 'fa-flag-checkered', 'Bad CTA', 'İzlendi ama final / paylaşım etkileşimi zayıf'],
    bad_value: ['badge-danger', 'fa-chart-line', 'Bad value', 'İlk 3 sn iyi ama orta bölümde izleyici düştü'],
    bad_hook: ['badge-danger', 'fa-fish', 'Bad hook', 'İlk 3 saniyede izleyici geçti'],
    bad_video: ['badge-danger', 'fa-circle-xmark', 'Bad video', 'Hem açılış hem devamı zayıf']
};
const RL_DIM_TR = {
    strategy: 'Strateji',
    duration_bucket: 'Süre',
    opening_style: 'Açılış',
    narrative_mode: 'Anlatım',
    ending_style: 'Final',
    share_catalyst: 'Paylaşım Tetiği'
};
const DIAG_ICON = { good: 'fa-circle-check so-good', bad: 'fa-triangle-exclamation so-bad', info: 'fa-circle-info so-info' };

let ctx = null;          // { call(name, payload), orders(), toast(msg, type) }
const adsModule = import('./ads.js?v=12');   // reklam yönetimi (Reels'ten Meta reklamı)
let data = null;         // son sunucu cevabı
let loading = false, refreshing = false, bound = false;
let pollTimer = null, pollStart = 0;
const openRows = new Set(), tableViews = new Set();

// ---------------------------------------------------------------- dışa açık

export function show(c) {
    ctx = c;
    bind();
    if (data) { render(); return; }
    const cached = readCache();
    if (cached) { data = cached; render(); note('Son bilinen veri gösteriliyor; sunucudan güncel kayıt alınıyor…', 'info'); }
    load();
}

export function reset() {
    data = null;
    openRows.clear();
    adsModule.then((m) => m.reset()).catch(() => {});
    stopPoll();
    hideTip();
    try { localStorage.removeItem(CACHE); } catch (e) { /* yok sayılır */ }
    const r = root();
    if (r) r.innerHTML = '<div class="so-empty">Giriş yapınca yüklenecek.</div>';
    const u = document.getElementById('so-updated');
    if (u) u.textContent = '';
}

// ---------------------------------------------------------------- yükleme

const root = () => document.getElementById('so-root');
const visible = () => { const s = document.getElementById('social-section'); return !!s && s.classList.contains('active'); };

function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch (e) { return null; }
}
function writeCache() {
    try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch (e) { /* kota: önbelleksiz devam */ }
}
const errText = (e) => (e && e.message) || 'Sunucuya ulaşılamadı.';

async function load(quiet = false) {
    if (loading || !ctx) return;
    loading = true;
    try {
        data = await ctx.call('socialStats');
        writeCache();
        render();
        schedulePoll();
    } catch (e) {
        console.error('socialStats:', e);
        if (!quiet) {
            if (!data) root().innerHTML = `<div class="so-empty so-error"><i class="fa-solid fa-plug-circle-xmark"></i> ${esc(errText(e))}</div>`;
            else note(`${errText(e)} Son bilinen veri gösteriliyor.`, 'error');
        }
    } finally {
        loading = false;
    }
}

async function refresh() {
    if (refreshing || !ctx) return;
    refreshing = true;
    const btn = document.getElementById('so-refresh');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i> Yenileniyor'; }
    root().classList.add('so-dim');
    try {
        data = await ctx.call('socialRefresh');
        writeCache();
        render();
        ctx.toast(data.note || 'İstatistikler Instagram\'dan yenilendi.', data.note ? 'info' : 'success');
        schedulePoll();
    } catch (e) {
        console.error('socialRefresh:', e);
        ctx.toast(errText(e), 'error');
    } finally {
        refreshing = false;
        root().classList.remove('so-dim');
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Yenile'; }
    }
}

// Excel: ekrandaki tüm veri (Instagram günlük, Reels, AI öğrenimleri, reklam, site davranışı) etiketli sayfalarda
async function exportExcel() {
    if (!data || !ctx) { ctx && ctx.toast('Önce veri yüklenmeli.', 'error'); return; }
    const btn = document.getElementById('so-export');
    if (btn) btn.disabled = true;
    try {
        const [{ buildXlsx }, { sheets }, ads] = await Promise.all([import('./xlsx-lite.js?v=1'), import('./social-xlsx.js?v=8'), adsModule]);
        let ov = ads.overview();
        if (!ov) { try { ov = await ads.fetchOverview(); } catch (e) { /* kampanya sayfası boş kalır */ } }
        const list = sheets(data, ov, ctx.orders(), { istDay, sitePageName, siteClickName, siteErrName, siteEv: SITE_EV, siteSrc: SITE_SRC, waStats, waYer: WA_YER, gscPage, kaynakVerisi, kampanyaAd: KAMPANYA_AD });
        const blob = await buildXlsx(list);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `engrare-sosyal-medya-${new Date().toLocaleDateString('sv-SE')}.xlsx`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        if (ctx.audit) ctx.audit('export', 'Excel', `Sosyal medya & reklam: ${list.length} sayfa, ${(data.reels || []).length} Reels`);
        ctx.toast(`Excel hazır (${list.length} sayfa).${ov ? '' : ' Reklam kampanyaları alınamadı, o sayfa yok.'}`, ov ? 'success' : 'info');
    } catch (e) {
        console.error('Sosyal Excel:', e);
        ctx.toast('Excel oluşturulamadı: ' + errText(e), 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

const busy = () => !!(data && data.busy && (data.busy.bg || data.busy.process || data.busy.analysis));

function schedulePoll() {
    if (!busy()) { stopPoll(); return; }
    if (!pollStart) pollStart = Date.now();
    if (Date.now() - pollStart > POLL_MAX_MS) { stopPoll(); return; }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
        pollTimer = null;
        if (visible() && document.visibilityState === 'visible') load(true);
        else schedulePoll();
    }, POLL_MS);
}
function stopPoll() { clearTimeout(pollTimer); pollTimer = null; pollStart = 0; }

function bind() {
    if (bound) return;
    bound = true;
    const btn = document.getElementById('so-refresh');
    if (btn) btn.addEventListener('click', refresh);
    const xl = document.getElementById('so-export');
    if (xl) xl.addEventListener('click', exportExcel);
    let t = null;
    window.addEventListener('resize', () => {
        clearTimeout(t);
        t = setTimeout(() => { if (data && visible()) render(); }, 200);
    });
    document.addEventListener('scroll', hideTip, true);
}

// ---------------------------------------------------------------- biçim

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = (n) => (Number(n) || 0).toLocaleString('tr-TR');
const dec = (n, d = 1) => (Number(n) || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n, d = 1) => '%' + dec(n, d);
const money = (n) => '₺' + (Number(n) || 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 });
const istDay = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const dayLabel = (d) => `${d.slice(8)}.${d.slice(5, 7)}`;
const longDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short' });
const when = (sec) => new Date(sec * 1000).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const sec = (s) => `${dec(s)} sn`;

function lastDays(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(istDay(Date.now() - i * 864e5));
    return out;
}

function note(text, type = 'info') {
    const el = document.getElementById('so-note');
    if (!el) return;
    el.className = `so-note so-note-${type}`;
    el.textContent = text;
    el.hidden = !text;
}

// ---------------------------------------------------------------- açıklama kutusu (tooltip)

let tipEl = null;
function tip() {
    if (!tipEl) {
        tipEl = document.createElement('div');
        tipEl.className = 'so-tip';
        tipEl.setAttribute('role', 'tooltip');
        document.body.appendChild(tipEl);
    }
    return tipEl;
}
/* rows: [{ value, label, color }] — değer önde ve kalın, ad arkada; renk yalnızca kısa çizgi anahtarında */
function showTip(x, y, title, rows) {
    const t = tip();
    t.replaceChildren();
    const h = document.createElement('div');
    h.className = 'so-tip-title';
    h.textContent = title;
    t.appendChild(h);
    for (const r of rows) {
        const row = document.createElement('div');
        row.className = 'so-tip-row';
        if (r.color) { const k = document.createElement('i'); k.className = 'so-key'; k.style.background = r.color; row.appendChild(k); }
        if (r.value !== undefined && r.value !== '') { const b = document.createElement('b'); b.textContent = r.value; row.appendChild(b); }
        if (r.label) { const s = document.createElement('span'); s.textContent = r.label; row.appendChild(s); }
        t.appendChild(row);
    }
    t.style.display = 'block';
    const pad = 14, w = t.offsetWidth, hh = t.offsetHeight;
    let left = x + pad, top = y + pad;
    if (left + w > innerWidth - 8) left = x - w - pad;
    if (top + hh > innerHeight - 8) top = y - hh - pad;
    t.style.left = `${Math.max(8, left)}px`;
    t.style.top = `${Math.max(8, top)}px`;
}
function hideTip() { if (tipEl) tipEl.style.display = 'none'; }

// ---------------------------------------------------------------- SVG yardımcıları

const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, text) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    return el;
}
/* Okunaklı eksen adımları: tam sayı ölçümlerde ondalık adım yok */
function ticks(max, count = 4) {
    if (!(max > 0)) return [0, 1];
    const raw = max / count;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    let step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
    if (step < 1) step = 1;
    if (step % 1) step = Math.ceil(step);
    const out = [];
    for (let v = 0; v <= Math.ceil(max / step) * step + 1e-9; v += step) out.push(v);
    return out;
}
/* Üstü 4 px yuvarlak, tabanı kare sütun */
function barPath(x, y, w, h, r = 4) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/* Çizgi grafik (tek eksen, aynı birim): artı imleci en yakın güne oturur, açıklamada tüm seriler */
function lineChart(host, keys, series, rowOf) {
    host.replaceChildren();
    const W = Math.max(260, host.clientWidth), H = 210, L = 40, R = 14, T = 12, B = 26;
    const pw = W - L - R, ph = H - T - B;
    const vals = series.map((s) => keys.map((k) => { const r = rowOf(k); return r ? Number(r[s.key]) || 0 : null; }));
    const tk = ticks(Math.max(1, ...vals.flat().filter((v) => v !== null)));
    const top = tk[tk.length - 1];
    const x = (i) => L + (keys.length === 1 ? pw / 2 : (i / (keys.length - 1)) * pw);
    const y = (v) => T + ph - (v / top) * ph;
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'so-svg', role: 'img',
        'aria-label': series.map((s) => s.label).join(' ve ') + ', son 30 gün' });
    for (const v of tk) {
        svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: v ? COL.grid : COL.base, 'stroke-width': 1 }));
        svg.appendChild(svgEl('text', { x: L - 6, y: y(v) + 3.5, 'text-anchor': 'end', class: 'so-ax' }, fmt(v)));
    }
    keys.forEach((k, i) => {
        if ((keys.length - 1 - i) % 7 === 0) svg.appendChild(svgEl('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'so-ax' }, dayLabel(k)));
    });
    series.forEach((s, si) => {
        let d = '', pen = false;
        vals[si].forEach((v, i) => {
            if (v === null) { pen = false; return; }
            d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
            pen = true;
        });
        svg.appendChild(svgEl('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        const li = vals[si].map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0).pop();
        if (li !== undefined) {
            const partial = !!(rowOf(keys[li]) || {}).partial;
            svg.appendChild(svgEl('circle', { cx: x(li), cy: y(vals[si][li]), r: 4, fill: partial ? COL.surface : s.color, stroke: partial ? s.color : COL.surface, 'stroke-width': 2 }));
        }
    });
    const cross = svgEl('line', { y1: T, y2: T + ph, stroke: COL.muted, 'stroke-width': 1, visibility: 'hidden' });
    svg.appendChild(cross);
    const dots = series.map((s) => { const c = svgEl('circle', { r: 4, fill: s.color, stroke: COL.surface, 'stroke-width': 2, visibility: 'hidden' }); svg.appendChild(c); return c; });
    const hit = svgEl('rect', { x: L, y: T, width: pw, height: ph, fill: 'transparent', tabindex: 0, class: 'so-hit' });
    svg.appendChild(hit);
    let idx = keys.length - 1;
    const at = (i, cx, cy) => {
        idx = Math.max(0, Math.min(keys.length - 1, i));
        cross.setAttribute('x1', x(idx)); cross.setAttribute('x2', x(idx)); cross.setAttribute('visibility', 'visible');
        series.forEach((s, si) => {
            const v = vals[si][idx];
            dots[si].setAttribute('visibility', v === null ? 'hidden' : 'visible');
            if (v !== null) { dots[si].setAttribute('cx', x(idx)); dots[si].setAttribute('cy', y(v)); }
        });
        const row = rowOf(keys[idx]) || {};
        showTip(cx, cy, longDay(keys[idx]) + (row.partial ? ' · bugün, sürüyor' : ''),
            series.map((s, si) => ({ value: vals[si][idx] === null ? 'veri yok' : fmt(vals[si][idx]), label: s.label, color: s.color })));
    };
    const fromEvent = (e) => Math.round(((e.clientX - svg.getBoundingClientRect().left - L) / pw) * (keys.length - 1));
    hit.addEventListener('pointermove', (e) => at(fromEvent(e), e.clientX, e.clientY));
    hit.addEventListener('pointerdown', (e) => at(fromEvent(e), e.clientX, e.clientY));
    const leave = () => { cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); hideTip(); };
    hit.addEventListener('pointerleave', leave);
    hit.addEventListener('blur', leave);
    const keyAt = () => { const b = svg.getBoundingClientRect(); return [b.left + x(idx), b.top + T + 10]; };
    hit.addEventListener('focus', () => at(idx, ...keyAt()));
    hit.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        idx += e.key === 'ArrowRight' ? 1 : -1;
        at(idx, ...keyAt());
    });
    host.appendChild(svg);
}

/* Sütun grafik (tek seri): her sütun kendi açıklamasını taşır; yalnız en yüksek değer sütunun üstünde yazılı */
function colChart(host, keys, values, label, unit = '') {
    host.replaceChildren();
    const W = Math.max(200, host.clientWidth), H = 132, L = 28, R = 6, T = 16, B = 22;
    const pw = W - L - R, ph = H - T - B, band = pw / keys.length, bw = Math.max(2, Math.min(24, band - 2));
    const max = Math.max(0, ...values.filter((v) => v !== null));
    const tk = ticks(Math.max(1, max), 2);
    const top = tk[tk.length - 1];
    const y = (v) => T + ph - (v / top) * ph;
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'so-svg', role: 'img', 'aria-label': `${label}, günlük` });
    for (const v of tk) {
        svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: v ? COL.grid : COL.base, 'stroke-width': 1 }));
        svg.appendChild(svgEl('text', { x: L - 5, y: y(v) + 3.5, 'text-anchor': 'end', class: 'so-ax' }, fmt(v)));
    }
    const maxI = max > 0 ? values.lastIndexOf(max) : -1;
    const lab = keys.length > 45 ? 14 : 7;
    keys.forEach((k, i) => {
        const v = values[i];
        const bx = L + i * band + (band - bw) / 2;
        if (v) {
            const p = svgEl('path', { d: barPath(bx, y(v), bw, T + ph - y(v)), fill: COL.s1, class: 'so-bar' });
            svg.appendChild(p);
        }
        if (i === maxI) svg.appendChild(svgEl('text', { x: bx + bw / 2, y: y(v) - 4, 'text-anchor': 'middle', class: 'so-val' }, fmt(v)));
        if ((keys.length - 1 - i) % lab === 0) svg.appendChild(svgEl('text', { x: bx + bw / 2, y: H - 6, 'text-anchor': 'middle', class: 'so-ax' }, dayLabel(k)));
        const hit = svgEl('rect', { x: L + i * band, y: T, width: band, height: ph, fill: 'transparent', tabindex: -1, class: 'so-hit' });
        const showIt = (cx, cy) => showTip(cx, cy, longDay(k), [{ value: v === null ? 'veri yok' : fmt(v) + unit, label }]);
        hit.addEventListener('pointermove', (e) => showIt(e.clientX, e.clientY));
        hit.addEventListener('pointerdown', (e) => showIt(e.clientX, e.clientY));
        hit.addEventListener('pointerleave', hideTip);
        svg.appendChild(hit);
    });
    host.appendChild(svg);
}

// ---------------------------------------------------------------- hesaplar

function dayIndex() {
    return Object.fromEntries(((data && data.days) || []).map((r) => [r.d, r]));
}
function ordersByDay() {
    const out = {};
    for (const o of (ctx && ctx.orders ? ctx.orders() : [])) {
        const d = istDay(o.t);
        out[d] = out[d] || { n: 0, total: 0, ig: 0 };
        out[d].n += 1;
        if (o.ig) out[d].ig += 1;
        out[d].total += Number(o.total) || 0;
    }
    return out;
}
const sum = (keys, f) => keys.reduce((a, k) => a + (f(k) || 0), 0);

// ---------------------------------------------------------------- çizim

// Alt sekmeler: sayfa tek uzun liste yerine konulara bölünür (telefonda yatay kayan hap çubuğu). Yalnız açık sekme çizilir:
// grafikler kutunun genişliğini ölçtüğü için gizli sekmede çizilemez; sekme değişince render() yeniden çizer.
const TABS = [
    ['ozet', 'Özet', 'fa-chart-pie'],
    ['video', 'Videolar', 'fa-film'],
    ['mecra', 'Mecralar', 'fa-share-nodes'],
    ['site', 'Site', 'fa-globe'],
    ['google', 'Google', 'fa-magnifying-glass'],
    ['reklam', 'Reklam', 'fa-bullhorn']
];
const TAB_KEY = 'engrare_social_tab';
let tab = (() => { try { const t = localStorage.getItem(TAB_KEY); return TABS.some(([k]) => k === t) ? t : 'ozet'; } catch (e) { return 'ozet'; } })();
let platSel = 'youtube';
let reelSort = 'yeni', reelLimit = 10;

function setTab(t) {
    if (!TABS.some(([k]) => k === t)) return;
    if (t !== tab) {
        tab = t;
        try { localStorage.setItem(TAB_KEY, t); } catch (e) { /* yok sayılır */ }
    }
    render();
    const bar = root() && root().querySelector('.so-tabs');
    if (bar && bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' });
}

// Açıklama metinleri: kartı kalabalıklaştırmasın diye katlanır
const how = (html, title = 'Nasıl hesaplanıyor?') =>
    `<details class="so-how"><summary><i class="fa-solid fa-circle-info"></i> ${title}</summary><div>${html}</div></details>`;
const tileHtml = (label, value, sub = '', attrs = '') =>
    `<div class="so-kpi"${attrs}><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub ? (sub.startsWith('<span') ? sub : `<span class="so-delta">${sub}</span>`) : ''}</div>`;

function render() {
    const r = root();
    if (!r || !data) return;
    hideTip();
    const upd = document.getElementById('so-updated');
    if (upd) {
        upd.textContent = data.updated
            ? `Son güncelleme ${when(data.updated)} (${data.updated_by === 'midnight' ? 'gece otomatik' : 'Yenile ile'}) · sonraki otomatik 00:00`
            : 'Henüz hiç yenilenmedi';
    }
    if (!data.updated && !(data.reels || []).length) {
        r.innerHTML = '<div class="so-empty">Henüz veri yok. <b>Yenile</b>\'ye basınca Instagram\'dan çekilir (ilk sefer 30 günü getirir, yarım dakika kadar sürer).</div>';
        return;
    }
    const tabs = TABS.map(([k, label, icon]) =>
        `<button type="button" role="tab" class="so-tab${k === tab ? ' active' : ''}" data-tab="${k}" aria-selected="${k === tab}"><i class="fa-solid ${icon}"></i><span>${label}</span></button>`).join('');
    const body = tab === 'video' ? `${reelsCard()}${learningsCard()}`
        : tab === 'mecra' ? platformsTab()
            : tab === 'site' ? `${siteCard()}${waCard()}`
                : tab === 'google' ? gscTab()
                : tab === 'reklam' ? `${adsCard()}<div id="so-ads-manage"></div>`
                    : overviewTab();
    r.innerHTML = `
        <div id="so-note" class="so-note" hidden></div>
        <nav class="so-tabs" role="tablist" aria-label="Sosyal medya bölümleri">${tabs}</nav>
        <div class="so-panel" data-tab="${tab}">${body}</div>`;
    r.querySelectorAll('.so-tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    r.querySelectorAll('.so-showall').forEach((b) => b.addEventListener('click', () => {
        b.closest('.so-card').querySelectorAll('tr[hidden]').forEach((tr) => { tr.hidden = false; });
        b.remove();
    }));
    r.querySelectorAll('[data-go]').forEach((el) => {
        const go = () => { if (el.dataset.plat) platSel = el.dataset.plat; setTab(el.dataset.go); };
        el.addEventListener('click', go);
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });

    const status = [];
    if (data.busy && data.busy.process) status.push('yeni videolar inceleniyor');
    if (data.busy && data.busy.analysis) status.push('AI yorumu hazırlanıyor');
    if (status.length) note(`Arka planda ${status.join(', ')}; bitince burada görünür.`, 'info');

    if (tab === 'ozet') drawOverview();
    else if (tab === 'video') {
        bindReels();
        for (const id of [...openRows]) openDetail(id, true);
    } else if (tab === 'mecra') drawPlatform();
    else if (tab === 'site') drawSite();
    else if (tab === 'google') drawGsc();
    else if (tab === 'reklam') {
        adsModule.then((m) => m.mount(ctx, document.getElementById('so-ads-manage'), data.reels || []))
            .catch((e) => console.error('ads.js:', e));
    }
}

// ---------------------------------------------------------------- Özet sekmesi

function overviewTab() {
    const byDay = dayIndex();
    const ord = ordersByDay();
    const d30 = lastDays(30), d7 = d30.slice(-7), p7 = d30.slice(-14, -7);
    const acc = data.account || {};
    const kv = (keys, key) => sum(keys, (k) => (byDay[k] || {})[key]);
    return `
        <h3 class="so-h"><i class="fa-brands fa-instagram"></i> Instagram <small>son 7 gün, önceki 7 günle</small></h3>
        <div class="so-kpis">${kpis(acc, kv, ord, d7, p7)}</div>
        ${jumpTiles(d7)}
        <div class="so-grid">
            <div class="card so-card">
                <div class="card-header"><h4>Günlük erişim ve görüntüleme <small>son 30 gün</small></h4>${tableToggle('reach')}</div>
                <div class="so-legend"><span><i class="so-line" style="background:${COL.s1}"></i>Erişim (tekil hesap)</span><span><i class="so-line" style="background:${COL.s2}"></i>Görüntüleme</span></div>
                <div class="so-chart" id="so-ch-reach"></div>
                <div class="so-table-view" id="so-tb-reach" hidden></div>
            </div>
            <div class="card so-card">
                <div class="card-header"><h4>Instagram'dan siparişe <small>son 30 gün</small></h4></div>
                ${funnel(kv, ord, d30)}
            </div>
        </div>
        <div class="card so-card">
            <div class="card-header"><h4>Profil, bağlantı ve sipariş <small>günlük, son 30 gün</small></h4>${tableToggle('daily')}</div>
            <div class="so-multi">
                <div><div class="so-mt">Profil ziyareti <b>${fmt(kv(d30, 'profile_views'))}</b></div><div class="so-chart" id="so-ch-profile"></div></div>
                <div><div class="so-mt">Profil bağlantısı tıklaması <b>${fmt(kv(d30, 'website_clicks'))}</b></div><div class="so-chart" id="so-ch-clicks"></div></div>
                <div><div class="so-mt">Sipariş <b>${fmt(sum(d30, (k) => (ord[k] || {}).n))}</b></div><div class="so-chart" id="so-ch-orders"></div></div>
            </div>
            <div class="so-table-view" id="so-tb-daily" hidden></div>
            ${how('Profil ziyareti ve profil bağlantısı tıklaması Instagram\'ın kendi sayımıdır (profildeki bağlantıya dokunma). Sitenin saydığı Instagram ziyareti bundan farklıdır: hikâye, Reels ve reklam bağlantılarını da içerir (Site sekmesi > Ziyaretler nereden geldi). Sipariş: sitedeki tüm siparişler (iptal ve ödeme bekleyenler hariç); kaynağı ayrılmıyor.')}
        </div>`;
}

// Özet'te öteki sekmelerin tek rakamı: dokununca o sekmeye gider
function jumpTiles(d7) {
    const tiles = [];
    const reels = data.reels || [];
    const views = sum(reels, (r) => totalViews(r) || 0);
    tiles.push(tileHtml('<i class="fa-solid fa-film"></i> Videolar', fmt(reels.length), `tüm mecralarda ${fmt(views)} izlenme`, ' data-go="video" tabindex="0" role="button"'));
    const pl = platformRows().filter((p) => p.k !== 'instagram' && p.d7 !== null);
    const pv7 = sum(pl, (p) => p.d7);
    tiles.push(tileHtml('<i class="fa-solid fa-share-nodes"></i> Diğer mecralar · 7 gün', fmt(pv7), 'YouTube, Facebook, TikTok izlenmesi', ' data-go="mecra" tabindex="0" role="button"'));
    const st = data.site;
    if (st && st.days) {
        const days = st.days.slice(-7);
        const v7 = days.reduce((a, x) => a + (x.loads || 0), 0), wa7 = days.reduce((a, x) => a + waStats(x.ev).n, 0);
        tiles.push(tileHtml('<i class="fa-solid fa-globe"></i> Site ziyareti · 7 gün', fmt(v7), `sitenin sayımı · ${fmt(wa7)} WhatsApp tıklaması`, ' data-go="site" tabindex="0" role="button"'));
    }
    // Google: öteki kutularla aynı 7 gün (Search Console 2-3 gün geriden verir: son 7 VERİ günü)
    const gg = (data.gsc && data.gsc.gunler) || [];
    if (gg.length) {
        const g7 = gg.slice(-7), g28 = data.gsc.aralik && data.gsc.aralik['28'];
        tiles.push(tileHtml('<i class="fa-solid fa-magnifying-glass"></i> Google arama tıklaması · 7 gün', fmt(sum(g7, (x) => x.c)),
            `${fmt(sum(g7, (x) => x.i))} gösterim · son veri ${kisaGun(g7[g7.length - 1].d)}${g28 ? ` · 28 günde ${fmt(g28.toplam.c)}` : ''}`, ' data-go="google" tabindex="0" role="button"'));
    }
    // Reklam: öteki kutularla aynı 7 gün, tüm hesapların günlük kaydından (Meta günlük kayıt yalnız harcama olan günleri verir)
    const ads = data.ads || {};
    const accs = (ads.connected && ads.accounts) || [];
    const d7s = new Set(d7);
    const ad7 = accs.flatMap((a) => a.daily || []).filter((x) => d7s.has(x.d));
    tiles.push(tileHtml('<i class="fa-solid fa-bullhorn"></i> Reklam harcaması · 7 gün', accs.length ? money(sum(ad7, (x) => x.spend)) : '—',
        accs.length ? `${fmt(sum(ad7, (x) => x.clicks))} reklam tıklaması (Meta)` : 'reklam hesabı bağlı değil', ' data-go="reklam" tabindex="0" role="button"'));
    return `<div class="so-kpis so-jump">${tiles.join('')}</div>
        ${how('<b>Site ziyareti</b>: sitenin kendi sayımı, siteye dışarıdan her giriş (tekil kişi değil). <b>Profil bağlantısı tıklaması</b>: Instagram\'ın sayımı. <b>Google arama tıklaması</b>: Google Search Console\'un sayımı. <b>Reklam tıklaması</b>: Meta\'nın sayımı. Her biri başka şeyi saydığı için birbirini tutmaz; aynı günlerde kaynak kaynak karşılaştırma Site sekmesinde, "Ziyaretler nereden geldi" tablosunda.', 'Bu rakamlar ne sayıyor?')}`;
}

function drawOverview() {
    const byDay = dayIndex();
    const ord = ordersByDay();
    const d30 = lastDays(30);
    lineChart(document.getElementById('so-ch-reach'), d30,
        [{ key: 'reach', label: 'Erişim', color: COL.s1 }, { key: 'views', label: 'Görüntüleme', color: COL.s2 }], (k) => byDay[k]);
    const col = (id, f, label) => colChart(document.getElementById(id), d30, d30.map(f), label);
    col('so-ch-profile', (k) => (byDay[k] ? byDay[k].profile_views || 0 : null), 'profil ziyareti');
    col('so-ch-clicks', (k) => (byDay[k] ? byDay[k].website_clicks || 0 : null), 'profil bağlantısı tıklaması');
    col('so-ch-orders', (k) => (ord[k] || {}).n || 0, 'sipariş');
    fillTables(byDay, ord, d30);
}

function drawSite() {
    if (!data.site || !data.site.days) return;
    const days = data.site.days;
    const vh = document.getElementById('so-ch-visits');
    if (vh) colChart(vh, days.map((x) => x.d), days.map((x) => x.loads), 'site ziyareti');
    const wh = document.getElementById('so-ch-wa');
    if (wh) colChart(wh, days.map((x) => x.d), days.map((x) => waStats(x.ev).n), 'WhatsApp tıklaması');
    const ih = document.getElementById('so-ch-items');
    if (ih) {
        const sd = Object.fromEntries(days.map((x) => [x.d, { view: (x.ev || {}).view_item || 0, cart: (x.ev || {}).add_to_cart || 0 }]));
        lineChart(ih, days.map((x) => x.d),
            [{ key: 'view', label: 'Ürüne bakma', color: COL.s1 }, { key: 'cart', label: 'Sepete ekleme', color: COL.s2 }], (k) => sd[k]);
    }
}

function delta(now, prev, unit = '') {
    const d = now - prev;
    if (!prev && !now) return '<span class="so-delta">önceki 7 gün de 0</span>';
    if (d === 0) return '<span class="so-delta"><i class="fa-solid fa-equals"></i> önceki 7 günle aynı</span>';
    const up = d > 0;
    return `<span class="so-delta ${up ? 'so-up' : 'so-down'}"><i class="fa-solid ${up ? 'fa-arrow-up' : 'fa-arrow-down'}"></i> ${up ? '+' : ''}${fmt(d)}${unit} önceki 7 güne göre</span>`;
}

function kpis(acc, kv, ord, d7, p7) {
    // takipçi geçmişi sunucunun günlük kaydından (Meta 100 takipçiden önce vermiyor): 7 günlük pencereden önceki son kayıt
    const folNow = acc.followers_count;
    const base = (data.followers || []).filter((x) => x.d < d7[0]).pop();
    const folSub = base
        ? delta(folNow, base.n)
        : `<span class="so-delta">takip ettiği ${fmt(acc.follows_count)} · değişim bir hafta sonra görünür</span>`;
    const o7 = sum(d7, (k) => (ord[k] || {}).n), op7 = sum(p7, (k) => (ord[k] || {}).n);
    const tile = (label, value, sub) => `<div class="so-kpi"><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub}</div>`;
    return [
        tile('Takipçi', fmt(folNow), folSub),
        tile('Erişim · 7 gün', fmt(kv(d7, 'reach')), delta(kv(d7, 'reach'), kv(p7, 'reach'))),
        tile('Profil ziyareti · 7 gün', fmt(kv(d7, 'profile_views')), delta(kv(d7, 'profile_views'), kv(p7, 'profile_views'))),
        tile('Profil bağlantısı tıklaması · 7 gün', fmt(kv(d7, 'website_clicks')), delta(kv(d7, 'website_clicks'), kv(p7, 'website_clicks'))),
        tile('Sipariş · 7 gün', fmt(o7), delta(o7, op7))
    ].join('');
}

function funnel(kv, ord, d30) {
    const reach = kv(d30, 'reach'), prof = kv(d30, 'profile_views'), click = kv(d30, 'website_clicks');
    const orders = sum(d30, (k) => (ord[k] || {}).n), rev = sum(d30, (k) => (ord[k] || {}).total);
    const igOrders = sum(d30, (k) => (ord[k] || {}).ig);
    const rate = (a, b) => (b ? pct((a / b) * 100) : '—');
    const step = (label, v, sub) => `<li class="so-fs"><b class="so-fs-v">${fmt(v)}</b><span class="so-fs-l">${label}${sub ? ` <small>${sub}</small>` : ''}</span></li>`;
    const arrow = (r, what) => `<li class="so-fa"><i class="fa-solid fa-arrow-down"></i><b>${r}</b><span>${what}</span></li>`;
    return `<ol class="so-funnel">
        ${step('Erişim', reach, 'günlük toplamlar')}${arrow(rate(prof, reach), 'profile girdi')}
        ${step('Profil ziyareti', prof)}${arrow(rate(click, prof), 'bağlantıya bastı')}
        ${step('Profil bağlantısı tıklaması', click)}${arrow(rate(igOrders, click), 'sipariş verdi')}
        ${step('Instagram\'dan gelen sipariş', igOrders)}
    </ol>
    <p class="so-fine">Aynı dönemde sitenin tüm siparişleri: <b>${fmt(orders)}</b> (${money(rev)}).</p>
    ${how('Oranlar bir önceki adıma göredir. İlk üç adım Instagram\'ın kendi sayımıdır; erişim günlük toplamdır (aynı kişi birden çok gün sayılabilir). "Instagram\'dan gelen sipariş" siteye Instagram\'dan (profil, hikâye, Reels ya da reklam bağlantısı) gelip sipariş verenlerdir; siparişin kaynağı yeni siparişlerden itibaren kaydedilir, eskiler sayılmaz. Bu yüzden son oran yaklaşıktır.')}`;
}

function tableToggle(id) {
    const on = tableViews.has(id);
    return `<button type="button" class="btn-sm so-tt" data-tt="${id}" aria-pressed="${on}"><i class="fa-solid ${on ? 'fa-chart-line' : 'fa-table'}"></i> ${on ? 'Grafik' : 'Tablo'}</button>`;
}

function fillTables(byDay, ord, d30) {
    const rows = [...d30].reverse();
    const reach = document.getElementById('so-tb-reach');
    reach.innerHTML = `<table class="so-tbl"><thead><tr><th>Gün</th><th>Erişim</th><th>Görüntüleme</th><th>Takipçi olmayan erişim</th></tr></thead><tbody>${
        rows.map((k) => { const r = byDay[k]; return `<tr><td>${esc(longDay(k))}${r && r.partial ? ' (sürüyor)' : ''}</td><td>${r ? fmt(r.reach) : '—'}</td><td>${r ? fmt(r.views) : '—'}</td><td>${r && r.reach_nf !== undefined ? fmt(r.reach_nf) : '—'}</td></tr>`; }).join('')}</tbody></table>`;
    const daily = document.getElementById('so-tb-daily');
    daily.innerHTML = `<table class="so-tbl"><thead><tr><th>Gün</th><th>Profil ziyareti</th><th>Profil bağlantısı tıklaması</th><th>Sipariş</th><th>Ciro</th></tr></thead><tbody>${
        rows.map((k) => { const r = byDay[k], o = ord[k] || { n: 0, total: 0 }; return `<tr><td>${esc(longDay(k))}</td><td>${r ? fmt(r.profile_views) : '—'}</td><td>${r ? fmt(r.website_clicks) : '—'}</td><td>${fmt(o.n)}</td><td>${money(o.total)}</td></tr>`; }).join('')}</tbody></table>`;
    for (const id of ['reach', 'daily']) applyTableView(id);
    root().querySelectorAll('.so-tt').forEach((b) => b.addEventListener('click', () => {
        const id = b.dataset.tt;
        if (tableViews.has(id)) tableViews.delete(id); else tableViews.add(id);
        const on = tableViews.has(id);
        b.setAttribute('aria-pressed', on);
        b.innerHTML = `<i class="fa-solid ${on ? 'fa-chart-line' : 'fa-table'}"></i> ${on ? 'Grafik' : 'Tablo'}`;
        applyTableView(id);
    }));
}
function applyTableView(id) {
    const on = tableViews.has(id);
    const tb = document.getElementById(`so-tb-${id}`);
    if (tb) tb.hidden = !on;
    const card = tb && tb.closest('.so-card');
    if (card) card.querySelectorAll('.so-chart, .so-legend, .so-multi').forEach((el) => { el.hidden = on; });
}

// ---------------------------------------------------------------- Site davranışı (kimliksiz sayaç: frontend/olcum.js -> edit sunucusu)

const SITE_PAGES = { teklif: 'Teklif sayfası (WhatsApp bağlantısı)', urunler: 'Ürün listesi', sepet: 'Sepet', giris: 'Giriş / kayıt', hesabim: 'Hesabım', odeme: 'Ödeme', sonuc: 'Ödeme sonucu' };
// Kaynak adları: olcum.js KANAL + index.html kısa bağlantıları (?yt, ?tt ...) + edit sunucusu site_stats.py SOURCES ile aynı anahtarlar
const SITE_SRC = { instagram: 'Instagram', facebook: 'Facebook', google: 'Google', isletme: 'Google İşletme Profili', youtube: 'YouTube', tiktok: 'TikTok',
    threads: 'Threads', x: 'X (Twitter)', pinterest: 'Pinterest', linkedin: 'LinkedIn', bluesky: 'Bluesky', telegram: 'Telegram', tumblr: 'Tumblr',
    mastodon: 'Mastodon', discord: 'Discord', whatsapp: 'WhatsApp', direkt: 'Doğrudan', diger: 'Diğer site', bilinmiyor: 'Bilinmiyor' };
// WhatsApp tıklamaları (olcum.js): olay 'wa:<yer>' + 'wa_k:<geldiği kaynak>'; 2026-12-10 öncesi yalnız üst çubuk hapı 'nav_wa_click' olarak sayılıyordu
const WA_YER = { nav: 'Üstteki WhatsApp düğmesi', urun: 'Ürün sayfası "WhatsApp\'tan sor"', altbilgi: 'Altbilgi', teklif: 'Teklif sayfası', metin: 'Yazı içindeki bağlantı' };
function waStats(evs) {
    const o = { n: 0, yer: {}, kaynak: {} };
    for (const [k, v] of Object.entries(evs || {})) {
        if (k.startsWith('wa:')) { o.n += v; o.yer[k.slice(3)] = (o.yer[k.slice(3)] || 0) + v; }
        else if (k.startsWith('wa_k:')) o.kaynak[k.slice(5)] = (o.kaynak[k.slice(5)] || 0) + v;
        else if (k === 'nav_wa_click') { o.n += v; o.yer.nav = (o.yer.nav || 0) + v; o.kaynak.bilinmiyor = (o.kaynak.bilinmiyor || 0) + v; }
    }
    return o;
}
const SITE_EV = { view_item: 'Ürüne bakma', add_to_cart: 'Sepete ekleme', begin_checkout: 'Ödemeye geçme', odeme_baslat: 'Kart ödemesine geçme', purchase: 'Satın alma' };

function sitePageName(p) {
    if (SITE_PAGES[p]) return SITE_PAGES[p];
    if (p.startsWith('urun/')) return `Ürün: ${p.slice(5)}`;
    if (p.startsWith('mevzuat/')) return `Yasal: ${p.slice(8)}`;
    return p;
}
// Sayfa adı "-de/-da" biçiminde: "Kullanıcı ürün listesinde ..." cümlesi için
const SITE_WHERE = { urunler: 'ürün listesinde', urun: 'ürün sayfasında', sepet: 'sepette', giris: 'giriş sayfasında', hesabim: 'hesabında',
    odeme: 'ödeme sayfasında', sonuc: 'ödeme sonucu sayfasında', mevzuat: 'yasal sayfada' };
// Ölçülen öğe (id/sınıf) -> ne yaptığı. Bilinmeyenler olduğu gibi (okunur biçimde) gösterilir.
const SITE_CLICK = {
    'cookie-accept': 'çerezleri kabul etti', 'cookie-reject': 'çerezleri reddetti',
    'model-card': 'bir ürüne bastı', 'carousel-next': 'ürün görselinde sonrakine geçti', 'carousel-prev': 'ürün görselinde öncekine döndü',
    'detail-thumbnails': 'ürün küçük resimlerine baktı', 'detail-wa': 'WhatsApp ile soru sormak için bastı', 'detail-rating': 'müşteri yorumlarına baktı',
    'reviews-more': 'daha fazla yorum gösterdi', 'design-hint-text': 'canlı önizleme ipucuna bastı',
    'custom-object-tab': 'stand modelini (bölme sayısını) değiştirdi', 'color-combinations-container': 'renk seçti',
    'logo-bubble': 'hazır bir logo seçti', 'upload-logo-trigger': 'kendi logosunu yüklemek için bastı', 'custom-logo-input': 'logo dosyası seçti',
    'custom-text-input': 'yazı alanına bastı', 'custom-text-color': 'yazı rengini değiştirdi', 'custom-obj-color': 'ürün rengini değiştirdi',
    'custom-social-link-n': 'QR bilgisi alanına bastı', 'custom-social-platform-n': 'QR platformunu değiştirdi', 'social-icon-btn': 'QR için sosyal medya seçti',
    'advanced-nd-preview-container': 'canlı önizlemeye bastı', 'preview-dynamic-logo': 'önizlemedeki logoya bastı',
    'quantity-input': 'adet alanına bastı', 'detail-qty-plus': 'adedi artırdı', 'detail-qty-minus': 'adedi azalttı',
    'add-to-cart': 'Sepete Ekle düğmesine bastı', 'btn-checkout-start': 'Ödemeye Geç düğmesine bastı',
    'nav-wa': 'üstteki WhatsApp düğmesine bastı', 'figur-olustur': 'figür önizlemesi başlattı', 'portre-olustur': 'büst önizlemesi başlattı',
    'nav-lookup-pill': 'üstteki WhatsApp düğmesine bastı', 'mobile-bottom-nav': 'alt menüye bastı', 'bottom-nav-item': 'alt menüde bir sekmeye bastı',
    'footer-social': 'altbilgideki sosyal medya bağlantısına bastı', 'footer-phone': 'altbilgideki telefona bastı', 'footer-logo': 'altbilgideki logoya bastı',
    'btn-signin': 'giriş yap düğmesine bastı', 'btn-signup': 'kayıt ol düğmesine bastı', 'btn-order-lookup': 'sipariş sorgula düğmesine bastı',
    'btn-forgot-password': 'şifre sıfırlama düğmesine bastı', 'btn-complete-order': 'siparişi tamamla düğmesine bastı',
    'btn-apply-discount': 'indirim kodunu uyguladı', 'discount-code-input': 'indirim kodu alanına bastı', 'preinfo-check': 'ön bilgilendirmeyi onayladı',
    'contact-email': 'e-posta alanına bastı', 'contact-phone': 'telefon alanına bastı', 'ship-name': 'ad alanına bastı', 'ship-surname': 'soyad alanına bastı',
    'ship-address': 'adres alanına bastı', 'ship-city': 'şehir alanına bastı', 'ship-district': 'ilçe alanına bastı',
    'nav-trigger': 'üst menüde bir sekmeye bastı', 'nav-menu': 'üst menüye bastı', 'a': 'bir bağlantıya bastı',
};
const SITE_TYPED = {
    'custom-text-input': 'yazı alanına yazdı', 'custom-social-link-n': 'QR bilgisi alanına yazdı', 'quantity-input': 'adet alanına yazdı',
    'contact-email': 'e-posta alanına yazdı', 'contact-phone': 'telefon alanına yazdı', 'ship-name': 'ad alanına yazdı', 'ship-surname': 'soyad alanına yazdı',
    'ship-address': 'adres alanına yazdı', 'ship-district': 'ilçe alanına yazdı', 'discount-code-input': 'indirim kodu alanına yazdı',
    'signin-email': 'giriş e-postasını yazdı', 'signin-password': 'giriş şifresini yazdı', 'lookup-order-id': 'sipariş numarasını yazdı', 'lookup-email': 'sipariş sorgusu e-postasını yazdı',
};
function siteHuman(id) { return id.replace(/[_\-]+/g, ' ').replace(/\bn\b/g, '').trim(); }
function siteClickName(k) {
    const [pg, rest] = k.split(/:(.*)/s);
    if (rest === undefined) return k;
    const typed = pg.startsWith('yaz_'), page = typed ? pg.slice(4) : pg;
    const where = SITE_WHERE[page] || page;
    const what = (typed ? SITE_TYPED : SITE_CLICK)[rest] || `“${siteHuman(rest)}” ${typed ? 'alanına yazdı' : 'öğesine bastı'}`;
    return `Kullanıcı ${where} ${what}.`;
}

// Hata olayları: sepete eklerken (sepet_hata_*) ve ödeme formunda (hata_<alan>)
const SITE_ERR = {
    sepet_hata_telefon_bos: 'Kullanıcı sepete eklerken telefon numarasını boş bıraktı',
    sepet_hata_telefon_gecersiz: 'Kullanıcı sepete eklerken geçersiz telefon numarası girdi',
    sepet_hata_metin_bos: 'Kullanıcı sepete eklerken ürün yazısını boş bıraktı',
    sepet_hata_qr_bos: 'Kullanıcı sepete eklerken QR bilgilerini girmedi',
    sepet_hata_whatsapp_gecersiz: 'Kullanıcı sepete eklerken geçersiz WhatsApp numarası girdi',
    sepet_hata_logo_yukleme: 'Kullanıcı sepete eklerken logosu yüklenemedi',
};
const SITE_FIELD = { 'contact-email': 'e-posta', 'contact-phone': 'telefon', 'ship-name': 'ad', 'ship-surname': 'soyad', 'ship-address': 'açık adres',
    'ship-city': 'şehir', 'ship-district': 'ilçe', alan: 'bilinmeyen' };
function siteErrName(k) {
    if (SITE_ERR[k]) return SITE_ERR[k];
    if (k.startsWith('sepet_hata_')) return `Kullanıcı sepete eklerken hata aldı (${siteHuman(k.slice(11))})`;
    const f = k.slice(5);
    return `Kullanıcı ödeme formunda ${SITE_FIELD[f] || siteHuman(f)} alanında hata aldı`;
}

function waCard() {
    const st = data.site;
    if (!st || !st.total) return '';
    const w = waStats(st.total.events), days = st.days || [];
    const dayN = (x) => waStats(x.ev).n;
    const today = days.length ? dayN(days[days.length - 1]) : 0, week = days.slice(-7).reduce((a, x) => a + dayN(x), 0);
    return `<div class="card so-card">
        <div class="card-header"><h4><i class="fa-brands fa-whatsapp" style="color:#25d366"></i> WhatsApp'a tıklayanlar <small>son ${days.length} gün</small></h4></div>
        <div class="so-kpis so-kpis-sm">
            ${tileHtml('WhatsApp tıklaması', fmt(w.n), `bugün ${fmt(today)} · 7 gün ${fmt(week)}`)}
            ${tileHtml('Site ziyaretine oranı', st.total.loads ? pct((w.n / st.total.loads) * 100) : '—', `${fmt(st.total.loads)} site ziyaretinde`)}
        </div>
        <div class="so-mt">Günlük WhatsApp tıklaması</div>
        <div class="so-chart" id="so-ch-wa"></div>
        <div class="so-grid so-grid-even">
            <div><div class="so-mt">Hangi mecradan gelmişlerdi</div>${barList(w.kaynak, (k) => SITE_SRC[k] || k, w.n)}</div>
            <div><div class="so-mt">Nereye bastılar</div>${barList(w.yer, (k) => WA_YER[k] || k, w.n)}</div>
        </div>
        ${how('Sitedeki tüm WhatsApp bağlantılarına basma (kişi değil, tıklama sayısı; WhatsApp\'ta mesajı gönderip göndermediği bilinmez). Kaynak = o ziyaretin siteye geldiği mecra. 10 Aralık 2026\'dan önce yalnız üstteki düğme sayılıyordu, onların kaynağı "Bilinmiyor".')}
    </div>`;
}

// Ad + sayı + pay listesi: tablo yerine yatay çubuklu satırlar (telefonda da tek sütun okunur)
function barList(obj, name, total, cap = 8, extra) {
    const rows = Object.entries(obj || {}).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
    if (!rows.length) return '<p class="so-fine">Henüz yok.</p>';
    const tot = total || rows.reduce((a, [, n]) => a + n, 0);
    const max = rows[0][1] || 1;
    const li = ([k, n]) => `<li><span class="so-bl-n">${esc(name(k))}${extra ? `<small>${extra(k)}</small>` : ''}</span><b>${fmt(n)}</b><small class="so-bl-p">${tot ? pct((n / tot) * 100, 0) : ''}</small><i style="width:${Math.max(2, (n / max) * 100)}%"></i></li>`;
    const head = rows.slice(0, cap).map(li).join('');
    const rest = rows.slice(cap);
    return `<ul class="so-bl">${head}</ul>${rest.length ? `<details class="so-more"><summary>${rest.length} tane daha</summary><ul class="so-bl">${rest.map(li).join('')}</ul></details>` : ''}`;
}

// ---------------------------------------------------------------- Ziyaret sayılarının karşılaştırması
// 2026-12-12 (kullanıcı: "çok fazla çelişkili ziyaret verisi var"): aynı adla (ziyaret, tıklama) farklı dönemlerde farklı şeyler
// gösteriliyordu. Burada AYNI günlerde (site ölçümünün günleri) her kaynağın sitedeki ziyareti, tekil kişisi ve mecranın kendi
// saydığı (Instagram profil bağlantısı, Search Console, Meta reklam tıklaması) yan yana durur; farkların nedeni altında yazar.
const kisaGun = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
function siteDonem() {
    const days = (data.site && data.site.days) || [];
    if (!days.length) return null;
    return { set: new Set(days.map((x) => x.d)), bas: days[0].d, bit: days[days.length - 1].d, n: days.length };
}
const donemYazi = (dn) => `${kisaGun(dn.bas)} – ${kisaGun(dn.bit)}`;
// Mecraların kendi sayımı, verilen günlerde (yoksa null). son = verinin bulunduğu son gün.
function mecraSayimi(set) {
    const inR = (x) => set.has(x.d);
    const out = {};
    const g = data.gsc && data.gsc.gunler ? data.gsc.gunler.filter(inR) : [];
    if (g.length) out.google = { n: sum(g, (x) => x.c), son: g[g.length - 1].d };
    const ig = (data.days || []).filter(inR);
    if (ig.length) out.igLink = { n: sum(ig, (x) => x.website_clicks), son: ig[ig.length - 1].d };
    const ads = data.ads || {};
    const ad = ((ads.connected && ads.accounts) || []).flatMap((a) => a.daily || []).filter(inR);
    if (ad.length) out.reklam = { n: sum(ad, (x) => x.clicks) };
    return out;
}
// utm_campaign etiketleri: reklam kampanyası olmayanlar da burada (WhatsApp teklif bağlantısı utm_campaign=teklif)
const KAMPANYA_AD = { teklif: 'WhatsApp teklif bağlantısı', figur: 'Figür sayfası bağlantısı' };

// Ekran ve Excel (social-xlsx.js) ortak: kaynak başına site ziyareti, tekil ziyaretçi ve mecranın sayımı
function kaynakVerisi() {
    const st = data.site, dn = siteDonem();
    if (!st || !st.total || !dn) return null;
    const t = st.total, tk = t.tekil || null, m = mecraSayimi(dn.set);
    const keys = new Set([...Object.keys(t.src || {}), ...Object.keys((tk && tk.kaynak) || {})]);
    if (m.google) keys.add('google');
    if (m.igLink || m.reklam) keys.add('instagram');
    const rows = [...keys].map((k) => ({ k, v: (t.src || {})[k] || 0, u: tk ? (tk.kaynak || {})[k] || 0 : null }))
        .sort((a, b) => b.v - a.v || (b.u || 0) - (a.u || 0));
    return { dn, t, tk, m, rows };
}

function kaynakKarsilastir() {
    const kv = kaynakVerisi();
    if (!kv) return '';
    const { dn, t, tk, m, rows } = kv;
    const sonDegil = (o) => (o && o.son && o.son < dn.bit ? ` <small>(son veri ${kisaGun(o.son)})</small>` : '');
    const mecra = (k) => {
        if (k === 'google' && m.google) return `${fmt(m.google.n)} <small>arama tıklaması</small>${sonDegil(m.google)}`;
        if (k === 'instagram' && (m.igLink || m.reklam)) {
            const a = m.igLink ? `${fmt(m.igLink.n)} <small>profil bağlantısı tıklaması</small>${sonDegil(m.igLink)}` : '';
            const b = m.reklam && m.reklam.n ? `${fmt(m.reklam.n)} <small>reklam tıklaması</small>` : '';
            return [a, b].filter(Boolean).join('<br>') || '—';
        }
        return '<span class="so-muted">sayım yok</span>';
    };
    const tr = (r) => `<tr><td><b>${esc(SITE_SRC[r.k] || r.k)}</b></td><td data-l="Site ziyareti">${fmt(r.v)}</td>${tk ? `<td data-l="Tekil ziyaretçi">${fmt(r.u)}</td>` : ''}<td data-l="Mecranın sayımı">${mecra(r.k)}</td></tr>`;
    const camp = Object.keys(t.camp || {}).length
        ? `<div class="so-mt" style="margin-top:14px">Bağlantı etiketi <small>(utm_campaign; ziyaretlerin içinde, ayrı değil)</small></div>${barList(t.camp, (k) => KAMPANYA_AD[k] || k, 0, 6)}`
        : '';
    return `<div class="card so-card">
        <div class="card-header"><h4>Ziyaretler nereden geldi <small>${donemYazi(dn)} · ${dn.n} gün</small></h4></div>
        <div class="so-tablewrap"><table class="so-tbl so-tbl-m so-kaynak"><thead><tr><th>Kaynak</th><th>Site ziyareti</th>${tk ? '<th>Tekil ziyaretçi</th>' : ''}<th>Mecranın kendi sayımı</th></tr></thead>
            <tbody>${rows.map(tr).join('')}</tbody>
            <tfoot><tr><td><b>Toplam</b></td><td data-l="Site ziyareti"><b>${fmt(t.loads)}</b></td>${tk ? `<td data-l="Tekil ziyaretçi"><b>${fmt(tk.toplam)}</b></td>` : ''}<td data-l="Mecranın sayımı"></td></tr></tfoot></table></div>
        ${camp}
        ${how(`<ul class="so-sozluk">
            <li><b>Site ziyareti</b>: siteye dışarıdan her giriş (aynı kişi 3 kez gelirse 3). Site içi sayfa geçişi, ödeme sayfası, botlar ve site sahibinin işaretli tarayıcısı (?ben=1) sayılmaz. Bu sayfadaki tüm "site ziyareti" rakamları budur.</li>
            ${tk ? `<li><b>Tekil ziyaretçi</b>: aynı kişi bir kez. Çerez onayı veren kişi dönem boyunca bir kez ve <b>ilk geldiği</b> kaynakla sayılır (${fmt(tk.onayli)} kişi); onay vermeyen her gün yeniden sayılır (${fmt(tk.onaysiz)} gün-kişi). Bu yüzden kaynak dağılımı ziyaret sütunuyla birebir aynı olmaz.</li>` : ''}
            <li><b>Mecranın kendi sayımı</b>: mecranın panelinde gördüğün rakam, aynı günler için. Site ziyaretiyle eşit olması beklenmez:</li>
            <li><b>Google</b>: Search Console yalnız Google arama sonucundan tıklamayı sayar ve 2-3 gün geriden gelir. Sitede "Google" Google'dan gelen her giriştir (Görseller, Haritalar, Discover dahil). Google İşletme Profili bağlantısı (?gmb) ayrı satırdadır.</li>
            <li><b>Instagram</b>: Instagram yalnız profildeki bağlantıya basmayı sayar. Hikâye, Reels, mesaj ve reklam bağlantıları sitede Instagram sayılır ama profil bağlantısı tıklamasında yoktur. Tersine bağlantıya basıp sayfa açılmadan geri dönen kişi Instagram'da tıklama, sitede ziyaret değildir.</li>
            <li><b>Reklam tıklaması</b>: Meta'nın saydığı bağlantı tıklaması (reklamlar yalnız Instagram'da yayınlanır). Sayfası açılan tıklamalar sitede Instagram ziyareti olur.</li>
            <li><b>Doğrudan</b>: nereden geldiği bilinmeyen giriş (adresi yazan, yer imi, WhatsApp gibi uygulamalardan açılan bağlantılar). <b>Diğer site</b>: tanımadığımız bir siteden gelenler; 10 Aralık'tan önceki WhatsApp teklif bağlantıları da burada.</li>
        </ul>`, 'Rakamlar neden farklı?')}
    </div>`;
}

function siteCard() {
    const st = data.site;
    if (!st || !st.total) return '<div class="so-empty">Site ölçümü henüz yok.</div>';
    const t = st.total;
    const views = Object.values(t.pages).reduce((a, r) => a + r.v, 0);
    const secs = Object.values(t.pages).reduce((a, r) => a + r.sec, 0), nSec = Object.values(t.pages).reduce((a, r) => a + r.n, 0);
    if (!t.loads && !views) {
        return `<div class="card so-card"><div class="card-header"><h4>Site davranışı <small>son 30 gün</small></h4></div>
            <div class="so-empty">Ölçüm yeni başladı; ziyaretçiler geldikçe burada birikir. Çerez onayı beklemez, kimliksiz sayaçtır.</div></div>`;
    }
    const ev = (n) => t.events[n] || 0;
    const rate = (a, b) => (b ? pct((a / b) * 100) : '—');
    const step = (label, v) => `<li class="so-fs"><b class="so-fs-v">${fmt(v)}</b><span class="so-fs-l">${label}</span></li>`;
    const arrow = (r, what) => `<li class="so-fa"><i class="fa-solid fa-arrow-down"></i><b>${r}</b><span>${what}</span></li>`;
    const today = st.days[st.days.length - 1] || {};
    const pages = Object.entries(t.pages).sort((a, b) => b[1].v - a[1].v).slice(0, 12);
    const errs = Object.fromEntries(Object.entries(t.events).filter(([k]) => k.startsWith('sepet_hata_') || k.startsWith('hata_')));
    // Tekil ziyaretçi (site_stats.py, 2026-11-18): onaylı tarayıcı dönem boyunca bir kez, ilk geliş kaynağıyla; onaysız gün başına bir kez (kaynak dağılımı kaynakKarsilastir'da)
    const tk = t.tekil || null;
    return `
        <div class="so-kpis">
            ${tileHtml(`Site ziyareti · ${st.days.length} gün`, fmt(t.loads), `bugün ${fmt(today.loads || 0)}`)}
            ${tk ? tileHtml('Tekil ziyaretçi', fmt(tk.toplam), `bugün ${fmt(today.uv || 0)} · geri dönen ${fmt(tk.donen || 0)}`) : ''}
            ${tileHtml('Sayfa görüntüleme', fmt(views), `bugün ${fmt(today.views || 0)}`)}
            ${tileHtml('Sayfada kalma', nSec ? sec(secs / nSec) : '—', 'görüntüleme başına')}
            ${tileHtml('Telefondan', rate(t.mobile, t.loads), `${fmt(t.mobile)} site ziyareti`)}
        </div>
        <div class="so-grid">
            <div class="card so-card">
                <div class="card-header"><h4>Günlük site ziyareti <small>son ${st.days.length} gün</small></h4></div>
                <div class="so-chart" id="so-ch-visits"></div>
                <div class="so-mt" style="margin-top:18px">Günlük ürüne bakma ve sepete ekleme</div>
                <div class="so-legend" style="margin:0 0 8px"><span><i class="so-line" style="background:${COL.s1}"></i>Ürüne bakma</span><span><i class="so-line" style="background:${COL.s2}"></i>Sepete ekleme</span></div>
                <div class="so-chart" id="so-ch-items"></div>
            </div>
            <div class="card so-card">
                <div class="card-header"><h4>Site hunisi <small>son 30 gün</small></h4></div>
                <ol class="so-funnel">
                    ${step('Site ziyareti', t.loads)}${arrow(rate(ev('view_item'), t.loads), 'ürüne baktı')}
                    ${step('Ürüne bakma', ev('view_item'))}${arrow(rate(ev('add_to_cart'), ev('view_item')), 'sepete ekledi')}
                    ${step('Sepete ekleme', ev('add_to_cart'))}${arrow(rate(ev('begin_checkout'), ev('add_to_cart')), 'ödemeye geçti')}
                    ${step('Ödemeye geçme', ev('begin_checkout'))}${arrow(rate(ev('purchase'), ev('begin_checkout')), 'satın aldı')}
                    ${step('Satın alma', ev('purchase'))}
                </ol>
                ${how(`Oranlar olay sayısına göredir, kişiye değil. "Site ziyareti" siteye dışarıdan giriştir (aynı kişi tekrar gelirse yine sayılır). Ödeme sayfası site içi geçiş olduğu için ziyaret sayılmaz. ${Object.entries(SITE_EV).filter(([k]) => ev(k)).map(([k, l]) => `${l}: ${fmt(ev(k))}`).join(' · ')}`)}
            </div>
        </div>
        ${kaynakKarsilastir()}
        <div class="card so-card">
            <div class="card-header"><h4>Sayfalar <small>son 30 gün</small></h4></div>
            <div class="so-tablewrap"><table class="so-tbl so-tbl-m"><thead><tr><th>Sayfa</th><th>Görüntüleme</th><th>Ort. süre</th><th>Aşağıya kadar</th></tr></thead><tbody>${
                pages.map(([p, r], i) => `<tr${i >= 6 ? ' hidden' : ''}><td>${esc(sitePageName(p))}</td><td data-l="Görüntüleme">${fmt(r.v)}</td><td data-l="Ort. süre">${r.n ? sec(r.sec / r.n) : '—'}</td><td data-l="Aşağıya kadar">${r.n ? rate(r.scroll[2], r.n) : '—'}</td></tr>`).join('')}</tbody></table></div>
            ${moreRows(pages.length, 6, 'sayfa')}
        </div>
        <div class="so-grid so-grid-even">
            <div class="card so-card">
                <div class="card-header"><h4>En çok basılan / yazılan yerler</h4></div>
                ${barList(t.clicks, siteClickName, 0, 10)}
            </div>
            <div class="card so-card">
                <div class="card-header"><h4>Sorun çıkan yerler</h4></div>
                ${Object.keys(errs).length ? `<div class="so-mt">Kullanıcının hata aldığı yerler</div>${barList(errs, siteErrName, 0, 8)}` : '<p class="so-fine">Kullanıcı hata almadı.</p>'}
                ${Object.keys(t.abandon || {}).length ? `<div class="so-mt" style="margin-top:14px">Ödemeden ayrılırken son alan</div>${barList(t.abandon, (k) => k, 0, 6)}` : ''}
            </div>
        </div>`;
}

// ---------------------------------------------------------------- Google (Search Console)
// Veri edit sunucusunda: tools/gsc_cek.py ana makinede gün aşırı Search Console API'sinden çeker (data/social/gsc.json),
// socialStats cevabındaki `gsc` alanıyla gelir. Yalnız mağaza adresleri sayılır (team./eforce. ve eski ekip sitesi yolları hariç).

let gscRange = '28';
// adres parçaları ASCII: sık sözcükler okunur adlara çevrilir (bilinmeyen sözcük olduğu gibi kalır)
const GSC_TR = { ici: 'içi', numarator: 'numaratör', kisiye: 'kişiye', ozel: 'özel', bust: 'büst', figur: 'figür', zeka: 'zekâ', yaptirma: 'yaptırma',
    fotograftan: 'fotoğraftan', arac: 'araç', nasil: 'nasıl', kullanilir: 'kullanılır', secilir: 'seçilir', standi: 'standı', qr: 'QR', kodlu: 'kodlu',
    yapismali: 'yapışmalı', plakasi: 'plakası', kartvizitlik: 'kartvizitlik', hediye: 'hediye', fikirleri: 'fikirleri' };
const GSC_MEVZUAT = { sozlesme: 'Sözleşme', teslimat: 'Teslimat ve iade', gizlilik: 'Gizlilik', kvkk: 'KVKK', iletisim: 'İletişim', sss: 'Sıkça sorulan sorular' };
function gscPage(u) {
    const host = (String(u).match(/^https?:\/\/([^/]+)/) || [])[1] || '';
    const p = String(u).replace(/^https?:\/\/[^/]+/, '') || '/';
    const pre = host && host !== 'engrare.com' ? `${host} · ` : '';
    const nice = (x) => {
        let t = x;
        try { t = decodeURIComponent(x); } catch (e) { /* olduğu gibi */ }
        t = t.replace(/[-_]+/g, ' ').replace(/[a-z]+/g, (w) => GSC_TR[w] || w);
        return t.replace(/^./, (c) => c.toLocaleUpperCase('tr-TR'));
    };
    let m;
    if (p === '/') return pre + 'Ana sayfa';
    if ((m = p.match(/^\/urun\/([^/?#]+)\/?$/))) return pre + 'Ürün: ' + nice(m[1]);
    if ((m = p.match(/^\/\?detail=([^&#]+)/))) return pre + 'Ürün, eski ?detail adresi: ' + nice(m[1]);
    if (p === '/rehber/') return pre + 'Rehber listesi';
    if ((m = p.match(/^\/rehber\/([^/?#]+)\/?$/))) return pre + 'Rehber: ' + nice(m[1]);
    if ((m = p.match(/^\/mevzuat\/([^/?#]+)\/?$/))) return pre + 'Yasal: ' + (GSC_MEVZUAT[m[1]] || nice(m[1]));
    return pre + p;
}
const gscCtr = (x) => (x && x.i ? (x.c / x.i) * 100 : 0);
// önceki eşit dönemle fark; sırada küçük olan iyidir
function gscDelta(now, prev, days, { lower = false, d1 = false, unit = '' } = {}) {
    if (prev === null || prev === undefined || now === null || now === undefined) return `<span class="so-delta">önceki ${days} günde veri yok</span>`;
    const d = Math.round((now - prev) * 10) / 10;
    if (!d) return `<span class="so-delta"><i class="fa-solid fa-equals"></i> önceki ${days} günle aynı</span>`;
    const good = lower ? d < 0 : d > 0;
    const txt = (d > 0 ? '+' : '') + (d1 ? dec(d) : fmt(d)) + unit;
    return `<span class="so-delta ${good ? 'so-up' : 'so-down'}"><i class="fa-solid ${d > 0 ? 'fa-arrow-up' : 'fa-arrow-down'}"></i> ${txt} önceki ${days} güne göre</span>`;
}
function gscRows(rows, name, first, cls) {
    if (!rows.length) return '<p class="so-fine">Henüz yok.</p>';
    return `<div class="so-tablewrap"><table class="so-tbl so-tbl-m so-tbl-4"><thead><tr><th>${cls}</th><th>Tıklama</th><th>Gösterim</th><th>Tıklama oranı</th><th>Ort. sıra</th></tr></thead><tbody>${
        rows.map(([k, c, i, p], n) => `<tr${n >= first ? ' hidden' : ''}><td>${esc(name(k))}</td><td data-l="Tıklama">${fmt(c)}</td><td data-l="Gösterim">${fmt(i)}</td><td data-l="Oran">${i ? pct((c / i) * 100) : '—'}</td><td data-l="Sıra">${dec(p)}</td></tr>`).join('')}</tbody></table></div>${moreRows(rows.length, first, cls === 'Sorgu' ? 'sorgu' : 'sayfa')}`;
}

function gscTab() {
    const g = data.gsc;
    if (!g || !g.aralik || !g.aralik['28']) {
        return `<div class="card so-card"><div class="card-header"><h4>Google Arama</h4></div><div class="so-empty">Search Console verisi henüz yok. Edit sunucusundaki <b>tools/gsc_cek.py</b> gün aşırı çeker.${g && g.hata ? `<br>Son hata: ${esc(g.hata)}` : ''}</div></div>`;
    }
    const n = g.aralik[gscRange] ? gscRange : '28', a = g.aralik[n], t = a.toplam, o = a.onceki;
    const chips = [['28', 'Son 28 gün'], ['90', 'Son 90 gün']].map(([k, l]) =>
        `<button type="button" class="so-chip${k === n ? ' active' : ''}" data-gsc-range="${k}" aria-pressed="${k === n}">${l}</button>`).join('');
    const dz = g.dizin || [];
    const ok = dz.filter((x) => x.sonuc === 'PASS');
    const bad = dz.filter((x) => x.sonuc !== 'PASS');
    // Fırsat: ilk sayfaya yakın (sıra 4-20) ve görünen ama az tıklanan sorgular, 90 günde
    const opp = ((g.aralik['90'] || a).sorgular || []).filter(([, c, i, p]) => i >= 5 && p >= 4 && p <= 20 && c / i < 0.1).sort((x, y) => y[2] - x[2]).slice(0, 8);
    const sm = (g.sitemap || [])[0];
    const idxRow = (x) => {
        const pass = x.sonuc === 'PASS';
        const canon = x.kanonik_g && x.kanonik_k && x.kanonik_g !== x.kanonik_k ? `<br><small class="so-bad">Google başka kanonik seçti: ${esc(gscPage(x.kanonik_g))}</small>` : '';
        return `<tr><td>${esc(gscPage(x.u))}${canon}</td><td data-l="Durum" style="grid-column: span 2"><i class="fa-solid ${pass ? 'fa-circle-check so-good' : 'fa-triangle-exclamation so-bad'}"></i> ${esc(x.durum || x.hata || '—')}</td><td data-l="Son tarama">${x.tarama ? when(Date.parse(x.tarama) / 1000) : '—'}</td></tr>`;
    };
    return `
        <p class="so-fine" style="margin:0 0 10px">Veri ${longDay(g.son_gun)} gününe kadar (Google 2-3 gün geriden verir, son günler küçük değişebilir) · gün aşırı otomatik güncellenir, son çekim ${when(g.at)}${g.hata ? ` · <span class="so-bad">son deneme başarısız (${when(g.hata_at)}): ${esc(g.hata)}</span>` : ''}</p>
        <div class="so-chips" role="group" aria-label="Dönem">${chips}</div>
        <div class="so-kpis">
            ${tileHtml(`Tıklama · ${n} gün`, fmt(t.c), gscDelta(t.c, o.c, n))}
            ${tileHtml(`Gösterim · ${n} gün`, fmt(t.i), gscDelta(t.i, o.i, n))}
            ${tileHtml('Tıklama oranı', t.i ? pct(gscCtr(t)) : '—', gscDelta(t.i ? gscCtr(t) : null, o.i ? gscCtr(o) : null, n, { d1: true, unit: ' puan' }))}
            ${tileHtml('Ortalama sıra', t.p ? dec(t.p) : '—', gscDelta(t.p, o.p, n, { lower: true, d1: true }))}
            ${dz.length ? tileHtml('Dizindeki sayfa', `${fmt(ok.length)} / ${fmt(dz.length)}`, bad.length ? `<span class="so-delta so-down">${fmt(bad.length)} adres dizinde değil</span>` : 'site haritasının hepsi dizinde') : ''}
        </div>
        <div class="card so-card">
            <div class="card-header"><h4>Google aramasında günlük <small>son 90 gün</small></h4></div>
            <div class="so-grid so-grid-even" style="margin-top:0">
                <div><div class="so-mt">Gösterim <small>(sonuçlarda görünme)</small></div><div class="so-chart" id="so-ch-gsc-i"></div></div>
                <div><div class="so-mt">Tıklama <small>(siteye geliş)</small></div><div class="so-chart" id="so-ch-gsc-c"></div></div>
            </div>
            ${how('Gösterim: sitemizin bir adresi Google arama sonuçlarında kullanıcının ekranına geldi. Tıklama: o sonuçtan siteye girdi. Ortalama sıra: sonuçlardaki en üst konumumuzun ortalaması (1 = ilk sonuç; ilk sayfa ~1-10, küçük olan iyidir). Toplamlar Search Console\'un "sayfa" görünümüdür; yalnız mağaza adresleri (engrare.com, www, 3d.) sayılır, team./eforce. siteleri ve eski ekip sitesi yolları hariç.')}
        </div>
        <div class="so-grid so-grid-even">
            <div class="card so-card">
                <div class="card-header"><h4>Hangi aramalarla bulundu <small>son ${n} gün</small></h4></div>
                ${gscRows(a.sorgular || [], (k) => k, 10, 'Sorgu')}
                ${how(`Google çok az aranan sorguları gizlilik için göstermez: bu dönemde gösterimlerin ${fmt(a.gizli_i || 0)} tanesi (%${t.i ? Math.round(((a.gizli_i || 0) / t.i) * 100) : 0}) sorgusu gizli aramalardan geldi; tablo yalnız görünen sorgulardır, toplamı üstteki rakamdan küçük olur.`, 'Neden toplamı tutmuyor?')}
            </div>
            <div class="card so-card">
                <div class="card-header"><h4>Fırsat: ilk sayfaya yakın aramalar <small>son 90 gün</small></h4></div>
                ${opp.length ? `<ul class="so-bl">${opp.map(([k, c, i, p]) => `<li><span class="so-bl-n">${esc(k)}<small> · sıra ${dec(p)}</small></span><b>${fmt(i)}</b><small class="so-bl-p">${fmt(c)} tık.</small><i style="width:${Math.max(2, (i / opp[0][2]) * 100)}%"></i></li>`).join('')}</ul>` : '<p class="so-fine">Şu an yok.</p>'}
                ${how('Ortalama sırası 4 ile 20 arasında, en az 5 kez görünmüş ama tıklama oranı %10\'un altında kalan aramalar (sayı = gösterim). Bunlar için ilgili sayfanın başlığı/açıklaması ve içeriği güçlendirilirse sıra ve tıklama en kolay buradan artar.', 'Bu liste ne?')}
            </div>
        </div>
        <div class="card so-card">
            <div class="card-header"><h4>Sayfalar <small>son ${n} gün</small></h4></div>
            ${gscRows(a.sayfalar || [], gscPage, 8, 'Sayfa')}
        </div>
        <div class="card so-card">
            <div class="card-header"><h4>Dizin durumu <small>site haritasındaki adresler</small></h4></div>
            ${dz.length ? `<div class="so-tablewrap"><table class="so-tbl so-tbl-m"><thead><tr><th>Adres</th><th>Durum</th><th>Son tarama</th></tr></thead><tbody>${[...bad, ...ok].map(idxRow).join('')}</tbody></table></div>` : '<p class="so-fine">Denetlenmedi.</p>'}
            ${how(`Her güncellemede site haritasındaki her adres Search Console'un adres denetimiyle sorgulanır (Google'ın kendi kaydı). "Bilinmiyor" ve "keşfedildi, dizine eklenmedi" adresler aramada hiç çıkmaz: Search Console'da adresi açıp "Dizine eklenmesini iste" denebilir. "Bulunamadı (404)" adres site haritasından/bağlantılardan çıkarılmalı.${sm ? ` Site haritası: ${fmt(sm.gonderilen)} adres, ${fmt(sm.hata)} hata, ${fmt(sm.uyari)} uyarı; Google son okuma ${sm.okuma ? when(Date.parse(sm.okuma) / 1000) : '—'}.` : ''}`, 'Bu tablo ne?')}
        </div>`;
}

function drawGsc() {
    const r = root();
    if (r) r.querySelectorAll('[data-gsc-range]').forEach((b) => b.addEventListener('click', () => { gscRange = b.dataset.gscRange; render(); }));
    const g = data.gsc;
    if (!g || !g.gunler || !g.son_gun) return;
    const by = Object.fromEntries(g.gunler.map((x) => [x.d, x]));
    const end = new Date(`${g.son_gun}T12:00:00Z`);
    const keys = Array.from({ length: 90 }, (_, i) => new Date(end.getTime() - (89 - i) * 864e5).toISOString().slice(0, 10));
    const ih = document.getElementById('so-ch-gsc-i'), ch = document.getElementById('so-ch-gsc-c');
    if (ih) colChart(ih, keys, keys.map((k) => (by[k] ? by[k].i : 0)), 'gösterim');
    if (ch) colChart(ch, keys, keys.map((k) => (by[k] ? by[k].c : 0)), 'tıklama');
}

// ---------------------------------------------------------------- Reels

function verdictBadge(sc) {
    if (!sc || sc.total === null || sc.total === undefined) return '<span class="badge badge-muted">Veri yok</span>';
    const [cls, icon, label] = VERDICT[sc.verdict] || ['badge-muted', 'fa-circle', '—'];
    return `<span class="so-score"><span class="badge ${cls}"><i class="fa-solid ${icon}"></i> ${label}</span><b>${sc.total}</b></span>`;
}

function rlCurveBadge(rl, withReward = false) {
    if (!rl || !rl.curve) return '';
    const [cls, icon, label, hint] = RL_CURVE[rl.curve] || ['badge-muted', 'fa-circle', rl.curve_label || rl.curve, ''];
    const rTxt = withReward && rl.reward !== null && rl.reward !== undefined ? ` · R=${Number(rl.reward).toFixed(2)}` : '';
    return `<span class="badge ${cls}" title="${esc(hint)}"><i class="fa-solid ${icon}"></i> ${esc(label)}${rTxt}</span>`;
}

// Instagram + YouTube + Facebook + TikTok izlenmesi (Pinterest gösterimi izlenme değil, girmez)
function totalViews(r) {
    const m = r.m || {};
    if (m.views === undefined && !r.yt && !r.fb && !r.tt) return null;
    return (m.views || 0) + ((r.yt || {}).views || 0) + ((r.fb || {}).views || 0) + ((r.tt || {}).views || 0);
}
const REEL_SORT = {
    yeni: ['En yeni', (a, b) => b.t - a.t],
    puan: ['En yüksek puan', (a, b) => ((b.score || {}).total ?? -1) - ((a.score || {}).total ?? -1)],
    izlenme: ['En çok izlenen', (a, b) => (totalViews(b) || 0) - (totalViews(a) || 0)],
    erisim: ['En çok erişen', (a, b) => ((b.m || {}).reach || 0) - ((a.m || {}).reach || 0)]
};

function reelsCard() {
    const all = data.reels || [];
    const s = data.summary || {};
    if (!all.length) return '<div class="card so-card"><div class="card-header"><h4>Reels performansı</h4></div><div class="so-empty">Henüz Reels yok.</div></div>';
    const reels = [...all].sort(REEL_SORT[reelSort][1]);
    const shown = reels.slice(0, Math.max(reelLimit, ...[...openRows].map((id) => reels.findIndex((r) => r.id === id) + 1)));
    const avg = [
        s.med_reach ? tileHtml('Ortanca erişim', fmt(Math.round(s.med_reach)), 'video başına') : '',
        s.med_skip !== null && s.med_skip !== undefined ? tileHtml("İlk 3 sn'de geçen", pct(s.med_skip, 0), 'ortanca video') : '',
        s.med_hold ? tileHtml('İzlenme oranı', pct(s.med_hold, 0), 'videonun ortalama ne kadarı izlendi') : '',
        tileHtml('Toplam izlenme', fmt(sum(all, (r) => totalViews(r) || 0)), `${fmt(all.length)} video · tüm mecralar`)
    ].join('');
    const rows = shown.map((r) => {
        const m = r.m || {};
        const hold = r.dur && m.avg_ms ? ` <small>(${pct((m.avg_ms / 10) / r.dur, 0)})</small>` : '';
        const rlTag = r.rl && r.rl.curve ? `<span class="so-vt-tag">${rlCurveBadge(r.rl, false)}</span>` : '';
        const tv = totalViews(r);
        return `<tr class="so-row" data-id="${esc(r.id)}" tabindex="0" aria-expanded="${openRows.has(r.id)}">
            <td class="so-vid">
                ${r.thumb ? `<img src="${esc(r.thumb)}" alt="" loading="lazy">` : '<span class="so-noimg"><i class="fa-solid fa-film"></i></span>'}
                <span class="so-vt"><span><b>#${r.n}</b> · ${esc(when(r.t))}${r.dur ? ` · ${dec(r.dur)} sn` : ''}</span><small>${esc((r.caption || '').split('\n')[0].slice(0, 90))}</small>${rlTag}</span>
            </td>
            <td data-l="Puan">${verdictBadge(r.score)}</td>
            <td data-l="Erişim">${m.reach !== undefined ? fmt(m.reach) : '—'}</td>
            <td data-l="Toplam izlenme">${tv !== null ? `<b>${fmt(tv)}</b>` : '—'}</td>
            <td data-l="İlk 3 sn'de geçen">${m.skip !== null && m.skip !== undefined ? pct(m.skip, 0) : '—'}</td>
            <td data-l="Ort. izleme">${m.avg_ms ? sec(m.avg_ms / 1000) + hold : '—'}</td>
            <td data-l="Kaydet · Paylaş">${m.reach !== undefined ? `${fmt(m.saved)} · ${fmt((m.shares || 0) + (m.reposts || 0))}` : '—'}</td>
            <td class="so-chev"><i class="fa-solid fa-chevron-down"></i></td>
        </tr>
        <tr class="so-detail" data-for="${esc(r.id)}" hidden><td colspan="8"><div class="so-det"></div></td></tr>`;
    }).join('');
    const sortSel = `<label class="so-sort"><i class="fa-solid fa-arrow-down-wide-short"></i><select id="so-reel-sort" aria-label="Sıralama">${
        Object.entries(REEL_SORT).map(([k, [l]]) => `<option value="${k}"${k === reelSort ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
    const more = reels.length > shown.length
        ? `<button type="button" class="btn secondary so-morebtn" id="so-reel-more">${fmt(reels.length - shown.length)} video daha göster</button>` : '';
    return `<div class="so-kpis so-kpis-4">${avg}</div>
    <div class="card so-card so-reels-card">
        <div class="card-header"><h4>Reels performansı <small>${all.length} video</small></h4>${sortSel}</div>
        <div class="so-tablewrap"><table class="so-reels">
            <thead><tr><th>Video</th><th>Puan</th><th>Erişim</th><th>Toplam izlenme</th><th>İlk 3 sn'de geçen</th><th>Ort. izleme</th><th>Kaydet · Paylaş</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
        </table></div>
        ${more}
        ${how('Puan 0–100: açılış %35, izlenme %25, değer %15, dağıtım %15, etkileşim %10 (yalnız Instagram rakamlarıyla). Toplam izlenme = Instagram + YouTube Shorts + Facebook Reels + TikTok izlenmesi (Pinterest gösterimi izlenme olmadığı için toplama girmez). Mecralara göre dağılım, puanın ayrıntısı ve “neden” için videoya dokun.')}
    </div>`;
}

function youtubeCard() {
    const y = data.youtube;
    if (!y) {
        return `<div class="card so-card"><div class="card-header"><h4>YouTube Shorts</h4></div>
            <div class="so-empty">YouTube kanalı bağlı değil. edit.engrare.com › AI Stüdyo › Ayarlar › YouTube kanalı'ndan bağlanınca Instagram'a giden videolar aynı anda Shorts olarak yüklenir ve rakamları burada görünür.</div></div>`;
    }
    const c = y.channel || {};
    const vids = y.videos || [];
    const ytViews = sum(vids, (v) => v.views);
    const matched = (data.reels || []).filter((r) => r.yt);
    const igPart = sum(matched, (r) => (r.m || {}).views), ytPart = sum(matched, (r) => r.yt.views);
    const d7 = lastDays(7), yd = Object.fromEntries((y.daily || []).map((x) => [x.d, x.views]));
    const has7 = d7.filter((k) => k in yd).length;
    const tile = (label, value, sub) => `<div class="so-kpi"><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub ? `<span class="so-delta">${sub}</span>` : ''}</div>`;
    const err = y.error ? `<div class="so-note so-note-error">YouTube rakamları son yenilemede alınamadı: ${esc(y.error)}. Gösterilenler ${y.updated ? when(y.updated) : '—'} tarihli.</div>` : '';
    const rows = vids.map((v, i) => `<tr class="so-ytrow"${i >= ROWS_FIRST ? ' hidden' : ''}>
            <td class="so-vid">
                ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" style="object-fit:cover">` : '<span class="so-noimg"><i class="fa-solid fa-film"></i></span>'}
                <span class="so-vt"><span>${v.t ? esc(when(v.t)) : ''}${v.dur ? ` · ${dec(v.dur, 0)} sn` : ''}</span><small>${esc((v.title || '').slice(0, 90))}</small></span>
            </td>
            <td data-l="YouTube izlenme"><a href="${esc(v.url)}" target="_blank" rel="noopener">${fmt(v.views)}</a></td>
            <td data-l="Beğeni · Yorum">${fmt(v.likes)} · ${fmt(v.comments)}</td>
            <td data-l="Instagram eşi">${v.ig_n ? `#${v.ig_n}` : '—'}</td>
        </tr>`).join('');
    return `<div class="card so-card">
        <div class="card-header"><h4>YouTube Shorts <small>${esc(c.title || '')}${c.handle ? ` · ${esc(c.handle)}` : ''}</small></h4>
            ${c.handle ? `<a class="btn btn-secondary btn-sm" style="text-decoration:none" href="https://www.youtube.com/${esc(c.handle)}/shorts" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> Kanal</a>` : ''}</div>
        ${err}
        <div class="so-kpis so-kpis-sm">
            ${tile('Abone', c.subs === null || c.subs === undefined ? 'gizli' : fmt(c.subs), '')}
            ${tile('Shorts izlenmesi', fmt(ytViews), `${fmt(vids.length)} herkese açık video`)}
            ${tile('YouTube izlenme · 7 gün', has7 ? fmt(sum(d7, (k) => yd[k])) : '—', has7 < 7 ? (has7 ? `${has7} günlük kayıt var` : 'günlük kayıt yarından başlar') : '')}
            ${tile('Toplam izlenme (IG + YouTube)', fmt(igPart + ytPart), matched.length ? `${fmt(matched.length)} ortak video · Instagram ${fmt(igPart)} + YouTube ${fmt(ytPart)}` : 'henüz ortak video yok')}
            ${tile('Kanalın tüm zamanlar izlenmesi', fmt(c.views), 'eski takım videoları dahil')}
        </div>
        <div class="so-mt">Günlük YouTube izlenmesi <small>son 30 gün</small></div>
        ${(y.daily || []).length ? '<div class="so-chart" id="so-ch-yt"></div>' : '<p class="so-fine">Grafik yarından itibaren dolar: YouTube yalnız toplamı veriyor, günlük izlenme her gece kaydedilen toplamların farkından hesaplanır.</p>'}
        ${vids.length ? `<div class="so-tablewrap"><table class="so-reels so-yt">
            <thead><tr><th>Video</th><th>YouTube izlenme</th><th>Beğeni · Yorum</th><th>Instagram eşi</th></tr></thead>
            <tbody>${rows}</tbody></table></div>${moreRows(vids.length)}` : '<div class="so-empty">Kanalda henüz herkese açık video yok.</div>'}
        ${how(`Aynı videolar Instagram'la aynı anda YouTube'a yüklenir; iki platform farklı kişilere gösterdiği için izlenmeler toplanır (“Toplam izlenme”). Puan ve AI öğrenimi yalnız Instagram'a göre kalır: YouTube izleme süresini ve geçme oranını vermiyor. YouTube yalnız toplam verdiği için günlük izlenme her gece kaydedilen toplamların farkıdır; ilk gün boştur. Liste dışı/gizli videolar sayılmaz.`)}
    </div>`;
}

function facebookCard() {
    const f = data.facebook;
    if (!f) {
        return `<div class="card so-card"><div class="card-header"><h4>Facebook Reels</h4></div>
            <div class="so-empty">Facebook sayfası verisi henüz yok. Sayfa Meta bağlantısı üzerinden eşlenince Instagram'a giden videolar aynı anda Facebook Reels olarak yüklenir ve rakamları burada görünür.</div></div>`;
    }
    const p = f.page || {};
    const vids = f.videos || [];
    const fbViews = sum(vids, (v) => v.views);
    const matched = (data.reels || []).filter((r) => r.fb);
    const igPart = sum(matched, (r) => (r.m || {}).views), fbPart = sum(matched, (r) => r.fb.views);
    const d7 = lastDays(7), fd = Object.fromEntries((f.daily || []).map((x) => [x.d, x.views]));
    const has7 = d7.filter((k) => k in fd).length;
    const tile = (label, value, sub) => `<div class="so-kpi"><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub ? `<span class="so-delta">${sub}</span>` : ''}</div>`;
    const err = f.error ? `<div class="so-note so-note-error">Facebook rakamları son yenilemede alınamadı: ${esc(f.error)}. Gösterilenler ${f.updated ? when(f.updated) : '—'} tarihli.</div>` : '';
    const rows = vids.map((v, i) => `<tr class="so-ytrow"${i >= ROWS_FIRST ? ' hidden' : ''}>
            <td class="so-vid">
                ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" style="object-fit:cover">` : '<span class="so-noimg"><i class="fa-solid fa-film"></i></span>'}
                <span class="so-vt"><span>${v.t ? esc(when(v.t)) : ''}${v.dur ? ` · ${dec(v.dur, 0)} sn` : ''}</span><small>${esc((v.title || '').slice(0, 90))}</small></span>
            </td>
            <td data-l="Facebook izlenme"><a href="${esc(v.url)}" target="_blank" rel="noopener">${fmt(v.views)}</a></td>
            <td data-l="Beğeni · Yorum">${fmt(v.likes)} · ${fmt(v.comments)}</td>
            <td data-l="Instagram eşi">${v.ig_n ? `#${v.ig_n}` : '—'}</td>
        </tr>`).join('');
    const pageUrl = p.username ? `https://www.facebook.com/${esc(p.username)}/reels/` : (p.id ? `https://www.facebook.com/${esc(p.id)}` : '');
    return `<div class="card so-card">
        <div class="card-header"><h4>Facebook Reels <small>${esc(p.name || '')}${p.username ? ` · facebook.com/${esc(p.username)}` : ''}</small></h4>
            ${pageUrl ? `<a class="btn btn-secondary btn-sm" style="text-decoration:none" href="${pageUrl}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> Sayfa</a>` : ''}</div>
        ${err}
        <div class="so-kpis so-kpis-sm">
            ${tile('Takipçi', fmt(p.followers || 0), p.fans ? `${fmt(p.fans)} sayfa beğenisi` : '')}
            ${tile('Reels izlenmesi', fmt(fbViews), `${fmt(vids.length)} Reels`)}
            ${tile('Facebook izlenme · 7 gün', has7 ? fmt(sum(d7, (k) => fd[k])) : '—', has7 < 7 ? (has7 ? `${has7} günlük kayıt var` : 'günlük kayıt yarından başlar') : '')}
            ${tile('Toplam izlenme (IG + Facebook)', fmt(igPart + fbPart), matched.length ? `${fmt(matched.length)} ortak video · Instagram ${fmt(igPart)} + Facebook ${fmt(fbPart)}` : 'henüz ortak video yok')}
        </div>
        <div class="so-mt">Günlük Facebook izlenmesi <small>son 30 gün</small></div>
        ${(f.daily || []).length ? '<div class="so-chart" id="so-ch-fb"></div>' : '<p class="so-fine">Grafik yarından itibaren dolar: günlük izlenme her gece kaydedilen toplamların farkından hesaplanır.</p>'}
        ${vids.length ? `<div class="so-tablewrap"><table class="so-reels so-yt">
            <thead><tr><th>Video</th><th>Facebook izlenme</th><th>Beğeni · Yorum</th><th>Instagram eşi</th></tr></thead>
            <tbody>${rows}</tbody></table></div>${moreRows(vids.length)}` : '<div class="so-empty">Sayfada henüz Facebook Reels yok.</div>'}
        ${how(`Aynı videolar Instagram'la aynı anda Facebook Sayfasına Reels olarak yüklenir. Puan ve AI öğrenimi yalnız Instagram'a göre kalır; günlük izlenme her gece kaydedilen toplamların farkıdır.`)}
    </div>`;
}

function tiktokCard() {
    const t = data.tiktok;
    if (!t) {
        return `<div class="card so-card"><div class="card-header"><h4>TikTok</h4></div>
            <div class="so-empty">TikTok hesabı bağlı değil. edit.engrare.com › AI Stüdyo › Ayarlar › TikTok hesabı'ndan bağlanınca videolar TikTok'a da gider ve rakamları burada görünür.</div></div>`;
    }
    const a = t.account || {};
    const vids = t.videos || [];
    const ttViews = sum(vids, (v) => v.views);
    const matched = (data.reels || []).filter((r) => r.tt);
    const igPart = sum(matched, (r) => (r.m || {}).views), ttPart = sum(matched, (r) => r.tt.views);
    const d7 = lastDays(7), td = Object.fromEntries((t.daily || []).map((x) => [x.d, x.views]));
    const has7 = d7.filter((k) => k in td).length;
    const tile = (label, value, sub) => `<div class="so-kpi"><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub ? `<span class="so-delta">${sub}</span>` : ''}</div>`;
    const err = t.error ? `<div class="so-note so-note-error">TikTok rakamları son yenilemede alınamadı: ${esc(t.error)}. Gösterilenler ${t.updated ? when(t.updated) : '—'} tarihli.</div>` : '';
    const rows = vids.map((v, i) => `<tr class="so-ytrow"${i >= ROWS_FIRST ? ' hidden' : ''}>
            <td class="so-vid">
                ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" style="object-fit:cover">` : '<span class="so-noimg"><i class="fa-solid fa-film"></i></span>'}
                <span class="so-vt"><span>${v.t ? esc(when(v.t)) : ''}${v.dur ? ` · ${dec(v.dur, 0)} sn` : ''}</span><small>${esc((v.title || '').slice(0, 90))}</small></span>
            </td>
            <td data-l="TikTok izlenme">${v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener">${fmt(v.views)}</a>` : fmt(v.views)}</td>
            <td data-l="Beğeni · Yorum · Paylaşım">${fmt(v.likes)} · ${fmt(v.comments)} · ${fmt(v.shares || 0)}</td>
            <td data-l="Instagram eşi">${v.ig_n ? `#${v.ig_n}` : '—'}</td>
        </tr>`).join('');
    const profUrl = a.username ? `https://www.tiktok.com/@${esc(a.username)}` : '';
    return `<div class="card so-card">
        <div class="card-header"><h4>TikTok <small>${esc(a.display_name || '')}${a.username ? ` · @${esc(a.username)}` : ''}</small></h4>
            ${profUrl ? `<a class="btn btn-secondary btn-sm" style="text-decoration:none" href="${profUrl}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> Profil</a>` : ''}</div>
        ${err}
        <div class="so-kpis so-kpis-sm">
            ${tile('Takipçi', a.followers === null || a.followers === undefined ? '—' : fmt(a.followers), a.likes !== null && a.likes !== undefined ? `${fmt(a.likes)} toplam beğeni` : '')}
            ${tile('Video izlenmesi', fmt(ttViews), `${fmt(vids.length)} herkese açık video`)}
            ${tile('TikTok izlenme · 7 gün', has7 ? fmt(sum(d7, (k) => td[k])) : '—', has7 < 7 ? (has7 ? `${has7} günlük kayıt var` : 'günlük kayıt yarından başlar') : '')}
            ${tile('Toplam izlenme (IG + TikTok)', fmt(igPart + ttPart), matched.length ? `${fmt(matched.length)} ortak video · Instagram ${fmt(igPart)} + TikTok ${fmt(ttPart)}` : 'henüz ortak video yok')}
        </div>
        <div class="so-mt">Günlük TikTok izlenmesi <small>son 30 gün</small></div>
        ${(t.daily || []).length ? '<div class="so-chart" id="so-ch-tt"></div>' : '<p class="so-fine">Grafik yarından itibaren dolar: günlük izlenme her gece kaydedilen toplamların farkından hesaplanır.</p>'}
        ${vids.length ? `<div class="so-tablewrap"><table class="so-reels so-yt">
            <thead><tr><th>Video</th><th>TikTok izlenme</th><th>Beğeni · Yorum · Paylaşım</th><th>Instagram eşi</th></tr></thead>
            <tbody>${rows}</tbody></table></div>${moreRows(vids.length)}` : '<div class="so-empty">TikTok hesabında henüz herkese açık video yok.</div>'}
        ${how(`Aynı videolar Instagram'la birlikte TikTok'a gönderilir. Puan ve AI öğrenimi yalnız Instagram'a göre kalır; günlük izlenme her gece kaydedilen toplamların farkıdır.`)}
    </div>`;
}

function pinterestCard() {
    const t = data.pinterest;
    if (!t) {
        return `<div class="card so-card"><div class="card-header"><h4>Pinterest</h4></div>
            <div class="so-empty">Pinterest hesabı bağlı değil. edit.engrare.com › AI Stüdyo › Otomasyon › Sosyal hesaplar › Pinterest'ten bağlanınca videolar seçilen panoya video Pin olarak da gider ve rakamları burada görünür.</div></div>`;
    }
    const a = t.account || {};
    const pins = t.videos || [];
    const tile = (label, value, sub) => `<div class="so-kpi"><span class="so-kpi-l">${label}</span><span class="so-kpi-v">${value}</span>${sub ? `<span class="so-delta">${sub}</span>` : ''}</div>`;
    const nz = (v) => (v === null || v === undefined ? '—' : fmt(v));
    const err = t.error ? `<div class="so-note so-note-error">Pinterest rakamları son yenilemede alınamadı: ${esc(t.error)}. Gösterilenler ${t.updated ? when(t.updated) : '—'} tarihli.</div>` : '';
    const rows = pins.map((v, i) => `<tr class="so-ytrow"${i >= ROWS_FIRST ? ' hidden' : ''}>
            <td class="so-vid">
                ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" style="object-fit:cover">` : '<span class="so-noimg"><i class="fa-solid fa-film"></i></span>'}
                <span class="so-vt"><span>${v.t ? esc(when(v.t)) : ''}</span><small>${esc((v.title || '').slice(0, 90))}</small></span>
            </td>
            <td data-l="Gösterim">${v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener">${fmt(v.views)}</a>` : fmt(v.views)}</td>
            <td data-l="Video izlenme">${fmt(v.video_views || 0)}</td>
            <td data-l="Kaydetme">${fmt(v.saves || 0)}</td>
            <td data-l="Siteye tıklama">${fmt(v.outbound || 0)}</td>
            <td data-l="Instagram eşi">${v.ig_n ? `#${v.ig_n}` : '—'}</td>
        </tr>`).join('');
    const profUrl = a.username ? `https://www.pinterest.com/${esc(a.username)}/` : '';
    return `<div class="card so-card">
        <div class="card-header"><h4>Pinterest <small>${esc(a.name || '')}${a.username ? ` · ${esc(a.username)}` : ''}</small></h4>
            ${profUrl ? `<a class="btn btn-secondary btn-sm" style="text-decoration:none" href="${profUrl}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> Profil</a>` : ''}</div>
        ${err}
        <div class="so-kpis so-kpis-sm">
            ${tile('Takipçi', nz(a.followers), '')}
            ${tile('Aylık görüntülenme', nz(a.monthly_views), 'Pinterest’in hesap geneli son 30 gün')}
            ${tile('Pin gösterimi', fmt(sum(pins, (v) => v.views)), `${fmt(pins.length)} video Pin`)}
            ${tile('Kaydetme · siteye tıklama', `${fmt(sum(pins, (v) => v.saves))} · ${fmt(sum(pins, (v) => v.outbound))}`, 'yüklediğimiz Pin’lerin toplamı')}
        </div>
        ${pins.length ? `<div class="so-tablewrap"><table class="so-reels so-yt">
            <thead><tr><th>Pin</th><th>Gösterim</th><th>Video izlenme</th><th>Kaydetme</th><th>Siteye tıklama</th><th>Instagram eşi</th></tr></thead>
            <tbody>${rows}</tbody></table></div>${moreRows(pins.length)}` : '<div class="so-empty">Henüz canlı Pinterest Pin’i yok (Sandbox’a yüklenenler sayılmaz).</div>'}
        ${how(`Aynı videolar Instagram'la birlikte seçilen Pinterest panosuna video Pin olarak gönderilir; Pin ürün sayfasına (utm_source=pinterest) bağlanır. Gösterim izlenme değildir, “Toplam izlenme”ye eklenmez. Puan ve AI öğrenimi yalnız Instagram'a göre kalır.`)}
    </div>`;
}

// ---------------------------------------------------------------- Mecralar sekmesi

const ROWS_FIRST = 10;
const moreRows = (n, first = ROWS_FIRST, what = 'video') => (n > first ? `<button type="button" class="btn secondary so-morebtn so-showall">${fmt(n - first)} ${what} daha göster</button>` : '');
const PLATS = [
    ['youtube', 'YouTube', 'fa-brands fa-youtube', () => youtubeCard()],
    ['facebook', 'Facebook', 'fa-brands fa-facebook', () => facebookCard()],
    ['tiktok', 'TikTok', 'fa-brands fa-tiktok', () => tiktokCard()],
    ['pinterest', 'Pinterest', 'fa-brands fa-pinterest', () => pinterestCard()]
];
const MECRA_AD = { bs: ['Bluesky', 'fa-solid fa-cloud'], tg: ['Telegram', 'fa-brands fa-telegram'], tm: ['Tumblr', 'fa-brands fa-tumblr'], ms: ['Mastodon', 'fa-brands fa-mastodon'] };
const nz = (v) => (v === null || v === undefined || v < 0 ? '—' : fmt(v));

function d7Of(daily) {
    if (!daily || !daily.length) return null;
    const m = Object.fromEntries(daily.filter((x) => x.views !== undefined).map((x) => [x.d, x.views]));
    const has = lastDays(7).filter((k) => k in m);
    return has.length ? sum(has, (k) => m[k]) : null;
}

// Mecra karşılaştırma satırları (Özet'teki "diğer mecralar" kutusu da kullanır)
function platformRows() {
    const reels = data.reels || [];
    const byDay = dayIndex();
    const acc = data.account || {};
    const rows = [{ k: 'instagram', name: 'Instagram', icon: 'fa-brands fa-instagram', fol: acc.followers_count, posts: acc.media_count,
        views: sum(reels, (r) => (r.m || {}).views), d7: sum(lastDays(7), (k) => (byDay[k] || {}).views), go: 'video' }];
    const add = (k, name, icon, o, f) => {
        if (!o) { rows.push({ k, name, icon, off: true, d7: null, detail: PLATS.some(([pk]) => pk === k) }); return; }
        rows.push(Object.assign({ k, name, icon, err: o.error, detail: PLATS.some(([pk]) => pk === k) }, f(o)));
    };
    add('youtube', 'YouTube', 'fa-brands fa-youtube', data.youtube, (o) => ({ fol: (o.channel || {}).subs, posts: (o.videos || []).length, views: sum(o.videos || [], (v) => v.views), d7: d7Of(o.daily) }));
    add('facebook', 'Facebook', 'fa-brands fa-facebook', data.facebook, (o) => ({ fol: (o.page || {}).followers, posts: (o.videos || []).length, views: sum(o.videos || [], (v) => v.views), d7: d7Of(o.daily) }));
    add('tiktok', 'TikTok', 'fa-brands fa-tiktok', data.tiktok, (o) => ({ fol: (o.account || {}).followers, posts: (o.videos || []).length, views: sum(o.videos || [], (v) => v.views), d7: d7Of(o.daily) }));
    add('pinterest', 'Pinterest', 'fa-brands fa-pinterest', data.pinterest, (o) => ({ fol: (o.account || {}).followers, posts: (o.videos || []).length, views: sum(o.videos || [], (v) => v.views), d7: null, gosterim: true }));
    if (data.threads) add('threads', 'Threads', 'fa-solid fa-at', data.threads, (o) => ({ fol: (o.account || {}).followers, posts: (o.account || {}).posts, views: (o.account || {}).views, d7: d7Of(o.daily) }));
    if (data.x) add('x', 'X', 'fa-brands fa-twitter', data.x, (o) => ({ fol: (o.account || {}).followers, posts: (o.account || {}).posts_total, views: null, d7: null }));
    for (const [k, o] of Object.entries(data.mecra || {})) {
        const [name, icon] = MECRA_AD[k] || [k, 'fa-solid fa-hashtag'];
        add(k, name, icon, o, (x) => ({ fol: (x.account || {}).followers, posts: (x.account || {}).posts_total, views: null, d7: null }));
    }
    return rows;
}

function platformsTab() {
    if (!PLATS.some(([k]) => k === platSel)) platSel = 'youtube';
    const rows = platformRows().map((p) => {
        const attrs = p.detail ? ` data-go="mecra" data-plat="${p.k}" tabindex="0" role="button"` : (p.go ? ` data-go="${p.go}" tabindex="0" role="button"` : '');
        return `<tr class="${p.detail || p.go ? 'so-link' : ''}${p.k === platSel ? ' so-sel' : ''}"${attrs}>
            <td class="so-pname"><i class="${p.icon}"></i><span>${esc(p.name)}${p.off ? '<small>bağlı değil</small>' : ''}${p.err ? `<small class="so-bad" title="${esc(p.err)}"><i class="fa-solid fa-triangle-exclamation"></i> son yenilemede hata</small>` : ''}</span></td>
            <td data-l="Takipçi">${p.off ? '—' : nz(p.fol)}</td>
            <td data-l="Gönderi">${p.off ? '—' : nz(p.posts)}</td>
            <td data-l="${p.gosterim ? 'Gösterim' : 'İzlenme'}">${p.off ? '—' : nz(p.views)}${p.gosterim && !p.off ? ' <small>gösterim</small>' : ''}</td>
            <td data-l="Son 7 gün">${nz(p.d7)}</td>
        </tr>`;
    }).join('');
    const chips = PLATS.map(([k, l, ic]) => `<button type="button" class="so-chip${k === platSel ? ' active' : ''}" data-go="mecra" data-plat="${k}" aria-pressed="${k === platSel}"><i class="${ic}"></i> ${l}</button>`).join('');
    return `<div class="card so-card">
            <div class="card-header"><h4>Mecralar bir bakışta</h4></div>
            <div class="so-tablewrap"><table class="so-tbl so-cmp"><thead><tr><th>Mecra</th><th>Takipçi</th><th>Gönderi</th><th>İzlenme</th><th>Son 7 gün</th></tr></thead><tbody>${rows}</tbody></table></div>
            ${how('İzlenme: o mecraya yüklediğimiz videoların toplamı (Instagram\'da Reels görüntülemesi; Threads\'te hesabın görüntülenmesi). Son 7 gün: Instagram\'da hesabın günlük görüntülemesi, öteki mecralarda her gece kaydedilen toplamların farkı. Pinterest gösterimi izlenme değildir. Ayrıntı için satıra dokun.')}
        </div>
        <div class="so-chips" role="group" aria-label="Mecra ayrıntısı">${chips}</div>
        ${PLATS.find(([k]) => k === platSel)[3]()}`;
}

function drawPlatform() {
    const ids = { youtube: ['so-ch-yt', 'YouTube izlenme'], facebook: ['so-ch-fb', 'Facebook izlenme'], tiktok: ['so-ch-tt', 'TikTok izlenme'] };
    const [id, label] = ids[platSel] || [];
    const h = id && document.getElementById(id);
    if (!h) return;
    const d30 = lastDays(30);
    const dd = Object.fromEntries(((data[platSel] || {}).daily || []).map((x) => [x.d, x.views]));
    colChart(h, d30, d30.map((k) => (k in dd ? dd[k] : null)), label);
}

function bindReels() {
    const sel = document.getElementById('so-reel-sort');
    if (sel) sel.addEventListener('change', () => { reelSort = REEL_SORT[sel.value] ? sel.value : 'yeni'; reelLimit = 10; render(); });
    const more = document.getElementById('so-reel-more');
    if (more) more.addEventListener('click', () => { reelLimit += 20; render(); });
    root().querySelectorAll('.so-row').forEach((tr) => {
        const toggle = () => openDetail(tr.dataset.id, !openRows.has(tr.dataset.id));
        tr.addEventListener('click', (e) => { if (!e.target.closest('a')) toggle(); });
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
}

function openDetail(id, on) {
    const tr = root().querySelector(`.so-row[data-id="${CSS.escape(id)}"]`);
    const det = root().querySelector(`.so-detail[data-for="${CSS.escape(id)}"]`);
    if (!tr || !det) { openRows.delete(id); return; }
    if (on) openRows.add(id); else openRows.delete(id);
    tr.setAttribute('aria-expanded', on);
    tr.classList.toggle('so-open', on);
    det.hidden = !on;
    if (!on) return;
    const r = (data.reels || []).find((x) => x.id === id);
    const box = det.querySelector('.so-det');
    box.innerHTML = detailHtml(r);
    const tl = box.querySelector('.so-tl');
    if (tl) timeline(tl, r);
}

function detailHtml(r) {
    const sc = r.score || { parts: {} };
    const meters = PARTS.filter(([k]) => sc.parts && sc.parts[k] !== undefined).map(([k, label, hint]) =>
        `<div class="so-meter"><span class="so-ml">${label}</span><span class="so-mt-track"><i style="width:${sc.parts[k]}%"></i></span><b>${sc.parts[k]}</b><small>${hint}</small></div>`).join('');
    const diag = (r.diag || []).map((d) => `<li><i class="fa-solid ${DIAG_ICON[d.t] || DIAG_ICON.info}"></i><span>${esc(d.text)}</span></li>`).join('');
    const rl = r.rl;
    const rlMeta = rl && rl.curve ? RL_CURVE[rl.curve] : null;
    const aiHtml = rl && rl.curve
        ? `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px">${rlCurveBadge(rl, true)}</div>
           ${rlMeta ? `<p class="so-fine" style="margin:0 0 8px"><b>Teşhis:</b> ${esc(rlMeta[3])}</p>` : ''}
           ${rl.lesson ? `<div class="so-ai-l"><h6><i class="fa-solid fa-brain"></i> RL Çıkarımı</h6><ul><li>${esc(rl.lesson)}</li></ul></div>` : ''}
           <p class="so-fine">Tek AI (edit.engrare.com RL hafızası) çıktısıdır; admin için ayrı AI çalıştırılmaz.</p>`
        : `<p class="so-fine">${r.inspected ? 'Henüz ortak RL döngüsüne girmedi (günaşırı 00:00\'da güncellenir).' : 'Video henüz incelenmedi.'}</p>`;
    const tl = r.timeline;
    const ev = tl && tl.events && tl.events.length
        ? `<p class="so-evs">${tl.events.slice().sort((a, b) => a.t - b.t).map((e) => `<span><b>${esc(e.label)}</b> ${dec(e.t)} sn</span>`).join('')}</p>` : '';
    const voice = tl && tl.voice && tl.voice.length
        ? `<details class="so-more"><summary>Konuşma metni (${tl.voice.length} satır)</summary><ol>${tl.voice.map((v) => `<li><span>${dec(v.s)}–${dec(v.e)} sn</span> ${esc(v.text)}</li>`).join('')}</ol></details>` : '';
    const m = r.m || {};
    const link = (o, v) => (o && o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">${fmt(v)}</a>` : fmt(v));
    const plats = [
        ['fa-brands fa-instagram', 'Instagram', m.views !== undefined ? link({ url: r.permalink }, m.views) : null],
        ['fa-brands fa-youtube', 'YouTube', r.yt ? link(r.yt, r.yt.views) : null],
        ['fa-brands fa-facebook', 'Facebook', r.fb ? link(r.fb, r.fb.views) : null],
        ['fa-brands fa-tiktok', 'TikTok', r.tt ? link(r.tt, r.tt.views) : null],
        ['fa-brands fa-pinterest', 'Pinterest gösterim', r.pn ? link(r.pn, r.pn.views) : null]
    ].filter((x) => x[2] !== null);
    const platHtml = `<div class="so-plats">${plats.map(([ic, l, v]) => `<span><i class="${ic}"></i><small>${l}</small><b>${v}</b></span>`).join('')}${
        m.inter !== undefined ? `<span><i class="fa-solid fa-heart"></i><small>Etkileşim</small><b>${fmt(m.inter)}</b></span>` : ''}</div>`;
    const job = r.job ? `<span><i class="fa-solid fa-wand-magic-sparkles"></i> AI Stüdyo: ${esc(r.job.title)} v${esc(r.job.version)}</span>` : '<span><i class="fa-solid fa-video"></i> AI Stüdyo dışında hazırlanmış</span>';
    return `<h5>Mecralara göre izlenme</h5>${platHtml}
    <div class="so-det-grid">
        <div>
            <h5>Puan dağılımı</h5>${meters || '<p class="so-fine">Puan için veri yok.</p>'}
            <h5>Rakamların söylediği</h5><ul class="so-diag">${diag || '<li><span>—</span></li>'}</ul>
        </div>
        <div><h5>AI analizi</h5>${aiHtml}</div>
    </div>
    <h5>Zaman çizelgesi</h5>
    ${tl ? `<div class="so-tl-legend"><span><i class="so-sw" style="background:${COL.scene[0]}"></i>sahne / plan</span><span><i class="so-sw" style="background:${COL.voice}"></i>konuşma</span><span><i class="so-mk"></i>ilk 3 sn sınırı</span><span><i class="so-mk so-mk-avg"></i>ortalama izleyicinin ayrıldığı an</span><span><i class="so-sw so-sw-dim"></i>ortalama izleyicinin görmediği kısım</span></div><div class="so-tl"></div>${ev}${voice}` : '<p class="so-fine">Video henüz incelenmedi.</p>'}
    <div class="so-det-foot">${job}${r.permalink ? `<a href="${esc(r.permalink)}" target="_blank" rel="noopener"><i class="fa-brands fa-instagram"></i> Instagram'da aç</a>` : ''}</div>
    ${r.caption ? `<details class="so-more"><summary>Açıklama</summary><p class="so-cap">${esc(r.caption)}</p></details>` : ''}`;
}

/* Video zaman çizelgesi: sahneler (plan yoksa kesmeler), konuşma, 3 sn sınırı, ortalama izleme anı, olaylar */
function timeline(host, r) {
    host.replaceChildren();
    const tl = r.timeline, dur = tl.dur, m = r.m || {};
    const W = Math.max(260, host.clientWidth), H = 96, L = 6, R = 6;
    const x = (t) => L + (Math.max(0, Math.min(dur, t)) / dur) * (W - L - R);
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'so-svg', role: 'img', 'aria-label': `Video zaman çizelgesi, ${dec(dur)} saniye` });
    const tipOn = (el, title, rows) => {
        const f = (e) => showTip(e.clientX, e.clientY, title, rows);
        el.addEventListener('pointermove', f); el.addEventListener('pointerdown', f); el.addEventListener('pointerleave', hideTip);
    };
    const segs = tl.scenes && tl.scenes.length
        ? tl.scenes.map((s) => ({ s: s.s, e: s.e, label: s.label, head: s.head }))
        : [0, ...(tl.cuts || []), dur].slice(0, -1).map((t, i, a) => ({ s: t, e: i + 1 < a.length ? a[i + 1] : dur, label: '', head: '' }));
    const sy = 22, sh = 28;
    segs.forEach((s, i) => {
        const x0 = x(s.s) + (i ? 1 : 0), x1 = x(s.e) - (i < segs.length - 1 ? 1 : 0);
        if (x1 - x0 < 1) return;
        const rect = svgEl('rect', { x: x0, y: sy, width: x1 - x0, height: sh, rx: 4, fill: COL.scene[i % 2] });
        svg.appendChild(rect);
        if (s.label && x1 - x0 > 26) svg.appendChild(svgEl('text', { x: x0 + 6, y: sy + 18, class: 'so-seg' }, s.label));
        tipOn(rect, `${s.label ? s.label + ' · ' : ''}${dec(s.s)}–${dec(s.e)} sn`, s.head ? [{ label: s.head }] : []);
    });
    (tl.voice || []).forEach((v) => {
        const vb = svgEl('rect', { x: x(v.s), y: sy + sh + 6, width: Math.max(2, x(v.e) - x(v.s)), height: 6, rx: 3, fill: COL.voice });
        svg.appendChild(vb);
        const hit = svgEl('rect', { x: x(v.s), y: sy + sh + 2, width: Math.max(8, x(v.e) - x(v.s)), height: 14, fill: 'transparent' });
        svg.appendChild(hit);
        tipOn(hit, `${dec(v.s)}–${dec(v.e)} sn`, [{ label: v.text }]);
    });
    const avg = (m.avg_ms || 0) / 1000;
    if (avg > 0 && avg < dur) {
        const dim = svgEl('rect', { x: x(avg), y: sy - 2, width: x(dur) - x(avg), height: sh + 20, fill: COL.surface, opacity: 0.62 });
        dim.style.pointerEvents = 'none';
        svg.appendChild(dim);
    }
    if (dur > 3) {
        svg.appendChild(svgEl('line', { x1: x(3), x2: x(3), y1: sy - 4, y2: sy + sh + 16, stroke: COL.muted, 'stroke-width': 1 }));
    }
    if (avg > 0) {
        svg.appendChild(svgEl('line', { x1: x(avg), x2: x(avg), y1: sy - 4, y2: sy + sh + 16, stroke: COL.ink, 'stroke-width': 2 }));
    }
    // olaylar: üstte işaret + ad; yakın olaylar tek etikette, sığmayan etiket açıklamaya kalır
    const evs = (tl.events || []).slice().sort((a, b) => a.t - b.t);
    const groups = [];
    for (const e of evs) {
        const g = groups[groups.length - 1];
        if (g && e.t - g.t < 0.6) g.labels.push(e.label); else groups.push({ t: e.t, labels: [e.label] });
    }
    let lastEnd = -Infinity;
    for (const g of groups) {
        const gx = x(g.t), text = g.labels.join(' + ');
        svg.appendChild(svgEl('path', { d: `M${gx - 4},${sy - 9}L${gx + 4},${sy - 9}L${gx},${sy - 3}Z`, fill: COL.ink }));
        const w = text.length * 5.6;
        const tx = Math.max(L, Math.min(W - R - w, gx - w / 2));
        if (tx > lastEnd + 6) { svg.appendChild(svgEl('text', { x: tx, y: sy - 12, class: 'so-ev' }, text)); lastEnd = tx + w; }
        const hit = svgEl('rect', { x: gx - 8, y: 0, width: 16, height: sy, fill: 'transparent' });
        svg.appendChild(hit);
        tipOn(hit, `${dec(g.t)} sn`, g.labels.map((l) => ({ label: l })));
    }
    // eksen: 0, 5, 10... ve süre; 3 sn ve ortalama izleme etiketi
    const ay = H - 6;
    const marks = [];
    for (let t = 0; t < dur - 1.5; t += 5) marks.push([t, `${t}`]);
    marks.push([dur, `${dec(dur)} sn`]);
    for (const [t, label] of marks) svg.appendChild(svgEl('text', { x: x(t), y: ay, 'text-anchor': t === 0 ? 'start' : t >= dur ? 'end' : 'middle', class: 'so-ax' }, label));
    // işaret etiketleri: önce ortalama izleme; "3 sn" ona çarpıyorsa yazılmaz (lejant açıklıyor)
    const placed = [];
    const put = (t, label, cls) => {
        const w = label.length * 5.4, tx = Math.max(L, Math.min(W - R - w, x(t) - w / 2));
        if (placed.some(([a, b]) => tx < b + 6 && tx + w > a - 6)) return;
        placed.push([tx, tx + w]);
        svg.appendChild(svgEl('text', { x: tx, y: ay - 13, class: cls }, label));
    };
    if (avg > 0) put(avg, `ort. izleme ${dec(avg)} sn`, 'so-ax so-ax-strong');
    if (dur > 3) put(3, '3 sn', 'so-ax');
    host.appendChild(svg);
}

// ---------------------------------------------------------------- öğrenimler (Ortak RL Viral Hafıza)

function learningsCard() {
    const rl = data.rl || {};
    const tiers = rl.tiers || {};
    const posts = rl.posteriors || {};
    const prompt = (data.prompt || []).filter((l) => l.trim());
    const hasRl = !!(rl.episodes_total || Object.keys(tiers).length);
    const updatedTs = rl.updated_at || rl.at;
    const head = hasRl
        ? `<small>son RL güncellemesi ${updatedTs ? esc(when(updatedTs)) : '—'} · ${rl.episodes_total || 0} Reels</small>`
        : '<small>henüz yok</small>';

    let body = '<p class="so-fine">Ortak RL hafızası henüz oluşmadı.</p>';
    if (hasRl) {
        const tierOrder = ['>10K', '1K-10K', '<1K'];
        const tierRows = tierOrder.filter((k) => tiers[k]).map((k) => {
            const t = tiers[k];
            const c = t.curves || {};
            const cTags = Object.entries(c).filter(([, n]) => n > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([ck, n]) => {
                    const meta = RL_CURVE[ck];
                    return `<span class="badge ${meta ? meta[0] : 'badge-muted'}" style="margin:1px 3px 1px 0">${esc(meta ? meta[2] : ck)}: ${n}</span>`;
                }).join('');
            return `<tr>
                <td><b>${esc(k)}</b> izlenme</td>
                <td data-l="Video">${fmt(t.count)}</td>
                <td data-l="Ortanca izlenme">${fmt(Math.round(t.median_views || 0))}</td>
                <td data-l="3 sn tutma">${t.median_hold_3s !== undefined ? pct(t.median_hold_3s, 1) : '—'}</td>
                <td data-l="Ort. süre">${t.median_avg_s !== undefined ? sec(t.median_avg_s) : '—'}</td>
                <td data-l="Ort. ödül">${t.mean_reward !== undefined ? `<b>${Number(t.mean_reward).toFixed(2)}</b>` : '—'}</td>
                <td class="so-tags" data-l="Eğri dağılımı">${cTags || '—'}</td>
            </tr>`;
        }).join('');

        const dimCols = Object.entries(RL_DIM_TR).map(([dim, label]) => {
            const arms = Object.entries(posts[dim] || {})
                .map(([arm, v]) => ({ arm, mean: v.mean ?? ((v.alpha || 1) / ((v.alpha || 1) + (v.beta || 1))), n: v.n || 0 }))
                .sort((a, b) => b.mean - a.mean)
                .slice(0, 3);
            const items = arms.map((a) => `<li><span><code>${esc(a.arm)}</code></span><small>R=${a.mean.toFixed(2)} · n=${a.n}</small></li>`).join('');
            return `<div class="so-lc"><h5><i class="fa-solid fa-sliders"></i> ${label}</h5>${items ? `<ul>${items}</ul>` : '<p class="so-fine">—</p>'}</div>`;
        }).join('');

        body = `
            ${rl.summary ? `<p class="so-sum">${esc(rl.summary)}</p>` : ''}
            ${tierRows ? `<div class="so-tablewrap" style="margin-bottom:14px"><table class="so-tbl so-tbl-m">
                <thead><tr><th>Katman</th><th>Video</th><th>Ortanca izlenme</th><th>3 sn tutma</th><th>Ort. süre</th><th>Ort. ödül</th><th>Eğri dağılımı (nerede koptu?)</th></tr></thead>
                <tbody>${tierRows}</tbody>
            </table></div>` : ''}
            <div class="so-learn">${dimCols}</div>`;
    }
    const nextTxt = rl.next_at ? ` · Sonraki otomatik RL öğrenme: ${esc(when(rl.next_at))}` : '';
    return `<div class="card so-card">
        <div class="card-header"><h4>AI öğrenimleri <small>edit.engrare.com AI Stüdyo ile ortak</small></h4>${head}</div>
        ${body}
        ${how(`Admin paneli ayrı AI çalıştırmaz. Ham istatistikler her gece 00:00'da çekilip AI Stüdyo'daki pekiştirmeli öğrenme (RL) motorunu besler (otomatik öğrenme günaşırı 00:00${nextTxt}). Ödül (R) 0–1 arasıdır; seçenek başına en iyi 3 değer gösterilir.`, 'Bu bölüm nedir?')}
        ${prompt.length ? `<details class="so-more"><summary>AI Stüdyo'ya giden RL metni</summary><pre class="so-pre">${esc(prompt.join('\n'))}</pre></details>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- reklam

function adsCard() {
    const ads = data.ads || {};
    const reels = (data.reels || []).filter((r) => r.score && r.score.total !== null && r.score.total !== undefined);
    const now = Date.now() / 1000;
    // en az 1 günlük, 100 kişiye ulaşmış ve puanı 55+ olanlardan en yükseği (zayıf videoya reklam önerilmez)
    const best = reels.filter((r) => now - r.t >= 24 * 3600 && (r.m || {}).reach >= 100 && r.score.total >= 55)
        .sort((a, b) => b.score.total - a.score.total)[0];
    const row = (label, badge, text) => `<div class="so-ad"><div class="so-ad-h"><b>${label}</b>${badge}</div><p>${text}</p></div>`;
    let account;
    if (ads.connected) {
        account = row('Meta reklam hesabı', '<span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> Bağlı</span>',
            ads.accounts && ads.accounts.length ? 'Son 30 günün özeti aşağıda.' : 'İzin var ama bağlı reklam hesabı bulunamadı.');
    } else if (ads.missing === 'ads_read') {
        account = row('Meta reklam hesabı', '<span class="badge badge-muted"><i class="fa-solid fa-circle-minus"></i> Bağlı değil</span>',
            'Reklam başlatınca Facebook uygulamasına <code>ads_read</code> izni ekleyip Instagram bağlantısını yenile (edit.engrare.com › AI Stüdyo › Marka). Harcama, tıklama ve tıklama başı maliyet burada görünür.');
    } else {
        account = row('Meta reklam hesabı', '<span class="badge badge-muted"><i class="fa-solid fa-circle-minus"></i> Bilinmiyor</span>',
            ads.error ? esc(ads.error) : 'Bağlantı Facebook token\'ı ile yapılınca kontrol edilir.');
    }
    const pixel = ads.pixel === true
        ? row('Meta Pixel (engrare.com)', '<span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> Kurulu</span>', 'Reklamdan gelen ziyaret ve satışlar ölçülebilir.')
        : ads.pixel === false
            ? row('Meta Pixel (engrare.com)', '<span class="badge badge-warning"><i class="fa-solid fa-triangle-exclamation"></i> Kurulu değil</span>', 'Reklamın satışa dönüşüp dönüşmediğini ölçmek için gerekir; reklam başlamadan eklenmeli.')
            : row('Meta Pixel (engrare.com)', '<span class="badge badge-muted">Kontrol edilemedi</span>', 'Site okunamadı; bir sonraki yenilemede yeniden bakılır.');
    const goods = best ? (best.diag || []).filter((d) => d.t === 'good').slice(0, 2).map((d) => esc(d.text)).join(' ') : '';
    const cand = best
        ? row('Öne çıkarmaya en uygun video', verdictBadge(best.score),
            `<span class="so-cand">${best.thumb ? `<img src="${esc(best.thumb)}" alt="">` : ''}<span><b>#${best.n}</b> · ${esc(when(best.t))}${goods ? `<br>${goods}` : ''}</span></span>`)
        : row('Öne çıkarmaya en uygun video', '', 'Henüz yok: en az 1 günlük, 100 kişiye ulaşmış ve puanı 55 ya da üstü bir video olunca burada önerilir.');
    let detail = '';
    for (const a of (ads.connected && ads.accounts) || []) {
        const t = a.total || {};
        const cur = a.currency === 'TRY' ? '₺' : `${a.currency || ''} `;
        if (!Number(t.spend) && !Number(t.impressions) && !(a.campaigns || []).length) {
            detail += `<p class="so-fine so-ad-idle"><b>${esc(a.name)}</b>: son 30 günde harcama ve gösterim yok.</p>`;
            continue;
        }
        detail += `<h5>${esc(a.name)} <small>son 30 gün</small></h5>
            <div class="so-kpis so-kpis-sm">
                <div class="so-kpi"><span class="so-kpi-l">Harcama (KDV dahil)</span><span class="so-kpi-v">${cur}${dec(t.spend, 2)}</span></div>
                <div class="so-kpi"><span class="so-kpi-l">Gösterim</span><span class="so-kpi-v">${fmt(t.impressions)}</span></div>
                <div class="so-kpi"><span class="so-kpi-l">Erişim</span><span class="so-kpi-v">${fmt(t.reach)}</span></div>
                <div class="so-kpi"><span class="so-kpi-l">Bağlantı tıklaması</span><span class="so-kpi-v">${fmt(t.inline_link_clicks)}</span></div>
                <div class="so-kpi"><span class="so-kpi-l">Tıklama oranı</span><span class="so-kpi-v">${pct(t.ctr, 2)}</span></div>
                <div class="so-kpi"><span class="so-kpi-l">Tıklama başı</span><span class="so-kpi-v">${cur}${dec(t.cpc, 2)}</span></div>
            </div>
            ${(a.campaigns || []).length ? `<div class="so-tablewrap"><table class="so-tbl so-tbl-m"><thead><tr><th>Kampanya</th><th>Harcama</th><th>Gösterim</th><th>Tıklama</th><th>Tıklama oranı</th><th>Tıklama başı</th></tr></thead><tbody>${
                a.campaigns.map((c) => `<tr><td>${esc(c.name)}</td><td data-l="Harcama">${cur}${dec(c.spend, 2)}</td><td data-l="Gösterim">${fmt(c.impressions)}</td><td data-l="Tıklama">${fmt(c.clicks)}</td><td data-l="Tıklama oranı">${pct(c.ctr, 2)}</td><td data-l="Tıklama başı">${cur}${dec(c.cpc, 2)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="so-fine">Son 30 günde kampanya yok.</p>'}`;
    }
    return `<div class="card so-card">
        <div class="card-header"><h4>Reklam</h4>${ads.at ? `<small>kontrol ${esc(when(ads.at))}</small>` : ''}</div>
        <div class="so-ads">${account}${pixel}${cand}</div>
        ${detail}
    </div>`;
}
