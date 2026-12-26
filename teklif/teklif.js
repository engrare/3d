/* Müşteriye özel teklif sayfası (engrare.com/teklif/?t=<anahtar>; 2026-11-18). Yönetici WhatsApp'tan gelen müşteri için birkaç figür üretir,
   portre sunucusunda teklif kaydı açar (POST /api/portre/ic-teklif, X-Kopru) ve linki müşteriye verir. Müşteri seçenekleri 3B döndürür, birini ve boyunu
   seçer; sayfa ana sitenin sepetine (localStorage engrare_cart, addFigurToCart ile AYNI kalem biçimi) ekleyip ödeme sayfasına geçer. Tahsil edilen tutarı
   yine sunucu hesaplar (buildOrderItems + attachPortre: iş sunucuda doğrulanır, kaide yazısı işten okunur). Firebase'e bağlı değil.
   Site sahibi (?ben=1 ile işaretli tarayıcı) aynı linkte 3B önizlemeyi elle boyar (fırça/doldur/silgi; portre-viewer.js boyaAc) ve kaydeder
   (POST /api/portre/boya/<teklif>/<iş>, X-Boya anahtarı bu tarayıcıda bir kez girilir); kayıtlı boya müşteri dahil herkese önizlemede görünür
   (2026-11-19'dan beri boya baskı dosyasına da işlenir: indirilen renkli OBJ kayıtlı boyanın renklerini taşır, figur.boya_aktar).
   Büst teklifi (2026-12-13, ürün 4; seçeneklerin hepsi büst): katalogda büstün boyu yok, boy listesi ve fiyatı teklif kaydındaki tablodur (fiyat = tek renk,
   fiyatRenkli = elle boyanmış renkli önizlemeyle çok renkli baskı; sunucu attachPortre aynı tabloyu portre sunucusundan okur). Tek renkte müşteri filament
   rengini seçer (ürün 4 renkleri), renkli seçenekte önizleme model-renkli.glb (köşe renkli kopya) + kayıtlı boya gösterilir; site sahibi onu boyar. */
import { products, boyBul, boyFiyat } from '../products.js?v=37';

const API = (window.PORTRE_API || 'https://edit-api.engrare.com') + '/api/portre';
const $ = (s) => document.querySelector(s);
const fmt = (v) => '₺' + Math.round(Number(v) || 0).toLocaleString('tr-TR');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BOY_ACIKLAMA = {   // myScript.js BOY_ACIKLAMA ile aynı
    5: 'yaklaşık bir kibrit kutusu boyu. Küçük boyda ince ayrıntılar sadeleşir.',
    8: 'yaklaşık bir kredi kartının uzun kenarı kadar; en dengeli boy.',
    10: 'yaklaşık bir çay bardağı boyu; ayrıntılar daha belirgin.',
    12: 'orta-büyük raf boyu; hediye ve masaüstü için ideal.',
    15: 'yaklaşık bir telefon boyu; raf ve vitrin için. Kargoya veriliş 1-2 iş günü uzayabilir.',
    20: 'yaklaşık A4 kağıdın kısa kenarı kadar; koleksiyon boyu. Kargoya veriliş 1-2 iş günü uzayabilir.'
};

// Site sahibi: ?ben=1 bir kez açılınca localStorage engrare_kendim=1 (ana sitedeki ile aynı; ?ben=0 kapatır). Boyama araçları yalnız bu tarayıcıda görünür.
const ben = (() => {
    const q = new URLSearchParams(location.search).get('ben');
    try { if (q === '1') localStorage.setItem('engrare_kendim', '1'); else if (q === '0') localStorage.removeItem('engrare_kendim'); return localStorage.getItem('engrare_kendim') === '1'; } catch (e) { return q === '1'; }
})();
// Adres sonundaki #boya=<anahtar>: anahtarı bu tarayıcıya yazar ve adresten siler (anahtar yalnız teklif önizlemesini boyamaya yarar)
if (ben) { try { const m = /(?:^|[#&])boya=([A-Za-z0-9]{16,80})/.exec(location.hash); if (m) { localStorage.setItem('engrare_boya_anahtar', m[1]); history.replaceState(null, '', location.pathname + location.search); } } catch (e) { /* yok */ } }
let boya = null, boyaKirli = false;   // boya: görüntüleyicinin boyama denetimi (yalnız site sahibi)
const BOYA_RENK = ['#c1121f', '#ff6b00', '#f5b800', '#111111', '#ffffff', '#6b3f1d', '#e8b99a', '#2563eb', '#16a34a'];
const KAIDELER = ['klasik', 'kare', 'antik', 'kristal'];
const KAIDE_AD = { klasik: 'Klasik Yuvarlak', kare: 'Modern Kare', antik: 'Antik Sütun', kristal: 'Kristal Prizma' };
const VARSAYILAN_YAZI_RENK = [
    { ad: 'Altın', hex: '#C9A24A' }, { ad: 'Siyah', hex: '#0E0E10' }, { ad: 'Beyaz', hex: '#F4F4F4' },
    { ad: 'Gümüş', hex: '#A5A9AD' }, { ad: 'Kırmızı', hex: '#CC0605' }, { ad: 'Mavi', hex: '#2271B3' }
];
const yaziTemiz = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 24);
const renkLuma = (hex) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return 128;
    return 0.2126 * parseInt(hex.slice(1, 3), 16) + 0.7152 * parseInt(hex.slice(3, 5), 16) + 0.0722 * parseInt(hex.slice(5, 7), 16);
};
let teklif = null, secili = 0, boy = null, viewer = null, vm = null, yuklemeNo = 0, yaziTimer = null;
let bust = false, stil = 'tek', renkNo = 0, statikTaban = '';   // statikTaban: GitHub/CDN statik teklif klasörü (varsa model/görsel oradan yüklenir)
const viewerPromise = import('../portre-viewer.js?v=18').catch(() => null);   // teklif JSON'u ile paralel insin
const urun = () => products.find((p) => p.id === (bust ? 4 : 5));
const bustTablo = () => (stil === 'renkli' ? teklif.fiyatRenkli : teklif.fiyat) || {};
const bustBoylar = () => Object.keys(bustTablo()).map(Number).filter((c) => Number.isInteger(bustTablo()[c])).sort((a, b) => a - b);
// Teklife özel boy fiyatı (teklif.fiyat = {cm: TL}); figürde yalnız normal fiyattan düşükse geçerli (sunucu attachPortre de aynı kuralla uygular), büstte tablonun kendisi
const fiyat = (p, cm) => {
    if (bust) return bustTablo()[cm] || 0;
    const v = teklif && teklif.fiyat ? teklif.fiyat[cm] : null; return Number.isInteger(v) && v > 0 && v <= boyFiyat(p, cm) ? v : boyFiyat(p, cm);
};
const dosya = (s, ad) => {
    if (statikTaban && Array.isArray(s.statikDosyalar)) {
        const sad = ad === 'boya.bin' && s.statikDosyalar.includes('boya.dat') ? 'boya.dat' : ad;
        if (s.statikDosyalar.includes(sad)) {
            const surum = ad === 'boya.bin' ? (s.boya || 0) : (s.modelSurum || 0);
            return `${statikTaban}/${s.id}/${sad}?v=${surum}`;
        }
    }
    return `${API}/dosya/${s.id}/${ad}?v=${s.modelSurum || 0}`;
};

function hataGoster(m) {
    $('#tk-yukleniyor').hidden = true; $('#tk-icerik').hidden = true;
    const h = $('#tk-hata'); h.hidden = false;
    h.innerHTML = `${esc(m)}<br><a href="https://wa.me/905412989803" rel="noopener">WhatsApp'tan bize yazın</a>`;
}

async function yukle() {
    const t = new URLSearchParams(location.search).get('t') || '';
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(t)) return hataGoster('Link eksik ya da hatalı.');
    // Müşteri için önce GitHub/Cloudflare CDN'deki statik kopyayı dene (sunucuya gitmeden milisaniyeler içinde açılır).
    // Statik kopya yoksa (henüz yayınlanmamış yeni teklif) ya da site sahibi (?ben=1) ise canlı portre API'sine geç.
    if (!ben) {
        try {
            const sr = await fetch(`../content/teklifler/${t}/teklif.json`, { cache: 'default' });
            if (sr.ok) {
                teklif = await sr.json();
                statikTaban = `../content/teklifler/${t}`;
            }
        } catch (e) { /* canlı API'ye düş */ }
    }
    if (!teklif) {
        let r;
        try { r = await fetch(`${API}/teklif/${t}`, { cache: 'no-store' }); } catch (e) { return hataGoster('Sunucumuza ulaşılamadı. Lütfen biraz sonra tekrar deneyin.'); }
        if (r.status === 404) return hataGoster('Bu link bulunamadı ya da süresi doldu.');
        if (!r.ok) return hataGoster('Bizden kaynaklı bir sorun oldu. Lütfen biraz sonra tekrar deneyin.');
        teklif = await r.json();
    }
    teklif.anahtar = t;
    if (teklif.tur === 'ozel') return yukleOzel();
    const hepsi = teklif.secenekler || [];
    bust = hepsi.length > 0 && hepsi.every((s) => s.urun !== 'figur') && !!(teklif.fiyat || teklif.fiyatRenkli || teklif.goruntuleme);
    const secenekler = bust ? hepsi : hepsi.filter((s) => s.urun === 'figur');
    teklif.secenekler = secenekler;
    if (!secenekler.length || !urun()) return hataGoster('Bu linkteki tasarımlar artık yok.');
    const p = urun();
    const ozelBoy = Number.isFinite(+teklif.boy) && +teklif.boy >= 3 && +teklif.boy <= 25 ? Math.round(+teklif.boy) : null;
    if (bust) {
        if (!teklif.fiyat && teklif.fiyatRenkli) stil = 'renkli';
        const bl = bustBoylar();
        boy = teklif.goruntuleme && ozelBoy ? ozelBoy : bl.includes(ozelBoy) ? ozelBoy : bl[Math.min(1, bl.length - 1)] || ozelBoy || 10;
        bustRenkKur();
    } else boy = teklif.goruntuleme && ozelBoy ? ozelBoy : boyBul(p, teklif.boy || p.boyVarsayilan).cm;
    if (teklif.baslik) { $('#tk-baslik').textContent = teklif.baslik; document.title = `${teklif.baslik} | Engrare`; }
    // elle boyanacak teklif (yönetici `boyama: "el"`): önizleme renkleri yalnız fikir verir; "basılacak renkler" metinleri değişir
    if (teklif.boyama === 'el') {
        $('#tk-boyama').hidden = false; $('#tk-palet-baslik').textContent = 'Önizleme renkleri';
        $('#tk-renk-bilgi').innerHTML = '<i class="fa-solid fa-circle-check"></i> Önizleme yapay zekâ çıktısıdır; son renkler elle boyamada verilir.';
    }
    // yalnız görüntüleme modu (`goruntuleme: true`, ör. arkadaş/hediye): fiyat, boy seçimi ve ödeme akışı gizlenir
    if (teklif.goruntuleme) {
        $('#tk-satis').hidden = true;
        document.querySelectorAll('.tk-satis-bilgi').forEach((el) => { el.hidden = true; });
        if (ozelBoy) {
            const bs = $('#tk-boy-sabit');
            bs.innerHTML = `<i class="fa-solid fa-cube"></i> Boy: <strong>${ozelBoy} cm</strong> <span>(kaide dahil yükseklik)</span>`;
            bs.hidden = false;
        }
    }
    if (teklif.not) { $('#tk-not').textContent = teklif.not; $('#tk-not').hidden = false; }
    const tekSec = secenekler.length === 1;
    const sb = $('.tk-secenek-baslik'); if (sb) sb.hidden = tekSec;
    $('#tk-secenekler').hidden = tekSec;
    $('#tk-secili-ad').hidden = tekSec;
    $('#tk-secenek-sayi').textContent = `(${secenekler.length})`;
    $('#tk-secenekler').innerHTML = secenekler.map((s, i) => `
        <button type="button" class="tk-sec-kart" role="radio" aria-checked="false" data-i="${i}">
            ${s.cizgiVar ? `<img src="${esc(dosya(s, 'cizgi.jpg'))}" alt="Seçenek ${i + 1}" loading="lazy" decoding="async">` : '<span class="tk-sec-bos"><i class="fa-solid fa-cube"></i></span>'}
            <span class="tk-sec-no">Seçenek ${i + 1}</span>
        </button>`).join('');
    $('#tk-secenekler').addEventListener('click', (e) => { const b = e.target.closest('.tk-sec-kart'); if (b) sec(+b.dataset.i); });
    $('#tk-boylar').addEventListener('click', (e) => {
        if (teklif && teklif.secenekler[secili] && teklif.secenekler[secili].siparisli) return;
        const b = e.target.closest('.tk-boy'); if (b) { boy = +b.dataset.cm; fiyatCiz(); }
    });
    $('#tk-sec').addEventListener('click', sepeteEkle);
    kaideUIKur();
    if (teklif.silinme) $('#tk-sure').textContent = `Bu link ${new Date(teklif.silinme).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} tarihine kadar geçerlidir.`;
    $('#tk-yukleniyor').hidden = true; $('#tk-icerik').hidden = false;
    if (ben) boyaKur();
    fiyatCiz(); sec(0);
    // Statik önbellek eski kalmışsa arka planda canlı sipariş/kaide/yazı durumunu sessizce senkronize et
    if (statikTaban) {
        fetch(`${API}/teklif/${t}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((canli) => {
            if (!canli || !Array.isArray(canli.secenekler)) return;
            const harita = new Map(canli.secenekler.map((x) => [x.id, x]));
            let degisti = false;
            teklif.secenekler.forEach((s) => {
                const c = harita.get(s.id); if (!c) return;
                for (const k of ['siparisli', 'baskiBoy', 'kaide', 'kaideRenk', 'yazi', 'yaziRenk']) {
                    if (s[k] !== c[k]) { s[k] = c[k]; degisti = true; }
                }
            });
            if (degisti) {
                const s = teklif.secenekler[secili];
                if (s) {
                    if (s.siparisli && Number(s.baskiBoy) >= 30) { boy = Math.round(Number(s.baskiBoy) / 10); fiyatCiz(); }
                    kaideUIGuncelle(s);
                    siparisKilitle(s);
                    if (viewer && s.kaidesiz) viewer.kaide(s.kaide || 'klasik', kaideRenkAyar(s));
                }
            }
        }).catch(() => {});
    }
}

function fiyatCiz() {
    if (teklif && teklif.goruntuleme) { if (ben) baskiEtiketCiz(); return; }
    const p = urun();
    if (bust) {
        const bl = bustBoylar();
        if (!bl.includes(boy)) boy = bl[Math.min(1, bl.length - 1)];
        $('#tk-boylar').innerHTML = bl.map((cm) => `
        <button type="button" class="tk-boy${cm === boy ? ' secili' : ''}" role="radio" aria-checked="${cm === boy}" data-cm="${cm}">
            <strong>${cm} cm</strong><span>${fmt(fiyat(p, cm))}</span>
        </button>`).join('');
        $('#tk-boy-not').textContent = `${boy} cm: kaide dahil yükseklik${boy >= 15 ? '. Kargoya veriliş 1-2 iş günü uzayabilir.' : '.'}`;
        $('#tk-fiyat').textContent = fmt(fiyat(p, boy));
        $('#tk-eski-fiyat').textContent = '';
        if (ben) baskiEtiketCiz();
        return;
    }
    $('#tk-boylar').innerHTML = p.boylar.map((b) => `
        <button type="button" class="tk-boy${b.cm === boy ? ' secili' : ''}" role="radio" aria-checked="${b.cm === boy}" data-cm="${b.cm}">
            <strong>${b.cm} cm</strong><span>${fmt(fiyat(p, b.cm))}</span>
        </button>`).join('');
    $('#tk-boy-not').textContent = `${boy} cm: ${BOY_ACIKLAMA[boy] || ''}`;
    const f = fiyat(p, boy), normal = boyFiyat(p, boy);
    $('#tk-fiyat').textContent = fmt(f);
    // size özel fiyatta üstü çizili = sitedeki normal fiyat; yoksa panelin eski fiyatı
    $('#tk-eski-fiyat').textContent = f < normal ? fmt(normal) : p.oldPrice ? fmt(boyFiyat({ ...p, price: p.oldPrice }, boy)) : '';
    if (ben) baskiEtiketCiz();
}

async function sec(i) {
    if (boya && boyaKirli && i !== secili && !confirm('Bu seçenekte kaydedilmemiş boyama var. Kaydetmeden geçilsin mi?')) return;
    if (boya) { try { boya.kapat(); } catch (e) { /* kapalı */ } boya = null; }
    boyaKirli = false; boyaDurum('');
    secili = i;
    const s = teklif.secenekler[i];
    if (s && s.siparisli && Number(s.baskiBoy) >= 30) { boy = Math.round(Number(s.baskiBoy) / 10); fiyatCiz(); }
    document.querySelectorAll('.tk-sec-kart').forEach((b, j) => { b.classList.toggle('secili', j === i); b.setAttribute('aria-checked', j === i); });
    $('#tk-secili-ad').textContent = `Seçenek ${i + 1}`;
    if (ben) { baskiEtiketCiz(); baskiDurum(''); }
    if (studyo) { $('#st-sec-ad').textContent = `Seçenek ${i + 1} / ${teklif.secenekler.length}`; renkleriCiz(); gecmisCiz(); }
    if (bust) bustRenkCiz();
    else $('#tk-palet').innerHTML = s.boya ? '<span class="tk-renk-not">Bu önizleme ustamız tarafından elle boyanmıştır.</span>' : (s.palet || []).map((r) => `<span class="tk-renk"><i style="background:${/^#[0-9a-fA-F]{6}$/.test(r.hex) ? r.hex : '#888'}"></i>${esc(r.ad)}</span>`).join('');
    kaideUIGuncelle(s);
    siparisKilitle(s);
    // tek 3B görüntüleyici (telefonda çok sayıda WebGL bağlamı açmamak için): seçenek değişince eskisi kapanır
    const no = ++yuklemeNo, durum = $('#tk-viewer-durum');
    durum.hidden = false; durum.textContent = '3B model yükleniyor…';
    if (viewer) { try { viewer.yoket(); } catch (e) { /* kapalı */ } viewer = null; }
    $('#tk-viewer').innerHTML = '';
    try { vm = vm || (await viewerPromise) || await import('../portre-viewer.js?v=18'); } catch (e) { durum.textContent = '3B önizleme yüklenemedi. Sayfayı yenileyin.'; return; }
    if (no !== yuklemeNo) return;
    let kAyar = null;
    if (bust) {   // büst: tek renkte seçilen filament rengi (kaide aynı renk, yazı renkli); renkli seçenekte köşe renkli kopya + koyu kaide, yazı modeldeki 4 renkten biri
        const renkli = stil === 'renkli';
        const hex = renkli ? '#ffffff' : bustRenkHex();
        viewer = vm.goster($('#tk-viewer'), dosya(s, renkli ? 'model-renkli.glb' : 'model.glb'), hex, (err) => {
            if (no !== yuklemeNo) return;
            if (err) { durum.textContent = '3B model yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'; return; }
            durum.hidden = true; if (renkli) boyaYukle(s, no);
        }, renkli, s.kaidesiz ? { kaide: s.kaide || 'klasik', tur: 'bust', ...kaideRenkAyar(s) } : null);
        return;
    }
    if (s.kaidesiz) {
        kAyar = { kaide: s.kaide || 'klasik', tur: s.urun === 'figur' ? 'figur' : 'bust', ...kaideRenkAyar(s) };
    }
    viewer = vm.goster($('#tk-viewer'), dosya(s, 'model.glb'), '#ffffff', (err) => {
        if (no !== yuklemeNo) return;
        if (err) { durum.textContent = '3B model yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'; return; }
        durum.hidden = true; boyaYukle(s, no);
    }, true, kAyar);
}

// ---- Elle boyama (kayıtlı boya herkese görünür; araçlar yalnız site sahibine) ------------------------------------------------------------------------
/* Boyama ekranı (2026-11-18): sayfadaki önizleme kutusu tam ekrana açılır (body.tk-studyo-acik; görüntüleyici yeniden kurulmaz), yanda/altta araç paneli.
   Ekran kapalıyken önizleme müşteriyle aynı davranır (boyama oturumu ve geri al geçmişi korunur: boya.aktif(false)). Fare: sol = araç, sağ = çevir,
   orta = kaydır, tekerlek = imlece yakınlaştır, Boşluk = geçici çevir, Alt+tık = renk al. Kısayollar KISAYOL'da. Ayarlar localStorage engrare_boya_ayar. */
const ayarOku = () => { try { return JSON.parse(localStorage.getItem('engrare_boya_ayar') || '{}') || {}; } catch (e) { return {}; } };
const ayar = Object.assign({ renk: '#c1121f', boyut: 35, tol: 34, koru: false, doldurMod: 'edge', kenarAci: 25, son: [] }, ayarOku());
const ayarYaz = () => { try { localStorage.setItem('engrare_boya_ayar', JSON.stringify(ayar)); } catch (e) { /* yok */ } };
let studyo = false, arac = 'firca', oncekiArac = 'firca';
const ikon = (ic) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg>`;
const IK = {
    don: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
    firca: '<path d="M18.5 2.5l3 3L12 15l-3-3z"/><path d="M9 12c-2.5 0-4 1.6-4 3.8 0 1.6-.8 2.7-2 3.2 2.6 1.6 7.6 1.4 8.6-1.6.5-1.6 0-2.9-2.6-5.4"/>',
    ucgen: '<path d="M12 4L3.5 19.5h17z"/><path d="M12 10.5v5M9.5 13h5"/>',
    doldur: '<path d="M4.5 11.5L11 5l7 7-6.5 6.5a2 2 0 0 1-2.8 0L4.5 14.3a2 2 0 0 1 0-2.8z"/><path d="M4 12h14"/><path d="M20.5 15.5s1.8 2.2 1.8 3.5a1.8 1.8 0 0 1-3.6 0c0-1.3 1.8-3.5 1.8-3.5z"/><path d="M8 2.5l3 2.5"/>',
    silgi: '<path d="M7 21h13"/><path d="M3.6 14.6l9.2-9.2a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L12 20H8.4z"/><path d="M8.5 9.7l5.8 5.8"/>',
    damla: '<path d="M2.5 21.5l1-1h2.5l9-9"/><path d="M3.5 20.5V18l9-9"/><path d="M14.5 6.5l3.2-3.2a2.1 2.1 0 1 1 3 3l-3.2 3.2.5.5a1.5 1.5 0 0 1-2.1 2.1l-4-4a1.5 1.5 0 0 1 2.1-2.1z"/>',
    geri: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    ileri: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
    sil: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
    kapat: '<path d="M18 6L6 18M6 6l12 12"/>', sol: '<path d="M15 18l-6-6 6-6"/>', sag: '<path d="M9 18l6-6-6-6"/>', kaydet: '<path d="M20 6L9 17l-5-5"/>'
};
const ARACLAR = [['don', 'Çevir', 'H'], ['firca', 'Fırça', 'B'], ['ucgen', 'Üçgen', 'T'], ['doldur', 'Doldur', 'G'], ['silgi', 'Silgi', 'E'], ['damla', 'Renk al', 'I']];
const KISAYOL = { h: 'don', b: 'firca', t: 'ucgen', g: 'doldur', e: 'silgi', i: 'damla' };
const dokunmatik = matchMedia('(pointer: coarse)').matches;

function boyaDurum(m, hata) { for (const e of document.querySelectorAll('.tk-boya-durum')) { e.textContent = m; e.dataset.tur = hata ? 'hata' : m.startsWith('Kaydedilmemiş') ? 'kirli' : 'tamam'; } }

async function boyaYukle(s, no) {
    if (s.boya) {
        try {
            const r = await fetch(`${dosya(s, 'boya.bin').replace(/\?v=.*/, '')}?v=${s.boya}`);
            if (r.ok && no === yuklemeNo && viewer) viewer.boyaUygula(await r.arrayBuffer());   // köşe sayısı uymazsa (model yeniden üretildi) yok sayılır
        } catch (e) { /* boyasız göster */ }
    }
    if (ben && no === yuklemeNo && viewer && studyo) boyaBaslat();
}

// görüntüleyicide boyama oturumu (yoksa) açar ve ekran açıksa girdiyi boyamaya bağlar
function boyaBaslat() {
    if (!viewer || !viewer.boyaAc) return false;
    if (!boya) {
        boya = viewer.boyaAc(() => { boyaKirli = true; boyaDurum('Kaydedilmemiş değişiklik var.'); }, (tur, v) => {
            if (tur === 'renk') { renkSec(v, true); if (arac === 'damla') aracSec(oncekiArac); }
            if (tur === 'gecmis') gecmisCiz();
        });
        if (!boya) return false;
        boya.renk(ayar.renk); boya.boyut(ayar.boyut / 1000); boya.tol = ayar.tol; boya.koru = ayar.koru;
        boya.doldurMod = ayar.doldurMod === 'color' ? 'color' : 'edge';
        boya.kenarAci = ayar.kenarAci || 25;
    }
    boya.aracSec(arac); boya.aktif(studyo); gecmisCiz();
    return true;
}

function gecmisCiz() {
    const g = boya ? boya.gecmis() : { geri: 0, ileri: 0 };
    const a = $('#st-geri'), b = $('#st-ileri'); if (a) a.disabled = !g.geri; if (b) b.disabled = !g.ileri;
}

function aracAyarGuncelle() {
    const fircaMod = arac === 'firca' || arac === 'silgi';
    const doldurMod = arac === 'doldur';
    const ucgenMod = arac === 'ucgen';
    const bSatir = $('#st-boyut-satir'), dKutu = $('#st-doldur-kutu'), kSatir = $('#st-koru-satir'), kLabel = $('#st-koru-label'), tLabel = $('#st-tol-satir'), kenarSatir = $('#st-kenar-satir'), uNot = $('#st-ucgen-not');
    if (bSatir) bSatir.hidden = !fircaMod;
    if (dKutu) dKutu.hidden = !doldurMod;
    if (kenarSatir) kenarSatir.hidden = !(doldurMod && ayar.doldurMod !== 'color');
    if (kLabel) kLabel.hidden = !fircaMod;
    if (tLabel) tLabel.hidden = !(fircaMod || (doldurMod && ayar.doldurMod === 'color'));
    if (kSatir) kSatir.hidden = !(fircaMod || (doldurMod && ayar.doldurMod === 'color'));
    if (uNot) uNot.hidden = !ucgenMod;
}

function doldurModSec(mod) {
    ayar.doldurMod = mod === 'color' ? 'color' : 'edge';
    if (boya) boya.doldurMod = ayar.doldurMod;
    document.querySelectorAll('.st-mod-btn').forEach((b) => {
        const s = b.dataset.mod === ayar.doldurMod;
        b.classList.toggle('secili', s);
        b.setAttribute('aria-checked', s ? 'true' : 'false');
    });
    ayarYaz();
    aracAyarGuncelle();
}

function aracSec(ad) {
    if (ad !== 'damla') oncekiArac = ad;
    arac = ad; if (boya) boya.aracSec(ad);
    document.querySelectorAll('.st-arac').forEach((b) => b.classList.toggle('secili', b.dataset.a === ad));
    aracAyarGuncelle();
}

function renkSec(hex, viewerdan) {
    ayar.renk = hex; if (!viewerdan && boya) boya.renk(hex);
    const r = $('#st-renk'); if (r) r.value = hex;
    const o = $('#st-renk-onu'); if (o) o.style.background = hex;
    ayar.son = [hex, ...ayar.son.filter((x) => x !== hex)].slice(0, 10); ayarYaz(); renkleriCiz();
}

function renkleriCiz() {
    const s = teklif && teklif.secenekler[secili];
    const sw = (c, ad) => `<button type="button" class="st-sw${c.toLowerCase() === ayar.renk.toLowerCase() ? ' secili' : ''}" data-c="${c}" style="background:${c}" title="${esc(ad || c)}" aria-label="${esc(ad || c)}"></button>`;
    const palet = ((s && s.palet) || []).filter((r) => /^#[0-9a-fA-F]{6}$/.test(r.hex));
    const grup = (baslik, html) => html ? `<div class="st-grup"><div class="st-grup-ad">${baslik}</div><div class="st-sw-satir">${html}</div></div>` : '';
    $('#st-renkler').innerHTML =
        grup('Modelin renkleri', palet.map((r) => sw(r.hex, r.ad)).join('')) +
        grup('Son kullanılanlar', ayar.son.map((c) => sw(c)).join('')) +
        grup('Hazır', BOYA_RENK.map((c, i) => sw(c, i < 9 ? `${c} (${i + 1})` : c)).join(''));
}

function studyoKur() {
    const d = document.createElement('div'); d.id = 'tk-studyo'; d.hidden = true;
    d.innerHTML = `
        <div class="st-ust">
            <button type="button" class="st-ik" id="st-kapat" title="Boyama ekranını kapat (Esc)" aria-label="Kapat">${ikon(IK.kapat)}</button>
            <div class="st-sec"><button type="button" class="st-ik" id="st-onceki" title="Önceki seçenek" aria-label="Önceki seçenek">${ikon(IK.sol)}</button>
                <span id="st-sec-ad">Seçenek 1</span>
                <button type="button" class="st-ik" id="st-sonraki" title="Sonraki seçenek" aria-label="Sonraki seçenek">${ikon(IK.sag)}</button></div>
            <span class="tk-boya-durum st-durum" aria-live="polite"></span>
            <div class="st-ust-sag">
                <button type="button" class="st-ik" id="st-geri" title="Geri al (Ctrl+Z)" aria-label="Geri al" disabled>${ikon(IK.geri)}</button>
                <button type="button" class="st-ik" id="st-ileri" title="Yinele (Ctrl+Y)" aria-label="Yinele" disabled>${ikon(IK.ileri)}</button>
                <button type="button" class="st-ik" id="st-sil" title="Bu seçenekteki tüm boyamayı sil" aria-label="Hepsini sil">${ikon(IK.sil)}</button>
                <button type="button" class="st-kaydet" id="st-kaydet" title="Kaydet (Ctrl+S)">${ikon(IK.kaydet)}<span>Kaydet</span></button>
            </div>
        </div>
        <div class="st-yan">
            <div class="st-araclar" role="radiogroup" aria-label="Araç">${ARACLAR.map(([a, ad, t]) => `
                <button type="button" class="st-arac" data-a="${a}" title="${ad} (${t})" aria-label="${ad}">${ikon(IK[a])}<span>${ad}</span></button>`).join('')}</div>
            <div class="st-ayar">
                <div class="st-renk-satir"><label class="st-renk-kutu" title="Renk seç"><span id="st-renk-onu"></span><input type="color" id="st-renk" aria-label="Renk"></label>
                    <div id="st-renkler" class="st-renkler"></div></div>
                <label id="st-boyut-satir" class="st-kaydir"><span>Fırça <b id="st-boyut-d"></b></span><input type="range" id="st-boyut" min="4" max="150"></label>
                <div id="st-doldur-kutu" class="st-doldur-kutu" hidden>
                    <div class="st-grup-ad">Kova Modu</div>
                    <div class="st-doldur-mod" role="radiogroup" aria-label="Kova modu">
                        <button type="button" class="st-mod-btn" data-mod="edge" role="radio" aria-checked="false">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18l8-12 8 12H4z"/><path d="M12 6v12"/></svg>
                            <strong>Edge Connection</strong>
                            <small>Yüzey / kenar</small>
                        </button>
                        <button type="button" class="st-mod-btn" data-mod="color" role="radio" aria-checked="false">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.5" cy="10" r="4"/><circle cx="14.5" cy="14" r="4"/></svg>
                            <strong>Connected Same Color</strong>
                            <small>Aynı renk</small>
                        </button>
                    </div>
                    <label id="st-kenar-satir" class="st-kaydir"><span>Kenar açısı <b id="st-kenar-d"></b></span><input type="range" id="st-kenar" min="5" max="80"></label>
                </div>
                <div id="st-ucgen-not" class="st-ucgen-not" hidden><b>+ Tek Üçgen:</b> Tıklanan 1 üçgeni boyar; basılı tutup sürükleyerek üçgenleri tek tek boyayabilirsiniz.</div>
                <div id="st-koru-satir" class="st-koru-satir"><label id="st-koru-label" class="st-koru" title="Fırça yalnız ilk dokunduğun renge benzeyen yerleri boyar: sınırdan taşmaz"><input type="checkbox" id="st-koru"> Sınırdan taşma</label>
                    <label id="st-tol-satir" class="st-kaydir st-tol"><span>Benzerlik <b id="st-tol-d"></b></span><input type="range" id="st-tol" min="6" max="90"></label></div>
                <div class="st-yardim">${dokunmatik
                    ? 'Tek parmak: araç · İki parmak: çevir, sıkıştır: yakınlaştır · Çevir aracı: tek parmakla döndür'
                    : '<b>Sol tık</b> araç · <b>Sağ tık</b> çevir · <b>Orta tık</b> kaydır · <b>Tekerlek</b> imlece yakınlaştır · <b>Boşluk</b> basılı: çevir · <b>Alt+tık</b> renk al · <b>[ ]</b> fırça boyutu · <b>1-9</b> hazır renk · <b>Ctrl+Z / Ctrl+Y</b> · <b>Ctrl+S</b> kaydet · <b>Esc</b> kapat'}</div>
            </div>
        </div>`;
    document.body.appendChild(d);
    new ResizeObserver(() => { document.body.style.setProperty('--st-alt', d.querySelector('.st-yan').offsetHeight + 'px'); }).observe(d.querySelector('.st-yan'));
    d.querySelector('.st-araclar').addEventListener('click', (e) => { const b = e.target.closest('.st-arac'); if (b) aracSec(b.dataset.a); });
    $('#st-renkler').addEventListener('click', (e) => { const b = e.target.closest('.st-sw'); if (b) renkSec(b.dataset.c); });
    $('#st-renk').addEventListener('input', (e) => { ayar.renk = e.target.value; $('#st-renk-onu').style.background = e.target.value; if (boya) boya.renk(e.target.value); });
    $('#st-renk').addEventListener('change', (e) => renkSec(e.target.value));
    const boyutYaz = () => { $('#st-boyut').value = ayar.boyut; $('#st-boyut-d').textContent = ayar.boyut; if (boya) boya.boyut(ayar.boyut / 1000); };
    const tolYaz = () => { $('#st-tol').value = ayar.tol; $('#st-tol-d').textContent = ayar.tol; if (boya) boya.tol = ayar.tol; };
    const kenarYaz = () => { $('#st-kenar').value = ayar.kenarAci; $('#st-kenar-d').textContent = `${ayar.kenarAci}°`; if (boya) boya.kenarAci = ayar.kenarAci; };
    $('#st-boyut').addEventListener('input', (e) => { ayar.boyut = +e.target.value; boyutYaz(); ayarYaz(); });
    $('#st-tol').addEventListener('input', (e) => { ayar.tol = +e.target.value; tolYaz(); ayarYaz(); });
    $('#st-kenar').addEventListener('input', (e) => { ayar.kenarAci = +e.target.value; kenarYaz(); ayarYaz(); });
    d.querySelector('.st-doldur-mod').addEventListener('click', (e) => { const b = e.target.closest('.st-mod-btn'); if (b) doldurModSec(b.dataset.mod); });
    $('#st-koru').checked = ayar.koru;
    $('#st-koru').addEventListener('change', (e) => { ayar.koru = e.target.checked; if (boya) boya.koru = ayar.koru; ayarYaz(); });
    boyutYaz(); tolYaz(); kenarYaz(); doldurModSec(ayar.doldurMod); $('#st-renk').value = ayar.renk; $('#st-renk-onu').style.background = ayar.renk;
    $('#st-kapat').addEventListener('click', studyoKapat);
    $('#st-onceki').addEventListener('click', () => secGec(-1));
    $('#st-sonraki').addEventListener('click', () => secGec(1));
    $('#st-geri').addEventListener('click', () => { if (boya) boya.geriAl(); });
    $('#st-ileri').addEventListener('click', () => { if (boya) boya.yinele(); });
    $('#st-sil').addEventListener('click', () => { if (boya && confirm('Bu seçenekteki tüm boyama silinsin mi? (Kaydedene kadar müşteri görmez; Geri al ile dönülür.)')) boya.sifirla(); });
    $('#st-kaydet').addEventListener('click', boyaKaydet);
    document.addEventListener('keydown', tus);
    document.addEventListener('keyup', (e) => { if (e.code === 'Space' && boya) boya.el(false); });
    window.addEventListener('blur', () => { if (boya) boya.el(false); });
}

function secGec(y) { const n = teklif.secenekler.length; if (n > 1) sec((secili + y + n) % n); }

function tus(e) {
    if (!studyo) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox' || t.tagName === 'TEXTAREA')) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 'z') { e.preventDefault(); if (boya) e.shiftKey ? boya.yinele() : boya.geriAl(); return; }
    if (ctrl && k === 'y') { e.preventDefault(); if (boya) boya.yinele(); return; }
    if (ctrl && k === 's') { e.preventDefault(); boyaKaydet(); return; }
    if (ctrl || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); if (boya) boya.el(true); return; }
    if (e.key === 'Escape') { studyoKapat(); return; }
    if (KISAYOL[k]) { aracSec(KISAYOL[k]); return; }
    if (e.key === '[' || e.key === ']') { ayar.boyut = Math.max(4, Math.min(150, Math.round(ayar.boyut * (e.key === ']' ? 1.2 : 1 / 1.2)))); $('#st-boyut').value = ayar.boyut; $('#st-boyut-d').textContent = ayar.boyut; if (boya) boya.boyut(ayar.boyut / 1000); ayarYaz(); return; }
    if (/^[1-9]$/.test(e.key) && BOYA_RENK[+e.key - 1]) { renkSec(BOYA_RENK[+e.key - 1]); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { secGec(e.key === 'ArrowLeft' ? -1 : 1); }
}

function studyoAc() {
    if (bust && stil !== 'renkli') { stil = 'renkli'; bustRenkCiz(); fiyatCiz(); sec(secili).then(() => studyoAc()); return; }   // büstte boyama renkli önizlemede yapılır
    if (!$('#tk-studyo')) studyoKur();
    studyo = true; $('#tk-studyo').hidden = false; document.body.classList.add('tk-studyo-acik');
    $('#st-sec-ad').textContent = `Seçenek ${secili + 1} / ${teklif.secenekler.length}`;
    $('#st-onceki').hidden = $('#st-sonraki').hidden = teklif.secenekler.length < 2;
    renkleriCiz(); aracSec(arac);
    if (dokunmatik && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => { /* izin yok */ });
    if (!boyaBaslat()) boyaDurum('Model yüklenince boyayabilirsiniz.');
}

function studyoKapat() {
    studyo = false; if (boya) { boya.el(false); boya.aktif(false); }
    $('#tk-studyo').hidden = true; document.body.classList.remove('tk-studyo-acik');
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { /* yok */ });
}

function anahtarAl(durumFn) {
    let anahtar = ''; try { anahtar = localStorage.getItem('engrare_boya_anahtar') || ''; } catch (e) { /* yok */ }
    if (!anahtar) {
        anahtar = (prompt('Boya anahtarını yapıştırın (bir kez sorulur, bu tarayıcıda saklanır):') || '').trim();
        if (!/^[A-Za-z0-9]{16,80}$/.test(anahtar)) { durumFn('Anahtar girilmedi.', 'hata'); return ''; }
        try { localStorage.setItem('engrare_boya_anahtar', anahtar); } catch (e) { /* yok */ }
    }
    return anahtar;
}

function baskiDurum(m, tur) {
    const e = $('#tk-baski-durum');
    if (!e) return;
    e.textContent = m || '';
    e.dataset.tur = tur || 'tamam';
}

function baskiEtiketCiz() {
    const e = $('#tk-baski-etiket');
    if (!e || !teklif) return;
    e.textContent = `Seçenek ${secili + 1} · ${boy || 8} cm · Dilimleyiciye hazır (mm, Z yukarı, düz taban)`;
}

function slug(s) {
    const tr = { 'ç': 'c', 'Ç': 'c', 'ğ': 'g', 'Ğ': 'g', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'Ö': 'o', 'ş': 's', 'Ş': 's', 'ü': 'u', 'Ü': 'u' };
    return String(s || '').replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => tr[c] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'teklif';
}

async function baskiIndir(tur) {
    const s = teklif && teklif.secenekler[secili];
    if (!s) return;
    // renkli dosya sunucudaki KAYITLI boyayla üretilir: kaydedilmemiş boyama varsa önce kaydedilir (yoksa dosya eski renklerle iner)
    if (tur === 'renkli' && boya && boyaKirli) {
        if (!confirm('Kaydedilmemiş boyama var. Baskı dosyası kayıtlı boyayla üretilir: önce kaydedilip öyle indirilsin mi?')) { baskiDurum('İndirilmedi: önce boyamayı kaydedin.', 'hata'); return; }
        if (!(await boyaKaydet())) { baskiDurum('Boyama kaydedilemediği için indirilmedi.', 'hata'); return; }
    }
    const anahtar = anahtarAl(baskiDurum);
    if (!anahtar) return;
    const b1 = $('#tk-baski-renkli'), b2 = $('#tk-baski-stl');
    if (b1) b1.disabled = true; if (b2) b2.disabled = true;
    const cm = boy || 8, mm = Math.round(cm * 10);
    baskiDurum(`Seçenek ${secili + 1} (${cm} cm) baskı dosyası hazırlanıyor (elle boya varsa dosyaya işlenir)…`, 'bekle');
    try {
        const r = await fetch(`${API}/teklif-baski/${teklif.anahtar}/${s.id}/${tur}?boy=${mm}`, { headers: { 'X-Boya': anahtar }, cache: 'no-store' });
        if (r.status === 401) { try { localStorage.removeItem('engrare_boya_anahtar'); } catch (e) { /* yok */ } throw new Error('Anahtar geçersiz; yeniden deneyince tekrar sorulur.'); }
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).hata || 'Baskı dosyası indirilemedi.');
        const blob = await r.blob();
        const ek = tur === 'renkli' ? 'renkli.zip' : 'tekrenk.stl';
        const ad = `${slug(teklif.baslik)}-secenek-${secili + 1}-${cm}cm-${ek}`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = ad; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        baskiDurum(`İndirildi: ${ad}`);
    } catch (e) { baskiDurum(e.message || 'İndirilemedi.', 'hata'); }
    if (b1) b1.disabled = false; if (b2) b2.disabled = false;
}

function boyaKur() {
    $('#tk-boya').hidden = false;
    $('#tk-boya-ac').addEventListener('click', studyoAc);
    $('#tk-baski-renkli').addEventListener('click', () => baskiIndir('renkli'));
    $('#tk-baski-stl').addEventListener('click', () => baskiIndir('stl'));
    baskiEtiketCiz();
    // kaydedilmemiş boyamayla sayfadan çıkılırsa tarayıcı sorsun
    window.addEventListener('beforeunload', (e) => { if (boyaKirli) { e.preventDefault(); e.returnValue = ''; } });
}

async function boyaKaydet() {
    const s = teklif.secenekler[secili];
    if (!boya || !s) return false;
    const bos = boya.adet() === 0;
    if (bos && !s.boya) { boyaDurum('Önce modeli boyayın.', true); return false; }
    if (bos && !confirm('Hiç boyama kalmadı: kayıtlı boyama silinsin mi?')) return false;
    const anahtar = anahtarAl((m, t) => boyaDurum(m, t === 'hata'));
    if (!anahtar) return false;
    const btn = $('#st-kaydet'); if (btn) btn.disabled = true; boyaDurum('Kaydediliyor…');
    let ok = false;
    try {
        const r = await fetch(`${API}/boya/${teklif.anahtar}/${s.id}`, { method: 'POST', headers: { 'X-Boya': anahtar, 'Content-Type': 'application/octet-stream' }, body: bos ? new Uint8Array(0) : boya.veri() });
        if (r.status === 401) { try { localStorage.removeItem('engrare_boya_anahtar'); } catch (e) { /* yok */ } throw new Error('Anahtar geçersiz; yeniden deneyince tekrar sorulur.'); }
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).hata || 'Kaydedilemedi.');
        const j = await r.json();
        s.boya = j.boya || null; boyaKirli = false;
        $('#tk-palet').innerHTML = s.boya ? '<span class="tk-renk-not">Bu önizleme ustamız tarafından elle boyanmıştır.</span>' : (s.palet || []).map((x) => `<span class="tk-renk"><i style="background:${/^#[0-9a-fA-F]{6}$/.test(x.hex) ? x.hex : '#888'}"></i>${esc(x.ad)}</span>`).join('');
        boyaDurum(s.boya ? 'Kaydedildi: müşteri bu linkte boyalı önizlemeyi görür.' : 'Boyama silindi.');
        ok = true;
    } catch (e) { boyaDurum(e.message || 'Kaydedilemedi.', true); }
    if (btn) btn.disabled = false;
    return ok;
}

// ---- Büst teklifi: renk seçimi (tek renk filament / renkli) ---------------------------------------------------------------------------------------------
function bustRenkHex() { const c = (urun().colors || [])[renkNo]; return (c && c.color2) || '#EDE8DF'; }

function bustRenkKur() {
    $('#tk-palet-baslik').textContent = 'Renk';
    $('#tk-renk-bilgi').innerHTML = teklif.fiyatRenkli
        ? '<i class="fa-solid fa-circle-check"></i> Tek renk: seçtiğiniz filament renginde basılır. Renkli: önizlemedeki renklerle çok renkli basılır.'
        : '<i class="fa-solid fa-circle-check"></i> Büstünüz seçtiğiniz filament renginde tek renk basılır.';
    $('#tk-palet').addEventListener('click', (e) => {
        if (teklif && teklif.secenekler[secili] && teklif.secenekler[secili].siparisli) return;
        const b = e.target.closest('[data-bust-renk]'); if (!b) return;
        const yeniStil = b.dataset.bustRenk === 'renkli' ? 'renkli' : 'tek';
        if (yeniStil === 'tek') renkNo = +b.dataset.i || 0;
        const s = teklif.secenekler[secili];
        if (yeniStil === stil && yeniStil === 'tek' && viewer) {
            viewer.renk(bustRenkHex());
            if (s && s.kaidesiz) {
                s.yaziRenk = otomatikYaziRenk(s);
                viewer.kaide(s.kaide || 'klasik', kaideRenkAyar(s));
            }
            bustRenkCiz();
            return;
        }   // aynı modelde yalnız renk değişir
        if (yeniStil !== stil && boya && boyaKirli && !confirm('Kaydedilmemiş boyama var. Kaydetmeden geçilsin mi?')) return;
        stil = yeniStil; bustRenkCiz(); fiyatCiz(); sec(secili);
    });
}

function bustRenkCiz() {
    const p = urun(), s = teklif.secenekler[secili] || {};
    const tek = teklif.fiyat ? (p.colors || []).map((c, i) => {
        const ad = c.name || c.label1 || '';
        const pop = ad.toLowerCase().includes('kil beyaz') ? '<em class="tk-pop-rozet">★ En çok satılan</em>' : '';
        return `<button type="button" class="tk-renk tk-renk-sec${stil === 'tek' && i === renkNo ? ' secili' : ''}" data-bust-renk="tek" data-i="${i}" aria-pressed="${stil === 'tek' && i === renkNo}"><i style="background:${esc(c.color2)}"></i>${esc(ad)}${pop}</button>`;
    }).join('') : '';
    const renkli = teklif.fiyatRenkli ? `<button type="button" class="tk-renk tk-renk-sec${stil === 'renkli' ? ' secili' : ''}" data-bust-renk="renkli" aria-pressed="${stil === 'renkli'}"><i class="tk-renk-cok"></i>Renkli</button>` : '';
    const not = stil === 'renkli' ? `<span class="tk-renk-not">${s.boya ? 'Renkli seçenek: büstünüz önizlemedeki renklerle çok renkli basılır.' : 'Renkli seçenek: renkleri ustamız fotoğrafınıza göre boyar; boyalı önizleme bu linkte görünür.'}</span>` : '';
    $('#tk-palet').innerHTML = tek + renkli + not;
}

// ---- Kaide seçimi & kaide yazısı (canlı 3B önizleme + sunucu kaydı) ------------------------------------------------------------------------------------
function yaziRenkSecenekleri(s) {
    const renkliMod = bust ? stil === 'renkli' : true;
    if (renkliMod) {
        const boyaR = (s && Array.isArray(s.boyaRenkler) ? s.boyaRenkler : [])
            .filter((h) => /^#[0-9a-fA-F]{6}$/.test(h || ''))
            .slice(0, 4)
            .map((h, i) => ({ ad: `Model Rengi ${i + 1}`, hex: h.toUpperCase() }));
        if (boyaR.length) return boyaR;
        const pal = (s && Array.isArray(s.palet) ? s.palet : [])
            .filter((r) => r && /^#[0-9a-fA-F]{6}$/.test(r.hex || ''))
            .slice(0, 4)
            .map((r) => ({ ad: r.ad || r.hex, hex: r.hex.toUpperCase() }));
        if (pal.length) return pal;
        return [{ ad: 'Beyaz', hex: '#F4F4F4' }];
    }
    return VARSAYILAN_YAZI_RENK;
}

function kaideRenkSecenekleri(s) {
    const renkliMod = bust ? stil === 'renkli' : true;
    if (!renkliMod) return [];
    const boyaR = (s && Array.isArray(s.boyaRenkler) ? s.boyaRenkler : [])
        .filter((h) => /^#[0-9a-fA-F]{6}$/.test(h || ''))
        .slice(0, 4)
        .map((h, i) => ({ ad: `Model Rengi ${i + 1}`, hex: h.toUpperCase() }));
    if (boyaR.length) return boyaR;
    const pal = (s && Array.isArray(s.palet) ? s.palet : [])
        .filter((r) => r && /^#[0-9a-fA-F]{6}$/.test(r.hex || ''))
        .slice(0, 4)
        .map((r) => ({ ad: r.ad || r.hex, hex: r.hex.toUpperCase() }));
    return pal;
}

function kaideZeminHex(s) {
    const renkliMod = bust ? stil === 'renkli' : true;
    if (!renkliMod) return bustRenkHex();
    const liste = kaideRenkSecenekleri(s);
    const mevcut = String((s && s.kaideRenk) || '').toUpperCase();
    if (liste.some((r) => r.hex === mevcut)) return mevcut;
    let koyu = '#2B2D30', minL = Infinity;
    for (const r of liste) {
        const L = renkLuma(r.hex);
        if (L < minL) { minL = L; koyu = r.hex; }
    }
    if (s && liste.length) s.kaideRenk = koyu;
    return koyu;
}

function otomatikYaziRenk(s) {
    const renkliMod = bust ? stil === 'renkli' : true;
    const zHex = String(kaideZeminHex(s) || '').toUpperCase();
    if (!renkliMod) {
        // Tek renk büstlerde seçilen filament rengine göre en uyumlu ve net kontrastlı yazı rengi (otomatik)
        if (zHex === '#EDE8DF') return '#2B2B2B'; // Kil Beyazı -> Siyah / Antrasit
        if (zHex === '#9AA0A6') return '#1C1C1E'; // Gri -> Koyu Siyah
        if (zHex === '#C0714F') return '#F4F4F4'; // Terrakota -> Krem Beyaz
        if (zHex === '#2B2B2B') return '#C9A24A'; // Siyah -> Altın
        return renkLuma(zHex) > 135 ? '#2B2B2B' : '#F4F4F4';
    }
    const liste = yaziRenkSecenekleri(s);
    const zL = renkLuma(zHex);
    let enIyi = liste[0], enFark = -1;
    for (const r of liste) {
        const fark = Math.abs(renkLuma(r.hex) - zL);
        if (fark > enFark) { enFark = fark; enIyi = r; }
    }
    return (enIyi && enIyi.hex) || '#F4F4F4';
}

function yaziRenkGecerli(s) {
    const secilen = otomatikYaziRenk(s);
    if (s) s.yaziRenk = secilen;
    return secilen;
}

function kaideRenkAyar(s) {
    const renkliMod = bust ? stil === 'renkli' : true;
    const kr = kaideZeminHex(s);
    const yr = yaziRenkGecerli(s);
    if (bust) return { yazi: s.yazi || '', yaziRenk: yr, ...(renkliMod ? { kaideRenk: kr } : {}) };
    return { yazi: s.yazi || '', kaideRenk: kr, yaziRenk: yr };
}

function kaideRenkCiz(s) {
    const kutu = $('#tk-kaide-renk-kutu'), kap = $('#tk-kaide-renkler'), not = $('#tk-kaide-renk-not');
    if (!kutu || !kap || !s) return;
    const renkliMod = bust ? stil === 'renkli' : true;
    const liste = kaideRenkSecenekleri(s);
    if (!renkliMod || !liste.length) { kutu.hidden = true; return; }
    kutu.hidden = false;
    const secilen = kaideZeminHex(s);
    if (not) not.textContent = `(modeldeki ${liste.length} renkten biri)`;
    kap.innerHTML = liste.map((r) => `
        <button type="button" class="tk-yazi-sw${r.hex === secilen ? ' secili' : ''}" data-kaide-renk="${esc(r.hex)}"
            title="${esc(r.ad)}" aria-label="${esc(r.ad)}" aria-checked="${r.hex === secilen}" role="radio"
            style="background:${esc(r.hex)}"></button>`).join('');
}

function yaziRenkCiz(s) {
    // Yazı rengi seçici gizlidir; seçilen renge göre uyumlu kontrast renk otomatik belirlenir.
    const kutu = $('#tk-yazi-renk-kutu');
    if (kutu) kutu.hidden = true;
    if (s) s.yaziRenk = otomatikYaziRenk(s);
}

function kaideButonCiz(tip) {
    const secTip = KAIDELER.includes(tip) ? tip : 'klasik';
    document.querySelectorAll('#tk-kaide-sec [data-kaide]').forEach((b) => {
        const a = b.dataset.kaide === secTip;
        b.classList.toggle('secili', a);
        b.setAttribute('aria-checked', a ? 'true' : 'false');
    });
}

function siparisKilitle(s) {
    const kilit = !!(s && s.siparisli);
    const kart = document.querySelector('.tk-kart');
    if (kart) kart.classList.toggle('tk-siparisli', kilit);
    const rozet = $('#tk-siparis-rozet');
    if (rozet) rozet.hidden = !kilit;
    document.querySelectorAll('.tk-kart button, .tk-kart input').forEach((el) => { el.disabled = kilit; });
    const btn = $('#tk-sec');
    if (btn) btn.innerHTML = kilit
        ? '<i class="fa-solid fa-circle-check"></i> Sipariş verildi'
        : '<i class="fa-solid fa-lock"></i> Bu tasarımı seç ve ödemeye geç';
    const not = $('#tk-sec-not');
    if (not) not.textContent = kilit
        ? 'Bu tasarım için sipariş verilmiştir; seçimler kilitlidir.'
        : 'Ödeme sayfasında adres bilgilerinizi girip kartla ya da havaleyle ödersiniz. Üyelik gerekmez.';
}

function kaideUIGuncelle(s) {
    const kaideGoster = !!(s && s.kaidesiz && !teklif.goruntuleme);
    const duzenlenebilir = !!(kaideGoster && !s.siparisli);
    const kk = $('#tk-kaide-kutu'), yk = $('#tk-yazi-kutu'), yz = $('#tk-yazi');
    if (kk) {
        kk.hidden = !kaideGoster;
        const sm = kk.querySelector('.tk-kaide-baslik small');
        if (sm) sm.textContent = s && s.siparisli ? 'seçim kilitli' : 'anında değişir';
        if (kaideGoster) {
            kaideButonCiz(s.kaide || 'klasik');
            kaideRenkCiz(s);
        }
    }
    if (yk) yk.hidden = !duzenlenebilir;
    if (duzenlenebilir) {
        yaziRenkCiz(s);
        const inp = $('#tk-yazi-girdi');
        if (inp && inp.value !== (s.yazi || '')) inp.value = s.yazi || '';
        const not = $('#tk-yazi-not'); if (not) { not.textContent = ''; not.classList.remove('hata'); }
        if (yz) yz.hidden = true;
    } else if (yz) {
        const parcalar = [];
        if (s && s.siparisli && s.kaidesiz && s.kaide) parcalar.push(`Kaide: <strong>${esc(KAIDE_AD[s.kaide] || s.kaide)}</strong>`);
        if (s && s.yazi) parcalar.push(`Kaide yazısı: <strong>${esc(s.yazi)}</strong>`);
        yz.hidden = !parcalar.length;
        if (parcalar.length) yz.innerHTML = parcalar.join(' · ');
    }
}

async function kaideSec(tip) {
    const s = teklif && teklif.secenekler[secili];
    if (!s || !s.kaidesiz || s.siparisli || !KAIDELER.includes(tip)) return;
    const eski = s.kaide || 'klasik';
    if (tip === eski) return;
    s.kaide = tip; kaideButonCiz(tip);
    if (viewer) viewer.kaide(tip, kaideRenkAyar(s));
    try {
        const r = await fetch(`${API}/is/${s.id}/kaide?kaide=${encodeURIComponent(tip)}`, { method: 'POST' });
        if (r.status === 409) {
            s.siparisli = true; s.kaide = eski;
            if (viewer) viewer.kaide(eski, kaideRenkAyar(s));
            kaideUIGuncelle(s); siparisKilitle(s);
            return;
        }
        if (!r.ok) throw new Error();
    } catch (e) {
        s.kaide = eski; kaideButonCiz(eski);
        if (viewer) viewer.kaide(eski, kaideRenkAyar(s));
    }
}

async function yaziKaydet(s, deger) {
    const y = yaziTemiz(deger);
    const yr = yaziRenkGecerli(s);
    const not = $('#tk-yazi-not');
    try {
        const r = await fetch(`${API}/is/${s.id}/yazi?yazi=${encodeURIComponent(y)}&yaziRenk=${encodeURIComponent(yr)}`, { method: 'POST' });
        if (!r.ok) throw new Error();
        s.yazi = y; s.yaziRenk = yr;
        if (not && teklif.secenekler[secili] === s) {
            not.classList.remove('hata');
            not.textContent = y ? 'Yazı kaydedildi ✓' : '';
        }
    } catch (e) {
        if (not && teklif.secenekler[secili] === s) {
            not.classList.add('hata');
            not.textContent = 'Yazı kaydedilemedi; tekrar deneyin.';
        }
    }
}

function kaideUIKur() {
    const ks = $('#tk-kaide-sec');
    if (ks) ks.addEventListener('click', (e) => { const b = e.target.closest('[data-kaide]'); if (b) kaideSec(b.dataset.kaide); });
    const krk = $('#tk-kaide-renkler');
    if (krk) {
        krk.addEventListener('click', (e) => {
            const b = e.target.closest('[data-kaide-renk]');
            const s = teklif && teklif.secenekler[secili];
            if (!b || !s || !s.kaidesiz || s.siparisli) return;
            const kr = b.dataset.kaideRenk.toUpperCase();
            s.kaideRenk = kr;
            s.yaziRenk = otomatikYaziRenk(s);
            kaideRenkCiz(s);
            if (viewer) viewer.kaide(s.kaide || 'klasik', kaideRenkAyar(s));
            fetch(`${API}/is/${s.id}/kaide?kaide=${encodeURIComponent(s.kaide || 'klasik')}&kaideRenk=${encodeURIComponent(kr)}&yaziRenk=${encodeURIComponent(s.yaziRenk)}`, { method: 'POST' }).catch(() => {});
        });
    }
    const yrk = $('#tk-yazi-renkler');
    if (yrk) {
        yrk.addEventListener('click', (e) => {
            const b = e.target.closest('[data-yazi-renk]');
            const s = teklif && teklif.secenekler[secili];
            if (!b || !s || !s.kaidesiz || s.siparisli) return;
            s.yaziRenk = b.dataset.yaziRenk.toUpperCase();
            yaziRenkCiz(s);
            if (viewer) viewer.kaide(s.kaide || 'klasik', kaideRenkAyar(s));
            yaziKaydet(s, ($('#tk-yazi-girdi') && $('#tk-yazi-girdi').value) || s.yazi || '');
        });
    }
    const inp = $('#tk-yazi-girdi');
    if (inp) {
        inp.addEventListener('input', () => {
            const s = teklif && teklif.secenekler[secili];
            if (!s || !s.kaidesiz || s.siparisli) return;
            const y = yaziTemiz(inp.value);
            s.yazi = y;
            if (viewer) viewer.kaide(s.kaide || 'klasik', kaideRenkAyar(s));
            clearTimeout(yaziTimer);
            const not = $('#tk-yazi-not'); if (not) { not.textContent = ''; not.classList.remove('hata'); }
            yaziTimer = setTimeout(() => { yaziTimer = null; yaziKaydet(s, inp.value); }, 450);
        });
    }
}

async function sepeteEkle() {
    const p = urun(), s = teklif.secenekler[secili];
    if (!p || !s || s.siparisli || teklif.goruntuleme) return;
    if (s.kaidesiz) {
        const inp = $('#tk-yazi-girdi');
        const y = inp ? yaziTemiz(inp.value) : (s.yazi || '');
        const k = KAIDELER.includes(s.kaide) ? s.kaide : 'klasik';
        const yr = yaziRenkGecerli(s);
        const kr = (bust ? stil === 'renkli' : true) ? kaideZeminHex(s) : '';
        if (yaziTimer) { clearTimeout(yaziTimer); yaziTimer = null; }
        s.yazi = y; s.kaide = k; s.yaziRenk = yr; if (kr) s.kaideRenk = kr;
        try { await fetch(`${API}/is/${s.id}/kaide?kaide=${encodeURIComponent(k)}&yazi=${encodeURIComponent(y)}&yaziRenk=${encodeURIComponent(yr)}${kr ? `&kaideRenk=${encodeURIComponent(kr)}` : ''}`, { method: 'POST' }); } catch (e) { /* devam */ }
    }
    const cizgi = s.cizgiVar ? new URL(dosya(s, 'cizgi.jpg'), location.href).href : null;
    if (bust) {
        if (!fiyat(p, boy)) return;
        const c = (p.colors || [])[stil === 'renkli' ? 0 : renkNo] || (p.colors || [])[0] || { color1: '#EDE8DF', color2: '#EDE8DF' };
        const objs = p.objects || ['Tek Kişilik Büst', 'Çift Büst (Sevgililer)'];
        const kalem = {   // ürün 4 kalemi; boy/renkli fiyatı teklif tablosundan (sunucu attachPortre portre sunucusundaki kayıttan doğrular)
            id: Date.now(), productId: p.id, name: p.name, price: fiyat(p, boy), boy, renkli: stil === 'renkli',
            teklifTablo: { fiyat: teklif.fiyat || null, fiyatRenkli: teklif.fiyatRenkli || null },
            image: { src: cizgi || (p.images && p.images[0] && p.images[0].src) || '' },
            customText: '', font: "'AGENCYB', sans-serif", textColor: c.color1, objColor: c.color2,
            quantity: 1, textSize: 'Auto', textAlign: 'center', selectedObject: objs[s.kisi === 2 ? 1 : 0] || objs[0],
            portreJob: s.id, portreKisi: s.kisi === 2 ? 2 : 1, portreYazi: s.yazi || '', portreYaziRenk: s.yaziRenk || '', portreKaideRenk: (stil === 'renkli' ? (s.kaideRenk || '') : ''), portreCizgi: cizgi, portreKaide: s.kaide || 'klasik', teklif: teklif.anahtar
        };
        try { sessionStorage.setItem('engrare_teklif_sepet', JSON.stringify([kalem])); } catch (e) { alert('Tarayıcınız sepeti kaydedemedi (gizli sekme olabilir). Lütfen normal bir sekmede açın.'); return; }
        window.olcumOlay && window.olcumOlay('add_to_cart');
        location.href = `../payment/?teklif=${encodeURIComponent(teklif.anahtar)}`;
        return;
    }
    const kalem = {   // myScript.js addFigurToCart ile aynı biçim; yalnız bu teklif ödensin diye ayrı sepet (engrare_teklif_sepet)
        id: Date.now(), productId: p.id, name: p.name, price: fiyat(p, boy), boy, ...(teklif.fiyat ? { teklifFiyat: teklif.fiyat } : {}),
        image: { src: cizgi || (p.images && p.images[0] && p.images[0].src) || '' },
        customText: '', font: "'AGENCYB', sans-serif", textColor: '#FFFFFF', objColor: '#FFFFFF',
        quantity: 1, textSize: 'Auto', textAlign: 'center', selectedObject: 'Renkli Figür',
        portreJob: s.id, portreKisi: 1, portreYazi: s.yazi || '', portreYaziRenk: s.yaziRenk || '', portreCizgi: cizgi, portreKaide: s.kaide || 'klasik', teklif: teklif.anahtar
    };
    try { sessionStorage.setItem('engrare_teklif_sepet', JSON.stringify([kalem])); } catch (e) { alert('Tarayıcınız sepeti kaydedemedi (gizli sekme olabilir). Lütfen normal bir sekmede açın.'); return; }
    window.olcumOlay && window.olcumOlay('add_to_cart');
    location.href = `../payment/?teklif=${encodeURIComponent(teklif.anahtar)}`;
}

function yukleOzel() {
    const gorseller = Array.isArray(teklif.gorseller) ? teklif.gorseller : [];
    const modelAd = teklif.model || teklif.statikModel || '';
    const gorselUrl = (ad) => (statikTaban && Array.isArray(teklif.statikGorseller) && teklif.statikGorseller.includes(ad))
        ? new URL(`${statikTaban}/gorsel/${encodeURIComponent(ad)}`, location.href).href
        : `${API}/teklif-gorsel/${teklif.anahtar}/${encodeURIComponent(ad)}`;
    const boyaIs = (Array.isArray(teklif.secenekler) && teklif.secenekler.length) ? teklif.secenekler[0] : null;
    const modelSurum = (boyaIs && (boyaIs.modelSurum || boyaIs.boya)) || teklif.modelSurum || '';
    const modelEk = modelSurum ? `?v=${encodeURIComponent(modelSurum)}` : '';
    const modelUrl = modelAd
        ? (((statikTaban && teklif.statikModel === modelAd)
            ? new URL(`${statikTaban}/gorsel/${encodeURIComponent(modelAd)}`, location.href).href
            : `${API}/teklif-gorsel/${teklif.anahtar}/${encodeURIComponent(modelAd)}`) + modelEk)
        : '';
    const baslik = teklif.baslik || 'Özel Tasarım Ürün';
    $('#tk-icerik').classList.add('tk-ozel-mod');
    $('#tk-baslik').textContent = baslik;
    document.title = `${baslik} | Engrare`;
    if (teklif.not) { $('#tk-not').textContent = teklif.not; $('#tk-not').hidden = false; }
    // 3B figüre özgü alanları gizle (3B model varsa viewer durum ve ipucunu koru)
    const gizle = ['#tk-palet-baslik', '#tk-palet', '#tk-kaide-kutu', '#tk-yazi-kutu', '.tk-boy-baslik', '#tk-boylar', '#tk-boy-not', '#tk-renk-bilgi'];
    if (!modelUrl) gizle.push('#tk-viewer-durum', '.tk-viewer-ipucu');
    gizle.forEach((s) => { const el = $(s); if (el) el.hidden = true; });
    $('#tk-secili-ad').textContent = baslik;
    if (teklif.ozelMetin) { const yz = $('#tk-yazi'); yz.innerHTML = `Detay: <strong>${esc(teklif.ozelMetin)}</strong>`; yz.hidden = false; }
    $('#tk-fiyat').textContent = fmt(teklif.tutar);
    $('#tk-eski-fiyat').textContent = teklif.eskiFiyat ? fmt(teklif.eskiFiyat) : '';
    const kargoEl = $('.tk-kargo');
    if (kargoEl && teklif.eldenTeslim) {
        kargoEl.innerHTML = '<i class="fa-solid fa-handshake"></i> Elden teslim · İstanbul atölyemizden';
    }
    if (boyaIs) {
        secili = 0;
        if (ben) boyaKur();
    }

    // Toptan indirim kademeleri (örn. 3 / 5 / 10 adet için yüzdelik indirim)
    const kademeler = Array.isArray(teklif.toptanIndirim)
        ? teklif.toptanIndirim
            .map((k) => ({ adet: Number(k && k.adet), yuzde: Number(k && k.yuzde) }))
            .filter((k) => Number.isInteger(k.adet) && k.adet >= 2 && k.yuzde > 0 && k.yuzde <= 50)
            .sort((a, b) => a.adet - b.adet)
        : [];
    let ozelAdet = 1;
    const toptanHesapla = (adet) => {
        let yuzde = 0;
        for (const k of kademeler) {
            if (adet >= k.adet && k.yuzde > yuzde) yuzde = k.yuzde;
        }
        const birim = yuzde > 0 ? Math.round(teklif.tutar * (100 - yuzde) / 100) : teklif.tutar;
        return { birim, yuzde, toplam: birim * adet, normalToplam: teklif.tutar * adet };
    };
    const toptanCiz = () => {
        const h = toptanHesapla(ozelAdet);
        const girdi = $('#tk-adet-girdi');
        if (girdi && Number(girdi.value) !== ozelAdet) girdi.value = String(ozelAdet);
        $('#tk-fiyat').textContent = fmt(h.toplam);
        if (h.yuzde > 0) {
            $('#tk-eski-fiyat').textContent = fmt(h.normalToplam);
        } else if (teklif.eskiFiyat) {
            $('#tk-eski-fiyat').textContent = fmt(teklif.eskiFiyat * ozelAdet);
        } else {
            $('#tk-eski-fiyat').textContent = '';
        }
        document.querySelectorAll('#tk-toptan-kartlar .tk-toptan-kart').forEach((b) => {
            const ka = Number(b.dataset.adet);
            const aktif = h.yuzde > 0 && Number(b.dataset.yuzde) === h.yuzde;
            b.classList.toggle('secili', aktif);
            b.setAttribute('aria-checked', String(aktif));
        });
        const ozet = $('#tk-toptan-ozet');
        if (ozet) {
            if (h.yuzde > 0) {
                const tasarruf = h.normalToplam - h.toplam;
                ozet.classList.remove('pasif');
                ozet.textContent = `${ozelAdet} adet × ${fmt(h.birim)} · %${h.yuzde} toptan indirim (${fmt(tasarruf)} tasarruf)`;
            } else if (kademeler.length) {
                ozet.classList.add('pasif');
                const ilk = kademeler[0];
                const kalan = ilk.adet - ozelAdet;
                ozet.textContent = kalan > 0 ? `${kalan} adet daha eklerseniz %${ilk.yuzde} toptan indirim uygulanır.` : '';
            }
        }
    };
    if (kademeler.length) {
        const tkKutu = $('#tk-toptan-kutu');
        if (tkKutu) tkKutu.hidden = false;
        const kartEl = $('#tk-toptan-kartlar');
        if (kartEl) {
            kartEl.innerHTML = kademeler.map((k) => {
                const bf = Math.round(teklif.tutar * (100 - k.yuzde) / 100);
                return `<button type="button" class="tk-toptan-kart" role="radio" aria-checked="false" data-adet="${k.adet}" data-yuzde="${k.yuzde}">
                    <span class="tk-tk-adet">${k.adet}+ adet</span>
                    <span class="tk-tk-yuzde">-%${k.yuzde}</span>
                    <span class="tk-tk-birim">${fmt(bf)} / ad.</span>
                </button>`;
            }).join('');
            kartEl.addEventListener('click', (e) => {
                const b = e.target.closest('.tk-toptan-kart');
                if (!b) return;
                ozelAdet = Number(b.dataset.adet) || 1;
                toptanCiz();
            });
        }
        const setAdet = (v) => {
            const n = Math.max(1, Math.min(50, Math.round(Number(v) || 1)));
            ozelAdet = n;
            toptanCiz();
        };
        $('#tk-adet-azalt')?.addEventListener('click', () => setAdet(ozelAdet - 1));
        $('#tk-adet-artir')?.addEventListener('click', () => setAdet(ozelAdet + 1));
        $('#tk-adet-girdi')?.addEventListener('change', (e) => setAdet(e.target.value));
        toptanCiz();
    }

    $('#tk-sec').innerHTML = '<i class="fa-solid fa-lock"></i> Ödemeye geç';
    $('#tk-sec-not').textContent = teklif.dijital
        ? 'Dijital teslimat: Adres/kargo gerekmez; ödeme sayfasında yalnızca iletişim bilgilerinizi girip kartla ya da havaleyle ödersiniz. Üyelik gerekmez.'
        : 'Ödeme sayfasında teslimat/iletişim bilgilerinizi girip kartla ya da havaleyle ödersiniz. Üyelik gerekmez.';

    const ozelModGoster = async (mod) => {
        const no = ++yuklemeNo;
        const durum = $('#tk-viewer-durum');
        const ipucu = $('.tk-viewer-ipucu');
        if (viewer) { try { viewer.yoket(); } catch (e) { /* kapalı */ } viewer = null; }
        document.querySelectorAll('.tk-sec-kart').forEach((b) => {
            const aktif = b.dataset.mod === mod;
            b.classList.toggle('secili', aktif);
            b.setAttribute('aria-checked', String(aktif));
        });
        if (mod === '3d' && modelUrl) {
            if (ipucu) ipucu.hidden = false;
            if (durum) { durum.hidden = false; durum.textContent = '3B model yükleniyor…'; }
            $('#tk-viewer').innerHTML = '';
            try { vm = vm || (await viewerPromise) || await import('../portre-viewer.js?v=18'); } catch (e) {
                if (durum) durum.textContent = '3B önizleme yüklenemedi. Sayfayı yenileyin.';
                return;
            }
            if (no !== yuklemeNo) return;
            viewer = vm.goster($('#tk-viewer'), modelUrl, '#ffffff', async (err) => {
                if (no !== yuklemeNo) return;
                if (err) { if (durum) durum.textContent = '3B model yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'; return; }
                if (durum) durum.hidden = true;
                if (boyaIs) {
                    try {
                        const r = await fetch(`${API}/dosya/${boyaIs.id}/boya.bin?v=${boyaIs.boya || Date.now()}`, { cache: 'no-store' });
                        if (r.ok && no === yuklemeNo && viewer) viewer.boyaUygula(await r.arrayBuffer());
                    } catch (e) { /* boyasız göster */ }
                    if (ben && no === yuklemeNo && viewer && studyo) boyaBaslat();
                }
            }, true, null);
            return;
        }
        if (durum) durum.hidden = true;
        if (ipucu) ipucu.hidden = true;
        const idx = Number(mod) || 0;
        const url = gorselUrl(gorseller[idx] || gorseller[0]);
        $('#tk-viewer').innerHTML = `<img class="tk-ozel-img" src="${esc(url)}" alt="${esc(baslik)} - Görsel ${idx + 1}">`;
        $('#tk-viewer img').addEventListener('click', () => window.open(url, '_blank', 'noopener'));
    };

    if (modelUrl) {
        const sb = $('.tk-secenek-baslik'); if (sb) sb.hidden = true;
        $('#tk-secenekler').hidden = true;
        ozelModGoster('3d');
    } else if (gorseller.length) {
        const sb = $('.tk-secenek-baslik');
        const kartlar = gorseller.map((g, i) => `<button type="button" class="tk-sec-kart${i === 0 ? ' secili' : ''}" role="radio" aria-checked="${i === 0}" data-mod="${i}">
                <img src="${esc(gorselUrl(g))}" alt="${esc(baslik)} - Görsel ${i + 1}" loading="lazy" decoding="async">
                <span class="tk-sec-no">Görsel ${i + 1}</span>
            </button>`);
        if (kartlar.length > 1) {
            if (sb) { sb.innerHTML = `Ürün görselleri <span>(${gorseller.length})</span>`; sb.hidden = false; }
            $('#tk-secenekler').innerHTML = kartlar.join('');
            $('#tk-secenekler').hidden = false;
            $('#tk-secenekler').addEventListener('click', (e) => { const b = e.target.closest('.tk-sec-kart'); if (b) ozelModGoster(b.dataset.mod); });
        } else {
            if (sb) sb.hidden = true;
            $('#tk-secenekler').hidden = true;
        }
        ozelModGoster('0');
    } else {
        $('.tk-viewer-kutu').hidden = true;
        const sb = $('.tk-secenek-baslik'); if (sb) sb.hidden = true;
        $('#tk-secenekler').hidden = true;
    }
    $('#tk-sec').addEventListener('click', () => {
        const ilkGorsel = gorseller.length ? gorselUrl(gorseller[0]) : '';
        const h = toptanHesapla(ozelAdet);
        const kalem = {
            id: Date.now(), productId: teklif.urunId || 1, name: baslik, price: h.birim,
            image: { src: ilkGorsel }, ozelTeklif: teklif.anahtar, ozelTeklifFiyat: h.birim,
            ozelTeklifAd: baslik, ozelTeklifGorsel: ilkGorsel, ozelTeklifDijital: !!teklif.dijital,
            customText: teklif.ozelMetin || '', font: "'AGENCYB', sans-serif",
            textColor: '#FBC02D', objColor: '#222222', quantity: ozelAdet, textSize: 'Auto', textAlign: 'center',
            selectedObject: h.yuzde > 0 ? `Özel Tasarım (%${h.yuzde} toptan indirim)` : 'Özel Tasarım', teklif: teklif.anahtar
        };
        try { sessionStorage.setItem('engrare_teklif_sepet', JSON.stringify([kalem])); } catch (e) { alert('Tarayıcınız sepeti kaydedemedi (gizli sekme olabilir). Lütfen normal bir sekmede açın.'); return; }
        window.olcumOlay && window.olcumOlay('add_to_cart');
        location.href = `../payment/?teklif=${encodeURIComponent(teklif.anahtar)}`;
    });
    if (teklif.silinme) $('#tk-sure').textContent = `Bu link ${new Date(teklif.silinme).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} tarihine kadar geçerlidir.`;
    $('#tk-yukleniyor').hidden = true; $('#tk-icerik').hidden = false;
}

yukle().catch((e) => { console.error(e); hataGoster('Bizden kaynaklı bir sorun oldu. Lütfen biraz sonra tekrar deneyin.'); });
