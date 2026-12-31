import { paintPreview, clearPreview, preloadPreview, knownAspect, previewOf, SOCIAL_BASE, socialUrl, placeSocialOverlays, customObjFor, itemSocialState, logoLayerStyle, isRasterLogo, isJpegLogo } from './preview-engine.js?v=111';
import { COLOR_COMBINATIONS, products, applyProductOverrides, cacheOverrides, markOverridesReady, overridesReady, boyBul, boyFiyat } from './products.js?v=39';
import { shipEstimate } from './delivery.js?v=1';
import { captureSource, readSource } from './kaynak.js?v=6';
import { URUN_SEO, seoTagsHtml, seoFaqHtml, seoFaqLd, urunSayfaYolu, gercekBaskilarHtml, URUN_REHBERLER } from './urun-seo.js?v=22';
captureSource();

// Arka plana basıp pencerenin içinde (ör. yazı seçerken) sürükleyip dışarıda bırakmak pencereyi
// kapatmasın: arka plan tıklaması yalnızca basma da arka planda başladıysa geçerlidir.
(() => {
    let downOn = null;
    window.addEventListener('pointerdown', (e) => { downOn = e.target; }, true);
    window.addEventListener('click', (e) => {
        if (e.target.classList && e.target.classList.contains('modal-overlay') && downOn !== e.target) e.stopImmediatePropagation();
    }, true);
})();

// --- FIREBASE CONFIG ---
const firebaseConfig = {
    apiKey: "AIzaSyBM7oB0EkTjGJiOHdo67ByXA6qxVcvPS8Y",
    authDomain: "engrar3d.firebaseapp.com",
    databaseURL: "https://engrar3d-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "engrar3d",
    storageBucket: "engrar3d.firebasestorage.app",
    messagingSenderId: "68298863793",
    appId: "1:68298863793:web:ba7ec7ded3424b4c779e90",
    measurementId: "G-NLSV32JMM2"
};

/* --------------------------------------------------------------------------
   FIREBASE: TEMBEL (LAZY) YUKLEME
   Onceden 4 Firebase SDK modulu (~400 KB) statik import ediliyordu; bu yuzden
   urunler ekrana basilmadan once tamaminin inip ayrisitirilmasi gerekiyordu.
   Artik SDK arka planda, ilk cizimden SONRA yukleniyor. Firebase'e ihtiyac
   duyan her isleyici basinda `await fbReady()` cagiriyor.
   -------------------------------------------------------------------------- */
let auth, db, storage;
let createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
    onAuthStateChanged, updateProfile, signInAnonymously, confirmPasswordReset;
let ref, set, onValue, remove, get;
let storageRef, uploadBytes, getDownloadURL, deleteObject;

let _fbPromise = null;
function fbReady() {
    if (!_fbPromise) {
        _fbPromise = Promise.all([
            import("firebase/app"),
            import("firebase/auth"),
            import("firebase/database")
        ]).then(([appM, authM, dbM]) => {
            ({ createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
               onAuthStateChanged, updateProfile, signInAnonymously, confirmPasswordReset } = authM);
            ({ ref, set, onValue, remove, get } = dbM);
            const app = appM.initializeApp(firebaseConfig);
            fbApp   = app;
            /* getAuth() açılışta Google'ın giriş çerçevesini (apis.google.com + auth iframe, ~100 KB) da indirir;
               yalnızca açılır pencere/yönlendirme girişi için gerekir. Site e-posta/anonim giriş kullanır: yönlendirici verilmez. */
            auth    = authM.initializeAuth(app, { persistence: [authM.indexedDBLocalPersistence, authM.browserLocalPersistence, authM.browserSessionPersistence] });
            auth.languageCode = 'tr'; // şifre sıfırlama e-postaları Türkçe gitsin
            db      = dbM.getDatabase(app);
        });
    }
    return _fbPromise;
}

/* Storage yalnızca logo yüklerken/silerken gerekir: ilk açılışta indirilmez, ilk kullanımda yüklenir */
let _stPromise = null;
function storageReady() {
    return _stPromise ||= Promise.all([fbReady(), import("firebase/storage")]).then(([, stM]) => {
        storageRef     = stM.ref;
        uploadBytes    = stM.uploadBytes;
        getDownloadURL = stM.getDownloadURL;
        deleteObject   = stM.deleteObject;
        storage        = stM.getStorage(fbApp);
    });
}

/* App Check (reCAPTCHA Enterprise): Storage ve sunucu fonksiyonlarına gelen istekler
   bu siteden geldiğini kanıtlar (bot koruması). Logo yükleme ve sipariş sorgulama bunu bekler. */
const APPCHECK_SITE_KEY = "6LdZF8wtAAAAAGjU6iUcHZyLuErVbN4N7KK6vPx9";
let fbApp, _acPromise = null, _appCheck = null, _acM = null;
function appCheckReady() {
    return _acPromise ||= fbReady()
        .then(() => import("firebase/app-check"))
        .then(acM => {
            _acM = acM;
            _appCheck = acM.initializeAppCheck(fbApp, { provider: new acM.ReCaptchaEnterpriseProvider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
        });
}

/* Fonksiyonlar önce kendi sunucumuzdan (edit-api.engrare.com/api/fn/), ulaşılamazsa Firebase'den çağrılır (fn-kopru.js) */
let _kopru = null;
async function callFunction(name, data) {
    await appCheckReady();
    if (!_kopru) {
        const [fnM, { fnKopru }] = await Promise.all([import("firebase/functions"), import("./fn-kopru.js?v=5")]);
        _kopru = fnKopru({
            fnM, functions: fnM.getFunctions(fbApp, 'europe-west1'),
            kullanici: async () => { if (auth && auth.authStateReady) await auth.authStateReady(); return auth && auth.currentUser; },
            appCheck: async () => (await _acM.getToken(_appCheck)).token
        });
    }
    return _kopru(name)(data);
}

/* Oturum kalıcı depodan geri yüklenene kadar bekler. SDK yeni indiğinde
   auth.currentUser henüz null olabilir; bu durumda giriş yapmış kullanıcı
   misafir sanılıyor, hatta anonim oturumla eziliyordu. */
async function authReady() {
    await fbReady();
    return new Promise((resolve) => {
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            unsubscribe();
            resolve(user);
        });
    });
}

/* Üretim geçmişi (büst ve figür sayfalarında): aynı tarayıcıdan (tarayıcı kimliği) üretilenler, giriş yapmış üyede ayrıca hesaba kaydedilenler (users/<uid>/portre).
   Durum/silinme zamanı sunucudan gelir. İki ürünün listesi ayrıdır (büst: #busts-list, figür: #figurs-list). */
let gecmisZincir = Promise.resolve();
function bustGecmisiYukle() {   // art arda çağrılar sıraya girer: aynı listeye iki kez kart basılmasın
    gecmisZincir = gecmisZincir.then(gecmisYukleIc, gecmisYukleIc);
    return gecmisZincir;
}
async function gecmisYukleIc() {
    const kutular = [{ k: $('#portre-gecmis'), l: $('#busts-list'), urun: '' }, { k: $('#figur-gecmis'), l: $('#figurs-list'), urun: 'figur' }];
    // İki aşama (2026-11-29): sunucunun bu tarayıcı için bildiği işler gelir gelmez çizilir; hesap kaydı (Firebase SDK + RTDB bağlantısı, ilk açılışta
    // 1-3 sn) aynı anda okunur ve yeni iş eklediyse liste bir kez daha çizilir. Eskiden liste ikisini sırayla bekliyordu.
    const hesap = (async () => {
        try {
            await fbReady(); await auth.authStateReady();
            const u = auth.currentUser;
            return u && !u.isAnonymous ? ((await get(ref(db, `users/${u.uid}/portre`))).val() || {}) : {};
        } catch (e) { return {}; }   // hesap kaydı okunamadı: tarayıcıdan bulunanlar yine gösterilir
    })();
    const ciz = (m, kayit, hazir) => Promise.all(kutular.map(async ({ k, l, urun }) => {
        if (!k.length) return;
        if (!Object.keys(kayit).length) return k.prop('hidden', true);
        await m.gecmisCiz(l[0], kayit, urun, hazir);
        const n = l.find('.bust-kart').length;
        k.prop('hidden', !n).find('.gecmis-say').text(n ? `(${n}${l.find('.bust-daha').length ? '+' : ''})` : '');
    }));
    try {
        const m = await portreYukle();
        const hazir = await m.ipGecmis();
        const kayit = {};
        for (const id of Object.keys(hazir)) kayit[id] = hazir[id].olusturma || 0;
        if (Object.keys(kayit).length) await ciz(m, kayit, hazir);
        const ek = await hesap;
        const yeni = Object.keys(ek).some(id => !(id in kayit));
        Object.assign(kayit, ek);
        if (yeni || !Object.keys(kayit).length) await ciz(m, kayit, hazir);
    } catch (e) { kutular.forEach(({ k }) => k.prop('hidden', true)); }
}
window.portreIsSilSor = async (id, kart) => {
    if (!await confirmDialog('Üretimi sil', 'Bu üretim ve yüklediğiniz fotoğraf/görsel kalıcı olarak silinir. Emin misiniz?', 'Evet, sil')) return;
    try {
        if (!portreModul) await portreYukle();
        await portreModul.portreIsSil(id);
        if (figurModul) figurModul.figurIsSilindi(id);
        $(kart).remove();
        showToast('Üretim silindi.');
        bustGecmisiYukle();
    } catch (e) { showToast(e && e.sunucu ? e.message : 'Üretim şu an silinemedi. Lütfen tekrar deneyin.'); }
};
window.portreIsAc = async (id, kisi, urun) => {
    if (urun === 'figur') {
        const fm = await figurYukle();
        if (!fm.figurIsYukle(id)) return showToast('Devam eden bir üretiminiz var; bitince geçmişten açabilirsiniz.');
        const pf = products.find(x => x.figur); if (pf) openProductDetail(pf.id);
        return;
    }
    if (!portreModul) await portreYukle();
    if (!portreModul.portreIsYukle(id, kisi)) return showToast('Devam eden bir üretiminiz var; bitince geçmişten açabilirsiniz.');
    const pr = products.find(x => x.portre); if (pr) openProductDetail(pr.id);
};

/* Üretimleri hesaba bağlama (büst + figür): giriş yapmamış kişi tarayıcı kimliğiyle tanınır (`tarayici.js`, günde 3 üretim hakkı). Üye olunca/giriş yapılınca
   Cloud Functions `portreUye` o kimliğe hesabı ve e-postayı ekler (eski üretimler hesaba geçer) ve sunucuya üyeyi tanıtan jetonu verir (günlük misafir hakkı kalkar).
   Portre/figürü hiç kullanmamış tarayıcıda (kimlik yok) açılışta hiçbir şey yüklenmez; jeton ilk üretimde alınır. Oturum başına bir kez (çıkışta sıfırlanır). */
let tarayiciSoz = null;
function portreKaynakKur() {
    if (!tarayiciSoz) tarayiciSoz = import('./tarayici.js?v=3').then((m) => {
        m.uyeKaynakKur(async () => {
            await fbReady(); await auth.authStateReady();
            const u = auth.currentUser;
            if (!u || u.isAnonymous) return null;
            return (await callFunction('portreUye', { tarayici: m.tarayiciKimligi() })).data;
        });
        return m;
    });
    return tarayiciSoz;
}
function portreUyeDurumu(uyeMi) {
    try {
        if (!uyeMi) { sessionStorage.removeItem('engrare_portre_bagli'); if (tarayiciSoz) tarayiciSoz.then((m) => m.uyeJetonuSifirla()); return; }
        if (AI_TALEP_MODU || !localStorage.getItem('engrare_tarayici')) return;   // talep modunda yapay zekâ modülleri hiç yüklenmez
        const uid = auth.currentUser && auth.currentUser.uid;
        if (!uid || sessionStorage.getItem('engrare_portre_bagli') === uid) return;
        portreKaynakKur().then((m) => m.uyeJetonu()).then((j) => {
            if (!j) return;
            try { sessionStorage.setItem('engrare_portre_bagli', uid); } catch (e) { /* özel mod */ }
            if (portreModul || figurModul) bustGecmisiYukle();   // hesaba geçen eski üretimler listede görünsün
        });
    } catch (e) { /* bağlama sonra yeniden denenir */ }
}
window.uyeOlGit = () => switchPage('#login-page');

/* ===== Yapay zekâ önizlemesi GEÇİCİ olarak kapalı (2026-12-13, kullanıcı kararı: önizleme kalitesi müşteri kaybettiriyordu) =====
   true: büst (4) ve figür (5) sayfasında yalnız "görsel + WhatsApp numarası" talep formu (talep.js) açılır; tasarımı ekip hazırlar, teklif
   bağlantısı (teklif/ sayfası) WhatsApp'tan gider. portre.js/figur.js/tarayici.js/portre-viewer.js bu modda HİÇ indirilmez (site yavaşlamaz),
   kodları olduğu gibi durur. Eski akışa dönmek = false yap + myScript.js?v= artır (sunucu tarafında başka bir şey gerekmez).
   Sepette/ödemede önceden tasarlanmış büst/figür kalemleri ve teklif sayfası her iki modda da çalışır. */
const AI_TALEP_MODU = true;
let seciliKisi = 1;
let talepSoz = null;
function talepYukle() {
    if (!talepSoz) talepSoz = import('./talep.js?v=5').then((m) => {
        m.talepKur({
            gonder: (data) => callFunction('gorselTalep', { ...data, kaynak: readSource() || null }),
            waLink: (metin) => `https://wa.me/${WHATSAPP_NO}?text=${encodeURIComponent(metin)}`,
            fiyatMetni: (p) => !overridesReady ? '' : p.boylar ? p.boylar.map(b => `${b.cm} cm ${fmtTL0(boyFiyat(p, b.cm))}`).join(' · ') : fmtTL0(p.price),
            kisiDegisti: (kisi) => {
                seciliKisi = kisi === 2 ? 2 : 1;
                if (currentProduct && currentProduct.portre) setTopPrice(fiyatGorunumu(currentProduct));
            },
            olay: (ad) => window.olcumOlay && olcumOlay(ad)
        });
        return m;
    }).catch((e) => { talepSoz = null; throw e; });
    return talepSoz;
}
/* Ürün sayfası açılınca/geri dönülünce büst-figür paneli: talep modunda talep formu, değilse eski yapay zekâ akışı */
function aiPanelAc(p) {
    if (AI_TALEP_MODU) {
        if (p && (p.portre || p.figur)) talepYukle().then(m => { if (currentProduct === p) m.talepAc(p); }).catch(() => {});
        else if (talepSoz) talepSoz.then(m => m.talepKapat()).catch(() => {});
        return;
    }
    if (p && p.portre) portreYukle().then(m => { if (currentProduct === p) Promise.resolve(m.portreAc()).finally(akisGuncelle); bustGecmisiYukle(); }).catch(() => {});
    else if (portreModul) portreModul.portreKapat();
    if (p && p.figur) figurYukle().then(m => { if (currentProduct === p) Promise.resolve(m.figurAc()).finally(akisGuncelle); bustGecmisiYukle(); }).catch(() => {});
    else if (figurModul) figurModul.figurKapat();
}

/* Fotoğraftan 3B büst paneli (portre.js, ürün 4): yalnızca bu ürün açılınca yüklenir. Firebase kullanmaz (GPU sunucusuyla doğrudan konuşur);
   köprü yalnızca seçili baskı rengini verir. */
let portreModul = null, portreSoz = null;
function portreYukle() {
    // Eşzamanlı çağrılar (ürün açılışı, sayfa gösterimi) aynı sözü paylaşır: yoksa modül iki kez kurulur, düğmeye iki dinleyici eklenir ve tek basışta iki iş açılır
    portreKaynakKur();
    if (!portreSoz) {
        portreSoz = import('./portre.js?v=48').then((m) => {
            m.portreKur({
                renk: () => $('#custom-obj-color').val() || '#EDE8DF',
                // giriş yapmış üyenin hesabına kaydet (başka cihazdan da görsün); misafirde kaydedilmez
                kaydet: async (id, t) => { try { await fbReady(); const u = auth.currentUser; if (u && !u.isAnonymous) await set(ref(db, `users/${u.uid}/portre/${id}`), Number(t) || Date.now()); } catch (e) { /* geçmişe yazılamadı: büst yine kullanılır */ } },
                unut: async (id) => { try { const u = auth.currentUser; if (u) await remove(ref(db, `users/${u.uid}/portre/${id}`)); } catch (e) { /* önemsiz */ } }
            });
            window.portreDegisti = () => { bustGecmisiYukle(); akisGuncelle(); };
            window.portreGit = () => { const pr = products.find(x => x.portre); if (pr) openProductDetail(pr.id); };
            portreModul = m;
            return m;
        }).catch((e) => { portreSoz = null; throw e; });
    }
    return portreSoz;
}

/* Yapay zekâ ile renkli 3D figür paneli (figur.js, ürün 5): yalnızca bu ürün açılınca yüklenir; portre sunucusuyla doğrudan konuşur (Firebase yok) */
let figurModul = null, figurSoz = null;
function figurYukle() {
    if (!figurSoz) {
        portreKaynakKur(); figurSoz = import('./figur.js?v=30').then((m) => { m.figurKur(); window.figurDegisti = () => { bustGecmisiYukle(); akisGuncelle(); }; figurModul = m; return m; }).catch((e) => { figurSoz = null; throw e; });
    }
    return figurSoz;
}

/* --- XSS KORUMASI ---
   Kullanıcının girdiği metinler (sepet, sipariş, adres) HTML'e yazılmadan önce
   kaçışlanır; stil içine giren renk ve adresler ayrıca doğrulanır. */
/* Site tasarımına uygun onay penceresi (tarayıcının confirm()'i yerine). true = onaylandı, false = vazgeçildi */
function confirmDialog(title, text, okLabel = 'Evet') {
    return new Promise(resolve => {
        const $m = $(`
            <div class="modal-overlay confirm-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
                <div class="modal-content confirm-box">
                    <h3>${escapeHtml(title)}</h3>
                    <p>${escapeHtml(text)}</p>
                    <div class="confirm-actions">
                        <button type="button" class="btn-sm" data-act="cancel">Vazgeç</button>
                        <button type="button" class="btn-sm confirm-danger" data-act="ok">${escapeHtml(okLabel)}</button>
                    </div>
                </div>
            </div>`).appendTo('body');
        const done = ok => {
            $(document).off('keydown.confirmDlg');
            $m.removeClass('open');
            setTimeout(() => $m.remove(), 300);
            resolve(ok);
        };
        $m.on('click', e => { if (e.target === $m[0]) done(false); });
        $m.find('[data-act]').on('click', function () { done($(this).data('act') === 'ok'); });
        $(document).on('keydown.confirmDlg', e => { if (e.key === 'Escape') done(false); });
        requestAnimationFrame(() => { $m.addClass('open'); $m.find('[data-act="cancel"]').trigger('focus'); });
    });
}

/* Para gösterimi: Türkçe biçim (₺1.234,50); ödeme sayfasıyla aynı. Yalnızca gösterim, tahsilat sunucuda hesaplanır */
function fmtTL(v) {
    return (Number(v) || 0).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
}
/* Kısa tam sayı gösterimi (₺1.899): boy düğmeleri ve kısa cevaplar için (fiyatlar zaten tam sayı) */
function fmtTL0(v) { return '₺' + Math.round(Number(v) || 0).toLocaleString('tr-TR'); }

/* Fiyat + (varsa) üstü çizili eski fiyat; eski fiyat panelde indirim çarpanıyla girilir (products.js > oldPrice) */
function priceHtml(p) {
    if (!overridesReady) return '₺…';
    if (!p.oldPrice) return fmtTL(p.price);
    return `<span class="price-wrap"><span class="price-now">${fmtTL(p.price)}</span><s class="old-price">${fmtTL(p.oldPrice)}</s></span>`;
}

/* Boy seçenekli üründe (boylar) seçili boyun fiyatı; eski (üstü çizili) fiyat aynı çarpanla. Boysuz üründe ürünün kendisi. */
let seciliBoy = null;   // ürün sayfasında seçili boy (cm); ürün değişince varsayılana döner
let currentBoyUrun = null;
/* Müşteriye özel teklif linkinden (teklif/teklif.js) gelen kalem boy başına özel fiyat taşıyabilir (teklifFiyat = {cm: TL}); yalnız gösterim:
   asıl tutarı sunucu, işin teklif kaydından okur (attachPortre). Yoksa normal boy fiyatı. payment/myScript.js'de aynısı var. */
function kalemBoyFiyat(p, item, cm) {
    const v = item && item.teklifFiyat ? item.teklifFiyat[cm] : null;
    return Number.isInteger(v) && v > 0 && v <= boyFiyat(p, cm) ? v : boyFiyat(p, cm);
}

function fiyatGorunumu(p) {
    if (!p || !p.boylar) return p;
    const b = boyBul(p, seciliBoy);
    return { ...p, price: boyFiyat(p, b.cm), oldPrice: p.oldPrice ? boyFiyat({ ...p, price: p.oldPrice }, b.cm) : 0, taban: p, boy: b.cm };
}

/* Boy referansları: "aklımda boyut yok" diyen müşteri gözünde canlandırsın */
const BOY_ACIKLAMA = {
    8: 'Kredi kartının uzun kenarı kadar · en dengeli boy.',
    10: 'Çay bardağı boyu · kompakt masaüstü ölçüsü.',
    12: 'Orta-büyük raf boyu · ince yüz, saç ve gözlük detayları için önerilen boy.',
    15: 'Telefon boyu · vitrin ve özel hediye için baskı süresi +1-2 iş günü.',
    18: 'Büyük vitrin boyu · en yüksek detay belirginliği, baskı süresi +2-3 iş günü.'
};
/* Ayrı "Fiyat" kutusu kaldırıldı (2026-12-01): birim fiyat "Sepete Ekle · ₺859" olarak düğmenin içinde; boy değişince güncellenir */
function sepetBtnHtml() {
    const p = currentProduct;
    const f = p && overridesReady ? `<span class="btn-fiyat">· ${fmtTL0(fiyatGorunumu(p).price)}</span>` : '';
    return `<i class="fa-solid fa-bag-shopping"></i> Sepete Ekle${f}`;
}
function sepetBtnGuncelle() {
    const $b = $('#add-to-cart');
    if (!$b.hasClass('is-added')) $b.html(sepetBtnHtml());   // "Sepete Eklendi" animasyonu bitince kendisi yazar
    akisKilitYaz();
    if ($('#product-detail-page').hasClass('active')) syncNavPill();   // üstteki "Sepete Ekle · ₺" hapı da seçili boyun fiyatını göstersin
}

/* ===== Ürün sayfası 2. aşama (2026-12-02): yapay zekâ ürünlerinde 3 adımlı akış + galeri kutusu modları =====
   Figür/büst: 1 tarif ya da fotoğraf -> 2 3D önizleme -> 3 boy/renk seçip sipariş. Önizleme hazır değilken satın alma kutusu yerine kilitli
   "3" kartı (boy fiyatları); hazır olunca galeri gizlenir (panelin 3B önizlemesi üste gelir, başlıktaki "Ürün fotoğraflarını gör" açar) ve
   satın alma kutusu "3 Boyunu seç ve sipariş ver" başlığıyla açılır. Adımı modüller verir (figurAdim/portreAdim), değişince window.akisDegisti. */
const akisUrunu = (p) => !AI_TALEP_MODU && !!p && (!!p.figur || !!p.portre);
function akisAdim(p) {
    if (p.figur) return figurModul ? figurModul.figurAdim() : 1;
    if (p.portre) return portreModul ? portreModul.portreAdim() : 1;
    return 0;
}
const olusturmaAlani = () => document.querySelector(currentProduct && currentProduct.figur ? '#figur-panel' : '#portre-panel');
function akisKilitYaz() {
    const p = currentProduct; if (!akisUrunu(p)) return;
    const ad = p.figur ? 'Boy seçin, sipariş verin' : 'Renk seçin, sipariş verin';
    $('#adim3-kilit .adim3-ad').text(ad);
    $('#adim3-baslik .adim3-ad').text(p.figur ? 'Boy seçin ve sipariş verin' : 'Baskı rengini seçin ve sipariş verin');
    $('#adim3-kilit .adim3-metin').text(p.figur ? 'Önizlemeyi beğenirseniz boy seçip sipariş verebilirsiniz. Ücretsiz kargo · Kart veya Havale/EFT.'
        : 'Önizlemeyi beğenirseniz baskı rengini seçip sipariş verebilirsiniz. Ücretsiz kargo · Kart veya Havale/EFT.');
    const fiyatHtml = !overridesReady ? '' : p.boylar
        ? p.boylar.map(b => `<span class="adim3-boy">${b.cm} cm ${fmtTL0(boyFiyat(p, b.cm))}</span>`).join(' · ')
        : `<span class="adim3-boy">Fiyat: ${fmtTL0(p.price)}</span>`;
    $('#adim3-kilit .adim3-fiyat').html(fiyatHtml);
}
function fotoGosterYaz() {
    $('.foto-goster span').text($('#product-detail-page').hasClass('foto-acik') ? 'Ürün fotoğraflarını gizle' : 'Ürün fotoğraflarını gör');
}
function akisGuncelle() {
    const p = currentProduct, $pg = $('#product-detail-page');
    const ai = akisUrunu(p) && $pg.hasClass('active'), n = ai ? akisAdim(p) : 0, hazir = n === 3;
    const once = $pg.hasClass('akis-hazir'), alan = ai ? olusturmaAlani() : null;
    // Galeri gizlenip/açılınca panel yukarı/aşağı kayar: ekrandaki panel yerinde kalsın (izlenen önizleme/üretim ekranı zıplamasın)
    const y0 = alan && alan.offsetParent ? alan.getBoundingClientRect().top : null;
    $pg.toggleClass('akis-ai', ai).toggleClass('akis-hazir', hazir).toggleClass('akis-kilit', ai && !hazir);
    if (!hazir) $pg.removeClass('foto-acik');
    $('.akis-adim').attr('data-adim', n || 1);
    $('.foto-goster').prop('hidden', !hazir);
    fotoGosterYaz();
    $('#adim3-kilit').prop('hidden', !ai || hazir);
    $('#adim3-baslik').prop('hidden', !hazir);
    if (ai) akisKilitYaz();
    if (once !== hazir && y0 !== null && window.scrollY > 0 && y0 < window.innerHeight) {
        const y1 = alan.getBoundingClientRect().top;
        if (Math.abs(y1 - y0) > 1) window.scrollTo(0, window.scrollY + (y1 - y0));
    }
    syncNavPill();
}
window.akisDegisti = () => akisGuncelle();
$(document).on('click', '.foto-goster', function() {
    const $pg = $('#product-detail-page'), ac = !$pg.hasClass('foto-acik');
    $pg.toggleClass('foto-acik', ac); fotoGosterYaz();
    if (ac) requestAnimationFrame(resetCarouselState);   // gizliyken kaydırma konumu sıfırlandı: ilk fotoğraf + oklar
});

/* Galeri kutusu: 'canli' = 2B ürünlerde (numaratör vb.) canlı önizleme fotoğrafların ÜSTÜNDE aynı boyutta açılır (yükseklik değişmez: telefonda klavye
   açıkken ilk harfte sayfa zıplamaz, giriş kutusunun odağı kaybolmaz); ilk yazı/seçimde kendiliğinden, galerideki hapla elle açılır/kapanır.
   Figürde hap "Örnekleri 3D incele"dir (figur.js galeriKur). */
const galeriCanliVar = (p) => !!p && !(p.disableTextInput || p.isCustomText === false);
function galeriHapYaz() {
    const $h = $('#galeri-hap'); if ($h.attr('data-mod') !== 'canli') return;
    $h.prop('hidden', false).html($('#detail-galeri').hasClass('canli') ? '<i class="fa-solid fa-image"></i> Ürün fotoğrafları' : '<i class="fa-solid fa-pen"></i> Canlı önizleme');
}
function galeriSifirla(p) {
    $('#detail-galeri').removeClass('canli ornek3d'); $('#galeri-3d').prop('hidden', true);
    $('#product-detail-page').removeClass('foto-acik');
    const $h = $('#galeri-hap');
    if (galeriCanliVar(p)) { $h.attr('data-mod', 'canli'); galeriHapYaz(); }
    else $h.attr('data-mod', '').prop('hidden', true).empty();
}
function canliAc(ac = true) {
    if (!galeriCanliVar(currentProduct)) return;
    const $g = $('#detail-galeri'); if ($g.hasClass('canli') === ac) return;
    $g.toggleClass('canli', ac); galeriHapYaz();
}
$(document).on('click', '#galeri-hap', function() { if ($(this).attr('data-mod') === 'canli') canliAc(!$('#detail-galeri').hasClass('canli')); });
// numaratörde giriş kutusu çalışma anında type="tel" olur (setupTextInput)
$(document).on('input', '.customization-box input[type="text"], .customization-box input[type="tel"], .customization-box input[type="url"]', () => canliAc());
$(document).on('click', '.customization-box .logo-bubble, .customization-box .social-icon-btn, #custom-object-tabs .custom-object-tab, #color-combinations-container .diagonal-color-btn', () => canliAc());
function renderBoySecim(p) {
    const var_ = !!(p && p.boylar);
    $('#boy-group').prop('hidden', !var_);
    if (!var_) return;
    const sec = boyBul(p, seciliBoy).cm;
    $('#boy-secim').html(p.boylar.map(b => {
        const onerilen = p.portre && b.cm === 12;
        return `<button type="button" role="radio" class="boy-btn${b.cm === sec ? ' active' : ''}${onerilen ? ' onerilen' : ''}" aria-checked="${b.cm === sec}" data-cm="${b.cm}" data-ol="boy-${b.cm}">${onerilen ? '<span class="boy-rozet">Önerilen</span>' : ''}<b>${b.cm} cm</b><small>${overridesReady ? fmtTL0(boyFiyat(p, b.cm)) : '₺…'}</small></button>`;
    }).join(''));
    $('#boy-not').html(`<b>${sec} cm:</b> ${escapeHtml(BOY_ACIKLAMA[sec] || '')}`);
}
function boySecildi(cm) {
    const p = currentProduct;
    if (!p || !p.boylar) return;
    seciliBoy = Number(cm);
    renderBoySecim(p);
    sepetBtnGuncelle();
    setTopPrice(fiyatGorunumu(p));
    waGuncelle(p);
}

/* Ürün sayfası üst fiyatı: büyük güncel fiyat + üstü çizili eski fiyat; yüzde indirim rozeti ayrı (.dpt-off), kargo rozetiyle aynı satırda */
function setTopPrice(p) {
    const $off = $('.dpt-off');
    if (!overridesReady) { $('.detail-price-top').text('₺…'); $off.prop('hidden', true); return; }
    const indirim = p.oldPrice && p.oldPrice > p.price;
    const t = p.taban;   // boy seçenekli ürün: altında boy fiyat şeridi (her boyun kendi üstü çizili eski fiyatı altında)
    const boyEski = (urun, cm) => urun && urun.oldPrice ? boyFiyat({ ...urun, price: urun.oldPrice }, cm) : 0;
    let serit = '';
    if (t && t.boylar && t.boylar.length) {
        const kartlar = t.boylar.map(b => {
            const tercih = t.portre && b.cm === 12;
            const cur = boyFiyat(t, b.cm);
            const old = boyEski(t, b.cm);
            const oldHtml = old > cur ? `<s class="dpt-serit-old">${fmtTL0(old)}</s>` : '';
            const etiket = tercih ? '<em class="dpt-serit-etiket">En çok tercih edilen</em>' : '';
            return `<div class="dpt-serit-kart${tercih ? ' tercih' : ''}"><b>${b.cm} cm</b><span>${fmtTL0(cur)}</span>${oldHtml}${etiket}</div>`;
        }).join('');
        const baslik = '<div class="dpt-serit-baslik">Boyutlara göre fiyatlar</div>';
        const notSatir = t.portre ? '<p class="dpt-serit-not">Boy ve rengi 3D önizlemenizi gördükten sonra seçersiniz.</p>' : '';
        const dortCls = t.boylar.length >= 4 ? ' dort' : '';
        serit = `<div class="dpt-serit">${baslik}<div class="dpt-serit-grid${dortCls}">${kartlar}</div>${notSatir}</div>`;
    }
    if (t && t.portre && t.boylar && t.boylar.length >= 2) {
        const ilk = t.boylar[0];
        const son = t.boylar[t.boylar.length - 1];
        const minNow = boyFiyat(t, ilk.cm);
        const maxNow = boyFiyat(t, son.cm);
        const minOld = boyEski(t, ilk.cm);
        const maxOld = boyEski(t, son.cm);
        const rangeHtml = `<span class="dpt-range">`
            + `<span class="dpt-pair"><span class="dpt-now">${fmtTL0(minNow)}</span>${minOld > minNow ? `<s class="dpt-old">${fmtTL0(minOld)}</s>` : ''}</span>`
            + `<span class="dpt-dash">–</span>`
            + `<span class="dpt-pair"><span class="dpt-now">${fmtTL0(maxNow)}</span>${maxOld > maxNow ? `<s class="dpt-old">${fmtTL0(maxOld)}</s>` : ''}</span>`
            + `</span><span class="dpt-baslayan">(boyut seçimi önizleme ekranında yapılır)</span>`;
        $('.detail-price-top').html(rangeHtml);
        const pct = minOld > minNow ? Math.round((1 - minNow / minOld) * 100) : 0;
        $off.text(`%${pct} indirim`).prop('hidden', pct < 1);
    } else {
        $('.detail-price-top').html(`<span class="dpt-pair"><span class="dpt-now">${fmtTL(p.price)}</span>${indirim ? `<s class="dpt-old">${fmtTL(p.oldPrice)}</s>` : ''}</span>`);
        const pct = indirim ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
        $off.text(`%${pct} indirim`).prop('hidden', pct < 1);
    }
    $('.detail-price-top-wrap > .dpt-aralik, .detail-price-top-wrap > .dpt-serit').remove();
    if (serit) $('.detail-price-top-wrap').append(serit);   // indirim rozetinden sonra kendi satırında (rozet fiyatın yanında kalsın)
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeColor(value, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

/* CSS url(...) ve src içinde güvenle kullanılabilecek adres (tırnak/parantez içermez) */
function safeUrl(value) {
    return (typeof value === 'string' && /^[A-Za-z0-9\-._~:/?#@!$&+,=%;]+$/.test(value)) ? value : '';
}

/* Yüklenebilen logo türleri (MIME -> dosya uzantısı); Storage kuralındaki liste ile aynı olmalı */
// Ürün açılınca seçili gelen hazır logo (Kalp); sunucudaki PRESET_LOGOS ile aynı olmalı
const DEFAULT_LOGO = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIj48cGF0aCBkPSJNNDcuNiAzMDAuNEwyMjguMyA0NjkuMWM3LjUgNyAxNy40IDEwLjkgMjcuNyAxMC45czIwLjItMy45IDI3LjctMTAuOUw0NjQuNCAzMDAuNGMzMC40LTI4LjMgNDcuNi02OCA0Ny42LTEwOS41di01LjhjMC02OS45LTUwLjUtMTI5LjUtMTE5LjQtMTQxQzM0NyAzNi41IDMwMC42IDUxLjQgMjY4IDg0TDI1NiA5NiAyNDQgODRjLTMyLjYtMzIuNi03OS00Ny41LTEyNC42LTM5LjlDNTAuNSA1NS42IDAgMTE1LjIgMCAxODUuMXY1LjhjMCA0MS41IDE3LjIgODEuMiA0Ny42IDEwOS41eiIgZmlsbD0iIzAwMCIvPjwvc3ZnPg==';
const LOGO_TYPES = { 'image/svg+xml': 'svg', 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' };

/* Ürün sayfasındaki canlı logo katmanı: SVG yazı rengine boyanan maske, PNG/WebP/JPEG görselin kendisi */
function applyLogoLayer(src, color) {
    const raster = isRasterLogo(src);
    const mask = raster ? 'none' : `url(${src})`;
    $('.preview-dynamic-logo').attr('data-raster', raster ? '1' : '0').css({
        'mask-image': mask, '-webkit-mask-image': mask,
        'mask-repeat': 'no-repeat', '-webkit-mask-repeat': 'no-repeat',
        'mask-size': 'contain', '-webkit-mask-size': 'contain',
        'mask-position': 'center', '-webkit-mask-position': 'center',
        'background-image': raster ? `url(${src})` : 'none',
        'background-repeat': 'no-repeat', 'background-position': 'center', 'background-size': 'contain',
        'background-color': raster ? 'transparent' : color
    });
}

/* Varsayılan logo content/images/ altına taşınmadan önce kaydedilen sepet ve siparişler eski yolu taşır (sunucu: cleanLogoUrl) */
function logoPath(url) {
    return url === './content/engrare_logo_elegant.svg' ? './content/images/engrare_logo_elegant.svg' : url;
}

/* QR alanları isteğe bağlıdır: sol boşsa sipariş yine alınır (aranıp sorulur), sağ boşsa kaleme hiç girmez.
   Sağ kutu dar olduğundan kısa yazılır (mobilde "(opsiyonel)" kesiliyordu). Alan "kullanıcı adı" dese de otomatik doldurma
   kapalı (autocomplete=off + parola yöneticisi yok sayma öznitelikleri); eskiden bu sözle parola önerisi çıkıyordu, çıkarsa geri al */
const socialPlaceholder = (plat, slot) => slot === 2
    ? (plat === 'web' ? 'Site adresi' : plat === 'whatsapp' ? 'Telefon no' : '@kullanıcı adı')
    : (plat === 'web' ? 'site adresi' : plat === 'whatsapp' ? 'telefon numarası (05xx xxx xx xx)' : '@hesap adı');

/* Sepet / sipariş satırı: QR hedefi uzun link yerine kısa etiket (@kaya, site.com) */
function socialLabel(plat, link) {
    try {
        const u = new URL(link);
        if (plat === 'web') return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '');
        if (plat === 'whatsapp' && u.hostname === 'wa.me') return '+' + u.pathname.replace(/\D/g, '');
        const son = u.pathname.split('/').filter(Boolean).pop();
        return son ? '@' + decodeURIComponent(son).replace(/^@/, '') : u.hostname;
    } catch (e) { return String(link || ''); }
}
/* Seçenek etiketi: kartvizit standında "Stand Tipi", başka ürünlerde "Seçenek" */
const optionLabel = item => item.productId === 3 ? 'Stand Tipi' : 'Seçenek';
function socialChipsHtml(item) {
    const slots = [1, 2].map(i => ({ plat: item[`socialPlatform${i}`], link: item[`socialLink${i}`] || '' }))
        .filter(x => SOCIAL_BASE.hasOwnProperty(x.plat));   // plat sepetten gelir; görsel yoluna yalnızca bilinen ad girer
    // Hiçbir QR bilgisi girilmediyse tek satır yeter ("📷 -" gibi boş görünmesin, sonradan alınacağı açık yazsın)
    const shown = slots.some(x => x.link) ? slots : slots.slice(0, 1);
    const chips = shown.map(({ plat, link }) => link
        ? `<span class="social-chip" title="${escapeHtml(link)}"><img src="./content/social/${plat}.png" alt="${plat}"><span>${escapeHtml(socialLabel(plat, link))}</span></span>`
        : `<span class="social-chip pending"><img src="./content/social/${plat}.png" alt="${plat}"><span>QR: Sonradan iletilecek</span></span>`
    ).join('');
    return chips ? `<div class="social-chips">${chips}</div>` : '';
}

const MAX_QUANTITY = 999;
const BULK_DISCOUNT_MIN_QTY = 3;
const BULK_DISCOUNT_RATE = 0.15;
const BULK_DISCOUNT_VALID_UNTIL = '15 Aralık 2026';

function roundMoney(value) {
    return Math.round(value * 100) / 100;
}

function clampQty(value) {
    const qty = parseInt(value, 10);
    if (isNaN(qty) || qty < 1) return 1;
    return Math.min(qty, MAX_QUANTITY);
}

let cart = [];
let currentProduct = null;

// --- DOM READY ---

$(document).ready(function() {
    // Not: Alt menü tıklamaları aşağıdaki '.bottom-nav-item' işleyicisiyle yönetiliyor.
    // Burada ikinci bir işleyici olması sayfa geçişini iki kez tetikleyip geçmişe
    // (history) çift kayıt ekliyordu.

    $('#upload-logo-trigger').on('click', function() {
        $('#custom-logo-input').click();
    });

    $(document).on('click', '.logo-bubble', function() {
        $('.logo-bubble').css('border-color', 'var(--border)').removeClass('active');
        $(this).css('border-color', 'var(--primary)').addClass('active');

        const src = $(this).attr('data-src');
        if (src) {
            applyLogoLayer(src, $('#custom-text-color').val());
            $('.preview-dynamic-logo').show().attr('data-active-logo', src); // Custom attribute for cart
            // JPEG'de arka plan saydam olmaz: ekip dış kısımları keser
            $('#logo-jpeg-note').toggle(isJpegLogo(src));
        }
    });

    // Mobile Menu Logic
    $('#mobile-menu-toggle').click(function() {
        $('#nav-menu').addClass('open');
        $('#mobile-backdrop').addClass('open');
    });
    
    $('#mobile-menu-close, #mobile-backdrop').click(function() {
        $('#nav-menu').removeClass('open');
        $('#mobile-backdrop').removeClass('open');
    });
    
    $('.nav-menu li').click(function() {
        if ($(window).width() <= 768) {
            $('#nav-menu').removeClass('open');
            $('#mobile-backdrop').removeClass('open');
        }
    });

    loadCart();
    renderProducts();
    loadProductOverrides();

    /* Ürünlerin ilk önizlemeleri ve önizleme yazı tipi sayfa yüklendikten sonra boşta
       hazırlansın; karta dokunulduğu an da (tıklamadan önce) başlasın. Ürün sayfası
       açılınca önizleme beklemeden çizilir. */
    const ilkOnizlemeler = () => products.filter(hasPreview).map(p => previewOf(p));
    const isit = () => {
        prepareSoon(ilkOnizlemeler());
        if (document.fonts && document.fonts.load) document.fonts.load("1em 'AGENCYB'").catch(() => {});
    };
    if (document.readyState === 'complete') isit(); else window.addEventListener('load', isit, { once: true });
    $(document).on('pointerdown mouseenter', '.model-card', function() {
        const p = products.find(x => x.id === Number(this.dataset.id));
        if (p && hasPreview(p)) preloadPreview(previewOf(p));
    });

    // Helper: Slugify for URLs
    window.slugify = function(text) {
        return text.toString().toLowerCase().trim()
            .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
            .replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u')
            .replace(/\s+/g, '-').replace(/[^\w\-]+/g, '').replace(/\-\-+/g, '-');
    };

    // Initial Routing
    const urlParams = new URLSearchParams(window.location.search);
    let initialPage = '#products-page';
    let detailProductId = null;

    if (urlParams.has('detail')) {
        // Ürün yeniden adlandırılınca eski adresler (arama sonucu, paylaşılmış bağlantı) çalışmaya devam etsin
        // (panelde kayıtlı eski ad koddaki adın üzerine yazdığı sürece yeni adres de ürünü bulsun)
        const LEGACY_SLUGS = { 'kisisellestirilmis-qr-kartvizit-standi': 3, 'sosyal-medya-kartvizit-standi': 3, 'yapay-zek-ile-renkli-3d-figur': 5 };
        const slug = urlParams.get('detail');
        const p = products.find(x => slugify(x.name) === slug || x.id.toString() === slug || LEGACY_SLUGS[slug] === x.id);
        if (p) {
            initialPage = '#product-detail-page';
            detailProductId = p.id;
        } else if (!slug) {
            // fallback if someone just visits ?detail without slug
            initialPage = '#product-detail-page';
            detailProductId = products[0]?.id; // Default to first product to prevent empty page
        }
    } else if (urlParams.has('checkout')) {
        initialPage = '#checkout-page';
    } else if (urlParams.has('login')) {
        initialPage = '#login-page';
    } else if (urlParams.has('siparis')) {
        // E-postadaki "sipariş sorgula" bağlantısı: numara hazır doldurulur
        initialPage = '#login-page';
        $('#view-signin').hide();
        $('#view-order-lookup').show();
        $('#lookup-order-id').val(urlParams.get('siparis') || '');
    } else if (urlParams.has('sifre')) {
        // E-postadaki şifre sıfırlama bağlantısı (sendPasswordReset)
        initialPage = '#login-page';
        $('#view-signin').hide();
        $('#view-reset-password').show();
    } else if (urlParams.has('dashboard')) {
        initialPage = '#dashboard-page';
    } else if (urlParams.has('urunler')) {
        // Ödeme ve mevzuat sayfalarındaki "Ürünler" düğmesi: son açılan ürüne (yoksa listeye)
        const p = products.find(x => x.id === sonUrunId);
        if (p) {
            initialPage = '#product-detail-page';
            detailProductId = p.id;
        }
    }

    // Save initial state if it doesn't exist
    if (!window.history.state) {
        // ?urunler yalnızca yönlendirme: adres açılan sayfanınki olsun (yenileyince o sayfa gelsin)
        const p = urlParams.has('urunler') && products.find(x => x.id === detailProductId);
        const url = !urlParams.has('urunler') ? window.location.href
            : window.location.pathname + (p ? '?detail=' + slugify(p.name) : '?products');
        window.history.replaceState({ page: initialPage, productId: detailProductId }, "", url);
    }
    
    if (initialPage === '#product-detail-page' && detailProductId) {
        openProductDetail(detailProductId, false); // Initialize the detail page correctly
    } else {
        switchPage(initialPage, false);
        if (!window.location.hash) {
            const savedY = getPageScroll(initialPage);
            if (savedY > 0) instantScrollTo(savedY);
        }
    }
    initialRoutingDone = true;

    // Tarayıcı Geri/İleri Tuşları İçin Popstate Dinleyicisi
    window.addEventListener('popstate', function(event) {
        if (event.state && event.state.page) {
            if (event.state.page === '#product-detail-page' && event.state.productId) {
                showProductDetail(event.state.productId, false);
            } else {
                if (event.state.page === '#login-page') {
                    if (event.state.lookup) {
                        $('#view-signin, #view-signup, #view-forgot-password, #view-reset-password').hide();
                        $('#view-order-lookup').show();
                    } else {
                        $('#view-order-lookup, #view-signup, #view-forgot-password, #view-reset-password').hide();
                        $('#view-signin').show();
                    }
                }
                switchPage(event.state.page, false);
            }
        } else if (window.location.hash) {
            // Sayfa içi çapa (#detail-seo, #detail-reviews) ana sayfaya atmasın
            return;
        } else {
            switchPage('#products-page', false);
        }
    });

    $(document).on('click', '#faq-tumu', function() { $('#detail-faq').addClass('tumu'); $(this).prop('hidden', true); });

    // Sayfa içi çapa bağlantıları (Sıkça sorulanlar / yorumlar): popstate tetiklemeden yumuşak kaydır
    $(document).on('click', '#detail-faq-link, .detail-rating', function(e) {
        const href = this.getAttribute('href');
        const hedef = href && href.startsWith('#') ? document.querySelector(href) : null;
        if (!hedef) return;
        e.preventDefault();
        hedef.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Sipariş Takibi ekranını doğrudan açma yardımcısı
    window.openOrderLookup = function(prefillOrderId) {
        $('#view-signin, #view-signup, #view-forgot-password, #view-reset-password').hide();
        $('#view-order-lookup').show();
        if (prefillOrderId) $('#lookup-order-id').val(prefillOrderId);
        switchPage('#login-page');
    };

    // Navigasyon — üst menü ve nav-trigger'lar
    $('.nav-menu li, .nav-trigger').click(function(e) {
        e.stopPropagation();
        if (this.id === 'nav-login-btn') {
            $('#view-order-lookup, #view-signup, #view-forgot-password, #view-reset-password').hide();
            $('#view-signin').show();
        }
        const target = $(this).data('target');
        // "Ürünlerimiz" son açılan ürüne döner; logo (mobilde "Ürünlere Dön") hep listeye gider
        if (target === '#products-page' && !$(this).hasClass('brand-logo')) openProductsTab();
        else if (target) switchPage(target);
    });

    $(document).on('click', '.empty-cart-go', () => switchPage('#products-page'));

    // Mobil alt navigasyon — delegated handler (DOM'da script'ten sonra geliyor)
    $(document).on('click', '.bottom-nav-item', function(e) {
        e.stopPropagation();
        if (this.id === 'mobile-nav-login') {
            $('#view-order-lookup, #view-signup, #view-forgot-password, #view-reset-password').hide();
            $('#view-signin').show();
        }
        const target = $(this).data('target');
        if (target === '#products-page') openProductsTab();
        else if (target) switchPage(target);
    });

    // Sepete Ekle
    $('#add-to-cart').click(addToCart);
    $('#reviews-more').click(function() {
        reviewsExpanded = true;
        if (currentProduct) renderDetailExtras(currentProduct);
    });

    // Firebase Auth İzleyici — SDK indikten sonra bağlanır (ilk çizimi bloklamaz)
    fbReady().then(() => onAuthStateChanged(auth, (user) => {
        // Önceki oturumun canlı dinleyicilerini kapat ve ekranda kalan verisini temizle
        stopUserDataListeners();

        const isRegistered = !!user && !user.isAnonymous;
        // Ödeme sayfası formları SDK'yı beklemeden doğru modda açsın diye (payment/myScript.js)
        localStorage.setItem('engrare_uye', isRegistered ? '1' : '0');
        portreUyeDurumu(isRegistered);   // üye olunca/giriş yapılınca portre/figür üretimleri hesaba bağlanır
        syncCart(user ? user.uid : null, !!user && user.isAnonymous);
        if (currentProduct && activePageId === '#product-detail-page') renderDetailExtras(currentProduct);   // "Yorumunuz" / "Yorumunu düzenle" oturuma göre
        if (!isRegistered && activePageId === '#dashboard-page') {
            switchPage('#login-page', false);
        }

        if (user) {
            if (user.isAnonymous) {
                $('#nav-login-btn').css('display', 'flex');
                $('#nav-user-profile').hide();
                // Alt menü: misafir görünümü
                $('#mobile-nav-login').show();
                $('#mobile-nav-profile').hide();
            } else {
                $('#nav-login-btn').hide();
                $('#nav-user-profile').css('display', 'flex');
                $('#dash-user-name').text(user.displayName || "Kullanıcı");
                $('#dash-user-email').text(user.email);
                // Alt menü: giriş yapılmış görünümü
                $('#mobile-nav-login').hide();
                $('#mobile-nav-profile').css('display', 'flex');

                // Realtime Database profilinde tam adın (fullname) doğruluğunu güvenceye al
                if (user.displayName) {
                    get(ref(db, `users/${user.uid}/profile`)).then((snap) => {
                        const prof = snap.val() || {};
                        if (!prof.fullname || prof.fullname !== user.displayName) {
                            set(ref(db, `users/${user.uid}/profile`), {
                                fullname: user.displayName,
                                email: user.email || prof.email,
                                createdAt: prof.createdAt || Date.now()
                            });
                        }
                    }).catch(() => {});
                }
            }
            loadUserOrders(user.uid);
            loadUserAddresses(user.uid);
        } else {
            $('#nav-login-btn').css('display', 'flex');
            $('#nav-user-profile').hide();
            // Alt menü: çıkış yapılmış görünümü
            $('#mobile-nav-login').show();
            $('#mobile-nav-profile').hide();
        }
    }));

    // Çıkış Yap
    $('#action-logout').click(async () => {
        await fbReady();
        switchPage('#products-page');
        signOut(auth).then(() => {
            showToast("Çıkış yapıldı.", "success");
        }).catch(() => showToast("Çıkış yapılamadı.", "error"));
    });

    // Checkout Modal Devam
    $('#btn-checkout-start').click(async function() {
        if(cart.length === 0) return showToast("Sepetiniz boş.", "error");

        // Sepetteki telefon numaraları: boş olabilir (aranıp sorulur), yarım/yanlışsa uyarılır
        for (let i = 0; i < cart.length; i++) {
            const item = cart[i];
            const p = products.find(prod => prod.id === item.productId);
            if (!p) continue;
            const isPhoneProd = Boolean(p.isPhoneNumber || (p.name && p.name.toLowerCase().includes('numaratör')));
            if (!isPhoneProd) continue;
            let cleanDigits = (item.customText || '').replace(/\D/g, '');
            if (cleanDigits.length > 0 && !cleanDigits.startsWith('0')) cleanDigits = '0' + cleanDigits;
            if (cleanDigits.length > 0 && (cleanDigits.length < 11 || !cleanDigits.startsWith('0'))) {
                showToast(`"${p.name}" için lütfen 11 haneli geçerli bir telefon numarası giriniz (Örn: 05XX XXX XX XX).`, "error");
                const $inp = $(`.cart-text-input[data-index="${i}"]`);
                $inp.removeClass('cart-input-error');
                if ($inp[0]) void $inp[0].offsetWidth;
                $inp.addClass('cart-input-error');
                if ($inp[0]) $inp[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        }

        window.olcumOlay && olcumOlay('begin_checkout');
        window.trackEvent && trackEvent('begin_checkout', { currency: 'TRY', value: cart.reduce((t, i) => t + i.price * i.quantity, 0), items: cart.map(gaItem) });
        window.location.href = "./payment/";
    });

    // Modal Kapatma Mantığı (Dışa Tıklama / Tıklayıp Sürükleyip Bırakınca Yanlışlıkla Kapanmama)
    let mousedownTarget = null;
    $(document).on('mousedown', '.modal-overlay', function(e) {
        mousedownTarget = e.target;
    });
    
    $(document).on('mouseup', '.modal-overlay', function(e) {
        // Tıklama dışarıda başladıysa ve dışarıda bittiyse ve overlay ise kapat
        if (mousedownTarget === e.target && $(e.target).hasClass('modal-overlay')) {
            $(e.target).removeClass('open');
            $('body').removeClass('no-scroll');
        }
    });

    $(document).on('click', '.modal-close', function() {
        $(this).closest('.modal-overlay').removeClass('open');
        $('body').removeClass('no-scroll');
    });

    // --- ŞİFRE GÖSTER/GİZLE ---
    $(document).on('click', '.toggle-password', function() {
        $(this).toggleClass("fa-eye fa-eye-slash");
        const input = $(this).siblings("input");
        if (input.attr("type") === "password") {
            input.attr("type", "text");
        } else {
            input.attr("type", "password");
        }
    });

    // --- ÖZEL RENK SEÇİCİ (PLA 10 Renk) ---
    $(document).on('click', '.pla-color-select', function(e) {
        e.stopPropagation();
        const targetId = $(this).data('target');
        $('.pla-options-dropdown').not('#' + targetId).removeClass('open');
        $('#' + targetId).toggleClass('open');
    });

    // Sepet satırındaki renk seçici
    $(document).on('click', '.pla-swatch', function(e) {
        e.stopPropagation();
        const index = $(this).data('cart-index');
        if (index === undefined || !cart[index]) return;
        const c1 = $(this).data('color1') || $(this).data('color');
        cart[index].textColor = c1;
        cart[index].objColor = $(this).data('color2') || c1;
        saveCart();
        renderCart();
    });

    $('#custom-object-input').on('change', function() {
        if (typeof currentProduct !== 'undefined' && currentProduct && currentProduct.isCustomObject) {
            const idx = $(this).val();
            const obj = currentProduct.isCustomObject[idx];
            if (obj) {
                const textColor = $('#custom-text-color').val() || '#FBC02D';
                const objColor = $('#custom-obj-color').val() || '#222222';
                $('.preview-object-color-layer').css('background-color', objColor);
                window.applyFilterToPreview(currentProduct.id, textColor, obj);
            }
        }
    });

    $(document).click(function() {
        $('.pla-options-dropdown').removeClass('open');
    });

    // Panel Sekmeleri
    $('.dash-menu li').click(function() {
        $('.dash-menu li').removeClass('active');
        $(this).addClass('active');
        $('.dash-tab').hide();
        $(`#tab-${$(this).data('tab')}`).fadeIn();
    });

    // Sipariş sorgulama (misafir dahil): sunucu sipariş no + e-posta eşleşirse yarı sansürlü özet döner
    $('#order-lookup-form').on('submit', async function(e) {
        e.preventDefault();
        const $btn = $('#btn-order-lookup'), $out = $('#order-lookup-result');
        const orderId = $('#lookup-order-id').val().trim(), email = $('#lookup-email').val().trim();
        if (!orderId || !email) return;
        $btn.prop('disabled', true).text('Sorgulanıyor...');
        $out.empty();
        try {
            const { data } = await callFunction('lookupOrder', { orderId, email });
            $out.html(orderLookupHtml(data));
        } catch (err) {
            const known = ['functions/not-found', 'functions/invalid-argument', 'functions/resource-exhausted'].includes(err.code);
            $out.html(`<p class="lookup-error">${escapeHtml(known ? err.message : 'Sorgulama şu an yapılamadı. Lütfen biraz sonra tekrar deneyin.')}</p>`);
        } finally {
            $btn.prop('disabled', false).text('Sorgula');
        }
    });

    // Sepetten Silme
    $(document).on('click', '.remove-btn', function() {
        const itemIndex = $(this).data('index');
        const itemToRemove = cart[itemIndex];
        
        // Eğer üründe logo varsa Storage'dan sil
        if (itemToRemove && itemToRemove.logoStoragePath) {
            deleteCartLogo(itemToRemove.logoStoragePath);
        }
        
        cart.splice(itemIndex, 1);
        saveCart();
        renderCart();
    });

    // Sepet İçi Düzenleme (Adet / Yazı - Canlı 2D Güncelleme)
    $(document).on('change', '.cart-qty-input', function() {
        const index = $(this).data('index');
        if (!cart[index]) return;
        cart[index].quantity = clampQty($(this).val());
        saveCart();
        renderCart();
    });

    $(document).on('input', '.cart-text-input', function() {
        const index = $(this).data('index');
        let val = $(this).val();
        if ($(this).attr('data-phone') === '1' && typeof window.formatTurkishPhoneNumber === 'function') {
            val = window.formatTurkishPhoneNumber(val);
            if ($(this).val() !== val) $(this).val(val);
        }
        $(this).removeClass('cart-input-error');
        if (cart[index]) {
            cart[index].customText = val;
            $(`#cart-dynamic-text-${index}`).text(val);
            if (typeof window.fitCartItemText === 'function') {
                window.fitCartItemText(index);
            }
            saveCart();
        }
    });

    $(document).on('change', '.cart-text-input', function() {
        const index = $(this).data('index');
        if (cart[index]) {
            cart[index].customText = $(this).val();
            saveCart();
        }
    });

    // Sepette boy değişimi (boylar tanımlı ürün): fiyat renderCart'ta yeniden hesaplanır
    $(document).on('change', '.cart-boy-select', function() {
        const item = cart[$(this).data('index')];
        const p = item && products.find(x => x.id === item.productId);
        if (item && p && p.boylar) { item.boy = boyBul(p, $(this).val()).cm; item.price = kalemBoyFiyat(p, item, item.boy); saveCart(); renderCart(); }
    });
    $(document).on('click', '.boy-btn', function () { boySecildi($(this).data('cm')); });

    $(document).on('change', '.cart-object-select', function() {
        const index = $(this).data('index');
        const selectedObj = $(this).val();
        if (cart[index]) {
            cart[index].selectedObject = selectedObj;
            saveCart();
            renderCart();
        }
    });

    // Adres alanlarında her kelimenin ilk harfi yazarken büyütülür (Türkçe i -> İ); imleç yerinde kalır
    $(document).on('input', '#addr-title, #addr-fullname, #addr-district, #addr-details', function (e) {
        if (e.originalEvent && e.originalEvent.isComposing) return;
        const v = this.value;
        const s = v.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toLocaleUpperCase('tr-TR'));
        if (s === v || s.length !== v.length) return;
        const p = this.selectionStart, q = this.selectionEnd;
        this.value = s;
        this.setSelectionRange(p, q);
    });

    // Adres İşlemleri
    $('#btn-add-address').click(() => {
        $('#address-modal-title').text('Yeni Adres Ekle');
        $('#addr-id').val('');
        $('#address-form')[0].reset();
        $('#address-modal').addClass('open');
    });

    $('#address-form').submit(async (e) => {
        e.preventDefault();
        await fbReady();
        if (!auth.currentUser) return;
        
        const userId = auth.currentUser.uid;
        const addrId = $('#addr-id').val() || Date.now().toString();

        const fullname = $('#addr-fullname').val().trim();
        const nameParts = fullname.split(/\s+/);
        const details = $('#addr-details').val().trim();
        const phone = $('#addr-phone').val().trim();
        const phoneDigits = phone.replace(/\D/g, '');
        const isPhoneValid = (phoneDigits.length === 11 && phoneDigits.startsWith('05')) || (phoneDigits.length === 10 && phoneDigits.startsWith('5'));
        if (!isPhoneValid) {
            showToast("Lütfen geçerli bir cep telefonu numarası girin (Örn: 05xx xxx xx xx).", "error");
            return;
        }

        // Ödeme sayfası da bu adresi okuyabilsin diye iki formatın alanları birlikte yazılıyor
        const addrData = {
            title: $('#addr-title').val().trim(),
            fullname: fullname,
            name: nameParts[0] || '',
            surname: nameParts.slice(1).join(' '),
            phone: phone,
            city: $('#addr-city').val().trim(),
            district: $('#addr-district').val().trim(),
            details: details,
            address: details
        };

        try {
            await set(ref(db, `users/${userId}/addresses/${addrId}`), addrData);
            showToast("Adres başarıyla kaydedildi.", "success");
            $('#address-modal').removeClass('open');
        } catch (error) {
            showToast("Adres kaydedilirken hata oluştu.", "error");
        }
    });

    $(document).on('click', '.delete-addr-btn', async function() {
        await fbReady();
        if (!auth.currentUser) return;
        if (!await confirmDialog('Adres silinsin mi?', 'Bu adres kayıtlı adreslerinizden kalıcı olarak silinecek.', 'Sil')) return;
        
        const addrId = $(this).data('id');
        try {
            await remove(ref(db, `users/${auth.currentUser.uid}/addresses/${addrId}`));
            showToast("Adres başarıyla silindi.", "success");
        } catch (error) {
            showToast("Adres silinirken hata oluştu.", "error");
        }
    });

    $(document).on('click', '.edit-addr-btn', async function() {
        await fbReady();
        if (!auth.currentUser) return;
        const addrId = $(this).data('id');
        
        const addr = window.userAddresses && window.userAddresses[addrId];
        if (!addr) return;
        
        $('#address-modal-title').text('Adresi Düzenle');
        $('#addr-id').val(addrId);
        $('#addr-title').val(addr.title || '');
        $('#addr-fullname').val(addr.fullname || [addr.name, addr.surname].filter(Boolean).join(' '));
        $('#addr-phone').val(addr.phone || '');
        $('#addr-city').val(addr.city || '');
        $('#addr-district').val(addr.district || '');
        $('#addr-details').val(addr.details || addr.address || '');
        
        $('#address-modal').addClass('open');
    });



    // Detay Sayfası Miktar Artırma/Azaltma ve Manuel Giriş
    $('#quantity-input').on('change', function() {
        $(this).val(clampQty($(this).val()));
    });
    $('#detail-qty-minus').click(function() {
        let val = clampQty($('#quantity-input').val());
        if (val > 1) $('#quantity-input').val(val - 1);
    });
    $('#detail-qty-plus').click(function() {
        let val = clampQty($('#quantity-input').val());
        $('#quantity-input').val(Math.min(val + 1, MAX_QUANTITY));
    });

    // --- GİRİŞ YAP İŞLEMİ ---
    $('#btn-signin').click(async () => {
        const email = $('#signin-email').val().trim();
        const pass  = $('#signin-password').val().trim();

        if (!email || !pass) return showToast("Lütfen e-posta ve şifrenizi girin.", "error");

        const $btn = $('#btn-signin');
        $btn.prop('disabled', true).text('Giriş Yapılıyor...');

        let guestUid = null;
        try {
            await fbReady();
            guestUid = await dropGuestCart();
            await signInWithEmailAndPassword(auth, email, pass);
            showToast("Başarıyla giriş yapıldı.", "success");
            openProductsTab(); // girişten önce bakılan ürün varsa ona dön
            $('#signin-email').val('');
            $('#signin-password').val('');
        } catch (error) {
            restoreGuestCart(guestUid);
            showToast("Giriş Başarısız. Bilgilerinizi kontrol edin.", "error");
        } finally {
            $btn.prop('disabled', false).text('Giriş Yap');
        }
    });

    $('#signin-email, #signin-password').on('keypress', function(e) {
        if (e.which === 13) { e.preventDefault(); $('#btn-signin').click(); }
    });

    // --- ŞİFREMİ UNUTTUM İŞLEMİ ---
    $('#btn-forgot-password').click(async () => {
        const email = $('#forgot-email').val().trim();
        if (!email) return showToast("Lütfen e-posta adresinizi girin.", "error");

        const $btn = $('#btn-forgot-password');
        $btn.prop('disabled', true).text('Gönderiliyor...');

        try {
            await callFunction('sendPasswordReset', { email });
            showToast("Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.", "success");
            $('#forgot-email').val('');
            $('#view-forgot-password').hide();
            $('#view-signin').fadeIn();
        } catch (error) {
            console.error("Şifre sıfırlama hatası:", error);
            const known = ['functions/resource-exhausted', 'functions/invalid-argument'].includes(error.code);
            showToast(known ? error.message : "İşlem başarısız. Lütfen e-posta adresinizi kontrol edin.", "error");
        } finally {
            $btn.prop('disabled', false).text('Bağlantı Gönder');
        }
    });

    $('#forgot-email').on('keypress', function(e) {
        if (e.which === 13) { e.preventDefault(); $('#btn-forgot-password').click(); }
    });

    // --- YENİ ŞİFRE BELİRLEME (?sifre=<kod>) ---
    $('#btn-reset-password').click(async () => {
        const pass = $('#reset-password').val();
        if (pass.length < 6) return showToast("Şifre en az 6 karakter olmalı.", "error");
        if (pass !== $('#reset-password-confirm').val()) return showToast("Şifreler uyuşmuyor.", "error");

        const $btn = $('#btn-reset-password');
        $btn.prop('disabled', true).text('Kaydediliyor...');
        try {
            await fbReady();
            await confirmPasswordReset(auth, new URLSearchParams(location.search).get('sifre') || '', pass);
            history.replaceState({ page: '#login-page' }, '', '/?login');
            $('#reset-password, #reset-password-confirm').val('');
            $('#view-reset-password').hide();
            $('#view-signin').fadeIn();
            showToast("Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz.", "success");
        } catch (error) {
            const expired = ['auth/expired-action-code', 'auth/invalid-action-code'].includes(error.code);
            showToast(expired ? "Bağlantının süresi dolmuş veya kullanılmış. Lütfen yeniden şifre sıfırlama isteyin." : "Şifre güncellenemedi. Lütfen tekrar deneyin.", "error");
        } finally {
            $btn.prop('disabled', false).text('Şifreyi Kaydet');
        }
    });

    $('#reset-password, #reset-password-confirm').on('keypress', function(e) {
        if (e.which === 13) { e.preventDefault(); $('#btn-reset-password').click(); }
    });

    // --- KAYIT OL İŞLEMİ ---
    $('#btn-signup').click(async () => {
        const fullname    = $('#signup-fullname').val().trim();
        const email       = $('#signup-email').val().trim();
        const pass        = $('#signup-password').val().trim();
        const passConfirm = $('#signup-password-confirm').val().trim();
        const isKvkk      = $('#signup-kvkk').is(':checked');

        if (!fullname || !email || !pass || !passConfirm) return showToast("Lütfen tüm alanları doldurun.", "error");
        if (pass !== passConfirm) return showToast("Şifreler uyuşmuyor.", "error");
        if (!isKvkk) return showToast("Lütfen KVKK metnini onaylayın.", "error");

        const $btn = $('#btn-signup');
        $btn.prop('disabled', true).text('Hesap Oluşturuluyor...');

        let guestUid = null;
        try {
            await fbReady();
            guestUid = await dropGuestCart();
            const userCred = await createUserWithEmailAndPassword(auth, email, pass);
            await updateProfile(userCred.user, { displayName: fullname });
            
            // Realtime Database'e kullanıcının tam adını (fullname) kaydet
            const saveProfileData = async () => {
                try {
                    await set(ref(db, `users/${userCred.user.uid}/profile`), {
                        fullname: fullname,
                        email: email,
                        createdAt: Date.now()
                    });
                } catch (dbErr) {
                    console.warn("Profil Realtime Database'e yazılamadı:", dbErr);
                }
            };

            // onUserCreated tetikleyicisi transaction ile birleştirerek yazar; tek yazım yeter
            await saveProfileData();

            showToast("Hesap başarıyla oluşturuldu!", "success");
            openProductsTab();
            $('#signup-fullname, #signup-email, #signup-password, #signup-password-confirm').val('');
            $('#signup-kvkk').prop('checked', false);
        } catch (error) {
            restoreGuestCart(guestUid);
            showToast("Kayıt Hatası: " + error.message, "error");
        } finally {
            $btn.prop('disabled', false).text('Kaydol');
        }
    });

    // --- TELEFON NUMARASI FORMATLAMA (05XX XXX XX XX) ---
    window.formatTurkishPhoneNumber = function(value) {
        let clean = (value || '').replace(/\D/g, '');
        if (clean.startsWith('90') && clean.length > 10) {
            clean = clean.slice(2);
        }
        if (clean.length > 0 && !clean.startsWith('0')) {
            clean = '0' + clean;
        }
        clean = clean.slice(0, 11);
        
        let formatted = '';
        if (clean.length > 0) formatted += clean.substring(0, 4);
        if (clean.length > 4) formatted += ' ' + clean.substring(4, 7);
        if (clean.length > 7) formatted += ' ' + clean.substring(7, 9);
        if (clean.length > 9) formatted += ' ' + clean.substring(9, 11);
        return formatted;
    };

    $('#addr-phone').on('input', function() {
        const formatted = window.formatTurkishPhoneNumber(this.value);
        if (this.value !== formatted) {
            this.value = formatted;
        }
    });

    // --- KLAVYE & MOBİL SABİT BAR ÇAKIŞMASI VE 2D ÖNİZLEME SCROLL ---
    // Alt çubuğu gizleyen şey odak değil, klavyenin gerçekten açılması: görünür alan (visualViewport) görülen en büyük
    // yüksekliğe göre 150 px'ten fazla küçülünce klavye açıktır (adres çubuğu oynaması bunun altında kalır).
    // visualViewport yoksa eski davranış (odak) yedek olarak kalır.
    const vv = window.visualViewport;
    let baseH = vv ? vv.height : 0;
    const syncKeyboard = () => {
        baseH = Math.max(baseH, vv.height);
        $('body').toggleClass('keyboard-open', window.innerWidth <= 768 && baseH - vv.height > 150);
    };
    if (vv) {
        vv.addEventListener('resize', syncKeyboard);
        window.addEventListener('orientationchange', () => setTimeout(() => { baseH = vv.height; syncKeyboard(); }, 400));
    }

    $(document).on('focus', '.customization-box input, .customization-box select', function() {
        if (window.innerWidth <= 768) {
            if (!vv) $('body').addClass('input-focused keyboard-open');
            const previewEl = document.getElementById('advanced-2d-preview-container');
            if (previewEl && $('#product-detail-page').hasClass('active')) {
                setTimeout(() => {
                    const navHeight = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--nav-height')) || 70;
                    const rect = previewEl.getBoundingClientRect();
                    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
                    const targetY = scrollTop + rect.top - (navHeight + 10);
                    window.scrollTo({
                        top: Math.max(0, targetY),
                        behavior: 'smooth'
                    });
                }, 80);
            }
        }
    });

    $(document).on('blur', '.customization-box input, .customization-box select', function() {
        if (vv) return;
        setTimeout(() => {
            if (!$('.customization-box input:focus, .customization-box select:focus').length) {
                $('body').removeClass('input-focused keyboard-open');
            }
        }, 150);
    });

    // --- 2D PREVIEW LISTENER'LARI ---
    const $dynText = $('.preview-dynamic-text');
    let textFitRaf = 0;
    $('#custom-text-input').on('input.preview', function() {
        const val = $(this).val();
        const defaultText = (typeof currentProduct !== 'undefined' && currentProduct && currentProduct.customTextPlaceholderPreview)
            ? currentProduct.customTextPlaceholderPreview : 'ENGRARE';
        $dynText.text(val || defaultText);
        // Her tuş vuruşunda değil, kare başına bir kez ölçüm yap
        if (textFitRaf) return;
        textFitRaf = requestAnimationFrame(() => {
            textFitRaf = 0;
            if (typeof window.fitTextToContainer === 'function') window.fitTextToContainer();
        });
    });

    // Font is fixed to AGENCYB
    $dynText.css('font-family', "'AGENCYB', sans-serif");

    window.fitTextToContainer = function() {
        $('.preview-printable-area').each(function() {
            const $container = $(this);
            const $text = $container.find('.preview-dynamic-text');
            if (!$container.length || !$text.length) return;

            const textVal = $text.text().trim();
            if (!textVal) return;

            // Referans ölçüm için geçici sıfırlama
            $text.css({
                'font-family': "'AGENCYB', sans-serif",
                'font-size': '10px',
                'white-space': 'nowrap',
                'transform': 'none',
                'width': 'auto',
                'display': 'inline-block',
                'line-height': '1'
            });

            const containerW = $container.width();
            const containerH = $container.height();
            const textW = $text.width();
            const textH = $text.height();

            if (textW === 0 || textH === 0 || containerW === 0 || containerH === 0) return;

            // 1. ADIM: Kutunun yüksekliğini tam dolduracak boyutu bul
            let targetFontSize = (containerH / textH) * 10;

            // 2. ADIM: Bu boyutta genişlik taşıyorsa, genişliğe göre sınırla
            const projectedWidth = (targetFontSize / 10) * textW;
            if (projectedWidth > containerW) {
                targetFontSize = (containerW / textW) * 10;
            }

            // Kenar taşmalarını önlemek için %96 emniyet katsayısı
            $text.css('font-size', (targetFontSize * 0.96) + 'px');
        });
    };

    // --- LOGO YÜKLEME ---
    
    $('#custom-logo-input').on('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;

        if (!LOGO_TYPES[file.type]) {
            showToast('Logonuzu SVG, PNG, WebP veya JPEG olarak yükleyebilirsiniz.', 'error');
            $(this).val('');
            return;
        }
        // Storage kuralı 5 MB üstünü reddediyor
        if (file.size > 5 * 1024 * 1024) {
            showToast('Logo dosyası en fazla 5 MB olabilir.', 'error');
            $(this).val('');
            return;
        }

        const reader = new FileReader();
        reader.onload = function(event) {
            $('#custom-uploaded-img').attr('src', event.target.result);
            $('#custom-uploaded-bubble').attr('data-src', event.target.result).css('display', 'flex').click();
            if (file.type === 'image/jpeg') showToast('JPEG logolarda dış kısımlar (arka plan) ekibimiz tarafından kesilecektir.', 'info');
        };
        reader.readAsDataURL(file);
    });

    

});

// --- FONKSİYONLAR ---


function updateMobileHeader(targetId) {
    const $brandLogo = $('.navbar .brand-logo');
    if (!$brandLogo.length) return;

    const isMobile = window.innerWidth <= 768;
    if (isMobile && targetId === '#product-detail-page') {
        $brandLogo.html(`
            <div class="nav-back-link nav-trigger" data-target="#products-page" title="Ürünlere Dön">
                <div class="nav-back-icon-box">
                    <i class="fa-solid fa-arrow-left"></i>
                </div>
                <span class="nav-back-text">Ürünlere Dön</span>
            </div>
        `);
    } else {
        const logoHeight = isMobile ? '40px' : '65px';
        $brandLogo.html(`
            <img src="./content/images/engrare_logo_elegant.png" height="${logoHeight}" alt="Engrare" style="object-fit: contain;" onerror="this.style.display='none'; this.parentElement.innerText='ENGRARE.'">
        `);
    }
}

// Geri butonuna veya linkine tıklanınca ürünler sayfasına dön
$(document).on('click', '.nav-back-link, .nav-back-icon-box, #mobile-detail-back-btn', function(e) {
    e.stopPropagation();
    switchPage('#products-page');
});

function resetCarouselState() {
    const $carousel = $('#detail-main-carousel');
    if ($carousel.length && $carousel[0]) {
        $carousel.css('scroll-behavior', 'auto');
        $carousel[0].scrollLeft = 0;
        $carousel.scrollLeft(0);
        $carousel.css('scroll-behavior', 'smooth');
    }
    $('.product-thumb').css({'border-color': 'transparent', 'opacity': '0.6'});
    $('.product-thumb[data-idx="0"]').css({'border-color': 'var(--accent)', 'opacity': '1'});
    $('#carousel-prev').css({ 'opacity': '0.3', 'pointer-events': 'none' });
    const hasMultiple = currentProduct && currentProduct.images && currentProduct.images.length > 1;
    $('#carousel-next').css({ 'opacity': hasMultiple ? '1' : '0.3', 'pointer-events': hasMultiple ? 'auto' : 'none' });
}

let activePageId = '#products-page';
let pageSwitchToken = 0;

/* Ürünler sekmesinin son görünümü: açık ürünün kimliği, liste görünüyorsa null.
   Sekme kapanana kadar sessionStorage'da durur; ödeme ve mevzuat sayfalarındaki
   "Ürünler" düğmesi ?urunler ile gelince de o ürüne dönülür. */
const SON_URUN_KEY = 'engrare_son_urun';
let sonUrunId = null;
try { sonUrunId = Number(sessionStorage.getItem(SON_URUN_KEY)) || null; } catch (e) { /* depolama kapalı */ }

/* Tüm sayfaların son kaydırma konumu: başka sayfadan geri dönülünce animasyonsuz,
   doğrudan kaldığı yerde açılır. Ürün detayında her ürün kendi konumunu saklar. */
const PAGE_SCROLL_KEY = 'engrare_sayfa_scroll';
let pageScrollMap = {};
try {
    const raw = JSON.parse(sessionStorage.getItem(PAGE_SCROLL_KEY) || '{}');
    if (raw && typeof raw === 'object') pageScrollMap = raw;
} catch (e) { /* depolama kapalı */ }

let activeScrollKey = '#products-page';
let initialRoutingDone = false;

function pageScrollKey(pageId) {
    if (pageId === '#product-detail-page' && currentProduct) return `#product-detail-page:${currentProduct.id}`;
    if (pageId === '#login-page' && isOrderLookupOpen()) return '#login-page:lookup';
    return pageId || '#products-page';
}

function persistPageScrolls() {
    try { sessionStorage.setItem(PAGE_SCROLL_KEY, JSON.stringify(pageScrollMap)); } catch (e) { /* depolama kapalı */ }
}

function savePageScroll(key, y) {
    if (!key) return;
    const top = Math.max(0, Math.round(y || 0));
    if (top > 0) pageScrollMap[key] = top;
    else delete pageScrollMap[key];
    persistPageScrolls();
}

function getPageScroll(pageId) {
    return Math.max(0, Number(pageScrollMap[pageScrollKey(pageId)]) || 0);
}

function instantScrollTo(y) {
    const top = Math.max(0, Math.round(y || 0));
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, top);
    root.style.scrollBehavior = prev;
}

if ('scrollRestoration' in history) {
    try { history.scrollRestoration = 'manual'; } catch (e) {}
}

window.addEventListener('scroll', () => {
    const $active = $(activePageId);
    if ($active.length && $active.hasClass('active')) {
        const y = Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0));
        if (y > 0) pageScrollMap[activeScrollKey] = y;
        else delete pageScrollMap[activeScrollKey];
    }
}, { passive: true });

window.addEventListener('pagehide', () => {
    const $active = $(activePageId);
    if ($active.length && $active.hasClass('active')) {
        savePageScroll(activeScrollKey, window.scrollY || window.pageYOffset || 0);
    } else {
        persistPageScrolls();
    }
});

function rememberProduct(id) {
    sonUrunId = id;
    try {
        if (id) sessionStorage.setItem(SON_URUN_KEY, String(id));
        else sessionStorage.removeItem(SON_URUN_KEY);
    } catch (e) { /* depolama kapalı: yalnızca bu sayfa açıkken hatırlanır */ }
}

/* "Ürünler" düğmesi: başka bir sayfadayken son açılan ürünün sayfasına döner,
   ürün sayfasındayken (ya da hiç ürün açılmadıysa) ürün listesine gider. */
function openProductsTab() {
    const disarida = activePageId !== '#products-page' && activePageId !== '#product-detail-page';
    const p = disarida && products.find(x => x.id === sonUrunId);
    if (p) showProductDetail(p.id, true);
    else switchPage('#products-page');
}

/* Ürün sayfasını göster: aynı ürün zaten kuruluysa yeniden kurmaz; yazılan metin,
   renk, logo ve stand seçimi olduğu gibi kalır. Başka ürünse baştan açar. */
function showProductDetail(id, pushHistory) {
    if (!currentProduct || currentProduct.id !== id) return openProductDetail(id, pushHistory);
    switchPage('#product-detail-page', false);
    if (pushHistory) {
        window.history.pushState({ page: '#product-detail-page', productId: id }, "", window.location.pathname + '?detail=' + slugify(currentProduct.name));
    }
}

const SITE_ORIGIN = 'https://engrare.com';
// /urun/<ad>/ kopyasında sayfa ürün başlığıyla açılır; ana sayfanın başlığı/açıklaması <html data-ana-*>'da (build-product-pages.js)
const DEFAULT_TITLE = document.documentElement.dataset.anaBaslik || document.title;
const DEFAULT_DESCRIPTION = document.documentElement.dataset.anaAciklama || $('meta[name="description"]').attr('content');

function isOrderLookupOpen() {
    const el = document.getElementById('view-order-lookup');
    return Boolean(el && el.style.display !== 'none' && $(el).css('display') !== 'none');
}

function updateNavActive(targetId) {
    $('.nav-menu li').removeClass('active');
    $('.bottom-nav-item').removeClass('active');

    if (targetId === '#login-page' && isOrderLookupOpen()) {
        $('#nav-lookup-btn').addClass('active');
    } else {
        // Ürün sayfası Ürünler sekmesine ait: sekme orada da seçili görünür
        const sekme = targetId === '#product-detail-page' ? '#products-page' : targetId;
        $(`.nav-menu li[data-target="${sekme}"]`).addClass('active');
        $(`.bottom-nav-item[data-target="${sekme}"]`).addClass('active');
    }
}

const PAGE_ORDER = {
    '#products-page': 0,
    '#product-detail-page': 1,
    '#checkout-page': 2,
    '#login-page': 3,
    '#dashboard-page': 3
};

function animatePageEnter($el, cls) {
    if (!$el || !$el.length) return;
    const el = $el[0];
    if (el._pageAnimTimer) { clearTimeout(el._pageAnimTimer); el._pageAnimTimer = null; }
    el.classList.remove('page-enter-next', 'page-enter-prev', 'page-enter-fade');
    void el.offsetWidth;   // art arda geçişlerde animasyonu yeniden başlat
    el.classList.add(cls);
    const cleanup = () => {
        el.classList.remove('page-enter-next', 'page-enter-prev', 'page-enter-fade');
        if (el._pageAnimTimer) { clearTimeout(el._pageAnimTimer); el._pageAnimTimer = null; }
    };
    el.addEventListener('animationend', cleanup, { once: true });
    el._pageAnimTimer = setTimeout(cleanup, 260);   // animasyon bittikten sonra transform kalmasın (fixed öğeler için)
}

function switchPage(targetId, pushState = true) {
    const $target = $(targetId);
    if (!$target.length) return;
    $('#cart-added-bar').removeClass('show'); document.body.classList.remove('cart-bar-on');
    const isDetail = targetId === '#product-detail-page';
    if (isDetail && currentProduct) {
        // Arama motoru ve sekme: her ürün sayfasının kendi başlığı ve açıklaması olsun
        const p = currentProduct;
        const seo = URUN_SEO[p.id];
        document.title = seo ? `${seo.title} | Engrare` : `${p.name} | Engrare`;
        $('meta[name="description"]').attr('content', seo ? seo.description : `${p.desc} Kişiye özel 3D baskı, ${fmtTL(p.price)}.`);
        setProductSchema(p, productReviews(p.id));   // geri/ileri tuşuyla dönüşte de kanonik + JSON-LD yerinde olsun
        rememberProduct(p.id);
    } else if (!isDetail) {
        if (portreModul) portreModul.portreKapat();
        if (figurModul) figurModul.figurKapat();
        if (talepSoz) talepSoz.then(m => m.talepKapat()).catch(() => {});
        document.title = DEFAULT_TITLE;
        $('meta[name="description"]').attr('content', DEFAULT_DESCRIPTION);
        clearProductSchema();
        if (targetId === '#products-page') rememberProduct(null);
    }

    // Detay sayfasından çıkarken karuseli başa sar
    if (targetId !== '#product-detail-page') {
        const $c = $('#detail-main-carousel');
        if ($c.length && $c[0]) {
            $c.css('scroll-behavior', 'auto');
            $c[0].scrollLeft = 0;
            $c.scrollLeft(0);
        }
    }

    const $current = $('.page.active');
    const prevPageId = activePageId;
    const nextScrollKey = pageScrollKey(targetId);

    updateNavActive(targetId);

    if ($current.length && $current[0] === $target[0] && activePageId === targetId && activeScrollKey === nextScrollKey) {
        olcumBildir(targetId);   // ilk açılışta ürün listesi zaten aktiftir
        if (pushState && targetId === '#products-page') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        if (pushState && targetId === '#login-page') {
            const isLookup = isOrderLookupOpen();
            if (initialRoutingDone) animatePageEnter($target.find('.login-card'), 'page-enter-fade');
            window.history.pushState({ page: targetId, lookup: isLookup }, "", window.location.pathname + '?' + (isLookup ? 'siparis' : 'login'));
        }
        return;
    }

    // Mevcut sayfadan çıkarken kaldığı kaydırma konumunu kaydet
    if (initialRoutingDone && $current.length && activeScrollKey) {
        savePageScroll(activeScrollKey, window.scrollY || window.pageYOffset || 0);
    }

    activePageId = targetId;
    activeScrollKey = nextScrollKey;
    ++pageSwitchToken;
    $('.page').not($target).stop(true, false).removeClass('active page-enter-next page-enter-prev page-enter-fade').css({ display: '', opacity: '' });

    if (pushState) {
        const isLookup = targetId === '#login-page' && isOrderLookupOpen();
        const map = { '#products-page': 'products', '#checkout-page': 'checkout', '#login-page': isLookup ? 'siparis' : 'login', '#dashboard-page': 'dashboard', '#product-detail-page': 'detail' };
        window.history.pushState({ page: targetId, lookup: isLookup }, "", window.location.pathname + '?' + (map[targetId] || 'products'));
    }

    // Yeni sayfayı aç; kullanıcı geçişlerinde (ilk yükleme hariç) yönüne göre kısa geçiş animasyonu oynat
    $target.stop(true, false).addClass('active').css({ display: '', opacity: '' });
    if (initialRoutingDone) {
        const prevOrd = PAGE_ORDER[prevPageId];
        const nextOrd = PAGE_ORDER[targetId];
        const animCls = (prevOrd !== undefined && nextOrd !== undefined && prevOrd !== nextOrd)
            ? (nextOrd > prevOrd ? 'page-enter-next' : 'page-enter-prev')
            : 'page-enter-fade';
        animatePageEnter($target, animCls);
    }
    syncNavPill();
    if (typeof updateMobileHeader === 'function') updateMobileHeader(targetId);
    onPageShown(targetId);
    if (initialRoutingDone || !window.location.hash) {
        instantScrollTo(getPageScroll(targetId));
    }
}

/* Sayfa görünür olduktan SONRA ölçülmesi gerekenler. Gizli sayfada genişlikler 0
   okunuyor: önizleme kutusu yanlış boyutlanıyor, sepetteki yazı sığdırma atlanıp
   yazı alt satıra düşüyordu (sayfa yenilenince sepette görülen hata). */
const OLCUM_SAYFA = { '#products-page': 'urunler', '#checkout-page': 'sepet', '#login-page': 'giris', '#dashboard-page': 'hesabim' };

/* Kimliksiz site ölçümü (olcum.js): sayfa görüntüleme + sayfada kalma süresi (aynı sayfa art arda bildirilirse sayılmaz) */
function olcumBildir(targetId) {
    window.olcumSayfa && olcumSayfa(targetId === '#product-detail-page' && currentProduct ? 'urun/' + slugify(currentProduct.name) : OLCUM_SAYFA[targetId] || '');
}

function onPageShown(targetId) {
    syncNavPill();
    navWaGuncelle();
    olcumBildir(targetId);
    /* reCAPTCHA (~350 KB) yalnızca ürün listesinden ilerleyen ziyaretçi için (ürün, sepet, giriş...) ısıtılır:
       listede kalıp çıkanlar hiç indirmez. Fonksiyon çağrıları ve logo yükleme yine appCheckReady()'yi bekler. */
    if (targetId !== '#products-page') setTimeout(() => appCheckReady().catch(() => {}), 1500);
    if (targetId === '#product-detail-page') {
        // Başka sayfadan dönüşte (Ürünler sekmesi) büst/figür paneli yeniden açılır: switchPage çıkarken paneli gizlemişti
        if (currentProduct && (currentProduct.portre || currentProduct.figur)) aiPanelAc(currentProduct);
        akisGuncelle();
        resetCarouselState();
        if (typeof window.updatePreviewBoxDimensions === 'function') {
            window.updatePreviewBoxDimensions();
        }
        if (typeof window.fitTextToContainer === 'function') {
            window.fitTextToContainer();
        }
    }
    if (targetId === '#checkout-page') {
        // Yazı tipi (AGENCYB) henüz yüklenmediyse genişlik yanlış ölçülür; yüklenmesini bekle
        const sigdir = () => { for (let i = 0; i < cart.length; i++) window.fitCartItemText(i); };
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(sigdir); else sigdir();
    }
}


/* 2D önizlemesi olan ürün (openProductDetail ile aynı koşul) */
const hasPreview = p => !p.disableTextInput && p.isCustomText !== false;

/* Önizleme görsellerini ({ src, mask }) sırayla, tarayıcı boştayken hazırla (sayfayı yavaşlatmadan) */
function prepareSoon(list) {
    const sira = list.filter(pv => pv && pv.src);
    const bosta = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 150));
    const sonraki = () => {
        const pv = sira.shift();
        if (pv) preloadPreview(pv).then(() => bosta(sonraki));
    };
    bosta(sonraki);
}

function renderProducts() {
    // Tek seferde HTML üret, tek seferde DOM'a yaz (her kart için ayrı append
    // her seferinde yeniden yerleşim/boyama tetikliyordu).
    const html = products.map((p, i) => {
        const imgObj = p.images[0] || { src: "./content/images/engrare_logo_elegant.png" };
        const imgSrc = p.card || imgObj.src;
        // İlk kart ekranın üstünde (LCP): hemen ve öncelikli insin; diğerleri tembel
        const imgAttr = i === 0 ? 'fetchpriority="high"' : 'loading="lazy"';
        const indirim = overridesReady && p.oldPrice && p.oldPrice > p.price;
        const pct = indirim ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
        const offHtml = pct > 0 ? `<span class="card-off">-%${pct}</span>` : '';
        const revs = productReviews(p.id);
        const avg = revs.length ? revs.reduce((s, r) => s + r.rating, 0) / revs.length : 0;
        const ratingHtml = revs.length
            ? `<div class="card-rating">${starsHtml(avg)}<b>${avg.toFixed(1).replace('.', ',')}</b><span>(${revs.length} yorum)</span></div>`
            : '';
        return `
            <div class="model-card" data-id="${p.id}" onclick="openProductDetail(${p.id})">
                <div class="card-image"><img src="${imgSrc}" alt="${p.name}" width="400" height="250" ${imgAttr} decoding="async"/><span class="ship-incl ship-incl-card"><i class="fa-solid fa-truck-fast"></i> Ücretsiz Kargo</span></div>
                <div class="model-info">
                    <div class="model-title">${p.name}</div>
                    <div class="model-desc">${p.desc}</div>
                    ${ratingHtml}
                    <div class="card-meta">
                        <span class="price-tag" style="margin: auto 0;">${priceHtml(p)}${offHtml}</span>
                        <span class="card-action-btn">İncele →</span>
                    </div>
                </div>
            </div>
        `;
    }).join('');
    $('#products-grid-container').html(html);
}

/* Admin panelinden (RTDB config/products) düzenlenen ürün ad/fiyat/açıklama değerlerini yükler.
   Fiyat yalnızca gösterim içindir; tahsil edilen tutarı her zaman sunucu hesaplar.
   Müşteri yorumları (config/reviews) ve sipariş sayacı (public_stats) aynı turda, birbirini beklemeden gelir. */
async function loadProductOverrides() {
    try {
        await fbReady();
        const [snap, revSnap, statSnap, custSnap] = await Promise.all([
            get(ref(db, 'config/products')),
            get(ref(db, 'config/reviews')).catch(() => null),
            get(ref(db, 'public_stats/shipped')).catch(() => null),
            get(ref(db, 'product_reviews')).catch(() => null)
        ]);
        if (snap.exists()) {
            applyProductOverrides(snap.val());
            cacheOverrides(snap.val());
        }
        reviewsData = revSnap && revSnap.exists() ? revSnap.val() : {};
        customerReviews = custSnap && custSnap.exists() ? custSnap.val() : {};
        shippedCount = statSnap && statSnap.exists() ? Number(statSnap.val()) || 0 : 0;
    } catch (e) {
        console.warn("Ürün geçersiz kılmaları yüklenemedi, varsayılanlar kullanılıyor:", e.message);
    }
    // Başarılı da olsa başarısız da olsa fiyatlar artık kesin: "₺…" yer tutucusu kalkar
    markOverridesReady();
    renderProducts();
    // Açık olan ürün detay sayfası varsa başlık/fiyatı tazele (girilen yazı korunur)
    if (currentProduct) {
        const fresh = products.find(p => p.id === currentProduct.id);
        if (fresh) {
            currentProduct = fresh;
            $('#detail-title, #mobile-detail-title').text(fresh.name);
            sepetBtnGuncelle();
            setTopPrice(fiyatGorunumu(fresh));
            renderBoySecim(fresh);
            renderDetailExtras(fresh);
        }
    }
}

/* --- Ürün sayfası: tahmini teslim, WhatsApp, sipariş sayacı, puan ve yorumlar --- */
const WHATSAPP_NO = '905412989803'; // iletişim sayfasındaki telefon
const REVIEWS_PREVIEW = 3;
let reviewsData = {};   // config/reviews: { ürünNo: { anahtar: { name, rating, text, date } } } (panelden elle girilenler)
let customerReviews = {};   // product_reviews: { ürünNo: { uid: { name, rating, text, photos?, date, editedAt? } } } (satın alan müşteriler; yalnız sunucu yazar)
let shippedCount = 0;   // public_stats/shipped: kargoya verilen sipariş sayısı (sunucu günceller)
let reviewsExpanded = false;

function starsHtml(rating) {
    const n = Math.max(0, Math.min(5, Math.round(rating)));
    return `<span class="rating-stars" aria-hidden="true">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
}

const REVIEW_PHOTO_RE = /^review_photos\/[A-Za-z0-9]{10,40}\/[A-Za-z0-9_-]{8,60}\.jpg$/;
const REVIEW_VIDEO_RE = /^review_photos\/[A-Za-z0-9]{10,40}\/[A-Za-z0-9_-]{8,60}\.mp4$/;
const reviewPhotoUrl = (path) => `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(path)}?alt=media`;
const myUid = () => (auth && auth.currentUser && auth.currentUser.uid) || '';

function maskAnonName(raw) {
    const clean = String(raw || '').trim();
    if (!clean || /^(müşteri|musteri|anonim)$/i.test(clean)) return '**** ****';
    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return '**** ****';
    return words.map((w) => {
        const ch = Array.from(w)[0] || '';
        return (!ch || ch === '*') ? '****' : ch.toLocaleUpperCase('tr') + '****';
    }).join(' ');
}

function formatReviewAuthor(r) {
    const raw = String((r && r.name) || '').trim();
    if ((r && r.anonymous) || !raw || /^(müşteri|musteri|anonim)$/i.test(raw)) return maskAnonName(raw);
    return raw;
}

function productReviews(id) {
    const out = [];
    const raw = reviewsData && reviewsData[id];
    if (raw && typeof raw === 'object') out.push(...Object.values(raw));
    const mine = customerReviews && customerReviews[id];
    if (mine && typeof mine === 'object') Object.entries(mine).forEach(([uid, r]) => { if (r && typeof r === 'object') out.push({ ...r, uid }); });
    return out
        .filter(r => r && typeof r.text === 'string' && r.rating >= 1 && r.rating <= 5)
        .sort((a, b) => (b.date || 0) - (a.date || 0));
}

/* Google için Product yapısal verisi (fiyat, puan): ürün sayfası açıkken <head>'e eklenir, çıkınca kaldırılır.
   Canlı ürün/yorum verisinden üretilir, bu yüzden panelden fiyat veya yorum değişince kendiliğinden güncellenir. */
/* Kanonik adres: index.html'deki ham <link rel=canonical> yalnız ?detail OLMAYAN adreste vardır (ürün adresinde ham HTML ana sayfa olduğundan
   "/" yazmak çelişirdi); ürün sayfası koddaki ürünlerde içerik sayfasını (/urun/<ad>/, hazır HTML), panel ürünlerinde ?detail adresini gösterir. */
function setCanonical(url) {
    let el = document.querySelector('link[rel="canonical"]');
    if (!el) { el = document.createElement('link'); el.rel = 'canonical'; document.head.appendChild(el); }
    el.href = url;
}
function setLd(id, data) {
    let el = document.getElementById(id);
    if (!data) { if (el) el.remove(); return; }
    if (!el) {
        el = document.createElement('script');
        el.type = 'application/ld+json';
        el.id = id;
        document.head.appendChild(el);
    }
    el.textContent = JSON.stringify(data);
}
function setProductSchema(p, reviews) {
    const url = SITE_ORIGIN + urunSayfaYolu(p, slugify(p.name));
    const img = (p.images && p.images[0] && p.images[0].src) || '';
    const schema = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.name,
        description: p.desc,
        sku: String(p.id),
        brand: { '@type': 'Brand', name: 'Engrare' },
        offers: {
            '@type': 'Offer',
            url,
            priceCurrency: 'TRY',
            price: Number(p.price).toFixed(2),
            availability: 'https://schema.org/InStock',
            itemCondition: 'https://schema.org/NewCondition',
            shippingDetails: {
                '@type': 'OfferShippingDetails',
                shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'TRY' },
                shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'TR' },
                deliveryTime: {
                    '@type': 'ShippingDeliveryTime',
                    handlingTime: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 5, unitCode: 'DAY' },
                    transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' }
                }
            },
            // Kişiye özel üretim: mesafeli satışta cayma hakkı kapsamı dışında (bkz. teslimat sayfası)
            hasMerchantReturnPolicy: {
                '@type': 'MerchantReturnPolicy',
                applicableCountry: 'TR',
                returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted'
            }
        }
    };
    if (URUN_SEO[p.id]) schema.keywords = URUN_SEO[p.id].tags.join(', ');
    if (img) schema.image = new URL(img, SITE_ORIGIN + '/').href.replace(/\?v=\d+$/, '');
    if (reviews.length) {
        schema.aggregateRating = {
            '@type': 'AggregateRating',
            ratingValue: (reviews.reduce((t, r) => t + r.rating, 0) / reviews.length).toFixed(1),
            reviewCount: reviews.length
        };
        schema.review = reviews.slice(0, 5).map(r => ({
            '@type': 'Review',
            reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
            author: { '@type': 'Person', name: formatReviewAuthor(r) },
            ...(r.title ? { name: r.title } : {}),
            ...(r.text ? { reviewBody: r.text } : {})
        }));
    }
    setLd('product-schema', schema);
    setLd('faq-schema', seoFaqLd(URUN_SEO[p.id], boyMetni(p, false)));
    setCanonical(url);
}

function clearProductSchema() {
    setLd('product-schema', null);
    setLd('faq-schema', null);
    setCanonical(`${SITE_ORIGIN}/`);
}

// {boyFiyat} metni (SSS içinde): fiyatlar panelden gelmeden önce yer tutucu
function boyMetni(p) {
    const t = products.find(x => x.id === p.id) || p;   // boy seçilmiş kopya değil, taban ürün
    if (!t.boylar) return '';
    return t.boylar.map(b => `${b.cm} cm ${overridesReady ? fmtTL0(boyFiyat(t, b.cm)) : '…'}`).join(', ');
}
/* Ürün sayfası WhatsApp bağlantısı: hazır mesajda ürün, (varsa) seçili boy ve siteye geliş kaynağı yazar; WhatsApp'tan yazan müşterinin
   hangi kanaldan geldiği sohbette görünür (kaynak.js oturum etiketi; doğrudan girişte eklenmez) */
// WhatsApp tıklaması olcum.js'te sayılır (wa:<yer>, wa_k:<kaynak>; eski 'nav_wa_click' olayı yerine). Kısa bağlantı kaynakları (index.html mK) burada da adlanır.
const WA_KAYNAK = { instagram: 'Instagram', facebook: 'Facebook', google: 'Google', isletme: 'Google', youtube: 'YouTube', tiktok: 'TikTok', threads: 'Threads',
    x: 'X (Twitter)', pinterest: 'Pinterest', linkedin: 'LinkedIn', bluesky: 'Bluesky', telegram: 'Telegram', tumblr: 'Tumblr', mastodon: 'Mastodon',
    discord: 'Discord', diger: 'başka bir site' };
function navWaGuncelle() {
    const $navWa = $('#nav-wa-pill');
    if (!$navWa.length) return;
    const p = $('#product-detail-page').hasClass('active') ? currentProduct : null;
    const b = p && p.boylar ? boyBul(p, seciliBoy) : null;
    const k = readSource();
    const kanal = k && WA_KAYNAK[k.s] ? `${WA_KAYNAK[k.s]}${k.m === 'paid' ? ' reklamı' : ''}` : '';
    const metin = p
        ? `Merhaba, ${p.name}${b ? ` (${b.cm} cm)` : ''} hakkında bilgi almak / sipariş vermek istiyorum.${kanal ? `\n\n(Siteye ${kanal} üzerinden geldim)` : ''}`
        : `Merhaba, ürünleriniz hakkında bilgi almak / sipariş vermek istiyorum.${kanal ? `\n\n(Siteye ${kanal} üzerinden geldim)` : ''}`;
    $navWa.attr('href', `https://wa.me/${WHATSAPP_NO}?text=${encodeURIComponent(metin)}`);
}
function waGuncelle(p) {
    const b = p.boylar ? boyBul(p, seciliBoy) : null;
    const k = readSource();
    const kanal = k && WA_KAYNAK[k.s] ? `${WA_KAYNAK[k.s]}${k.m === 'paid' ? ' reklamı' : ''}` : '';
    const metin = `Merhaba, "${p.name}"${b ? ` (${b.cm} cm)` : ''} hakkında bir sorum var.${kanal ? `\n\n(Siteye ${kanal} üzerinden geldim)` : ''}`;
    $('#detail-wa').attr('href', `https://wa.me/${WHATSAPP_NO}?text=${encodeURIComponent(metin)}`);
    navWaGuncelle();
}

const FAQ_GORUNEN = 4;   // ürün SSS'sinde baştan görünen soru sayısı; kalanı "Tüm soruları göster" (myStyle.css #detail-faq ile aynı)
function renderDetailExtras(p) {
    $('#detail-ship-est').text(shipEstimate('standard'));
    waGuncelle(p);

    // Gerçek sayıdan türetilir; küçük sayı kötü görünmesin diye 5'ten önce gösterilmez
    const shown = shippedCount >= 5 ? (shippedCount < 50 ? shippedCount - (shippedCount % 5) : shippedCount - (shippedCount % 10)) : 0;
    $('#detail-proof').prop('hidden', !shown);
    if (shown) $('#detail-proof-text').text(`${shown}+ sipariş gönderildi`);

    const seo = URUN_SEO[p.id];
    $('#detail-seo, #detail-faq-link').prop('hidden', !seo);
    if (seo) {
        $('#detail-tags').html(seoTagsHtml(seo));
        $('#detail-faq').html(seoFaqHtml(seo, boyMetni(p))).removeClass('tumu');
        const nFaq = seo.faq ? seo.faq.length : 0;
        $('#faq-tumu').prop('hidden', nFaq <= FAQ_GORUNEN).text(`Tüm soruları göster (${nFaq})`);
    }
    const rehber = URUN_REHBERLER[p.id];
    const $gLink = $('#detail-guide-link');
    if ($gLink.length) {
        if (rehber) $gLink.attr('href', rehber.url).text(rehber.baslik);
        else $gLink.attr('href', 'rehber/').text('Rehberler');
    }
    const gbHtml = gercekBaskilarHtml(p.id);
    $('#gb-grid').html(gbHtml);
    $('#detail-gercek-baskilar').prop('hidden', !gbHtml);

    const list = productReviews(p.id);
    setProductSchema(p, list);
    const avg = list.length ? list.reduce((t, r) => t + r.rating, 0) / list.length : 0;
    $('.detail-rating').prop('hidden', !list.length)
        .html(list.length ? `${starsHtml(avg)} <b>${avg.toFixed(1).replace('.', ',')}</b> (${list.length} yorum)` : '');
    $('#reviews-summary').html(list.length ? `${starsHtml(avg)} <b>${avg.toFixed(1).replace('.', ',')}</b> / 5 · ${list.length} yorum` : '');
    $('#reviews-empty').text(list.length ? '' : 'Henüz yorum yok.').prop('hidden', !!list.length);
    $('#detail-reviews').toggleClass('yorum-bos', !list.length);   // yorum yokken tek satırlık şerit (myStyle.css)
    const visible = reviewsExpanded ? list : list.slice(0, REVIEWS_PREVIEW);
    const uid = myUid();
    $('#reviews-list').html(visible.map(r => {
        const when = r.date ? new Date(r.date).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
        const title = String(r.title || '').trim();
        const variantParts = String(r.variant || '').split('|').map(x => x.trim()).filter(Boolean);
        const verified = r.verified !== false;
        const attrItems = variantParts.map(v => `<span>${escapeHtml(v)}</span>`);
        if (verified) attrItems.push('<span class="review-verified">Doğrulanmış Alışveriş</span>');
        const mediaItems = [];
        (Array.isArray(r.photos) ? r.photos : []).filter(x => REVIEW_PHOTO_RE.test(x)).forEach(x => {
            mediaItems.push({ type: 'image', src: reviewPhotoUrl(x) });
        });
        (Array.isArray(r.videos) ? r.videos : []).forEach(v => {
            const path = typeof v === 'string' ? v : (v && v.path);
            const poster = v && typeof v === 'object' && REVIEW_PHOTO_RE.test(v.poster || '') ? v.poster : '';
            if (!REVIEW_VIDEO_RE.test(path || '')) return;
            mediaItems.push({ type: 'video', src: reviewPhotoUrl(path), poster: poster ? reviewPhotoUrl(poster) : '' });
        });
        const media = mediaItems.map((m, idx) => {
            const u = escapeHtml(m.src);
            if (m.type === 'video') {
                const pu = m.poster ? escapeHtml(m.poster) : '';
                return `<button type="button" class="review-media-thumb review-video-thumb" data-idx="${idx}" data-type="video" data-src="${u}"${pu ? ` data-poster="${pu}"` : ''} aria-label="Müşteri videosunu oynat">${pu ? `<img src="${pu}" alt="Müşteri videosu" loading="lazy" decoding="async">` : `<video src="${u}#t=0.5" muted playsinline preload="metadata"></video>`}<span class="review-video-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg></span></button>`;
            }
            return `<button type="button" class="review-media-thumb" data-idx="${idx}" data-type="image" data-src="${u}" aria-label="Müşteri fotoğrafını büyüt"><img src="${u}" alt="Müşteri fotoğrafı" loading="lazy" decoding="async"></button>`;
        }).join('');
        const own = !!r.uid && (r.uid === uid || r.uid === reviewKeys[p.id]);
        return `<article class="review-card${own ? ' own' : ''}">
            <div class="review-author">
                <span class="review-avatar" aria-hidden="true"><i class="fa-solid fa-user"></i></span>
                <b>${escapeHtml(formatReviewAuthor(r))}</b>
                ${own ? '<span class="own-tag">Yorumunuz</span>' : ''}
            </div>
            <div class="review-headline">
                ${starsHtml(r.rating)}
                ${title ? `<strong class="review-title">${escapeHtml(title)}</strong>` : ''}
            </div>
            ${when ? `<div class="review-date">${escapeHtml(when)} tarihinde değerlendirildi${r.editedAt ? ' · düzenlendi' : ''}</div>` : ''}
            ${attrItems.length ? `<div class="review-attrs">${attrItems.join('<span class="review-attr-sep" aria-hidden="true">|</span>')}</div>` : ''}
            ${r.text ? `<p class="review-body">${escapeHtml(r.text)}</p>` : ''}
            ${media ? `<div class="review-card-photos">${media}</div>` : ''}
        </article>`;
    }).join(''));
    $('#reviews-more').prop('hidden', reviewsExpanded || list.length <= REVIEWS_PREVIEW);
    renderReviewWrite(p);
}

/* --- Yorum yazma (yalnızca ürünü satın alan hesap; sunucu `reviewEligibility`/`submitReview` doğrular) --- */
const REVIEW_PHOTO_MAX = 3;
const REVIEW_PHOTO_PX = 1280;
let reviewDraft = null;   // açık form: { pid, rating, photos: [{ path } | { blob }], hadReview, email }
let reviewMail = false;   // e-posta adımı açık (giriş yapmamış / siparişi başka hesapta olan alıcı)
const reviewKeys = {};    // ürün -> yorumun anahtarı (e-posta eşleşmesiyle başka oturumdan yazılmış olabilir; sunucu verir)

const ownReview = (pid) => {
    const m = customerReviews[pid];
    if (!m) return null;
    const u = myUid();
    return (u && m[u]) || (reviewKeys[pid] && m[reviewKeys[pid]]) || null;
};

let reviewNotice = ''; // giriş yapmış üyeye yorum hakkı olmadığında gösterilen sunucu mesajı (kalıcı, toast gibi kaybolmaz)

function renderReviewWrite(p) {
    const has = !!ownReview(p.id);
    const busy = !!reviewDraft || reviewMail;
    const user = auth && auth.currentUser;
    $('#review-open').text(has ? 'Yorumunu düzenle' : 'Yorum yaz').prop('hidden', busy);
    $('#review-note').text(reviewNotice || (user && !user.isAnonymous
        ? 'Yalnızca bu ürünü satın alan müşterilerimiz yorum yazabilir. İlk yorumunuza özel %20 indirim kodu e-postanıza gelir.'
        : 'Yalnızca bu ürünü satın alan müşterilerimiz yorum yazabilir. Giriş yapın ya da siparişte kullandığınız e-posta adresini girin; ilk yorumunuza özel %20 indirim kodu e-postanıza gelir.'))
        .toggleClass('review-note-err', !!reviewNotice)
        .prop('hidden', (has && !reviewNotice) || busy);
    $('#review-mail-form').prop('hidden', !reviewMail);
}

function closeReviewMail() {
    reviewMail = false;
    reviewNotice = '';
    $('#review-mail-error').text('').prop('hidden', true);
    if (currentProduct) renderReviewWrite(currentProduct);
}

function showReviewMail(msg) {
    reviewMail = true;
    $('#review-mail-msg').text(msg);
    $('#review-mail-error').text('').prop('hidden', true);
    if (currentProduct) renderReviewWrite(currentProduct);
    document.getElementById('review-mail-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#review-mail-input').trigger('focus');
}

function reviewError(msg) { $('#review-error').text(msg || '').prop('hidden', !msg); }

function renderReviewForm() {
    const d = reviewDraft;
    $('#review-form').prop('hidden', !d);
    if (!d) return;
    $('#review-stars-input button').each(function() {
        const on = Number($(this).data('v')) <= d.rating;
        $(this).toggleClass('on', on).attr('aria-checked', Number($(this).data('v')) === d.rating ? 'true' : 'false');
    });
    $('#review-photos').html(
        d.photos.map((ph, i) => `<div class="review-photo"><img src="${escapeHtml(ph.url)}" alt=""><button type="button" data-i="${i}" aria-label="Fotoğrafı kaldır">✕</button></div>`).join('')
        + (d.photos.length < REVIEW_PHOTO_MAX ? '<button type="button" class="review-photo-add" id="review-photo-add">+ Fotoğraf</button>' : '')
    );
    $('#review-count').text($('#review-text').val().length);
    $('#review-anon').prop('checked', !!d.anonymous);
    $('#review-anon-preview').text(d.anonName ? `(${d.anonName} olarak görünür)` : '');
    $('#review-delete').prop('hidden', !d.hadReview);
}

function closeReviewForm() {
    if (reviewDraft) reviewDraft.photos.forEach(ph => { if (ph.blob) URL.revokeObjectURL(ph.url); });
    reviewDraft = null;
    reviewError('');
    renderReviewForm();
    if (currentProduct) renderReviewWrite(currentProduct);
}

/* Fotoğrafı tarayıcıda küçültür (en uzun kenar 1280, JPEG): Storage kuralı <1,5 MB ister */
async function shrinkReviewPhoto(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, REVIEW_PHOTO_PX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    for (const q of [0.85, 0.7, 0.55]) {
        const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
        if (blob && blob.size < 1.4 * 1024 * 1024) return blob;
    }
    throw new Error('Fotoğraf çok büyük, daha küçük bir fotoğraf seçin.');
}

/* Sunucu satın almayı doğrular (hesabın siparişi ya da e-posta eşleşmesi); başarılıysa formu açar */
async function startReview(p, email) {
    const res = await callFunction('reviewEligibility', { productId: p.id, ...(email ? { email } : {}) });
    reviewKeys[p.id] = res.data.key;
    const old = ownReview(p.id);
    reviewMail = false;
    reviewDraft = {
        pid: p.id, hadReview: !!old, rating: old ? old.rating : 0, email: email || '',
        anonymous: !!(old && (old.anonymous || /\*{4}/.test(old.name || ''))),
        anonName: (res.data && res.data.anonName) || maskAnonName((res.data && res.data.name) || ''),
        photos: ((old && old.photos) || []).filter(x => REVIEW_PHOTO_RE.test(x)).map(path => ({ path, url: reviewPhotoUrl(path) }))
    };
    $('#review-title').val(old && old.title ? old.title : '');
    $('#review-text').val(old ? old.text : '');
    reviewError('');
    renderReviewForm();
    renderReviewWrite(p);
    if (currentProduct === p) renderDetailExtras(p);
    document.getElementById('review-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function openReviewForm() {
    const p = currentProduct;
    if (!p) return;
    const $btn = $('#review-open').prop('disabled', true);
    reviewNotice = '';
    try {
        const user = await authReady();
        if (user) {
            try { await startReview(p, ''); return; } catch (e) {
                if (e.code !== 'functions/failed-precondition') throw e;
                // Giriş yapmış üyeye e-posta tekrar sorulmaz: sunucunun nedeni (teslim edilmedi / sipariş yok) olduğu gibi gösterilir.
                // E-posta adımı yalnız misafir (oturumsuz ya da anonim) ziyaretçiye çıkar.
                if (!user.isAnonymous && user.email) { reviewNotice = e.message; renderReviewWrite(p); return; }
                showReviewMail(/teslim alınmadığından/.test(e.message) ? e.message
                    : 'Yorum yazmak için giriş yapın veya siparişte kullandığınız e-posta adresini girin.');
                return;
            }
        }
        showReviewMail('Yorum yazmak için giriş yapın veya siparişte kullandığınız e-posta adresini girin.');
    } catch (e) {
        showToast(e.message || 'Yorum formu açılamadı.', 'error');
    } finally {
        $btn.prop('disabled', false);
    }
}

/* E-posta adımı: oturum yoksa misafir (anonim) oturum açılır (fotoğraf yükleme oturum ister), sunucu e-posta eşleşmesini doğrular */
async function submitReviewMail() {
    const p = currentProduct;
    if (!p) return;
    const email = $('#review-mail-input').val().trim();
    const err = (m) => $('#review-mail-error').text(m).prop('hidden', !m);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Lütfen geçerli bir e-posta adresi girin.');
    err('');
    const $btn = $('#review-mail-submit').prop('disabled', true).text('Kontrol ediliyor...');
    try {
        let user = await authReady();
        if (!user) user = (await signInAnonymously(auth)).user;
        await startReview(p, email);
    } catch (e) {
        err(e.message || 'Kontrol edilemedi, lütfen tekrar deneyin.');
    }
    $btn.prop('disabled', false).text('Devam');
}

async function submitReviewForm() {
    const d = reviewDraft;
    if (!d) return;
    const title = ($('#review-title').val() || '').trim();
    const text = $('#review-text').val().trim();
    if (!d.rating) return reviewError('Lütfen yıldız verin.');
    if (text.length < 3) return reviewError('Lütfen yorumunuzu yazın.');
    reviewError('');
    const $btn = $('#review-submit').prop('disabled', true).text('Gönderiliyor...');
    try {
        const user = await authReady();
        if (!user) throw new Error('Oturum bulunamadı, lütfen sayfayı yenileyin.');
        const paths = [];
        for (const ph of d.photos) {
            if (ph.path) { paths.push(ph.path); continue; }
            const path = `review_photos/${user.uid}/${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}.jpg`;
            await storageReady();
            await appCheckReady();
            await uploadBytes(storageRef(storage, path), ph.blob, { contentType: 'image/jpeg' });
            paths.push(path);
        }
        const res = await callFunction('submitReview', { productId: d.pid, rating: d.rating, title, text, photos: paths, anonymous: !!d.anonymous, ...(d.email ? { email: d.email } : {}) });
        reviewKeys[d.pid] = res.data.key;
        (customerReviews[d.pid] ||= {})[res.data.key] = res.data.review;
        showToast(res.data.edited ? 'Yorumunuz güncellendi.' : (res.data.reward ? 'Yorumunuz yayınlandı! %20 indirim kodunuz e-postanıza gönderildi.' : 'Yorumunuz yayınlandı, teşekkürler!'), 'success');
        window.olcumOlay && olcumOlay('yorum_gonder');
        closeReviewForm();
        if (currentProduct) renderDetailExtras(currentProduct);
    } catch (e) {
        reviewError(e.message || 'Yorum gönderilemedi, lütfen tekrar deneyin.');
    }
    $btn.prop('disabled', false).text('Yorumu yayınla');
}

$(document).on('click', '#review-open', openReviewForm);
$(document).on('click', '#review-cancel', closeReviewForm);

let reviewMediaState = null;
function closeReviewMedia() {
    const m = document.getElementById('review-media-modal');
    if (m) {
        const v = m.querySelector('video');
        if (v) { try { v.pause(); } catch {} v.removeAttribute('src'); v.load(); }
        m.remove();
    }
    reviewMediaState = null;
}
function renderReviewMediaSlide() {
    const m = document.getElementById('review-media-modal');
    if (!m || !reviewMediaState) return;
    const { items, index } = reviewMediaState;
    const cur = items[index];
    if (!cur) return;
    const stage = m.querySelector('.review-media-stage');
    const prevV = stage.querySelector('video');
    if (prevV) { try { prevV.pause(); } catch {} prevV.removeAttribute('src'); prevV.load(); }
    if (cur.type === 'video') {
        stage.innerHTML = `<video controls autoplay playsinline preload="auto"${cur.poster ? ` poster="${escapeHtml(cur.poster)}"` : ''} src="${escapeHtml(cur.src)}"></video>`;
    } else {
        stage.innerHTML = `<img src="${escapeHtml(cur.src)}" alt="Müşteri fotoğrafı">`;
    }
    const count = m.querySelector('.review-media-count');
    if (count) count.textContent = items.length > 1 ? `${index + 1} / ${items.length}` : '';
}
function stepReviewMedia(delta) {
    if (!reviewMediaState || reviewMediaState.items.length < 2) return;
    const n = reviewMediaState.items.length;
    reviewMediaState.index = (reviewMediaState.index + delta + n) % n;
    renderReviewMediaSlide();
}
$(document).on('click', '.review-media-thumb', function() {
    const $wrap = $(this).closest('.review-card-photos');
    const items = $wrap.find('.review-media-thumb').map((_, el) => ({
        type: el.getAttribute('data-type') || 'image',
        src: el.getAttribute('data-src') || '',
        poster: el.getAttribute('data-poster') || ''
    })).get().filter(x => x.src);
    if (!items.length) return;
    const idx = Math.max(0, Math.min(items.length - 1, Number($(this).attr('data-idx')) || 0));
    closeReviewMedia();
    reviewMediaState = { items, index: idx };
    const el = document.createElement('div');
    el.id = 'review-media-modal';
    el.className = 'review-video-modal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Müşteri görseli');
    const multi = items.length > 1;
    el.innerHTML = `<div class="review-video-box">
        <button type="button" class="review-video-close" aria-label="Kapat"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        ${multi ? '<button type="button" class="review-media-nav prev" aria-label="Önceki"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button>' : ''}
        <div class="review-media-stage"></div>
        ${multi ? '<button type="button" class="review-media-nav next" aria-label="Sonraki"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></button>' : ''}
        ${multi ? '<div class="review-media-count"></div>' : ''}
    </div>`;
    el.addEventListener('click', (e) => {
        if (e.target === el || e.target.closest('.review-video-close')) closeReviewMedia();
        else if (e.target.closest('.review-media-nav.prev')) stepReviewMedia(-1);
        else if (e.target.closest('.review-media-nav.next')) stepReviewMedia(1);
    });
    document.body.appendChild(el);
    renderReviewMediaSlide();
});
$(document).on('keydown', (e) => {
    if (!document.getElementById('review-media-modal')) return;
    if (e.key === 'Escape') closeReviewMedia();
    else if (e.key === 'ArrowLeft') stepReviewMedia(-1);
    else if (e.key === 'ArrowRight') stepReviewMedia(1);
});
$(document).on('submit', '#review-mail-form', (e) => { e.preventDefault(); submitReviewMail(); });
$(document).on('click', '#review-mail-cancel', closeReviewMail);
$(document).on('click', '#review-mail-login', () => { closeReviewMail(); switchPage('#login-page'); });
$(document).on('click', '#review-stars-input button', function() {
    if (reviewDraft) { reviewDraft.rating = Number($(this).data('v')); renderReviewForm(); }
});
$(document).on('input', '#review-text', () => $('#review-count').text($('#review-text').val().length));
$(document).on('change', '#review-anon', function() { if (reviewDraft) reviewDraft.anonymous = this.checked; });
$(document).on('click', '#review-photo-add', () => $('#review-photo-input').trigger('click'));
$(document).on('click', '#review-photos .review-photo button', function() {
    if (!reviewDraft) return;
    const [ph] = reviewDraft.photos.splice(Number($(this).data('i')), 1);
    if (ph && ph.blob) URL.revokeObjectURL(ph.url);
    renderReviewForm();
});
async function addReviewFiles(files) {
    if (!reviewDraft) return;
    reviewError('');
    for (const f of files) {
        if (reviewDraft.photos.length >= REVIEW_PHOTO_MAX) { reviewError(`En çok ${REVIEW_PHOTO_MAX} fotoğraf ekleyebilirsiniz.`); break; }
        if (!/^image\//.test(f.type)) { reviewError('Yalnızca fotoğraf (JPEG, PNG, WebP) eklenebilir.'); continue; }
        try {
            const blob = await shrinkReviewPhoto(f);
            reviewDraft.photos.push({ blob, url: URL.createObjectURL(blob) });
        } catch (e) { reviewError(e.message || 'Fotoğraf eklenemedi.'); }
    }
    renderReviewForm();
}
$(document).on('change', '#review-photo-input', function() {
    const files = [...this.files];
    this.value = '';
    addReviewFiles(files);
});
/* Masaüstünde fotoğrafı forma sürükleyip bırakma. Form açıkken dosya sayfanın başka yerine bırakılırsa
   tarayıcı fotoğrafı yeni sayfada açıp siteyi terk ettirmesin diye sayfa genelinde varsayılan engellenir. */
const dragHasFiles = (e) => { const t = e.originalEvent && e.originalEvent.dataTransfer; return !!t && [...(t.types || [])].includes('Files'); };
$(document).on('dragover dragenter', (e) => {
    if (!reviewDraft || !dragHasFiles(e)) return;
    e.preventDefault();
    $('#review-form').toggleClass('review-drag', !!$(e.target).closest('#review-form').length);
});
$(document).on('dragleave', (e) => { if (!e.originalEvent.relatedTarget) $('#review-form').removeClass('review-drag'); });
$(document).on('drop', (e) => {
    if (!reviewDraft || !dragHasFiles(e)) return;
    e.preventDefault();
    $('#review-form').removeClass('review-drag');
    if ($(e.target).closest('#review-form').length) addReviewFiles([...e.originalEvent.dataTransfer.files]);
});
$(document).on('submit', '#review-form', (e) => { e.preventDefault(); submitReviewForm(); });
$(document).on('click', '#review-delete', async function() {
    const d = reviewDraft;
    if (!d || !await confirmDialog('Yorumunuz silinsin mi?', 'Yorumunuz ve fotoğraflarınız kalıcı olarak silinir.', 'Sil')) return;
    try {
        await callFunction('deleteReview', { productId: d.pid, ...(d.email ? { email: d.email } : {}) });
        const own = ownReview(d.pid);
        if (own && customerReviews[d.pid]) Object.keys(customerReviews[d.pid]).forEach(k => { if (customerReviews[d.pid][k] === own) delete customerReviews[d.pid][k]; });
        showToast('Yorumunuz silindi.', 'success');
        closeReviewForm();
        if (currentProduct) renderDetailExtras(currentProduct);
    } catch (e) { reviewError(e.message || 'Yorum silinemedi.'); }
});

/* Kutu içinde önizleme görselinin "contain" ile gerçekten kapladığı alan */
function previewImageRect($box) {
    const boxW = $box.width(), boxH = $box.height();
    const img = $box.find('.preview-overlay-img')[0];
    const ratio = (img && img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : 0;
    if (!ratio) return { x: 0, y: 0, w: boxW, h: boxH };
    if (boxW / boxH > ratio) {
        const w = boxH * ratio;
        return { x: (boxW - w) / 2, y: 0, w: w, h: boxH };
    }
    const h = boxW / ratio;
    return { x: 0, y: (boxH - h) / 2, w: boxW, h: h };
}

window.updateSocialPreview = function() {
    if (!currentProduct || !currentProduct.isCustomObject) return;
    const objIndex = parseInt($('#custom-object-input').val() || '0');
    const obj = currentProduct.isCustomObject[objIndex];
    if (!obj || (!obj.previewSocialLogo1 && !obj.previewSocialLogo2)) return;

    const s = {
        textColor: $('#custom-text-color').val() || '#000000',
        objColor: $('#custom-obj-color').val() || '#FFFFFF'
    };
    [1, 2].forEach(i => {
        s['plat' + i] = $(`#custom-social-platform-${i}`).val();
        // Kutu boşken önizlemede örnek QR (engrare) göster; sepete giden değer değişmez (addToCart ham girişi okur)
        const ornek = s['plat' + i] === 'web' ? 'engrare.com' : s['plat' + i] === 'whatsapp' ? '05550000000' : 'engrare';
        s['link' + i] = socialUrl(s['plat' + i], $(`#custom-social-link-${i}`).val() || ornek);
    });
    /* Koordinatlar görselin yüzdesi. Görsel kutuya "contain" ile sığdığı için
       kutu oranı görselden farklıysa yanlarda/altta boşluk kalıyor; katmanları
       kutuya değil, görselin gerçekten çizildiği alana göre yerleştiriyoruz. */
    placeSocialOverlays(obj, 'preview', '', s, previewImageRect($('#advanced-2d-preview-box')));
};

$(document).ready(function() {
    $(document).on('click', '.social-icon-btn', function() {
        const target = $(this).closest('.social-icon-row').data('target');
        const plat = $(this).data('plat');
        $(this).siblings().removeClass('active');
        $(this).addClass('active');
        $(`#custom-social-platform-${target}`).val(plat);
        $(`#custom-social-link-${target}`).attr({ placeholder: socialPlaceholder(plat, target), inputmode: plat === 'whatsapp' ? 'tel' : 'text' });
        if(window.updateSocialPreview) window.updateSocialPreview();
    });

    $(document).on('input change', '#custom-social-link-1, #custom-social-link-2', function() {
        if(window.updateSocialPreview) window.updateSocialPreview();
    });
    
    $(document).on('change', '#custom-object-input', function() {
        if(window.updateSocialPreview) window.updateSocialPreview();
        // Seçilen seçenekte yalnız tek simge+QR çifti varsa ikinci satır gizlenir (ve boşaltılır: sepete girmesin)
        if (currentProduct && currentProduct.isCustomObject && currentProduct.isCustomObject[0] && currentProduct.isCustomObject[0].previewSocialQR1) {
            const o = currentProduct.isCustomObject[$(this).val() || 0] || {};
            $('#customization-social-group .social-slot').eq(1).toggle(!!o.previewSocialQR2);
            if (!o.previewSocialQR2) $('#custom-social-link-2').val('');
        }
        
        if (currentProduct && currentProduct.allowText && currentProduct.isCustomObject) {
            const ta = (currentProduct.isCustomObject[$(this).val() || 0] || {}).previewTextArea;
            if (ta) $('.preview-printable-area').css({ top: ta.top, left: ta.left, width: ta.width, height: ta.height });
            if (typeof window.fitTextToContainer === 'function') setTimeout(window.fitTextToContainer, 30);
        }
        if (currentProduct && currentProduct.allowLogo && currentProduct.isCustomObject) {
            const selIdx = $(this).val() || 0;
            const obj = currentProduct.isCustomObject[selIdx];
            if (obj && obj.previewLogoArea) {
                $('.preview-logo-area').css({
                    'top': obj.previewLogoArea.top,
                    'left': obj.previewLogoArea.left,
                    'width': obj.previewLogoArea.width,
                    'height': obj.previewLogoArea.height
                });
            }
        }
    });

    /* Katmanların matrisi kutunun piksel ölçüsüne göre kuruluyor. Kutu stand
       değişiminde 0.2sn'lik geçişle yeniden boyutlandığı için matris eski ölçüde
       kalıp kayıyordu; her boyut değişiminde yeniden kuruyoruz. */
    const previewBox = document.getElementById('advanced-2d-preview-box');
    if (previewBox && window.ResizeObserver) {
        new ResizeObserver(function() {
            if (window.updateSocialPreview) window.updateSocialPreview();
        }).observe(previewBox);
    }

});

/* Yazı kutusunun başlığı, örneği, türü (numaratörde telefon biçimi) */
function setupTextInput(p) {
    const rawLabel = p.customTextLabel || 'Ürün Üzerine Yazılacak Metin';
    const label = rawLabel.charAt(0).toLocaleUpperCase('tr-TR') + rawLabel.slice(1);
    $('#custom-text-label').text(label);
    $('#custom-text-input').attr('placeholder', p.customTextPlaceholder || 'Örn: ENGRARE');
    
    const $textInput = $('#custom-text-input');
    $textInput.off('input.format'); // Yalnızca format handler'ını temizle, preview handler'ına dokunma
    
    if (p.isPhoneNumber || (p.name && p.name.toLowerCase().includes('numaratör'))) {
        $textInput.attr('type', 'tel');
        $textInput.attr('maxlength', '14'); // 11 digits + 3 spaces
        $textInput.on('input.format', function() {
            const formatted = window.formatTurkishPhoneNumber ? window.formatTurkishPhoneNumber(this.value) : this.value;
            if (this.value !== formatted) {
                this.value = formatted;
                $(this).trigger('input.preview');
            }
        });
    } else {
        $textInput.attr('type', 'text');
        // Sunucu da metni 100 karakterle sınırlıyor
        $textInput.attr('maxlength', p.maxlength || 100);
    }
}

/* Panelden tasarlanan (ya da tasarımla değiştirilen) ürünlerde alanların görünürlüğü, başlıkları ve müşteriye
   sorulma sırası (products.js > designToProduct: allowText/allowLogo/sira/etiket). Koddaki ürünlere dokunmaz;
   onların kutusu eski sıralı düzende kalır. */
const SIRA_ALANLAR = ['secenek', 'yazi', 'logo', 'sosyal', 'renk', 'miktar'];
function applyDesignedFields(p) {
    const $box = $('.customization-box');
    const $row = $('#qty-color-row');
    if (!p.designed) {
        $box.removeClass('kutu-sirali').children().css('order', '');
        $row.removeClass('ayri').css('order', '');
        $('#qty-group, #color-group, #customization-text-group, #customization-object-group, #social-note').css('order', '');
        $('#custom-logo-label').contents().first().replaceWith('Logo Seç Veya Yükle ');
        $('#custom-social-label').text('Sosyal Medya QR');
        $('#custom-qty-label').text('Miktar');
        $('#custom-color-label').text('Renk Seçimi');
        return;
    }
    // Görünürlük: tek kaynak tasarımdaki alan açık/kapalı bayrakları
    if (p.allowText) { $('#customization-text-group').show(); setupTextInput(p); } else $('#customization-text-group').hide();
    $('#customization-logo-group').toggle(!!p.allowLogo);
    // Başlıklar
    const et = p.etiket || {};
    $('#custom-object-label').text(et.secenek || optionLabel({ productId: p.id }));
    $('#custom-logo-label').contents().first().replaceWith((et.logo || 'Logo Seç Veya Yükle') + ' ');
    $('#custom-social-label').text(et.sosyal || 'Sosyal Medya QR');
    $('#custom-qty-label').text(et.miktar || 'Miktar');
    $('#custom-color-label').text(et.renk || 'Renk Seçimi');
    // Sıra: kutu dikey esnek düzene geçer, her alanın `order` değeri sıradan gelir
    const sira = (p.sira && p.sira.length === SIRA_ALANLAR.length) ? p.sira : SIRA_ALANLAR;
    const pos = (k) => (sira.indexOf(k) + 1) * 10;
    $box.addClass('kutu-sirali');
    $('#customization-object-group').css('order', pos('secenek'));
    $('#customization-text-group').css('order', pos('yazi'));
    $('#logo-row').css('order', pos('logo'));
    $('#customization-social-group').css('order', pos('sosyal'));
    $('#social-note').css('order', pos('sosyal') + 1);
    // Miktar ve renk yan yana kalır; araya başka alan girdiyse ayrı satırlara ayrılır
    const yanyana = Math.abs(sira.indexOf('renk') - sira.indexOf('miktar')) === 1;
    $row.toggleClass('ayri', !yanyana).css('order', Math.min(pos('renk'), pos('miktar')));
    $('#qty-group').css('order', pos('miktar'));
    $('#color-group').css('order', pos('renk'));
    if (!yanyana) { $('#qty-group').css('order', pos('miktar')); $('#color-group').css('order', pos('renk')); }
}

window.openProductDetail = function(id, pushHistory = true) {
    const p = products.find(x => x.id === id);
    if(!p) return;

    if (initialRoutingDone && activePageId === '#product-detail-page' && currentProduct && currentProduct.id !== p.id) {
        savePageScroll(activeScrollKey, window.scrollY || window.pageYOffset || 0);
    }
    
    currentProduct = p;
    window.olcumOlay && olcumOlay('view_item');
    window.trackEvent && trackEvent('view_item', { currency: 'TRY', value: p.price, items: [{ item_id: String(p.id), item_name: p.name, price: p.price }] });
    
    // Main Carousel
    const $carousel = $('#detail-main-carousel');
    $carousel.stop(true, true);
    $carousel.empty();
    
    // Thumbnails
    const $thumbs = $('#detail-thumbnails');
    $thumbs.empty();

    const slides = [], thumbs = [];
    if(p.images && p.images.length > 0) {
        p.images.forEach((imgObj, idx) => {
            slides.push(`
                <div style="position: relative; min-width: 100%; height: 100%; scroll-snap-align: start;">
                    <img src="${imgObj.src}" loading="${idx === 0 ? 'eager' : 'lazy'}" decoding="async" style="width: 100%; height: 100%; object-fit: cover;">
                </div>
            `);
            thumbs.push(`<img src="${imgObj.src}" class="product-thumb" data-idx="${idx}" loading="lazy" decoding="async" fetchpriority="low" onclick="changeMainImage(${idx})" style="width: 70px; height: 70px; object-fit: cover; border-radius: 8px; cursor: pointer; border: 2px solid ${idx===0?'var(--accent)':'transparent'}; opacity: ${idx===0?'1':'0.6'}; transition: border-color .2s, opacity .2s;">`);
        });
        $carousel.html(slides.join(''));
        $thumbs.html(thumbs.join(''));
    } else {
        // Görseli olmayan ürün: marka logosu kırpılmadan gösterilir
        $carousel.append(`<img src="./content/images/engrare_logo_elegant.png" alt="Engrare" style="min-width: 100%; height: 100%; object-fit: contain; scroll-snap-align: start;">`);
    }
    galeriSifirla(p);   // canlı önizleme / 3B örnek kapalı, fotoğraflar görünür (2026-12-02)

    // Scroll senkronizasyonu — kare başına en fazla bir kez çalışır
    let carouselRaf = 0;
    $carousel.off('scroll').on('scroll', function() {
        if (carouselRaf) return;
        carouselRaf = requestAnimationFrame(() => { carouselRaf = 0; syncCarouselUi(); });
    });

    function syncCarouselUi() {
        const width = $carousel.width();
        if (!width || width <= 0) return;

        const scrollLeft = $carousel.scrollLeft();
        const maxScroll = $carousel[0].scrollWidth - width;
        const idx = Math.round(scrollLeft / width);
        $('.product-thumb').css({'border-color': 'transparent', 'opacity': '0.6'});
        $(`.product-thumb[data-idx="${idx}"]`).css({'border-color': 'var(--accent)', 'opacity': '1'});
        
        // Ok tuşlarının görünürlüğünü ayarla
        if (scrollLeft <= 2) {
            $('#carousel-prev').css({ 'opacity': '0.3', 'pointer-events': 'none' });
        } else {
            $('#carousel-prev').css({ 'opacity': '1', 'pointer-events': 'auto' });
        }
        
        // Çok küçük kayma (rounding) hatalarını önlemek için 2px tolerans
        if (scrollLeft >= maxScroll - 2) {
            $('#carousel-next').css({ 'opacity': '0.3', 'pointer-events': 'none' });
        } else {
            $('#carousel-next').css({ 'opacity': '1', 'pointer-events': 'auto' });
        }
    }

    // Fare (Mouse) ile Sürükleyip Kaydırma (Drag to scroll)
    $carousel.css({'cursor': 'grab', 'user-select': 'none'});
    
    // Carousel Ok Tuşları — .off() olmadan her ürün açılışında handler birikiyordu
    $('#carousel-prev').off('click.carousel').on('click.carousel', function() {
        const $carousel = $('#detail-main-carousel');
        const width = $carousel.width();
        const currentIdx = Math.round($carousel.scrollLeft() / width);
        if(currentIdx > 0) window.changeMainImage(currentIdx - 1);
    });
    $('#carousel-next').off('click.carousel').on('click.carousel', function() {
        const $carousel = $('#detail-main-carousel');
        const width = $carousel.width();
        const maxIdx = currentProduct.images.length - 1;
        const currentIdx = Math.round($carousel.scrollLeft() / width);
        if(currentIdx < maxIdx) window.changeMainImage(currentIdx + 1);
    });

    // Tarayıcının varsayılan görsel sürükleme (hayalet görsel) davranışını kapat
    $carousel.find('img').on('dragstart', function(e) { e.preventDefault(); });

    let isDown = false;
    let startX;
    let scrollLeftPos;

    $carousel.off('mousedown mouseleave mouseup mousemove');
    $carousel.on('mousedown', function(e) {
        isDown = true;
        $carousel.css('cursor', 'grabbing');
        startX = e.pageX - $carousel.offset().left;
        scrollLeftPos = $carousel.scrollLeft();
        // Sürüklerken snap ve CSS yumuşak kaydırmasını kapat (ağırlık hissini yaratan bu)
        $carousel.css({
            'scroll-snap-type': 'none',
            'scroll-behavior': 'auto'
        }); 
    });
    $carousel.on('mouseleave', function() {
        if (!isDown) return;
        isDown = false;
        $carousel.css({
            'cursor': 'grab',
            'scroll-snap-type': 'x mandatory',
            'scroll-behavior': 'smooth',
            'transform': 'translateX(0px)'
        });
        
        const scrollLeft = $carousel.scrollLeft();
        const width = $carousel.width();
        const nearestIdx = Math.round(scrollLeft / width);
        $carousel.animate({ scrollLeft: width * nearestIdx }, 200);
    });
    
    $carousel.on('mouseup', function() {
        if (!isDown) return;
        isDown = false;
        $carousel.css({
            'cursor': 'grab',
            'scroll-snap-type': 'x mandatory',
            'scroll-behavior': 'smooth',
            'transform': 'translateX(0px)'
        });
        
        const scrollLeft = $carousel.scrollLeft();
        const width = $carousel.width();
        const nearestIdx = Math.round(scrollLeft / width);
        $carousel.animate({ scrollLeft: width * nearestIdx }, 200);
    });
    
    $carousel.on('mousemove', function(e) {
        if(!isDown) return;
        e.preventDefault();
        const x = e.pageX - $carousel.offset().left;
        const walk = (x - startX) * 1.5; 
        const currentScroll = $carousel.scrollLeft();
        const maxScroll = $carousel[0].scrollWidth - $carousel.width();
        const nextScroll = currentScroll - walk;

        if (nextScroll < 0) {
            // Sola dayandı
            $carousel.css('transform', `translateX(${-nextScroll / 3}px)`);
            $carousel.scrollLeft(0);
        } else if (nextScroll > maxScroll) {
            // Sağa dayandı
            const over = nextScroll - maxScroll;
            $carousel.css('transform', `translateX(${-over / 3}px)`);
            $carousel.scrollLeft(maxScroll);
        } else {
            $carousel.css('transform', `translateX(0px)`);
            $carousel.scrollLeft(nextScroll);
        }
        startX = x;
    });

    $('#detail-title, #mobile-detail-title').text(p.name);
    $('#detail-desc, #mobile-detail-desc').text(p.desc);
    // Sekme başlığı ve açıklama switchPage'de (geri dönüşte de güncellensin)
    if (!currentBoyUrun || currentBoyUrun !== p.id) { seciliBoy = p.boyVarsayilan || null; currentBoyUrun = p.id; }   // aynı ürüne dönünce seçilen boy korunur
    sepetBtnGuncelle();
    setTopPrice(fiyatGorunumu(p));
    renderBoySecim(p);
    reviewsExpanded = false;
    if (reviewDraft) closeReviewForm();
    if (reviewMail) closeReviewMail();
    renderDetailExtras(p);
    // Ek hazır logolar yalnızca kartvizit standında (stand tipi seçimi olan ürün)
    $('.logo-extra').css('display', p.isCustomObject ? 'flex' : 'none');

    // Ürün özelleştirme alanlarını yönetme
    if (p.isCustomObject) {
        $('#customization-object-group').show();
        const $objTabs = $('#custom-object-tabs');
        const $objInput = $('#custom-object-input');
        $objTabs.empty();
        p.isCustomObject.forEach((obj, idx) => {
            // "1 Kartvizit Bölmeli" -> "1 Bölmeli": üç seçenek telefonda tek satıra sığsın
            const kisa = obj.objectName.replace(/\s*Kartvizit\s*/i, ' ').trim();
            $objTabs.append(`<button type="button" class="custom-object-tab${idx === 0 ? ' active' : ''}" data-value="${idx}" title="${obj.objectName}">${kisa}</button>`);
        });

        $objInput.val(0);
        // Tek seçenekli (panelden tasarlanan) ürünlerde seçici gereksiz
        $('#customization-object-group').toggle(p.isCustomObject.length > 1);
        $('#custom-object-label').text(optionLabel({ productId: p.id }));

        $objTabs.find('.custom-object-tab').on('click', function() {
            $objTabs.find('.custom-object-tab').removeClass('active');
            $(this).addClass('active');
            $objInput.val($(this).data('value')).trigger('change');
        });
        
        $('#customization-text-group').hide();
        if (p.allowLogo) $('#customization-logo-group').show();
        else $('#customization-logo-group').hide();
        
        if (p.isCustomObject && p.isCustomObject[0] && p.isCustomObject[0].previewSocialLogo1) {
            $('#customization-social-group').show();
            // Yalnız tek simge+QR çifti olan ürünlerde ikinci satır gizlenir (stand: iki çift)
            $('#customization-social-group .social-slot').eq(1).toggle(!!p.isCustomObject[0].previewSocialQR2);
            $('#custom-social-platform-1').val('instagram');
            $('#custom-social-link-1').val('').attr({ placeholder: socialPlaceholder('instagram', 1), inputmode: 'text' });
            $('#custom-social-platform-2').val('whatsapp');
            $('#custom-social-link-2').val('').attr({ placeholder: socialPlaceholder('whatsapp', 2), inputmode: 'tel' });
            $('.social-icon-row[data-target="1"] .social-icon-btn').removeClass('active');
            $('.social-icon-row[data-target="1"] .social-icon-btn[data-plat="instagram"]').addClass('active');
            $('.social-icon-row[data-target="2"] .social-icon-btn').removeClass('active');
            $('.social-icon-row[data-target="2"] .social-icon-btn[data-plat="whatsapp"]').addClass('active');
        } else {
            $('#customization-social-group').hide();
        }
    } else if (p.disableTextInput) {
        $('#customization-object-group').hide();
        $('#customization-text-group').hide();
        $('#customization-logo-group').hide();
        $('#customization-social-group').hide();
    } else if (p.isCustomText === false) {
        $('#customization-object-group').hide();
        $('#customization-social-group').hide();
        // isCustomText: false — yazı girişini gizle
        $('#customization-text-group').hide();
        if (p.allowLogo) {
            $('#customization-logo-group').show();
        } else {
            $('#customization-logo-group').hide();
        }
        // 2D önizlemede yazıyı gizle
        $('.preview-dynamic-text').text('');
    } else {
        $('#customization-social-group').hide();
        $('#customization-object-group').hide();
        $('#customization-text-group').show();

        if (p.allowLogo) {
            $('#customization-logo-group').show();
        } else {
            $('#customization-logo-group').hide();
        }
        
        setupTextInput(p);
    }
    
    applyDesignedFields(p);
    // "sipariş sonrası tamamlayabilirsiniz" notu yalnız sosyal QR alanı içindir (figürde bağlamsız kalıyordu)
    $('#social-note').toggleClass('portre-gizle', !!p.portre || !!p.figur || $('#customization-social-group').css('display') === 'none');
    $('#custom-color-label').text(p.portre ? 'Baskı Rengi' : ($('#custom-color-label').text() || 'Renk Seçimi'));
    $('#color-group').toggleClass('portre-gizle', !!p.figur);   // renkli figürde renk seçimi yok: renkler yapay zekâdan gelir, filament paletine indirgenir
    aiPanelAc(p);

    // Formu ve galeri pozisyonunu temizle
    $('#custom-text-input').val('');
    $('#quantity-input').val(1);
    $('.preview-dynamic-text').css('font-family', "'AGENCYB', sans-serif");

    $('#custom-text-color').val('#FBC02D');
    $('#custom-obj-color').val('#222222');
    
    // Temizle Logo (Varsayılan yüklemesi aşağıda yapılacak)
    // Dosya girişi sıfırlandığı için yüklenen logo balonu ve seçili logo da sıfırlanmalı;
    // aksi halde sepete dosya yerine megabaytlarca base64 veri yazılıyordu.
    $('#custom-logo-input').val('');
    $('#custom-uploaded-bubble').hide().removeAttr('data-src').removeClass('active');
    $('#custom-uploaded-img').attr('src', '');
    $('#logo-jpeg-note').hide();
    $('.logo-bubble').css('border-color', 'var(--border)').removeClass('active');
    $('.default-logo-bubble').first().css('border-color', 'var(--primary)').addClass('active');
    $('.preview-dynamic-logo').attr('data-active-logo', DEFAULT_LOGO);
    
    
    // 2D Preview Box Reset
    if (p.disableTextInput || p.isCustomText === false) {
        $('.advanced-2d-preview-container').hide();
    } else {
        $('.advanced-2d-preview-container').show();
        $('#design-hint-text').text(p.isCustomObject ? 'Kendi Standını Tasarla (Canlı Önizleme)' : 'Kendi Ürününü Tasarla (Canlı Önizleme)');
        const defaultText = (p.noText || (p.isCustomObject && !p.allowText)) ? '' : (p.customTextPlaceholderPreview || 'ENGRARE');
        const defaultSize = p.fixedTextSize || 51;
        $('.preview-dynamic-text').text(defaultText).css({
            'color': '#FBC02D',
            'font-size': defaultSize + 'px',
            'text-align': 'center'
        });
        // Auto scale
        
        const textArea = (p.isCustomObject && p.isCustomObject[0] && p.isCustomObject[0].previewTextArea) || p.previewTextArea || { top: '15%', left: '10%', width: '80%', height: '70%' };
        $('.preview-printable-area').css({
            'top': textArea.top,
            'left': textArea.left,
            'width': textArea.width,
            'height': textArea.height,
            'justify-content': 'center',
            'border': (p.isDashedLine === true) ? '2px dashed rgba(0, 0, 0, 0.5)' : 'none'
        });
        
        if (p.allowLogo) {
            let logoArea = p.previewLogoArea || { top: '15%', left: '10%', width: '80%', height: '70%' };
            if (p.isCustomObject) {
                const selIdx = $('#custom-object-input').val() || 0;
                if (p.isCustomObject[selIdx] && p.isCustomObject[selIdx].previewLogoArea) {
                    logoArea = p.isCustomObject[selIdx].previewLogoArea;
                }
            }
            $('.preview-logo-area').css({
                'display': 'flex',
                'top': logoArea.top,
                'left': logoArea.left,
                'width': logoArea.width,
                'height': logoArea.height,
                'border': (p.isDashedLine === true) ? '2px dashed rgba(0, 0, 0, 0.5)' : 'none'
            });
            
            // Varsayılan logoyu yükle
            const defaultLogo = DEFAULT_LOGO;
            applyLogoLayer(defaultLogo, '#FBC02D');
            $('.preview-dynamic-logo').show();
            
        } else {
            $('.preview-logo-area').hide();
            $('.preview-dynamic-logo').hide().css('mask-image', 'none').css('-webkit-mask-image', 'none');
        }
        
        // Boyutlandırma tetiklemesini containerlar görünür olduktan SONRA yap ki tarayıcı mask-size'ı doğru hesaplasın.
        setTimeout(() => { if(typeof window.fitTextToContainer === 'function') window.fitTextToContainer(); }, 10);
        
        const initialC1 = (p.colors && p.colors[0]) ? p.colors[0].color1 : '#FBC02D';
        const initialC2 = (p.colors && p.colors[0] && p.colors[0].color2) ? p.colors[0].color2 : initialC1;
        
        $('#custom-text-color').val(initialC1);
        $('#custom-obj-color').val(initialC2);
        $('.preview-object-color-layer').css('background-color', initialC2);
        $('.preview-dynamic-text').css('color', initialC1);
        $('.preview-dynamic-logo[data-raster!="1"]').css('background-color', initialC1);

        // Önceki ürünün görseli, bu ürününki hazırlanana kadar görünmesin
        clearPreview(document.getElementById('preview-overlay-img'));
        if (p.isCustomObject) {
            const objObj = p.isCustomObject[0] || {};
            window.applyFilterToPreview(p.id, initialC1, objObj);
            if(objObj.previewSocialLogo1) {
                setTimeout(() => { if(typeof window.updateSocialPreview === 'function') window.updateSocialPreview(); }, 100);
            } else {
                $('.preview-social-qr-area, .preview-social-logo-area').hide();
            }
            // Diğer standlar boşta hazırlansın: seçilince beklemeden çizilsin
            prepareSoon(p.isCustomObject.slice(1).map(o => ({ src: o.src, mask: o.mask })));
        } else {
            $('.preview-social-qr-area, .preview-social-logo-area').hide();
            window.applyFilterToPreview(p.id, initialC1);
        }
        /* Önizleme yazısı ilk açılışta yazı tipi (AGENCYB) inmeden yedek yazı tipiyle
           ölçülüyor, yazı tipi gelince küçük kalıyordu: yüklenince yeniden sığdır. */
        if (document.fonts && document.fonts.load) {
            document.fonts.load("1em 'AGENCYB'").then(() => {
                if (currentProduct === p && typeof window.fitTextToContainer === 'function') window.fitTextToContainer();
            }, () => {});
        }
    }
    
    // Ok tuşlarının ilk durumunu ayarla (başta en soldayız)
    $('#carousel-prev').css({ 'opacity': '0.3', 'pointer-events': 'none' });
    if(p.images && p.images.length > 1) {
        $('#carousel-next').css({ 'opacity': '1', 'pointer-events': 'auto' });
    } else {
        $('#carousel-next').css({ 'opacity': '0.3', 'pointer-events': 'none' });
    }

    // Call our new color generation logic
    if (typeof renderColorCombinations === 'function') {
        renderColorCombinations(p);
    }

    switchPage('#product-detail-page', false);
    akisGuncelle();   // içinde syncNavPill
    
    if (pushHistory) {
        const slug = slugify(p.name);
        window.history.pushState({ page: '#product-detail-page', productId: p.id }, "", window.location.pathname + '?detail=' + slug);
    }
};

window.changeMainImage = function(idx) {
    const $carousel = $('#detail-main-carousel');
    if (!$carousel.length) return;
    $('.product-thumb').css({'border-color': 'transparent', 'opacity': '0.6'});
    $(`.product-thumb[data-idx="${idx}"]`).css({'border-color': 'var(--accent)', 'opacity': '1'});
    // Figürde 3D mod açıksa 3D modda kalıp tıklanan örneğin 3B modeline geçer
    if (window.figurOrnekSec && window.figurOrnekSec(idx)) return;
    // Fotoğrafa geçiş: canlı önizleme kapanır (galeri kutusu fotoğraf moduna döner)
    canliAc(false);
    const width = $carousel.width();
    if (width > 0) {
        $carousel.scrollLeft(width * idx);
    }
};

/* Doğrulama hatasında: mesaj eksik alanın hemen altında (yandan kayan toast değil) + alana kaydır
   (üst menüdeki "Sepete Ekle" hapından basıldıysa alan ekranda değildir). Görünür alan yoksa toast'a düşer */
function clearFieldMsg() {
    clearTimeout(clearFieldMsg.t);
    $('.field-msg').remove();
}
$(document).on('input change', '.customization-box input, .customization-box select', clearFieldMsg);

function addRejected(message, fieldSel, kod) {
    window.olcumOlay && olcumOlay('sepet_hata_' + kod);
    clearFieldMsg();
    const el = $(fieldSel).filter(':visible')[0];
    if (!el) {
        showToast(message, "error");
        return false;
    }
    const $el = $(el);
    // Sosyal medya standı: alanlar yarım genişlikte iki sütunda; mesaj iki kutunun altında tam genişlikte
    const $slots = $el.closest('.social-slots');
    $('<div class="field-msg" role="alert"></div>').text(message).insertAfter($slots.length ? $slots : $el);
    clearFieldMsg.t = setTimeout(clearFieldMsg, 8000);
    // Odak (focus) bilerek verilmez: telefonda klavyeyi açıp alanı altında bırakıyordu
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $(fieldSel).filter(':visible').each(function() {
        const $f = $(this);
        $f.removeClass('attn-error');
        void this.offsetWidth;
        $f.addClass('attn-error');
        setTimeout(() => $f.removeClass('attn-error'), 2600);
    });
    return false;
}

/* Sepete eklendiyse true döner (menü hapı geri bildirimi için) */
/* GA4 e-ticaret ürün nesnesi */
function gaItem(i) {
    return { item_id: String(i.productId), item_name: i.name, price: i.price, quantity: i.quantity || 1 };
}

/* 3B büst (ürün 4): sepete, biten üretim işiyle birlikte eklenir; fiyat/kişi sayısı sunucuda yeniden doğrulanır (attachPortre) */
function addPortreToCart() {
    const sec = portreModul && portreModul.portreSecim();
    if (!sec) {
        const bekliyor = portreModul && portreModul.portreBekliyor();
        return addRejected(bekliyor ? 'Büstünüz hâlâ oluşturuluyor, hazır olunca sepete ekleyebilirsiniz.' : 'Önce fotoğrafınızı yükleyip "3D Büstümü Oluştur" düğmesine basın.', '#portre-panel', 'portre_yok');
    }
    const p = currentProduct;
    const item = {
        id: Date.now(), productId: p.id, name: p.name, price: p.price,
        image: { src: sec.cizgiUrl || p.images[0].src },
        customText: '', font: "'AGENCYB', sans-serif",
        textColor: $('#custom-text-color').val(), objColor: $('#custom-obj-color').val(),
        quantity: clampQty($('#quantity-input').val()), textSize: 'Auto', textAlign: 'center',
        selectedObject: sec.kisi === 2 ? 'Çift Büst (Sevgililer)' : 'Tek Kişilik Büst',
        portreJob: sec.jobId, portreKisi: sec.kisi, portreYazi: sec.yazi || '', portreKaide: sec.kaide || '', portreCizgi: sec.cizgiUrl || null
    };
    cart.push(item);
    window.olcumOlay && olcumOlay('add_to_cart');
    window.trackEvent && trackEvent('add_to_cart', { currency: 'TRY', value: item.price * item.quantity, items: [gaItem(item)] });
    saveCart(); renderCart(); ensureGuestSession();
    showToast('Büstünüz sepete eklendi', 'success');
    return true;
}

/* Renkli 3D figür (ürün 5): sepete, biten üretim işiyle birlikte eklenir (kalem portreJob taşır; sunucu işi ve fiyatı yeniden doğrular: attachPortre) */
function addFigurToCart() {
    const sec = figurModul && figurModul.figurSecim();
    if (!sec) {
        const bekliyor = figurModul && figurModul.figurBekliyor();
        return addRejected(bekliyor ? 'Figürünüz hâlâ oluşturuluyor, hazır olunca sepete ekleyebilirsiniz.' : 'Önce figürünüzü anlatıp "Renkli Figürümü Oluştur" düğmesine basın.', '#figur-panel', 'figur_yok');
    }
    const p = currentProduct;
    const item = {
        id: Date.now(), productId: p.id, name: p.name, price: fiyatGorunumu(p).price,
        ...(p.boylar ? { boy: boyBul(p, seciliBoy).cm } : {}),
        image: { src: sec.cizgiUrl || p.images[0].src },
        customText: '', font: "'AGENCYB', sans-serif",
        textColor: '#FFFFFF', objColor: '#FFFFFF',
        quantity: clampQty($('#quantity-input').val()), textSize: 'Auto', textAlign: 'center',
        selectedObject: 'Renkli Figür',
        portreJob: sec.jobId, portreKisi: 1, portreYazi: '', portreKaide: sec.kaide || '', portreCizgi: sec.cizgiUrl || null
    };
    cart.push(item);
    window.olcumOlay && olcumOlay('add_to_cart');
    window.trackEvent && trackEvent('add_to_cart', { currency: 'TRY', value: item.price * item.quantity, items: [gaItem(item)] });
    saveCart(); renderCart(); ensureGuestSession();
    showToast(item.boy ? `Figürünüz ${item.boy} cm olarak sepete eklendi` : 'Figürünüz sepete eklendi', 'success');
    return true;
}

async function addToCart() {
    if(!currentProduct) return false;
    if (currentProduct.figur) return addFigurToCart();
    if (currentProduct.portre) return addPortreToCart();

    const text = $('#custom-text-input').val().trim();
    const qty = clampQty($('#quantity-input').val());
    const font = "'AGENCYB', sans-serif";
    const textColor = $('#custom-text-color').val();
    const objColor = $('#custom-obj-color').val();
    const textSize = 'Auto';
    const textAlign = 'center';
    
    const selectedObjectIdx = currentProduct.isCustomObject ? $('#custom-object-input').val() : null;
    const selectedObjectName = selectedObjectIdx !== null && currentProduct.isCustomObject[selectedObjectIdx] 
        ? currentProduct.isCustomObject[selectedObjectIdx].objectName 
        : null;
    
    const logoFile = $('#custom-logo-input').length > 0 ? $('#custom-logo-input')[0].files[0] : null;
    const isLogoVisible = $('#preview-dynamic-logo').is(':visible');
    
    const isPhoneProduct = currentProduct.isPhoneNumber || (currentProduct.name && currentProduct.name.toLowerCase().includes('numaratör'));
    if (isPhoneProduct) {
        let cleanDigits = text.replace(/\D/g, '');
        if (cleanDigits.length > 0 && !cleanDigits.startsWith('0')) {
            cleanDigits = '0' + cleanDigits;
        }
        
        // Boş numara engel değil (aranıp sorulur); yarım/yanlış girilmişse uyarılır
        if (cleanDigits.length > 0 && (cleanDigits.length < 11 || !cleanDigits.startsWith('0'))) {
            return addRejected("Lütfen 11 haneli geçerli bir telefon numarası giriniz (Örn: 05XX XXX XX XX veya 0212 XXX XX XX).", '#custom-text-input', 'telefon_gecersiz');
        }
    }

    // Eksik bilgi (yazı, QR) hata sebebi değil: boş bırakılan her şey sipariş sonrası arayıp sorulur; yalnız yanlış girilen uyarılır

    // WhatsApp numarası geçerli bir telefona çevrilemiyorsa QR boş çıkardı
    if ($('#customization-social-group').is(':visible')) {
        const kotu = [1, 2].filter(i => $(`#custom-social-link-${i}`).val().trim() && $(`#custom-social-platform-${i}`).val() === 'whatsapp' && !socialUrl('whatsapp', $(`#custom-social-link-${i}`).val()));
        if (kotu.length) return addRejected("Lütfen geçerli bir WhatsApp numarası girin (örn. 0532 123 45 67).", kotu.map(i => `#custom-social-link-${i}`).join(','), 'whatsapp_gecersiz');
    }

    const finalText = (isPhoneProduct && typeof window.formatTurkishPhoneNumber === 'function')
        ? window.formatTurkishPhoneNumber(text)
        : text;

    // Sağ QR boşsa kaleme hiç girmez (sepet, sipariş ve önizleme yalnız sol QR'ı gösterir)
    const social2 = $('#customization-social-group').is(':visible') && $('#custom-social-link-2').val().trim() !== '';

    const item = {
        id: Date.now(),
        productId: currentProduct.id,
        name: currentProduct.name,
        price: currentProduct.price,
        image: currentProduct.images[0],
        customText: finalText,
        font: font,
        textColor: textColor,
        objColor: objColor,
        quantity: qty,
        textSize: textSize,
        textAlign: textAlign,
        selectedObject: selectedObjectName,
        socialPlatform1: $('#customization-social-group').is(':visible') ? $('#custom-social-platform-1').val() : null,
        socialLink1: $('#customization-social-group').is(':visible') ? socialUrl($('#custom-social-platform-1').val(), $('#custom-social-link-1').val()) : null,
        socialPlatform2: social2 ? $('#custom-social-platform-2').val() : null,
        socialLink2: social2 ? socialUrl($('#custom-social-platform-2').val(), $('#custom-social-link-2').val()) : null
    };
    
    const activeLogoSrc = $('#preview-dynamic-logo').attr('data-active-logo');
    if (isLogoVisible && activeLogoSrc) {
        if ($('#custom-uploaded-bubble').hasClass('active') && logoFile) {
            showToast("Logo yükleniyor...", "info");
            const $btn = $('#add-to-cart');
            $btn.prop('disabled', true).css('opacity', '0.7');
            try {
                // Storage kuralları oturum ister: giriş yoksa misafir (anonim) oturum aç
                let user = await authReady();
                if (!user) user = (await signInAnonymously(auth)).user;
                const ext = LOGO_TYPES[logoFile.type] || 'png';
                const fileName = `logos/cart_${item.id}_${Math.random().toString(36).substring(2)}.${ext}`;
                await storageReady();
                const sRef = storageRef(storage, fileName);
                await appCheckReady();
                await uploadBytes(sRef, logoFile, { contentDisposition: 'attachment', customMetadata: { owner: user.uid } });
                item.logoUrl = await getDownloadURL(sRef);
                item.logoStoragePath = fileName;
            } catch (error) {
                showToast("Logo yükleme hatası", "error");
                window.olcumOlay && olcumOlay('sepet_hata_logo_yukleme');
                $btn.prop('disabled', false).css('opacity', '1');
                return false;
            }
            $btn.prop('disabled', false).css('opacity', '1');
        } else {
            item.logoUrl = activeLogoSrc;
        }
    }
    cart.push(item);
    window.olcumOlay && olcumOlay('add_to_cart');
    window.trackEvent && trackEvent('add_to_cart', { currency: 'TRY', value: item.price * item.quantity, items: [gaItem(item)] });
    saveCart();
    renderCart();
    ensureGuestSession();

    // Zarif animasyonlu "Sepete Eklendi" geri bildirimi (sayfa değiştirmez)
    const $btn = $('#add-to-cart');
    if ($btn.data('addedTimer')) clearTimeout($btn.data('addedTimer'));
    $btn.prop('disabled', true)
        .addClass('is-added')
        .html(`
            <span class="added-btn-content">
                <span class="added-icon-ring">
                    <svg class="added-check-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M5 13l4 4L19 7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                </span>
                <span class="added-btn-text">Sepete Eklendi</span>
            </span>
        `);

    const timer = setTimeout(function() {
        $btn.removeClass('is-added')
            .prop('disabled', false)
            .html(sepetBtnHtml());
        $btn.removeData('addedTimer');
    }, 1800);
    $btn.data('addedTimer', timer);
    playAddedAnimation(item);
    return true;
}

/* Sepete eklenince: ürün küçük resmi sepet simgesine uçar, simge titrer, ardından simgeyi gösteren kısa "Sepete Git" balonu çıkar
   (düğme 1,8 sn sonra eski haline dönüyor; "şimdi ne yapacağım?" kalmasın). Telefonda hedef alt menü, masaüstünde üst menüdeki Sepet. */
let addedBarTimer = null;
const gorunur = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
function cartTarget() {
    const m = document.querySelector('.bottom-nav-item[data-target="#checkout-page"]');
    if (m && gorunur(m)) return m.querySelector('i') || m;
    return document.querySelector('.nav-menu li[data-target="#checkout-page"]');
}

function placeAddedBar(bar, tgt) {
    const r = tgt.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const alta = r.top > vh / 2;
    bar.classList.toggle('up', !alta);
    // Alttaysa balon alt çubuğun üst kenarının biraz üstünde durur, yalnız ok çubuğa biner ve simgeyi gösterir
    const nav = alta && tgt.closest('.bottom-nav-bar');
    const ust = nav ? nav.getBoundingClientRect().top : r.top;
    const w = bar.offsetWidth, cx = r.left + r.width / 2;
    const left = Math.min(Math.max(cx - w / 2, 10), vw - w - 10);
    bar.style.left = left + 'px';
    bar.style.setProperty('--ax', (cx - left) + 'px');
    // Hep üstten konumlanır (alt çubuğun kendi ölçüsüyle aynı koordinat): telefon tarayıcılarında görünür yükseklik
    // (adres çubuğu/hareket çubuğu) ile clientHeight uyuşmayınca bottom hesabı balonu çubuğa gömüyordu
    bar.style.bottom = 'auto';
    bar.style.top = (alta ? ust - bar.offsetHeight - 8 : r.bottom + 12) + 'px';
}

function showCartAddedBar(tgt) {
    let $bar = $('#cart-added-bar');
    if (!$bar.length) {
        $bar = $('<div id="cart-added-bar" role="status"><span class="cab-text"><i class="fa-solid fa-circle-check"></i> Sepete eklendi</span><button type="button" class="cab-go">Sepete Git →</button></div>').appendTo('body');
        $bar.find('.cab-go').on('click', () => { $bar.removeClass('show'); document.body.classList.remove('cart-bar-on'); switchPage('#checkout-page'); });
    }
    placeAddedBar($bar[0], tgt);
    void $bar[0].offsetWidth;
    $bar.addClass('show');
    document.body.classList.add('cart-bar-on');
    // Görünürken her karede yeniden konumla: alt çubuk/adres çubuğu oynarsa balon ve ok onu izler
    const izle = () => { if ($bar.hasClass('show')) { placeAddedBar($bar[0], tgt); requestAnimationFrame(izle); } };
    requestAnimationFrame(izle);
    clearTimeout(addedBarTimer);
    addedBarTimer = setTimeout(() => { $bar.removeClass('show'); document.body.classList.remove('cart-bar-on'); }, 5000);
}

function playAddedAnimation(item) {
    const tgt = cartTarget();
    if (!tgt) return;
    const landed = () => {
        const $badges = $('#cart-badge, #mobile-cart-badge');
        $badges.removeClass('badge-bump');
        if ($badges[0]) void $badges[0].offsetWidth;
        $badges.addClass('badge-bump');
        // Yalnız simge titrer (tüm menü öğesi büyüyünce alt çubuktan taşıyordu)
        $(tgt).addClass('cart-hit');
        setTimeout(() => $(tgt).removeClass('cart-hit'), 600);
        showCartAddedBar(tgt);
    };
    // Hareket azaltma tercihi olan kullanıcıya uçuş yok, balon hemen çıkar
    if (matchesMedia('(prefers-reduced-motion: reduce)') || !document.body.animate) return landed();
    const $btn = $('#add-to-cart');
    const src = ($btn[0] && gorunur($btn[0]) && $btn[0].getBoundingClientRect().bottom > 0 && $btn[0].getBoundingClientRect().top < innerHeight)
        ? $btn[0] : document.querySelector('.nav-lookup-pill');
    if (!src) return landed();
    const s = src.getBoundingClientRect(), t = tgt.getBoundingClientRect();
    const size = 54, sx = s.left + s.width / 2 - size / 2, sy = s.top + s.height / 2 - size / 2;
    const tx = t.left + t.width / 2 - size / 2, ty = t.top + t.height / 2 - size / 2;
    const dot = document.createElement('div');
    dot.className = 'fly-dot';
    const img = document.createElement('img');
    img.alt = '';
    const kaynak = item.image && typeof item.image === 'object' ? item.image.src : item.image;
    img.src = safeUrl(kaynak) || './content/images/engrare_logo_elegant_s.webp';
    dot.appendChild(img);
    document.body.appendChild(dot);
    // Yay: ortada yukarı kalkıp sepete iner, giderken küçülür
    const midX = (sx + tx) / 2, midY = Math.min(sy, ty) - 70;
    const anim = dot.animate([
        { transform: `translate(${sx}px, ${sy}px) scale(1)`, opacity: 1, offset: 0 },
        { transform: `translate(${midX}px, ${midY}px) scale(0.8)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${tx}px, ${ty}px) scale(0.22)`, opacity: 0.85, offset: 1 }
    ], { duration: 720, easing: 'cubic-bezier(0.45, 0, 0.55, 1)', fill: 'forwards' });
    const bitti = () => { dot.remove(); landed(); };
    anim.onfinish = bitti;
    anim.oncancel = bitti;
}
const matchesMedia = q => window.matchMedia && window.matchMedia(q).matches;

/* Mobil üst bar hapı artık statik WhatsApp tuşudur; eski dinamik syncNavPill çağrıları boşa çıkar */
function syncNavPill() {}

let cartUid = null; // sepetin hesapla eşitlendiği üye (syncCart)

function saveCart(syncRemote = true) {
    try {
        localStorage.setItem('engrare_cart', JSON.stringify(cart));
    } catch (e) {
        console.error("Sepet kaydedilemedi:", e);
        showToast("Sepet kaydedilemedi. Tarayıcı depolama alanı dolu olabilir.", "error");
    }
    // JSON turu: RTDB undefined alan kabul etmiyor
    if (cartUid && syncRemote) set(ref(db, `users/${cartUid}/cart`), JSON.parse(JSON.stringify(cart))).catch(() => {});
    $('#cart-badge').text(cart.length);
    $('#mobile-cart-badge').text(cart.length);
}

/* Üyenin sepeti hesabında (users/<uid>/cart) durur, localStorage onun aynasıdır.
   engrare_cart_owner yerel sepetin hangi üyeye ait olduğunu tutar; yoksa sepet misafirindir.
   Giriş: misafir sepeti hesaptakine eklenir. Çıkış (hangi sayfadan olursa): yerel sepet silinir.
   Sipariş tamamlanınca hesaptaki sepeti sunucu siler (createOrder / finalizeIyzicoPayment). */
async function syncCart(uid, anon) {
    const owner = localStorage.getItem('engrare_cart_owner');
    cartUid = null;
    if (uid && anon) {
        // Misafir (anonim oturum): yerel sepet esas, hesabına da yazılır (panelde görünür, sipariş verilince sunucu siler).
        // Kayıtlı üyeden kalan yerel sepet misafire geçmez.
        if (owner) {
            localStorage.removeItem('engrare_cart_owner');
            cart = [];
            renderCart();
        }
        cartUid = uid;
        saveCart(cart.length > 0);
        return;
    }
    if (!uid) {
        if (owner) {
            localStorage.removeItem('engrare_cart_owner');
            cart = [];
            saveCart();
            renderCart();
        }
        return;
    }
    let remote;
    try {
        remote = Object.values((await get(ref(db, `users/${uid}/cart`))).val() || {});
    } catch (e) {
        return; // okunamazsa yerel sepetle devam; üzerine yazmayalım
    }
    // Aynı üyenin yerel kopyası eskimiş olabilir: hesap esas. Başka üyeninki birleştirilmez.
    const guestItems = owner ? [] : cart;
    cart = remote.concat(guestItems);
    localStorage.setItem('engrare_cart_owner', uid);
    cartUid = uid;
    renderCart();
    saveCart(guestItems.length > 0);
}

/* Oturumu olmayan ziyaretçinin sepeti de hesabına yazılsın diye ilk üründe misafir (anonim) oturum açılır;
   auth izleyicisi syncCart ile sepeti yazar. Açılamazsa sepet yine tarayıcıda durur. */
async function ensureGuestSession() {
    try {
        await fbReady();
        await auth.authStateReady();
        if (!auth.currentUser) await signInAnonymously(auth);
    } catch (e) { /* sepet yerelde durur */ }
}

/* Girişten/kayıttan önce misafir oturumunun sunucudaki sepeti silinir: giriş sonrası sepet üyeye taşınır (syncCart),
   eski anonim hesapta kopya kalıp panelde ikinci "sepeti dolu misafir" görünmesin. Giriş başarısız olursa restoreGuestCart. */
async function dropGuestCart() {
    const u = auth && auth.currentUser;
    if (!u || !u.isAnonymous || cartUid !== u.uid) return null;
    cartUid = null;
    await remove(ref(db, `users/${u.uid}/cart`)).catch(() => {});
    return u.uid;
}
function restoreGuestCart(uid) {
    if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
    cartUid = uid;
    saveCart();
}

/* Sepetin bellekteki kopyası eskimesin: sipariş başka sekmede/ödeme sayfasında tamamlanınca
   (localStorage boşalınca) ya da geri tuşuyla önbellekten dönülünce sepet yeniden okunur.
   Aksi halde eski sekme, siparişi verilmiş ürünleri sepete geri yazabiliyordu. */
window.addEventListener('storage', (e) => { if (e.key === 'engrare_cart') loadCart(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) loadCart(); });

function loadCart() {
    let stored = null;
    try {
        stored = JSON.parse(localStorage.getItem('engrare_cart') || 'null');
    } catch (e) {
        // Bozuk sepet verisi tüm sayfayı çökertmesin
        console.error("Sepet verisi okunamadı, sıfırlanıyor:", e);
    }
    const initialLen = Array.isArray(stored) ? stored.length : 0;
    // Yalnızca güncel katalogda bulunan ürünleri tut (yayından kalkan ürünler sepeti bozmasın)
    cart = Array.isArray(stored) ? stored.filter(item => item && typeof item === 'object' && products.some(p => p.id === item.productId)) : [];
    if (cart.length !== initialLen) {
        saveCart();
    }
    $('#cart-badge').text(cart.length);
    $('#mobile-cart-badge').text(cart.length);
    renderCart();
    // renderCart eski fiyat/renkleri normalize ediyor; ödeme sayfası da güncel veriyi okusun
    if (cart.length > 0) saveCart();
}

/* Sepet ve sipariş detayındaki 2D kutunun en-boy oranı (iki yerde aynıydı) */
function previewAspectFor(p, item) {
    /* Sadece görsel yüklenene kadarki ilk tahmin; yüklenince kutu gerçek orana göre
       yeniden boyutlanıyor (renderCartItemPreview / renderOrderDetailPreview). */
    if (!p) return 16 / 9;
    if (p.id === 1 || p.id === 2) return 16 / 9;
        if (p.isCustomObject) {
        const sel = (item.selectedObject || "").toLowerCase();
        if (p.id === 3) {
            if (sel.includes("1 kartvizit")) return 1.1736;
            if (sel.includes("2 kartvizit")) return 1.0453;
            if (sel.includes("3 kartvizit")) return 1.5914;
        }
        if (sel.includes("fenerbah") || sel.includes("fb")) return 0.894;
        if (sel.includes("galatasaray") || sel.includes("gs")) return 0.653;
        if (sel.includes("trabzon")) return 0.678;
        if (sel.includes("besiktas") || sel.includes("bjk")) return 0.699;
        return 0.75;
    }
    return 16 / 9;
}

/* Kutu içi ölçüler */
function previewBoxSize(aspect, maxBox, minSide) {
    return aspect >= 1
        ? { w: maxBox, h: Math.max(minSide, Math.round(maxBox / aspect)) }
        : { w: Math.max(minSide, Math.round(maxBox * aspect)), h: maxBox };
}

/* Sepet önizleme kutusunun iç ölçüsü CSS'ten (--cart-preview-max; telefonda küçük).
   Değişken sepet sayfası gizliyken de okunuyor, ölçüm gerekmiyor. */
const cartPreviewMax = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cart-preview-max')) || 112;

/* Sipariş durumu rozetleri — her sipariş satırında yeniden kurulmasın diye modül düzeyinde */
const ORDER_STATUS_MAP = {
    'pending_payment': { text: 'Ödeme Bekliyor', icon: 'fa-solid fa-circle-exclamation', color: '#EF4444', bg: '#FEE2E2' },
    'Ödeme Bekliyor': { text: 'Ödeme Bekliyor', icon: 'fa-solid fa-circle-exclamation', color: '#EF4444', bg: '#FEE2E2' },
    'paid': { text: 'Ödendi', icon: 'fa-solid fa-sack-dollar', color: '#166534', bg: '#DCFCE7' },
    'payment_review': { text: 'Ödeme İnceleniyor', icon: 'fa-solid fa-magnifying-glass-dollar', color: '#92400E', bg: '#FEF3C7' },
    'Ödendi': { text: 'Ödendi', icon: 'fa-solid fa-sack-dollar', color: '#166534', bg: '#DCFCE7' },
    'Hazirlaniyor': { text: 'Hazırlanıyor', icon: 'fa-solid fa-clock', color: '#92400E', bg: '#FEF3C7' },
    'Hazırlanıyor': { text: 'Hazırlanıyor', icon: 'fa-solid fa-clock', color: '#92400E', bg: '#FEF3C7' },
    'Kargolandi': { text: 'Kargolandı', icon: 'fa-solid fa-truck', color: '#1E40AF', bg: '#DBEAFE' },
    'Kargolandı': { text: 'Kargolandı', icon: 'fa-solid fa-truck', color: '#1E40AF', bg: '#DBEAFE' },
    'Teslim Edildi': { text: 'Teslim Edildi', icon: 'fa-solid fa-box-open', color: '#7E22CE', bg: '#F3E8FF' },
    'Iptal': { text: 'İptal Edildi', icon: 'fa-solid fa-ban', color: '#EF4444', bg: '#FEE2E2' },
    'İptal': { text: 'İptal Edildi', icon: 'fa-solid fa-ban', color: '#EF4444', bg: '#FEE2E2' },
    'Iptal Edildi': { text: 'İptal Edildi', icon: 'fa-solid fa-ban', color: '#EF4444', bg: '#FEE2E2' },
    'İptal Edildi': { text: 'İptal Edildi', icon: 'fa-solid fa-ban', color: '#EF4444', bg: '#FEE2E2' },
    'cancelled': { text: 'İptal Edildi', icon: 'fa-solid fa-ban', color: '#EF4444', bg: '#FEE2E2' }
};
function orderStatus(raw) {
    return ORDER_STATUS_MAP[raw] || { text: raw || 'Hazırlanıyor', icon: 'fa-solid fa-circle-question', color: '#475569', bg: '#F1F5F9' };
}

/* Sipariş sorgulama sonucu: ürünler açık, kişisel bilgiler sunucudan zaten sansürlü gelir */
function orderLookupHtml(o) {
    const st = orderStatus(o.status);
    const money = fmtTL;
    const date = o.createdAt ? new Date(o.createdAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const items = (o.items || []).map(i => `
        <div class="lookup-item">
            <img src="${escapeHtml(i.image && /^https:\/\/(edit-api\.|www\.)?engrare\.com\//.test(i.image) ? i.image : `./content/email/urun-${Number(i.productId)}.jpg`)}" alt="" width="48" height="48" style="object-fit:cover">
            <div class="lookup-item-name">${escapeHtml(i.name)}${i.variant ? `<small>${escapeHtml(i.variant)}</small>` : ''}</div>
            <div class="lookup-item-price"><small>× ${Number(i.quantity)}</small>${money(i.price * i.quantity)}</div>
        </div>`).join('');
    const row = (label, value) => `<div class="lookup-row"><span>${label}</span><span>${value}</span></div>`;
    const c = o.customer || {};
    return `
        <div class="lookup-card">
            <div class="lookup-head">
                <div><strong>Sipariş #${escapeHtml(o.id)}</strong>${date ? `<small>${date}</small>` : ''}</div>
                <span class="lookup-status" style="color:${st.color};background:${st.bg}"><i class="${st.icon}"></i> ${escapeHtml(st.text)}</span>
            </div>
            ${items}
            ${o.carrier ? row('Kargo firması', escapeHtml(o.carrier)) : ''}
            ${o.trackingNumber ? row('Kargo takip no', o.trackingLink && /^https:\/\//.test(o.trackingLink)
                ? `<a href="${escapeHtml(o.trackingLink)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(o.trackingNumber)}</strong></a>`
                : `<strong>${escapeHtml(o.trackingNumber)}</strong>`) : ''}
            ${row('Üretim', o.shippingMethod === 'express' ? 'Öncelikli (2-3 iş günü)' : 'Standart (3-5 iş günü)')}
            ${row('Kargo ve üretim', o.shippingCost ? money(o.shippingCost) : 'Ücretsiz')}
            ${o.discountAmount ? row('İndirim', '-' + money(o.discountAmount)) : ''}
            <div class="lookup-row lookup-total"><span>Toplam</span><span>${money(o.totalAmount)}</span></div>
            <div class="lookup-customer">
                ${escapeHtml(c.name)}<br>${escapeHtml(c.email)}${c.phone ? ' · ' + escapeHtml(c.phone) : ''}<br>${escapeHtml(c.address)}
            </div>
        </div>`;
}

/* Sipariş tarihini biçimlendir (saniye göstermeden, okunaklı format) */
function orderDateText(order) {
    const createdAt = order.createdAt || order.timestamp || order.date || order.serverTimestamp || order.paidAt;
    if (!createdAt) return 'Bilinmiyor';
    const d = (typeof createdAt === 'object' && createdAt._seconds)
        ? new Date(createdAt._seconds * 1000)
        : new Date(createdAt);
    if (isNaN(d.getTime())) return 'Bilinmiyor';
    return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function renderCart() {
    const $area = $('#cart-items-area');
    $area.empty();
    // Sepet boşken tahmini tarih gösterilmez
    $('#cart-ship-est').prop('hidden', cart.length === 0);
    $('#cart-ship-est-date').text(shipEstimate('standard'));
    
    // Sepet boşken yalnızca boş kart görünür (özet kutusu ve dipnotlar gizli)
    $('.summary-panel').prop('hidden', cart.length === 0);
    if(cart.length === 0) {
        $area.html(`
            <div style="text-align:center; padding:35px 20px; color:var(--text-muted); background: white; border-radius: 14px; border: 1px solid var(--border); font-size: 1rem;">
                <i class="fa-solid fa-cart-shopping" style="font-size: 2rem; color: #cbd5e1; margin-bottom: 12px; display: block;"></i>
                <div>Sepetinizde ürün bulunmuyor.</div>
                <button type="button" class="btn primary empty-cart-go" style="margin-top: 18px; padding: 12px 24px; font-size: 0.95rem;">Ürünlere Göz At</button>
                <div style="margin-top: 16px; font-size: 0.85rem;">
                    Verdiğiniz bir siparişi mi arıyorsunuz? <a href="javascript:void(0)" onclick="openOrderLookup()" style="color: var(--primary); font-weight: 600; text-decoration: underline;">Sipariş Takibi</a>
                </div>
            </div>
        `);
        $('#val-subtotal').text(fmtTL(0));
        $('#val-total').text(fmtTL(0));
        $('#bulk-discount-progress-container').empty();
        $('#bulk-discount-notes').empty();
        $('#bulk-discount-row').remove();
        return;
    }

    let sub = 0;
    const rows = [];
    cart.forEach((item, index) => {
        const p = products.find(prod => prod.id === item.productId);
        // Fiyat her zaman güncel katalogdan; eski/değiştirilmiş sepet verisine güvenilmez
        if (p) {
            if (p.boylar) item.boy = boyBul(p, item.boy).cm;   // boysuz/eski kalem varsayılan boya, sunulmayan boy en yakın tanımlıya değil varsayılana
            item.price = p.boylar ? kalemBoyFiyat(p, item, item.boy) : p.price; item.name = p.name;
        }
        // Artık sunulmayan renk çiftleri ilk kombinasyona çekilir (sunucu da yalnızca bu çiftleri kabul ediyor)
        if (p && p.colors && !p.colors.some(c => c.color1 === item.textColor && c.color2 === item.objColor)) {
            item.textColor = p.colors[0].color1;
            item.objColor = p.colors[0].color2;
        }
        const isPhoneProd = Boolean(p && (p.isPhoneNumber || (p.name && p.name.toLowerCase().includes('numaratör'))));
        if (isPhoneProd && item.customText && typeof window.formatTurkishPhoneNumber === 'function') {
            item.customText = window.formatTurkishPhoneNumber(item.customText);
        }
        item.quantity = clampQty(item.quantity);
        sub += (Number(item.price) || 0) * item.quantity;

        const textColor = safeColor(item.textColor, '#FBC02D');
        const objColor = safeColor(item.objColor, textColor);
        const logoUrl = safeUrl(logoPath(item.logoUrl));
        const itemName = escapeHtml(item.name);
        const customText = escapeHtml(item.customText || '');

        const { w: innerW, h: innerH } = previewBoxSize(previewAspectFor(p, item), cartPreviewMax(), 26);

        const textArea = (customObjFor(p, item) && customObjFor(p, item).previewTextArea) || (p && p.previewTextArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };
        const isCustomObj = p && p.isCustomObject;
        const selObj = customObjFor(p, item);
        const logoArea = (selObj && selObj.previewLogoArea) || (p && p.previewLogoArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };

        let colorDropdownHtml = '';
        if (p && p.colors && p.colors.length > 0) {
            let swatches = '';
            p.colors.forEach(c => {
                const color1 = c.color1;
                const color2 = c.color2 || c.color1;
                const isSingle = !c.color2 || c.color1 === c.color2;
                const bg = isSingle ? color1 : `linear-gradient(135deg, ${color1} 50%, ${color2} 50%)`;
                const titleText = isSingle ? (c.label1 || 'Renk') : `${c.label1 || 'Yazı'} / ${c.label2 || 'Zemin'}`;
                swatches += `<div class="pla-swatch dual-swatch" data-color1="${color1}" data-color2="${color2}" data-cart-index="${index}" style="background: ${bg}; width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--border);" title="${titleText}"></div>`;
            });
            const isCurrentSingle = textColor === objColor;
            const currentBg = isCurrentSingle ? objColor : `linear-gradient(135deg, ${textColor} 50%, ${objColor} 50%)`;
            colorDropdownHtml = `
                <div style="position: relative;">
                    <div class="pla-color-select" data-target="cart-dropdown-color-${index}" style="width: 28px; height: 28px; border-radius: 50%; background: ${currentBg}; border: 2px solid var(--border); cursor: pointer; position: relative;" title="Renk Değiştir">
                        <span class="cart-color-pen" aria-hidden="true"><i class="fa-solid fa-pen"></i></span>
                    </div>
                    <div class="pla-options-dropdown" id="cart-dropdown-color-${index}" style="padding: 10px; gap: 8px; width: 140px; bottom: calc(100% + 10px);">
                        <div style="text-align:center; font-size:0.72rem; font-weight:700; color:var(--text-muted); grid-column: span 4; margin-bottom: 4px;">RENK SEÇİMİ</div>
                        ${swatches}
                    </div>
                </div>
            `;
        }

        rows.push(`
            <div class="cart-item">
                <div class="cart-item-row">
                    <!-- Büyütülmüş 2D Canlı Önizleme Kutusu -->
                    <div class="cart-2d-box">
                        ${item.portreJob ? `<div class="cart-preview-inner" style="width: ${innerH}px; height: ${innerH}px; border-radius: 4px; overflow: hidden;"><img class="cart-portre-img" src="${safeUrl(item.portreCizgi || (item.image && item.image.src)) || ''}" alt="3D büst"></div>` : `
                        <div class="cart-preview-inner" id="cart-preview-inner-${index}" style="position: relative; overflow: hidden; border-radius: 4px; width: ${innerW}px; height: ${innerH}px; background: #ffffff;">
                            <!-- Zemin Renk Katmanı -->
                            <div class="cart-obj-layer" id="cart-obj-layer-${index}" style="position: absolute; inset: 0; background-color: ${objColor}; z-index: 1;"></div>
                            
                            <!-- Kırpılmış PNG Görseli -->
                            <img class="cart-overlay-img" id="cart-overlay-img-${index}" src="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; z-index: 2; display: none;">
                            
                            <!-- Canlı Metin Alanı -->
                            ${isCustomObj ? '' : `
                            <div class="cart-printable-area" id="cart-print-area-${index}" style="position: absolute; top: ${textArea.top}; left: ${textArea.left}; width: ${textArea.width}; height: ${textArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                                <span class="cart-dynamic-text" id="cart-dynamic-text-${index}" style="color: ${textColor}; font-family: 'AGENCYB', sans-serif; font-size: 14px; text-align: center; width: auto; word-break: break-word; display: inline-block; line-height: 1;">${customText}</span>
                            </div>
                            `}

                            <!-- Canlı Logo Alanı -->
                            ${logoUrl ? `
                            <div class="cart-logo-area" id="cart-logo-area-${index}" style="position: absolute; top: ${logoArea.top}; left: ${logoArea.left}; width: ${logoArea.width}; height: ${logoArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                                <div class="cart-dynamic-logo" id="cart-dynamic-logo-${index}" style="${logoLayerStyle(logoUrl, textColor)}"></div>
                            </div>
                            ` : ''}
                            
                            <!-- Canlı Sosyal Medya QR ve Logo Alanı 1 -->
                            ${(isCustomObj && item.socialPlatform1) ? `
                            <div class="cart-social-qr-area" id="cart-social-qr-area-1-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                <img id="cart-social-qr-img-1-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:fill;">
                            </div>
                            <div class="cart-social-logo-area" id="cart-social-logo-area-1-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                <img id="cart-social-logo-img-1-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:contain;" onerror="this.style.visibility='hidden'" onload="this.style.visibility='visible'">
                            </div>
                            ` : ''}
                            
                            <!-- Canlı Sosyal Medya QR ve Logo Alanı 2 -->
                            ${(isCustomObj && item.socialPlatform2) ? `
                            <div class="cart-social-qr-area" id="cart-social-qr-area-2-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                <img id="cart-social-qr-img-2-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:fill;">
                            </div>
                            <div class="cart-social-logo-area" id="cart-social-logo-area-2-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                <img id="cart-social-logo-img-2-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:contain;" onerror="this.style.visibility='hidden'" onload="this.style.visibility='visible'">
                            </div>
                            ` : ''}
                        </div>`}
                    </div>

                    <!-- Ürün Bilgileri ve 3 Satırlı Kontrol Düzeni -->
                    <div class="info">
                        <!-- Üst Satır: Başlık (fiyat alt satırda; dar ekranda başlığın üstüne biniyordu) -->
                        <div style="min-width: 0;">
                            <div class="cart-item-title">${itemName}</div>
                            ${socialChipsHtml(item)}
                        </div>

                        <!-- Orta Satır: Obje Seçimi VEYA Metin Girişi -->
                        ${item.portreJob ? `<div class="cart-portre-alt">${escapeHtml(item.selectedObject || '')} · ${item.productId === 5 ? 'yapay zekâ ile renkli 3D figür' : 'fotoğraftan 3D büst'}${item.portreKaide ? ` · kaide: ${escapeHtml({ klasik: 'Klasik Yuvarlak', kare: 'Modern Kare', antik: 'Antik Sütun', kristal: 'Kristal Prizma' }[item.portreKaide] || item.portreKaide)}` : ''}${item.portreYazi ? ` · kaide yazısı: “${escapeHtml(item.portreYazi)}”` : ''}</div>${p && p.boylar ? `<label class="cart-boy">Boy <select class="cart-boy-select" data-index="${index}" data-ol="sepet-boy">${p.boylar.map(b => `<option value="${b.cm}"${b.cm === item.boy ? ' selected' : ''}>${b.cm} cm · ${fmtTL0(kalemBoyFiyat(p, item, b.cm))}</option>`).join('')}</select></label>` : ''}` : isCustomObj ? `
                        <div style="width: 100%;">
                            <div style="position: relative; width: 100%;">
                                <i class="fa-solid fa-shapes" style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); font-size: 0.82rem; pointer-events: none;"></i>
                                <select class="cart-object-select" data-index="${index}" style="width: 100%; padding: 7px 28px 7px 30px; font-size: 0.88rem; font-weight: 600; border: 1px solid var(--border); border-radius: 8px; background: #F8FAFC; color: var(--text-main); outline: none; transition: 0.2s; box-sizing: border-box; cursor: pointer; -webkit-appearance: none; -moz-appearance: none; appearance: none; background-image: url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%2364748B%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E'); background-repeat: no-repeat; background-position: right 10px top 50%; background-size: 10px auto;" onfocus="this.style.borderColor='var(--accent)'; this.style.background='#fff';" onblur="this.style.borderColor='var(--border)'; this.style.background='#F8FAFC';">
                                    ${p.isCustomObject.map(obj => `
                                        <option value="${obj.objectName}" ${obj.objectName === (item.selectedObject || p.isCustomObject[0].objectName) ? 'selected' : ''}>${obj.objectName}</option>
                                    `).join('')}
                                </select>
                            </div>
                        </div>
                        ` : `
                        <div style="width: 100%;">
                            <div style="position: relative; width: 100%;">
                                <i class="fa-solid ${isPhoneProd ? 'fa-phone' : 'fa-pen-clip'}" style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); font-size: 0.8rem;"></i>
                                <input type="${isPhoneProd ? 'tel' : 'text'}" class="cart-text-input" data-index="${index}" data-phone="${isPhoneProd ? '1' : '0'}" value="${customText}" maxlength="${isPhoneProd ? '14' : '100'}" placeholder="${isPhoneProd ? '05XX XXX XX XX' : 'Ürün üzerine yazılacak metin...'}" style="font-family: 'AGENCYB', sans-serif; width: 100%; padding: 7px 10px 7px 30px; font-size: 0.88rem; border: 1px solid var(--border); border-radius: 8px; background: #F8FAFC; color: var(--text-main); outline: none; transition: 0.2s; box-sizing: border-box;" onfocus="this.style.borderColor='var(--accent)'; this.style.background='#fff';" onblur="this.style.borderColor='var(--border)'; this.style.background='#F8FAFC';">
                            </div>
                        </div>
                        `}

                        <!-- Alt Kontrol Satırı: Fiyat solda, Renk & Miktar sağda -->
                        <div class="cart-item-controls">
                            <span class="cart-item-price">${fmtTL(item.price * item.quantity)}</span>
                            ${colorDropdownHtml}

                            <!-- Miktar / Kaldır Seçici -->
                            <div style="display:flex; align-items:center; background: #F8FAFC; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; height: 34px;">
                                <button type="button" class="qty-btn minus" onclick="updateCartQty(${index}, -1)" style="width: 32px; height: 100%; background: none; border: none; cursor: pointer; color: var(--text-muted); font-size: 0.9rem; display: flex; align-items: center; justify-content: center; transition: 0.2s;" onmouseover="this.style.background='${item.quantity === 1 ? 'rgba(239, 68, 68, 0.15)' : '#E2E8F0'}';" onmouseout="this.style.background='none';" title="${item.quantity === 1 ? 'Sepetten Kaldır' : 'Adet Azalt'}">
                                    ${item.quantity === 1 
                                        ? '<i class="fa-solid fa-trash-can" style="color: #ef4444; font-size: 0.85rem;"></i>' 
                                        : '<i class="fa-solid fa-minus" style="font-size: 0.75rem;"></i>'}
                                </button>
                                <input type="text" class="cart-qty-input" data-index="${index}" value="${item.quantity}" style="width: 36px; height: 100%; padding: 0; margin: 0; text-align: center; border: none; background: transparent; font-size: 0.92rem; font-weight: 700; color: var(--primary); outline: none;">
                                <button type="button" class="qty-btn plus" onclick="updateCartQty(${index}, 1)" style="width: 32px; height: 100%; background: none; border: none; cursor: pointer; color: var(--text-muted); font-size: 0.9rem; display: flex; align-items: center; justify-content: center; transition: 0.2s;" onmouseover="this.style.background='#E2E8F0';" onmouseout="this.style.background='none';" title="Adet Artır">
                                    <i class="fa-solid fa-plus" style="font-size: 0.75rem;"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `);
    });

    // Tüm satırları tek seferde DOM'a yaz, sonra 2D önizlemeleri çiz
    $area.html(rows.join(''));
    for (let i = 0; i < cart.length; i++) window.renderCartItemPreview(i);

    // B2B toplu alım indirimi: sepette toplam 3+ adet => ara toplamdan %15
    // (functions/index.js > calculateTotals ile aynı kural). Kargo her siparişte ücretsiz;
    // ilerleme çubuğu indirime kalan adedi gösterir.
    const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);
    const remainingQty = BULK_DISCOUNT_MIN_QTY - totalQty;
    const bulkPercent = Math.round(BULK_DISCOUNT_RATE * 100);
    // Hedef uzak görünmesin: parça parça (adet başına bir dilim) dolan çubuk + "1/3" sayacı, kalan adet için yaklaşık kazanç (yalnız gösterim)
    const segs = Array.from({ length: Math.min(BULK_DISCOUNT_MIN_QTY, 10) }, (_, i) =>
        `<span style="flex: 1; height: 6px; border-radius: 3px; background: ${i < totalQty ? 'var(--accent)' : '#E2E8F0'}; transition: background 0.4s ease;"></span>`).join('');
    const estSave = totalQty > 0 ? Math.round(sub / totalQty * BULK_DISCOUNT_MIN_QTY * BULK_DISCOUNT_RATE) : 0;
    // Koşullar (geçerlilik tarihi, öncelikli üretimle birlikte) SSS'de
    const progressHtml = `
        <div class="bulk-box">
            <div style="margin-bottom: 10px; font-size: 0.88rem; font-weight: 600; color: var(--primary);">
                ${remainingQty > 0
                    ? `<i class="fa-solid fa-tags" style="margin-right: 6px; color: var(--accent);"></i>${remainingQty} ürün daha ekleyin, %${bulkPercent} indirim kazanın${estSave > 0 ? ` <span style="color: #16a34a;">(yaklaşık ${fmtTL(estSave).replace(/,00$/, "")} tasarruf)</span>` : ''}<span style="font-weight: 500; color: var(--text-muted);"> · ${BULK_DISCOUNT_VALID_UNTIL} tarihine kadar</span>`
                    : `<i class="fa-solid fa-circle-check" style="margin-right: 6px; color: var(--accent);"></i>%${bulkPercent} indirim uygulandı<span style="font-weight: 500; color: var(--text-muted);"> · ${BULK_DISCOUNT_VALID_UNTIL} tarihine kadar</span>`}
            </div>
            <div style="display: flex; align-items: center; gap: 10px;">
                <div style="flex: 1; display: flex; gap: 4px;">${segs}</div>
                <span style="font-size: 0.78rem; font-weight: 700; color: var(--text-muted); white-space: nowrap;">${Math.min(totalQty, BULK_DISCOUNT_MIN_QTY)}/${BULK_DISCOUNT_MIN_QTY}</span>
            </div>
        </div>
    `;
    $('#bulk-discount-progress-container').html(progressHtml);
    $('#bulk-discount-notes').empty();

    if (sub === 0) {
        $('#bulk-discount-progress-container, #bulk-discount-notes').hide();
        $('#shipping-display').closest('.price-row').hide();
    } else {
        $('#bulk-discount-progress-container, #bulk-discount-notes').show();
        $('#shipping-display').closest('.price-row').show();
    }
    $('#val-subtotal').text(fmtTL(sub));

    const discount = totalQty >= BULK_DISCOUNT_MIN_QTY ? roundMoney(roundMoney(sub) * BULK_DISCOUNT_RATE) : 0;
    $('#bulk-discount-row').remove();
    if (discount > 0) {
        $('#val-subtotal').closest('.price-row').after(`
            <div class="price-row" id="bulk-discount-row" style="color: #16a34a; font-weight: 600;">
                <span>Toplu Alım İndirimi (%15)</span><span>-${fmtTL(discount)}</span>
            </div>
        `);
    }
    $('#val-total').text(fmtTL(Math.max(0, sub - discount)));
}

window.fitCartItemText = function(index) {
    const $container = $(`#cart-print-area-${index}`);
    const $text = $(`#cart-dynamic-text-${index}`);
    if (!$container.length || !$text.length) return;

    const textVal = $text.text().trim();
    if (!textVal) return;

    const containerW = $container.width();
    const containerH = $container.height();
    if (containerW <= 0 || containerH <= 0) return;

    let fontSize = containerH * 0.95;
    $text.css({
        'font-size': fontSize + 'px',
        'white-space': 'nowrap',
        'display': 'inline-block'
    });

    const textW = $text.outerWidth(true);
    if (textW > containerW && textW > 0) {
        const scale = containerW / textW;
        fontSize = fontSize * scale;
        $text.css('font-size', fontSize + 'px');
    }
};

window.renderCartItemPreview = function(index) {
    const item = cart[index];
    if (!item || item.portreJob) return;
    const p = products.find(prod => prod.id === item.productId);
    if (!p) return;

    const customObj = customObjFor(p, item);
    const pv = previewOf(p, item);

    paintPreview(document.getElementById(`cart-overlay-img-${index}`), pv, safeColor(item.textColor, '#FBC02D'), function(aspect, status) {
        // Görsel hazırlanırken sepet değiştiyse (silme/yeniden çizim) yanlış satıra yazma
        if (cart[index] !== item || status === 'error') return;
        const box = document.getElementById(`cart-preview-inner-${index}`);
        if (!box) return;
        if (aspect) {
            const s = previewBoxSize(aspect, cartPreviewMax(), 26);
            box.style.width = s.w + 'px';
            box.style.height = s.h + 'px';
        }
        /* Kutu görselin oranında, boşluk yok. Ölçüyü stilden okuyoruz: sepet sayfası
           geçiş sırasında gizliyken offsetWidth 0 dönüyor ve katmanlar bozuluyordu. */
        if (customObj) {
            placeSocialOverlays(customObj, 'cart', `-${index}`, itemSocialState(item),
                { x: 0, y: 0, w: parseFloat(box.style.width), h: parseFloat(box.style.height) });
        }
        setTimeout(() => {
            if (cart[index] === item) window.fitCartItemText(index);
        }, 30);
    });
};

window.updateCartQty = function(index, change) {
    if (!cart[index]) return;
    let newQty = cart[index].quantity + change;
    if (newQty <= 0) {
        const itemToRemove = cart[index];
        if (itemToRemove && itemToRemove.logoStoragePath) {
            deleteCartLogo(itemToRemove.logoStoragePath);
        }
        cart.splice(index, 1);
        saveCart();
        renderCart();
        showToast("Ürün sepetten kaldırıldı.", "info");
        return;
    }
    cart[index].quantity = newQty;
    saveCart();
    renderCart();
};

function showToast(message, type = "info") {
    const $container = $('#toast-container');
    const id = Date.now();
    const icon = type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check';
    const $toast = $(`<div id="toast-${id}" class="toast ${type}"><i class="fa-solid ${icon} toast-icon"></i><span class="toast-message"></span></div>`);
    $toast.find('.toast-message').text(message);
    $container.append($toast);
    setTimeout(() => {
        $toast.addClass('hiding');
        setTimeout(() => $toast.remove(), 300);
    }, 2000);
}

/* Oturum değiştiğinde (çıkış / başka hesapla giriş) eski canlı dinleyiciler
   kapatılmazsa önceki kullanıcının siparişleri ve adresleri ekranda kalıyordu. */
let userDataUnsubscribers = [];
function stopUserDataListeners() {
    userDataUnsubscribers.forEach(unsubscribe => unsubscribe());
    userDataUnsubscribers = [];
    window.userOrders = {};
    window.userAddresses = {};
    $('#orders-list').html('Siparişler yükleniyor...');
    $('#addresses-list').empty();
    $('#dash-user-name').text('Kullanıcı');
    $('#dash-user-email').text('');
}

$(document).on('click', '.order-card[data-order-id]', function() {
    window.openOrderDetail(String($(this).attr('data-order-id')));
});

function loadUserOrders(userId) {
    if (!userId) return;
    const ordersRef = ref(db, `users/${userId}/orders`);

    userDataUnsubscribers.push(onValue(ordersRef, (snapshot) => {
        const data = snapshot.val();
        const $list = $('#orders-list');
        $list.empty();
        window.userOrders = data || {};

        if (data) {
            // Siparişleri tarihe göre yeniden eskiye sırala
            const orders = Object.entries(data).map(([id, val]) => ({ id, ...val }))
                .sort((a, b) => {
                    const tA = a.createdAt || a.timestamp || a.date || a.serverTimestamp || a.paidAt || 0;
                    const tB = b.createdAt || b.timestamp || b.date || b.serverTimestamp || b.paidAt || 0;
                    return tB - tA;
                });

            const cards = [];
            orders.forEach((order) => {
                const dateStr = orderDateText(order);
                const total = Number(order.totalAmount || order.total || 0);
                const status = orderStatus(order.status);

                let itemsArray = [];
                if (order.items) {
                    itemsArray = (Array.isArray(order.items) ? order.items : Object.values(order.items)).filter(Boolean);
                }

                // Ürün satırları: ad ×adet, altında seçimler tek satırda (taşarsa ... ile kesilir)
                let orderItemsHtml = "";
                if (itemsArray.length > 0) {
                    orderItemsHtml = itemsArray.map(item => {
                        const detail = [item.selectedObject ? `${optionLabel(item)}: ${item.selectedObject}` : '', item.customText ? `Yazı: ${item.customText}` : ''].filter(Boolean).join(' · ');
                        return `<div class="oc-item"><div class="oc-item-line"><span class="oc-item-name">${escapeHtml(item.name)}</span><span class="oc-qty">×${escapeHtml(item.quantity || 1)}</span></div>${detail ? `<div class="oc-item-detail">${escapeHtml(detail)}</div>` : ''}</div>`;
                    }).join('');
                } else if (order.itemsSummary) {
                    orderItemsHtml = `<div class="oc-item"><div class="oc-item-detail">${escapeHtml(order.itemsSummary)}</div></div>`;
                }
                const totalPieces = itemsArray.reduce((sum, item) => sum + (parseInt(item.quantity) || 1), 0);

                // Siparişin ürün görselleri üst üste binen yuvarlaklar (en fazla 2 görsel + kalan adet)
                let imagesHtml = '';
                if (itemsArray.length > 0) {
                    const imageList = [];
                    itemsArray.forEach(item => {
                        const qty = Math.min(parseInt(item.quantity) || 1, 4);
                        let img = item.image;
                        if (typeof img === 'object' && img !== null) img = img.src;
                        img = safeUrl(img) || "./content/images/engrare_logo_elegant.png";
                        for (let i = 0; i < qty; i++) imageList.push(img);
                    });
                    const shown = imageList.length > 3 ? imageList.slice(0, 2) : imageList;
                    imagesHtml = `<div class="order-avatar-group">${shown.map(src => `<img src="${src}" alt="" loading="lazy" decoding="async">`).join('')}${imageList.length > 3 ? `<span class="oc-more">+${totalPieces - 2}</span>` : ''}</div>`;
                }

                cards.push(`
                    <div class="order-card" data-order-id="${escapeHtml(order.id)}">
                        <div class="oc-head">
                            ${imagesHtml}
                            <div class="oc-title">
                                <h4>Sipariş #${escapeHtml(order.id.substring(0, 8).toUpperCase())}</h4>
                                <span class="oc-date"><i class="fa-regular fa-calendar"></i>${escapeHtml(dateStr)}</span>
                            </div>
                        </div>
                        <div class="oc-items">${orderItemsHtml}</div>
                        <div class="oc-foot">
                            <span class="order-status-pill" style="background: ${status.bg}; color: ${status.color};"><i class="${status.icon}"></i>${escapeHtml(status.text)}</span>
                            <span class="oc-total">${fmtTL(total)}</span>
                        </div>
                    </div>
                `);
            });
            $list.html(cards.join(''));
        } else {
            $list.html('<div style="text-align:center; padding:40px; color:var(--text-muted); font-size:0.98rem;">Henüz bir siparişiniz bulunmuyor.</div>');
        }
    }));
}

window.fitOrderDetailText = function(index) {
    const $container = $(`#order-detail-print-area-${index}`);
    const $text = $(`#order-detail-dynamic-text-${index}`);
    if (!$container.length || !$text.length) return;

    const textVal = $text.text().trim();
    if (!textVal) return;

    const containerW = $container.width();
    const containerH = $container.height();
    if (containerW <= 0 || containerH <= 0) return;

    let fontSize = containerH * 0.95;
    $text.css({
        'font-size': fontSize + 'px',
        'white-space': 'nowrap',
        'display': 'inline-block'
    });

    const textW = $text.outerWidth(true);
    if (textW > containerW && textW > 0) {
        const scale = containerW / textW;
        fontSize = fontSize * scale;
        $text.css('font-size', fontSize + 'px');
    }
};

window.renderOrderDetailPreview = function(item, index) {
    if (!item || item.portreJob) return;
    const p = products.find(prod => prod.id === item.productId || prod.id === parseInt(item.productId));
    if (!p) return;

    const customObj = customObjFor(p, item);
    const pv = previewOf(p, item);

    paintPreview(document.getElementById(`order-detail-overlay-img-${index}`), pv, safeColor(item.textColor, '#FBC02D'), function(aspect, status) {
        if (status === 'error') return;
        const box = document.getElementById(`order-detail-preview-inner-${index}`);
        if (!box) return;
        if (aspect) {
            const s = previewBoxSize(aspect, 64, 18);
            box.style.width = s.w + 'px';
            box.style.height = s.h + 'px';
        }
        if (customObj) {
            placeSocialOverlays(customObj, 'order-detail', `-${index}`, itemSocialState(item),
                { x: 0, y: 0, w: parseFloat(box.style.width), h: parseFloat(box.style.height) });
        }
        setTimeout(() => {
            if (typeof window.fitOrderDetailText === 'function') window.fitOrderDetailText(index);
        }, 30);
    });
};

window.openOrderDetail = function(orderId) {
    const order = window.userOrders && window.userOrders[orderId];
    if (!order) return;
    const orderNo = escapeHtml(String(order.id || orderId).substring(0, 8).toUpperCase());

    let itemsArray = [];
    if (order.items) {
        itemsArray = (Array.isArray(order.items) ? order.items : Object.values(order.items)).filter(Boolean);
    }
    let itemsHtml = '';
    if (itemsArray.length > 0) {
        itemsHtml = itemsArray.map((item, index) => {
            const p = products.find(prod => prod.id === item.productId || prod.id === parseInt(item.productId));

            const { w: innerW, h: innerH } = previewBoxSize(previewAspectFor(p, item), 64, 18);

            const textArea = (customObjFor(p, item) && customObjFor(p, item).previewTextArea) || (p && p.previewTextArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };
            const isCustomObj = p && p.isCustomObject;
            const selObj = customObjFor(p, item);
            const logoArea = (selObj && selObj.previewLogoArea) || (p && p.previewLogoArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };
            const textColor = safeColor(item.textColor, '#FBC02D');
            const objColor = safeColor(item.objColor, textColor);
            const logoUrl = safeUrl(logoPath(item.logoUrl));

            // Renk Swatch'ı: Çift renkli ise ortadan 45 derece ayırmalı (diagonal split), tek renkli ise solid
            let swatchBg = '';
            if (textColor === objColor) {
                swatchBg = textColor;
            } else {
                swatchBg = `linear-gradient(135deg, ${textColor} 50%, ${objColor} 50%)`;
            }

            const isLastItem = index === itemsArray.length - 1;
            const itemBorderStyle = isLastItem
                ? 'padding-bottom: 6px; margin-bottom: 4px;'
                : 'border-bottom: 1px solid var(--border); padding-bottom: 12px; margin-bottom: 12px;';

            return `
            <div style="display: flex; justify-content: space-between; align-items: center; ${itemBorderStyle} gap: 12px;">
                <div style="display: flex; align-items: center; gap: 14px; flex: 1; min-width: 0;">
                    <!-- 2D Canlı Önizleme Kutusu -->
                    <div class="order-detail-2d-box" style="width: 72px; height: 72px; background: #ffffff; border-radius: 10px; border: 1px solid var(--border); overflow: hidden; display: flex; align-items: center; justify-content: center; position: relative; flex-shrink: 0; box-shadow: 0 2px 6px rgba(0,0,0,0.03);">
                        ${item.portreJob ? `<img src="${safeUrl(item.portreCizgi) || ''}" alt="3D büst" style="width:100%;height:100%;object-fit:cover;background:#C4C4C8;">` : `
                        <div class="order-detail-preview-inner" id="order-detail-preview-inner-${index}" style="position: relative; overflow: hidden; border-radius: 3px; width: ${innerW}px; height: ${innerH}px; background: #ffffff;">
                            <!-- Zemin Renk Katmanı -->
                            <div class="order-detail-obj-layer" id="order-detail-obj-layer-${index}" style="position: absolute; inset: 0; background-color: ${objColor}; z-index: 1;"></div>
                            
                            <!-- Kırpılmış PNG Görseli -->
                            <img class="order-detail-overlay-img" id="order-detail-overlay-img-${index}" src="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; z-index: 2; display: none;">
                            
                            <!-- Canlı Metin Alanı -->
                            ${isCustomObj ? '' : `
                            <div class="order-detail-printable-area" id="order-detail-print-area-${index}" style="position: absolute; top: ${textArea.top}; left: ${textArea.left}; width: ${textArea.width}; height: ${textArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                                <span class="order-detail-dynamic-text" id="order-detail-dynamic-text-${index}" style="color: ${textColor}; font-family: 'AGENCYB', sans-serif; font-size: 9px; font-weight: 700; text-align: center; width: auto; word-break: break-word; display: inline-block; line-height: 1;">${escapeHtml(item.customText || '')}</span>
                            </div>
                            `}

                            <!-- Canlı Logo Alanı -->
                            ${logoUrl ? `
                            <div class="order-detail-logo-area" id="order-detail-logo-area-${index}" style="position: absolute; top: ${logoArea.top}; left: ${logoArea.left}; width: ${logoArea.width}; height: ${logoArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                                <div class="order-detail-dynamic-logo" id="order-detail-dynamic-logo-${index}" style="${logoLayerStyle(logoUrl, textColor)}"></div>
                            </div>
                            ` : ''}
                            
                              <!-- Canlı Sosyal Medya QR ve Logo Alanı 1 -->
                              ${(isCustomObj && item.socialPlatform1) ? `
                              <div class="order-detail-social-qr-area" id="order-detail-social-qr-area-1-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                  <img id="order-detail-social-qr-img-1-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:fill;">
                              </div>
                              <div class="order-detail-social-logo-area" id="order-detail-social-logo-area-1-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                  <img id="order-detail-social-logo-img-1-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:contain;" onerror="this.style.visibility='hidden'" onload="this.style.visibility='visible'">
                              </div>
                              ` : ''}

                              <!-- Canlı Sosyal Medya QR ve Logo Alanı 2 -->
                              ${(isCustomObj && item.socialPlatform2) ? `
                              <div class="order-detail-social-qr-area" id="order-detail-social-qr-area-2-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                  <img id="order-detail-social-qr-img-2-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:fill;">
                              </div>
                              <div class="order-detail-social-logo-area" id="order-detail-social-logo-area-2-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                                  <img id="order-detail-social-logo-img-2-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:contain;" onerror="this.style.visibility='hidden'" onload="this.style.visibility='visible'">
                              </div>
                              ` : ''}
                        </div>`}
                    </div>

                    <!-- Ürün Bilgileri -->
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-weight: 700; color: var(--primary); font-size: 0.94rem; line-height: 1.3; margin-bottom: 3px;">${escapeHtml(item.name)}</div>
                        ${item.selectedObject ? `<div style="font-size: 0.81rem; color: var(--text-muted); margin-bottom: 2px;">${optionLabel(item)}: <span style="font-weight: 600; color: var(--primary);">${escapeHtml(item.selectedObject)}</span></div>` : ''}
                        ${socialChipsHtml(item)}
                        ${(item.customText && !isCustomObj) ? `<div style="font-size: 0.81rem; color: var(--text-muted); margin-bottom: 2px;">Yazı: <span style="font-weight: 600; color: var(--primary);">"${escapeHtml(item.customText)}"</span></div>` : ''}
                        ${item.socialPlatform ? `<div style="font-size: 0.81rem; color: var(--text-muted); margin-bottom: 2px;">Platform: <span style="font-weight: 600; color: var(--primary); text-transform: capitalize;">${escapeHtml(item.socialPlatform)}</span></div>` : ''}
                        ${item.socialLink ? `<div style="font-size: 0.81rem; color: var(--text-muted); margin-bottom: 2px;">Link/Kullanıcı Adı: <span style="font-weight: 600; color: var(--primary);">${escapeHtml(item.socialLink)}</span></div>` : ''}
                        <div style="font-size: 0.81rem; color: var(--text-muted); display: flex; align-items: center; gap: 8px; margin-top: 3px;">
                            <span style="display: inline-flex; align-items: center; gap: 5px;">
                                <span>Renk:</span>
                                <span style="width: 15px; height: 15px; border-radius: 50%; background: ${swatchBg}; border: 1px solid var(--border); box-shadow: 0 1px 3px rgba(0,0,0,0.08); display: inline-block; flex-shrink: 0;" title="${escapeHtml(item.colorLabel1 || 'Yazı')}: ${textColor} / ${escapeHtml(item.colorLabel2 || 'Zemin')}: ${objColor}"></span>
                            </span>
                            <span style="color: #CBD5E1;">·</span>
                            <span>Adet: <span style="font-weight: 700; color: var(--text-main);">${escapeHtml(item.quantity || 1)}</span></span>
                        </div>
                    </div>
                </div>
                <div style="font-weight: 800; font-size: 1.02rem; color: var(--primary); white-space: nowrap;">${fmtTL((Number(item.price) || 0) * (Number(item.quantity) || 1))}</div>
            </div>
        `}).join('');
    } else if (order.itemsSummary) {
        itemsHtml = `
            <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 8px;">
                <div style="font-weight: 600;">${escapeHtml(order.itemsSummary)}</div>
                <div style="font-weight: 600;">${fmtTL(order.totalAmount || order.total)}</div>
            </div>
        `;
    }

    const dateStr = escapeHtml(orderDateText(order));
    const total = Number(order.totalAmount || order.total) || 0;
    const calcSubtotal = itemsArray.reduce((sum, it) => sum + ((Number(it.price) || 0) * (Number(it.quantity) || 1)), 0);
    const subtotal = Number(order.subtotal) || calcSubtotal || total;
    const discountAmount = Number(order.discountAmount) || 0;
    const shippingCost = order.shippingCost !== undefined
        ? Number(order.shippingCost)
        : Math.max(0, Math.round((total - subtotal + discountAmount) * 100) / 100);
    const isExpress = order.shippingMethod === 'express';

    const statusObj = orderStatus(order.status);
    const statusBadge = `<span style="background: ${statusObj.bg}; color: ${statusObj.color}; padding: 5px 11px; border-radius: 20px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px;"><i class="${statusObj.icon}"></i>${escapeHtml(statusObj.text)}</span>`;

    let ibanWarningHtml = '';
    if ((order.paymentMethod === 'havale' || order.paymentMethod === 'iban') && 
        (!order.status || order.status === 'pending_payment' || order.status === 'Hazirlaniyor')) {
        ibanWarningHtml = `
            <div style="margin-top: 4px; margin-bottom: 18px; padding: 14px 16px; background-color: #FEF2F2; border: 1px solid #FCA5A5; border-radius: 12px; color: #991B1B;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                    <i class="fa-solid fa-triangle-exclamation" style="font-size: 1.1rem; margin-right: 8px; color: #DC2626;"></i>
                    <strong style="font-size: 0.98rem;">Ödeme Bekleniyor (Havale/EFT)</strong>
                </div>
                <p style="margin-bottom: 10px; font-size: 0.88rem; line-height: 1.45;">
                    Siparişinizin onaylanması için ödemenizin banka hesaplarımıza ulaşması gerekmektedir. 
                    Lütfen ödemenizi yaparken açıklama kısmına <strong>${orderNo}</strong> sipariş numaranızı yazmayı unutmayınız.
                </p>
                <div style="background-color: white; padding: 10px; border-radius: 8px; border: 1px solid #FECACA; font-family: monospace; font-size: 0.92rem; margin-bottom: 8px; text-align: center; line-height: 1.5;">
                    <strong>Alıcı:</strong> Kaya Sertel<br>
                    <strong>IBAN:</strong> TR41 0006 4000 0011 4560 4302 15
                </div>
                <p style="font-size: 0.8rem; color: #7F1D1D; margin: 0;">
                    <i class="fa-solid fa-circle-info" style="margin-right: 4px;"></i> Ödemenizi havale olarak yaptıysanız ve 1 iş günü beklediyseniz, lütfen <strong>info@engrare.com</strong> adresine mail atınız.
                </p>
            </div>
        `;
    }

    const sInfo = order.shippingInfo || {};
    const recipientName = sInfo.fullname || [sInfo.name, sInfo.surname].filter(Boolean).join(' ');
    const locationPart = [sInfo.district, sInfo.city].filter(Boolean).join(' / ');
    const fullAddressText = [sInfo.address || sInfo.details, locationPart].filter(Boolean).join(' — ');
    const shippingBoxHtml = (recipientName || fullAddressText) ? `
        <div style="margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--border); font-size: 0.82rem; color: var(--text-muted); line-height: 1.55;">
            <div style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; color: var(--text-light); margin-bottom: 3px;">Teslimat Adresi</div>
            ${recipientName ? `<div style="font-weight: 700; color: var(--text-main);">${escapeHtml(recipientName)}${sInfo.phone ? ` <span style="font-weight: 500; color: var(--text-muted);">· ${escapeHtml(sInfo.phone)}</span>` : ''}</div>` : ''}
            ${fullAddressText ? `<div>${escapeHtml(fullAddressText)}</div>` : ''}
        </div>
    ` : '';

    $('#order-modal-content').html(`
        <div style="margin-bottom: 16px; padding: 12px 14px; background: #F8FAFC; border: 1px solid var(--border); border-radius: 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px;">
            <div>
                <div style="font-weight: 800; font-size: 1rem; color: var(--primary);">Sipariş #${orderNo}</div>
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;"><i class="fa-regular fa-calendar" style="margin-right: 5px;"></i>${dateStr}</div>
            </div>
            <div>
                ${statusBadge}
            </div>
        </div>
        ${ibanWarningHtml}
        <div style="margin-bottom: 12px;">
            <h4 style="margin-bottom: 10px; font-size: 0.92rem; color: var(--primary);">Ürünler</h4>
            ${itemsHtml}
        </div>
        <div style="border-top: 1px solid var(--border); padding-top: 10px; font-size: 0.86rem;">
            ${order.shipment && order.shipment.handlerName ? `
            <div style="display: flex; justify-content: space-between; padding: 4px 0; color: var(--text-muted);">
                <span>Kargo Firması</span>
                <strong style="color: var(--primary);">${escapeHtml(order.shipment.handlerName)}</strong>
            </div>` : ''}
            ${order.trackingNumber ? `
            <div style="display: flex; justify-content: space-between; padding: 4px 0; color: var(--text-muted);">
                <span>Kargo Takip No</span>
                ${order.shipment && typeof order.shipment.trackingLink === 'string' && order.shipment.trackingLink.startsWith('https://')
                    ? `<a href="${escapeHtml(order.shipment.trackingLink)}" target="_blank" rel="noopener noreferrer" style="color: var(--primary); font-weight: 700;">${escapeHtml(order.trackingNumber)}</a>`
                    : `<strong style="color: var(--primary);">${escapeHtml(order.trackingNumber)}</strong>`}
            </div>` : ''}
            <div style="display: flex; justify-content: space-between; padding: 4px 0; color: var(--text-muted);">
                <span>Ara Toplam</span>
                <span style="font-weight: 600; color: var(--text-main);">${fmtTL(subtotal)}</span>
            </div>
            <div style="display: flex; justify-content: space-between; padding: 4px 0; color: var(--text-muted);">
                <span>Üretim (${isExpress ? 'Öncelikli · 2-3 iş günü' : 'Standart · 3-5 iş günü'}) & Kargo</span>
                <span style="font-weight: 600; color: ${shippingCost > 0 ? 'var(--text-main)' : '#16a34a'};">${shippingCost > 0 ? fmtTL(shippingCost) : 'Ücretsiz'}</span>
            </div>
            ${discountAmount > 0 ? `
            <div style="display: flex; justify-content: space-between; padding: 4px 0; color: #16a34a; font-weight: 600;">
                <span>İndirim${order.discountCode ? ` (${escapeHtml(order.discountCode)})` : ''}</span>
                <span>-${fmtTL(discountAmount)}</span>
            </div>` : ''}
            <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 8px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 1.12rem; font-weight: 800; color: var(--primary);">
                <span>Toplam</span>
                <span>${fmtTL(total)}</span>
            </div>
        </div>
        ${shippingBoxHtml}
    `);
    
    // 2D Canlı Önizlemeleri Çizdir
    if (itemsArray.length > 0) {
        itemsArray.forEach((item, index) => {
            window.renderOrderDetailPreview(item, index);
        });
    }

    $('#order-detail-modal').addClass('open');
    $('body').addClass('no-scroll');
};

/* Sepetteki bir ürünün Storage'daki logosunu siler (Firebase SDK tembel yüklenir) */
function deleteCartLogo(path) {
    if (!path) return;
    storageReady().then(() => {
        deleteObject(storageRef(storage, path))
            .catch(err => console.error("Logo silinemedi:", err));
    });
}

// --- KONTROL PANELİ: ADRESLERİ DETAYLI YÜKLEME VE DÜZENLEME ---
function loadUserAddresses(userId) {
    if (!userId) return;
    const addrRef = ref(db, `users/${userId}/addresses`);

    userDataUnsubscribers.push(onValue(addrRef, (snapshot) => {
        const data = snapshot.val();
        window.userAddresses = data || {};
        const $list = $('#addresses-list');
        $list.empty();

        if (data) {
            const cards = [];
            Object.entries(data).forEach(([id, addr]) => {
                if (!addr || typeof addr !== 'object') return;
                // Ödeme sayfasından kaydedilen adresler ad/soyad ve "address" alanlarını kullanıyor
                const fullname = addr.fullname || [addr.name, addr.surname].filter(Boolean).join(' ') || 'İsimsiz';
                const details = addr.details || addr.address || 'Adres detayı belirtilmemiş';
                const location = addr.district ? `${addr.district} / ${addr.city || ''}` : (addr.city || '');
                const phone = addr.phone ? `<br><i class="fa-solid fa-phone" style="font-size:0.75rem;"></i> ${escapeHtml(addr.phone)}` : '';

                cards.push(`
                    <div class="address-card">
                        <div style="font-weight: 700; color: var(--primary); margin-bottom: 6px; font-size: 1.05rem;">
                            <i class="fa-solid fa-location-dot" style="color: var(--accent);"></i> ${escapeHtml(addr.title || 'Adres')}
                        </div>
                        <div style="font-size: 0.9rem; color: var(--text-main); font-weight: 600; margin-bottom: 4px;">${escapeHtml(fullname)}</div>
                        <div style="font-size: 0.85rem; color: var(--text-muted); line-height: 1.5;">
                            ${escapeHtml(details)}<br><strong>${escapeHtml(location)}</strong>${phone}
                        </div>
                        <div class="address-card-actions">
                            <button class="btn-sm edit-addr-btn" data-id="${escapeHtml(id)}" style="padding: 6px 12px; font-size: 0.8rem;"><i class="fa-solid fa-pen-to-square"></i> Düzenle</button>
                            <button class="btn-sm delete-addr-btn" data-id="${escapeHtml(id)}" style="padding: 6px 12px; font-size: 0.8rem; color: #EF4444; border-color: #FCA5A5;"><i class="fa-solid fa-trash"></i> Sil</button>
                        </div>
                    </div>
                `);
            });
            $list.html(cards.join(''));
        } else {
            $list.html('<div style="text-align:center; padding:40px; color:var(--text-muted);">Kayıtlı adresiniz bulunmuyor.</div>');
        }
    }));
}

// --- 2D ÖNİZLEME GÖRSELİ (koyu kısımlar yazı rengine boyanır; preview-engine.js) ---

/* customObj: seçili stand (isCustomObject öğesi); yoksa ürünün kendi önizlemesi */
window.applyFilterToPreview = function(productId, textColorHex, customObj) {
    const p = products.find(x => x.id === productId);
    if (!p && !customObj) return;

    const pv = customObj ? { src: customObj.src, mask: customObj.mask || null } : previewOf(p);
    const color = safeColor(textColorHex || $('#custom-text-color').val(), '#FBC02D');

    // Oran biliniyorsa kutu görselden önce boyutlansın (ürün değişince kutu zıplamasın)
    const aspect = knownAspect(pv.src);
    if (aspect && typeof window.updatePreviewBoxDimensions === 'function') {
        window.updatePreviewBoxDimensions(aspect);
    }

    paintPreview(document.getElementById('preview-overlay-img'), pv, color, function(aspect, status) {
        if (status === 'error') return;

        if (typeof window.updatePreviewBoxDimensions === 'function') {
            window.updatePreviewBoxDimensions(aspect || null);
        }
        setTimeout(() => {
            if (typeof window.fitTextToContainer === 'function') window.fitTextToContainer();
            if (typeof window.updateSocialPreview === 'function') window.updateSocialPreview();
        }, 30);
    });
};


window.getHardcodedAspect = function() {
    if (!window.currentProduct || window.currentProduct.id !== 3) return null;
    const variantIdx = parseInt($('#custom-object-input').val() || '0', 10);
    if (variantIdx === 0) return 1.1736;
    if (variantIdx === 1) return 1.0453;
    if (variantIdx === 2) return 1.5914;
    return null;
};

window.updatePreviewBoxDimensions = function(aspect) {
    const hardcoded = window.getHardcodedAspect();
    if (hardcoded) aspect = hardcoded;

    if (!aspect && window.currentPreviewAspect) {
        aspect = window.currentPreviewAspect;
    }
    if (!aspect) return;
    window.currentPreviewAspect = aspect;
    
    const $container = $('#advanced-2d-preview-container');
    const containerWidth = $container.width() || $('#product-detail-page .product-images').width() || 340;
    const isMobile = window.innerWidth <= 768;
    // Önizleme galeri kutusunun içinde (2026-12-02): kutunun yüksekliğine sığar (fotoğraflarla aynı boyut)
    const maxHeight = $container.height() || (isMobile ? 195 : 220);
    
    let boxWidth, boxHeight;
    if (containerWidth / aspect <= maxHeight) {
        boxWidth = Math.floor(containerWidth);
        boxHeight = Math.floor(containerWidth / aspect);
    } else {
        boxHeight = maxHeight;
        boxWidth = Math.floor(maxHeight * aspect);
    }
    
    $('#advanced-2d-preview-box').css({
        'width': boxWidth + 'px',
        'height': boxHeight + 'px',
        'aspect-ratio': `${aspect}`,
        'margin': '0 auto'
    });
    
    if (typeof window.fitTextToContainer === 'function') {
        window.fitTextToContainer();
    }
};

/* Tek, rAF ile kısıtlanmış resize işleyicisi.
   Önceden iki ayrı ve kısıtlanmamış resize handler vardı; mobilde adres
   çubuğu her açılıp kapandığında art arda yerleşim hesabı tetikliyorlardı. */
let _resizeRaf = 0;
$(window).on('resize', function() {
    if (_resizeRaf) return;
    _resizeRaf = requestAnimationFrame(function() {
        _resizeRaf = 0;
                if (window.currentPreviewAspect && typeof window.updatePreviewBoxDimensions === 'function') {
            window.updatePreviewBoxDimensions();      // iï¿½inde fitTextToContainer da ï¿½agirir
        } else if (typeof window.fitTextToContainer === 'function') {
            window.fitTextToContainer();
        }
        if (typeof window.updateSocialPreview === 'function' && $('#product-detail-page').hasClass('active')) {
            window.updateSocialPreview();
        }
        const activeId = $('.page.active').attr('id');
        updateMobileHeader(activeId ? '#' + activeId : '#products-page');
    });
});

// --- DIAGONAL COLOR COMBINATIONS ---
function renderColorCombinations(p) {
    const $colorContainer = $('#color-combinations-container');
    $colorContainer.empty();

    if (p.colors && Array.isArray(p.colors)) {
        p.colors.forEach((c, index) => {
            const color1 = c.color1;
            const color2 = c.color2;
            const hasColor2 = Boolean(color2 && color2 !== color1);
            const label1 = c.label1 || (hasColor2 ? 'Yazı' : 'Renk');
            const label2 = c.label2 || (hasColor2 ? 'Zemin' : '');

            let btnHtml = '';
            let tooltipHtml = '';

            if (!hasColor2) {
                btnHtml = `<div class="diagonal-color-btn ${index === 0 ? 'active' : ''}" data-color1="${color1}" data-color2="${color1}" style="background: ${color1};">`;
                tooltipHtml = `<div class="elegant-tooltip"><div class="tooltip-row"><div class="tooltip-swatch" style="background: ${color1};"></div><span>${label1}</span></div></div>`;
            } else {
                btnHtml = `<div class="diagonal-color-btn ${index === 0 ? 'active' : ''}" data-color1="${color1}" data-color2="${color2}" style="background: linear-gradient(135deg, ${color1} 50%, ${color2} 50%);">`;
                tooltipHtml = `<div class="elegant-tooltip"><div class="tooltip-row"><div class="tooltip-swatch" style="background: ${color1};"></div><span>${label1}</span></div><div class="tooltip-row"><div class="tooltip-swatch" style="background: ${color2};"></div><span>${label2}</span></div></div>`;
            }

            $colorContainer.append($(btnHtml + tooltipHtml + `</div>`));

            if (index === 0) {
                $('#custom-text-color').val(color1);
                $('#custom-obj-color').val(color2 || color1);
                $('.preview-object-color-layer').css('background-color', color2 || color1);
            }
        });
    }
}

$(document).on('click', '.diagonal-color-btn', function() {
    $('.diagonal-color-btn').removeClass('active');
    $(this).addClass('active');
    const c1 = $(this).data('color1');
    const c2 = $(this).data('color2');
    $('#custom-text-color').val(c1);
    $('#custom-obj-color').val(c2);

    // Update previews
    $('.preview-dynamic-text').css('color', c1);
    $('.preview-dynamic-logo[data-raster!="1"]').css('background-color', c1);
    if(window.updateSocialPreview) window.updateSocialPreview();
    $('.preview-object-color-layer').css('background-color', c2);
    if (typeof currentProduct !== 'undefined' && currentProduct) {
        // Transparan kısımlar arka plan rengine (c2) dönüşmeli
        $('.preview-object-color-layer').css('background-color', c2 || c1);
        
        // Siyah kısımlar yazı rengine (c1) dönüşmeli
        let customObj = null;
        if (currentProduct.isCustomObject) {
            const idx = $('#custom-object-input').val() || 0;
            customObj = currentProduct.isCustomObject[idx] || currentProduct.isCustomObject[0];
        }
        window.applyFilterToPreview(currentProduct.id, c1, customObj);
    }
});





