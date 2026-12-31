/* Ürün sayfasındaki arama (SEO) içeriği: etiketler, sıkça sorulan sorular, sekme başlığı ve açıklaması.
   Yalnızca koddaki ürünler (1-5) için; panelden eklenen ürünlerde bölüm gizli kalır, başlık/açıklama genel biçimde üretilir.
   Metinler iş kurallarıyla tutarlı kalmalı (kargo, üretim süresi, iade: mevzuat/sss ve teslimat sayfaları).
   `{boyFiyat}` yer tutucusu sayfada güncel boy fiyatlarıyla doldurulur (myScript.js renderDetailExtras; fiyat panelden değişebilir).
   Bu dosya scripts/build-product-pages.js ile /urun/<ad>/ sayfalarına hazır HTML + JSON-LD olarak da basılır (JavaScript çalıştırmayan
   arama/yapay zekâ tarayıcıları için); metin değişince yayında kendiliğinden güncellenir. */
export const URUN_SEO = {
    1: {
        title: 'Araç İçi Telefon Numaratörü | Kişiye Özel 3D Baskı',
        description: 'Araç içi telefon numaratörü: numaranız sizin seçtiğiniz renkle, kişiye özel 3D baskıyla basılır. Ücretsiz kargo, 3-5 iş günü içinde kargoda.',
        tags: ['araç numaratörü', 'araba telefon numaratörü', 'araç içi numaralık', 'park numaratörü', 'kişiye özel numaratör', '3D baskı', 'arabaya hediye', 'oto aksesuar'],
        faq: [
            ['Numaratörde hangi bilgi yazılır?', 'Araç içinde görünmesini istediğiniz telefon numarası; ürün sayfasında numaranızı yazıp rengi seçtikçe canlı önizlemeyi görürsünüz.'],
            ['Rengi ve yazıyı seçebilir miyim?', 'Evet. Ürün sayfasındaki renk çiftlerinden birini seçersiniz; yazı ve renk siparişte seçtiğiniz gibi basılır.'],
            ['Ne zaman kargoya verilir?', 'Ürün siparişe özel basıldığı için standart üretimde 3-5 iş günü içinde, Öncelikli Üretim seçeneğinde 2-3 iş günü içinde kargoya verilir. Kargo Türkiye genelinde ücretsizdir; kargoda hasar ya da üretim hatası olursa ücretsiz yeniden basılır.'],
            ['Yanlış numara yazdım, değiştirebilir miyim?', 'Üretime başlanmadan önce bize WhatsApp veya e-postayla yazarsanız düzeltiriz. Kişiye özel basıldığı için üretimden sonra değişiklik yapılamaz; siparişten önce numarayı son kez kontrol edin.'],
            ['Numaramı gizleyebilir miyim?', 'Evet. Basarak açılıp kapanan mekanizması sayesinde numaranızı dilediğiniz zaman gizleyebilir, park ettiğinizde tek dokunuşla görünür hale getirebilirsiniz.'],
            ['Araca nasıl yerleştirilir?', 'Ön göğüste veya ön cam önünde kullanıma uygun kompakt gövdeye sahiptir; yüksek kontrastlı kabartma rakamları cam arkasından da net okunur.']
        ]
    },
    2: {
        title: 'Duvara Yapışmalı Kişiye Özel Ad Plakası | Kapı İsimliği',
        description: 'Kapı ve duvar için kişiye özel ad plakası ve isimlik: adınız, logonuz ve renginizle 3D baskı. Ücretsiz kargo, 3-5 iş günü içinde kargoda.',
        tags: ['ad plakası', 'kapı isimliği', 'kişiye özel isimlik', 'duvar isimliği', 'ofis kapı isimliği', 'logolu isimlik', '3D baskı', 'ev hediyesi'],
        faq: [
            ['Plakaya hangi yazı ve logo konabilir?', 'İsim ya da firma adınızı yazar, isterseniz logonuzu yüklersiniz (SVG, PNG, WebP veya JPEG, 5 MB’tan küçük). Arka planı saydam PNG/WebP ya da SVG en iyi sonucu verir.'],
            ['Duvara nasıl yapışır?', 'Plaka duvara yapışmalı olacak şekilde tasarlanmıştır; pürüzsüz ve temiz bir yüzeye uygulayın.'],
            ['Renk seçebilir miyim?', 'Evet. Ürün sayfasındaki renk çiftlerinden birini seçersiniz ve canlı önizlemede sonucu görürsünüz.'],
            ['Ne zaman kargoya verilir?', 'Standart üretimde 3-5 iş günü, Öncelikli Üretim seçeneğinde 2-3 iş günü içinde kargoya verilir; kargo ücretsizdir.']
        ]
    },
    3: {
        title: 'QR Kodlu Kartvizit Standı | Sosyal Medya & Masa Standı',
        description: 'Sosyal medya QR kodlu, kişiye özel kartvizit standı: Instagram, WhatsApp ve web sitenizi tek taramayla paylaşın. Ücretsiz kargo, 3-5 iş günü içinde kargoda.',
        tags: ['kartvizit standı', 'QR kodlu kartvizitlik', 'sosyal medya standı', 'QR masa standı', 'kişiye özel kartvizitlik', 'Instagram QR standı', 'işletme hediyesi', '3D baskı'],
        faq: [
            ['Standa hangi QR kodlar konabilir?', 'Instagram, WhatsApp, web siteniz gibi sosyal medya bağlantılarınız QR koda dönüştürülür; ürün sayfasında bağlantıyı girdikçe önizleme güncellenir. Logonuzu da ekleyebilirsiniz.'],
            ['Kartvizitlerle uyumlu mu?', 'Evet, standart kartvizitlerle (8.5 x 5.5 cm) uyumludur; bölme başına yaklaşık 40 kart alır.'],
            ['QR kod silinir mi, malzemesi nedir?', 'Hayır. Stand darbeye dayanıklı, yıkanabilir sert biyo-polimer (PLA) malzemeden üretilir. QR kod yüzeye yapıştırılmaz, 3D katmanlı olarak basılır; tüm telefon kameralarıyla anında okunur, silinmez ve soyulmaz.'],
            ['Ne zaman kargoya verilir?', 'Standart üretimde 3-5 iş günü, Öncelikli Üretim seçeneğinde 2-3 iş günü içinde kargoya verilir; kargo ücretsizdir. Kargoda hasar ya da üretim hatası olursa ücretsiz yeniden basılır.']
        ]
    },
    4: {
        title: 'Fotoğraftan Kişiye Özel 3D Portre Büst | Ücretsiz 3D Önizleme',
        description: 'Fotoğrafınızı yükleyin, ücretsiz 3D önizlemenizi hazırlayıp WhatsApp’tan gönderelim; beğenince üretelim. Kişiye özel kaideli büst, ücretsiz kargo.',
        tags: ['fotoğraftan 3D büst', '3D portre büst', 'anında 3D önizleme', 'yapay zekâ ile büst', 'kişiye özel büst', 'çift büst', 'arkadaş büstü', 'sevgiliye hediye', 'yıldönümü hediyesi', '3D baskı figür'],
        faq: [
            ['Fotoğraftan 3D büst nasıl hazırlanıyor?', 'Fotoğrafınızı ürün sayfasına yüklersiniz; açık kaynaklı yapay zekâ modeli doğrudan kendi yerel sunucumuzda fotoğraftan kaideli, stilize bir 3D büst modeli hazırlar. Sonucu aynı sayfada döndürerek görür, beğenirseniz sepete eklersiniz. Büstünüzü İstanbul’da 3D yazıcıda basıp kargoya veriyoruz.'],
            ['3D önizleme ne kadar sürede hazır olur?', 'Büstünüz genellikle yaklaşık 1,5 dakikada hazırlanır. Önizleme hazır olunca "Daha ayrıntılısını üret" ile aynı büstün "Yüksek Kalite" sürümünü alabilirsiniz; bu yaklaşık 2-2,5 dakika sürer. Sırada başka üretim varsa ekranda bekleme süresi gösterilir. Önizleme ekranında beklerken sayfayı kapatsanız da üretim sürer; giriş yaparsanız büstleriniz hesabınıza da kaydedilir.'],
            ['Ödeme yapmadan önce görebilir miyim, denemek ücretli mi?', 'Evet, büstünüzü ödeme yapmadan önce 3D olarak döndürüp incelersiniz. Denemek ücretsizdir ve üyelik gerekmez (giriş yapmadan günde 3 deneme, üye girişiyle daha fazla). Yalnızca sepete eklediğiniz büst üretilir.'],
            ['Arkadaşımla ya da ailemle çift büst yaptırabilir miyim?', 'Evet. Çift büst, aynı fotoğraftaki iki kişiden yapılır: sevgililer, arkadaşlar, kardeşler ya da anne-çocuk. İki kişinin de yüzünün net göründüğü tek bir fotoğraf yükleyin; iki kişi algılandığında çift büst hazırlanır.'],
            ['Hangi fotoğraf uygundur?', 'Yüzün net göründüğü, iyi ışıkta çekilmiş, önden ya da hafif yandan bir fotoğraf en iyi sonucu verir. Çift büst için iki kişinin de göründüğü tek bir fotoğraf yükleyin.'],
            ['Büst fotoğraftaki gibi mi çıkar?', 'Büst fotoğrafınızdaki kişiye benzer ama stilize bir yorumdur, birebir kopya değildir. Sakal, dantel, ince saç telleri gibi çok küçük ayrıntılar 3D baskıda yumuşar. Sonuç beğenilmezse başka bir tane deneyebilir ya da farklı bir fotoğraf yükleyebilirsiniz.'],
            ['Büstün ölçüsü ve rengi ne?', 'Büstlerimiz kaide dahil 10 cm, 12 cm, 15 cm ve 18 cm boy seçenekleriyle üretilir ({boyFiyat}). Gözlük, sakal veya kıvırcık saç gibi ince detayların daha belirgin görünmesi için 12 cm ve üzeri boylar önerilir. Büst, seçtiğiniz tek baskı rengiyle (Kil Beyazı, Gri, Terrakota ya da Siyah) basılır.'],
            ['Hangi malzemeyle ve hangi baskı hassasiyetiyle üretiliyor?', 'Büstlerimiz boyasız, yüksek kaliteli mat Porima PLA ile üretilir; reçine gibi kırılgan değil, tok ve dayanıklıdır. Standart 0,12 mm sabit katman yerine, yüksek kalite için özel optimize ettiğimiz 0,08 mm ile 0,20 mm arasında değişken katman kalınlığı formülüyle basıyoruz. Bu özel formül sayesinde yüz hatları, gözlük ve saç kıvrımları gibi ince bölgelerde 0,08 mm hassasiyet yakalarken gövdede pürüzsüz ve sağlam bir yüzey elde ediyoruz; bu teknik fark Engrare’i benzer 3D baskı işletmelerinden öne çıkarır. Sayfadaki ürün görselleri bilgisayar çizimi (render) değil, kendi 3D yazıcılarımızdan çıkmış gerçek baskı fotoğraflarıdır.'],
            ['Hediye olarak başka bir adrese gönderebilir miyim?', 'Evet. Ödeme sayfasında teslimat adresine hediyeyi alacak kişinin adını ve adresini yazın, “Hediye olarak gönder” kutusunu işaretleyip karta yazılacak notu ve adınızı ekleyin. Büst doğrudan o adrese gönderilir.'],
            ['Kargoda kırılırsa ne olur?', 'Kargoda hasar ya da üretim hatası durumunda kargo tutanağı veya fotoğrafla bize ulaşmanız yeterlidir; büstünüz ücretsiz olarak yeniden basılıp gönderilir.'],
            ['Fotoğrafım ne olur? Yurt dışına veya başka şirketlere gönderiliyor mu?', 'Hayır. Açık kaynaklı 3D modelleme yazılımı (Tencent Hunyuan açık kaynak modeli dahil) doğrudan kendi yerel sunucumuzda çalışır; fotoğrafınız Tencent’e veya başka bir üçüncü taraf yapay zekâ bulutuna gönderilmez ve model eğitiminde kullanılmaz. Yalnızca büstünüzü hazırlamak için işlenir; sipariş vermezseniz en geç 7 gün içinde silinir, sipariş verdiyseniz üretim ve iade süreleri için en fazla 120 gün saklanır.'],
            ['Ne zaman kargoya verilir? İade var mı?', 'Ürün siparişe özel basıldığı için standart üretimde 3-5 iş günü, Öncelikli Üretim seçeneğinde 2-3 iş günü içinde kargoya verilir; kargo ücretsizdir. Kişiye özel üretildiği için cayma hakkı kapsamı dışındadır; ancak kargoda kırık/hasar veya baskı hatası oluşursa fotoğrafını iletmeniz yeterlidir, ücretsiz olarak yeniden basıp gönderiyoruz.']
        ]
    },
    5: {
        title: 'Kişiye Özel Renkli 3D Figür | Ücretsiz 3D Önizleme',
        description: 'Görselinizi yükleyin, ücretsiz renkli 3D önizlemenizi hazırlayıp WhatsApp’tan gönderelim; beğenince üretelim. Kaideli 3D figür, ücretsiz kargo.',
        tags: ['3D figür', 'yapay zekâ figür', 'kişiye özel figür', 'renkli 3D baskı', 'karakter figürü', 'oyun karakteri figürü', 'masaüstü figür', 'hediye figür', 'arkadaşa hediye', 'oyuncak figür'],
        faq: [
            ['Figür nasıl hazırlanıyor?', 'Figürünüzü tek cümlelik bir tarifle (prompt) anlatırsınız ya da bir görsel yüklersiniz; yapay zekâ yaklaşık 5-5,5 dakikada renkli, kaideli bir 3D model hazırlar; beğendiğiniz figürün daha ayrıntılı "Yüksek Kalite" sürümü 6-6,5 dakika sürer. Modeli ürün sayfasında döndürerek incelersiniz, beğenirseniz boyunu seçip sepete eklersiniz. Denemek ücretsizdir ve üyelik gerekmez (günde 3 tasarım); sayfayı kapatsanız da üretim arka planda sürer, giriş yaparsanız tasarımlarınız hesabınıza kaydedilir.'],
            ['Fiyatı ne kadar, boya göre değişiyor mu?', 'Evet, fiyat seçtiğiniz boya (kaide dahil yükseklik) göre değişir: {boyFiyat}. Fiyata kargo dahildir, ek ücret çıkmaz. Boyu tasarımdan sonra ürün sayfasında seçersiniz; sepette de değiştirebilirsiniz.'],
            ['Hangi boyu seçmeliyim?', '10 cm standart koleksiyon figürü (çay bardağı), 12 cm orta-büyük raf boyu, 15 cm telefon boyu kadardır. Masaüstü ve hediye için 10-12 cm en dengeli seçimdir; 15 cm vitrin ve koleksiyon için idealdir. Eni ve derinliği figürün şekline göre değişir.'],
            ['Oyun, film ya da çizgi film karakteri yaptırabilir miyim?', 'Telif hakları nedeniyle hazır bir karakterin birebir kopyasını basmıyoruz. Bunun yerine karakterin adını değil görünüşünü yazın (ör. “altın zırhlı, kalkanlı, kızıl saçlı kadın savaşçı”); yapay zekâ size oyun karakteri havasında özgün bir figür tasarlar. Gerçek kişilerin ve ünlülerin benzerini de istemeyin.'],
            ['Kaidesine isim ya da not yazdırabilir miyim?', 'Evet, ücretsiz. Figürünüzü tasarladıktan sonra WhatsApp’tan bize yazın; kaideye isim, tarih gibi kısa bir yazı ekleyip size özel sipariş bağlantısı göndeririz, fiyat değişmez. Yazı, kaidenin önüne kabartma olarak basılır.'],
            ['Boyalı mı, renkler nasıl veriliyor?', 'Boya kullanılmaz; figür doğrudan renkli PLA filamentle (Porima PLA) en çok 4 renkle basılır. Önizlemede gördüğünüz renkler basılacak renklerdir ve baskıdan önce ekibimiz modeli kontrol eder. Göz bebeği, ince çizgi gibi çok küçük renkli ayrıntılar en yakın renge karışabilir.'],
            ['Hangi görseli yükleyebilirim?', 'Fotoğraf, çizim ya da 3D görsel olabilir: yapay zekâ görseli önce sade renkli bir oyuncak figür karakterine dönüştürür (kadrajda ayaklar yoksa bacakları tamamlar), sonra 3D modele çevirir. Tek bir karakterin ya da nesnenin olduğu görsel en iyi sonucu verir. Tarif yazarken de sahne/arka plan (orman, deniz) yazmayın. Telifli ya da ünlü karakterlerin ve gerçek kişilerin benzerini istemeyin. Yüklediğiniz görsel açık kaynaklı modelle doğrudan kendi yerel sunucumuzda işlenir; üçüncü taraf yapay zekâ bulutlarına gönderilmez ve siparişe dönmezse 7 gün içinde silinir.'],
            ['Arkadaşıma hediye olarak doğrudan gönderebilir miyim?', 'Evet. Figürü tasarlayıp beğendikten sonra sepete ekleyin; ödeme sayfasında teslimat adresine hediyeyi alacak kişinin adını ve adresini yazın, “Hediye olarak gönder” kutusunu işaretleyip karta yazılacak notu ve adınızı ekleyin. Figür doğrudan arkadaşınızın adresine gönderilir.'],
            ['Neredesiniz, kargo nasıl?', 'Üretimimiz İstanbul’dadır; Türkiye’nin her iline kargoyla gönderiyoruz ve kargo ücretsizdir. Kart (iyzico güvenli ödeme) ya da havale ile ödeyebilirsiniz.'],
            ['Kargoda kırılırsa ne olur?', 'Kargoda hasar ya da üretim hatası durumunda kargo tutanağı veya fotoğrafla bize ulaşmanız yeterlidir; figürünüz ücretsiz olarak yeniden basılıp gönderilir.'],
            ['Ne zaman kargoya verilir?', 'Figür siparişe özel basıldığı için standart üretimde 3-5 iş günü, Öncelikli Üretim seçeneğinde 2-3 iş günü içinde kargoya verilir; 15 cm’de baskı daha uzun sürdüğünden 1-2 iş günü uzayabilir. Kişiye özel üretildiği için cayma hakkı kapsamı dışındadır.']
        ]
    }
};

/* Ortak HTML / JSON-LD üreticileri: ürün sayfası (myScript.js renderDetailExtras) ve yayın betiği (build-product-pages.js, /urun/<ad>/
   hazır HTML'i) AYNI çıktıyı üretsin diye burada. `boy` = {boyFiyat} yerine yazılacak metin (boysuz üründe boş). */
const seoEsc = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const boyYaz = (metin, boy) => metin.replace('{boyFiyat}', boy || '');

export const seoTagsHtml = (seo) => (seo && seo.tags ? seo.tags.map(t => `<span>${seoEsc(t)}</span>`).join('') : '');
export const seoFaqHtml = (seo, boy) => (seo && seo.faq ? seo.faq.map(([q, a]) => `<details class="faq-item"><summary>${seoEsc(q)}</summary><p>${seoEsc(boyYaz(a, boy))}</p></details>`).join('') : '');
// Google FAQPage yapısal verisi (görünen SSS ile birebir aynı metin)
export function seoFaqLd(seo, boy) {
    if (!seo || !seo.faq || !seo.faq.length) return null;
    return {
        '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: seo.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: boyYaz(a, boy) } }))
    };
}
/* Gerçek müşteri baskıları (veri odaklı): fotoğraf ve kısa müşteri notu eklemek için ilgili ürünün dizisine öğe ekleyin.
   Boş bırakıldığında bölüm otomatik gizlenir (sahte/yer tutucu yorum gösterilmez).
   Örnek:
   { img: '/content/products/4/teslimat-1.webp', alt: 'Kil beyazı 12 cm portre büst teslimat fotoğrafı', not: 'Hediye olarak yaptırdık, yüz benzerliği çok iyi çıktı.', ad: 'M.K.', etiket: '12 cm · Kil Beyazı' }
*/
export const GERCEK_BASKILAR = {
    4: [],
    5: []
};

export function gercekBaskilarHtml(urunId) {
    const liste = GERCEK_BASKILAR[Number(urunId)] || [];
    if (!liste.length) return '';
    return liste.map(item => `<article class="gb-kart">
        ${item.img ? `<div class="gb-foto"><img src="${seoEsc(item.img)}" alt="${seoEsc(item.alt || 'Gerçek müşteri baskısı')}" loading="lazy" decoding="async"></div>` : ''}
        <div class="gb-icerik">
            ${item.not ? `<p class="gb-not">“${seoEsc(item.not)}”</p>` : ''}
            <div class="gb-alt">${item.ad ? `<b>${seoEsc(item.ad)}</b>` : ''}${item.etiket ? `<span>${seoEsc(item.etiket)}</span>` : ''}</div>
        </div>
    </article>`).join('');
}

// Ürün sayfasından ilgili rehbere doğal iç bağlantı
export const URUN_REHBERLER = {
    1: { url: '/rehber/arac-ici-numarator-nedir-nasil-kullanilir/', baslik: 'Araç İçi Numaratör Nedir, Nasıl Kullanılır?' },
    3: { url: '/rehber/qr-kodlu-kartvizit-standi-nasil-secilir/', baslik: 'QR Kodlu Kartvizit Standı Nasıl Seçilir?' },
    4: { url: '/rehber/fotograftan-3d-bust-yaptirma/', baslik: 'Fotoğraftan 3D Büst Yaptırma Rehberi' },
    5: { url: '/rehber/kisiye-ozel-3d-figur-yaptirma/', baslik: 'Kişiye Özel 3D Figür Yaptırma Rehberi' }
};

// Ürünün içerik sayfası (arama motorlarına verilen asıl adres; build-product-pages.js yalnız koddaki ürünler (1-9) için üretir)
export const urunSayfaYolu = (p, slug) => (p && p.id < 10 ? `/urun/${slug}/` : `/?detail=${slug}`);
