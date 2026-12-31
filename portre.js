/* Fotoğraftan 3B büst paneli (ürün 4): fotoğraf seç -> tarayıcıda küçült -> portre sunucusuna yolla -> işi yokla ->
   çizgi film + döndürülebilir 3B önizleme (portre-viewer.js, tembel yüklenir). Firebase'e BAĞLI DEĞİL: her şey GPU sunucusunda
   (edit-api.engrare.com/api/portre/*, kaynak portre-worker/sunucu.py). Sunucu kapalıysa panel "bizden kaynaklı bir sorun" der.
   myScript.js `portreKur` ile yalnızca renk köprüsünü verir. Sepet/sipariş doğrulaması: functions/index.js (attachPortre). */
import { kimlikBasligi, uyeOlGoster } from './tarayici.js?v=3';
const API = (window.PORTRE_API || 'https://edit-api.engrare.com') + '/api/portre';
const KAPALI_MESAJ = 'Şu an stokta yok. Stoklar yarın yenilenecek.';
let K = null;                       // köprü: { renk }
let st = null;                      // { jobId, kisi, dosya (Blob), onceki, bitti, cizgiUrl, modelUrl, unsub, viewer, fark }
const $ = (s) => document.querySelector(s);
const SSKEY = 'engrare_portre';
const MODLAR = ['hizli', 'dengeli', 'kalite'];   // sunucu portre-worker/sunucu.py MODLAR ile aynı; kaydırıcı 1-3
const MOD_BILGI = {
    hizli: { ad: 'Hızlı', sure: 'yaklaşık 30-40 sn', not: 'Fotoğrafınızdan doğrudan 3D büst. En hızlısı; yüz ayrıntıları en sade olanıdır.' },
    dengeli: { ad: 'Dengeli', sure: 'yaklaşık 1 dk', not: 'Çizgi film karakterine çevrilip 3D büst yapılır; fotoğrafınıza uygunluğu otomatik denetlenir.' },
    kalite: { ad: 'En kaliteli', sure: 'yaklaşık 4-6 dk', not: 'Yeni nesil yapay zekayla en ayrıntılı yüz.' }
};

const ADIM_METIN = {
    kadraj: 'Fotoğrafınız hazırlanıyor…',
    cizgi: 'Büstünüz tasarlanıyor…',
    cizgi_hazir: 'Büstünüz 3D modele dönüştürülüyor…',
    model: 'Büstünüz 3D modele dönüştürülüyor…',
    yedek: 'Büstünüz 3D modele dönüştürülüyor…'
};
/* İlerleme çubuğu SÜREYE göre ilerler (2026-11-28; eskiden aşama yüzdesine göreydi: 3B aşaması başlayınca %65'e sıçrayıp sonra çok yavaşlıyordu):
   çubuk = geçen / ortalama süre. Ortalamalar işin başlangıcından bitişine (sıra beklemesi hariç), gerçek üretimlerle ölçüldü (2026-11-28).
   Ana model (Hunyuan3D-2.1) tutarlı büst üretemez ya da çalışamazsa sunucu `adim: 'yedek'` + `adimBas` bildirir: çubuk o andaki yerinden Hunyuan mini'nin ortalama
   kalan süresine göre yeniden ölçeklenir (kısa sürüyorsa hızlanır). Çubuk asla geri gitmez; ortalama aşılırsa %99'a yavaşça yaklaşır. */
// Ölçüm (2026-12-05, RTX 5060 Ti 16 GB, Hunyuan3D-2.1; kadraj ~20 sn dahil): standart (octree 256 + 30 adım) tek ~90 sn, çift ~95 sn;
// Yüksek Kalite (384 + 50 adım) şekil ~35 sn uzun (tahmin tek ~125, çift ~130 sn); Hunyuan mini yedeği ~28 sn
const ORT_SN = { kalite: { 1: { n: 90, y: 125 }, 2: { n: 95, y: 130 } }, hizli: 35, dengeli: 55 };   // n: standart (Hunyuan3D-2.1 256 + 30 adım), y: Yüksek Kalite (384 + 50 adım)
const YEDEK_SN = 28;   // Hunyuan mini yedeği: geçişten bitişe ortalama (sn)
const ortSure = (bu) => { const o = ORT_SN[bu.mod] || ORT_SN.kalite; return typeof o === 'number' ? o : o[bu.kisi === 2 ? 2 : 1][bu.yuksek ? 'y' : 'n']; };
const cubukEgri = (f) => f <= 0.92 ? f : 0.99 - 0.07 * Math.exp(-(f - 0.92) / 0.25);   // 0,92'ye kadar doğrusal, sonra %99'a yavaş yaklaşır
function cubukYuzde(bu) {
    if (bu.durum !== 'calisiyor' || !bu.bas) return null;
    const simdi = Date.now() + (bu.fark || 0), T = ortSure(bu), e = Math.max(0, (simdi - bu.bas) / 1000);
    if (bu.adim !== 'yedek') return 100 * cubukEgri(e / T);
    const ey = Math.max(0, ((bu.adimBas || simdi) - bu.bas) / 1000);
    if (bu.yedekP0 == null) bu.yedekP0 = Math.max(parseFloat($('#portre-bar-dolu').style.width) || 0, 100 * cubukEgri(ey / T));
    return bu.yedekP0 + (100 - bu.yedekP0) * cubukEgri(Math.max(0, e - ey) / YEDEK_SN);
}
/* Sunucu çağrısı. Ağ/sunucu hatası ya da Cloudflare hata sayfası (JSON değil) -> e.kapali; sunucunun kendi mesajı ({hata}) -> e.sunucu */
async function api(yol, secenek, sure) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), sure || 12000);
    try {
        const r = await fetch(API + yol, { ...(secenek || {}), headers: { ...((secenek && secenek.headers) || {}), ...(await kimlikBasligi(yol, secenek)) }, signal: ac.signal });
        let d = null;
        try { d = await r.json(); } catch (e) { /* JSON değil */ }
        if (!r.ok || !d) {
            const err = new Error((d && d.hata) || KAPALI_MESAJ); err.durum = r.status;
            if (d && d.hata) err.sunucu = true; else err.kapali = true;
            if (d && d.uyeOl) err.uyeOl = true;   // günlük misafir hakkı doldu: üyelik çağrısı gösterilir
            throw err;
        }
        return d;
    } catch (e) {
        if (e.sunucu || e.kapali) throw e;
        const err = new Error(KAPALI_MESAJ); err.kapali = true; throw err;
    } finally { clearTimeout(t); }
}
const dosyaUrl = (id, ad, surum) => `${API}/dosya/${id}/${ad}?v=${surum || 0}`;
/* 3B görüntüleyici (~170 KB sıkıştırılmış) tek söz: büst sayfası açılınca boşta, üretim başlayınca hemen indirilir; eskiden üretim BİTİNCE
   indiriliyordu, hazır büst modül + GLB sırayla indikten sonra açılıyordu (2026-11-29). */
let vmSoz = null;
const vmYukle = () => vmSoz || (vmSoz = import('./portre-viewer.js?v=11').catch((e) => { vmSoz = null; throw e; }));
const vmOnYukle = () => { const f = () => vmYukle().catch(() => {}); if (window.requestIdleCallback) requestIdleCallback(f, { timeout: 3000 }); else setTimeout(f, 800); };

/* Sıra bilgisi: sunucu `onunde` (çalışan iş + kuyrukta öncekiler) verir; ~2,5 dk/iş ile tahmini bekleme */
const siraMetin = (j) => {
    const o = typeof j.onunde === 'number' ? j.onunde : Math.max(0, (j.sira || 1) - 1);
    return o > 0 ? `Sıradasınız: ${o + 1}. sıra · önünüzde ${o} üretim var · tahmini bekleme ~${Math.max(1, Math.round(o * 2.5))} dk` : 'Sıra size geldi, başlıyoruz…';
};
const sureYaz = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let sayac = null;
function sayacBasla(t0) {
    sayacDur();
    st.t0 = t0 || Date.now();
    const bu = st;
    const tik = () => {
        if (st !== bu) return sayacDur();
        $('#portre-sure').textContent = sureYaz(Date.now() - bu.t0);
        cubukGuncelle(bu);
        replikGuncelle(bu);
    };
    tik(); sayac = setInterval(tik, 1000);
}
function sayacDur() { if (sayac) { clearInterval(sayac); sayac = null; } }
function cubukGuncelle(bu) {
    const bar = $('#portre-bar-dolu'), cur = parseFloat(bar.style.width) || 0, p = cubukYuzde(bu);
    bar.style.transition = 'width 1s linear';   // saniyelik adımlar arası akıcı (CSS'teki .6s ease her saniye durup kalkıyordu)
    if (p != null && p > cur) bar.style.width = Math.min(99, p).toFixed(1) + '%';   // asla geri gitmez
}

/* Bekleme replikleri (portre-replik.js, sabit kütüphane): aşama ilerleme çubuğuyla ilerler, ~9 sn'de bir, aşamaya uygun rastgele bir replik */
let replikSoz = null;
const REPLIK_ARALIK = 9000;
function replikGuncelle(bu) {
    const kutu = $('#portre-replik'); if (!kutu) return;
    if (!replikSoz) { replikSoz = import('./portre-replik.js?v=2').catch(() => null); return; }
    replikSoz.then((m) => {
        if (!m || st !== bu || bu.bitti) return;
        const sira = !bu.jobId || bu.durum === 'sirada';
        const simdi = Date.now();
        // aşama çubukla (süreye göre) ilerler; çubuk ~bittiyse (ortalama süre aşıldı) son söz gecikme replikleri
        const cub = parseFloat($('#portre-bar-dolu').style.width) || 0;
        const yuzde = cub >= 96 ? 100 : Math.min(94, cub);
        const asama = sira ? 'sira' : m.asamaBul(yuzde);
        if (simdi - (bu.replikT || 0) < REPLIK_ARALIK) return;   // uzun aralık: söz okunabilsin, ekran kıpır kıpır olmasın
        const metin = m.sec(asama, bu.kisi === 2, bu.replikGosterilen || (bu.replikGosterilen = {}));
        bu.replikAsama = asama; bu.replikT = simdi;
        if (!metin) return;
        kutu.classList.remove('goster');
        setTimeout(() => { if (st === bu) { kutu.textContent = metin; kutu.classList.add('goster'); } }, 450);
    });
}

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
    }
}
function tumAlanTemizle() {
    alanTemizle($('#portre-drop'), $('#portre-drop-uyari'));
    alanTemizle($('#portre-kvkk-wrap'), $('#portre-kvkk-uyari'));
}

export function portreKur(kopru) {
    K = kopru;
    $('#portre-file').addEventListener('change', (e) => dosyaSec(e.target.files[0]));
    const pkvkk = $('#portre-kvkk');
    if (pkvkk) pkvkk.addEventListener('change', () => { if (pkvkk.checked) alanTemizle($('#portre-kvkk-wrap'), $('#portre-kvkk-uyari')); });
    const drop = $('#portre-drop');
    ['dragenter', 'dragover'].forEach(o => drop.addEventListener(o, (e) => { e.preventDefault(); drop.classList.add('surukle'); }));
    ['dragleave', 'drop'].forEach(o => drop.addEventListener(o, (e) => { e.preventDefault(); drop.classList.remove('surukle'); }));
    drop.addEventListener('drop', (e) => dosyaSec(e.dataTransfer.files[0]));
    $('#portre-kisi').addEventListener('click', (e) => {
        const b = e.target.closest('[data-kisi]'); if (!b) return;
        document.querySelectorAll('#portre-kisi [data-kisi]').forEach(x => x.classList.toggle('active', x === b));
        if (st && st.bitti) bitenTemizle();   // kişi sayısı değişti: eski sonuç geçersiz, yeniden oluşturulmalı
    });
    const pk = $('#portre-kalite');
    if (pk) { pk.addEventListener('change', kaliteSureYaz); kaliteSureYaz(); }
    modYaz('kalite');
    $('#portre-olustur').addEventListener('click', () => baslat(false));
    $('#portre-yeniden').addEventListener('click', () => baslat(true));
    $('#portre-yuksek').addEventListener('click', () => baslat(true, undefined, true));
    $('#portre-iptal').addEventListener('click', iptalEt);
    // Kaide yazısı her tuşta uygulanır (2026-11-29, "Uygula" düğmesi kaldırıldı): önizleme tarayıcıda anında çizilir, sunucuya kısa bekleyişle kaydedilir.
    // Eskiden düğmeye basılmadan sepete eklenen büstün yazısı siparişe girmiyordu (sepet sunucuya kaydedilmiş yazıyı alır).
    $('#portre-yazi').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    $('#portre-yazi').addEventListener('input', () => {
        if (!st || !st.bitti) return;
        if (st.kaidesiz && st.gor) { const y = yaziDeger(); Object.values(st.gor).forEach(g => g.viewer.kaide(st.kaide || 'klasik', { yazi: y })); }
        yaziZamanla();
    });
    $('#portre-yazi').addEventListener('blur', () => { if (st && st.bitti) yaziUygula(); });
    const ks = $('#portre-kaide-sec');
    if (ks) ks.addEventListener('click', (e) => { const b = e.target.closest('[data-kaide]'); if (b) kaideSec(b.dataset.kaide); });
    $('#portre-kisi-duzelt-sonuc').addEventListener('click', () => kisiDuzelt());
    $('#portre-yeni-foto').addEventListener('click', () => { sifirla(); gorunum('giris'); });
    // Üretim sunucuda sürer: sayfa arka plana atılsa, kapansa ya da yenilense durmaz (iptal yalnız "Üretimi iptal et" ile); SSKEY kalır, sayfa dönünce yoklama sürer
    document.addEventListener('click', (e) => {
        if (e.target.closest('.diagonal-color-btn')) setTimeout(() => st && st.gor && Object.values(st.gor).forEach(g => g.viewer.renk(K.renk())), 0);
    });
}

const modSecili = () => 'kalite';   // kademe seçimi kaldırıldı (2026-11-07): herkes en kaliteli kademede üretir
// standart = Hunyuan3D-2.1 octree 256 + 30 adım, Yüksek Kalite = 384 + 50 adım (RTX 5060 Ti 16 GB; 2026-12-05'e dek TRELLIS.2).
// Giriş ekranında Yüksek Kalite anahtarıyla doğrudan seçilebilir; standart önizleme bitince de "Daha ayrıntılısını üret" ile aynı fotoğraf + aynı tohumdan (`ayni=1`) üretilebilir.
const yuksekSecili = () => !!($('#portre-kalite') || {}).checked;
function sureTahminMetin(kisi, yuksek) {
    // ölçüm 2026-12-05 (Hunyuan3D-2.1): standart tek ~90 sn, çift ~95 sn; Yüksek Kalite ~125-130 sn (tahmin)
    if (yuksek) return 'yaklaşık 2-2,5 dk';
    return 'yaklaşık 1,5 dk';
}
function kaliteSureYaz() {
    const el = $('#portre-kalite-sure');
    const k = st && st.kisi === 2 ? 2 : kisiSecili();
    if (el) el.textContent = `Tahmini süre: ${sureTahminMetin(k, yuksekSecili())}`;
}
function modYaz(mod) {
    const sn = $('#portre-sure-not');
    const y = st && typeof st.yuksek === 'boolean' ? st.yuksek : yuksekSecili();
    const k = st && st.kisi === 2 ? 2 : 1;
    if (sn) sn.textContent = mod === 'kalite' ? `· ${sureTahminMetin(k, y)} sürer` : `· ${MOD_BILGI[mod].sure} sürer`;
}
/* Kişi sayısı: durum + (gizli) seçici + sepet için tek doğru değer */
function kisiYaz(kisi) {
    if (st) st.kisi = kisi;
    document.querySelectorAll('#portre-kisi [data-kisi]').forEach(x => x.classList.toggle('active', Number(x.dataset.kisi) === kisi));
    if (st && st.uretim) modYaz(st.mod || 'kalite');
    kaliteSureYaz();
}
const kisiSecili = () => Number((document.querySelector('#portre-kisi .active') || {}).dataset?.kisi) === 2 ? 2 : 1;
const KISI_AD = { 1: 'tek kişilik büst', 2: 'çift büst' };
/* Fotoğrafın altındaki not: algılanan kişi sayısı + "yanlışsa tıklayın" (bağlantıya basınca özel pencere açılır) */
function kisiNotYaz(durum) {
    const n = $('#portre-kisi-not'); if (!n) return;
    n.hidden = durum === 'yok' || (durum !== 'bekle' && (!st || !st.kisi));
    n.classList.toggle('dogru', durum === 'algi' || durum === 'secim');
    if (durum === 'bekle') { n.textContent = 'Fotoğraftaki kişi sayısı anlaşılıyor…'; return; }
    if (durum === 'yok' || !st || !st.kisi) { n.textContent = ''; return; }
    const k = st.kisi, ad = KISI_AD[k];
    n.innerHTML = '';
    const metin = durum === 'secim' ? `Kişi sayısı olarak <b>${k === 2 ? 'iki kişi' : 'tek kişi'}</b> seçtiniz: ${ad}.`
        : durum === 'yuzyok' ? `Fotoğrafta yüz seçemedik; <b>${ad}</b> yapacağız.`
        : `Fotoğrafta <b>${k === 2 ? 'iki kişi' : 'tek kişi'}</b> algıladık: ${ad}.`;
    n.insertAdjacentHTML('beforeend', metin + ' ');
    const b = document.createElement('button'); b.type = 'button'; b.className = 'portre-link';
    b.textContent = durum === 'secim' ? 'Değiştirmek için tıklayın' : 'Yanlışsa tıklayın';
    b.addEventListener('click', () => kisiDuzelt());
    n.appendChild(b);
}
/* Site tasarımına uygun pencere: tek mi çift mi. Seçilen değer döner (vazgeçilirse null). Seçimden sonra müşterinin sözüne güvenilir (sunucu `kesin=1`) */
function kisiSor(mevcut) {
    return new Promise((coz) => {
        const m = document.createElement('div');
        m.className = 'modal-overlay confirm-dialog'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Fotoğraftaki kişi sayısı');
        m.innerHTML = `<div class="modal-content confirm-box portre-kisi-sor">
            <h3>Fotoğrafta kaç kişi var?</h3>
            <p>Doğru seçerseniz büstünüz fotoğrafınıza uygun yapılır. Seçtiğinize göre devam ederiz.</p>
            <div class="portre-kisi-secenek">
                <button type="button" data-k="1" class="${mevcut === 1 ? 'secili' : ''}"><i class="fa-solid fa-user"></i>Tek kişi<small>Tek kişilik büst</small></button>
                <button type="button" data-k="2" class="${mevcut === 2 ? 'secili' : ''}"><i class="fa-solid fa-user-group"></i>İki kişi<small>Çift (sevgililer) büst</small></button>
            </div>
            <div class="confirm-actions"><button type="button" class="btn-sm" data-iptal>Vazgeç</button></div>
        </div>`;
        document.body.appendChild(m);
        const bitir = (v) => { document.removeEventListener('keydown', tus); m.classList.remove('open'); setTimeout(() => m.remove(), 300); coz(v); };
        const tus = (e) => { if (e.key === 'Escape') bitir(null); };
        m.addEventListener('click', (e) => {
            if (e.target === m || e.target.closest('[data-iptal]')) return bitir(null);
            const b = e.target.closest('[data-k]'); if (b) bitir(Number(b.dataset.k));
        });
        document.addEventListener('keydown', tus);
        requestAnimationFrame(() => { m.classList.add('open'); const sec = m.querySelector('.secili') || m.querySelector('[data-k]'); sec && sec.focus(); });
    });
}
/* "Yanlışsa tıklayın": seçim yapılmadan önce yalnız not değişir; iş bitmişse farklı seçimde aynı fotoğrafla yeniden oluşturulur */
async function kisiDuzelt() {
    if (!st) return;
    const yeni = await kisiSor(st.kisi === 2 ? 2 : 1);
    if (!yeni || !st) return;
    if (st.bitti || st.jobId) {
        if (yeni === st.kisi) { st.kisiTamam = true; return; }
        return baslat(true, yeni);
    }
    kisiYaz(yeni); st.kisiTamam = true; kisiNotYaz('secim');
}
/* Fotoğraf seçilir seçilmez (iş açmadan) sunucu tek/çift algılar */
async function kisiAlgila(bu) {
    kisiNotYaz('bekle');
    let r = null;
    try { r = await api('/kisi', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: bu.dosya }, 20000); } catch (e) { /* algılanamadı: oluştururken sunucu yine algılar */ }
    if (st !== bu || bu.kisiTamam) return;   // başka fotoğraf seçildi ya da müşteri kendisi seçti
    if (r && (r.kisi === 1 || r.kisi === 2)) { kisiYaz(r.kisi); kisiNotYaz(r.yuz === 0 ? 'yuzyok' : 'algi'); }
    else kisiNotYaz('yok');
}
function gorunum(ad) {
    $('#portre-kapali').hidden = ad !== 'kapali';
    $('#portre-giris').hidden = ad !== 'giris';
    $('#portre-surec').hidden = ad !== 'surec';
    $('#portre-sonuc').hidden = ad !== 'sonuc';
    $('#portre-yazi-kutu').hidden = ad !== 'sonuc';   // kaide yazısı kaide seçiminin altında, önizleme hazırken düzenlenir (2026-12-02)
    window.akisDegisti && window.akisDegisti();   // ürün sayfası 3 adımlı akış (myScript.js akisGuncelle)
}
/* Kaide yazısı (≤24 karakter, serbest). Kaidesiz yeni büstlerde tarayıcıda 0 ms güncellenir ve sunucuya kaydedilir; eski işlerde önizleme sunucuda yenilenir */
const KAIDELER = ['klasik', 'kare', 'antik', 'kristal'];
const yaziDeger = () => ($('#portre-yazi').value || '').replace(/\s+/g, ' ').trim().slice(0, 24);
function kaideButonYaz(tip) {
    const k = $('#portre-kaide-kutu'); if (!k) return;
    k.hidden = !(st && st.kaidesiz);
    const sec = KAIDELER.includes(tip) ? tip : 'klasik';
    document.querySelectorAll('#portre-kaide-sec [data-kaide]').forEach((b) => {
        const a = b.dataset.kaide === sec; b.classList.toggle('active', a); b.setAttribute('aria-checked', a ? 'true' : 'false');
    });
}
async function kaideSec(tip) {
    const bu = st; if (!bu || !bu.kaidesiz || !bu.jobId || !KAIDELER.includes(tip)) return;
    if (tip === (bu.kaide || 'klasik')) return;
    const eski = bu.kaide || 'klasik';
    bu.kaide = tip; kaideButonYaz(tip); hata('');
    if (bu.gor) Object.values(bu.gor).forEach(g => g.viewer.kaide(tip, { yazi: bu.yazi || '' }));
    window.portreDegisti && window.portreDegisti();
    try {
        await api(`/is/${bu.jobId}/kaide?kaide=${encodeURIComponent(tip)}`, { method: 'POST' }, 15000);
    } catch (e) {
        if (st !== bu) return;
        bu.kaide = eski; kaideButonYaz(eski);
        if (bu.gor) Object.values(bu.gor).forEach(g => g.viewer.kaide(eski, { yazi: bu.yazi || '' }));
        hata(e.sunucu ? e.message : 'Kaide seçimi kaydedilemedi. Lütfen tekrar deneyin.');
    }
}
/* Yazı kaydı: yazmaya ara verilince (kaidesiz büstte 450 ms; eski kaideli büstte sunucu önizlemeyi yeniden ürettiği için 1,2 sn). Aynı anda tek istek;
   istek sürerken yazı değişirse bitince son yazı gönderilir (eski yanıt yeni yazıyı ezmez). */
let yaziT = null;
function yaziZamanla() {
    clearTimeout(yaziT);
    const bu = st; if (!bu) return;
    $('#portre-yazi-not').textContent = yaziDeger() === (bu.yazi || '') ? '' : (bu.kaidesiz ? '' : 'Yazmayı bitirince kaideye işlenecek…');
    yaziT = setTimeout(() => { if (st === bu) yaziUygula(); }, bu.kaidesiz ? 450 : 1200);
}
async function yaziUygula() {
    clearTimeout(yaziT);
    const bu = st; if (!bu || !bu.bitti || !bu.jobId) return;
    if (bu.yaziIstek) { bu.yaziTekrar = true; return bu.yaziIstek; }
    const y = yaziDeger(), not = $('#portre-yazi-not');
    if (y === (bu.yazi || '')) return;
    if (!bu.kaidesiz) not.textContent = 'Yazı kaideye işleniyor…';
    hata('');
    bu.yaziIstek = (async () => {
        try {
            const r = await api(`/is/${bu.jobId}/yazi?yazi=${encodeURIComponent(y)}`, { method: 'POST' }, 60000);
            if (st !== bu) return;
            bu.yazi = r.yazi || ''; bu.jobSurum = r.modelSurum || bu.jobSurum;
            if (yaziDeger() === bu.yazi) not.textContent = bu.kaidesiz ? (bu.yazi ? 'Yazı kaydedildi ✓' : '') : (bu.yazi ? 'Yazı kaideye eklendi; döndürüp kontrol edebilirsiniz.' : 'Yazı kaldırıldı.');
            if (!bu.kaidesiz) viewerAc();
            window.portreDegisti && window.portreDegisti();
        } catch (e) { not.textContent = ''; if (st === bu) hata(e.sunucu ? e.message : 'Yazı kaydedilemedi. Lütfen tekrar deneyin.'); bu.yaziTekrar = false; }
        finally { bu.yaziIstek = null; }
        if (bu.yaziTekrar && st === bu) { bu.yaziTekrar = false; await yaziUygula(); }
    })();
    return bu.yaziIstek;
}
function hata(m) { const h = $('#portre-hata'); h.textContent = m || ''; h.hidden = !m; }

function rastgeleId() {
    const a = new Uint8Array(15); crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 24);
}

/* Fotoğraf: EXIF yönü uygulanır, en uzun kenar 1280 px'e küçülür, JPEG'e çevrilir (EXIF/konum silinir; yükleme hızlı kalır) */
async function kucult(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
        bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); });
    }
    const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, 1280 / Math.max(w0, h0));
    const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('jpeg')), 'image/jpeg', 0.9));
}

async function dosyaSec(file) {
    hata('');
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return hata('Lütfen bir fotoğraf (JPEG, PNG) seçin.');
    try {
        const blob = await kucult(file);
        if (blob.size > 4 * 1024 * 1024) return hata('Fotoğraf çok büyük. Daha küçük bir fotoğraf deneyin.');
        sifirla();
        st = { dosya: blob };
        const im = $('#portre-foto-onizleme'); im.src = URL.createObjectURL(blob); im.hidden = false;
        $('#portre-drop').classList.add('dolu');
        alanTemizle($('#portre-drop'), $('#portre-drop-uyari'));
        $('#portre-olustur').disabled = false;
        kisiAlgila(st);
    } catch (e) { hata('Fotoğraf okunamadı. Başka bir fotoğraf deneyin (JPEG ya da PNG).'); }
}

function bitenTemizle() {
    if (!st) return;
    if (st.unsub) st.unsub();
    vTemizle(st);
    st.viewer = null; st.bitti = false; st.unsub = null;
    try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
    $('#portre-viewer').innerHTML = ''; $('#portre-secenek').hidden = true;
    gorunum('giris');
    window.portreDegisti && window.portreDegisti();
}
function sifirla() {
    bitenTemizle();
    st = null; hata('');
    $('#portre-file').value = ''; $('#portre-foto-onizleme').hidden = true; $('#portre-foto-onizleme').removeAttribute('src');
    $('#portre-drop').classList.remove('dolu'); $('#portre-olustur').disabled = false;
    tumAlanTemizle();
    $('#portre-bar-dolu').style.width = '0'; sayacDur();
    kisiNotYaz('yok');
}

/* Sunucu kapalı: yükleme alanı gizlenir, tek mesaj gösterilir (üretim de yapılamaz) */
function kapaliGoster() {
    sayacDur();
    if (st && st.unsub) { st.unsub(); st.unsub = null; }
    try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
    gorunum('kapali');
}
/* Panel açılırken sunucunun ayakta olduğunu denetler; kapalıysa kullanıcı boşuna fotoğraf seçmesin */
async function saglikKontrol() {
    try { await api('/saglik', {}, 7000); } catch (e) { if (!st) kapaliGoster(); return false; }
    if (!$('#portre-kapali').hidden && !st) gorunum('giris');   // sunucu geri geldi
    return true;
}

async function baslat(yeniden, kisiYeni, dahaIyi) {
    hata('');
    if (st && st.uretim) return;
    if (!yeniden) {
        tumAlanTemizle();
        if (!(st && st.dosya)) return alanUyar($('#portre-drop'), $('#portre-drop-uyari'), 'Önce bir fotoğraf seçin.');
        if (!($('#portre-kvkk') && $('#portre-kvkk').checked)) return alanUyar($('#portre-kvkk-wrap'), $('#portre-kvkk-uyari'), 'Devam etmek için KVKK onayını işaretleyin.');
    } else if (!st) return;
    window.olcumOlay && window.olcumOlay('onizleme_baslat');
    const kisi = kisiYeni || (st.kisi ? st.kisi : kisiSecili());
    const mod = yeniden && st.mod ? st.mod : modSecili();   // "başka bir tane dene" aynı kademede kalır
    // dahaIyi: "Daha ayrıntılısını üret": aynı büst Yüksek Kalite'de (sunucu aynı tohumu kullanır); "tekrar üret" eski işin kalitesinde kalır
    const yuksek = dahaIyi ? true : yeniden && st && typeof st.yuksek === 'boolean' ? st.yuksek : yuksekSecili();
    const ayni = dahaIyi && yeniden ? '&ayni=1' : '';
    const btn = $('#portre-olustur'); btn.disabled = true;
    vmYukle().catch(() => {});   // üretim sürerken 3D görüntüleyici iner: bitince yalnız model iner
    const onceki = yeniden ? st.jobId : undefined;
    const dosya = st.dosya;
    if (st.unsub) st.unsub();
    vTemizle(st);
    const kesin = !!(kisiYeni || st.kisiTamam || st.kisi);   // algı gösterildi (ve düzeltme imkânı verildi): müşterinin onayladığı değere güvenilir
    st = { dosya, kisi, mod, yuksek, onceki, bitti: false, kisiTamam: true, uretim: true };
    modYaz(mod); seritGuncelle();
    $('#portre-viewer').innerHTML = '';
    $('#portre-bar-dolu').style.width = '2%';
    $('#portre-durum').textContent = 'Fotoğrafınız yükleniyor…';
    const rk = $('#portre-replik'); rk.textContent = ''; rk.classList.remove('goster');
    const ib = $('#portre-iptal'); ib.disabled = false; ib.textContent = 'Üretimi iptal et';
    gorunum('surec'); sayacBasla();
    try {
        const yk = yuksek ? 1 : 0;
        const r = onceki ? await api(`/is?kisi=${kisi}&mod=${mod}&yuksek=${yk}&kaynak=${onceki}${ayni}&kesin=1&yazi=${encodeURIComponent(yaziDeger())}`, { method: 'POST' })
            : await api(`/is?kisi=${kisi}&mod=${mod}&yuksek=${yk}&kesin=${kesin ? 1 : 0}&yazi=${encodeURIComponent(yaziDeger())}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: dosya }, 90000);
        st.jobId = r.id;
        if (st.iptalIstendi) return iptalEt();   // yükleme sürerken iptale basılmıştı: iş açıldı, şimdi iptal edilir
        if (r.kisi === 1 || r.kisi === 2) kisiYaz(r.kisi);   // sunucu fotoğraftan tek/çift algıladı (seçici gizli, yalnız yedek)
        try { sessionStorage.setItem(SSKEY, JSON.stringify({ jobId: st.jobId, kisi, mod, yuksek })); } catch (e) { /* özel mod */ }
        izle(st.jobId);
    } catch (e) {
        if (e.kapali) return kapaliGoster();
        gorunum('giris'); btn.disabled = false; sayacDur(); st.uretim = false; seritGuncelle();
        hata(e.message || 'Yükleme başarısız. İnternet bağlantınızı kontrol edip tekrar deneyin.'); uyeOlGoster($('#portre-hata'), e);
    }
}

/* Üretimi iptal: sunucu bekleyen işi siler, çalışanı durdurur (GPU boşalır). Sonra aynı fotoğrafla yeniden başlanabilir.
   Yükleme sürerken basılırsa iş açılınca iptal edilir. Sunucu "iptal edilemedi" derse (iş tam bitti) normal akış sürer. */
async function iptalEt() {
    const bu = st; if (!bu || bu.bitti) return;
    const btn = $('#portre-iptal'); btn.disabled = true; btn.textContent = 'İptal ediliyor…';
    bu.iptalEdiliyor = true;
    if (!bu.jobId) { bu.iptalIstendi = true; return; }
    let r = null;
    try { r = await api(`/is/${bu.jobId}/iptal`, { method: 'POST' }, 15000); }
    catch (e) {
        if (st !== bu) return;
        bu.iptalEdiliyor = false; bu.iptalIstendi = false; btn.disabled = false; btn.textContent = 'Üretimi iptal et';
        if (bu.unsub) bu.unsub(); izle(bu.jobId);   // yoklama iptal sırasında susmuş olabilir
        return hata(e.kapali ? KAPALI_MESAJ : (e.sunucu ? e.message : 'İptal edilemedi. Lütfen tekrar deneyin.'));
    }
    if (st !== bu) return;
    if (!r.iptal) {   // iş bu arada bitti/başarısız oldu: normal akış devam
        bu.iptalEdiliyor = false; bu.iptalIstendi = false; btn.disabled = false; btn.textContent = 'Üretimi iptal et';
        if (bu.unsub) bu.unsub(); izle(bu.jobId);
        return;
    }
    if (bu.unsub) { bu.unsub(); bu.unsub = null; }
    sayacDur(); bu.uretim = false;
    try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
    if (bu.dosya) {   // fotoğraf hâlâ elimizde: giriş ekranına aynı fotoğrafla dön
        vTemizle(bu);
        st = { dosya: bu.dosya, kisiTamam: true };
        $('#portre-viewer').innerHTML = ''; $('#portre-secenek').hidden = true;
        $('#portre-bar-dolu').style.width = '0';
        gorunum('giris'); $('#portre-olustur').disabled = false;
    } else { sifirla(); gorunum('giris'); }
    seritGuncelle();
    window.portreDegisti && window.portreDegisti();
}

/* İşi sunucudan yoklar (1,5-3 sn). Ağ/sunucu hatası iş bırakma sebebi DEĞİLDİR: iş sunucuda sürer (sekme arka plandayken tarayıcı zamanlayıcıyı/ağı dondurabilir,
   telefon uyuyunca ağ geç gelir). Hatada yumuşak "bağlantı yeniden kuruluyor" mesajı + artan aralıkla sınırsız yeniden deneme yapılır, iş kaydı silinmez; sekme görünür
   olunca / ağ gelince hemen yoklanır. Yalnızca iş art arda 3 kez 404 (silinmiş) ya da sunucu işi "hata" derse üretim sonlanır. */
function izle(jobId) {
    const mevcut = st;
    let ilk = false, ardarda = 0, yok = 0, ilkHata = 0, zamanlayici = null, dur = false, surerken = false;
    const uyan = () => { if (document.visibilityState === 'visible' && !dur && st === mevcut && !surerken) { clearTimeout(zamanlayici); ardarda = 0; tur(); } };
    const olay = [[document, 'visibilitychange'], [window, 'online'], [window, 'pageshow'], [window, 'focus']];
    olay.forEach(([o, a]) => o.addEventListener(a, uyan));
    st.unsub = () => { dur = true; clearTimeout(zamanlayici); olay.forEach(([o, a]) => o.removeEventListener(a, uyan)); };
    const hatali = (m, kapali) => {
        if (st !== mevcut || mevcut.iptalEdiliyor) return;   // iptal sürerken iş silinmiş olabilir (404): hata gösterme
        st.unsub(); st.unsub = null; sayacDur(); st.uretim = false; seritGuncelle();
        try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ }
        if (st.erken) { st.erken = false; eylemGizle(false); vTemizle(st); $('#portre-viewer').innerHTML = ''; $('#portre-secenek').hidden = true; }
        if (kapali) return kapaliGoster();
        gorunum('giris'); $('#portre-olustur').disabled = false; hata(m);
    };
    const tur = async () => {
        if (dur || st !== mevcut || surerken) return;
        surerken = true;
        let j;
        try { j = await api(`/is/${jobId}`, {}, 10000); ardarda = 0; yok = 0; ilkHata = 0; }
        catch (e) {
            surerken = false;
            if (dur || st !== mevcut) return;
            if (e.durum === 404) { if (++yok >= 3) return hatali('Önceki büstünüz bulunamadı (süresi dolmuş olabilir). Fotoğrafınızı yeniden yükleyin.'); zamanlayici = setTimeout(tur, 1500); return; }
            yok = 0; ardarda++; ilkHata = ilkHata || Date.now();
            if (ardarda >= 2) $('#portre-durum').textContent = Date.now() - ilkHata > 60000 ? 'Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin; yeniden deneniyoruz, üretiminiz kaybolmaz…' : 'Bağlantı yeniden kuruluyor…';
            zamanlayici = setTimeout(tur, Math.min(10000, 1500 + ardarda * 1500)); return;
        }
        surerken = false;
        if (dur || st !== mevcut) return;
        if (!ilk) {
            ilk = true;
            // sayaç sunucu saatine göre (kullanıcının saati yanlış olabilir): fark = sunucu - yerel
            st.fark = j.simdi ? j.simdi - Date.now() : 0;
            if (!st.t0 || (j.olusturma && st.geriYuklendi)) sayacBasla(j.olusturma ? j.olusturma - st.fark : undefined);
        }
        st.durum = j.durum; st.adim = j.adim; st.bas = j.baslangic || null; st.adimBas = j.adimBas || null;
        if (typeof j.yuksek === 'boolean' && st.yuksek !== j.yuksek) { st.yuksek = j.yuksek; modYaz(st.mod || 'kalite'); }
        if ((j.kisi === 1 || j.kisi === 2) && st.kisi !== j.kisi) { st.kisi = j.kisi; modYaz(st.mod || 'kalite'); }
        if (j.durum === 'sirada') {
            $('#portre-durum').textContent = siraMetin(j);
            $('#portre-bar-dolu').style.width = '2%';
        } else if (j.durum === 'calisiyor') {
            $('#portre-durum').textContent = ADIM_METIN[j.adim] || 'Büstünüz hazırlanıyor…';
            cubukGuncelle(st);
            if (j.hazir && j.modelVar && !st.erken) erkenGoster(j);   // çift büst: 1. seçenek hazır, 2. seçenek sürerken gösterilir
        } else if (j.durum === 'hata') {
            return hatali(j.hata || 'Büst oluşturulamadı. Başka bir fotoğraf deneyin.');
        } else if (j.durum === 'bitti' && j.modelVar) {
            st.unsub(); st.unsub = null;
            st.sureMs = (j.bitis && j.olusturma && j.bitis > j.olusturma) ? j.bitis - j.olusturma : Date.now() - st.t0; sayacDur();
            return bitti(j);
        }
        // bitişe yakın (ortalama sürenin %80'i geçti) daha sık sorulur: hazır büst ~0,4 sn erken açılır
        const sona = j.durum === 'calisiyor' && st.bas && (Date.now() + (st.fark || 0) - st.bas) / 1000 > 0.8 * ortSure(st);
        zamanlayici = setTimeout(tur, j.durum === 'sirada' ? 3000 : sona ? 700 : 1500);
    };
    tur();
}

/* Çift büst, 1. seçenek hazır (iş sürüyor): sonuç ekranı açılır, 2. seçenek sekmesinde üretim animasyonu görünür */
/* 2. seçenek sürerken "Yeniden dene / Başka fotoğraf / kişi sayısı" gizli: çalışan işin fotoğrafı yeniden kullanılamaz */
function eylemGizle(g) { document.querySelectorAll('#portre-sonuc .portre-sonuc-eylem, #portre-sonuc .portre-kisi-not').forEach(x => { x.hidden = g; }); if (g) $('#portre-yuksek').hidden = true; }
async function erkenGoster(j) {
    const bu = st; if (!bu || bu.erken) return;
    bu.erken = true; eylemGizle(true); bu.kisi = j.kisi === 2 ? 2 : 1; bu.secenekler = 2; bu.secili = 1; bu.jobSurum = j.modelSurum; bu.jobId = j.id;
    bu.kaidesiz = !!j.kaidesiz; bu.kaide = KAIDELER.includes(j.kaide) ? j.kaide : 'klasik'; bu.yazi = j.yazi || '';
    bu.cizgiUrl = j.cizgiVar ? dosyaUrl(j.id, 'cizgi.jpg', j.cizgiSurum) : null;
    $('#portre-bitti-sure').textContent = 'Çift büst (iki kişi). 1. seçenek hazır; 2. seçenek hazırlanıyor, hazır olunca sekmesinden görebilirsiniz.';
    try {
        bu.vm = await vmYukle();
        if (st !== bu) return;
        gorunum('sonuc'); secenekSekme(); kaideButonYaz(bu.kaide); viewerAc();
    } catch (e) { bu.erken = false; return; }
    seritGuncelle(); window.portreDegisti && window.portreDegisti();
}
async function bitti(j) {
    const erkendi = !!st.erken, bakilan = st.bakilan;
    st.uretim = false; st.erken = false; st.bakilan = null; eylemGizle(false);
    st.goruldu = !$('#portre-panel').hidden;   // "hazır" uyarısı yalnız sayfa dışındayken biten üretim için
    st.olusturma = j.olusturma; st.yazi = j.yazi || '';
    st.kaidesiz = !!j.kaidesiz; st.kaide = KAIDELER.includes(j.kaide) ? j.kaide : 'klasik';
    if (document.activeElement !== $('#portre-yazi')) $('#portre-yazi').value = st.yazi; $('#portre-yazi-not').textContent = '';
    st.bitti = true; st.kisi = j.kisi === 2 ? 2 : 1; st.yuksek = !!j.yuksek; if (MODLAR.includes(j.mod)) st.mod = j.mod;
    st.cizgiUrl = j.cizgiVar ? dosyaUrl(j.id, 'cizgi.jpg', j.cizgiSurum) : null;   // yalnız sepet/sipariş küçük resmi için; müşteriye gösterilmez
    $('#portre-bar-dolu').style.width = '100%';
    $('#portre-durum').textContent = 'Büstünüz hazır, önizleme açılıyor…';
    kisiYaz(st.kisi);
    $('#portre-bitti-sure').textContent = st.kisi === 2 ? 'Çift büst (iki kişi).' : '';   // süre yazısı kaldırıldı (2026-12-01)
    // Yüksek Kalite yalnız standart önizlemede önerilir (önizleme zaten Yüksek Kalite ise gizli); süre ölçülen gerçek süredir
    $('#portre-yuksek').hidden = st.yuksek; $('#portre-yuksek-sure').textContent = `Yüksek Kalite · ${sureTahminMetin(st.kisi, true)}`;
    st.secenekler = Math.max(1, Math.min(4, Number(j.secenekler) || 1)); st.secili = Math.max(1, Math.min(st.secenekler, Number(j.secili) || 1)); st.jobSurum = j.modelSurum; st.jobId = j.id;
    if (erkendi && st.gor && (!j.yazi || st.kaidesiz)) Object.values(st.gor).forEach(g => { g.surum = st.jobSurum; });   // dosya aynı; yalnız önbellek numarası değişti, yeniden yükleme
    const bu = st;
    try {
        bu.vm = bu.vm || await vmYukle();
        if (st !== bu) return;
        gorunum('sonuc');
        secenekSekme();
        kaideButonYaz(bu.kaide);
        if (erkendi && bu.viewer && bu.secenekler > 1 && !bakilan) { /* 1. seçenek zaten ekranda */ }
        else if (bakilan === 2 && bu.secenekler > 1) { bu.secili = 1; bu.sec = false; secenekSec(2); }   // 2. seçeneğin başında bekleyen müşteriye hazır olunca açılır
        else viewerAc();
    } catch (e) { gorunum('sonuc'); hata('3D önizleme bu cihazda açılamadı. Tarayıcınızı güncelleyin.'); }
    seritGuncelle();
    if (K && K.kaydet) K.kaydet(j.id, j.olusturma);   // giriş yapmış üyenin hesabına
    window.portreDegisti && window.portreDegisti();
}
/* Seçilen seçeneğin 3B önizlemesi (tek seçenekte model.glb, çoklu seçenekte model-N.glb) */
function viewerAc() {
    const bu = st; if (!bu || !bu.vm) return;
    if ($('#portre-panel').hidden) return;   // sayfa dışındayken 3B bağlam açılmaz; portreAc döndüğünde açar
    const ad = bu.secenekler > 1 ? `model-${bu.secili}.glb` : 'model.glb';
    bu.gor = bu.gor || {};
    const kap = $('#portre-viewer');
    kap.querySelectorAll('.portre-bekle').forEach(x => x.remove());
    // her seçeneğin görüntüleyicisi bir kez kurulur; sekme değişince yalnız gösterilir/gizlenir (yeniden yüklenmez)
    for (const k in bu.gor) { const g = bu.gor[k]; const ac = k === ad; g.el.hidden = !ac; g.viewer.durdur(!ac); }
    const var_ = bu.gor[ad];
    if (var_ && var_.surum === bu.jobSurum) {
        bu.viewer = var_.viewer;
        if (bu.kaidesiz) bu.viewer.kaide(bu.kaide || 'klasik', { yazi: bu.yazi || '' });
        return;
    }
    if (var_) { var_.viewer.yoket(); var_.el.remove(); delete bu.gor[ad]; }   // model sürümü değişti: yenisini yükle
    const el = document.createElement('div'); el.className = 'portre-view-alt'; kap.appendChild(el);
    const kAyar = bu.kaidesiz ? { kaide: bu.kaide || 'klasik', tur: 'bust', yazi: bu.yazi || '' } : null;
    const v = bu.vm.goster(el, dosyaUrl(bu.jobId, ad, bu.jobSurum), K.renk(), (err) => {
        if (!err) return;
        if (!bu.yenidenDenendi && st === bu) { bu.yenidenDenendi = true; setTimeout(() => { if (st === bu) { vTemizle(bu); viewerAc(); } }, 1500); return; }   // geçici ağ kesintisi: bir kez daha dene
        hata('3D önizleme yüklenemedi. Sayfayı yenileyip tekrar deneyin.');
    }, false, kAyar);
    bu.gor[ad] = { el, viewer: v, surum: bu.jobSurum }; bu.viewer = v;
}
/* Tüm seçeneklerin görüntüleyicilerini kapatır (WebGL bağlamları boşalsın) */
function vTemizle(s) {
    if (!s) return;
    for (const k in (s.gor || {})) { try { s.gor[k].viewer.yoket(); } catch (e) { /* kapalı */ } }
    s.gor = {}; if (s.viewer) { try { s.viewer.yoket(); } catch (e) { /* kapalı */ } } s.viewer = null;
}
/* Çift büstte iki seçenek: sekmeye basınca sunucuya seçim yazılır (sipariş bu seçenekten hazırlanır); yazılamazsa sekme değişmez */
function secenekSekme() {
    const kutu = $('#portre-secenek'), sekme = $('#portre-secenek-sekme');
    kutu.hidden = st.secenekler < 2; sekme.innerHTML = '';
    if (st.secenekler < 2) return;
    for (let i = 1; i <= st.secenekler; i++) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'custom-object-tab' + (i === st.secili ? ' active' : '');
        const gor = st.bakilan || st.secili;
        b.classList.toggle('active', i === gor);
        b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === gor ? 'true' : 'false'); b.textContent = `${i}. seçenek`; b.dataset.n = i;
        if (st.erken && i === 2) { b.classList.add('bekliyor'); b.insertAdjacentHTML('beforeend', ' <i class="fa-solid fa-spinner fa-spin"></i>'); }
        b.addEventListener('click', () => secenekSec(i));
        sekme.appendChild(b);
    }
}
/* 2. seçenek henüz üretilirken: görüntüleyicinin yerine yapay zeka animasyonu */
function bekleyenGoster() {
    const bu = st; if (!bu) return;
    const kap = $('#portre-viewer');
    for (const k in (bu.gor || {})) { bu.gor[k].el.hidden = true; bu.gor[k].viewer.durdur(true); }   // 1. seçenek bellekte kalır, yalnız gizlenir
    if (kap.querySelector('.portre-bekle')) return;
    const ai = document.querySelector('#portre-surec .portre-ai');
    kap.insertAdjacentHTML('beforeend', `<div class="portre-bekle">${ai ? ai.outerHTML : ''}<div class="portre-durum">2. seçenek hazırlanıyor…</div><p class="portre-replik goster">Hazır olunca burada kendiliğinden açılır.</p></div>`);
}
function sekmeVurgu(n) {
    document.querySelectorAll('#portre-secenek-sekme [data-n]').forEach(b => { const a = Number(b.dataset.n) === n; b.classList.toggle('active', a); b.setAttribute('aria-selected', a ? 'true' : 'false'); });
}
async function secenekSec(n) {
    const bu = st; if (!bu) return;
    if (bu.erken) {   // iş sürüyor: sunucuya seçim yazılmaz, yalnız hangi sekmeye bakıldığı değişir
        bu.bakilan = n === 2 ? 2 : null; sekmeVurgu(n);
        if (n === 2) bekleyenGoster(); else viewerAc();
        return;
    }
    if (bu.bakilan) { bu.bakilan = null; }
    if (n === bu.secili || bu.sec) return;
    bu.sec = true; hata('');
    try {
        const r = await api(`/is/${bu.jobId}/sec?v=${n}`, { method: 'POST' });
        if (st !== bu) return;
        bu.secili = n; bu.jobSurum = r.modelSurum || bu.jobSurum;
        sekmeVurgu(n);
        viewerAc();
    } catch (e) { if (st === bu) hata(e.sunucu ? e.message : 'Seçiminiz kaydedilemedi. Lütfen tekrar deneyin.'); }
    finally { bu.sec = false; }
}

/* Ürün sayfası açılınca/kapanınca (myScript.js) */
export async function portreAc() {
    if (!K) return;
    document.querySelector('#portre-panel').hidden = false;
    if (st && st.bitti) { st.goruldu = true; if (K.kaydet && st.jobId) K.kaydet(st.jobId, st.olusturma); }
    seritGuncelle();
    if (st) {
        if (st.viewer) Object.values(st.gor || {}).forEach(g => g.viewer.renk(K.renk()));
        else if (st.vm && (st.bitti || (st.erken && !st.bakilan))) viewerAc();   // sayfadan ayrılıkken biten/erken açılan sonuç
        else if (st.bakilan) bekleyenGoster();
        return;
    }
    // sayfa yenilendiyse / geçmişten "Aç" denince biten işi geri getir: görüntüleyici sağlık denetimiyle aynı anda inmeye başlar
    let kayit = null;
    try { kayit = JSON.parse(sessionStorage.getItem(SSKEY) || 'null'); } catch (e) { /* bozuk */ }
    if (kayit && kayit.jobId) vmYukle().catch(() => {}); else vmOnYukle();
    if (!(await saglikKontrol()) || st) return;
    if (kayit && kayit.jobId) {
        st = { jobId: kayit.jobId, kisi: kayit.kisi, mod: MODLAR.includes(kayit.mod) ? kayit.mod : undefined, yuksek: !!kayit.yuksek, bitti: false, geriYuklendi: true, uretim: true };
        modYaz(st.mod || 'kalite');
        document.querySelectorAll('#portre-kisi [data-kisi]').forEach(x => x.classList.toggle('active', Number(x.dataset.kisi) === kayit.kisi));
        gorunum('surec'); $('#portre-durum').textContent = 'Önceki büstünüz yükleniyor…'; sayacBasla();
        izle(kayit.jobId);
    }
}
export function portreKapat() {
    const p = document.querySelector('#portre-panel'); if (p) p.hidden = true;
    // 3B bağlam (WebGL) boşa tutulmasın; ürüne dönülünce portreAc kayıtlı işi yeniden yükler
    vTemizle(st);
    $('#portre-viewer').innerHTML = '';
    // üretim sürüyorsa yoklama ve sayaç durmaz (üstteki şerit durumu gösterir, basılınca büst sayfasına dönülür)
    if (st && st.jobId && (st.uretim || (st.bitti && !st.goruldu))) { seritGuncelle(); return; }
    if (st && st.unsub) st.unsub();
    sayacDur();
    // kayıtlı iş (sessionStorage) varsa portreAc geri getirir; henüz işe dönmemiş seçili fotoğraf bu durumda sıfırlanır
    if (st && !st.jobId) sifirla(); else st = null;
    seritGuncelle();
}
/* Sepete eklemek için: biten iş yoksa null */
export function portreSecim() {
    if (!st || !st.bitti) return null;
    if (yaziDeger() !== (st.yazi || '')) yaziUygula();   // yazmayı bitirip hemen sepete basıldı: kayıt beklenmeden gönderilir (sipariş sunucudaki yazıyı alır)
    return { jobId: st.jobId, kisi: st.kisi, cizgiUrl: st.cizgiUrl, secenek: st.secili || 1, yazi: st.kaidesiz ? yaziDeger() : (st.yazi || ''), kaide: st.kaidesiz ? (st.kaide || 'klasik') : '' };
}
/* Menüler arasında gezerken üstte üretim şeridi: sayfa dışındayken üretim sürüyorsa süre, bittiyse "hazır"; basınca büst sayfasına gider */
let serit = null, seritT = null;
function seritGuncelle() {
    const panel = document.querySelector('#portre-panel');
    const disarida = !!panel && panel.hidden;
    const goster = disarida && st && st.jobId && (st.uretim || (st.bitti && !st.goruldu));
    if (!goster) {
        if (serit) serit.hidden = true;
        document.body.classList.remove('portre-seritli');
        if (seritT) { clearInterval(seritT); seritT = null; }
        return;
    }
    if (!serit) {
        serit = document.createElement('button'); serit.type = 'button'; serit.className = 'portre-serit';
        serit.innerHTML = '<span class="portre-serit-nokta"></span><span class="portre-serit-metin"></span><b>Büste git ›</b>';
        serit.addEventListener('click', () => { window.portreGit && window.portreGit(); });
        document.body.appendChild(serit);
    }
    const yaz = () => {
        if (!st) return seritGuncelle();
        const m = serit.querySelector('.portre-serit-metin'), hazir = !st.uretim && st.bitti;
        serit.classList.toggle('hazir', hazir);
        m.textContent = hazir ? 'Büstünüz hazır!' : `Büstünüz hazırlanıyor · ${sureYaz(Date.now() - (st.t0 || Date.now()))}`;
        if (hazir && seritT) { clearInterval(seritT); seritT = null; }
    };
    serit.hidden = false; yaz();
    if (!seritT && st.uretim) seritT = setInterval(yaz, 1000);
}
export const portreBekliyor = () => !!st && !st.bitti && !!st.jobId;
/* Ürün sayfası akış adımı (myScript.js akisGuncelle): 1 fotoğraf, 2 üretim sürüyor, 3 önizleme hazır (sepete eklenebilir) */
export const portreAdim = () => (st && st.bitti ? 3 : st && (st.uretim || st.erken) ? 2 : 1);

/* Hesap geçmişinden bir işi aç: kayıt yazılır, ürün sayfası açılınca portreAc işi sunucudan geri getirir. Üretim sürüyorsa false */
export function portreIsYukle(id, kisi) {
    if (st && st.uretim) return false;
    if (st) { if (st.unsub) st.unsub(); vTemizle(st); st = null; }
    try { sessionStorage.setItem(SSKEY, JSON.stringify({ jobId: id, kisi: kisi === 2 ? 2 : 1, mod: 'kalite' })); } catch (e) { /* özel mod */ }
    return true;
}
/* Hesap > Büstlerim: kayıtlı işlerin durumunu sunucudan sorar; silinmiş işler (404) listeden ve hesaptan düşer */
const TARIH = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
export async function portreIsSil(id) {
    await api(`/is/${id}/sil`, { method: 'POST' });
    K && K.unut && K.unut(id);
    if (st && st.jobId === id && !st.uretim) { vTemizle(st); st = null; try { sessionStorage.removeItem(SSKEY); } catch (e) { /* özel mod */ } $('#portre-viewer').innerHTML = ''; $('#portre-secenek').hidden = true; gorunum('giris'); }
}
const GECMIS_ADET = 6;   // şeritte bir turda gösterilen
/* Aynı internet bağlantısından (IP) üretilmiş işler: giriş yapmamış kişi de geçmişini görür. {id: iş durumu} döner; sunucu kapalıysa boş */
export async function ipGecmis() {
    try { const d = await api('/gecmis', {}, 8000); const o = {}; for (const j of d.isler || []) o[j.id] = j; return o; }
    catch (e) { return {}; }
}
/* urun: '' = büst, 'figur' = renkli figür (yalnız o ürünün işleri listelenir); hazir: {id: iş} sunucudan zaten alınmış durumlar (tekrar sorulmaz) */
/* Liste bir kez çizilir; aynı içerikle yeniden çağrılınca (sayfa açılışı, üretim bitişi, hesap kaydı gelince: art arda 2-3 kez) dokunulmaz.
   Yeni içerik ekran dışında hazırlanıp tek seferde yerine konur: eskiden liste her çağrıda boşaltılıp küçük resimler yeniden iniyordu (yanıp sönme, geç gelme). */
const gecmisImza = (idler, hazir) => idler.map(id => { const j = hazir[id]; return j ? [id, j.durum, j.modelVar, j.cizgiSurum, j.siparisli, j.silinme].join(':') : id; }).join('|');
export async function gecmisCiz(kutu, kayit, urun = '', hazir = {}) {
    const idler = Object.keys(kayit || {}).sort((a, b) => kayit[b] - kayit[a]).slice(0, 30);
    const imza = urun + '#' + gecmisImza(idler, hazir);
    if (kutu.dataset.imza === imza && kutu.childNodes.length) return;
    if (!idler.length) { kutu.innerHTML = ''; kutu.dataset.imza = imza; return; }
    let sira = 0, hedef = document.createElement('div');   // ilk tur ekran dışında hazırlanır
    const daha = document.createElement('button'); daha.type = 'button'; daha.className = 'bust-daha'; daha.textContent = 'Daha eskiler';
    daha.addEventListener('click', async () => { daha.disabled = true; await ekle(); daha.disabled = false; });
    /* Kompakt kart (2026-12-01): geçmiş, önizleme ile satın alma arasında akışı kesmesin diye kapalı bir şeritte küçük resim olarak durur.
       Küçük resme dokunmak açar; silme köşedeki küçük ×; silinme tarihi yalnız ipucunda (title), son 2 gün ve siparişli durum küçük rozetle. */
    const KISA = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
    const kartCiz = (id, j) => {
        const kart = document.createElement('div'); kart.className = 'bust-kart';
        const hazir = j.durum === 'bitti' && j.modelVar;
        const kalan = Math.max(0, Math.ceil((j.silinme - (j.simdi || Date.now())) / 86400000));
        const baslik = j.urun === 'figur' ? 'Renkli figür' : (j.kisi === 2 ? 'Çift büst' : 'Tek kişilik büst');
        const tarif = j.urun === 'figur' && j.tarif ? String(j.tarif).replace(/[<>&"]/g, '') : '';
        const rozet = !hazir ? '<em>Hazırlanıyor</em>'
            : j.siparisli ? '<em class="tamam">Sipariş</em>'
            : kalan <= 2 ? `<em class="uyari">${kalan > 0 ? kalan + ' gün' : 'Bugün'}</em>` : '';
        kart.title = [baslik, tarif && `“${tarif}”`, TARIH(j.olusturma), hazir && (j.siparisli ? `Saklanma: ${TARIH(j.silinme)}` : `Silinme: ${TARIH(j.silinme)}`)].filter(Boolean).join(' · ');
        const ac = document.createElement('button'); ac.type = 'button'; ac.className = 'bust-ac'; ac.disabled = !hazir;
        ac.setAttribute('aria-label', `${baslik} aç${tarif ? ': ' + tarif : ''}`);
        ac.innerHTML = (j.cizgiVar ? `<img src="${dosyaUrl(id, 'kucuk.jpg', j.cizgiSurum)}" alt="" decoding="async" width="72" height="72">` : '<img alt="">') + rozet;   // küçük resim ~8 KB (cizgi.jpg 100-160 KB)
        if (hazir) ac.addEventListener('click', () => window.portreIsAc && window.portreIsAc(id, j.kisi, j.urun));
        kart.appendChild(ac);
        const im = kart.querySelector('img[src]');
        if (im) im.addEventListener('error', () => { if (!im.dataset.yedek) { im.dataset.yedek = '1'; im.src = dosyaUrl(id, 'cizgi.jpg', j.cizgiSurum); } });   // eski sunucu sürümü
        const alt = document.createElement('small'); alt.textContent = KISA(j.olusturma); kart.appendChild(alt);
        if (!j.siparisli && j.durum !== 'sirada' && j.durum !== 'calisiyor') {
            const sil = document.createElement('button'); sil.type = 'button'; sil.className = 'bust-sil'; sil.setAttribute('aria-label', 'Sil'); sil.textContent = '×';
            sil.addEventListener('click', () => window.portreIsSilSor && window.portreIsSilSor(id, kart));
            kart.appendChild(sil);
        }
        hedef.insertBefore(kart, daha.parentNode === hedef ? daha : null);
    };
    // her turda 3 kayıt gösterilir (sunucudan silinmiş olanlar atlanır)
    const ekle = async () => {
        let say = 0;
        while (say < GECMIS_ADET && sira < idler.length) {
            const grup = idler.slice(sira, sira + GECMIS_ADET - say); sira += grup.length;
            const sonuc = await Promise.all(grup.map(async (id) => {
                if (hazir[id]) return { id, j: hazir[id] };
                try { return { id, j: await api(`/is/${id}`, {}, 10000) }; }
                catch (e) { return { id, j: null, yok: e.durum === 404, kapali: !!e.kapali }; }
            }));
            if (sonuc.every(x => x.kapali)) { if (!hedef.querySelector('.bust-kart')) hedef.textContent = KAPALI_MESAJ; sira = idler.length; break; }
            for (const { id, j, yok } of sonuc) {
                if (yok || (j && j.durum === 'hata')) { K && K.unut && K.unut(id); continue; }   // sunucudan silinmiş / başarısız
                if (!j || (j.urun || '') !== urun) continue;   // başka ürünün işi
                kartCiz(id, j); say++;
            }
        }
        if (sira < idler.length) hedef.appendChild(daha); else daha.remove();
    };
    await ekle();
    kutu.replaceChildren(...hedef.childNodes); hedef = kutu; kutu.dataset.imza = imza;
}
