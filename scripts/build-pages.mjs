/**
 * Build the GitHub Pages site into ./docs.
 *
 * Pages is static, so the site is: the landing page + the in-browser demo.
 * The full product (accounts, saved audits, Excel working paper, billing)
 * runs on the Node server and is not part of the Pages build.
 */
import { mkdirSync, rmSync, cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'docs');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// 1. demo (self-contained: engine + xlsx reader + styles)
cpSync(join(ROOT, 'public', 'demo'), join(OUT, 'demo'), { recursive: true });

// 2. landing page, with paths rewritten for a static host
let html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
html = html
  .replace('/static/styles.css', 'styles.css')
  .replace(/href="\/app\?signup=1"/g, 'href="demo/"')
  .replace(/href="\/app\?plan=([a-z]+)"/g, 'href="demo/"')
  .replace(/href="\/app"/g, 'href="demo/"')
  .replace(/fetch\('\/api\/me'\)[\s\S]*?\}\)\.catch\(\(\) => \{\}\);/,
    "document.getElementById('navApp').textContent = 'Try the demo';")
  // The static demo runs the engine in the browser; it does not produce the
  // Excel working paper or save audits. Keep the public copy honest.
  .replace('Free: one client, up to 50 employees. No card. Excel working paper included.',
    'Free demo runs in your browser. No account, no card, nothing uploaded.')
  .replace('<li>Full engine and Excel working paper</li>', '<li>Full engine, in your browser</li>')
  .replace('Yes. The trial runs a full audit on one client up to 50 employees and gives you the Excel working paper.',
    'Yes. The demo on this site runs the full engine in your browser on any payroll file. The Excel working paper and saved audits are in the full product, which runs on your own server.')
  .replace('<a class="btn btn-ghost" href="demo/">Start free</a>', '<a class="btn btn-ghost" href="demo/">Try the demo</a>')
  .replace('Choose Starter', 'See the demo').replace('Choose Pro', 'See the demo').replace('Choose Firm', 'See the demo');
writeFileSync(join(OUT, 'index.html'), html, 'utf8');

// 3. styles for the landing page
cpSync(join(ROOT, 'public', 'styles.css'), join(OUT, 'styles.css'));

// 4. small pages-specific notes file
writeFileSync(join(OUT, '.nojekyll'), '', 'utf8');

// 5. sitemap + robots
const base = 'https://srsjony.github.io/wagerule/';
writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`, 'utf8');
writeFileSync(join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  `  <url><loc>${base}</loc><priority>1.0</priority></url>\n` +
  `  <url><loc>${base}demo/</loc><priority>0.9</priority></url>\n` +
  `</urlset>\n`, 'utf8');

console.log('docs/ built:', existsSync(join(OUT, 'index.html')) ? 'ok' : 'FAILED');
