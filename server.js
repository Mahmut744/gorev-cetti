// Görev sohbetini tek başına çalıştırır:  node server.js
const http = require('http');
const os = require('os');
const PORT = Number(process.env.PORT) || 4200;
const gorev = require('./gorev-sohbet')({ veriKlasoru: process.env.VERI || undefined });

http.createServer(async (req, res) => {
  if (await gorev(req, res)) return;
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Sayfa bulunamadı');
}).listen(PORT, process.env.ADRES || '0.0.0.0', () => {
  console.log(`\n  Tayga Görev Sohbeti çalışıyor\n\n  Bu bilgisayar : http://localhost:${PORT}`);
  if (!process.env.ADRES) for (const a of Object.values(os.networkInterfaces()).flat())
    if (a.family === 'IPv4' && !a.internal) console.log(`  Aynı ağdakiler: http://${a.address}:${PORT}`);
  console.log('\n  Kapatmak için bu pencereyi kapatın.\n');
});
