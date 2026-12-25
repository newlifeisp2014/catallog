/* بحث الكتالوك: يفهم العربي، الاختصارات، وأسماء الألعاب مثل ما يكتبها الزبون */
(function (root) {
  const TYPES = {
    Action: 'اكشن حركه action', Adventure: 'مغامره مغامرات adventure', Sports: 'رياضه رياضيه sports',
    RPG: 'تقمص الادوار ار بي جي rpg', Fighting: 'قتال قتاليه مصارعه fighting', Shooter: 'تصويب اطلاق نار اسلحه shooter',
    Racing: 'سباق سباقات سيارات racing', Horror: 'رعب مرعبه horror', CoOp: 'زوجي زوجيه لاعبين تعاوني coop co op'
  };
  // الاسم الانكليزي ← شلون يكتبه الزبون
  const NAMES = [
    ['grand theft auto', 'gta جاتا كاتا جي تي اي حرامي السيارات قراند ثفت اوتو'], ['san andreas', 'سان اندرياس'], ['vice city', 'فايس سيتي'],
    ['call of duty', 'cod كود كول اوف ديوتي'], ['black ops', 'بلاك اوبس bo'], ['modern warfare', 'مودرن وارفير mw'], ['ghosts', 'كوستس'],
    ['god of war', 'gow كود اوف وار كريتوس اله الحرب'], ['resident evil', 're ريزدنت ايفل رزدنت'], ['last of us', 'tlou لاست اوف اس'],
    ['red dead', 'rdr ريد ديد'], ['redemption', 'ريدمبشن'], ['assassin', 'ac اساسن كريد اساسنز'], ['far cry', 'فار كراي'], ['cyberpunk', 'سايبربانك سايبر بانك'],
    ['witcher', 'ويتشر'], ['elden ring', 'الدن رينك'], ['sekiro', 'سيكيرو'], ['dark souls', 'دارك سولز'], ['bloodborne', 'بلودبورن'],
    ['tekken', 'تيكن'], ['mortal kombat', 'mk مورتال كومبات'], ['ufc', 'يو اف سي'], ['wwe', 'دبليو مصارعه'], ['dragon ball', 'دراكون بول'], ['naruto', 'ناروتو'],
    ['fifa', 'فيفا كره قدم طوبه'], ['ea sports fc', 'fifa فيفا اف سي كره قدم طوبه'], ['pes', 'بيس كره قدم طوبه pro evolution'], ['efootball', 'بيس كره قدم طوبه اي فوتبول'], ['nba', 'سله باسكت'],
    ['spider man', 'سبايدر مان سبايدرمان spiderman'], ['batman', 'باتمان'], ['hitman', 'هتمان هيتمان'], ['uncharted', 'انشارتد'], ['tomb raider', 'تومب رايدر لارا'],
    ['days gone', 'ديز كون'], ['detroit', 'ديترويت'], ['outlast', 'اوتلاست'], ['evil within', 'ايفل وذن'], ['little hope', 'ليتل هوب'], ['hello neighbor', 'هيلو نيبر الجار'],
    ['it takes two', 'ات تيكس تو'], ['way out', 'واي اوت'], ['need for speed', 'nfs نيد فور سبيد'], ['gran turismo', 'gt كران توريزمو'], ['crew', 'كرو'], ['mudrunner', 'مود رنر'], ['snowrunner', 'سنو رنر'],
    ['battlefield', 'bf باتلفيلد باتل فيلد'], ['sniper', 'سنايبر قناص'], ['minecraft', 'ماينكرافت'], ['crash', 'كراش'], ['paw patrol', 'باو باترول دوريه الكلاب'], ['rayman', 'رايمان'],
    ['ace combat', 'ايس كومبات طيارات'], ['plague tale', 'بليك تيل'], ['beyond two souls', 'بيوند'], ['infamous', 'انفيموس'], ['mafia', 'مافيا'], ['ghost of tsushima', 'تسوشيما كوست'], ['horizon', 'هورايزن'], ['watch dogs', 'واتش دوكز'], ['silent hill', 'سايلنت هيل'], ['devil may cry', 'dmc ديفل ماي كراي']
  ];
  const ROMAN = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8' };
  const SKIP = new Set(['لعبه', 'العاب', 'لعبت', 'كيم', 'game', 'games', 'اريد', 'the']);

  function norm(s) {
    return String(s ?? '').toLowerCase()
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
      .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9\u0621-\u064a\u067e\u0686\u06a4\u06af]+/g, ' ').trim()
      .split(' ').map(w => ROMAN[w] || w).join(' ');
  }
  // گ ق غ ج چ ك تنكتب وحدة مكان الثانية
  const letters = s => s.replace(/[گقغجچ]/g, 'ك').replace(/پ/g, 'ب').replace(/ڤ/g, 'ف');
  // آخر محاولة: بدون حروف العلة
  const bones = s => letters(s).replace(/[اويء]/g, '').replace(/ث/g, 'ت').replace(/(.)\1+/g, '$1');

  function wordsOf(g) {
    const name = norm(g.name) + ' ' + norm(g.nameAr);
    let extra = NAMES.filter(([en]) => (' ' + name).includes(' ' + en)).map(([, ar]) => ar).join(' ');
    extra += ' ' + (TYPES[g.category] || norm(g.category));
    if (g.isArabic) extra += ' معربه معرب عربي عربيه';
    if (g.isNew) extra += ' جديد جديده';
    extra += ' ' + norm(g.platform || 'PS4');
    const mw = name.match(/modern warfare (\d)/), bo = name.match(/black ops (\d)/), gta = name.match(/grand theft auto (\d|v)\b/);
    if (mw) extra += ' mw' + mw[1]; if (bo) extra += ' bo' + bo[1]; if (gta) extra += ' gta' + (gta[1] === 'v' ? '5 5' : gta[1]);
    return letters(norm(name + ' ' + extra)).split(' ').filter(Boolean);
  }
  function hit(words, t) {
    // الأرقام والاختصارات القصيرة لازم تطابق من بداية الكلمة
    if (/^\d+$/.test(t)) return words.includes(t);
    if (t.length <= 2) return words.some(w => w.startsWith(t));
    return words.some(w => w.includes(t));
  }
  function searchGames(games, query) {
    const all = letters(norm(query)).split(' ').filter(Boolean);
    let tokens = all.filter(t => !SKIP.has(t));
    if (!tokens.length) tokens = all;
    if (!tokens.length) return games;
    const idx = games.map(g => [g, wordsOf(g)]);
    const either = (w, t) => hit(w, t) || (t.length > 4 && t.startsWith('ال') && hit(w, t.slice(2)));
    let out = idx.filter(([, w]) => tokens.every(t => either(w, t)));
    const joined = tokens.join('');
    if (!out.length && joined.length >= 4) out = idx.filter(([, w]) => w.join('').includes(joined));
    if (!out.length && tokens.every(t => /^\d+$/.test(t) || bones(t).length >= 3))
      out = idx.filter(([, w]) => tokens.every(t => /^\d+$/.test(t) ? w.includes(t) : w.some(x => bones(x).startsWith(bones(t)))));
    return out.map(([g]) => g);
  }
  root.searchGames = searchGames;
  if (typeof module !== 'undefined') module.exports = { searchGames };
})(typeof window !== 'undefined' ? window : globalThis);
