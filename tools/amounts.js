// 優待の中身の文から、区分と金額（封筒1通分）を決まりで読み取る。迷う文は金額に入れない（少なく数える側に倒す）。
// テストは node tools/test-summary.js。
const g = require('./judge.js');

const CATS = ['金券', 'デジタルギフト', '品物', 'ポイント'];
const OTHER = '金額を入れていない物';
const DIGITAL = /デジタルギフト|電子マネー|wallet|ウォレット/i;
const VOUCHER = /QUO|クオ・?カード|こめ券|米券|ギフトカード|ギフト券|商品券|食事券|図書カード|グルメカード/i;
// これがあれば金額に入れない
const DOUBT = /抽選|割引|%|引き|優待価格|特別価格|上限|最大|まで|利用券|優待券|乗車券|招待|クーポン|加算|追加|に加え|ずつ|ごと|以降|記念|一回限り|長期|のみ|はなし|対象外|未確認|[2-9]点|\d年以上|\d年未満|か月以上|\d\s*[〜~]\s*\d|円\s*[〜~]|円以上の|円の会計につき|会計で使える|年超|年継続|年目/i;
// 段の全体（株数の欄と内容）のどこかにあれば、その段は金額に入れない：くじ・早い者勝ち、年の合計、終了や先の話
const BLOCK = /抽せん|抽選|当選|先着|名様に|名に|[×✕x*]\s*\d+\s*回|年\s*\d+回[^。]*合計|合計[^。]*年\s*\d+回|年間で|通期|廃止|終了|年度から/i;
// 株数の欄にあると、その段の条件を読み切れない言葉
const COND_DOUBT = /年超|年継続|年目/;

function normalize(s) {
  return g.half(s).replace(/(\d),(?=\d{3})/g, '$1').replace(/～/g, '〜')
    .replace(/(\d+(?:\.\d+)?)万(\d*)円/g, (_, a, b) => Math.round(a * 10000 + Number(b || 0)) + '円');
}

// ポイント。円との換算（「1pt＝1円」「1ポイント≒1円相当」）が書かれたものだけ、円に直して数える
const POINT = /ポイント|\dpt|pt\b/i;
// 頭に区切りを置く（「11pt=1円」の後ろの「1pt=1円」を拾わない）
const RATE = /(?<![\d.])1\s*(?:pt|ポイント)\s*(?:[=≒]|は|につき|あたり|相当)?\s*(\d+(?:\.\d+)?)\s*円(?:相当)?/gi;
const CHOICE = /または|又は|選択|から1|いずれか/;
// 自社の店・サイトでだけ使えるポイントは入れない（プレミアム優待倶楽部は交換先のある共通の仕組みなので入れてよい）
const OWN_ONLY = /で使える|で利用|サイト|専用|当社|自社|店舗|ショップ|通販/;
// 年の合計・回数・毎月は1通分に直せないので入れない
const NOT_ONCE = /年間|合計|[×✕x*]\s*\d|毎月|\d+回/i;

/** 文に書かれた換算（1pt＝◯円）。無いか、2つ以上の違う換算があれば null。 */
function pointRate(text) {
  const rates = [...new Set([...normalize(text).matchAll(RATE)].map(m => +m[1]))];
  return rates.length === 1 ? rates[0] : null;
}

/** 文に出るポイントの名前（dポイント→d、Pontaポイント→Ponta）。数字だけの「3,000ポイント」は名前なし。 */
const pointNames = t => [...normalize(t).matchAll(/([A-Za-z]+|[ァ-ヶー]+|[一-龠々]+)\s*ポイント/g)].map(m => m[1]);

/** 換算をほかの段から借りる。換算が書かれた段が1つだけで、ほかの段に換算の段に無い名前のポイントが無いときだけ。 */
function stagesRate(stages) {
  const texts = String(stages || '').split(' / ').map(st => normalize((st.match(/内容:(.*)$/) || [, ''])[1]));
  const withRate = texts.filter(t => [...t.matchAll(RATE)].length);
  if (withRate.length !== 1) return null;
  const names = new Set(pointNames(withRate[0]));
  return texts.every(t => pointNames(t).every(n => names.has(n))) ? pointRate(withRate[0]) : null;
}

/** ポイントの文 → {cat:'ポイント', yen}。rate は同じ会社のほかの段に書かれた換算（文に換算があればそちらを使う）。 */
function readPoint(s, rate) {
  if (NOT_ONCE.test(s) || CHOICE.test(s) || /[+＋]/.test(s)) return null;
  if (OWN_ONLY.test(s) && !/プレミアム優待倶楽部/.test(s)) return null;
  const own = pointRate(s), r = own === null ? rate : own;
  const rest = s.replace(RATE, ' ');
  const pts = [...new Set([...rest.matchAll(/(\d+)\s*(?:pt|ポイント)/gi)].map(m => +m[1]))];
  const yens = [...new Set([...rest.matchAll(/(\d+)円/g)].map(m => +m[1]))];
  if (pts.length === 1 && r) {  // 「3,000ポイント（1pt≒1円）」
    const yen = Math.floor(pts[0] * r);
    return yen > 0 && yens.every(y => y === yen) ? { cat: 'ポイント', yen } : null;
  }
  // 円の額がポイントに直接かかる形だけ：「2,000円相当のdポイント」「Pontaポイント2,000円分」「2,000ポイント（2,000円相当）」
  if (pts.length > 1 || yens.length !== 1) return null;
  const y = yens[0];
  const direct = new RegExp(y + '円(相当|分)(の|:)?\\s*[^\\d、,。・]{0,15}?ポイント').test(rest) || new RegExp('ポイント\\s*' + y + '円(相当|分)').test(rest) ||
    new RegExp('(pt|ポイント)\\s*[（(]\\s*' + y + '円(相当|分)?\\s*[）)]', 'i').test(rest);
  return direct ? { cat: 'ポイント', yen: y } : null;
}

// 金券に併記される別の特典（割引・特別販売など）。金額には数えない
const SIDE = /割引|特別価格|優待価格|優待販売|優待券|利用券|クーポン/;

/** 文（1通分）と条件表の「優待の種類」→ {cat, yen}。金額に入れないときは null。 */
function readAmount(text, type, rate) {
  // 「割引などの併記＋金券」は、金券の分だけを読む。選択制と、金券の側が2つ以上ある文は分けない
  const parts = String(text).split(/[+＋]/);
  if (parts.length > 1 && !/または|又は|選択|いずれか/.test(text) && !BLOCK.test(normalize(text))) {
    const rest = parts.filter(p => !(SIDE.test(p) && !VOUCHER.test(p) && !DIGITAL.test(p)));
    if (rest.length === 1 && rest.length < parts.length && (VOUCHER.test(rest[0]) || DIGITAL.test(rest[0]))) return readAmount(rest[0], type, rate);
  }
  const s = normalize(text).replace(/年間(合計)?\d+円(分|相当)?/g, '');
  if (!s || DOUBT.test(s) || BLOCK.test(normalize(text))) return null;
  // ポイントは換算を読む。ただし「2,000円相当：ポイント、詰合せから1点」のように選ぶ物が同じ額なら、ほかの選択と同じく品物（相当額）
  if (POINT.test(s)) {
    // 金券・デジタルギフトの語がある文は、ポイントとして読まない。今までどおりポイントの語があれば金額に入れない
    if (VOUCHER.test(s) || DIGITAL.test(s)) return null;
    if (!(CHOICE.test(s.replace(/[（(][^）)]*[）)]?/g, '')) && /円相当/.test(s))) return readPoint(s, rate);
  }
  const all = [...s.matchAll(/(\d+)円/g)].map(m => +m[1]);
  let yen = null, m;
  const times = s.match(/(\d+)円(?:分|相当)?券?[）)]?\s*[×x*]\s*(\d+)枚?/i);
  const unit = s.match(/1枚\s*(\d+)円/), count = s.replace(/1枚\s*\d+円/, '').match(/(\d+)枚/);
  if (times) {
    yen = times[1] * times[2];
    if (all.some(a => a !== +times[1] && a !== yen)) return null;
  } else if (unit && count) {
    yen = unit[1] * count[1];
    if (all.some(a => a !== +unit[1] && a !== yen)) return null;
  } else if ((m = s.match(/(\d+)枚\s*[=・]\s*(\d+)円/))) {  // 「2枚・880円相当」＝合計が書いてある
    yen = +m[2];
    const each = s.match(/(\d+)円券/);
    if (all.some(a => a !== yen && !(each && a === +each[1] && a * m[1] === yen))) return null;
  } else {
    if (/([2-9]|\d{2,})枚|[×*]\s*\d/.test(s)) return null;  // 単価×枚数が分からない
    const uniq = [...new Set(all)];
    if (uniq.length !== 1) return null;
    yen = uniq[0];
  }
  if (!yen) return null;
  const bare = s.replace(/[（(][^）)]*[）)]?/g, '');  // 区分はかっこの外の言葉で決める
  const t = g.half(type), soaked = /円相当/.test(s), choice = /または|又は|選択|から1/.test(bare);
  if (DIGITAL.test(bare)) return { cat: 'デジタルギフト', yen };
  if (choice && soaked) return { cat: '品物', yen };
  if (VOUCHER.test(bare)) return { cat: '金券', yen };
  if (/^\s*\d+円/.test(s)) {  // 品名の無い「1,500円分」は、条件表の種類が1つのときだけ
    if (/^(QUO|お米券|ギフトカード|金券)$/i.test(t)) return { cat: '金券', yen };
    if (/^デジタルギフト(\(QR等\))?$/.test(t)) return { cat: 'デジタルギフト', yen };
  }
  return soaked ? { cat: '品物', yen } : null;
}

/** 文に書かれた月（「3月末」「3・9月」）。年のついた日付と、発送の時期の月は除く。 */
function monthsIn(s) {
  const t = s.replace(/\d{4}年\d{1,2}月(\d{1,2}日)?/g, '')
    .replace(/\d{1,2}月(\d{1,2}日)?(上旬|中旬|下旬|頃|ごろ|(に|の)?(発送|送付|到着|お届け|届))/g, '');
  return [...t.matchAll(/((?:\d{1,2}月?末?[・、,と])*\d{1,2})月/g)].flatMap(m => m[1].match(/\d+/g).map(Number));
}

/** 一度きりの段、別の権利月の段、期間外の段は使わない。 */
function stageApplies(cond, text, rights, rightsDate) {
  if (/[（(]初回[）)]|実施済/.test(cond)) return false;
  // 記念・一回限りの段は、その年月の権利日の分（届く月が年つき「2026/9>12」の回）だけ使う
  if (/記念|一回限り/.test(cond) && cond.indexOf(rightsDate.getFullYear() + '年' + rights + '月') < 0) return false;
  const body = normalize(text), both = cond + ' ' + body;
  if (BLOCK.test(both)) return false;
  for (const m of both.matchAll(/(\d{4})年(\d{1,2})月[^）)（(、。]{0,8}?(から|まで)/g)) {
    const from = new Date(+m[1], +m[2] - 1, 1), to = new Date(+m[1], +m[2], 0);
    if (m[3] === 'から' ? rightsDate < from : rightsDate > to) return false;
  }
  for (const m of both.matchAll(/(\d{4})年から/g)) if (rightsDate.getFullYear() < +m[1]) return false;
  // 「3月末：…／9月末：…」のように月ごとの中身が並ぶ文は、読み分けない
  if (new Set([...body.matchAll(/(\d{1,2})月末?(?:権利|基準)?(?:分)?[:：]/g)].map(m => m[1])).size > 1) return false;
  return [monthsIn(cond), monthsIn(body)].every(ms => !ms.length || ms.includes(rights));
}

/** 株数の欄の上限（「500株未満」「299株以下」「100〜499株」）を超えているか。 */
function overLimit(cond, shares) {
  let m;
  if ((m = cond.match(/(\d+)株未満/)) && shares >= +m[1]) return true;
  if ((m = cond.match(/(\d+)株以下/)) && shares > +m[1]) return true;
  return !!(m = cond.match(/\d+株?\s*〜\s*(\d+)株(?!未満)/)) && shares > +m[1];
}

/** 「必要株数の段階」から持ち株数・保有年数に合う段を選んで読む（段の選び方は judge.js の contentFor と同じ。かっこ内も読む）。 */
function amountFromStages(stages, type, shares, years, rights, rightsDate) {
  const known = typeof years === 'number' && !isNaN(years), list = [], rate = stagesRate(stages);  // 換算が最初の段にだけ書かれていても、ほかの段に使う
  String(stages || '').split(' / ').forEach(st => {
    const m = st.match(/株数:(.*?)\s*内容:(.*)$/);
    if (!m) return;
    const cond = normalize(m[1]);
    let text = m[2].trim(), y;
    const pre = text.match(/^(全区分|(\d+)年以上)[:：]/);
    if (pre) text = text.slice(pre[0].length);
    let minY = pre && pre[2] ? +pre[2] : 0, maxY = null;
    if ((y = cond.match(/(\d+)年以上/))) minY = Math.max(minY, +y[1]);
    if ((y = cond.match(/(\d+)か月以上/))) minY = Math.max(minY, +y[1] / 12);
    if ((y = cond.match(/(\d+)年未満/))) maxY = +y[1];
    if (!stageApplies(cond, text, rights, rightsDate)) return;
    if (overLimit(cond, shares)) return;
    // 上限しか書いていない欄の数字は、下限にしない
    const low = /^\D*\d+株(未満|以下)/.test(cond) ? -1 : Number((cond.match(/\d+/) || [-1])[0]);
    // 記念の段は stageApplies で、その年月の回だけ通している。文の「記念」で読むのをやめない
    if (/記念|一回限り/.test(cond)) text = text.replace(/記念|一回限り/g, '');
    list.push({ n: low, minY, maxY, text: COND_DOUBT.test(cond) ? '' : text, raw: st });
  });
  const ok = list.filter(x => shares >= x.n && !(known && (years + 0.02 < x.minY || (x.maxY !== null && years >= x.maxY))));
  if (!ok.length) return null;
  const n = Math.max(...ok.map(x => x.n)), top = ok.filter(x => x.n === n);
  const minY = (known ? Math.max : Math.min)(...top.map(x => x.minY));
  const found = top.filter(x => x.minY === minY)
    // 「1,000円（1年未満）」のように年数が金額の後ろにある書き方は、段を選ばない（読み違えるので金額に入れない）
    .map(x => {
      const a = readAmount(known && !/円(分|相当)?[（(]\d+年/.test(x.text) ? g.pickTier(x.text, years) : x.text, type, rate);
      return a && Object.assign(a, { shown: g.contentFor(x.raw, shares, years, rights) });
    }).filter(Boolean);
  if (new Set(found.map(a => a.cat + a.yen)).size !== 1) return null;
  // カードに出る中身（judge.js の contentFor）と違う段の金額は数えない
  const card = g.contentFor(stages, shares, years, rights), hit = found.find(a => a.shown === card);
  return hit ? { cat: hit.cat, yen: hit.yen } : null;
}

/**
 * amounts.json の1社分。区分が金券・デジタルギフト・品物・ポイントでないか、金額が無ければ、金額に入れない。
 * 金額は「封筒1通分の固定額」。株数・保有年数・権利月で変わらず、その会社のどの封筒にも同じ額を使う（年の合計額は書かない）。
 */
function override(o) {
  const v = o && o['金額'], yen = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  return o && CATS.includes(o['区分']) && Number.isFinite(yen) && yen > 0 ? { cat: o['区分'], yen } : null;
}

/** amounts.json の書き間違い。「_」で始まる名前は説明書きなので見ない。 */
function overrideWarnings(amounts) {
  return Object.keys(amounts).filter(k => !k.startsWith('_')).map(k => {
    const o = amounts[k], kind = o && o['区分'];
    if (kind === OTHER) return null;
    if (!CATS.includes(kind)) return 'amounts.json の ' + k + '：区分が読めません（' + CATS.concat(OTHER).join('・') + ' のどれか）。金額に入れません。';
    return override(o) ? null : 'amounts.json の ' + k + '：金額が読めません（1通分の円を数字で）。金額に入れません。';
  }).filter(Boolean);
}

module.exports = { CATS, OTHER, readAmount, amountFromStages, override, overrideWarnings };
