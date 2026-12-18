// Tayga Görev Sohbeti - panele takılabilen bölüm. Ek paket gerektirmez.
//
//   const gorev = require('./gorev-sohbet')({ onEk: '/gorev', kullaniciBul: (req) => 'Mahmut' });
//   http.createServer(async (req, res) => { if (await gorev(req, res)) return; ... });
//
// onEk         : bölümün açılacağı adres ('' = ana sayfa)
// kullaniciBul : panelin kendi girişi varsa, giriş yapmış kişinin adını döndürür (yoksa null).
//                Verilmezse bölüm kendi ad + şifre girişini kullanır.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const PUBLIC = path.join(__dirname, 'public');
const SAYFALAR = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/uygulama.js': ['uygulama.js', 'text/javascript; charset=utf-8'],
  '/tarih.js': ['tarih.js', 'text/javascript; charset=utf-8'],
  '/stil.css': ['stil.css', 'text/css; charset=utf-8'],
  '/logo.png': ['logo.png', 'image/png'],
};
const DOSYA_SINIRI = 100 * 1024 * 1024;
const OTURUM_SURESI = 30 * 24 * 3600 * 1000;
const HATIRLATMA = 30 * 60 * 1000;

class Hata extends Error {
  constructor(kod, mesaj) { super(mesaj); this.kod = kod; }
}

module.exports = function gorevSohbet({ onEk = '', veriKlasoru = path.join(__dirname, 'veri'), kullaniciBul = null } = {}) {
  const VERI = path.join(veriKlasoru, 'veri.json');
  const DOSYALAR = path.join(veriKlasoru, 'dosyalar');
  fs.mkdirSync(DOSYALAR, { recursive: true });

  // ---------- Veri ----------
  let v = { sonId: 0, kisiler: [], mesajlar: [], gorevler: [], dosyalar: [], oturumlar: [], okundu: {} };
  // Dosya bozuksa hata verip dururuz; üstüne boş veri yazıp kayıtları silmeyiz.
  if (fs.existsSync(VERI)) v = { ...v, ...JSON.parse(fs.readFileSync(VERI, 'utf8')) };

  function kaydet() {
    const metin = JSON.stringify(v);
    const gecici = VERI + '.yeni';
    fs.writeFileSync(gecici, metin);
    // OneDrive dosyayı kısa süre kilitleyebilir; o zaman doğrudan yaz.
    try { fs.renameSync(gecici, VERI); } catch { fs.writeFileSync(VERI, metin); }
  }
  const yeniId = () => ++v.sonId;

  // ---------- Kişiler ----------
  const kisi = (id) => v.kisiler.find((k) => k.id === id);
  const ayniAd = (ad) => v.kisiler.find((k) => k.ad.toLocaleLowerCase('tr') === ad.toLocaleLowerCase('tr'));
  const ozet = (sifre, tuz) => crypto.scryptSync(sifre, tuz, 32).toString('hex');
  const anahtarOzeti = (a) => crypto.createHash('sha256').update(a).digest('hex');

  function metinAl(deger, ad, enFazla, bosOlabilir = false) {
    const m = typeof deger === 'string' ? deger.trim() : '';
    if (!m && !bosOlabilir) throw new Hata(400, `${ad} boş olamaz.`);
    if (m.length > enFazla) throw new Hata(400, `${ad} çok uzun (en fazla ${enFazla} karakter).`);
    return m;
  }
  function sifreAl(s) {
    if (typeof s !== 'string' || s.length < 6 || s.length > 200) throw new Hata(400, 'Şifre en az 6 karakter olmalı.');
    return s;
  }
  function kisiEkle(ad, sifre, yonetici) {
    ad = metinAl(ad, 'Ad', 40);
    if (ayniAd(ad)) throw new Hata(409, 'Bu adda biri zaten var.');
    const tuz = crypto.randomBytes(16).toString('hex');
    const k = { id: yeniId(), ad, yonetici, aktif: true, tuz, sifre: sifre === null ? null : ozet(sifreAl(sifre), tuz) };
    v.kisiler.push(k);
    return k;
  }

  const cerez = (req) => /(?:^|;\s*)gorev_oturum=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  async function benKim(req) {
    if (kullaniciBul) {
      const ad = await kullaniciBul(req);
      if (!ad) return null;
      let k = ayniAd(ad);
      if (!k) { k = kisiEkle(ad, null, v.kisiler.length === 0); kaydet(); yayinla(); }
      return k.aktif ? k : null;
    }
    const a = cerez(req);
    const o = a && v.oturumlar.find((x) => x.anahtar === anahtarOzeti(a) && x.bitis > Date.now());
    const k = o && kisi(o.kisi);
    return k?.aktif ? k : null;
  }
  function oturumAc(res, k) {
    const a = crypto.randomBytes(32).toString('hex');
    v.oturumlar = v.oturumlar.filter((o) => o.bitis > Date.now());
    v.oturumlar.push({ anahtar: anahtarOzeti(a), kisi: k.id, bitis: Date.now() + OTURUM_SURESI });
    res.setHeader('Set-Cookie', `gorev_oturum=${a}; Path=${onEk || '/'}; HttpOnly; SameSite=Strict; Max-Age=${OTURUM_SURESI / 1000}`);
  }
  const denemeler = new Map(); // yanlış şifre sayacı
  const yerelMi = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

  // ---------- Kanallar: 'genel', iki kişinin numarası '3-7' ya da görev chati 'g12' ----------
  const kanalGorevi = (kanal) => (/^g\d+$/.test(kanal) ? v.gorevler.find((g) => g.kanal === kanal) : undefined);
  function uyeMi(kanal, id) {
    const g = kanalGorevi(kanal);
    if (g) return g.uyeler.includes(id) || !!kisi(id)?.hepsiniGor;
    return kanal === 'genel' || (typeof kanal === 'string' && kanal.split('-').includes(String(id)));
  }
  function kanalDenetle(kanal, ben) {
    if (kanal === 'genel' || (kanalGorevi(kanal) && uyeMi(kanal, ben.id))) return kanal;
    const p = typeof kanal === 'string' ? kanal.split('-').map(Number) : [];
    if (p.length !== 2 || !(p[0] < p[1]) || !p.includes(ben.id) || !p.every((i) => kisi(i))) throw new Hata(403, 'Bu sohbete erişiminiz yok.');
    return kanal;
  }

  function dosyaBagla(idler, kanal, ben) {
    if (idler === undefined) return [];
    if (!Array.isArray(idler) || idler.length > 20) throw new Hata(400, 'Dosya listesi geçersiz.');
    const bulunan = idler.map((id) => v.dosyalar.find((d) => d.id === id && d.yukleyen === ben.id && !d.kanal));
    if (bulunan.includes(undefined)) throw new Hata(400, 'Dosya bulunamadı, yeniden ekleyin.');
    for (const d of bulunan) d.kanal = kanal;
    return idler;
  }
  function mesajYaz(kanal, kimden, metin, ek = {}) {
    const m = { id: yeniId(), kanal, kimden, metin, zaman: Date.now(), dosyalar: [], ...ek };
    v.mesajlar.push(m);
    if (kimden) (v.okundu[kimden] ??= {})[kanal] = m.id;
    return m;
  }

  // ---------- Canlı güncelleme ----------
  const baglilar = new Set();
  function yayinla() {
    for (const b of baglilar) b.res.write('data: degisti\n\n');
  }

  function durum(ben) {
    const kanalIds = ['genel', ...v.kisiler.filter((k) => k.id !== ben.id).map((k) => [k.id, ben.id].sort((a, b) => a - b).join('-'))];
    const gorevler = v.gorevler.filter((g) => uyeMi(g.kanal, ben.id));
    kanalIds.push(...gorevler.map((g) => g.kanal));
    const gor = new Set();
    const kanallar = kanalIds.map((id) => {
      const hepsi = v.mesajlar.filter((m) => m.kanal === id);
      const okunan = v.okundu[ben.id]?.[id] || 0;
      const mesajlar = hepsi.slice(-300);
      mesajlar.forEach((m) => m.dosyalar.forEach((d) => gor.add(d)));
      return { id, mesajlar, okunmamis: hepsi.filter((m) => m.id > okunan && m.kimden !== ben.id).length };
    });
    gorevler.forEach((g) => [...g.dosyalar, ...g.teslimDosyalari].forEach((d) => gor.add(d)));
    return {
      ben: ben.id,
      harici: !!kullaniciBul,
      kisiler: v.kisiler.map(({ id, ad, yonetici, aktif, hepsiniGor }) => ({ id, ad, yonetici, aktif, hepsiniGor: !!hepsiniGor, bagli: [...baglilar].some((b) => b.kisi === id) })),
      kanallar,
      gorevler,
      // Yönetici izin verebilsin diye görevlerin yalnız kısa adını görür; mesaj ve dosyalar gelmez.
      yonetim: ben.yonetici ? v.gorevler.map((g) => ({ id: g.id, baslik: kisalt(g.baslik), veren: g.veren, alan: g.alan, uyeler: g.uyeler, durum: g.durum })) : undefined,
      dosyalar: Object.fromEntries(v.dosyalar.filter((d) => gor.has(d.id)).map((d) => [d.id, { ad: d.ad, boyut: d.boyut }])),
    };
  }

  // ---------- Görev kuralları ----------
  const kisalt = (m) => (m.length > 60 ? m.slice(0, 60) + '…' : m);
  const yakinMi = (son) => son !== null && son - Date.now() < HATIRLATMA;
  function sonAl(son) {
    if (son === null || son === undefined) return null; // süresiz görev
    if (!Number.isFinite(son) || son < Date.now() - 60000) throw new Hata(400, 'Son teslim zamanı geçmişte olamaz.');
    return son;
  }
  function gorevVer(ben, g) {
    // İlk etiketlenen görevi yapar; diğer etiketlenenler de chati görür.
    const etiketler = Array.isArray(g.etiketler) ? [...new Set(g.etiketler)] : [];
    if (!etiketler.length || !etiketler.every((i) => kisi(i)?.aktif)) throw new Hata(400, 'Görev vermek için birini @ ile etiketleyin.');
    const baslik = metinAl(g.metin, 'Görev', 4000);
    const son = sonAl(g.son);
    const id = v.sonId + 1, kanal = 'g' + id;
    const dosyalar = dosyaBagla(g.dosyalar, kanal, ben);
    v.gorevler.push({ id: yeniId(), kanal, baslik, veren: ben.id, alan: etiketler[0], uyeler: [...new Set([ben.id, ...etiketler])], son, durum: 'bekliyor', dosyalar, teslimDosyalari: [], teslimNotu: '', zaman: Date.now(), hatirlatildi: yakinMi(son), gecikti: false });
    mesajYaz(kanal, ben.id, '', { gorev: id });
    return kanal;
  }
  function gorevUyeleri(ben, id, uyeler) {
    if (!ben.yonetici) throw new Hata(403, 'Bunu yalnız yönetici yapabilir.');
    const t = v.gorevler.find((x) => x.id === id);
    if (!t) throw new Hata(404, 'Görev bulunamadı.');
    if (!Array.isArray(uyeler) || !uyeler.every((i) => kisi(i))) throw new Hata(400, 'Kişi listesi geçersiz.');
    const yeni = [...new Set([t.veren, t.alan, ...uyeler])];
    const adlar = (l) => l.map((i) => kisi(i).ad).join(', ');
    const eklenen = yeni.filter((i) => !t.uyeler.includes(i)), cikan = t.uyeler.filter((i) => !yeni.includes(i));
    t.uyeler = yeni;
    // Chattekiler kimin eklendiğini bilsin
    if (eklenen.length) mesajYaz(t.kanal, ben.id, '', { olay: `chate ekledi: ${adlar(eklenen)}` });
    if (cikan.length) mesajYaz(t.kanal, ben.id, '', { olay: `chatten çıkardı: ${adlar(cikan)}` });
  }
  function gorevDegistir(ben, id, g) {
    const t = v.gorevler.find((x) => x.id === id);
    if (!t || !uyeMi(t.kanal, ben.id)) throw new Hata(404, 'Görev bulunamadı.');
    const alan = t.alan === ben.id, veren = t.veren === ben.id;
    const bitti = t.durum === 'tamam' || t.durum === 'iptal';
    const izin = (ok) => { if (!ok) throw new Hata(409, 'Bu işlem şu an yapılamaz. Görev değişmiş olabilir.'); };
    const not = metinAl(g.not, 'Not', 2000, true);
    let olay, dosyalar = [];
    switch (g.islem) {
      case 'basla':
        izin(alan && t.durum === 'bekliyor');
        t.durum = 'yapiliyor'; olay = 'işe başladı'; break;
      case 'teslim':
        izin(alan && (t.durum === 'bekliyor' || t.durum === 'yapiliyor'));
        dosyalar = dosyaBagla(g.dosyalar, t.kanal, ben);
        t.teslimDosyalari = dosyalar; t.teslimNotu = not; t.teslimZamani = Date.now();
        t.durum = veren ? 'tamam' : 'teslim'; olay = 'teslim etti'; break;
      case 'onayla':
        izin(veren && !bitti);
        t.durum = 'tamam'; olay = 'görevi bitirdi, chat kapandı'; break;
      case 'ac':
        izin(veren && bitti);
        t.durum = 'yapiliyor'; olay = 'görevi yeniden açtı'; break;
      case 'geri':
        izin(veren && t.durum === 'teslim');
        t.durum = 'yapiliyor'; olay = 'düzeltme istedi'; break;
      case 'iptal':
        izin(veren && !bitti);
        t.durum = 'iptal'; olay = 'görevi iptal etti'; break;
      case 'saat':
        izin(veren && !bitti);
        t.son = sonAl(g.son); t.hatirlatildi = yakinMi(t.son); t.gecikti = false;
        olay = 'son teslim zamanını değiştirdi'; break;
      default: throw new Hata(400, 'Bilinmeyen işlem.');
    }
    mesajYaz(t.kanal, ben.id, not, { olay, dosyalar });
  }

  // Son 30 dakika ve gecikme hatırlatmaları sohbete düşer.
  setInterval(() => {
    let var_ = false;
    for (const t of v.gorevler) {
      if (t.son === null || (t.durum !== 'bekliyor' && t.durum !== 'yapiliyor')) continue;
      const kalan = t.son - Date.now();
      const ad = kisi(t.alan).ad, kisa = kisalt(t.baslik);
      if (kalan <= 0 && !t.gecikti) {
        t.gecikti = t.hatirlatildi = true; var_ = true;
        mesajYaz(t.kanal, 0, `${ad}, görevin süresi doldu: ${kisa}`);
      } else if (kalan > 0 && kalan <= HATIRLATMA && !t.hatirlatildi) {
        t.hatirlatildi = true; var_ = true;
        mesajYaz(t.kanal, 0, `${ad}, teslime ${Math.ceil(kalan / 60000)} dakika kaldı: ${kisa}`);
      }
    }
    if (var_) { kaydet(); yayinla(); }
  }, 15000).unref();
  setInterval(() => { for (const b of baglilar) b.res.write(': \n\n'); }, 25000).unref();

  // ---------- HTTP ----------
  function json(res, kod, veri) {
    res.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(veri));
  }
  async function govde(req) {
    const p = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 100000) throw new Hata(413, 'İstek çok büyük.'); p.push(c); }
    let g;
    try { g = JSON.parse(Buffer.concat(p).toString() || '{}'); } catch { /* aşağıda */ }
    if (!g || typeof g !== 'object') throw new Hata(400, 'İstek okunamadı.');
    return g;
  }

  async function api(req, res, yol, url) {
    const yaz = req.method === 'POST';
    // Başka bir sitenin kullanıcı adına istek göndermesini engelle
    if (yaz && req.headers.origin) {
      let ayni = false;
      try { ayni = new URL(req.headers.origin).host === req.headers.host; } catch { /* geçersiz */ }
      if (!ayni) throw new Hata(403, 'İstek reddedildi.');
    }

    if (!kullaniciBul && yaz && yol === '/kurulum') {
      const g = await govde(req);
      if (v.kisiler.length) throw new Hata(409, 'Kurulum zaten yapılmış.');
      if (!yerelMi(req)) throw new Hata(403, 'İlk kurulum, panelin çalıştığı bilgisayarda yapılmalı.');
      oturumAc(res, kisiEkle(g.ad, sifreAl(g.sifre), true)); kaydet();
      return json(res, 200, {});
    }
    if (!kullaniciBul && yaz && yol === '/giris') {
      const g = await govde(req);
      const ad = String(g.ad || '').trim();
      const iz = req.socket.remoteAddress + '|' + ad.toLocaleLowerCase('tr');
      const d = denemeler.get(iz);
      if (d && d.sayi >= 8 && d.bitis > Date.now()) throw new Hata(429, 'Çok fazla yanlış deneme. 5 dakika sonra tekrar deneyin.');
      const k = ayniAd(ad);
      const dogru = k?.aktif && k.sifre && typeof g.sifre === 'string' && crypto.timingSafeEqual(Buffer.from(ozet(g.sifre, k.tuz)), Buffer.from(k.sifre));
      if (!dogru) {
        if (denemeler.size > 5000) denemeler.clear();
        denemeler.set(iz, { sayi: (d && d.bitis > Date.now() ? d.sayi : 0) + 1, bitis: Date.now() + 5 * 60000 });
        throw new Hata(401, 'Ad veya şifre yanlış.');
      }
      denemeler.delete(iz);
      oturumAc(res, k); kaydet();
      return json(res, 200, {});
    }

    const ben = await benKim(req);
    if (!ben) return json(res, 401, { hata: 'Giriş yapın.', kurulum: !kullaniciBul && !v.kisiler.length, harici: !!kullaniciBul });

    if (!yaz && yol === '/durum') return json(res, 200, durum(ben));
    if (!yaz && yol === '/canli') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      const b = { res, kisi: ben.id };
      baglilar.add(b); yayinla();
      req.on('close', () => { baglilar.delete(b); yayinla(); });
      return;
    }
    const dm = /^\/dosya\/([a-f0-9]{32})$/.exec(yol);
    if (!yaz && dm) {
      const d = v.dosyalar.find((x) => x.id === dm[1]);
      if (!d || !(d.kanal ? uyeMi(d.kanal, ben.id) : d.yukleyen === ben.id)) throw new Hata(404, 'Dosya bulunamadı.');
      const akis = fs.createReadStream(path.join(DOSYALAR, d.id));
      await new Promise((ok, red) => akis.once('open', ok).once('error', () => red(new Hata(404, 'Dosya diskte bulunamadı.'))));
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Content-Length': d.boyut, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.ad).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
      });
      return pipeline(akis, res).catch(() => {});
    }
    if (!yaz) throw new Hata(404, 'Bulunamadı.');

    if (yol === '/dosya') {
      const ad = metinAl(url.searchParams.get('ad'), 'Dosya adı', 200).replace(/[\\/\x00-\x1f]/g, '_');
      const id = crypto.randomBytes(16).toString('hex');
      const hedef = path.join(DOSYALAR, id);
      let boyut = 0;
      try {
        await pipeline(req, async function* (k) {
          for await (const c of k) {
            boyut += c.length;
            if (boyut > DOSYA_SINIRI) throw new Hata(413, 'Dosya 100 MB sınırını aşıyor.');
            yield c;
          }
        }, fs.createWriteStream(hedef));
      } catch (e) { fs.rmSync(hedef, { force: true }); throw e; }
      v.dosyalar.push({ id, ad, boyut, yukleyen: ben.id, kanal: null }); kaydet();
      return json(res, 200, { id, ad, boyut });
    }

    const g = await govde(req);
    let cevap = {};
    const um = /^\/gorev\/(\d+)\/uyeler$/.exec(yol);
    const gm = /^\/gorev\/(\d+)$/.exec(yol);
    if (yol === '/mesaj') {
      const kanal = kanalDenetle(g.kanal, ben);
      const t = kanalGorevi(kanal);
      if (t && (t.durum === 'tamam' || t.durum === 'iptal')) throw new Hata(409, 'Bu görev bitti, chat kapalı.');
      const varDosya = Array.isArray(g.dosyalar) && g.dosyalar.length > 0;
      const metin = metinAl(g.metin, 'Mesaj', 4000, varDosya);
      mesajYaz(kanal, ben.id, metin, { dosyalar: dosyaBagla(g.dosyalar, kanal, ben) });
    } else if (yol === '/gorev') cevap = { kanal: gorevVer(ben, g) };
    else if (um) gorevUyeleri(ben, Number(um[1]), g.uyeler);
    else if (gm) gorevDegistir(ben, Number(gm[1]), g);
    else if (yol === '/okundu') {
      const kanal = kanalDenetle(g.kanal, ben);
      const son = v.mesajlar.findLast((m) => m.kanal === kanal)?.id || 0;
      (v.okundu[ben.id] ??= {})[kanal] = son;
    } else if (yol === '/cikis') {
      const a = cerez(req);
      v.oturumlar = v.oturumlar.filter((o) => !a || o.anahtar !== anahtarOzeti(a));
    } else if (yol === '/sifre' && !kullaniciBul) {
      if (typeof g.eski !== 'string' || ozet(g.eski, ben.tuz) !== ben.sifre) throw new Hata(400, 'Şu anki şifre yanlış.');
      ben.sifre = ozet(sifreAl(g.yeni), ben.tuz);
    } else if (yol === '/kisi') {
      if (!ben.yonetici) throw new Hata(403, 'Bunu yalnız yönetici yapabilir.');
      if (!g.id) kisiEkle(g.ad, kullaniciBul ? null : sifreAl(g.sifre), false);
      else {
        const k = kisi(g.id);
        if (!k) throw new Hata(404, 'Kişi bulunamadı.');
        if (g.aktif !== undefined) {
          if (k.id === ben.id) throw new Hata(400, 'Kendinizi kapatamazsınız.');
          k.aktif = !!g.aktif;
        }
        if (g.sifre !== undefined) k.sifre = ozet(sifreAl(g.sifre), k.tuz);
        if (g.hepsiniGor !== undefined) k.hepsiniGor = !!g.hepsiniGor;
        if (k.id !== ben.id && (g.aktif !== undefined || g.sifre !== undefined)) {
          v.oturumlar = v.oturumlar.filter((o) => o.kisi !== k.id);
          for (const b of baglilar) if (b.kisi === k.id) b.res.end();
        }
      }
    } else throw new Hata(404, 'Bulunamadı.');
    kaydet(); yayinla();
    json(res, 200, cevap);
  }

  return async function isle(req, res) {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return false; }
    if (onEk && url.pathname === onEk) { res.writeHead(302, { Location: onEk + '/' }); res.end(); return true; }
    if (!url.pathname.startsWith(onEk + '/')) return false;
    const yol = url.pathname.slice(onEk.length);
    try {
      if (yol.startsWith('/api/')) { await api(req, res, yol.slice(4), url); return true; }
      const s = SAYFALAR[yol];
      if (!s || req.method !== 'GET') return false;
      const icerik = fs.readFileSync(path.join(PUBLIC, s[0]));
      res.writeHead(200, { 'Content-Type': s[1], 'Cache-Control': 'no-cache' });
      res.end(icerik);
    } catch (e) {
      if (!(e instanceof Hata)) console.error(e);
      if (!res.headersSent) json(res, e.kod && e instanceof Hata ? e.kod : 500, { hata: e instanceof Hata ? e.message : 'Beklenmeyen bir hata oldu.' });
      else res.destroy();
    }
    return true;
  };
};
