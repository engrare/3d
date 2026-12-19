/* Yapay zekâ ile renkli 3D figür paneli (ürün 5): tarif yaz (ya da görsel yükle) -> portre sunucusuna yolla (`POST /is?urun=figur`) -> işi yokla ->
   renkli döndürülebilir 3B önizleme (portre-viewer.js, köşe renkli). Firebase'e BAĞLI DEĞİL; sunucu portre-worker/ (figur.py). Sepet kalemi portre ürünüyle aynı
   `portreJob` alanını taşır (sunucu işi doğrular: attachPortre). Sunucu kapalıysa "stokta yok" mesajı. myScript.js `figurAc/figurKapat/figurSecim` çağırır. */
import { kimlikBasligi, uyeOlGoster } from './tarayici.js?v=3';
const API = (window.PORTRE_API || 'https://edit-api.engrare.com') + '/api/portre';
const KAPALI = 'Şu an stokta yok. Stoklar yarın yenilenecek.';
const SSKEY = 'engrare_figur';
const $ = (s) => document.querySelector(s);
let st = null;   // { jobId, tarif, dosya, uretim, bitti, t0, viewer, unsub, cizgiUrl, palet }
let sayac = null;

async function api(yol, secenek, sure) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), sure || 12000);
    try {
        const r = await fetch(API + yol, { ...(secenek || {}), headers: { ...((secenek && secenek.headers) || {}), ...(await kimlikBasligi(yol, secenek)) }, signal: ac.signal });
        let d = null; try { d = await r.json(); } catch (e) { /* JSON değil */ }
        if (!r.ok || !d) { const err = new Error((d && d.hata) || KAPALI); err.durum = r.status; if (d && d.hata) err.sunucu = true; else err.kapali = true; if (d && d.uyeOl) err.uyeOl = true; throw err; }
        return d;
    } catch (e) { if (e.sunucu || e.kapali) throw e; const err = new Error(KAPALI); err.kapali = true; throw err; }
    finally { clearTimeout(t); }
}
const dosyaUrl = (id, ad, v) => `${API}/dosya/${id}/${ad}?v=${v || 0}`;
const siraMetin = (j) => {   // sunucu `onunde`: çalışan iş + kuyrukta öncekiler; ~3 dk/iş ile tahmini bekleme
    const o = typeof j.onunde === 'number' ? j.onunde : Math.max(0, (j.sira || 1) - 1);
    return o > 0 ? `Sıradasınız: ${o + 1}. sıra · önünüzde ${o} üretim var · tahmini bekleme ~${Math.max(1, Math.round(o * 3))} dk` : 'Sıra size geldi, başlıyoruz…';
};
const sureYaz = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function hata(m) { const h = $('#figur-hata'); h.textContent = m || ''; h.hidden = !m; }
function gorunum(ad) {
    $('#figur-kapali').hidden = ad !== 'kapali'; $('#figur-giris').hidden = ad !== 'giris';
    $('#figur-surec').hidden = ad !== 'surec'; $('#figur-sonuc').hidden = ad !== 'sonuc';
    window.akisDegisti && window.akisDegisti();   // ürün sayfası 3 adımlı akış (myScript.js akisGuncelle)
}
function sayacDur() { if (sayac) { clearInterval(sayac); sayac = null; } }
/* İlerleme çubuğu SÜREYE göre (portre.js ile aynı kural, 2026-11-28): geçen / ortalama süre (işin başlangıcından, sıra hariç);
   Ana model (Hunyuan3D-2.1 şekil + boya) düz kart verip ya da çalışmayıp Hunyuan mini yedeğine geçilirse (`adim: 'yedek'`, `adimBas`) o andan yedeğin ortalama kalan süresine göre; asla geri gitmez */
// Ölçüm (2026-12-05, RTX 5060 Ti 16 GB): görsel ~50 sn + Hunyuan3D-2.1 şekil ~55 sn + boya (Hunyuan3D-Paint) ~125 sn + renk/kaide ~45 sn = ~280 sn;
// Yüksek Kalite (384 + 50 adım) şekil ~35 sn uzun (tahmin ~315 sn); Hunyuan mini yedeği ~40 sn
const ORT_SN = { n: 245, y: 305 }, YEDEK_SN = 40;   // n: standart (Hunyuan3D-2.1 256 + 30 adım + Paint doku; 4-renk baskı hazırlığı admin panelinde), y: Yüksek Kalite (384 + 50 adım)
const cubukEgri = (f) => f <= 0.92 ? f : 0.99 - 0.07 * Math.exp(-(f - 0.92) / 0.25);
function cubukGuncelle(bu) {
    if (bu.durum !== 'calisiyor' || !bu.bas) return;
    const bar = $('#figur-bar-dolu'), cur = parseFloat(bar.style.width) || 0;
    const simdi = Date.now() + (bu.fark || 0), T = ORT_SN[bu.yuksek ? 'y' : 'n'], e = Math.max(0, (simdi - bu.bas) / 1000);
    let p = 100 * cubukEgri(e / T);
    if (bu.adim === 'yedek') {
        const ey = Math.max(0, ((bu.adimBas || simdi) - bu.bas) / 1000);
        if (bu.yedekP0 == null) bu.yedekP0 = Math.max(cur, 100 * cubukEgri(ey / T));
        p = bu.yedekP0 + (100 - bu.yedekP0) * cubukEgri(Math.max(0, e - ey) / YEDEK_SN);
    }
    bar.style.transition = 'width 1s linear';
    if (p > cur) bar.style.width = Math.min(99, p).toFixed(1) + '%';
}
function sayacBasla(t0) {
    sayacDur(); const bu = st; bu.t0 = t0 || Date.now();
    const tik = () => {
        if (st !== bu) return sayacDur();
        $('#figur-sure').textContent = sureYaz(Date.now() - bu.t0);
        cubukGuncelle(bu);
    };
    tik(); sayac = setInterval(tik, 1000);
}
// Standart = Hunyuan3D-2.1 octree 256 + 30 adım, Yüksek Kalite = 384 + 50 adım; ikisinde de Hunyuan3D-Paint dokusu (RTX 5060 Ti 16 GB).
// Giriş ekranında Yüksek Kalite anahtarıyla doğrudan seçilebilir; standart önizleme bitince de "Daha ayrıntılısını üret" ile aynı görsel + aynı tohumdan (`ayni=1`) üretilebilir.
const yuksekSecili = () => !!($('#figur-kalite') || {}).checked;
const sureMetin = (y) => y ? 'yaklaşık 5-5,5 dk' : 'yaklaşık 4-4,5 dk';   // ölçüm 2026-12-06 (Hunyuan3D-2.1 şekil + Paint doku; 4-renk baskı hazırlığı sipariş sonrası admin panelinde)
function sureNotYaz(y) {
    const sn = $('#figur-sure-not');
    if (sn) sn.textContent = `· ${sureMetin(!!y)} sürer`;
}
function kaliteSureYaz() {
    const el = $('#figur-kalite-sure');
    if (el) el.textContent = `Tahmini süre: ${sureMetin(yuksekSecili())}`;
}
const TARIF_MIN = 3;
/* Örnek vitrini: üretmeden önce gerçek sonucu döndürüp görmek için. Kendi denememizden (müşteri verisi değil) güncel hatla üretilmiş figürler;
   GLB'ler küçültülmüş önizlemedir (content/products/figur/ornek/, yalnız basılınca iner). Palet = o işin basılacak filament renkleri. */
const ORNEK_YOL = './content/products/figur/ornek/', ORNEK_V = 3;
const ORNEKLER = [     // { ad, baslik, tarif, palet }
    { ad: 'ejderha', baslik: 'Ejderha', tarif: 'kırmızı pelerinli küçük ejderha', palet: [{ ad: 'Kırmızı', hex: '#CC1B22' }, { ad: 'Krem', hex: '#E8C99B' }, { ad: 'Bordo', hex: '#6B1722' }, { ad: 'Siyah', hex: '#1A1B1F' }] },
    { ad: 'tavsan', baslik: 'Tavşan', tarif: 'astronot kıyafetli tavşan', palet: [{ ad: 'Beyaz', hex: '#ECEEF2' }, { ad: 'Sarı', hex: '#F2B200' }, { ad: 'Gümüş', hex: '#858F9B' }, { ad: 'Siyah', hex: '#1A1C22' }] },
    { ad: 'baykus', baslik: 'Baykuş', tarif: 'gözlüklü baykuş profesör', palet: [{ ad: 'Kahverengi', hex: '#6E4726' }, { ad: 'Naturel', hex: '#EFE5D3' }, { ad: 'Siyah', hex: '#1A1B1F' }, { ad: 'Altın', hex: '#DDA028' }] },
    { ad: 'panda', baslik: 'Panda', tarif: 'kasklı sevimli panda', palet: [{ ad: 'Beyaz', hex: '#EFEFF2' }, { ad: 'Siyah', hex: '#1A1B1F' }, { ad: 'Kahverengi', hex: '#8B5738' }, { ad: 'Gümüş', hex: '#8C95A0' }] }
];
let vitrin = null;     // { viewer, ad }: galeride 3B incelenen örnek
/* [Tarif yaz | Görsel yükle] sekmesi (2026-12-02): tek seferde tek alan görünür; Oluştur seçili sekmenin girdisini kullanır (diğeri saklanır, gönderilmez) */
let sekme = 'tarif';
function alanTemizle(el, uyariEl) {
    if (el) el.classList.remove('alan-hatali', 'alan-titret');
    if (uyariEl) { uyariEl.textContent = ''; uyariEl.hidden = true; }
}
function alanUyar(el, uyariEl, mesaj) {
    if (uyariEl) { uyariEl.textContent = mesaj; uyariEl.hidden = false; }
    if (el) {
        el.classList.add('alan-hatali');
        el.classList.remove('alan-titret');
        void el.offsetWidth;
        el.classList.add('alan-titret');
        const r = el.getBoundingClientRect();
        if (r.top < 74 || r.bottom > window.innerHeight - 20) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (/^(TEXTAREA|INPUT)$/.test(el.tagName)) el.focus({ preventScroll: true });
    }
}
function tumAlanTemizle() {
    alanTemizle($('#figur-tarif'), $('#figur-tarif-uyari'));
    alanTemizle($('#figur-drop'), $('#figur-drop-uyari'));
    alanTemizle($('#figur-kvkk-wrap'), $('#figur-kvkk-uyari'));
}
function sekmeSec(ad) {
    sekme = ad === 'gorsel' ? 'gorsel' : 'tarif';
    document.querySelectorAll('#figur-sekme [data-sekme]').forEach((b) => { const a = b.dataset.sekme === sekme; b.classList.toggle('active', a); b.setAttribute('aria-selected', a ? 'true' : 'false'); });
    $('#figur-sekme-tarif').hidden = sekme !== 'tarif'; $('#figur-sekme-gorsel').hidden = sekme !== 'gorsel';
    const kvkkAlan = $('#figur-kvkk-alan'), kvkkNot = $('#figur-kvkk-not');
    if (kvkkAlan) kvkkAlan.hidden = sekme !== 'gorsel';
    if (kvkkNot) kvkkNot.hidden = sekme === 'gorsel';
    const a1 = document.querySelector('#figur-adim .akis-adim-1'); if (a1) a1.textContent = sekme === 'gorsel' ? 'Görsel yükle' : 'Tarif yaz';
    tumAlanTemizle(); hata(''); olusturDurum();
}
function tarifBoyutla() {
    const el = $('#figur-tarif');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
}
function olusturDurum() {
    $('#figur-olustur').disabled = !!(st && st.uretim);
}
function girisTemizle() {
    $('#figur-file').value = ''; $('#figur-foto-onizleme').hidden = true; $('#figur-foto-onizleme').removeAttribute('src');
    $('#figur-drop').classList.remove('dolu'); $('#figur-drop-metin').hidden = false;
}
async function kucult(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('jpeg')), 'image/jpeg', 0.9));
}
async function dosyaSec(file) {
    hata(''); if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return hata('Lütfen bir görsel (JPEG, PNG) seçin.');
    try {
        const blob = await kucult(file);
        if (blob.size > 4 * 1024 * 1024) return hata('Görsel çok büyük. Daha küçük bir görsel deneyin.');
        st = st || {}; st.dosya = blob;
        const im = $('#figur-foto-onizleme'); im.src = URL.createObjectURL(blob); im.hidden = false;
        $('#figur-drop').classList.add('dolu'); $('#figur-drop-metin').hidden = true;
        alanTemizle($('#figur-drop'), $('#figur-drop-uyari'));
        olusturDurum();
    } catch (e) { hata('Görsel okunamadı. Başka bir görsel deneyin.'); }
}

export function figurKur() {
    $('#figur-tarif').addEventListener('input', () => { tarifBoyutla(); alanTemizle($('#figur-tarif'), $('#figur-tarif-uyari')); olusturDurum(); });
    const serit = $('#figur-ornek-serit');
    if (serit) serit.addEventListener('click', (e) => {
        const b = e.target.closest('.figur-ornek-cip'); if (!b) return;
        const inp = $('#figur-tarif');
        inp.value = b.dataset.tarif || b.textContent.trim();
        tarifBoyutla(); alanTemizle(inp, $('#figur-tarif-uyari')); olusturDurum();
        inp.focus();
    });
    $('#figur-kvkk').addEventListener('change', () => { if ($('#figur-kvkk').checked) alanTemizle($('#figur-kvkk-wrap'), $('#figur-kvkk-uyari')); olusturDurum(); });
    $('#figur-sekme').addEventListener('click', (e) => { const b = e.target.closest('[data-sekme]'); if (b) sekmeSec(b.dataset.sekme); });
    $('#figur-file').addEventListener('change', (e) => dosyaSec(e.target.files[0]));
    const drop = $('#figur-drop');
    ['dragenter', 'dragover'].forEach(o => drop.addEventListener(o, (e) => { e.preventDefault(); drop.classList.add('surukle'); }));
    ['dragleave', 'drop'].forEach(o => drop.addEventListener(o, (e) => { e.preventDefault(); drop.classList.remove('surukle'); }));
    drop.addEventListener('drop', (e) => dosyaSec(e.dataTransfer.files[0]));
    const fk = $('#figur-kalite');
    if (fk) { fk.addEventListener('change', kaliteSureYaz); kaliteSureYaz(); }
    $('#figur-olustur').addEventListener('click', () => baslat(false));
    $('#figur-yeniden').addEventListener('click', () => baslat(true));
    $('#figur-yuksek').addEventListener('click', () => baslat(true, true));
    $('#figur-yeni').addEventListener('click', () => {
        const gorselle = !!st && st.bitti && !st.tarif;   // görselle üretildiyse "Görseli değiştir": görsel sekmesi açılır
        vTemizle(); st = null; try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ } girisTemizle(); sekmeSec(gorselle ? 'gorsel' : 'tarif'); gorunum('giris'); window.figurDegisti && window.figurDegisti();
    });
    $('#figur-iptal').addEventListener('click', iptalEt);
    const ks = $('#figur-kaide-sec');
    if (ks) ks.addEventListener('click', (e) => { const b = e.target.closest('[data-kaide]'); if (b) kaideSec(b.dataset.kaide); });
    vitrinKur();
    // Üretim sunucuda sürer: sayfa arka plana atılsa, kapansa ya da yenilense durmaz (iptal yalnız "Üretimi iptal et" ile); SSKEY kalır, sayfa dönünce yoklama sürer
}

/* Örnek vitrini galeride ("3D incele" / "2D incele"): sağ üstte tek geçiş düğmesi durur.
   2D moddayken alttaki küçük resimler 2D görselleri, 3D moddayken 3D modelleri değiştirir. */
const ORNEK_GORSEL = { 2: 'ejderha', 3: 'tavsan', 4: 'baykus', 5: 'panda' };
const ornekAd = (src) => { const m = String(src || '').match(/products\/figur\/(\d+)\.webp/); return (m && ORNEK_GORSEL[m[1]]) || null; };
function aktifSlideIdx() {
    const c = $('#detail-main-carousel');
    return c && c.clientWidth ? Math.round(c.scrollLeft / c.clientWidth) : 0;
}
function ornekBulIdx(idx) {
    const c = $('#detail-main-carousel'), im = c && c.querySelectorAll('img')[idx];
    const ad = im && ornekAd(im.getAttribute('src'));
    return ORNEKLER.find(o => o.ad === ad) || ORNEKLER[0];
}
function galeriHapGuncelle() {
    const hap = $('#galeri-hap');
    if (!hap || hap.dataset.mod !== 'ornek') return;
    hap.hidden = false;
    hap.innerHTML = vitrin ? '<i class="fa-solid fa-image"></i> 2D incele' : '<i class="fa-solid fa-cube"></i> 3D incele';
    hap.setAttribute('aria-label', vitrin ? '2D görsellere geç' : '3D model incele');
}
function galeriKur() {
    const hap = $('#galeri-hap');
    if (hap) { hap.dataset.mod = 'ornek'; galeriHapGuncelle(); }
}
function vitrinKur() {
    document.addEventListener('click', (e) => {
        if ($('#figur-panel').hidden) return;
        if (e.target.closest('#galeri-hap[data-mod="ornek"]')) {
            if (vitrin) { vitrinKapat(); return; }
            const i = aktifSlideIdx();
            vitrinAc(ornekBulIdx(i), i);
        }
    });
    // 3D mod açıkken alttaki küçük resimlere basıldığında 3D modda kalıp ilgili örneğe geçer
    window.figurOrnekSec = (idx) => {
        if (!vitrin || $('#figur-panel').hidden) return false;
        vitrinAc(ornekBulIdx(idx), idx);
        return true;
    };
}
async function vitrinAc(o, slideIdx) {
    if (!o) return;
    const idx = typeof slideIdx === 'number' ? slideIdx : aktifSlideIdx();
    if (vitrin && vitrin.ad === o.ad) { vitrin.idx = idx; return; }
    vitrinKapat(true);
    const bu = vitrin = { ad: o.ad, idx, viewer: null };
    $('#detail-galeri').classList.add('ornek3d'); $('#galeri-3d').hidden = false;
    galeriHapGuncelle();
    paletCiz(o.palet, $('#figur-vitrin-palet'));
    try {
        const vm = await import('./portre-viewer.js?v=12');
        if (vitrin !== bu) return;
        bu.viewer = vm.goster($('#figur-vitrin-viewer'), `${ORNEK_YOL}${o.ad}.glb?v=${ORNEK_V}`, '#ffffff', (err) => { if (err && vitrin === bu) hata('Örnek yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'); }, true);
    } catch (e) { hata('3D önizleme bu cihazda açılamadı. Tarayıcınızı güncelleyin.'); }
}
/* gecis === true: başka örneğe geçiliyor (kutu açık kalır) */
function vitrinKapat(gecis) {
    if (vitrin && vitrin.viewer) { try { vitrin.viewer.yoket(); } catch (e) { /* kapalı */ } }
    const idx = vitrin && typeof vitrin.idx === 'number' ? vitrin.idx : 0;
    vitrin = null; const v = $('#figur-vitrin-viewer'); if (v) v.innerHTML = '';
    if (gecis === true) return;
    const g = $('#detail-galeri'); if (!g || !g.classList.contains('ornek3d')) return;
    g.classList.remove('ornek3d'); $('#galeri-3d').hidden = true;
    galeriHapGuncelle();
    requestAnimationFrame(() => window.changeMainImage && window.changeMainImage(idx));
}

function vTemizle() { if (st && st.viewer) { try { st.viewer.yoket(); } catch (e) { /* kapalı */ } st.viewer = null; } const v = $('#figur-viewer'); if (v) v.innerHTML = ''; }

async function baslat(yeniden, dahaIyi) {
    hata(''); if (st && st.uretim) return;
    const gorselle = sekme === 'gorsel', secili = st && st.dosya;
    const tarif = gorselle ? '' : ($('#figur-tarif').value || '').trim(), dosya = gorselle ? secili : null, onceki = yeniden && st ? st.jobId : undefined;
    // dahaIyi: "Daha ayrıntılısını üret": aynı figür Yüksek Kalite'de; "tekrar üret" eski işin kalitesinde kalır; ilk üretimde anahtara bakar
    const yuksek = dahaIyi ? true : yeniden && st && typeof st.yuksek === 'boolean' ? st.yuksek : yuksekSecili();
    if (!yeniden) {
        tumAlanTemizle();
        if (!gorselle) {
            if (tarif.length < TARIF_MIN) return alanUyar($('#figur-tarif'), $('#figur-tarif-uyari'), 'Önce figürünüzü kısaca tarif edin.');
        } else {
            if (!dosya) return alanUyar($('#figur-drop'), $('#figur-drop-uyari'), 'Önce bir görsel seçin.');
            if (!($('#figur-kvkk') && $('#figur-kvkk').checked)) return alanUyar($('#figur-kvkk-wrap'), $('#figur-kvkk-uyari'), 'Devam etmek için KVKK onayını işaretleyin.');
        }
    }
    const gorselMod = !!dosya || (!!onceki && st && !st.tarif);
    window.olcumOlay && window.olcumOlay('onizleme_baslat');
    vTemizle(); vitrinKapat(); if (st && st.unsub) st.unsub();
    st = { dosya: secili, tarif: onceki ? (st.tarif || '') : tarif, gorselle: gorselMod, yuksek, uretim: true, bitti: false };
    olusturDurum();
    sureNotYaz(yuksek);
    $('#figur-bar-dolu').style.width = '2%';
    $('#figur-durum').textContent = gorselMod ? 'Görseliniz işleniyor…' : 'Figürünüz tasarlanıyor…';
    const rep = $('#figur-replik');
    if (rep) rep.textContent = gorselMod ? 'Yapay zekâ görselinizi işliyor, sonra renkli 3D modele çeviriyor.' : 'Yapay zekâ figürünüzü tasarlıyor, sonra renkli 3D modele çeviriyor.';
    const ib = $('#figur-iptal'); ib.disabled = false; ib.textContent = 'Üretimi iptal et';
    gorunum('surec'); sayacBasla(); window.figurDegisti && window.figurDegisti();
    try {
        const yk = yuksek ? 1 : 0;
        const r = onceki ? await api(`/is?urun=figur&yuksek=${yk}&kaynak=${onceki}${dahaIyi ? '&ayni=1' : ''}`, { method: 'POST' })
            : dosya ? await api(`/is?urun=figur&yuksek=${yk}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: dosya }, 90000)
            : await api(`/is?urun=figur&yuksek=${yk}&tarif=${encodeURIComponent(tarif)}`, { method: 'POST' });
        st.jobId = r.id;
        if (st.iptalIstendi) return iptalEt();
        try { sessionStorage.setItem(SSKEY, JSON.stringify({ jobId: st.jobId, yuksek })); } catch (e) { /* özel mod */ }
        izle(st.jobId);
    } catch (e) {
        sayacDur(); st.uretim = false; window.figurDegisti && window.figurDegisti();
        if (e.kapali) { gorunum('kapali'); return; }
        gorunum('giris'); tarifBoyutla(); olusturDurum(); hata(e.message || 'Yükleme başarısız. Tekrar deneyin.'); uyeOlGoster($('#figur-hata'), e);
    }
}

async function iptalEt() {
    const bu = st; if (!bu || bu.bitti) return;
    const btn = $('#figur-iptal'); btn.disabled = true; btn.textContent = 'İptal ediliyor…'; bu.iptalEdiliyor = true;
    if (!bu.jobId) { bu.iptalIstendi = true; return; }
    let r = null;
    try { r = await api(`/is/${bu.jobId}/iptal`, { method: 'POST' }, 15000); }
    catch (e) { if (st !== bu) return; bu.iptalEdiliyor = false; btn.disabled = false; btn.textContent = 'Üretimi iptal et'; return hata(e.kapali ? KAPALI : e.message); }
    if (st !== bu) return;
    if (!r.iptal) { bu.iptalEdiliyor = false; btn.disabled = false; btn.textContent = 'Üretimi iptal et'; return; }
    if (bu.unsub) bu.unsub(); sayacDur(); bu.uretim = false;
    try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
    st = { dosya: bu.dosya }; gorunum('giris'); olusturDurum(); window.figurDegisti && window.figurDegisti();
}

/* İşi sunucudan yoklar (1,5-3 sn). Ağ/sunucu hatası iş bırakma sebebi DEĞİLDİR: iş sunucuda sürer; sekme arka plandayken tarayıcı zamanlayıcıyı/ağı dondurabilir ya da
   telefon uyuyunca ağ geç gelir. Bu yüzden hatada yumuşak "bağlantı yeniden kuruluyor" mesajı + artan aralıkla sınırsız yeniden deneme yapılır, iş kaydı silinmez;
   sekme tekrar görünür olunca / ağ gelince hemen yoklanır. Yalnızca iş art arda 3 kez 404 (silinmiş) ya da sunucu işi "hata" derse üretim sonlanır. */
function izle(jobId) {
    const mevcut = st; let ilk = false, ardarda = 0, yok = 0, ilkHata = 0, zaman = null, dur = false, surerken = false;
    const uyan = () => { if (document.visibilityState === 'visible' && !dur && st === mevcut && !surerken) { clearTimeout(zaman); ardarda = 0; tur(); } };
    const olay = [[document, 'visibilitychange'], [window, 'online'], [window, 'pageshow'], [window, 'focus']];
    olay.forEach(([o, a]) => o.addEventListener(a, uyan));
    st.unsub = () => { dur = true; clearTimeout(zaman); olay.forEach(([o, a]) => o.removeEventListener(a, uyan)); };
    const hatali = (m) => {
        if (st !== mevcut || mevcut.iptalEdiliyor) return;
        st.unsub(); st.unsub = null; sayacDur(); st.uretim = false; try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
        window.figurDegisti && window.figurDegisti();
        gorunum('giris'); tarifBoyutla(); olusturDurum(); hata(m);
    };
    const tur = async () => {
        if (dur || st !== mevcut || surerken) return;
        surerken = true;
        let j;
        try { j = await api(`/is/${jobId}`, {}, 10000); ardarda = 0; yok = 0; ilkHata = 0; }
        catch (e) {
            surerken = false;
            if (dur || st !== mevcut) return;
            if (e.durum === 404) { if (++yok >= 3) return hatali('Önceki figürünüz bulunamadı (süresi dolmuş olabilir). Yeniden oluşturun.'); zaman = setTimeout(tur, 1500); return; }
            yok = 0; ardarda++; ilkHata = ilkHata || Date.now();
            if (ardarda >= 2) $('#figur-durum').textContent = Date.now() - ilkHata > 60000 ? 'Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin; yeniden deneniyoruz, üretiminiz kaybolmaz…' : 'Bağlantı yeniden kuruluyor…';
            zaman = setTimeout(tur, Math.min(10000, 1500 + ardarda * 1500)); return;
        }
        surerken = false;
        if (dur || st !== mevcut) return;
        if (!ilk) { ilk = true; const fark = j.simdi ? j.simdi - Date.now() : 0; st.fark = fark; if (st.geriYuklendi && j.olusturma) sayacBasla(j.olusturma - fark); }
        st.durum = j.durum; st.adim = j.adim; st.bas = j.baslangic || null; st.adimBas = j.adimBas || null;
        if (typeof j.yuksek === 'boolean' && st.yuksek !== j.yuksek) { st.yuksek = j.yuksek; sureNotYaz(st.yuksek); }
        if (j.tarif && !st.tarif) st.tarif = j.tarif;
        if (j.durum === 'sirada') { $('#figur-durum').textContent = siraMetin(j); $('#figur-bar-dolu').style.width = '2%'; }
        else if (j.durum === 'calisiyor') {
            $('#figur-durum').textContent = j.adim === 'model' || j.adim === 'yedek' || j.adim === 'cizgi_hazir' ? 'Renkli 3D modele dönüştürülüyor…' : (st.gorselle ? 'Görseliniz işleniyor…' : 'Figürünüz tasarlanıyor…');
            cubukGuncelle(st);
        } else if (j.durum === 'hata') return hatali(j.hata || 'Figür oluşturulamadı. Tekrar deneyin.');
        else if (j.durum === 'bitti' && j.modelVar) { st.unsub(); st.unsub = null; return bitti(j); }
        zaman = setTimeout(tur, j.durum === 'sirada' ? 3000 : 1500);
    };
    tur();
}

const KAIDELER = ['klasik', 'kare', 'antik', 'kristal'];
function paletKoyuAcik(palet) {
    let koyu = '#2b2d30', acik = '#f4f4f4', minL = Infinity, maxL = -Infinity;
    for (const r of palet || []) {
        if (!/^#[0-9a-fA-F]{6}$/.test(r.hex || '')) continue;
        const R = parseInt(r.hex.slice(1, 3), 16), G = parseInt(r.hex.slice(3, 5), 16), B = parseInt(r.hex.slice(5, 7), 16);
        const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        if (L < minL) { minL = L; koyu = r.hex; }
        if (L > maxL) { maxL = L; acik = r.hex; }
    }
    return { koyu, acik };
}
function kaideButonYaz(tip) {
    const k = $('#figur-kaide-kutu'); if (!k) return;
    k.hidden = !(st && st.kaidesiz);
    const sec = KAIDELER.includes(tip) ? tip : 'klasik';
    document.querySelectorAll('#figur-kaide-sec [data-kaide]').forEach((b) => {
        const a = b.dataset.kaide === sec; b.classList.toggle('active', a); b.setAttribute('aria-checked', a ? 'true' : 'false');
    });
}
async function kaideSec(tip) {
    const bu = st; if (!bu || !bu.kaidesiz || !bu.jobId || !KAIDELER.includes(tip)) return;
    if (tip === (bu.kaide || 'klasik')) return;
    const eski = bu.kaide || 'klasik', { koyu, acik } = paletKoyuAcik(bu.palet);
    bu.kaide = tip; kaideButonYaz(tip); hata('');
    if (bu.viewer) bu.viewer.kaide(tip, { kaideRenk: koyu, yazi: bu.yazi || '', yaziRenk: acik });
    window.figurDegisti && window.figurDegisti();
    try {
        await api(`/is/${bu.jobId}/kaide?kaide=${encodeURIComponent(tip)}`, { method: 'POST' }, 15000);
    } catch (e) {
        if (st !== bu) return;
        bu.kaide = eski; kaideButonYaz(eski);
        if (bu.viewer) bu.viewer.kaide(eski, { kaideRenk: koyu, yazi: bu.yazi || '', yaziRenk: acik });
        hata(e.sunucu ? e.message : 'Kaide seçimi kaydedilemedi. Lütfen tekrar deneyin.');
    }
}
async function bitti(j) {
    const bu = st; sayacDur();
    bu.uretim = false; bu.bitti = true; bu.yuksek = !!j.yuksek; bu.jobSurum = j.modelSurum; bu.palet = j.palet || []; bu.sureMs = (j.bitis && j.olusturma) ? j.bitis - j.olusturma : Date.now() - bu.t0;
    bu.kaidesiz = !!j.kaidesiz; bu.kaide = KAIDELER.includes(j.kaide) ? j.kaide : 'klasik'; bu.yazi = j.yazi || '';
    bu.cizgiUrl = j.cizgiVar ? dosyaUrl(j.id, 'cizgi.jpg', j.cizgiSurum) : null; bu.goruldu = !$('#figur-panel').hidden; bu.jobId = j.id;
    $('#figur-bar-dolu').style.width = '100%';
    // Süre yazısı kaldırıldı (2026-12-01: değer katmıyor, yavaşlık algısı yaratıyordu); yalnız tarif hatırlatılır
    $('#figur-bitti-sure').textContent = bu.tarif ? `“${bu.tarif}”` : '';
    // Düğmeler girdinin türünü söyler: tarifle mi görselle mi üretildi
    $('#figur-yeniden span').textContent = bu.tarif ? 'Aynı tarifle tekrar üret' : 'Aynı görselle tekrar üret';
    $('#figur-yeni span').textContent = bu.tarif ? 'Tarifi değiştir' : 'Görseli değiştir';
    paletCiz(bu.palet);
    kaideButonYaz(bu.kaide);
    // Yüksek Kalite yalnız standart önizlemede önerilir (önizleme zaten Yüksek Kalite ise gizli)
    $('#figur-yuksek').hidden = bu.yuksek; $('#figur-yuksek-sure').textContent = `Yüksek Kalite · ${sureMetin(true)}`;
    gorunum('sonuc'); viewerAc();
    window.figurDegisti && window.figurDegisti();
}
function paletCiz(p, k = $('#figur-palet')) {
    if (!k) return;
    k.innerHTML = '';
    for (const r of p || []) { if (!/^#[0-9a-fA-F]{6}$/.test(r.hex)) continue; const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = r.hex; s.appendChild(i); s.appendChild(document.createTextNode(String(r.ad || '').replace(/^≈ /, ''))); k.appendChild(s); }
    k.hidden = !k.childElementCount;
}
async function viewerAc() {
    const bu = st; if (!bu || !bu.bitti || $('#figur-panel').hidden || bu.viewer) return;
    try {
        const vm = await import('./portre-viewer.js?v=12');
        if (st !== bu || bu.viewer) return;
        $('#figur-viewer').innerHTML = '';
        const { koyu, acik } = paletKoyuAcik(bu.palet);
        const kAyar = bu.kaidesiz ? { kaide: bu.kaide || 'klasik', tur: 'figur', kaideRenk: koyu, yazi: bu.yazi || '', yaziRenk: acik } : null;
        bu.viewer = vm.goster($('#figur-viewer'), dosyaUrl(bu.jobId, 'model.glb', bu.jobSurum), '#ffffff', (err) => {
            if (!err) return hata('');
            if (!bu.yenidenDenendi && st === bu) { bu.yenidenDenendi = true; vTemizle(); setTimeout(viewerAc, 1500); return; }   // geçici ağ kesintisi: bir kez daha dene
            hata('3D önizleme yüklenemedi. Sayfayı yenilerseniz figürünüz yeniden açılır.');
        }, true, kAyar);
    } catch (e) { hata('3D önizleme bu cihazda açılamadı. Tarayıcınızı güncelleyin.'); }
}

export async function figurAc() {
    $('#figur-panel').hidden = false;
    galeriKur();
    if (st && st.bitti) { st.goruldu = true; viewerAc(); return; }
    if (st) return;
    try { await api('/saglik', {}, 7000); } catch (e) { if (!st) gorunum('kapali'); return; }
    if (st) return;
    gorunum('giris'); tarifBoyutla(); olusturDurum();
    let kayit = null; try { kayit = JSON.parse(sessionStorage.getItem(SSKEY) || 'null'); } catch (e) { /* bozuk */ }
    if (kayit && kayit.jobId) {
        st = { jobId: kayit.jobId, yuksek: !!kayit.yuksek, uretim: true, geriYuklendi: true };
        sureNotYaz(st.yuksek);
        gorunum('surec'); $('#figur-durum').textContent = 'Önceki figürünüz yükleniyor…'; sayacBasla(); izle(kayit.jobId);
    }
}
/* Geçmişten bir figürü aç: kayıt yazılır, ürün sayfası açılınca figurAc işi sunucudan geri getirir. Üretim sürüyorsa false */
export function figurIsYukle(id) {
    if (st && st.uretim) return false;
    if (st) { if (st.unsub) st.unsub(); sayacDur(); vTemizle(); st = null; }
    try { sessionStorage.setItem(SSKEY, JSON.stringify({ jobId: id })); } catch (e) { /* özel mod */ }
    return true;
}
/* Geçmişten silinen iş şu an ekrandaysa ekranı sıfırla */
export function figurIsSilindi(id) {
    if (!st || st.jobId !== id || st.uretim) return;
    vTemizle(); st = null; try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
    girisTemizle(); gorunum('giris'); olusturDurum();
}
/* Uzun süre arka planda kalan sekmede tarayıcı WebGL bağlamını bırakmış olabilir (özellikle telefon): görünür olunca önizleme yeniden kurulur (model önbellekten gelir) */
let gizliT = 0;
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { gizliT = Date.now(); return; }
    if (gizliT && Date.now() - gizliT > 30000 && st && st.bitti && st.viewer && !$('#figur-panel').hidden) { vTemizle(); viewerAc(); }
    gizliT = 0;
});
export function figurKapat() {
    const p = $('#figur-panel'); if (p) p.hidden = true;
    vitrinKapat();
    if (st && st.viewer) { vTemizle(); }   // WebGL bağlamı boşa tutulmasın; dönülünce figurAc yeniden açar
    if (st && st.jobId && (st.uretim || st.bitti)) return;   // üretim sürüyorsa yoklama sürer
    if (st && st.unsub) st.unsub(); sayacDur(); st = null;
}
export const figurSecim = () => (st && st.bitti ? { jobId: st.jobId, cizgiUrl: st.cizgiUrl, tarif: st.tarif || '', kaide: st.kaidesiz ? (st.kaide || 'klasik') : '' } : null);
export const figurBekliyor = () => !!st && !st.bitti && !!st.jobId;
/* Ürün sayfası akış adımı (myScript.js akisGuncelle): 1 tarif/görsel, 2 üretim sürüyor, 3 önizleme hazır (sepete eklenebilir) */
export const figurAdim = () => (st && st.bitti ? 3 : st && st.uretim ? 2 : 1);
