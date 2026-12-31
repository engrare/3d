/* Sipariş kaynağı: ziyaretçi siteye hangi bağlantıyla geldi (reklam/Instagram/Google...). Yalnızca oturum süresince
   (sessionStorage) ve yalnızca kısa etiket olarak tutulur; sipariş verilirse siparişe yazılır, yoksa sekmeyle birlikte silinir.
   Ana site ve ödeme sayfası ortak kullanır. */

const KEY = 'engrare_kaynak';
const clean = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9ğüşıöç _.\-]/gi, '').slice(0, 48);

/* Yönlendiren siteden mecra (olcum.js KANAL ile aynı liste ve sıra; yeni mecra eklenince ikisi + panel SOURCE_NAMES/SITE_SRC + edit sunucusu SOURCES).
   utm'li gelişte (index.html'in ?yt/?tt... kısa bağlantıları dahil) kaynak utm_source'un kendisidir. */
const KANAL = [
    ['instagram', /(^|\.)instagram\.com$/], ['facebook', /(^|\.)facebook\.com$|(^|\.)fb\.(com|me)$/], ['google', /(^|\.)google\./],
    ['youtube', /(^|\.)youtube\.com$|^youtu\.be$/], ['tiktok', /(^|\.)tiktok\.com$/], ['threads', /(^|\.)threads\.(net|com)$/],
    ['x', /(^|\.)(x|twitter)\.com$|^t\.co$/], ['pinterest', /(^|\.)pinterest\.[a-z.]+$|^pin\.it$/], ['linkedin', /(^|\.)linkedin\.com$|^lnkd\.in$/],
    ['bluesky', /(^|\.)bsky\.(app|social)$/], ['telegram', /^t\.me$|(^|\.)telegram\.(org|me)$/], ['tumblr', /(^|\.)tumblr\.com$/],
    ['mastodon', /(^|\.)mastodon\.[a-z.]+$/], ['discord', /(^|\.)discord(app)?\.(com|gg)$/], ['whatsapp', /(^|\.)whatsapp\.com$|^wa\.me$/]
];

/* Adresteki utm_* ya da yönlendiren siteden kaynağı belirleyip saklar (oturumda ilk kaynak kalır; yeni utm_* onu ezer) */
export function captureSource() {
    try {
        const qs = new URLSearchParams(window.__girisUtm || location.search);   // __girisUtm: index.html ?yt/?tt... kısa bağlantısını adresten silip burada bırakır
        const utm = { s: clean(qs.get('utm_source')), m: clean(qs.get('utm_medium')), c: clean(qs.get('utm_campaign')), t: clean(qs.get('utm_content')) };
        const has = utm.s || utm.m || utm.c || utm.t;
        if (!has && sessionStorage.getItem(KEY)) return;
        let src = utm;
        if (!has) {
            let host = '';
            try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* geçersiz */ }
            // /urun/<ad>/ paylaşım sayfasından yönlenen: asıl yönlendiren orada sessionStorage'a bırakılır ('-' = yok); yoksa site içi sanılırdı
            try { if (host === location.hostname && /^\/urun\//.test(new URL(document.referrer).pathname)) { const gr = sessionStorage.getItem('engrare_ref'); host = gr && gr !== '-' ? gr : ''; } } catch (e) { /* geçersiz */ }
            if (host && host === location.hostname) return;   // site içi geçiş: kaynak değişmez
            const kanal = KANAL.find(([, re]) => re.test(host));
            const g = kanal ? kanal[0] : host ? 'diger' : 'direkt';
            src = { s: g, m: g === 'direkt' ? '' : 'referans', c: '', t: '' };
        }
        sessionStorage.setItem(KEY, JSON.stringify(src));
    } catch (e) { /* depolama kapalı */ }
}

/* İlk geliş kaynağı (olcum.js yazar; yalnız çerez onayı verilmişse): { s: kaynak, c: kampanya, g: 'YYYY-AA-GG' } ya da null.
   Siparişe `i/ic/ig` olarak eklenir: müşteri ilk kez Instagram'dan gelip birkaç gün sonra doğrudan girerek alsa da ilk kaynak bilinir. */
export function readFirstSource() {
    try {
        if (localStorage.getItem('engrare_cerez') !== '1') return null;
        const v = JSON.parse(localStorage.getItem('engrare_ilk_kaynak') || 'null');
        return v && typeof v.s === 'string' && v.s ? { s: clean(v.s), c: clean(v.c), g: /^\d{4}-\d{2}-\d{2}$/.test(v.g) ? v.g : '' } : null;
    } catch (e) { return null; }
}

/* Siparişe eklenecek kaynak (yoksa null) */
export function readSource() {
    try {
        const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        return v && (v.s || v.m || v.c || v.t) ? v : null;
    } catch (e) { return null; }
}
