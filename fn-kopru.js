/* Sunucu öncelikli fonksiyon çağrısı: Cloud Functions'ın aynı kodu kendi sunucumuzda da çalışır (backend/sunucu/,
   edit-api.engrare.com/api/fn/). Çağrı önce oraya gider; anlık kopmada (telefonun ağ değiştirmesi, konteyner/tünel yeniden
   başlaması) sunucu birkaç kez yeniden denenir; yine ulaşılamazsa aynı istek Firebase'e (yedek) yollanır. Sunucu sağlık
   ucuna da cevap vermiyorsa kısa süre doğrudan Firebase kullanılır, arka planda yoklanır ve düzelince hemen sunucuya dönülür.
   Firebase SDK'nın httpsCallable'ı ile aynı biçimde döner ({data}; hata: code 'functions/<kod>', message, details).

   Yan etkili çağrılara (TEK_SEFER) rastgele `_istek` kimliği eklenir: istek sunucuya ulaşıp cevap dönmeden bağlantı
   koparsa Firebase aynı kimliği görür, işlemi ikinci kez yapmaz, sunucunun sonucunu döner (backend/functions/fn-sarmal.js).
   Sonucu gizli bilgi taşıyan çağrılar (verifyMfaCode: cihaz belirteci) bu listeye KONMAZ (sonuç RTDB'ye yazılıyor). */
const KOK = 'https://edit-api.engrare.com/api/fn/';
const KAPALI_ANAHTAR = 'engrare_fn_yedek';      // localStorage: bu zamana kadar doğrudan Firebase (ana site, panel, ödeme ortak)
const KAPALI_MS = 60 * 1000;                     // yoklama başarısız oldukça uzar (kapaliYokla)
const YENIDEN = [300, 1200, 2000];               // ağ hatasında sunucuyu yeniden deneme aralıkları (konteynerin yeniden başlaması ~2 sn)
const VARSAYILAN_SURE = 70 * 1000;               // Firebase SDK'nın varsayılanı
const SURE = { kargoLabels: 130000, refundIyzicoPayment: 100000, socialApi: 130000, socialRefresh: 130000, getAllOrders: 90000 };

const TEK_SEFER = new Set([
    'createOrder', 'createIyzicoPayment', 'refundIyzicoPayment',
    'kargoCreate', 'kargoQuick', 'kargoReturn', 'kargoCancel', 'kargoSetAddress',
    'notifyOrderStatus', 'updateOrderDetails', 'sendReviewRequest', 'sendCartReminder', 'sendPasswordReset', 'sendMfaCode',
    'submitReview', 'submitPublicReview', 'deleteReview', 'deleteReviewByAdmin', 'editReviewByAdmin',
    'deleteUserByAdmin', 'deleteUserOrdersByAdmin',
    'addMfaEmail', 'removeMfaEmail', 'revokeMfaDevice', 'revokeAllMfaDevices',
    'socialApi', 'gorselTalep', 'portreKutu', 'portreBaskiHazirla', 'portreRenklendir', 'bambuLogin', 'bambuVerify', 'bambuLogout'
]);

let kapaliBitis = 0;
function sunucuKapali() {
    if (Date.now() < kapaliBitis) return true;
    try { kapaliBitis = Number(localStorage.getItem(KAPALI_ANAHTAR)) || 0; } catch { }
    return Date.now() < kapaliBitis;
}
function kapaliIsaretle() {
    kapaliBitis = Date.now() + KAPALI_MS;
    try { localStorage.setItem(KAPALI_ANAHTAR, String(kapaliBitis)); } catch { }
    kapaliYokla();
}
const bekle = (ms) => new Promise(r => setTimeout(r, ms));

async function sunucuAyakta() {
    const kes = new AbortController();
    const zaman = setTimeout(() => kes.abort(), 4000);
    try {
        const c = await fetch(KOK + 'saglik', { cache: 'no-store', signal: kes.signal });
        return c.ok && (await c.json()).ok === true;
    } catch { return false; } finally { clearTimeout(zaman); }
}

// Kapalı işaretliyken arka planda yoklar: düzelince işaret hemen kalkar, sürüyorsa uzar (her çağrı yeniden deneme beklemesin)
let yoklaniyor = false;
async function kapaliYokla() {
    if (yoklaniyor) return;
    yoklaniyor = true;
    try {
        for (let ara = 10000; sunucuKapali(); ara = Math.min(ara * 2, 40000)) {
            await bekle(ara);
            if (await sunucuAyakta()) {
                kapaliBitis = 0;
                try { localStorage.removeItem(KAPALI_ANAHTAR); } catch { }
                return;
            }
            kapaliBitis = Date.now() + KAPALI_MS;
            try { localStorage.setItem(KAPALI_ANAHTAR, String(kapaliBitis)); } catch { }
        }
    } finally { yoklaniyor = false; }
}

// Sayfa kapanırken/yenilenirken yarıda kesilen istek sunucu arızası değildir: Firebase'e yollanmaz, kapalı işaretlenmez
let ayriliyor = false;
if (typeof addEventListener === 'function') {
    addEventListener('pagehide', () => { ayriliyor = true; });
    addEventListener('pageshow', () => { ayriliyor = false; });
}

function istekKimligi() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

// Callable protokolünün sayı kodlaması (firebase SDK decode ile aynı)
const LONG = 'type.googleapis.com/google.protobuf.Int64Value', ULONG = 'type.googleapis.com/google.protobuf.UInt64Value';
function coz(v) {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(coz);
    if (v['@type'] === LONG || v['@type'] === ULONG) return Number(v.value);
    const o = {};
    for (const k of Object.keys(v)) o[k] = coz(v[k]);
    return o;
}

function hataYap(err) {
    const kod = String(err.status || 'INTERNAL').toLowerCase().replace(/_/g, '-');
    const e = new Error(err.message || kod);
    e.name = 'FirebaseError';
    e.code = 'functions/' + kod;
    if (err.details !== undefined) e.details = err.details;
    return e;
}

/* fnM: firebase/functions modülü; functions: getFunctions(app, 'europe-west1');
   kullanici(): o anki Firebase kullanıcısı (yoksa null; söz de dönebilir: oturumun yüklenmesini beklemek için); appCheck(): App Check belirteci (yoksa null).
   Dönen fonksiyon httpsCallable(functions, ad) yerine geçer: kopru(ad)(veri). */
export function fnKopru({ fnM, functions, kullanici, appCheck }) {
    return (ad, secenek) => {
        const yedek = fnM.httpsCallable(functions, ad, secenek);
        return async (veri) => {
            let data = veri === undefined ? null : veri;
            if (TEK_SEFER.has(ad) && (data === null || (typeof data === 'object' && !Array.isArray(data)))) data = { ...(data || {}), _istek: istekKimligi() };
            if (sunucuKapali()) { kapaliYokla(); return yedek(data); }

            const basliklar = { 'Content-Type': 'application/json' };
            const sure = (secenek && secenek.timeout) || SURE[ad] || VARSAYILAN_SURE;
            try {
                const u = kullanici && await kullanici();   // oturum yüklenmeden çağrılırsa bekler (yoksa jetonsuz gider, 401 alıp Firebase'e düşerdi)
                if (u) basliklar.Authorization = 'Bearer ' + await u.getIdToken();
            } catch (e) { return yedek(data); }   // jeton alınamadı: sunucunun değil istemcinin/Firebase Auth'un sorunu, kapalı işaretlenmez
            const ac = appCheck ? await appCheck().catch(() => null) : null;
            if (ac) basliklar['X-Firebase-AppCheck'] = ac;

            // Ağ hatası / Cloudflare hata sayfası (CORS'suz: tarayıcı ağ hatası verir) / bizim sunucunun olmayan cevap: aynı istek
            // (aynı `_istek` kimliğiyle, yan etki tekrarlanmaz) yeniden denenir. Süre aşımı yeniden denenmez.
            let cevap, govde;
            for (let deneme = 0; ; deneme++) {
                cevap = govde = null;
                let sureDoldu = false;
                const kes = new AbortController();
                const zaman = setTimeout(() => { sureDoldu = true; kes.abort(); }, sure);
                try {
                    cevap = await fetch(KOK + encodeURIComponent(ad), { method: 'POST', headers: basliklar, body: JSON.stringify({ data }), signal: kes.signal });
                    govde = await cevap.json().catch(() => null);
                } catch (e) {
                    if (ayriliyor) throw e;
                } finally { clearTimeout(zaman); }
                if (govde && (govde.error || (cevap.ok && ('result' in govde || 'data' in govde)))) break;
                if (!sureDoldu && deneme < YENIDEN.length) { await bekle(YENIDEN[deneme]); continue; }
                if (!await sunucuAyakta()) kapaliIsaretle();   // yalnız gerçekten ulaşılamıyorsa; tek çağrının sorunu ötekileri Firebase'e taşımaz
                return yedek(data);
            }
            if (!govde.error) return { data: coz('result' in govde ? govde.result : govde.data) };
            const durum = String(govde.error.status).toUpperCase();
            // Kimlik/App Check reddi işleyici çalışmadan olur: sunucunun kendi sorunu (sertifika alınamadı, saat) müşteriye yansımasın.
            // Sunucu içinde beklenmedik hata: yan etkisiz çağrıda Firebase'de yeniden dene (sunucu ayarı bozulsa da panel/site çalışsın)
            if (durum === 'UNAUTHENTICATED' || (durum === 'INTERNAL' && !TEK_SEFER.has(ad))) return yedek(data);
            throw hataYap(govde.error);
        };
    };
}
