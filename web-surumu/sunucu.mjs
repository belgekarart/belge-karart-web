// Yerel deneme sunucusu: dist/ klasörünü yalnız bu bilgisayara açar.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const kok = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] ?? 'dist');
const KAPI = Number(process.argv[3] ?? 4173);
const TUR = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
};
createServer((istek, yanit) => {
  const yol = decodeURIComponent(new URL(istek.url, 'http://x').pathname);
  let dosya = normalize(join(kok, yol));
  if (dosya !== kok && !dosya.startsWith(kok + sep)) return yanit.writeHead(403).end();
  if (existsSync(dosya) && statSync(dosya).isDirectory()) dosya = join(dosya, 'index.html');
  if (!existsSync(dosya)) return yanit.writeHead(404).end('yok');
  yanit.writeHead(200, { 'content-type': TUR[extname(dosya)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(dosya).pipe(yanit);
}).listen(KAPI, '127.0.0.1', () => console.log(`http://localhost:${KAPI}`));
