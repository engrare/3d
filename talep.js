/* Görsel talebi paneli (2026-12-13; büst ürün 4 ve figür ürün 5): yapay zekâ önizlemesi GEÇİCİ olarak kapalıyken müşteri görselini ve WhatsApp
   numarasını bırakır, tasarımı ekip hazırlar ve size özel teklif sayfasının bağlantısını WhatsApp'tan gönderir (teklif/ sayfası).
   Açma/kapama: myScript.js `AI_TALEP_MODU`. true iken portre.js/figur.js/tarayici.js/portre-viewer.js HİÇ inmez (eski kod dosyalarda durur);
   bu modül de yalnız büst/figür sayfası açılınca yüklenir. Görsel tarayıcıda 1600 px JPEG'e küçültülür, Cloud Function `gorselTalep`e gider
   (ekibe e-posta eki; Storage'a yazılmaz). Panelin HTML'i ve CSS'i burada: index.html'e dokunulmadı, mod kapanınca hiçbir şey kalmaz. */

const WA_SVG = '<svg viewBox="0 0 448 512" aria-hidden="true" width="16" height="16"><path fill="currentColor" d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/></svg>';

const CSS = `
#product-detail-page.talep-acik .customization-box > :not(.detail-meta-bar) { display: none !important; }
#product-detail-page.talep-acik #adim3-kilit, #product-detail-page.talep-acik #adim3-baslik { display: none !important; }
#product-detail-page.talep-acik .customization-box .detail-meta-bar { border-top: none; margin-top: 0; padding-top: 0; }
.talep-panel .talep-bilgi { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; margin: 0 0 14px; border-radius: 12px; background: #EFF6FF; border: 1px solid #BFDBFE; color: #1E3A8A; font-size: .88rem; line-height: 1.5; text-align: left; }
.talep-panel .talep-bilgi i { color: var(--accent); margin-top: 3px; flex: none; }
.talep-panel .talep-bilgi b { color: #1E3A8A; }
.talep-adimlar { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0 0 14px; padding: 0; list-style: none; counter-reset: ta; }
.talep-adimlar li { counter-increment: ta; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 6px; border-radius: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; font-size: .76rem; line-height: 1.3; color: #475569; text-align: center; }
.talep-adimlar li::before { content: counter(ta); width: 22px; height: 22px; border-radius: 50%; background: var(--primary); color: #fff; font-weight: 700; font-size: .75rem; display: flex; align-items: center; justify-content: center; }
.talep-alan { margin: 12px 0 0; text-align: left; }
.talep-alan label { display: block; font-weight: 600; margin-bottom: 6px; }
.talep-alan label small { font-weight: 400; color: var(--text-light); }
.talep-alan input[type="tel"], .talep-alan input[type="text"], .talep-alan textarea { width: 100%; box-sizing: border-box; padding: 12px 14px; font-size: 1rem; }
.talep-alan textarea { resize: vertical; min-height: 64px; line-height: 1.45; font-family: inherit; }
.talep-alan .alan-hatali { border-color: #DC2626 !important; box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.14); }
.talep-kisi { margin-top: 10px; }
.talep-fiyat { margin: 10px 0 0; font-size: .8rem; color: var(--text-muted); text-align: left; }
.talep-gonder { width: 100%; margin-top: 14px; }
.talep-gonder[disabled] { opacity: .7; cursor: wait; }
.talep-wa-alt { margin: 10px 0 0; font-size: .82rem; color: var(--text-muted); text-align: center; }
.talep-wa-alt a { color: #128C7E; font-weight: 700; display: inline-flex; align-items: center; gap: 5px; text-decoration: none; }
.talep-bitti { text-align: center; padding: 22px 16px; border-radius: 14px; background: #F0FDF4; border: 1px solid #BBF7D0; }
.talep-bitti > i { font-size: 2.2rem; color: #16A34A; }
.talep-bitti h3 { margin: 10px 0 6px; font-size: 1.15rem; }
.talep-bitti p { margin: 0 0 10px; font-size: .9rem; line-height: 1.55; color: #334155; }
.talep-bitti .btn-sm { margin-top: 4px; }
.talep-hata { margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: #FEF2F2; border: 1px solid #FECACA; color: #B91C1C; font-size: .86rem; text-align: left; }
.talep-hata[hidden], .talep-panel [hidden] { display: none !important; }
`;

let ayar = null, panel = null, urun = null, dosyaJpeg = '', gonderiliyor = false;
const $q = (s) => panel.querySelector(s);
const kacis = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function telefonGecerli(v) {
    const d = String(v || '').replace(/[^\d+]/g, '');
    const arti = d.startsWith('+') || d.startsWith('00');
    const r = d.replace(/^\+|^00/, '').replace(/\D/g, '');
    return /^5\d{9}$/.test(r) || /^05\d{9}$/.test(r) || /^905\d{9}$/.test(r) || (arti && /^[1-9]\d{7,14}$/.test(r) && !r.startsWith('90'));
}

function html() {
    return `
<div class="talep-form">
  <div class="talep-bilgi"><i class="fa-solid fa-circle-info"></i><span><b>Tasarımınızı ekibimiz hazırlıyor.</b> <span class="talep-bilgi-metin"></span></span></div>
  <ol class="talep-adimlar" aria-label="Nasıl çalışır?"><li class="talep-adim-1"></li><li>WhatsApp numaranızı bırakın</li><li>Size özel teklif bağlantısı gelsin</li></ol>
  <label class="portre-drop" id="talep-drop" for="talep-file">
    <input type="file" id="talep-file" accept="image/*" hidden>
    <img id="talep-onizleme" alt="" hidden>
    <span class="portre-drop-metin"><i class="fa-solid fa-camera"></i><b class="talep-drop-baslik"></b><small class="talep-drop-alt"></small></span>
  </label>
  <p class="alan-uyari" id="talep-drop-uyari" role="alert" hidden></p>
  <div class="seg-control talep-kisi" id="talep-kisi" role="group" aria-label="Kişi sayısı" hidden>
    <button type="button" class="custom-object-tab active" data-kisi="1">Tek Kişilik</button>
    <button type="button" class="custom-object-tab" data-kisi="2">Çift (Sevgililer)</button>
  </div>
  <div class="talep-alan">
    <label for="talep-tel">WhatsApp numaranız</label>
    <input type="tel" id="talep-tel" class="input-box" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="05xx xxx xx xx" enterkeyhint="next">
    <p class="alan-uyari" id="talep-tel-uyari" role="alert" hidden></p>
  </div>
  <div class="talep-alan">
    <label for="talep-ad">Adınız <small>(isteğe bağlı)</small></label>
    <input type="text" id="talep-ad" class="input-box" maxlength="60" autocomplete="given-name" enterkeyhint="next">
  </div>
  <div class="talep-alan">
    <label for="talep-not">Notunuz <small>(isteğe bağlı)</small></label>
    <textarea id="talep-not" class="input-box" maxlength="500" rows="2"></textarea>
  </div>
  <p class="talep-fiyat" id="talep-fiyat" hidden></p>
  <div class="figur-kvkk-alan" style="margin-top:10px">
    <label class="figur-kvkk" id="talep-kvkk-wrap" for="talep-kvkk">
      <input type="checkbox" id="talep-kvkk">
      <span><a href="./mevzuat/kvkk/" target="_blank" rel="noopener">KVKK Aydınlatma Metni</a>’ni okudum, onaylıyorum. <small>Görseliniz yalnızca tasarımınız için kullanılır.</small></span>
    </label>
    <p class="alan-uyari" id="talep-kvkk-uyari" role="alert" hidden></p>
  </div>
  <button type="button" id="talep-gonder" class="btn primary portre-olustur talep-gonder"><i class="fa-solid fa-wand-magic-sparkles"></i> <span>Gönder, teklifimi hazırlayın</span></button>
  <div class="talep-hata" id="talep-hata" role="alert" hidden></div>
  <p class="talep-wa-alt">Dilerseniz <a id="talep-wa" href="#" target="_blank" rel="noopener noreferrer">${WA_SVG} görselinizi WhatsApp’tan da gönderebilirsiniz</a></p>
</div>
<div class="talep-bitti" id="talep-bitti" hidden>
  <i class="fa-solid fa-circle-check"></i>
  <h3>Talebiniz bize ulaştı!</h3>
  <p id="talep-bitti-metin"></p>
  <button type="button" class="btn-sm" id="talep-yeni"><i class="fa-solid fa-rotate"></i> Başka bir görsel gönder</button>
</div>`;
}

function uyari(id, metin, alan) {
    const el = $q('#' + id);
    el.textContent = metin || ''; el.hidden = !metin;
    if (alan) alan.classList.toggle('alan-hatali', !!metin);
}

/* Görseli tarayıcıda küçült: en uzun kenar 1600 px, JPEG 0,85 (telefon fotoğrafı ~5 MB -> ~300-500 KB). Şeffaf PNG beyaz zemine oturur. */
async function kucult(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((ok, red) => { const i = new Image(); i.onload = () => ok(i); i.onerror = red; i.src = url; });
        const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
        return c.toDataURL('image/jpeg', 0.85);
    } finally { URL.revokeObjectURL(url); }
}

async function dosyaSecildi(file) {
    if (!file) return;
    uyari('talep-drop-uyari', '', $q('#talep-drop'));
    if (!/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name || '')) return uyari('talep-drop-uyari', 'Lütfen bir görsel dosyası seçin.', $q('#talep-drop'));
    try {
        dosyaJpeg = await kucult(file);
        const img = $q('#talep-onizleme'); img.src = dosyaJpeg; img.hidden = false;
        $q('#talep-drop').classList.add('dolu');
    } catch (e) {
        dosyaJpeg = '';
        uyari('talep-drop-uyari', 'Bu görsel açılamadı. JPG ya da PNG bir görsel deneyin ya da WhatsApp’tan gönderin.', $q('#talep-drop'));
    }
}

function waAdresi() {
    const ad = urun && urun.name ? urun.name : 'ürün';
    return ayar.waLink(`Merhaba, "${ad}" için görselimi gönderiyorum, teklif almak istiyorum.`);
}

function metinleriYaz() {
    const bust = !!urun.portre;
    $q('.talep-bilgi-metin').textContent = bust
        ? 'Fotoğrafınızı ve WhatsApp numaranızı bırakın; büstünüzü tasarlayıp size özel teklif sayfasının bağlantısını WhatsApp’tan göndereceğiz. 3D önizlemeyi o sayfada görür, beğenirseniz sipariş verirsiniz.'
        : 'Görselinizi ve WhatsApp numaranızı bırakın; figürünüzü tasarlayıp size özel teklif sayfasının bağlantısını WhatsApp’tan göndereceğiz. 3D önizlemeyi o sayfada görür, beğenirseniz sipariş verirsiniz.';
    $q('.talep-adim-1').textContent = bust ? 'Fotoğrafınızı yükleyin' : 'Görselinizi yükleyin';
    $q('.talep-drop-baslik').textContent = bust ? 'Fotoğraf seçin' : 'Görsel seçin';
    $q('.talep-drop-alt').textContent = bust ? 'yüzün net göründüğü tek veya çift fotoğraf' : 'fotoğraf, çizim ya da karakter görseli';
    $q('#talep-kisi').hidden = !bust;
    $q('#talep-not').placeholder = bust ? 'Örn. kaidesine “Ayşe & Mehmet 2026” yazılsın' : 'Örn. 10 cm olsun, kaidesine isim yazılsın';
    const f = ayar.fiyatMetni(urun);
    $q('#talep-fiyat').textContent = f ? `Fiyat: ${f} · ücretsiz kargo` : '';
    $q('#talep-fiyat').hidden = !f;
    $q('#talep-wa').href = waAdresi();
}

function formuSifirla() {
    dosyaJpeg = '';
    const img = $q('#talep-onizleme'); img.removeAttribute('src'); img.hidden = true;
    $q('#talep-drop').classList.remove('dolu');
    $q('#talep-file').value = '';
    $q('#talep-not').value = '';
    ['talep-drop-uyari', 'talep-tel-uyari', 'talep-kvkk-uyari'].forEach(id => uyari(id, ''));
    $q('#talep-hata').hidden = true;
    $q('.talep-form').hidden = false; $q('#talep-bitti').hidden = true;
}

async function gonder() {
    if (gonderiliyor) return;
    $q('#talep-hata').hidden = true;
    const tel = $q('#talep-tel').value.trim();
    let ilk = null;
    if (!dosyaJpeg) { uyari('talep-drop-uyari', urun.portre ? 'Önce fotoğrafınızı seçin.' : 'Önce görselinizi seçin.', $q('#talep-drop')); ilk = ilk || $q('#talep-drop'); }
    if (!telefonGecerli(tel)) { uyari('talep-tel-uyari', 'Geçerli bir WhatsApp numarası yazın (ör. 0532 123 45 67).', $q('#talep-tel')); ilk = ilk || $q('#talep-tel'); }
    else uyari('talep-tel-uyari', '', $q('#talep-tel'));
    if (!$q('#talep-kvkk').checked) { uyari('talep-kvkk-uyari', 'Devam etmek için onay kutusunu işaretleyin.', $q('#talep-kvkk-wrap')); ilk = ilk || $q('#talep-kvkk-wrap'); }
    if (ilk) { ilk.scrollIntoView({ behavior: 'smooth', block: 'center' }); ayar.olay && ayar.olay('talep_eksik'); return; }

    gonderiliyor = true;
    const btn = $q('#talep-gonder'); btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Gönderiliyor…</span>';
    try {
        const kisiBtn = panel.querySelector('#talep-kisi .active');
        await ayar.gonder({
            urun: urun.id, telefon: tel, ad: $q('#talep-ad').value.trim(), not: $q('#talep-not').value.trim(),
            kisi: urun.portre && kisiBtn ? Number(kisiBtn.dataset.kisi) : 0, foto: dosyaJpeg.replace(/^data:image\/jpeg;base64,/, '')
        });
        try { localStorage.setItem('engrare_talep_tel', tel); } catch (e) { /* özel mod */ }
        $q('#talep-bitti-metin').textContent = `Tasarımınızı hazırlayıp size özel teklif sayfasının bağlantısını en kısa sürede ${tel} numarasına WhatsApp’tan göndereceğiz. Teklif sayfasında 3D önizlemeyi görüp beğenirseniz sipariş verebilirsiniz.`;
        $q('.talep-form').hidden = true; $q('#talep-bitti').hidden = false;
        $q('#talep-bitti').scrollIntoView({ behavior: 'smooth', block: 'center' });
        ayar.olay && ayar.olay(urun.portre ? 'talep_bust' : 'talep_figur');
    } catch (e) {
        const h = $q('#talep-hata');
        const m = e && e.message && /[ğüşıöçĞÜŞİÖÇ]/.test(e.message) ? e.message : 'Talebiniz şu an iletilemedi. Lütfen görselinizi WhatsApp’tan gönderin.';
        h.innerHTML = `${kacis(m)} <a href="${kacis(waAdresi())}" target="_blank" rel="noopener noreferrer" style="color:#128C7E;font-weight:700">WhatsApp’tan gönder</a>`;
        h.hidden = false;
        ayar.olay && ayar.olay('hata_talep');
    } finally {
        gonderiliyor = false; btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> <span>Gönder, teklifimi hazırlayın</span>';
    }
}

function kur() {
    if (panel) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    panel = document.createElement('div');
    panel.className = 'portre-panel talep-panel'; panel.id = 'talep-panel'; panel.hidden = true;
    panel.innerHTML = html();
    const yer = document.getElementById('portre-panel') || document.getElementById('detail-thumbnails');
    yer.parentNode.insertBefore(panel, yer.nextSibling);
    try { const t = localStorage.getItem('engrare_talep_tel'); if (t) $q('#talep-tel').value = t; } catch (e) { /* özel mod */ }

    $q('#talep-file').addEventListener('change', (e) => dosyaSecildi(e.target.files && e.target.files[0]));
    const drop = $q('#talep-drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('surukle'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('surukle'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('surukle'); dosyaSecildi(e.dataTransfer.files && e.dataTransfer.files[0]); });
    $q('#talep-kisi').addEventListener('click', (e) => {
        const b = e.target.closest('[data-kisi]'); if (!b) return;
        panel.querySelectorAll('#talep-kisi [data-kisi]').forEach(x => x.classList.toggle('active', x === b));
    });
    $q('#talep-kvkk').addEventListener('change', () => { if ($q('#talep-kvkk').checked) uyari('talep-kvkk-uyari', '', $q('#talep-kvkk-wrap')); });
    $q('#talep-tel').addEventListener('input', () => { if (telefonGecerli($q('#talep-tel').value)) uyari('talep-tel-uyari', '', $q('#talep-tel')); });
    $q('#talep-gonder').addEventListener('click', gonder);
    $q('#talep-yeni').addEventListener('click', formuSifirla);
}

/* ayar: { gonder(data) -> Promise (callFunction('gorselTalep')), waLink(metin) -> wa.me adresi, fiyatMetni(p) -> '₺859' / '8 cm ₺859 · ...', olay(ad)? } */
export function talepKur(a) { ayar = a; kur(); }
export function talepAc(p) {
    kur();
    if (urun !== p) { const ilk = !urun; urun = p; if (!ilk) formuSifirla(); }
    metinleriYaz();
    panel.hidden = false;
    document.getElementById('product-detail-page').classList.add('talep-acik');
}
export function talepKapat() {
    if (panel) panel.hidden = true;
    const pg = document.getElementById('product-detail-page'); if (pg) pg.classList.remove('talep-acik');
}
