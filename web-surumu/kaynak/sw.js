// Sayfanın kendisini saklar ki internet kapalıyken de açılsın.
// Yalnız sitenin kendi dosyaları saklanır; belgeler buraya hiç uğramaz.
const SURUM = '__SURUM__';
const DOSYALAR = '__DOSYALAR__';
const DEPO = `belge-karart-${SURUM}`;

self.addEventListener('install', (olay) => {
  // 'reload': tarayıcının 10 dakikalık önbelleğindeki eski sayfa yeni depoya girmesin.
  const istekler = DOSYALAR.map((u) => new Request(u, { cache: 'reload' }));
  olay.waitUntil(caches.open(DEPO).then((d) => d.addAll(istekler)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (olay) => {
  olay.waitUntil(
    caches
      .keys()
      .then((adlar) =>
        Promise.all(
          adlar.filter((a) => a.startsWith('belge-karart-') && a !== DEPO).map((a) => caches.delete(a))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (olay) => {
  const { request } = olay;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Önce ağ: düzeltmeler hemen ulaşsın. Ağ yoksa saklanan sayfa, o da yoksa ana sayfa.
    olay.respondWith(
      fetch(request).catch(
        async () => (await caches.match(request, { ignoreSearch: true })) ?? Response.redirect('./')
      )
    );
    return;
  }
  olay.respondWith(caches.match(request).then((bulunan) => bulunan ?? fetch(request)));
});
