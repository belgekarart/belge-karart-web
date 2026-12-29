// Siteyi `dist/` klasörüne üretir. `--test` birim testlerini, `--tarayici`
// gerçek tarayıcıda açılacak motor sınamasını hazırlar.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ILETISIM, KAYNAK_KOD, SITE, SITE_KAYNAK_KOD } from './ayar.mjs';

const kok = dirname(fileURLToPath(import.meta.url));
const yol = (...p) => join(kok, ...p);

if (process.argv.includes('--test')) {
  rmSync(yol('.test'), { recursive: true, force: true });
  const testler = readdirSync(yol('test')).filter((f) => f.endsWith('.test.ts'));
  await build({
    entryPoints: testler.map((f) => yol('test', f)),
    outdir: yol('.test'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
  });
  const s = spawnSync(process.execPath, ['--test', ...testler.map((f) => yol('.test', f.replace(/\.ts$/, '.mjs')))], {
    stdio: 'inherit',
    cwd: kok,
  });
  process.exit(s.status ?? 1);
}

// connect-src 'none' fetch, XHR, WebSocket ve beacon'ı keser. WebRTC'yi ve sayfa
// yönlendirmesini kesmez; kodda ikisi de kullanılmaz.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

if (process.argv.includes('--tarayici')) {
  await build({ entryPoints: [yol('test/tarayici.ts')], outdir: yol('.tarayici'), bundle: true, format: 'esm' });
  writeFileSync(
    yol('.tarayici/index.html'),
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>çalışıyor</title><script type="module" src="tarayici.js"></script><body>`
  );
  console.log('.tarayici/ hazır; node sunucu.mjs .tarayici');
  process.exit(0);
}

const cikti = yol('dist');
rmSync(cikti, { recursive: true, force: true });
mkdirSync(cikti, { recursive: true });
cpSync(yol('statik'), cikti, { recursive: true });

const ozet = (veri) => createHash('sha256').update(veri).digest('hex').slice(0, 10);
async function paketle(giris, ad, uzanti, { sabitler, ust } = {}) {
  const { outputFiles } = await build({
    entryPoints: [yol(giris)],
    bundle: true,
    minify: true,
    format: uzanti === 'js' ? 'esm' : undefined,
    target: ['chrome100', 'safari15.4', 'firefox100'],
    external: ['*.woff2', './pdf-*.js'],
    define: sabitler,
    banner: ust && { [uzanti]: ust },
    write: false,
  });
  const icerik = outputFiles[0].contents;
  const dosya = `${ad}-${ozet(icerik)}.${uzanti}`;
  writeFileSync(join(cikti, dosya), icerik);
  return dosya;
}
// PDF.js'in taranmış sayfa çözücüleri ve lisansları; sayfa çözücüleri yalnız gerekince çalıştırır.
const pdfJs = (...p) => yol('node_modules/pdfjs-dist', ...p);
const pdfEkleri = ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js'];
mkdirSync(join(cikti, 'pdf-ek'));
for (const ek of pdfEkleri) cpSync(pdfJs('wasm', ek), join(cikti, 'pdf-ek', ek));
writeFileSync(
  join(cikti, 'pdf-ek/lisanslar.txt'),
  [['PDF.js', 'LICENSE'], ...['PDFJS_OPENJPEG', 'OPENJPEG', 'PDFJS_JBIG2', 'JBIG2'].map((a) => [a, `wasm/LICENSE_${a}`])]
    .map(([ad, dosya]) => `===== ${ad} =====\n\n${readFileSync(pdfJs(dosya), 'utf8').trim()}\n`)
    .join('\n')
);
const pdf = await paketle('kaynak/pdf.ts', 'pdf', 'js', { ust: '/*! Mozilla PDF.js, Apache-2.0. Lisans: pdf-ek/lisanslar.txt */' });
const js = await paketle('kaynak/ana.ts', 'belge-karart', 'js', { sabitler: { __PDF_PAKETI__: JSON.stringify(`./${pdf}`) } });
const css = await paketle('kaynak/stil.css', 'stil', 'css');

const kacis = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function sayfaUret(kaynakYolu) {
  const ham = readFileSync(kaynakYolu, 'utf8');
  const bas = ham.match(/^<!--(\{[\s\S]*?\})-->\r?\n/);
  if (!bas) throw new Error(`Sayfa bilgisi yok: ${kaynakYolu}`);
  const bilgi = JSON.parse(bas[1].replaceAll('{{site}}', SITE));
  const goreli = relative(yol('sayfalar'), kaynakYolu).split(sep).join('/');
  const onek = '../'.repeat(goreli.split('/').length - 1);
  const adres = SITE + goreli.replace(/(^|\/)index\.html$/, '$1');
  const anaSayfa = goreli === 'index.html';
  const govde = ham
    .slice(bas[0].length)
    .replaceAll('{{kok}}', onek || './')
    .replaceAll('{{iletisim}}', ILETISIM)
    .replaceAll('{{kaynak}}', KAYNAK_KOD);
  const veri = (bilgi.jsonld ?? []).map(
    (d) =>
      `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...d }).replace(/</g, '\\u003c')}</script>`
  );
  const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>${kacis(bilgi.baslik)}</title>
<meta name="description" content="${kacis(bilgi.aciklama)}">
<link rel="canonical" href="${adres}">
<meta name="theme-color" content="#0e513d">
<meta property="og:type" content="${anaSayfa ? 'website' : 'article'}">
<meta property="og:locale" content="tr_TR">
<meta property="og:title" content="${kacis(bilgi.baslik)}">
<meta property="og:description" content="${kacis(bilgi.aciklama)}">
<meta property="og:url" content="${adres}">
<meta property="og:image" content="${SITE}onizleme.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Numarası siyah kutuyla kapatılmış uydurma bir üyelik kartı">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${onek}ikon-512.png" type="image/png">
<link rel="apple-touch-icon" href="${onek}ikon-512.png">
<link rel="manifest" href="${onek}manifest.webmanifest">
<link rel="preload" href="${onek}plus-jakarta-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${onek}${css}">
${anaSayfa ? `<script type="module" src="${js}"></script>\n` : ''}${veri.join('\n')}
</head>
<body${anaSayfa ? '' : ' class="yazi"'}>
<a class="atla" href="#icerik">İçeriğe geç</a>
<header class="tepe"><a class="marka" href="${onek || './'}">Belge Karart</a><nav aria-label="Rehberler"><a href="${onek}rehber/kimlik-fotografi-gonderirken.html">Ne kapatılmalı?</a><a href="${onek}rehber/kimlik-fotografimi-gonderdim.html">Gönderdim, ne yapayım?</a></nav></header>
<main id="icerik">
${govde}
</main>
<footer class="dip"><p>Belge Karart, ücretsiz ve reklamsızdır. <a href="${SITE_KAYNAK_KOD}">Bu sitenin</a> ve <a href="${KAYNAK_KOD}">Android uygulamasının</a> kaynak kodu açıktır.</p><p><a href="${onek}gizlilik.html">Gizlilik</a> <a href="mailto:${ILETISIM}?subject=Belge%20Karart">Sorun bildirin</a></p></footer>
</body>
</html>
`;
  const hedef = join(cikti, goreli);
  mkdirSync(dirname(hedef), { recursive: true });
  writeFileSync(hedef, html);
  return { adres, goreli };
}

const sayfalar = readdirSync(yol('sayfalar'), { recursive: true })
  .filter((f) => f.endsWith('.html'))
  .map((f) => sayfaUret(yol('sayfalar', f)));

writeFileSync(
  join(cikti, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sayfalar
    .map((s) => `<url><loc>${s.adres}</loc></url>`)
    .join('\n')}\n</urlset>\n`
);
writeFileSync(join(cikti, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
writeFileSync(
  join(cikti, 'manifest.webmanifest'),
  JSON.stringify({
    name: 'Belge Karart',
    short_name: 'Belge Karart',
    lang: 'tr',
    start_url: './',
    display: 'standalone',
    background_color: '#0e513d',
    theme_color: '#0e513d',
    icons: [{ src: 'ikon-512.png', sizes: '512x512', type: 'image/png' }],
  })
);
const altSayfalar = sayfalar.map((s) => s.goreli).filter((g) => g !== 'index.html');
const dosyalar = ['./', ...altSayfalar, js, pdf, ...pdfEkleri.map((e) => `pdf-ek/${e}`), css, 'plus-jakarta-sans.woff2', 'ikon-512.png', 'manifest.webmanifest'];
const surum = ozet(
  dosyalar.join() + ['index.html', ...altSayfalar].map((g) => readFileSync(join(cikti, g), 'utf8')).join('')
);
writeFileSync(
  join(cikti, 'sw.js'),
  readFileSync(yol('kaynak/sw.js'), 'utf8')
    .replace("'__SURUM__'", JSON.stringify(surum))
    .replace("'__DOSYALAR__'", JSON.stringify(dosyalar))
);
// GitHub Pages'in dosyaları Jekyll'den geçirmesini kapatır.
writeFileSync(join(cikti, '.nojekyll'), '');
console.log(`dist/ hazır: ${sayfalar.length} sayfa, ${js}, ${css}`);
