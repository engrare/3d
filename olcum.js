/* Kimliksiz site ölçümü: çerez/localStorage yazmaz, kişi ya da oturum kimliği yoktur; yalnızca "şu sayfa açıldı, şu kadar kalındı,
   şuna basıldı" olayları edit sunucusuna (edit-api.engrare.com) toplu sayaç olarak gider (IP/tarayıcı bilgisi kaydedilmez).
   Sunucu kapalıysa hata yutulur, site aynen çalışır. GA4/Meta Pixel'den bağımsızdır (onay gerektirmez). Site sahibi (?ben=1) ve
   "İzlenmek istemiyorum" (DNT/GPC) gönderen tarayıcılar ölçülmez. Ana sayfa (tek sayfa uygulaması) sayfa değişimini window.olcumSayfa(ad),
   adlandırılmış olayları window.olcumOlay(ad) ile bildirir; diğer sayfalar adreslerinden otomatik adlanır.
   Tekil ziyaretçi (2026-11-18): YALNIZ çerez onayı veren tarayıcıda (engrare_cerez=1) açılışa tarayıcı kimliği (tarayici.js ile aynı engrare_tarayici)
   eklenir ve ilk geliş kaynağı localStorage engrare_ilk_kaynak'a bir kez yazılır (siparişe "ilk geliş" olarak gider). Sunucu kimliği özetleyip kişiyi
   günler arasında bir kez sayar. Onay yoksa cihaza hiçbir şey yazılmaz; sunucu yalnız gün içinde tekilleştirir. Onay sayfa açıkken verilirse `kimlik` olayı gider. */
(function () {
    var URL_ = 'https://edit-api.engrare.com/api/site/e';
    var q = [], page = '', shown = 0, vis = 0, sentLeave = false, maxScroll = 0, lastField = '', done = false, typed = {};
    try { if (localStorage.getItem('engrare_kendim') === '1') return; } catch (e) {}
    if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl || (navigator.webdriver && !window.__olcumTest)) return;
    // Yerel geliştirmede canlı sayaca yazma (test için window.__olcumTest)
    if (location.hostname !== 'engrare.com' && !window.__olcumTest) return;

    function clean(s) { return String(s || '').toLowerCase().replace(/\d+/g, 'n').replace(/[^a-z0-9_\-\/:.]+/g, '_').slice(0, 48); }
    function short(p) { return p.split('/')[0]; }

    function flush() {
        if (!q.length) return;
        var body = JSON.stringify({ e: q.splice(0, 40) });
        try {
            if (navigator.sendBeacon) navigator.sendBeacon(URL_, body);   // metin gövdesi: ön kontrol (CORS preflight) gerektirmez
            else fetch(URL_, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' }).catch(function () {});
        } catch (e) { /* ölçüm siteyi etkilemez */ }
    }
    function push(ev) { q.push(ev); if (q.length >= 15) flush(); }
    setInterval(flush, 15000);

    function pct() {
        var d = document.documentElement, h = Math.max(d.scrollHeight, document.body ? document.body.scrollHeight : 0) - window.innerHeight;
        return h <= 20 ? 100 : Math.min(100, Math.round(((window.pageYOffset || d.scrollTop) / h) * 100));
    }
    window.addEventListener('scroll', function () { var p = pct(); if (p > maxScroll) maxScroll = p; }, { passive: true });

    function elapsed() { return vis + (shown ? Date.now() - shown : 0); }
    function leave(final) {
        if (!page) return;
        var s = Math.round(elapsed() / 1000);
        var p = pct(); if (p > maxScroll) maxScroll = p;
        var ev = { t: 'leave', p: page, s: s, sc: maxScroll };
        if (sentLeave) ev.r = 1;                       // aynı görüntülemenin devamı: yalnız süre
        else if (page === 'odeme' && !done && lastField) ev.f = clean(lastField);
        push(ev);
        sentLeave = true; vis = 0; shown = document.hidden ? 0 : Date.now();
        if (final) page = '';
    }

    window.olcumSayfa = function (ad) {
        ad = clean(ad);
        if (!ad || ad === page) return;
        leave(true);
        page = ad; vis = 0; shown = document.hidden ? 0 : Date.now(); sentLeave = false; maxScroll = 0; typed = {};
        push({ t: 'view', p: page });
        setTimeout(function () { var p = pct(); if (p > maxScroll) maxScroll = p; }, 800);   // kaydırması olmayan kısa sayfa = tamamı görüldü
    };
    window.olcumOlay = function (ad) {
        ad = clean(ad);
        if (!ad) return;
        if (ad === 'purchase' || ad === 'odeme_baslat') done = true;
        push({ t: 'ev', n: ad });
    };

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) { if (shown) { vis += Date.now() - shown; shown = 0; } leave(false); flush(); }
        else shown = Date.now();
    });
    window.addEventListener('pagehide', function () { leave(true); flush(); });

    document.addEventListener('click', function (e) {
        var el = e.target && e.target.closest && e.target.closest('[data-ol],button,a,input,select,label,summary,[role=button],.model-card,[class*=bubble],[class*=swatch],[id]');
        if (!el || !page) return;
        var k = el.getAttribute('data-ol') || el.id || el.classList[0] || el.tagName.toLowerCase();
        k = clean(k);
        if (k) push({ t: 'click', k: clean(short(page) + ':' + k) });
    }, true);
    // WhatsApp'a tıklama (sosyal medya paneli): nereden (wa:<yer>) ve ziyaretçi siteye hangi mecradan gelmişti (wa_k:<kaynak>). Tüm wa.me/WhatsApp bağlantıları
    // (üst çubuk hapı, ürün sayfası, altbilgi, teklif, metin içi) tek yerden sayılır. Site içi sayfada (yasal sayfa, ödeme) kaynak, ana sitenin sakladığı
    // oturum kaynağından (kaynak.js engrare_kaynak) bulunur.
    document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest && e.target.closest('a[href]');
        if (!a || !/^https?:\/\/(wa\.me|api\.whatsapp\.com|(www\.)?whatsapp\.com)\//i.test(a.href)) return;
        var yer = a.id === 'nav-wa-pill' ? 'nav' : a.id === 'detail-wa' ? 'urun' : a.closest('footer') ? 'altbilgi' : /^\/teklif\//.test(path) ? 'teklif' : 'metin';
        var k = src;
        if (k === 'ic') {
            k = 'bilinmiyor';
            try {
                var o = JSON.parse(sessionStorage.getItem('engrare_kaynak') || 'null'), os = o && String(o.s || '').toLowerCase();
                if (os === 'direkt' || os === 'diger') k = os;
                else for (var i = 0; os && i < KANAL.length; i++) if (KANAL[i][1].test(os) || os === KANAL[i][0]) { k = KANAL[i][0]; break; }
                if (os && k === 'bilinmiyor') k = 'diger';
            } catch (x) { /* depolama kapalı */ }
        }
        push({ t: 'ev', n: 'wa:' + yer });
        push({ t: 'ev', n: 'wa_k:' + k });
        flush();   // WhatsApp yeni sekmede/uygulamada açılır, sayfa kapanabilir
    }, true);
    document.addEventListener('focusin', function (e) {
        var t = e.target;
        if (page === 'odeme' && t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) lastField = t.id || t.name || '';
    });
    document.addEventListener('input', function (e) {   // yazmaya başlama: alan başına görüntülemede bir kez
        var t = e.target, k = t && (t.id || t.name);
        if (!k || !page || typed[k]) return;
        typed[k] = 1;
        push({ t: 'click', k: clean('yaz_' + short(page) + ':' + k) });
    }, true);

    function onayli() { try { return localStorage.getItem('engrare_cerez') === '1'; } catch (e) { return false; } }
    function kimlik() {   // tarayici.js tarayiciKimligi ile aynı anahtar ve biçim (yapay zekâ üretim geçmişiyle aynı tarayıcı kimliği)
        try {
            var k = localStorage.getItem('engrare_tarayici');
            if (!k || !/^[a-z0-9-]{16,64}$/.test(k)) {
                var b = new Uint8Array(16); crypto.getRandomValues(b);
                k = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
                localStorage.setItem('engrare_tarayici', k);
            }
            return k;
        } catch (e) { return ''; }
    }
    function ilkKaydet(s, c) {   // ilk geliş kaynağı + günü: bir kez yazılır, siparişe eklenir (payment/myScript.js)
        try {
            if (localStorage.getItem('engrare_ilk_kaynak')) return;
            var d = new Date(), g = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
            localStorage.setItem('engrare_ilk_kaynak', JSON.stringify({ s: s, c: c, g: g }));
        } catch (e) { /* depolama kapalı */ }
    }

    // Kaynak + cihaz (açılış başına bir kez). Site içi geçişler (ödeme/sonuç sayfaları) ziyaret sayılmaz.
    var path = location.pathname, qs = new URLSearchParams(window.__girisUtm || location.search);   // __girisUtm: index.html ?yt/?tt... kısa bağlantısını adresten silip burada bırakır
    var inner = /^\/payment\//.test(path), host = '';
    try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    // /urun/<ad>/ paylaşım sayfası ve /ig/ (Instagram biyografi kısa bağlantısı) ana sayfaya yönlendirir: yönlendiren o zaman site kendisi görünürdü (reklam/Instagram ziyareti "site içi" sayılıp
    // açılış hiç sayılmıyordu). Paylaşım sayfası asıl yönlendirenin alan adını sessionStorage'a bırakır ('-' = yönlendiren yok).
    try { if (host === location.hostname && /^\/(urun|ig)\//.test(new URL(document.referrer).pathname)) { var gr = sessionStorage.getItem('engrare_ref'); host = gr && gr !== '-' ? gr : ''; } } catch (e) {}
    var src = (qs.get('utm_source') || '').toLowerCase(), kanal = '';
    // Mecra: utm_source (index.html'in ?yt/?tt... kısa bağlantıları da buraya utm olarak gelir) ya da yönlendiren site. kaynak.js KANAL ile aynı liste;
    // yeni mecra eklenince ikisi + panel SITE_SRC + edit sunucusu site_stats.py SOURCES birlikte. İşletme Profili google'dan önce (utm_source=isletme).
    var KANAL = [
        ['isletme', /^(isletme|gmb|gbp)$/, null],
        ['instagram', /instagram|^ig$/, /(^|\.)instagram\.com$/],
        ['facebook', /facebook|^fb$/, /(^|\.)facebook\.com$|(^|\.)fb\.(com|me)$/],
        ['google', /google/, /(^|\.)google\./],
        ['youtube', /youtube|^yt$/, /(^|\.)youtube\.com$|^youtu\.be$/],
        ['tiktok', /tiktok|^tt$/, /(^|\.)tiktok\.com$/],
        ['threads', /threads|^th$/, /(^|\.)threads\.(net|com)$/],
        ['x', /^(x|twitter)$/, /(^|\.)(x|twitter)\.com$|^t\.co$/],
        ['pinterest', /pinterest|^pin$/, /(^|\.)pinterest\.[a-z.]+$|^pin\.it$/],
        ['linkedin', /linkedin|^li$/, /(^|\.)linkedin\.com$|^lnkd\.in$/],
        ['bluesky', /bluesky|bsky|^bs$/, /(^|\.)bsky\.(app|social)$/],
        ['telegram', /telegram|^tg$/, /^t\.me$|(^|\.)telegram\.(org|me)$/],
        ['tumblr', /tumblr|^tm$/, /(^|\.)tumblr\.com$/],
        ['mastodon', /mastodon|^ms$/, /(^|\.)mastodon\.[a-z.]+$/],
        ['discord', /discord|^dc$/, /(^|\.)discord(app)?\.(com|gg)$/],
        ['whatsapp', /whatsapp|^wa$/, /(^|\.)whatsapp\.com$|^wa\.me$/]
    ];
    if (inner || (host && host === location.hostname)) kanal = 'ic';
    else {   // önce utm_source (bağlantının kendisi söyler), bulunamazsa yönlendiren site
        for (var ki = 0; src && ki < KANAL.length && !kanal; ki++) if (KANAL[ki][1].test(src)) kanal = KANAL[ki][0];
        for (ki = 0; host && ki < KANAL.length && !kanal; ki++) if (KANAL[ki][2] && KANAL[ki][2].test(host)) kanal = KANAL[ki][0];
    }
    src = kanal || (host || src ? 'diger' : 'direkt');
    var camp = (qs.get('utm_campaign') || '').toLowerCase().slice(0, 48), yuk = { t: 'load', m: window.innerWidth < 768 ? 1 : 0, src: src, camp: camp };
    if (src !== 'ic' && onayli()) { yuk.v = kimlik(); ilkKaydet(src, camp); }
    push(Object.assign({}, yuk));   // kopya: onay sonradan verilirse yuk.v değişir, kuyruktaki açılış olayı kimliksiz kalmalı
    // Çerez onayı bu açılışta verilirse: bugünkü kimliksiz sayım kimliğe çevrilir (sunucuda aynı kişi iki kez sayılmaz)
    document.addEventListener('click', function (e) {
        var b = e.target && e.target.closest && e.target.closest('[data-cerez="1"]');
        if (!b || src === 'ic' || yuk.v) return;
        yuk.v = kimlik(); ilkKaydet(src, camp);
        if (yuk.v) { push({ t: 'kimlik', v: yuk.v, src: src, camp: camp }); flush(); }
    }, true);

    // Tek sayfa uygulaması olmayan sayfalar adreslerinden adlanır; ana sayfa olcumSayfa ile bildirir.
    if (path !== '/' && !/^\/index\.html$/.test(path)) {
        var ad = /^\/payment\/result/.test(path) ? 'sonuc' : /^\/payment\//.test(path) ? 'odeme' : path.replace(/^\/+|\/+$|\/index\.html$/g, '');
        window.olcumSayfa(ad);
    }
})();
