// Deneme ekranı: üç kişi bir arada, şifresiz.  node deneme.js
// Yalnız bu bilgisayardan açılır. Her başlatmada sıfırdan başlar, gerçek verilere dokunmaz.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PORT = 4211;
const KISILER = { yusuf: 'Yusuf Akdeniz', mehmet: 'Mehmet', ayse: 'Ayşe' }; // ilk giren (Yusuf) yönetici olur

const gorev = require('./gorev-sohbet')({
  onEk: '/gorev',
  veriKlasoru: fs.mkdtempSync(path.join(os.tmpdir(), 'gorev-deneme-')),
  // Her çerçeve aynı sunucuya ayrı bir adla bağlanır; kişi adresten anlaşılır.
  kullaniciBul: (req) => KISILER[(req.headers.host || '').split('.localhost')[0]] || null,
});

const cerceve = (k) => `<iframe id="${k}" title="${KISILER[k]}" src="http://${k}.localhost:${PORT}/gorev/"></iframe>`;
const SAYFA = `<!DOCTYPE html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Görev sohbeti denemesi</title>
<style>
body{margin:0;height:100dvh;display:grid;grid-template:auto minmax(0,1fr)/1fr 1fr;gap:0 10px;background:#141213;color:#fff;font:15px/1.4 "Segoe UI",sans-serif}
header{padding:8px 14px;display:flex;gap:8px;align-items:center;min-height:34px}
button{font:inherit;color:#fff;background:none;border:1px solid #6b6465;border-radius:6px;padding:4px 12px;cursor:pointer}
button[aria-pressed=true]{background:#fff;color:#141213}
iframe{display:block;width:100%;height:100%;border:0;background:#f3f1ef}
[hidden]{display:none!important}
button span{background:#e5161d;color:#fff;border-radius:10px;padding:0 7px;margin-left:6px;font-size:12px;font-weight:700}
</style>
<header><b>Yusuf Akdeniz (yönetici)</b></header>
<header><button data-k="mehmet" aria-pressed="true">Mehmet</button><button data-k="ayse" aria-pressed="false">Ayşe</button></header>
${cerceve('yusuf')}<div>${cerceve('mehmet')}${cerceve('ayse').replace('<iframe', '<iframe hidden')}</div>
<script>
document.querySelectorAll('button').forEach((b) => b.onclick = () => document.querySelectorAll('button').forEach((x) => {
  x.setAttribute('aria-pressed', x === b); document.getElementById(x.dataset.k).hidden = x !== b;
}));
// Gizli ekrandaki kişiye bir şey gelince düğmesinde sayı çıkar
addEventListener('message', (e) => {
  const b = [...document.querySelectorAll('button')].find((x) => document.getElementById(x.dataset.k).contentWindow === e.source);
  const n = Number(e.data?.gorevOkunmamis);
  if (!b || !Number.isFinite(n)) return;
  b.querySelector('span')?.remove();
  if (n) { const s = document.createElement('span'); s.textContent = n; b.append(s); }
});
</script></html>`;

// Kişiler sırayla oluşsun: Yusuf yönetici
async function kisileriAc() {
  for (const k of Object.keys(KISILER)) {
    await new Promise((ok) => http.get({ host: '127.0.0.1', port: PORT, path: '/gorev/api/durum', headers: { host: `${k}.localhost:${PORT}` } }, (r) => r.resume().on('end', ok)));
  }
  console.log(`Deneme ekranı: http://localhost:${PORT}`);
}
http.createServer(async (req, res) => {
  if (await gorev(req, res)) return;
  res.writeHead(req.url === '/' ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(req.url === '/' ? SAYFA : 'Sayfa bulunamadı');
}).listen(PORT, '127.0.0.1', kisileriAc);
