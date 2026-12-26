import { paintPreview, previewOf, placeSocialOverlays, customObjFor, itemSocialState, logoLayerStyle } from "../preview-engine.js?v=111";
// Ürün kataloğu ana sayfayla ortak (önceden burada eskimiş bir kopyası vardı)
import { products, applyProductOverrides, cacheOverrides, boyBul, boyFiyat } from "../products.js?v=37";
import { shipEstimate } from "../delivery.js?v=1";
import { captureSource, readSource, readFirstSource } from "../kaynak.js?v=6";
import { crossSell } from "../capraz.js?v=7";
captureSource();
import { offerGuestAccount, rememberGuest } from "./guest-account.js?v=1";

// Config Sabit Tutuldu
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
// reCAPTCHA Enterprise site key (gizli değil). Google Cloud > Security > reCAPTCHA > engrare-appcheck
const APPCHECK_SITE_KEY = "6LdZF8wtAAAAAGjU6iUcHZyLuErVbN4N7KK6vPx9";

/* --------------------------------------------------------------------------
   FIREBASE: TEMBEL (LAZY) YÜKLEME
   Önceden 4 Firebase SDK modülü (~450 KB) statik import ediliyordu; bu yüzden
   localStorage'dan okunan sipariş özeti bile SDK inip ayrıştırılmadan ekrana
   gelmiyordu. Artık SDK ilk çizimden sonra arka planda yükleniyor; Firebase'e
   ihtiyaç duyan her işleyici başında `await fbReady()` çağırıyor.
   -------------------------------------------------------------------------- */
let auth, db, functions;
let onAuthStateChanged, signInAnonymously;
let ref, set, push, onValue, get, update;
let httpsCallable, appCheckReady;

let _fbPromise = null;
function fbReady() {
    if (!_fbPromise) {
        _fbPromise = Promise.all([
            import("firebase/app"),
            import("firebase/auth"),
            import("firebase/database"),
            import("firebase/functions")
        ]).then(([appM, authM, dbM, fnM]) => {
            ({ onAuthStateChanged, signInAnonymously } = authM);
            ({ ref, set, push, onValue, get, update } = dbM);

            const app = appM.initializeApp(firebaseConfig);
            // Bot koruması: sipariş/ödeme fonksiyonları App Check belirteci olmayan istekleri reddeder.
            // reCAPTCHA (~350 KB) telefonda oturum isteğiyle yarışmasın diye oturumdan SONRA yüklenir;
            // her fonksiyon çağrısı önce onu bekler.
            let acPromise = null, acM = null, appCheck = null;
            appCheckReady = () => acPromise ||= import("firebase/app-check").then(m => {
                acM = m;
                appCheck = m.initializeAppCheck(app, { provider: new m.ReCaptchaEnterpriseProvider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
            });
            // Önce kendi sunucumuz (edit-api.engrare.com/api/fn/), ulaşılamazsa Firebase (../fn-kopru.js; sipariş/ödeme iki kez açılmaz)
            const kopruP = import("../fn-kopru.js?v=3").then(({ fnKopru }) => fnKopru({
                fnM, functions: fnM.getFunctions(app, 'europe-west1'),
                kullanici: async () => { if (auth && auth.authStateReady) await auth.authStateReady(); return auth && auth.currentUser; },
                appCheck: async () => (await acM.getToken(appCheck)).token
            }));
            httpsCallable = (_fns, name) => async (data) => { await appCheckReady(); return (await kopruP)(name)(data); };
            auth      = authM.initializeAuth(app, { persistence: [authM.indexedDBLocalPersistence, authM.browserLocalPersistence, authM.browserSessionPersistence] });   // getAuth() giriş çerçevesini (~100 KB) indirir; açılır pencere girişi kullanılmıyor
            db        = dbM.getDatabase(app);
            functions = fnM.getFunctions(app, 'europe-west1');
        });
    }
    return _fbPromise;
}

/* GA4 satın alma olayı (yalnızca çerez onayıyla gider; aynı sipariş için bir kez) */
const gaItems = (list) => list.map(i => ({ item_id: String(i.productId), item_name: i.name, price: i.price, quantity: i.quantity || 1 }));
function trackPurchase(orderId, value, items) {
    try {
        if (localStorage.getItem('engrare_ga_' + orderId)) return;
        localStorage.setItem('engrare_ga_' + orderId, '1');
    } catch (e) { /* özel gezinti: yine de gönder */ }
    window.olcumOlay && window.olcumOlay('purchase');
    window.trackEvent && window.trackEvent('purchase', { transaction_id: String(orderId), currency: 'TRY', value, items });
}

let cart = [];
let selectedAddress = null;
let shippingCost = 0; // kargo ücretsiz; yalnızca seçilirse öncelikli üretim ücreti
let appliedDiscount = null;
let savedAddresses = {};
let isProcessingPayment = false;
let lastRejectedAddress = ''; // adres doğrulaması reddettiği son adres (aynı adresle ikinci basışta devam edilir)

/* --- XSS KORUMASI --- */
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

/* CSS url(...) içinde güvenle kullanılabilecek adres (tırnak/parantez içermez) */
function safeUrl(value) {
    return (typeof value === 'string' && /^[A-Za-z0-9\-._~:/?#@!$&+,=%;]+$/.test(value)) ? value : '';
}

function isDigitalOnlyCart() {
    return Array.isArray(cart) && cart.length > 0 && cart.every(i => i && i.ozelTeklifDijital);
}

function applyDigitalCheckoutUI() {
    const dig = isDigitalOnlyCart();
    if (!dig) return;
    $('#guest-contact-section, #guest-address-section').show();
    $('#user-address-section').hide();
    $('#guest-address-section .step-title').text('Alıcı Bilgileri (Dijital Teslimat)');
    $('#ship-address').closest('.form-group').hide();
    $('#ship-city').closest('.form-grid-2').hide();
    $('#gift-box').hide();
    const $shipOpts = $('.shipping-options').filter((_, el) => $(el).find('input[name="shipping-method"]').length > 0);
    $shipOpts.hide();
    $shipOpts.prev('h3.step-title').hide();
    $('input[name="shipping-method"][value="standard"]').prop('checked', true);
    $('#contact-phone').attr({ maxlength: '20', placeholder: '05XX XXX XX XX / +994...' });
    $('#summary-shipping-val, #shipping-cost-display').text('Dijital Teslimat');
}

/* Misafir formu mu, kayıtlı adresler mi (üst menüde de Giriş Yap / Profil). Firebase inene kadar son bilinen
   oturum tipiyle hemen gösterilir (engrare_uye, ana sayfa ve bu sayfa yazar); oturum çözülünce düzeltilir. */
function showCheckoutMode(registered) {
    localStorage.setItem('engrare_uye', registered ? '1' : '0');
    $('#guest-contact-section, #guest-address-section').toggle(!registered);
    $('#user-address-section').toggle(registered);
    $('#nav-login-btn').css('display', registered ? 'none' : 'flex');
    $('#nav-user-profile').css('display', registered ? 'flex' : 'none');
    applyDigitalCheckoutUI();
}

/* Alan bilgi ipucu ("?" simgesi): masaüstünde fareyle gelince, telefonda dokununca açılır.
   Tek yüzen kutu kullanılır: sütunların kenarında taşmaz, kaydırılabilir alanlarda kırpılmaz. */
function initHelpTips() {
    const $pop = $('<div class="help-pop" role="tooltip"></div>').appendTo('body');
    const canHover = window.matchMedia('(hover: hover)').matches;
    let current = null;
    const hide = () => {
        $pop.removeClass('show');
        if (current) $(current).removeClass('active');
        current = null;
    };
    const show = (btn) => {
        hide();
        current = btn;
        $(btn).addClass('active');
        $pop.text(btn.dataset.tip).addClass('show');
        const r = btn.getBoundingClientRect(), w = $pop.outerWidth(), h = $pop.outerHeight();
        const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
        const top = r.bottom + 8 + h > window.innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
        $pop.css({ left, top });
    };
    $(document).on('click', '.help-tip', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!canHover) current === this ? hide() : show(this);
    });
    if (canHover) {
        $(document).on('mouseenter focusin', '.help-tip', function() { show(this); });
        $(document).on('mouseleave focusout', '.help-tip', hide);
    }
    $(document).on('click touchstart', (e) => { if (current && !$(e.target).closest('.help-tip').length) hide(); });
    $(window).on('scroll resize', hide);
}

$(document).ready(function() {
    initHelpTips();
    $('.ship-est').each(function() { $(this).text(shipEstimate($(this).data('method'))); });
    loadCart();
    loadProductOverrides();
    // Boş sepetle ödeme formu gösterme: sepet sayfasına dön (orada "sepet boş" ekranı var)
    if (!cart.length) { location.replace('/?checkout'); return; }
    showCheckoutMode(localStorage.getItem('engrare_uye') === '1');

    // Auth State Yönetimi — SDK indikten sonra bağlanır (ilk çizimi bloklamaz)
    fbReady().then(() => onAuthStateChanged(auth, async (user) => {
        showCheckoutMode(!!user && !user.isAnonymous);
        appCheckReady().catch(() => {}); // formlar açıldı, reCAPTCHA artık arka planda insin
        if (user) {
            if (!user.isAnonymous) {
                // REGISTERED USER MODE

                // Adresler profilden bağımsız yüklensin: profil okunamazsa ödeme engellenmesin
                loadUserAddresses(user.uid);
            }
        }
        // Giriş yoksa misafir oturumu burada değil, ödeme anında açılır (processPayment)
    }));

    // Telefon Formatlama / Maskeleme Fonksiyonu (05XX XXX XX XX)
    function formatPhoneNumber(value) {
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
    }

    $('#contact-phone, #new-addr-phone').on('input', function() {
        if (this.id === 'contact-phone' && isDigitalOnlyCart()) {
            const clean = this.value.replace(/[^\d+\s-]/g, '').slice(0, 20);
            if (this.value !== clean) this.value = clean;
            return;
        }
        const formatted = formatPhoneNumber(this.value);
        if (this.value !== formatted) {
            this.value = formatted;
        }
    });

    // Özet: masaüstünde sağ sütun, telefonda 3. adım (max-width: 768px, CSS ile aynı)
    // Yalnızca hedef kapsayıcı değiştiğinde taşı: mobilde klavye açılınca tetiklenen resize'da
    // DOM'dan sökülüp yeniden eklenirse içindeki indirim kodu alanı odağını (focus) kaybedip klavyeyi kapatır.
    function handleSummaryPosition() {
        const $summary = $('.checkout-summary');
        if (!$summary.length) return;
        if (window.innerWidth <= 768) {
            if (!$summary.parent().is('#mobile-summary-placeholder')) {
                $summary.appendTo('#mobile-summary-placeholder');
            }
        } else {
            if (!$summary.parent().is('.checkout-wrapper')) {
                $('.checkout-wrapper').append($summary);
            }
        }
    }
    handleSummaryPosition();
    $(window).resize(handleSummaryPosition);

    // Kargo Seçimi Değişimi
    $('input[name="shipping-method"]').change(function() {
        $('input[name="shipping-method"]').closest('.delivery-option').removeClass('active');
        $(this).closest('.delivery-option').addClass('active');
        updateTotals();
    });

    // Ödeme Sekmeleri Geçişleri
    $('.pay-tab').click(function() {
        $('.pay-tab').removeClass('active');
        $(this).addClass('active');
        const method = $(this).data('method');
        $('.payment-content').hide();
        $(`#pay-${method}`).fadeIn();
    });

    // Alt çubuk: tutara basınca fiyat dökümü yukarı açılır; dışarı basınca / Esc ile kapanır
    const setBarDetail = (open) => {
        $('#pay-bar-detail').prop('hidden', !open);
        $('#pay-total-toggle').attr('aria-expanded', open ? 'true' : 'false').toggleClass('open', open);
    };
    $('#pay-total-toggle').on('click', function() { setBarDetail($(this).attr('aria-expanded') !== 'true'); });
    $(document).on('click touchstart', (e) => {
        if (!$(e.target).closest('#pay-bar-detail, #pay-total-toggle').length) setBarDetail(false);
    });
    $(document).on('keydown', (e) => { if (e.key === 'Escape') setBarDetail(false); });

    // Ön bilgilendirme / sözleşme / KVKK metinleri aynı sayfada pencere olarak açılır (yeni sekme gerekmez)
    $(document).on('click', 'a[data-legal]', function(e) {
        e.preventDefault();
        openLegal(this.dataset.legal, this.href);
    });

    // Hediye kutusu: işaretlenince not ve gönderen adı açılır
    $('#gift-check').on('change', function() {
        $('#gift-fields').prop('hidden', !this.checked);
        $('#gift-box').toggleClass('on', this.checked);
        if (this.checked) $('#gift-note').trigger('focus');
    });
    $('#gift-note').on('input', function() { $('#gift-note-count').text(this.value.length); });

    // Ön bilgilendirme onay kutusu işaretlenince kırmızı uyarıyı kaldır
    $('#preinfo-check').on('change', function() {
        if (this.checked) {
            $(this).closest('.preinfo-check').removeClass('preinfo-error');
        }
    });

    // Yeni Adres Ekleme Tetikleyici
    $('#btn-add-address').click(() => {
        if ($('#new-address-form').is(':visible') && !$('#edit-addr-id').val()) {
            $('#new-address-form').slideUp();
            $('#new-address-form input, #new-address-form select').val('');
            return;
        }
        $('#edit-addr-id').val('');
        $('#new-addr-title').val('');
        $('#new-addr-name').val('');
        $('#new-addr-surname').val('');
        $('#new-addr-full').val('');
        $('#new-addr-city').val('');
        $('#new-addr-district').val('');
        $('#new-addr-phone').val('');
        $('#new-address-form').slideDown();
    });
        
    // Adres Kaydetme
    $('#btn-save-address').click(async () => {
        await fbReady();
        const user = auth.currentUser;
        if(!user) return;

        const name = $('#new-addr-name').val().trim();
        const surname = $('#new-addr-surname').val().trim();
        const fullAddress = $('#new-addr-full').val().trim();
        // Ana sayfadaki "Adreslerim" de bu adresi okuyabilsin diye iki formatın alanları birlikte yazılıyor
        const addr = {
            title: $('#new-addr-title').val().trim(),
            name: name,
            surname: surname,
            fullname: `${name} ${surname}`.trim(),
            address: fullAddress,
            details: fullAddress,
            city: $('#new-addr-city').val().trim(),
            district: ($('#new-addr-district').val() || '').trim(),
            phone: $('#new-addr-phone').val().trim()
        };

        const phoneDigits = addr.phone.replace(/\D/g, '');
        const isPhoneValid = (phoneDigits.length === 11 && phoneDigits.startsWith('05')) || (phoneDigits.length === 10 && phoneDigits.startsWith('5'));
        if(!addr.title || !addr.address || !addr.name || !addr.surname || !addr.city || !addr.district || !isPhoneValid) {
            showToast(!isPhoneValid ? "Lütfen geçerli bir cep telefonu numarası girin (Örn: 05xx xxx xx xx)." : "Lütfen zorunlu alanları doldurun.", "error");
            return;
        }

        const editId = $('#edit-addr-id').val();
        const $btn = $('#btn-save-address');
        $btn.prop('disabled', true);

        try {
            if (editId) {
                const editRef = ref(db, `users/${user.uid}/addresses/${editId}`);
                window.lastSavedAddressId = editId;
                await update(editRef, addr);
                showToast("Adres başarıyla güncellendi ve seçildi.", "success");
            } else {
                const newRef = push(ref(db, `users/${user.uid}/addresses`));
                window.lastSavedAddressId = newRef.key;
                await set(newRef, addr);
                showToast("Adres kaydedildi ve seçildi.", "success");
            }

            $('#new-address-form').slideUp();
            $('#new-address-form input, #new-address-form select').val(''); // Temizle
            $('#edit-addr-id').val('');
        } catch (error) {
            console.error("Adres kaydedilemedi:", error);
            window.lastSavedAddressId = null;
            showToast("Adres kaydedilemedi. Lütfen bilgileri kontrol edip tekrar deneyin.", "error");
        } finally {
            $btn.prop('disabled', false);
        }
    });

    // Adres Düzenleme Butonu (satır içi onclick yerine: adres verisi HTML'e gömülmüyor)
    $(document).on('click', '.btn-addr-edit', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const id = String($(this).attr('data-id'));
        if ($('#new-address-form').is(':visible') && $('#edit-addr-id').val() === id) {
            $('#new-address-form').slideUp();
            $('#new-address-form input, #new-address-form select').val('');
            $('#edit-addr-id').val('');
            return;
        }
        const addr = savedAddresses[id];
        if (!addr) return;
        const fallbackName = (addr.fullname || '').split(/\s+/);
        $('#edit-addr-id').val(id);
        $('#new-addr-title').val(addr.title || '');
        $('#new-addr-name').val(addr.name || fallbackName[0] || '');
        $('#new-addr-surname').val(addr.surname || fallbackName.slice(1).join(' '));
        $('#new-addr-full').val(addr.address || addr.details || '');
        $('#new-addr-city').val(addr.city || '');
        $('#new-addr-district').val(addr.district || '');
        $('#new-addr-phone').val(addr.phone || '');
        $('#new-address-form').slideDown();
    });

    // Adres Seçimi Değişimi
    $(document).on('change', 'input[name="shipping-address"]', function() {
        $('.address-option').removeClass('active');
        $(this).closest('.address-option').addClass('active');
        const id = String($(this).attr('data-id'));
        window.currentSelectedAddressId = id;
        if (savedAddresses[id]) selectedAddress = savedAddresses[id];
    });

    // İndirim Kodu Uygulama Butonu
    $('#btn-apply-discount').click(async function() {
        const code = $('#discount-code-input').val().trim();
        const $msg = $('#discount-message');
        $msg.text('').removeClass('success error');
                
        if(!code) return;

        $(this).prop('disabled', true).text('Kontrol...');

        try {
            await fbReady();
            const verifyDiscount = httpsCallable(functions, 'verifyDiscount');
            const result = await verifyDiscount({ code: code });
            const data = result.data;

            if (data.valid) {
                appliedDiscount = data;
                sessionStorage.setItem('engrare_coupon', code);
                                
                // Başarılı Arayüz Güncellemeleri
                $('#discount-input-container').hide();
                $('#discount-applied-container').css('display', 'flex'); 
                $('#applied-code-text').text(code);
                updateTotals();

                const cartSubtotal = roundMoney(cart.reduce((sum, i) => sum + i.price * (parseInt(i.quantity) || 1), 0));
                if (calculateDiscount(cartSubtotal, shippingCost).isBulk) {
                    // Kupon ve toplu alım indirimi birleşmez; sunucu da daha avantajlı olanı uygular
                    $msg.text('Toplu alım indiriminiz (%15) bu koddan daha avantajlı olduğu için kod uygulanmadı.').addClass('success');
                } else {
                    $msg.text(`İndirim uygulandı: ${code}`).addClass('success');
                    showToast("İndirim kodu uygulandı.", "success");
                }
            } else {
                appliedDiscount = null;
                sessionStorage.removeItem('engrare_coupon');
                $msg.text(data.message || "Geçersiz kod.").addClass('error');
                updateTotals();
            }
        } catch (error) {
            console.error(error);
            $msg.text("Bir hata oluştu.").addClass('error');
        } finally {
            $('#btn-apply-discount').prop('disabled', false).text('Uygula');
        }
    });

    // İndirim Kodunu Kaldırma Butonu
    $('#btn-remove-discount').click(function() {
        appliedDiscount = null;
        sessionStorage.removeItem('engrare_coupon');
        $('#discount-code-input').val('');
        $('#discount-applied-container').hide();
        $('#discount-input-container').show();
        $('#discount-message').text('');
        updateTotals();
        showToast("İndirim kaldırıldı.", "success");
    });

    // F5 / "Sepete Dön" sonrası kupon kaybolmasın: sunucuda yeniden doğrulanır
    const savedCoupon = sessionStorage.getItem('engrare_coupon');
    if (savedCoupon) {
        $('#discount-code-input').val(savedCoupon);
        $('#btn-apply-discount').click();
    }

    // Siparişi Tamamla Butonu Tetikleyicisi
    $('#btn-complete-order').click(processPayment);

    // Geri tuşu ile gelindiğinde (bfcache) butonun takılı kalmasını önleme
    $(window).on('pageshow', function(e) {
        if (e.originalEvent && e.originalEvent.persisted) {
            renderCheckoutButton(false);
            updateTotals();
        }
    });
});

const TEKLIF_ODEME_KEY = new URLSearchParams(location.search).get('teklif') || '';

function loadCart() {
    let stored = null;
    try {
        stored = JSON.parse((TEKLIF_ODEME_KEY ? sessionStorage.getItem('engrare_teklif_sepet') : localStorage.getItem('engrare_cart')) || 'null');
    } catch (e) {
        console.error("Sepet verisi okunamadı:", e);
    }
    const initialLen = Array.isArray(stored) ? stored.length : 0;
    // Yalnızca güncel katalogda bulunan ürünleri tut (teklif linkinden gelindiyse yalnız o teklif kalemi gösterilir)
    cart = Array.isArray(stored) ? stored.filter(item => item && typeof item === 'object' && products.some(p => p.id === item.productId) && (!TEKLIF_ODEME_KEY || item.teklif === TEKLIF_ODEME_KEY)) : [];
    if (!TEKLIF_ODEME_KEY && cart.length !== initialLen) {
        localStorage.setItem('engrare_cart', JSON.stringify(cart));
    }
    // Fiyat ve ad her zaman güncel katalogdan (sunucu da aynı şekilde yeniden hesaplıyor); özel teklif linki sunucudan doğrulanır
    cart.forEach(item => {
        if (item.ozelTeklif) {
            const ozelF = Number(item.ozelTeklifFiyat);
            if (Number.isInteger(ozelF) && ozelF >= 10) item.price = ozelF;
            if (item.ozelTeklifAd) item.name = item.ozelTeklifAd;
            return;
        }
        const p = products.find(prod => prod.id === item.productId);
        if (p) {
            // büst teklifinin boyları katalogdan değil teklif tablosundandır (ör. 25 cm): tabloda olan boya dokunulmaz
            const teklifBoy = !!(item.teklifTablo && item.boy && ((item.renkli ? item.teklifTablo.fiyatRenkli : item.teklifTablo.fiyat) || {})[item.boy]);
            if (p.boylar && !teklifBoy) item.boy = boyBul(p, item.boy).cm;   // boy seçenekli ürün: fiyat boya göre (sunucu boyFiyat ile aynı)
            // müşteriye özel teklif fiyatı (teklif/teklif.js; myScript.js kalemBoyFiyat ile aynı kural, sunucu attachPortre ile uygular)
            const ozel = p.boylar && item.teklifFiyat ? item.teklifFiyat[item.boy] : null;
            item.price = p.boylar ? (Number.isInteger(ozel) && ozel > 0 && ozel <= boyFiyat(p, item.boy) ? ozel : boyFiyat(p, item.boy)) : p.price; item.name = p.name;
            // büst teklifi (teklif linkindeki boy/renk tablosu): fiyat tablodan; sunucu attachPortre portre sunucusundaki kayıttan doğrular
            if (item.teklifTablo && item.boy) {
                const tablo = item.renkli ? item.teklifTablo.fiyatRenkli : item.teklifTablo.fiyat;
                const v = tablo ? Number(tablo[item.boy]) : NaN;
                if (Number.isInteger(v) && v >= 49) item.price = v;
            }
        }
        // Artık sunulmayan renk çiftleri ilk kombinasyona çekilir (sunucu da yalnızca bu çiftleri kabul ediyor)
        if (p && p.colors && !p.colors.some(c => c.color1 === item.textColor && c.color2 === item.objColor)) {
            item.textColor = p.colors[0].color1;
            item.objColor = p.colors[0].color2;
        }
    });
    $('#cart-badge').text(cart.length);
    renderCartSummary();
}

/* Admin panelinden (RTDB config/products) düzenlenen ürün ad/fiyat değerlerini yükler ve
   sepeti güncel fiyatlarla yeniden çizer. Tahsil edilen tutarı yine sunucu hesaplar. */
async function loadProductOverrides() {
    try {
        await fbReady();
        const snap = await get(ref(db, 'config/products'));
        if (!snap.exists()) return;
        applyProductOverrides(snap.val());
        cacheOverrides(snap.val());
        loadCart(); // fiyat/adları güncel katalogdan yeniden eşitler ve sepeti çizer
    } catch (e) {
        console.warn("Ürün geçersiz kılmaları yüklenemedi, varsayılanlar kullanılıyor:", e.message);
    }
}

function resolveAssetPath(src) {
    if (!src || typeof src !== 'string') return '';
    // Varsayılan logo content/images/ altına taşınmadan önce sepete eklenen ürünler eski yolu taşır (sunucu: cleanLogoUrl)
    if (src === './content/engrare_logo_elegant.svg') src = './content/images/engrare_logo_elegant.svg';
    if (src.startsWith('./')) return '../' + src.slice(2);
    if (src.startsWith('content/')) return '../' + src;
    return src;
}

/* Önizleme kutusunun en-boy oranı */
function previewAspectFor(p, item) {
    /* Görsel yüklenene kadarki ilk tahmin; yüklenince kutu gerçek orana göre boyutlanıyor. */
    if (!p) return 16 / 9;
    if (p.id === 1 || p.id === 2) return 16 / 9;
    if (p.isCustomObject) {
        const sel = (item.selectedObject || "").toLowerCase();
        if (sel.includes("fenerbahçe") || sel.includes("fb")) return 0.894;
        if (sel.includes("galatasaray") || sel.includes("gs")) return 0.653;
        if (sel.includes("trabzon")) return 0.678;
        if (sel.includes("beşiktaş") || sel.includes("bjk")) return 0.699;
        return 0.75;
    }
    return 16 / 9;
}

function renderCartSummary() {
    const $list = $('#order-items-list');
    let subtotal = 0;
    const rows = [];

    cart.forEach((item, index) => {
        const qty = parseInt(item.quantity || item.configuration?.quantity || 1) || 1;
        subtotal += item.price * qty;

        const p = products.find(prod => prod.id === item.productId);
        const textColor = safeColor(item.textColor, '#FBC02D');
        const objColor = safeColor(item.objColor, textColor);
        // "./content/..." gibi göreli logolar bu sayfada bir üst klasörden çözülmeli
        const logoUrl = safeUrl(resolveAssetPath(item.logoUrl));

        const aspect = previewAspectFor(p, item);
        const maxBox = paymentPreviewMax();
        let innerW, innerH;
        if (aspect >= 1) {
            innerW = maxBox;
            innerH = Math.max(22, Math.round(maxBox / aspect));
        } else {
            innerH = maxBox;
            innerW = Math.max(22, Math.round(maxBox * aspect));
        }

        const textArea = (customObjFor(p, item) && customObjFor(p, item).previewTextArea) || (p && p.previewTextArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };
        const isCustomObj = p && p.isCustomObject;
        const selObj = customObjFor(p, item);
        const logoArea = (selObj && selObj.previewLogoArea) || (p && p.previewLogoArea) || { top: '15%', left: '10%', width: '80%', height: '70%' };
        // QR standı: ana sayfadaki sepetle aynı katman id düzeni (payment-social-{qr|logo}-{area|img}-{1|2}-index)
        const socialLayers = isCustomObj ? [1, 2].map(i => `
                        <div id="payment-social-qr-area-${i}-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                            <img id="payment-social-qr-img-${i}-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:fill;">
                        </div>
                        <div id="payment-social-logo-area-${i}-${index}" style="position: absolute; top:0; left:0; width:100%; height:100%; z-index: 3; display: none; transform-origin: 0 0;">
                            <img id="payment-social-logo-img-${i}-${index}" src="" style="position:absolute; width:100%; height:100%; object-fit:contain;">
                        </div>`).join('') : '';

        rows.push(`
            <div class="summary-item">
                <!-- 2D Canlı Önizleme Kutusu (Salt Okunur) -->
                <div class="payment-2d-box">
                    ${(item.portreJob || item.ozelTeklif) ? `<img src="${safeUrl(item.ozelTeklifGorsel || item.portreCizgi || (item.image && item.image.src)) || ''}" alt="${escapeHtml(item.name || 'Ürün')}" style="width:100%;height:100%;object-fit:cover;border-radius:4px;background:${item.ozelTeklif ? '#1f2125' : '#C4C4C8'};">` : `
                    <div class="payment-preview-inner" id="payment-preview-inner-${index}" style="position: relative; overflow: hidden; border-radius: 4px; width: ${innerW}px; height: ${innerH}px; background: #ffffff;">
                        <!-- Zemin Renk Katmanı -->
                        <div class="payment-obj-layer" id="payment-obj-layer-${index}" style="position: absolute; inset: 0; background-color: ${objColor}; z-index: 1;"></div>
                        
                        <!-- Kırpılmış PNG Görseli -->
                        <img class="payment-overlay-img" id="payment-overlay-img-${index}" src="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; z-index: 2; display: none;">
                        
                        <!-- Canlı Metin Alanı -->
                        ${isCustomObj ? '' : `
                        <div class="payment-printable-area" id="payment-print-area-${index}" style="position: absolute; top: ${textArea.top}; left: ${textArea.left}; width: ${textArea.width}; height: ${textArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                            <span class="payment-dynamic-text" id="payment-dynamic-text-${index}" style="color: ${textColor}; font-family: 'AGENCYB', sans-serif; font-size: 13px; font-weight: 700; text-align: center; width: auto; word-break: break-word; display: inline-block; line-height: 1;">${escapeHtml(item.customText || '')}</span>
                        </div>
                        `}

                        <!-- Canlı Logo Alanı -->
                        ${logoUrl ? `
                        <div class="payment-logo-area" id="payment-logo-area-${index}" style="position: absolute; top: ${logoArea.top}; left: ${logoArea.left}; width: ${logoArea.width}; height: ${logoArea.height}; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                            <div class="payment-dynamic-logo" id="payment-dynamic-logo-${index}" style="${logoLayerStyle(logoUrl, textColor)}"></div>
                        </div>
                        ` : ''}
                        ${socialLayers}
                    </div>`}
                </div>

                <!-- Bilgi Alanı (Düzenleme Yok) -->
                <div class="item-info">
                    <div class="item-name">${escapeHtml(item.name)}</div>
                    ${item.selectedObject ? `<div class="item-meta">${item.productId === 3 ? 'Stand Tipi' : 'Seçenek'}: <span style="font-weight:600; color:var(--text-main);">${escapeHtml(item.selectedObject)}</span></div>` : ''}
                    ${item.boy ? `<div class="item-meta">Boy: <span style="font-weight:600; color:var(--text-main);">${escapeHtml(item.boy)} cm</span> <small>(kaide dahil)</small></div>` : ''}
                    ${item.teklifTablo ? `<div class="item-meta">Renk: <span style="font-weight:600; color:var(--text-main);">${item.renkli ? 'Renkli (önizlemedeki renklerle)' : 'Tek renk'}</span></div>` : ''}
                    ${item.customText ? `<div class="item-meta">Yazı: <span style="font-weight:600; color:var(--text-main);">"${escapeHtml(item.customText)}"</span></div>` : ''}
                    <div class="item-meta">Adet: <span style="font-weight:600; color:var(--text-main);">${escapeHtml(qty)}</span></div>
                </div>
                <div class="item-price">${formatTL(item.price * qty)}</div>
            </div>
        `);
    });

    // Tek DOM yazımı, ardından önizlemeler
    $list.html(rows.join(''));
    for (let i = 0; i < cart.length; i++) renderPaymentItemPreview(i);
    // Önizleme yazıları yazı tipi (AGENCYB) inmeden ölçülürse yanlış boyutta kalıyor: inince yeniden sığdır
    if (document.fonts && document.fonts.load) {
        document.fonts.load("1em 'AGENCYB'").then(() => cart.forEach((_, i) => fitPaymentItemText(i)), () => {});
    }

    $('#summ-subtotal').text(formatTL(subtotal));
    updateTotals();
}

function fitPaymentItemText(index) {
    const $container = $(`#payment-print-area-${index}`);
    const $text = $(`#payment-dynamic-text-${index}`);
    if (!$container.length || !$text.length) return;

    const textVal = $text.text().trim();
    if (!textVal) return;

    const containerW = $container.width();
    const containerH = $container.height();
    if (containerW <= 0 || containerH <= 0) return;

    let fontSize = containerH * 0.92;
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
}

/* Önizleme kutusunun iç ölçüsü CSS'ten (--payment-preview-max; dar ekranda küçük) */
const paymentPreviewMax = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--payment-preview-max')) || 82;

function renderPaymentItemPreview(index) {
    const item = cart[index];
    if (!item || item.portreJob || item.ozelTeklif) return;
    const p = products.find(prod => prod.id === item.productId);

    const obj = customObjFor(p, item);
    const pv = previewOf(p, item);

    // Ortak, önbellekli motor. Ana sayfadaki sepet gibi stand görseli de yazı rengine boyanır.
    // Görsel yolları site köküne göre; bu sayfa bir alt klasörde.
    paintPreview(document.getElementById(`payment-overlay-img-${index}`),
        { src: resolveAssetPath(pv.src), mask: pv.mask && resolveAssetPath(pv.mask) },
        safeColor(item.textColor, '#FBC02D'), function(aspect, status) {
        if (status === 'error') return;
        const box = document.getElementById(`payment-preview-inner-${index}`);
        if (!box) return;
        if (aspect) {
            const maxBox = paymentPreviewMax(), minSide = 22;
            box.style.width = (aspect >= 1 ? maxBox : Math.max(minSide, Math.round(maxBox * aspect))) + 'px';
            box.style.height = (aspect >= 1 ? Math.max(minSide, Math.round(maxBox / aspect)) : maxBox) + 'px';
        }
        // Kutu görselin oranında (boşluk yok); ölçü stilden okunur
        if (obj) {
            placeSocialOverlays(obj, 'payment', `-${index}`, itemSocialState(item),
                { x: 0, y: 0, w: parseFloat(box.style.width), h: parseFloat(box.style.height) });
        }
        setTimeout(() => fitPaymentItemText(index), 40);
    });
}

/* İndirim hesabı — functions/index.js > calculateTotals ile birebir aynı:
   kupon, öncelikli üretim ücreti dahil son fiyat (ara toplam + öncelikli ücret) üzerinden hesaplanır
   ve en fazla o tutar kadar düşer; 3+ adette ara toplamın %15'i (toplu alım) kuponla birleşmez,
   hangisi daha avantajlıysa o uygulanır. */
const BULK_DISCOUNT_MIN_QTY = 3;
const BULK_DISCOUNT_RATE = 0.15;
const PRIORITY_RATE = 0.15; // Öncelikli üretim: ara toplamın %15'i (backend: index.js ile aynı olmalı)

function roundMoney(value) {
    return Math.round(value * 100) / 100;
}

function calculateDiscount(subtotal, priorityFee = 0) {
    const totalQty = cart.reduce((sum, i) => sum + (parseInt(i.quantity || i.configuration?.quantity || 1) || 1), 0);
    let couponAmount = 0;
    if (appliedDiscount) {
        const couponBase = roundMoney(subtotal + priorityFee);
        if (appliedDiscount.type === 'percent') {
            couponAmount = couponBase * (appliedDiscount.value / 100);
        } else if (appliedDiscount.type === 'fixed') {
            couponAmount = appliedDiscount.value;
        }
        couponAmount = roundMoney(Math.min(couponAmount, couponBase));
    }
    const bulkAmount = totalQty >= BULK_DISCOUNT_MIN_QTY ? roundMoney(subtotal * BULK_DISCOUNT_RATE) : 0;
    const useBulk = bulkAmount > 0 && bulkAmount >= couponAmount;
    return { amount: useBulk ? bulkAmount : couponAmount, isBulk: useBulk };
}

function updateTotals() {
    let subtotal = 0;
    cart.forEach(i => {
        const qty = parseInt(i.quantity || i.configuration?.quantity || 1) || 1;
        subtotal += i.price * qty;
    });
    subtotal = roundMoney(subtotal);

    const priorityFee = roundMoney(subtotal * PRIORITY_RATE);

    // Hazırlama Seçenekleri Kart Fiyat Etiketleri
    $('#standard-shipping-price').text('Ek ücret yok');
    $('#express-shipping-price').text('+' + formatTL(priorityFee));

    const selectedShipping = isDigitalOnlyCart() ? 'standard' : ($('input[name="shipping-method"]:checked').val() || 'standard');
    const isExpress = selectedShipping === 'express';
    applyDigitalCheckoutUI();
    // Kargo her siparişte ücretsiz (özette sabit "Ücretsiz"); sunucu da yalnızca öncelikli üretim ücretini ekler
    shippingCost = isExpress ? priorityFee : 0;

    const discount = calculateDiscount(subtotal, shippingCost);
    const discountAmount = discount.amount;

    // Sipariş Özeti Satırları: Kargo ve Üretim Hızı Ayrımı
    $('#summ-subtotal').text(formatTL(subtotal));

    // Öncelikli üretim isteğe bağlı bir ek: özette yalnızca seçilince görünür
    $('#summ-production-row').toggle(isExpress);
    $('#summ-production-speed').text('+' + formatTL(priorityFee));
        
    if (discountAmount > 0) {
        $('#summ-discount-row').show();
        $('#summ-discount-row > span').first().text(discount.isBulk ? 'Toplu Alım İndirimi (%15)' : 'İndirim');
        $('#summ-discount').text('-' + formatTL(discountAmount));
    } else {
        $('#summ-discount-row').hide();
    }

    const total = Math.max(0, subtotal + shippingCost - discountAmount);
        
    // Buton ve genel ara yüz fiyatlarını eşitle
    $('#summ-total').text(formatTL(total));
    // Alttaki ödeme çubuğunun fiyat dökümü
    $('#bar-subtotal').text(formatTL(subtotal));
    $('#bar-production-row').toggle(isExpress);
    $('#bar-production').text('+' + formatTL(priorityFee));
    $('#bar-discount-row').toggle(discountAmount > 0);
    $('#bar-discount-row > span').first().text(discount.isBulk ? 'Toplu Alım İndirimi (%15)' : 'İndirim');
    $('#bar-discount').text('-' + formatTL(discountAmount));
    $('#bar-total').text(formatTL(total));
    renderCheckoutButton(false, '', total);
}

/* Yasal metin penceresi: metin mevzuat sayfasından (tek güncel kaynak) çekilir, sözleşme sayfası A (ön bilgilendirme) ve
   B (sözleşme) diye ikiye ayrılır. Çekilemezse bağlantı yeni sekmede açılır. */
const LEGAL = {
    on:       { title: 'Ön Bilgilendirme Formu', url: '../mevzuat/sozlesme/', from: 'A.', to: 'B.' },
    sozlesme: { title: 'Mesafeli Satış Sözleşmesi', url: '../mevzuat/sozlesme/', from: 'B.', to: null },
    kvkk:     { title: 'KVKK Aydınlatma Metni', url: '../mevzuat/kvkk/' }
};
const legalCache = {};
async function legalDoc(url) {
    if (!legalCache[url]) {
        const res = await fetch(url, { credentials: 'omit' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        legalCache[url] = new DOMParser().parseFromString(await res.text(), 'text/html');
    }
    return legalCache[url];
}
async function openLegal(key, fallbackHref) {
    const cfg = LEGAL[key];
    if (!cfg) return;
    let $modal = $('#legal-modal');
    const sheetMode = () => window.matchMedia('(max-width: 768px)').matches;
    // Telefonda alt sayfa: açılışta ekranın ~%58'i, yukarı çekilince ~%92, aşağı çekilince kapanır
    const PEEK = () => Math.round(window.innerHeight * 0.58), FULL = () => Math.round(window.innerHeight * 0.92);
    if (!$modal.length) {
        $modal = $(`<div id="legal-modal" class="legal-modal" role="dialog" aria-modal="true" aria-labelledby="legal-title">
            <div class="legal-box">
                <div class="legal-grab"><span class="legal-handle"></span>
                    <div class="legal-head"><h3 id="legal-title"></h3><button type="button" class="legal-x" aria-label="Kapat">&times;</button></div>
                </div>
                <div class="legal-body"></div>
            </div></div>`).appendTo('body');
        const $box = $modal.find('.legal-box');
        const close = () => { $modal.removeClass('show'); $('body').removeClass('legal-open'); };
        $modal.data('close', close);
        $modal.on('click', (e) => { if (e.target === $modal[0]) close(); });
        $modal.on('click', '.legal-x', close);
        $(document).on('keydown', (e) => { if (e.key === 'Escape' && $modal.hasClass('show')) close(); });
        // Tutamaç/başlıktan sürükleme (parmak ya da fare)
        let drag = null;
        $modal.find('.legal-grab').on('pointerdown', (e) => {
            if (!sheetMode() || $(e.target).closest('.legal-x').length) return;
            drag = { y: e.clientY, h: $box.outerHeight(), t: Date.now(), moved: false };
            capture(e.currentTarget, e.pointerId);
            $box.addClass('dragging');
        }).on('pointermove', (e) => {
            if (!drag) return;
            const dy = e.clientY - drag.y;
            if (Math.abs(dy) > 3) drag.moved = true;
            $box.css('height', Math.max(0, Math.min(FULL(), drag.h - dy)) + 'px');
            drag.last = { y: e.clientY, t: Date.now() };
        }).on('pointerup pointercancel', (e) => {
            if (!drag) return;
            const d = drag; drag = null;
            $box.removeClass('dragging');
            if (!d.moved) return;
            const h = $box.outerHeight();
            const fast = d.last && (e.clientY - d.last.y) / Math.max(1, Date.now() - d.last.t); // px/ms, + = aşağı
            const peek = PEEK(), full = FULL();
            if (fast > 0.6 || h < peek * 0.6) { close(); return; }
            if (fast < -0.6 || h > (peek + full) / 2) $box.css('height', full + 'px');
            else $box.css('height', peek + 'px');
        });
        function capture(el, id) { try { el.setPointerCapture(id); } catch (_) {} }
    }
    const close = $modal.data('close');
    $modal.find('.legal-box').css('height', sheetMode() ? PEEK() + 'px' : '');
    $modal.find('#legal-title').text(cfg.title);
    const $body = $modal.find('.legal-body').text('Yükleniyor...').scrollTop(0);
    void $modal[0].offsetWidth;
    $modal.addClass('show'); $('body').addClass('legal-open');
    try {
        const doc = await legalDoc(cfg.url);
        const kids = Array.from(doc.querySelector('.legal-content').children).filter(n => !/^(H1|SCRIPT)$/.test(n.tagName));
        let nodes = kids;
        if (cfg.from) {
            const head = (n) => n.tagName === 'H3' && /^[AB]\./.test(n.textContent.trim());
            const start = kids.findIndex(n => head(n) && n.textContent.trim().startsWith(cfg.from));
            let end = cfg.to ? kids.findIndex(n => head(n) && n.textContent.trim().startsWith(cfg.to)) : -1;
            if (end < 0) end = kids.length;
            if (start < 0) throw new Error('bölüm yok');
            nodes = kids.slice(start, end);
        }
        $body.empty();
        nodes.forEach(n => $body.append(document.importNode(n, true)));
        $body.find('script').remove();
        $body.find('a').attr({ target: '_blank', rel: 'noopener' });
    } catch (err) {
        console.warn('Yasal metin yüklenemedi:', err);
        close();
        window.open(fallbackHref || cfg.url, '_blank', 'noopener');
    }
}

function renderCheckoutButton(isLoading = false, loadingText = 'İşleniyor...', amount = null) {
    const $btn = $('#btn-complete-order');
    if (!$btn.length) return;
    if (amount !== null && typeof amount !== 'undefined') $('#final-price-btn').text(formatTL(amount));

    if (isLoading) {
        $btn.prop('disabled', true).css('opacity', '0.85');
        $btn.html(`<i class="fa-solid fa-circle-notch fa-spin"></i> ${loadingText}`);
    } else {
        $btn.prop('disabled', false).css('opacity', '1');
        $btn.html('<i class="fa-solid fa-lock"></i> Güvenle Öde');
    }
}

function formatTL(price) {
    return price.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
}

// Adres alanlarında her kelimenin ilk harfi yazarken büyütülür (Türkçe i -> İ); imleç yerinde kalır
$(document).on('input', '#ship-name, #ship-surname, #ship-address, #ship-district, #new-addr-title, #new-addr-name, #new-addr-surname, #new-addr-full, #new-addr-district', function (e) {
    if (e.originalEvent && e.originalEvent.isComposing) return;
    const v = this.value;
    const s = v.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toLocaleUpperCase('tr-TR'));
    if (s === v || s.length !== v.length) return;
    const p = this.selectionStart, q = this.selectionEnd;
    this.value = s;
    this.setSelectionRange(p, q);
});

function loadUserAddresses(uid) {
    onValue(ref(db, `users/${uid}/addresses`), (snapshot) => {
        const $container = $('#saved-addresses-container');
        $container.empty();
                
        const data = snapshot.val() || {};
        savedAddresses = {};
        Object.entries(data).forEach(([id, addr]) => {
            if (addr && typeof addr === 'object') savedAddresses[id] = addr;
        });
        const ids = Object.keys(savedAddresses);

        if (ids.length > 0) {
            let targetId = window.lastSavedAddressId || window.currentSelectedAddressId || ids[0];
            if (!savedAddresses[targetId]) targetId = ids[0];

            window.currentSelectedAddressId = targetId;
            selectedAddress = savedAddresses[targetId];
            window.lastSavedAddressId = null;

            const cards = ids.map((id) => {
                const addr = savedAddresses[id];
                const addressText = addr.address || addr.details || '';
                const titleText = addr.title || 'Adresim';
                // Ana sayfada kaydedilen adreslerde ad/soyad yerine "fullname" alanı var
                const personName = addr.fullname || [addr.name, addr.surname].filter(Boolean).join(' ');
                const location = [addr.district, addr.city].filter(Boolean).join(' / ');
                const isChecked = (id === targetId);

                return `
                    <label class="delivery-option address-option ${isChecked ? 'active' : ''}">
                        <input type="radio" name="shipping-address" data-id="${escapeHtml(id)}" ${isChecked ? 'checked' : ''} style="display:none;">
                        <div class="del-top-row">
                            <div class="del-icon-wrapper"><i class="fa-solid fa-location-dot"></i></div>
                            <div style="display:flex; align-items:center; gap:6px;">
                                <button type="button" data-id="${escapeHtml(id)}" class="btn-addr-edit" title="Düzenle"><i class="fa-solid fa-pen"></i></button>
                                <i class="fa-solid fa-circle-check check-icon" style="position:static; font-size:1.05rem;"></i>
                            </div>
                        </div>
                        <div class="del-body" style="margin-top:6px;">
                            <span class="del-title">${escapeHtml(titleText)}</span>
                            <span class="del-desc" style="font-weight:600; color:var(--primary); margin-bottom:2px;">${escapeHtml(personName)}</span>
                            <span class="del-desc" style="overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;">${escapeHtml(addressText)}</span>
                        </div>
                        <div class="del-footer" style="margin-top:4px;">
                            <span class="del-desc" style="font-weight:600; color:var(--text-muted); font-size:0.75rem;">${escapeHtml(location)}</span>
                        </div>
                    </label>
                `;
            });
            $container.html(cards.join(''));
            $('#new-address-form').hide();
        } else {
            $('#new-address-form').show();
            selectedAddress = null;
        }
    });
}

/* Hatalı alanı işaretler, ekrana getirir ve ne yapılacağını söyleyen uyarı gösterir */
function fieldError(selector, message) {
    const $f = $(selector).addClass('field-error');
    window.olcumOlay && window.olcumOlay('hata_' + ($f[0] && ($f[0].id || $f[0].name) || 'alan'));
    $f.one('input change', () => $f.removeClass('field-error'));
    showToast(message, "error");
    if ($f[0]) {
        $f[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
        try { $f[0].focus({ preventScroll: true }); } catch (e) { /* odak verilemese de uyarı yeter */ }
    }
}

async function processPayment() {
    // Çift tıklamada iki sipariş / iki ödeme formu oluşmasın
    if (isProcessingPayment) return;
    isProcessingPayment = true;
    try {
        await runPayment();
    } finally {
        isProcessingPayment = false;
    }
}

/* Misafir formunu okur ve denetler; eksik/hatalı alanı işaretleyip null döner. Ağ işlemlerinden ÖNCE çağrılır:
   eksik formla ne misafir oturumu açılır ne de sunucuya istek gider. */
function readGuestForm() {
    const dig = isDigitalOnlyCart();
    const rawEmail = ($('#contact-email').val() || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '').toLowerCase();
    $('#contact-email').val(rawEmail);
    const info = {
        email: rawEmail,
        phone: ($('#contact-phone').val() || '').trim(),
        name: ($('#ship-name').val() || '').trim(),
        surname: ($('#ship-surname').val() || '').trim(),
        address: dig ? 'Dijital Teslimat (E-posta / WhatsApp)' : ($('#ship-address').val() || '').trim(),
        district: dig ? 'Dijital' : ($('#ship-district').val() || '').trim(),
        city: dig ? 'İstanbul' : ($('#ship-city').val() || '').trim(),
        zip: ''
    };
    // Telefon + e-posta + ad-soyad zorunlu
    const checks = [
        [info.phone, '#contact-phone', 'Telefon numaranızı yazın.'],
        [info.email, '#contact-email', 'E-posta adresinizi yazın.'],
        [info.name, '#ship-name', 'Adınızı yazın.'],
        [info.surname, '#ship-surname', 'Soyadınızı yazın.']
    ];
    if (!dig) {
        checks.push(
            [info.address, '#ship-address', 'Açık adresinizi yazın (mahalle, sokak, bina ve daire no).'],
            [info.city, '#ship-city', 'Şehrinizi seçin.'],
            [info.district, '#ship-district', 'İlçenizi yazın.']
        );
    }
    const missing = checks.find(([value]) => !value);
    if (missing) { fieldError(missing[1], missing[2]); return null; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) {
        fieldError('#contact-email', 'Geçerli bir e-posta adresi girin (örn. ad@gmail.com).');
        return null;
    }
    const digits = info.phone.replace(/\D/g, '');
    const phoneOk = dig
        ? (digits.length >= 10 && digits.length <= 15)
        : ((digits.length === 11 && digits.startsWith('05')) || (digits.length === 10 && digits.startsWith('5')) || (digits.length === 12 && digits.startsWith('905')));
    if (!phoneOk) {
        fieldError('#contact-phone', dig ? 'Geçerli bir telefon numarası girin (en az 10 hane).' : (digits.length < 10 ? 'Telefon numaranız eksik. 05XX XXX XX XX biçiminde 11 hane girin.' : 'Cep telefonu numarası 05 ile başlamalı: 05XX XXX XX XX'));
        return null;
    }
    // Backend doğrulaması (05XX...) ile tam uyum: +90 5XX... -> 05XX...; dijitalde yurt dışı (+994 vb.) adrese yazılıp geçerli yer tutucu iletilir
    if (digits.length === 12 && digits.startsWith('905')) {
        info.phone = '0' + digits.slice(2);
    } else if (dig && !((digits.length === 11 && digits.startsWith('05')) || (digits.length === 10 && digits.startsWith('5')))) {
        info.address = `Dijital Teslimat (Tel: ${info.phone})`;
        info.phone = '05000000000';
    }
    return info;
}

async function runPayment() {
    if (cart.length === 0) {
        showToast("Sepetiniz boş.", "error");
        return;
    }
    // Misafir formu görünürse (üye girişi yok) alanlar ağ işlemlerinden önce denetlenir
    const guestMode = $('#guest-contact-section').is(':visible');
    const guestForm = guestMode ? readGuestForm() : null;
    if (guestMode && !guestForm) return;
    if (!$('#preinfo-check').is(':checked')) {
        showToast("Lütfen Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi'ni onaylayın.", "error");
        const $preLabel = $('#preinfo-check').closest('.preinfo-check');
        $preLabel.removeClass('preinfo-error');
        if ($preLabel[0]) void $preLabel[0].offsetWidth;
        $preLabel.addClass('preinfo-error');
        return;
    }

    renderCheckoutButton(true, 'İşleniyor...');
    await fbReady();
    await auth.authStateReady(); // kayıtlı oturum yüklenmeden yeni misafir açılmasın
    let user = auth.currentUser;
    if (!user) {
        try {
            const cred = await signInAnonymously(auth);
            user = cred.user;
        } catch (err) {
            console.error("Oturum başlatılamadı:", err);
            showToast("Oturum hatası. Lütfen sayfayı yenileyin.", "error");
            updateTotals();
            return;
        }
    }

    const shippingMethod = $('input[name="shipping-method"]:checked').val() || "standard";
    const paymentMethod = $('.pay-tab.active').data('method') || "iyzico";

    let shippingInfo = {};

    // Toplam Tutar Matematik Hesabı
    const subtotal = roundMoney(cart.reduce((sum, item) => sum + (item.price * (parseInt(item.quantity || item.configuration?.quantity || 1) || 1)), 0));
    const discountAmount = calculateDiscount(subtotal, shippingCost).amount;
    const totalAmount = roundMoney(Math.max(0, subtotal + shippingCost - discountAmount));

    // 🛡️ ADRES DOĞRULAMA VE VERİ TOPLAMA BLOĞU (HTML ID'lerine göre tam eşitleme sağlandı)
    const digitalOnly = isDigitalOnlyCart();
    if (user.isAnonymous || digitalOnly) {
        // Form zaten denetlendi (readGuestForm); yine de görünür değilse (oturum durumu geç değiştiyse) şimdi okunur
        shippingInfo = guestForm || readGuestForm();
        if (!shippingInfo) {
            renderCheckoutButton(false, '', totalAmount);
            return;
        }
        if (digitalOnly) shippingInfo.fullname = `${shippingInfo.name} ${shippingInfo.surname}`.trim();
    } else {
        let sel = selectedAddress;
        // Yeni adres formunu doldurup "Adresi Kaydet"e basmadan ödemeye geçen: formdaki adres kullanılır
        if (!sel && $('#new-address-form').is(':visible')) {
            sel = {
                name: $('#new-addr-name').val().trim(),
                surname: $('#new-addr-surname').val().trim(),
                address: $('#new-addr-full').val().trim(),
                district: ($('#new-addr-district').val() || '').trim(),
                city: ($('#new-addr-city').val() || '').trim(),
                phone: $('#new-addr-phone').val().trim()
            };
        }
        if (!sel) {
            showToast("Lütfen bir teslimat adresi seçin veya yeni ekleyin.", "error");
            renderCheckoutButton(false, '', totalAmount);
            return;
        }
        let firstName = sel.name || '';
        let lastName = sel.surname || '';
        if (!firstName && !lastName && sel.fullname) {
            const parts = sel.fullname.split(' ');
            firstName = parts[0] || '';
            lastName = parts.slice(1).join(' ') || '';
        }
        
        shippingInfo = {
            name: firstName,
            surname: lastName,
            fullname: sel.fullname || (firstName + ' ' + lastName).trim(),
            address: sel.address || sel.details || '',
            district: sel.district || '',
            city: sel.city || '',
            phone: sel.phone || '',
            email: user.email || '',
            zip: sel.zip || ''
        };

        const regDigits = String(shippingInfo.phone || '').replace(/\D/g, '');
        const isRegPhoneValid = (regDigits.length === 11 && regDigits.startsWith('05')) || (regDigits.length === 10 && regDigits.startsWith('5'));

        if (!shippingInfo.fullname || !shippingInfo.address || !shippingInfo.city || !isRegPhoneValid) {
            showToast(!isRegPhoneValid ? "Seçili adreste geçerli bir cep telefonu (05xx xxx xx xx) eksik. Lütfen adresi düzenleyin." : "Seçili adreste ad, açık adres veya şehir eksik. Lütfen adresi düzenleyin.", "error");
            renderCheckoutButton(false, '', totalAmount);
            return;
        }
    }

    // Adres doğrulaması (kargo): dijital teslimatta atlanır
    if (!digitalOnly) {
    renderCheckoutButton(true, 'Adres kontrol ediliyor...', totalAmount);
    try {
        const addrCheck = (await httpsCallable(functions, 'validateAddress')({
            city: shippingInfo.city, district: shippingInfo.district, address: shippingInfo.address
        })).data;
        if (addrCheck && addrCheck.valid === false) {
            const signature = [shippingInfo.city, shippingInfo.district, shippingInfo.address].join('|');
            if (lastRejectedAddress !== signature) {
                lastRejectedAddress = signature;
                showToast(`Adres doğrulanamadı: ${addrCheck.message}. Lütfen il, ilçe ve açık adresi kontrol edin (doğruysa tekrar basarak devam edebilirsiniz).`, "error");
                renderCheckoutButton(false, '', totalAmount);
                return;
            }
        } else if (addrCheck && addrCheck.valid) {
            if (addrCheck.city) shippingInfo.city = addrCheck.city;
            if (addrCheck.district) shippingInfo.district = addrCheck.district;
        }
    } catch (addrErr) {
        console.warn('Adres doğrulanamadı, devam ediliyor:', addrErr.message);
    }
    }

    // Doğrulama başarılı -> Butonu yükleniyor moduna al
    renderCheckoutButton(true, 'İşleniyor...', totalAmount);

    // Hediye: not ve gönderen adı siparişe yazılır (sunucu yine temizler)
    if ($('#gift-check').is(':checked')) {
        shippingInfo.gift = { on: true, note: $('#gift-note').val().trim().slice(0, 200), from: $('#gift-from').val().trim().slice(0, 60) };
    }

    // Sipariş kaynağı (reklam/Instagram...): yalnız bu oturumdaki kısa etiket
    const kaynak = readSource(), ilk = readFirstSource();
    if (kaynak || ilk) shippingInfo.source = { ...(kaynak || {}), ...(ilk ? { i: ilk.s, ic: ilk.c, ig: ilk.g } : {}) };   // i/ic/ig: ilk geliş kaynağı/kampanyası/günü (onaylı tarayıcı)

    const orderData = {
        userId: user.uid,
        isGuest: user.isAnonymous,
        items: cart,
        shippingInfo: shippingInfo,
        shippingMethod: shippingMethod,
        shippingCost: shippingCost,
        paymentMethod: paymentMethod,
        subtotal: subtotal,
        discountAmount: discountAmount,
        totalAmount: totalAmount,
        status: paymentMethod === 'iban' ? "pending_payment" : "incomplete_attempt"
    };

    try {
        // --- 1. AŞAMA: HAVALE / IBAN VEYA ÜCRETSİZ SİPARİŞ AKIŞI ---
        if (paymentMethod === 'iban' || totalAmount === 0) {
            const createOrder = httpsCallable(functions, 'createOrder');
            const orderResult = await createOrder({
                orderData: orderData,
                discountCode: appliedDiscount ? appliedDiscount.code : null,
                preInfoAccepted: true
            });

            const orderResponse = orderResult.data;
            if (!orderResponse || !orderResponse.success) {
                throw new Error("Sipariş oluşturulamadı.");
            }

            const orderId = orderResponse.orderId;
            trackPurchase(orderId, Number(orderResponse.totalAmount) || 0, gaItems(cart));
            const boughtIds = cart.map(i => i.productId);
            cart = [];
            if (TEKLIF_ODEME_KEY) sessionStorage.removeItem('engrare_teklif_sepet');
            else localStorage.removeItem('engrare_cart');
            sessionStorage.removeItem('engrare_coupon');
            $('#cart-badge').text(0);

            // Havale durumunda doğrudan sayfa içi başarı kutusunu gösteriyoruz
            $('.checkout-form-section > :not(#payment-success-container)').hide();
            $('.checkout-summary').hide();
            $('.checkout-wrapper').css('grid-template-columns', '1fr');

            $('#success-order-id').text('#' + orderId);
            $('#success-order-ref').text(orderId);
            $('#success-amount').text(formatTL(Number(orderResponse.totalAmount) || 0));

            // Tutar sunucunun hesapladığı değere göre belirlenir
            if (Number(orderResponse.totalAmount) === 0) {
                $('.elegant-iban-card, .elegant-warning-box').hide();
                $('#payment-success-container > p').first().text('Siparişiniz ücretsiz olarak başarıyla oluşturuldu. Bizi tercih ettiğiniz için teşekkür ederiz.');
            }

            crossSell(document.getElementById('cross-sell'), boughtIds);   // alınmayan diğer ürünler
            $('#payment-success-container').fadeIn();
            window.scrollTo(0, 0);
            // Misafir müşteriye tek alanlı hesap oluşturma önerisi: önce siparişi görsün, sonra pencere gelsin
            if (orderData.isGuest && shippingInfo.email) { // e-posta verilmediyse hesap bağlanamaz
                setTimeout(() => offerGuestAccount(`${shippingInfo.name} ${shippingInfo.surname}`.trim(), shippingInfo.email), 1500);
            }
            return;
        }

        // --- 2. AŞAMA: GERÇEK IYZICO KREDİ KARTI AKIŞI ---
        if (paymentMethod === 'iyzico') {
            renderCheckoutButton(true, 'Ödeme Sayfası Hazırlanıyor...', totalAmount);
            
            const createIyzicoPayment = httpsCallable(functions, 'createIyzicoPayment');
            const payResult = await createIyzicoPayment({
                orderData: orderData,
                discountCode: appliedDiscount ? appliedDiscount.code : null,
                origin: window.location.origin,
                preInfoAccepted: true
            });

            const paymentPageUrl = payResult.data && payResult.data.paymentPageUrl;
            // Yalnızca iyzico'nun kendi alan adına yönlendir
            if (payResult.data.status === 'success' && /^https:\/\/([a-z0-9-]+\.)*iyzipay\.com([/?#]|$)/i.test(paymentPageUrl || '')) {
                // Dönüş sayfasında (result.html) misafire hesap penceresi açılabilsin
                // Dönüş sayfası (result.html) satın alma olayını bu bilgiyle gönderir
                try { sessionStorage.setItem('engrare_ga_siparis', JSON.stringify({ value: totalAmount, items: gaItems(cart) })); } catch (e) { /* önemsiz */ }
                // Dönüş sayfasındaki çapraz satış için alınan ürünler
                try { sessionStorage.setItem('engrare_alinan', JSON.stringify(cart.map(i => i.productId))); } catch (e) { /* önemsiz */ }
                if (orderData.isGuest && shippingInfo.email) rememberGuest(`${shippingInfo.name} ${shippingInfo.surname}`.trim(), shippingInfo.email);
                showToast("Ödeme sayfasına aktarılıyorsunuz...", "success");
                window.olcumOlay && window.olcumOlay('odeme_baslat');
                window.location.href = paymentPageUrl;
            } else {
                throw new Error("Ödeme linki oluşturulamadı.");
            }
        }

    } catch (e) {
        console.error("Payment Process Error:", e);
        showToast("Sipariş işlenirken bir hata oluştu: " + (e.message || ""), "error");
        renderCheckoutButton(false, '', totalAmount);
    }
}

function showToast(msg, type) {
    // Ana sitedeki bildirimle aynı görünüm (telefonda üstte küçük hap); aynı anda tek bildirim kalır
    const $container = $('#toast-container').empty();
    const icon = type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check';
    const $toast = $(`<div class="toast ${type === 'error' ? 'error' : 'success'}"><i class="fa-solid ${icon} toast-icon"></i><span class="toast-message"></span></div>`);
    $toast.find('.toast-message').text(msg);
    $container.append($toast);
    setTimeout(() => {
        $toast.addClass('hiding');
        setTimeout(() => $toast.remove(), 300);
    }, 3000);
}
window.copyToClipboard = function(selector) {
    const el = document.querySelector(selector);
    const text = el ? el.innerText.trim() : '';
    if (!text) return;

    function fallbackCopy() {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            showToast('Kopyalandı!', 'success');
        } catch (e) {
            showToast('Kopyalanamadı, lütfen elle kopyalayın.', 'error');
        }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showToast('Kopyalandı!', 'success');
        }).catch(() => {
            fallbackCopy();
        });
    } else {
        fallbackCopy();
    }
};
