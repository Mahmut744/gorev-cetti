// "yarın 14:00'e kadar", "cuma 3'te", "2 saat içinde" gibi sözlerden son teslim zamanını bulur.
(function (kok) {
  const GUN = ['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'];
  const AY = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];
  const B = '(?<![\\p{L}\\d])', S = '(?![\\p{L}\\d])';
  const ara = (d, s) => new RegExp(B + d, 'u').exec(s);

  function tarihBul(metin, simdi = new Date()) {
    let s = metin.toLocaleLowerCase('tr').replace(/’/g, "'");
    let m;
    if ((m = ara('(yarım|\\d{1,3})\\s*(saat|dakika|dk)\\s*(içinde|sonra|içerisinde)', s))) {
      const n = m[1] === 'yarım' ? 0.5 : Number(m[1]);
      return new Date(simdi.getTime() + n * (m[2] === 'saat' ? 3600000 : 60000));
    }

    const gun = new Date(simdi); gun.setHours(0, 0, 0, 0);
    let gunVar = true, haftaGunu = false;
    const ekle = (n) => gun.setDate(gun.getDate() + n);
    if ((m = ara('(\\d{1,2})\\s*gün\\s*(içinde|sonra)', s))) ekle(Number(m[1]));
    else if (ara('(öbür|obur)\\s*gün', s)) ekle(2);
    else if (ara('yar[ıi]n', s)) ekle(1);
    else if (ara('bug[üu]n', s)) { /* bugün */ }
    else if ((m = ara(`(\\d{1,2})\\s*(${AY.join('|')})`, s))) {
      gun.setMonth(AY.indexOf(m[2]), Number(m[1]));
      if (gun < new Date(simdi).setHours(0, 0, 0, 0)) gun.setFullYear(gun.getFullYear() + 1);
      s = s.replace(m[0], ' ');
    } else if ((m = ara(`(${[...GUN].sort((a, b) => b.length - a.length).join('|')})(y?[ea]|n?[ıi]n?)?` + S, s))) {
      haftaGunu = true;
      let fark = (GUN.indexOf(m[1]) - gun.getDay() + 7) % 7;
      if (ara('(haftaya|gelecek hafta|önümüzdeki hafta)', s)) fark = 7 - ((gun.getDay() + 6) % 7) + ((GUN.indexOf(m[1]) + 6) % 7);
      ekle(fark);
    } else if ((m = /(?<![\d.:]|saat )(\d{1,2})[./](0[1-9]|1[0-2])(?:[./](\d{4}))?(?![\d'])/u.exec(s)) && +m[1] >= 1 && +m[1] <= 31) {
      gun.setFullYear(m[3] ? Number(m[3]) : gun.getFullYear(), Number(m[2]) - 1, Number(m[1]));
      if (!m[3] && gun < new Date(simdi).setHours(0, 0, 0, 0)) gun.setFullYear(gun.getFullYear() + 1);
      s = s.replace(m[0], ' ');
    } else gunVar = false;

    let saat = null, dk = 0, ham = '';
    if ((m = /(?<![\d.:])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d.])/.exec(s))) { ham = m[1]; saat = Number(ham); dk = Number(m[2]); }
    else if ((m = ara(`saat\\s*([01]?\\d|2[0-3])(?!\\d)(\\s*buçu)?`, s))) { ham = m[1]; saat = Number(ham); dk = m[2] ? 30 : 0; }
    else if ((m = ara("([01]?\\d|2[0-3])(\\s*buçu[kğ]\\p{L}*|'?(?:y?[ea]|[dt][ea]))" + S + '(\\s*kadar)?', s)) && (gunVar || m[3])) {
      ham = m[1]; saat = Number(ham); dk = /buçu/.test(m[2]) ? 30 : 0;
    }
    const sabah = ara('sabah', s), aksam = ara('(akşam|gece)', s);
    if (saat !== null) {
      // "3'e kadar" iş dilinde 15:00'tir; "03:00" yazıldıysa dokunma
      if (!sabah && ham[0] !== '0' && saat >= 1 && (saat <= 7 || (aksam && saat < 12))) saat += 12;
    } else if (ara('öğleden sonra', s)) saat = 15;
    else if (ara('öğle', s)) saat = 12;
    else if (ara('(akşam|mesai bitim)', s)) saat = 18;
    else if (sabah && gunVar) saat = 9;
    else if (!gunVar) return null;
    else saat = 18;

    gun.setHours(saat, dk, 0, 0);
    if (gun <= simdi) {
      if (haftaGunu) ekle(7);
      else if (!gunVar) ekle(1);
      else return null;
    }
    return gun;
  }
  if (typeof module !== 'undefined') module.exports = tarihBul;
  else kok.tarihBul = tarihBul;
})(this);
