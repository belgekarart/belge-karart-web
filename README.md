# Belge Karart (web)

https://belgekarart.github.io/ sitesinin kaynak kodu.

Kimlik, ehliyet ya da dekont fotoğrafını göndermeden önce gereksiz bilgileri siyah kutuyla kapatır, isterseniz üstüne kime ve ne için verdiğinizi yazar. İşlem tarayıcıda yapılır, fotoğraf cihazınızdan çıkmaz. Ücretsizdir; üyelik, reklam, çerez ve ziyaretçi ölçümü yoktur.

## Fotoğrafın gönderilmediğini nasıl kontrol ederim?

- Sayfayı açın, interneti kapatın ve bir fotoğraf karartın. Çalışmaya devam eder.
- Tarayıcının geliştirici araçlarında Ağ sekmesini açıp fotoğraf seçin. Dışarı giden istek görmezsiniz.
- PDF'i Mozilla'nın PDF.js kütüphanesi (Apache-2.0) okur. Ayrı bir Worker'da değil sayfanın içinde çalıştırılır; böylece aşağıdaki kural ona da uygulanır (`web-surumu/kaynak/pdf.ts`).
- Kodda `web-surumu/build.mjs` içindeki güvenlik kuralına bakın: `connect-src 'none'` fetch, XHR, WebSocket ve beacon isteklerini tarayıcıya kestirir. Bu kural WebRTC'yi ve sayfa yönlendirmesini kesmez; kodda ikisi de kullanılmaz.

## Karartma nasıl çalışır?

- Kutunun altındaki pikseller opak siyahla değiştirilir ve dosya sıfırdan JPEG olarak kodlanır (`web-surumu/kaynak/motor.ts`).
- Çekim yeri, tarih ve cihaz bilgisi çıkan dosyada kalmaz (`web-surumu/kaynak/jpegTemizle.ts`).
- Dosya size verilmeden önce yeniden açılır ve kutuların içi kontrol edilir. Siyah değilse dosya verilmez.

## Sınırlar

- PDF'ten her seferinde bir sayfa açar, sonuç JPEG'dir. Şifreli PDF'i açmaz. İçindeki bir görseli çözemezse ya da form değeri çizilemiyorsa eksik sayfa göstermek yerine hata verir.
- Yazıların yerini gösteren çerçeveler her yazıyı bulamaz. Göndermeden önce sonuca kendiniz bakın.
- Filigran kötüye kullanımı zorlaştırır, engellemez.

## Derleme

Node.js 22.13 ya da üstü gerekir.

```
git clone https://github.com/belgekarart/belge-karart-web
cd belge-karart-web/web-surumu
npm ci
npm test
npm run typecheck
npm run build
```

Site `web-surumu/dist/` klasörüne çıkar. `npm run dev` onu yalnız kendi bilgisayarınızda açar.

`belge-karart-….js`, `pdf-….js` ve `stil-….css` adlarındaki ek, dosya içeriğinin SHA-256 özetinin başıdır. Kendi derlemenizdeki adlar sitedekilerle aynıysa içerik de aynıdır.

## Klasörler

- `web-surumu/`: sitenin kendisi.
- `belge-temizleyici/`: Android uygulamasıyla ortak hesap dosyalarından bu sitenin kullandıkları. Uygulamanın deposu: https://github.com/ertugrulunal9-ui/belge-karart

## Lisans

Kod GNU GPLv3 lisanslıdır ([LICENSE](LICENSE)). Belge Karart adı ve ikonu geliştiriciye (Ertuğrul Ünal) aittir. Plus Jakarta Sans yazı tipi SIL Open Font License 1.1 ile dağıtılır.

Sorun bildirmek için buradan konu açabilir ya da ertugrul@oyunfirsat.com adresine yazabilirsiniz. Gerçek belge fotoğrafı göndermeyin.
