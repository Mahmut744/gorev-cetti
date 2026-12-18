const $ = (id) => document.getElementById(id);
const API = 'api';
let D = null;               // sunucudan gelen son durum
let kanal = 'genel';
let taraf = 'alan';
let akis = null;
let kurulum = false;
let sonMesaj = null;        // bildirim için görülen en büyük mesaj numarası
const taslaklar = {};       // kanal -> yazılmakta olan mesaj

// ---------- Yardımcılar ----------
function h(etiket, ozellik = {}, ...cocuk) {
  const e = document.createElement(etiket);
  for (const [k, d] of Object.entries(ozellik)) {
    if (d === undefined || d === null || d === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), d);
    else e.setAttribute(k, d === true ? '' : d);
  }
  e.append(...cocuk.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
async function iste(yol, govde) {
  let r;
  try {
    r = await fetch(API + yol, govde === undefined ? {} : govde instanceof File ? { method: 'POST', body: govde }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) });
  } catch { throw new Error('Panele ulaşılamıyor. Bağlantınızı kontrol edin.'); }
  const c = await r.json().catch(() => ({}));
  if (r.status === 401 && yol !== '/giris') girisGoster(c);
  if (!r.ok) throw new Error(c.hata || 'İşlem yapılamadı.');
  return c;
}
const kisi = (id) => D.kisiler.find((k) => k.id === id) || { ad: '?' };
const karsi = (k) => k.split('-').map(Number).find((i) => i !== D.ben);
const gorevi = (k) => D.gorevler.find((g) => g.kanal === k); // kanal bir görev chatiyse görevi
const kanalAdi = (k) => (k === 'genel' ? 'Genel' : gorevi(k)?.baslik || kisi(karsi(k)).ad);
const adlar = (idler) => {
  const l = idler.map((i) => (i === D.ben ? 'siz' : kisi(i).ad)).sort((a, b) => (b === 'siz') - (a === 'siz'));
  return l.length > 1 ? `${l.slice(0, -1).join(', ')} ve ${l.at(-1)}` : l[0];
};
// Bir chati görenler: üyeler + yöneticinin "tüm görevleri görür" dediği kişiler
const gorenler = (uyeler) => [...new Set([...uyeler, ...D.kisiler.filter((k) => k.aktif && k.hepsiniGor).map((k) => k.id)])];
const harfler = (ad) => ad.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toLocaleUpperCase('tr');
const saat = (t) => new Date(t).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' });
function gunFarki(t) {
  return Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
}
function gunAdi(t) {
  const f = gunFarki(t);
  if (f === 0) return 'Bugün';
  if (f === 1) return 'Yarın';
  if (f === -1) return 'Dün';
  return new Date(t).toLocaleDateString('tr', { day: 'numeric', month: 'long', weekday: f > 1 && f < 7 ? 'long' : undefined });
}
const yerel = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const boyut = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB');
const sonYazi = (g) => (g.son === null ? 'Süresiz' : `${gunAdi(g.son)} ${saat(g.son)}`);
const acik = (g) => g.durum !== 'tamam' && g.durum !== 'iptal';
const geciken = (g) => (g.durum === 'bekliyor' || g.durum === 'yapiliyor') && g.son !== null && g.son < Date.now();

function bildir(metin, tikla) {
  const b = h('button', { onclick: () => { b.remove(); tikla?.(); } }, metin);
  $('bildirimler').append(b);
  setTimeout(() => b.remove(), 7000);
}
async function dene(is, dugme) {
  if (dugme) dugme.disabled = true;
  try { await is(); return true; } catch (e) { bildir(e.message); return false; }
  finally { if (dugme) dugme.disabled = false; }
}
function dosyaListesi(idler) {
  return h('ul', { class: 'dosyalar' }, idler.map((id) => {
    const d = D.dosyalar[id];
    return d && h('li', {}, h('a', { href: `${API}/dosya/${id}`, download: d.ad }, d.ad), h('small', {}, boyut(d.boyut)));
  }));
}

// ---------- Giriş ----------
function girisGoster(c) {
  akis?.close(); akis = null; sonMesaj = null;
  $('uygulama').hidden = true; $('giris').hidden = false; $('yeniGorevler').replaceChildren();
  kurulum = !!c.kurulum;
  const f = $('girisForm');
  f.querySelectorAll('label, button').forEach((e) => { e.hidden = !!c.harici; });
  $('girisAciklama').textContent = c.harici ? 'Görevleri görmek için önce panele giriş yapın.'
    : kurulum ? 'İlk kurulum: yönetici hesabınızı oluşturun. Ekip arkadaşlarınızı sonra ekleyeceksiniz.' : 'Görev sohbetine girin.';
  f.elements.sifre.autocomplete = kurulum ? 'new-password' : 'current-password';
  f.querySelector('button').textContent = kurulum ? 'Hesabı oluştur' : 'Giriş yap';
}
$('girisForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, hata = f.querySelector('.hata'), d = f.querySelector('button');
  hata.textContent = ''; d.disabled = true;
  try {
    await iste(kurulum ? '/kurulum' : '/giris', { ad: f.elements.ad.value, sifre: f.elements.sifre.value });
    location.reload();
  } catch (x) { hata.textContent = x.message; d.disabled = false; }
});

// ---------- Veri akışı ----------
let cekiliyor = null, tekrar = false;
function yenile() {
  if (cekiliyor) { tekrar = true; return cekiliyor; }
  cekiliyor = (async () => {
    try { do { tekrar = false; D = await iste('/durum'); } while (tekrar); } finally { cekiliyor = null; }
    yeniMesajlar();
    ciz();
  })();
  return cekiliyor;
}
function yeniMesajlar() {
  const hepsi = D.kanallar.flatMap((k) => k.mesajlar);
  if (sonMesaj !== null) {
    for (const m of hepsi.filter((x) => x.id > sonMesaj && x.kimden !== D.ben)) {
      if (m.kanal === kanal && !document.hidden && sohbetGorunur()) continue;
      const g = gorevi(m.kanal), kim = m.kimden ? kisi(m.kimden).ad : '';
      let yazi = m.gorev ? `${kim} ${g.alan === D.ben ? 'sizi etiketledi' : 'yeni görev açtı'}: ${g.baslik}`
        : m.olay ? `${kim} ${m.olay}${g ? ` (${g.baslik})` : ''}` : kim ? `${kim}: ${m.metin || 'dosya gönderdi'}` : m.metin;
      if (yazi.length > 140) yazi = yazi.slice(0, 140) + '…';
      if (!m.gorev) bildir(yazi, () => kanalAc(m.kanal)); // yeni görev üstteki şeritte kalıcı durur
      ses();
      if (document.hidden && window.Notification?.permission === 'granted') {
        const n = new Notification('Tayga Görev Sohbeti', { body: yazi, icon: 'logo.png', tag: 'gorev' + m.id });
        n.onclick = () => { window.focus(); kanalAc(m.kanal); n.close(); };
      }
    }
  }
  sonMesaj = hepsi.reduce((b, m) => Math.max(b, m.id), 0);
}
let sesAygiti = null;
addEventListener('pointerdown', () => { sesAygiti ??= new AudioContext(); }, { once: true }); // tarayıcı sesi ilk tıklamadan sonra açar
function ses() {
  if (!sesAygiti) return;
  const o = sesAygiti.createOscillator(), k = sesAygiti.createGain(), t = sesAygiti.currentTime;
  o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(880, t + 0.12);
  k.gain.setValueAtTime(0.12, t); k.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
  o.connect(k).connect(sesAygiti.destination); o.start(t); o.stop(t + 0.4);
}
async function basla() {
  await yenile();
  $('uygulama').hidden = false;
  taslakYukle(); ciz(); sonaKaydir();
  akis = new EventSource(API + '/canli');
  akis.onmessage = () => yenile().catch(() => {});
  akis.onerror = () => { if (akis?.readyState === EventSource.CLOSED) yenile().catch(() => {}); };
}
const sohbetGorunur = () => $('sohbet').offsetParent !== null;
function okunduYap() {
  const k = D.kanallar.find((x) => x.id === kanal);
  if (k?.okunmamis && !document.hidden && sohbetGorunur()) { k.okunmamis = 0; iste('/okundu', { kanal }).catch(() => {}); }
}
document.addEventListener('visibilitychange', () => { if (D && !document.hidden) ciz(); });
addEventListener('resize', () => { if (D) ciz(); }); // gizli bölüm yeniden açılınca okundu ve sayılar güncellensin
setInterval(() => { if (D && !document.hidden) gorevleriCiz(); }, 30000); // gecikmeler kendiliğinden görünsün

// ---------- Çizim ----------
function ciz() {
  if (!D.kanallar.some((k) => k.id === kanal)) { kanal = 'genel'; taslakYukle(); } // chatten çıkarıldıysa
  okunduYap();
  const toplam = D.kanallar.reduce((t, k) => t + k.okunmamis, 0);
  document.title = (toplam ? `(${toplam}) ` : '') + kisi(D.ben).ad + ' - Tayga Görev Sohbeti';
  const satir = (k) => {
    const g = gorevi(k.id), diger = g ? kisi(g.alan === D.ben ? g.veren : g.alan) : k.id !== 'genel' && kisi(karsi(k.id));
    return h('li', {}, h('button', { 'aria-current': k.id === kanal && 'true', onclick: () => kanalAc(k.id) },
      h('span', { class: 'harf' + (diger && diger.bagli ? ' bagli' : ''), 'aria-hidden': 'true' }, diger ? harfler(diger.ad) : 'TG'),
      h('span', { class: 'ad' }, g ? h('b', {}, diger.ad) : kanalAdi(k.id), g ? h('small', {}, g.baslik) : null),
      k.okunmamis ? h('span', { class: 'sayi', 'aria-label': `${k.okunmamis} okunmamış` }, k.okunmamis) : null));
  };
  const sonMesajNo = (k) => k.mesajlar.at(-1)?.id || 0;
  const gorevKanallari = D.kanallar.filter((k) => gorevi(k.id)).sort((x, y) => sonMesajNo(y) - sonMesajNo(x));
  const acikK = gorevKanallari.filter((k) => acik(gorevi(k.id))), bitenK = gorevKanallari.filter((k) => !acik(gorevi(k.id)));
  const kisiK = D.kanallar.filter((k) => k.id.includes('-') && (kisi(karsi(k.id)).aktif || k.id === kanal));
  const bitenAcikti = $('kanalListesi').querySelector('details')?.open || bitenK.some((k) => k.id === kanal);
  $('kanalListesi').replaceChildren(
    h('ul', {}, satir(D.kanallar[0])),
    h('h2', {}, 'Görev chatleri'), acikK.length ? h('ul', {}, acikK.map(satir)) : h('p', {}, 'Birini @ ile etiketleyince burada açılır.'),
    ...(bitenK.length ? [h('details', { open: bitenAcikti }, h('summary', {}, `Bitenler (${bitenK.length})`), h('ul', {}, bitenK.map(satir)))] : []),
    ...(kisiK.length ? [h('h2', {}, 'Kişiler'), h('ul', {}, kisiK.map(satir))] : []));
  const b = kisi(D.ben);
  $('benAlani').replaceChildren(h('b', {}, b.ad), h('div', {},
    b.yonetici && h('button', { class: 'duz', onclick: kisilerPenceresi }, 'Kişileri yönet'),
    b.yonetici && h('button', { class: 'duz', onclick: izinlerPenceresi }, 'Görev izinleri'),
    isSecureContext && window.Notification?.permission === 'default' && h('button', { class: 'duz', onclick: () => Notification.requestPermission().then(ciz) }, 'Bildirimleri aç'),
    !D.harici && h('button', { class: 'duz', onclick: sifrePenceresi }, 'Şifre değiştir'),
    !D.harici && h('button', { class: 'duz', onclick: () => dene(async () => { await iste('/cikis', {}); location.reload(); }) }, 'Çıkış')));
  $('kanalAdi').textContent = kanalAdi(kanal);
  const gk = gorevi(kanal), diger = !gk && kanal !== 'genel' && kisi(karsi(kanal));
  $('kanalBilgi').textContent = gk ? `Bu chati yalnız ${adlar(gorenler(gk.uyeler))} görür` : !diger ? `${D.kisiler.filter((k) => k.aktif).length} kişi, herkes görür` : !diger.aktif ? 'Hesabı kapalı' : diger.bagli ? 'Şu an panelde' : 'Şu an panelde değil';
  $('izinDugmesi').hidden = !(gk && b.yonetici);
  $('yazma').hidden = !!gk && !acik(gk);
  $('kapali').hidden = !gk || acik(gk);
  $('metin').placeholder = gk ? 'Mesaj yazın' : diger ? `${diger.ad} kişisine yazın` : 'Herkese yazın ya da @ ile birini etiketleyin';
  mesajlariCiz(); gorevleriCiz();
  yeniGorevleriCiz();
  const bekleyen = D.gorevler.filter((g) => g.alan === D.ben && (g.durum === 'bekliyor' || g.durum === 'yapiliyor')).length;
  const sayilar = { kisiler: toplam, gorevler: bekleyen };
  for (const d of document.querySelectorAll('[data-git]')) {
    const ad = d.dataset.git, n = sayilar[ad];
    d.toggleAttribute('aria-current', ad === $('uygulama').dataset.bolum);
    d.replaceChildren({ kisiler: 'Chatler', sohbet: 'Sohbet', gorevler: 'Görevler' }[ad], ...(n ? [' ', h('span', { class: 'sayi' }, n)] : []));
  }
  // Panelin içine gömülüyse panel de menüsünde sayı gösterebilsin (yalnız sayı gider)
  if (parent !== window) parent.postMessage({ gorevOkunmamis: toplam }, '*');
}
// Etiketlendiğiniz ve henüz açmadığınız görevler: chat açılana kadar ekranın üstünde durur
function yeniGorevleriCiz() {
  const yeni = D.kanallar.filter((k) => {
    const g = gorevi(k.id);
    return g && g.veren !== D.ben && g.uyeler.includes(D.ben) && acik(g) && k.okunmamis
      && k.mesajlar.filter((m) => m.kimden !== D.ben).slice(-k.okunmamis).some((m) => m.gorev);
  }).map((k) => gorevi(k.id)).sort((a, b) => b.id - a.id);
  $('yeniGorevler').replaceChildren(...yeni.slice(0, 3).map((g) => h('div', {},
    h('span', {}, h('b', {}, g.alan === D.ben ? `${kisi(g.veren).ad} size görev verdi` : `${kisi(g.veren).ad} sizi etiketledi`), h('span', { class: 'is' }, g.baslik)),
    h('button', { onclick: () => kanalAc(g.kanal) }, 'Görevi aç'))),
    ...(yeni.length > 3 ? [h('div', {}, `ve ${yeni.length - 3} yeni görev daha`)] : []));
}
function mesajlariCiz() {
  const kutu = $('mesajlar');
  const altta = kutu.scrollHeight - kutu.scrollTop - kutu.clientHeight < 80;
  const yer = kutu.scrollTop;
  const liste = D.kanallar.find((k) => k.id === kanal)?.mesajlar || [];
  const cikti = [];
  let gun = '', oncekiKisi = null;
  for (const m of liste) {
    const g = gunAdi(m.zaman);
    if (g !== gun) { cikti.push(h('div', { class: 'gun' }, g)); gun = g; oncekiKisi = null; }
    if (m.olay || m.kimden === 0) {
      cikti.push(h('div', { class: 'olay' + (m.kimden ? '' : ' hatirlatma') },
        m.kimden ? [h('b', {}, kisi(m.kimden).ad), ` ${m.olay}`] : m.metin,
        ` ${saat(m.zaman)}`,
        m.kimden && m.metin ? h('div', { class: 'yazi' }, m.metin) : null,
        m.dosyalar.length ? dosyaListesi(m.dosyalar) : null));
      oncekiKisi = null; continue;
    }
    const benim = m.kimden === D.ben;
    const gorev = m.gorev && D.gorevler.find((x) => x.id === m.gorev);
    cikti.push(h('div', { class: 'mesaj' + (benim ? ' benim' : '') },
      !benim && m.kimden !== oncekiKisi ? h('div', { class: 'kim' }, kisi(m.kimden).ad) : null,
      gorev ? gorevKarti(gorev) : h('div', { class: 'balon' },
        m.metin ? h('div', { class: 'yazi' }, m.metin) : null,
        m.dosyalar.length ? dosyaListesi(m.dosyalar) : null,
        h('div', { class: 'saat' }, saat(m.zaman)))));
    oncekiKisi = m.kimden;
  }
  if (!cikti.length) cikti.push(h('p', { class: 'bos' }, D.kisiler.length < 2
    ? 'Önce “Kişileri yönet” ile ekip arkadaşlarınızı ekleyin.'
    : kanal === 'genel' ? 'Buraya yazılanı herkes görür. Birinden iş istemek için @ yazıp adını seçin: yalnız ikinizin gördüğü bir görev chati açılır.' : 'Henüz mesaj yok.'));
  kutu.replaceChildren(...cikti);
  if (altta) sonaKaydir(); else kutu.scrollTop = yer;
}
function sonaKaydir() { $('mesajlar').scrollTop = $('mesajlar').scrollHeight; }

const DURUM = { bekliyor: 'Bekliyor', yapiliyor: 'Yapılıyor', teslim: 'Onay bekliyor', tamam: 'Tamamlandı', iptal: 'İptal edildi' };
function gorevKarti(g, listede) {
  const gec = geciken(g), alan = g.alan === D.ben, veren = g.veren === D.ben;
  const islem = (ad, is, sinif) => h('button', { class: sinif, onclick: (e) => dene(() => iste(`/gorev/${g.id}`, { islem: is }), e.target) }, ad);
  const d = [];
  if (alan && g.durum === 'bekliyor') d.push(islem('Başladım', 'basla'));
  if (alan && (g.durum === 'bekliyor' || g.durum === 'yapiliyor')) d.push(h('button', { class: veren ? null : 'dolu', onclick: () => teslimPenceresi(g) }, 'Teslim et'));
  if (veren && acik(g)) d.push(islem('Görevi bitir', 'onayla', g.durum === 'teslim' ? 'dolu' : null));
  if (veren && g.durum === 'teslim') d.push(h('button', { onclick: () => geriPenceresi(g) }, 'Düzeltme iste'));
  if (veren && !acik(g)) d.push(islem('Yeniden aç', 'ac'));
  if (listede && g.kanal !== kanal) d.push(h('button', { onclick: () => kanalAc(g.kanal) }, 'Chati aç'));
  if (veren && acik(g)) d.push(h('button', { class: 'duz', onclick: () => saatPenceresi(g) }, g.son === null ? 'Saat ver' : 'Saati değiştir'), h('button', { class: 'duz', onclick: () => iptalPenceresi(g) }, 'İptal et'));
  return h('article', { class: `gorev ${g.durum}${gec ? ' gecikti' : ''}`, 'data-gorev': g.id },
    h('div', { class: 'ust' }, h('span', { class: 'son' }, sonYazi(g)), h('span', { class: 'durum' }, gec ? 'Gecikti' : DURUM[g.durum])),
    h('div', { class: 'ic' },
      h('div', { class: 'yazi' }, g.baslik),
      h('div', { class: 'taraflar' }, veren && alan ? 'Kendi göreviniz' : `${veren ? 'Siz' : kisi(g.veren).ad} → ${alan ? 'Siz' : kisi(g.alan).ad}`),
      g.dosyalar.length ? dosyaListesi(g.dosyalar) : null,
      g.teslimZamani ? h('div', { class: 'teslimKutu' }, h('b', {}, `Teslim: ${gunAdi(g.teslimZamani)} ${saat(g.teslimZamani)}`),
        g.teslimNotu ? h('div', { class: 'yazi' }, g.teslimNotu) : null, g.teslimDosyalari.length ? dosyaListesi(g.teslimDosyalari) : null) : null,
      d.length ? h('div', { class: 'islemler' }, d) : null));
}
let bitenAcik = false;
function gorevleriCiz() {
  for (const b of document.querySelectorAll('[data-taraf]')) {
    const n = D.gorevler.filter((g) => g[b.dataset.taraf] === D.ben && acik(g)).length;
    b.textContent = (b.dataset.taraf === 'alan' ? 'Bana verilen' : 'Benim verdiğim') + (n ? ` (${n})` : '');
    b.setAttribute('aria-pressed', b.dataset.taraf === taraf);
  }
  const benim = D.gorevler.filter((g) => g[taraf] === D.ben);
  const grup = { 'Gecikti': [], 'Onay bekliyor': [], 'Bugün': [], 'Yarın': [], 'Sonra': [], 'Süresiz': [] };
  for (const g of benim.filter(acik).sort((a, b) => (a.son ?? Infinity) - (b.son ?? Infinity) || a.id - b.id)) {
    const f = gunFarki(g.son);
    grup[geciken(g) ? 'Gecikti' : g.durum === 'teslim' ? 'Onay bekliyor' : g.son === null ? 'Süresiz' : f <= 0 ? 'Bugün' : f === 1 ? 'Yarın' : 'Sonra'].push(g);
  }
  const c = Object.entries(grup).filter(([, l]) => l.length).flatMap(([ad, l]) => [h('h3', {}, ad), ...l.map((g) => gorevKarti(g, true))]);
  if (!c.length) c.push(h('p', { class: 'bos' }, taraf === 'alan' ? 'Üzerinizde bekleyen görev yok.' : 'Verdiğiniz açık görev yok.'));
  const biten = benim.filter((g) => !acik(g)).sort((a, b) => b.id - a.id).slice(0, 50);
  if (biten.length) c.push(h('details', { open: bitenAcik, ontoggle: (e) => { if (e.target.isConnected) bitenAcik = e.target.open; } }, h('summary', {}, `Bitenler (${biten.length})`), biten.map((g) => gorevKarti(g, true))));
  const kutu = $('gorevListesi'), yer = kutu.scrollTop;
  kutu.replaceChildren(...c); kutu.scrollTop = yer;
}
// ---------- Gezinme ----------
function bolumAc(b) { $('uygulama').dataset.bolum = b; ciz(); if (b === 'sohbet') { yazmaCiz(); sonaKaydir(); } }
document.querySelectorAll('[data-git]').forEach((b) => b.addEventListener('click', () => bolumAc(b.dataset.git)));
document.querySelectorAll('[data-taraf]').forEach((b) => b.addEventListener('click', () => { taraf = b.dataset.taraf; gorevleriCiz(); }));
function kanalAc(k) { kanal = k; listeKapat(); taslakYukle(); bolumAc('sohbet'); if (innerWidth > 860) $('metin').focus(); }

// ---------- Yazma alanı ----------
const taslak = () => (taslaklar[kanal] ??= { metin: '', ekler: [], son: '', sonElle: false });
function taslakYukle() { $('metin').value = taslak().metin; yazmaCiz(); }

// "@Mehmet", "@mehmet'e", "@Yusuf Akdeniz" -> kişiler. Tanınmayan @ad varsa mesaj gönderilmez,
// yoksa tek kişiye yazılan mesaj herkese gidebilirdi.
function etiketBul(metin) {
  const s = metin.toLocaleLowerCase('tr').replace(/’/g, "'");
  const idler = [], yanlis = [];
  const aktif = D.kisiler.filter((k) => k.aktif);
  for (const m of s.matchAll(/(?<![\p{L}\d._-])@/gu)) {
    const kalan = s.slice(m.index + 1);
    // ad bitince ya kelime de bitmeli ya da kısa bir ek gelmeli: mehmeti, mehmet'ten
    const uyar = (ad) => kalan.startsWith(ad) && /^(?:'\p{L}*|\p{L}{0,3})(?![\p{L}\d])/u.test(kalan.slice(ad.length));
    const sec = (adi) => {
      const l = aktif.filter((k) => uyar(adi(k))), uzun = Math.max(0, ...l.map((k) => adi(k).length));
      return l.filter((k) => adi(k).length === uzun);
    };
    let l = sec((k) => k.ad.toLocaleLowerCase('tr'));
    if (!l.length) l = sec((k) => k.ad.split(/\s+/)[0].toLocaleLowerCase('tr'));
    if (l.length === 1) idler.push(l[0].id);
    else yanlis.push({ ad: kalan.match(/^\S*/)[0], cok: l.length > 1 });
  }
  return { idler: [...new Set(idler)], yanlis };
}
const etiketler = () => (gorevi(kanal) ? { idler: [], yanlis: [] } : etiketBul(taslak().metin));

// @ yazınca açılan kişi listesi
let secenek = { acik: false, kisiler: [], sira: 0, bas: 0 };
function listeKapat() { secenek.acik = false; $('kisiSec').hidden = true; $('metin').removeAttribute('aria-activedescendant'); }
function listeAc() {
  const m = $('metin'), once = m.value.slice(0, m.selectionStart);
  const e = !gorevi(kanal) && /(?<![\p{L}\d._-])@([\p{L}\d ]{0,40})$/u.exec(once);
  const ara = e && e[1].toLocaleLowerCase('tr');
  const l = e ? D.kisiler.filter((k) => k.aktif && k.id !== D.ben && (k.ad.toLocaleLowerCase('tr').startsWith(ara) || k.ad.toLocaleLowerCase('tr').split(/\s+/).some((p) => ara && p.startsWith(ara)))) : [];
  if (!l.length) return listeKapat();
  secenek = { acik: true, kisiler: l, sira: 0, bas: e.index };
  listeCiz();
}
function listeCiz() {
  $('kisiSec').hidden = false;
  $('kisiSec').replaceChildren(...secenek.kisiler.map((k, i) => h('li', { role: 'option', id: 'kisi' + k.id, 'aria-selected': String(i === secenek.sira), onpointerdown: (e) => { e.preventDefault(); kisiSec(i); } }, k.ad)));
  $('metin').setAttribute('aria-activedescendant', 'kisi' + secenek.kisiler[secenek.sira].id);
  $('kisiSec').children[secenek.sira].scrollIntoView({ block: 'nearest' });
}
function kisiSec(i) {
  const m = $('metin'), ek = `@${secenek.kisiler[i].ad} `;
  const yeni = m.value.slice(0, secenek.bas) + ek + m.value.slice(m.selectionStart);
  const yer = secenek.bas + ek.length;
  m.value = yeni; m.setSelectionRange(yer, yer); m.focus(); listeKapat(); metinDegisti();
}
function yazmaCiz() {
  const t = taslak(), e = etiketler(), gorevMi = e.idler.length > 0;
  const bulunan = t.metin.trim() ? tarihBul(t.metin) : null;
  if (gorevMi && !t.sonElle) t.son = bulunan ? yerel(bulunan) : '';
  $('oneri').hidden = gorevMi || e.yanlis.length > 0 || !bulunan || !!gorevi(kanal);
  if (bulunan) $('oneri').textContent = `Görev olarak ver: son teslim ${gunAdi(bulunan)} ${saat(bulunan)}`;
  $('gorevAlani').hidden = !gorevMi;
  if (gorevMi) {
    $('gorecekler').textContent = `Yeni görev chati: yalnız ${adlar(gorenler([D.ben, ...e.idler]))} görecek. Görevi yapacak kişi: ${adlar([e.idler[0]])}.`;
    $('gorevSon').value = t.son;
  }
  $('gorevAc').hidden = gorevMi || !!gorevi(kanal);
  $('gonder').textContent = gorevMi ? 'Görevi ver' : 'Gönder';
  $('ekler').replaceChildren(...t.ekler.map((d) => h('li', {}, d.ad, h('small', {}, d.id ? boyut(d.boyut) : 'yükleniyor'),
    h('button', { type: 'button', 'aria-label': `${d.ad} dosyasını çıkar`, onclick: () => { t.ekler.splice(t.ekler.indexOf(d), 1); yazmaCiz(); } }, '×'))));
  $('gonder').disabled = t.ekler.some((d) => !d.id);
  const m = $('metin'); m.style.height = 'auto'; m.style.height = Math.max(32, m.scrollHeight) + 'px';
}
function gorevAc() { // mesajın başına etiket koy
  const m = $('metin'), ek = kanal === 'genel' ? '@' : `@${kisi(karsi(kanal)).ad} `;
  m.value = ek + m.value; m.focus(); m.setSelectionRange(ek.length, ek.length);
  metinDegisti(); if (kanal === 'genel') listeAc();
}
$('gorevAc').onclick = $('oneri').onclick = gorevAc;
$('gorevSon').oninput = (e) => { taslak().son = e.target.value; taslak().sonElle = true; };
function metinDegisti() { taslak().metin = $('metin').value; yazmaCiz(); }
$('metin').addEventListener('input', () => { metinDegisti(); listeAc(); });
$('metin').addEventListener('blur', listeKapat);
$('metin').addEventListener('keydown', (e) => {
  if (!secenek.acik) return;
  const n = secenek.kisiler.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { secenek.sira = (secenek.sira + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; listeCiz(); }
  else if (e.key === 'Enter' || e.key === 'Tab') kisiSec(secenek.sira);
  else if (e.key === 'Escape') listeKapat();
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
});
$('metin').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('yazma').requestSubmit(); }
});
function yukle(dosyalar, ekler, ekCiz) {
  for (const f of dosyalar) {
    const d = { ad: f.name, boyut: f.size, id: null };
    ekler.push(d);
    iste('/dosya?ad=' + encodeURIComponent(f.name), f).then((c) => Object.assign(d, c), (e) => {
      if (ekler.includes(d)) ekler.splice(ekler.indexOf(d), 1);
      bildir(`${f.name}: ${e.message}`);
    }).then(ekCiz);
  }
  ekCiz();
}
const taslagaYukle = (dosyalar) => yukle([...dosyalar], taslak().ekler, yazmaCiz);
$('dosyaEkle').onclick = () => $('dosyaSec').click();
$('dosyaSec').onchange = (e) => { taslagaYukle(e.target.files); e.target.value = ''; };
$('sohbet').addEventListener('dragover', (e) => e.preventDefault());
$('sohbet').addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) taslagaYukle(e.dataTransfer.files); });
$('metin').addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); taslagaYukle(e.clipboardData.files); } });

let gonderiliyor = false;
$('yazma').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = taslak(), k = kanal;
  if (gonderiliyor || $('gonder').disabled) return;
  if (!t.metin.trim() && !t.ekler.length) return $('metin').focus();
  const e2 = etiketler();
  if (e2.yanlis.length) {
    const y = e2.yanlis[0];
    bildir(!y.ad ? '@ işaretinden sonra kişiyi seçin.' : y.cok ? `“@${y.ad}” birden fazla kişiye uyuyor. Listeden seçin.` : `“@${y.ad}” adında kişi yok. Mesaj gönderilmedi.`);
    return $('metin').focus();
  }
  gonderiliyor = true;
  const g = { metin: t.metin, dosyalar: t.ekler.map((d) => d.id) };
  let yeni = null;
  const tamam = await dene(async () => {
    if (e2.idler.length) yeni = (await iste('/gorev', { ...g, etiketler: e2.idler, son: t.son ? new Date(t.son).getTime() : null })).kanal;
    else await iste('/mesaj', { ...g, kanal: k });
  });
  gonderiliyor = false;
  if (!tamam) return;
  delete taslaklar[k];
  if (kanal === k) taslakYukle();
  await yenile().catch(() => {});
  if (yeni && kanal === k) kanalAc(yeni); else sonaKaydir();
});

// ---------- Pencereler ----------
function pencere(baslik, icerik, dugme, gonder) {
  const p = $('pencere'), hata = h('p', { class: 'hata', role: 'alert' });
  const b = h('button', { class: 'dolu' }, dugme);
  p.replaceChildren(h('form', { onsubmit: async (e) => {
    e.preventDefault(); hata.textContent = ''; b.disabled = true;
    try { await gonder(e.target.elements, e.target); p.close(); } catch (x) { hata.textContent = x.message; }
    b.disabled = false;
  } }, h('h2', {}, baslik), icerik, hata, h('div', { class: 'islemler' }, dugme ? b : null, h('button', { type: 'button', onclick: () => p.close() }, 'Kapat'))));
  if (!p.open) p.showModal();
  return b;
}
function teslimPenceresi(g) {
  const ekler = [], liste = h('ul', { class: 'dosyalar' });
  const ekCiz = () => {
    liste.replaceChildren(...ekler.map((d) => h('li', {}, d.ad, h('small', {}, d.id ? boyut(d.boyut) : 'yükleniyor'),
      h('button', { type: 'button', 'aria-label': `${d.ad} dosyasını çıkar`, onclick: () => { ekler.splice(ekler.indexOf(d), 1); ekCiz(); } }, '×'))));
    b.disabled = ekler.some((d) => !d.id);
  };
  const b = pencere('Görevi teslim et', [h('p', { class: 'yazi' }, g.baslik),
    h('label', {}, 'Dosyalar (isteğe bağlı)', h('input', { type: 'file', multiple: true, onchange: (e) => { yukle([...e.target.files], ekler, ekCiz); e.target.value = ''; } })), liste,
    h('label', {}, 'Not (isteğe bağlı)', h('textarea', { name: 'not', rows: 3, maxlength: 2000 }))],
  'Teslim et', (f) => iste(`/gorev/${g.id}`, { islem: 'teslim', not: f.not.value, dosyalar: ekler.map((d) => d.id) }));
}
function geriPenceresi(g) {
  pencere('Düzeltme iste', h('label', {}, 'Ne düzeltilmeli?', h('textarea', { name: 'not', rows: 3, maxlength: 2000, required: true })), 'Geri gönder',
    (f) => iste(`/gorev/${g.id}`, { islem: 'geri', not: f.not.value }));
}
function saatPenceresi(g) {
  pencere('Son teslimi değiştir', h('label', {}, 'Yeni gün ve saat', h('input', { type: 'datetime-local', name: 'son', value: g.son === null ? '' : yerel(g.son), required: true })), 'Değiştir',
    (f) => iste(`/gorev/${g.id}`, { islem: 'saat', son: new Date(f.son.value).getTime() }));
}
function iptalPenceresi(g) {
  pencere('Görevi iptal et', h('p', { class: 'yazi' }, g.baslik), 'İptal et', () => iste(`/gorev/${g.id}`, { islem: 'iptal' }));
}
function izinlerPenceresi() {
  const l = [...D.yonetim].sort((a, b) => acik(b) - acik(a) || b.id - a.id).slice(0, 100);
  pencere('Görev izinleri', [h('p', {}, 'Her görev chatini kimlerin göreceğini buradan seçin.'), l.length ? h('div', { class: 'uzun' }, l.map((g) => h('div', { class: 'kisi' },
    h('span', {}, g.baslik, h('small', {}, `${DURUM[g.durum]}. Görenler: ${adlar(gorenler(g.uyeler))}`)),
    h('button', { type: 'button', onclick: () => uyelerPenceresi(g) }, 'Seç')))) : h('p', { class: 'bos' }, 'Henüz görev yok.')]);
}
function uyelerPenceresi(g) {
  pencere('Bu chati kimler görebilir?', [h('p', { class: 'yazi' }, g.baslik), h('div', { class: 'uzun' }, D.kisiler.filter((k) => k.aktif || g.uyeler.includes(k.id)).map((k) => {
    const sabit = k.id === g.veren ? ' (görevi veren)' : k.id === g.alan ? ' (görevi yapan)' : k.hepsiniGor ? ' (tüm görevleri görür)' : '';
    return h('label', { class: 'kisi' }, h('input', { type: 'checkbox', value: k.id, checked: g.uyeler.includes(k.id) || !!k.hepsiniGor, disabled: !!sabit }), h('span', {}, k.ad + sabit));
  })), h('p', { class: 'bilgi' }, 'Eklediğiniz kişi chatin önceki mesajlarını ve dosyalarını da görür. Değişiklik chatte yazılır.')], 'Kaydet',
  (f, form) => iste(`/gorev/${g.id}/uyeler`, { uyeler: [...form.querySelectorAll('input:checked:not(:disabled)')].map((i) => Number(i.value)) }));
}
$('izinDugmesi').onclick = () => uyelerPenceresi(D.yonetim.find((g) => g.id === gorevi(kanal).id));
function sifrePenceresi() {
  pencere('Şifre değiştir', [h('label', {}, 'Şu anki şifre', h('input', { type: 'password', name: 'eski', required: true, autocomplete: 'current-password' })),
    h('label', {}, 'Yeni şifre (en az 6 karakter)', h('input', { type: 'password', name: 'yeni', required: true, minlength: 6, autocomplete: 'new-password' }))], 'Değiştir',
  async (f) => { await iste('/sifre', { eski: f.eski.value, yeni: f.yeni.value }); bildir('Şifreniz değişti.'); });
}
function kisilerPenceresi() {
  const yeniSifre = (k) => pencere(`${k.ad} için yeni şifre`, h('label', {}, 'Yeni şifre (en az 6 karakter)', h('input', { name: 'sifre', required: true, minlength: 6, autocomplete: 'off' })), 'Kaydet',
    async (f) => { await iste('/kisi', { id: k.id, sifre: f.sifre.value }); bildir(`${k.ad} artık yeni şifreyle girecek.`); });
  const acKapat = (k, e) => dene(async () => { await iste('/kisi', { id: k.id, aktif: !k.aktif }); await yenile(); kisilerPenceresi(); }, e.target);
  const hepsi = (k, e) => dene(async () => { await iste('/kisi', { id: k.id, hepsiniGor: e.target.checked }); await yenile(); kisilerPenceresi(); }, e.target);
  pencere('Kişiler', [
    h('div', { class: 'uzun' }, D.kisiler.map((k) => h('div', { class: 'kisi' }, h('span', {}, k.ad + (k.yonetici ? ' (yönetici)' : '') + (k.aktif ? '' : ' (kapalı)'),
        k.aktif && h('label', { class: 'kucuk' }, h('input', { type: 'checkbox', checked: k.hepsiniGor, onchange: (e) => hepsi(k, e) }), 'Tüm görev chatlerini görür')),
      k.id !== D.ben && !D.harici && h('button', { type: 'button', onclick: () => yeniSifre(k) }, 'Yeni şifre'),
      k.id !== D.ben && h('button', { type: 'button', onclick: (e) => acKapat(k, e) }, k.aktif ? 'Hesabı kapat' : 'Hesabı aç')))),
    h('label', {}, 'Yeni kişinin adı', h('input', { name: 'ad', required: true, maxlength: 40, autocomplete: 'off' })),
    !D.harici && h('label', {}, 'İlk şifresi (en az 6 karakter)', h('input', { name: 'sifre', required: true, minlength: 6, autocomplete: 'off' }))].filter(Boolean),
  'Kişiyi ekle', async (f) => { await iste('/kisi', { ad: f.ad.value, sifre: f.sifre?.value }); bildir(`${f.ad.value.trim()} eklendi.`); });
}

basla().catch((e) => { if ($('giris').hidden) bildir(e.message); });
