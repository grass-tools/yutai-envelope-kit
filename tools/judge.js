// 株主優待 開ける封筒リストの判定とメール文（正本）。
// 持ち株の記録と条件表から、今月届く封筒を「開ける／要確認／開けなくてよい」に分け、メールの本文（文字・カード型 HTML）を作る。
// ファイルやメールには触らない（読み書きと送信は tools/monthly.js と Claude の定期タスク）。テストは node tools/test-judge.js。

var BEFORE_2024 = '2024年より前';
var FIRST_SEEN = '貼り付けで初めて確認';
var UNKNOWN_START = '保有開始は不明';  // 前の記録が無い名義の銘柄。継続保有の条件では「開けなくてよい」にしない
var ACCOUNT_KIND = /NISA|ニーサ|特定|一般|つみたて|積立|成長|iDeCo|イデコ|ジュニア|未成年/i;
var DAY = 86400000;

function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
function half(s) { return String(s == null ? '' : s).replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).trim(); }
function toNum(v) { var s = half(v).replace(/[^\d.]/g, ''); return s === '' ? NaN : Number(s); }

function parseShipping(s) {
  // "3>6,9>12" → [{rights:3, ship:6}, {rights:9, ship:12}]（全角も可）
  // 年つき "2026/9>12" は、その年の権利日の1回だけ（記念優待など）→ {rights:9, ship:12, year:2026}
  return half(s).split(/[,、]/).map(function (p) {
    var m = p.trim().match(/^(?:(\d{4})\s*\/\s*)?(\d{1,2})\s*>\s*(\d{1,2})$/);
    return m ? (m[1] ? { rights: +m[2], ship: +m[3], year: +m[1] } : { rights: +m[2], ship: +m[3] }) : null;
  }).filter(Boolean);
}

function rightsDateFor(shipMonth, rightsMonth, year) {
  // 届く月より前（最大12か月前）の権利月の月末
  var y = rightsMonth >= shipMonth ? year - 1 : year;
  return new Date(y, rightsMonth, 0);
}

function yearsBetween(a, b) { return (b - a) / (365.25 * DAY); }
/** 権利日での保有年数。「2024年より前」は2023年末からの年数（少なくともこれだけ）。分からなければ null。 */
function heldYears(start, rightsDate) { var st = parseStart(start); return st ? yearsBetween(st.date, rightsDate) : null; }

function parseStart(v) {
  if (isDate(v)) return { date: v, before2024: false };
  var s = half(v);
  if (!s) return null;
  if (s.indexOf(BEFORE_2024) >= 0) return { date: new Date(2023, 11, 31), before2024: true };
  var m = s.match(/(\d{4})[\/-](\d{1,2})(?:[\/-](\d{1,2}))?/);
  return m ? { date: new Date(+m[1], +m[2] - 1, m[3] ? +m[3] : 1), before2024: false } : null;
}

/** 記録月をそろえる：Date→yyyy-MM、「初期」→0000-00 */
function monthKey(v) {
  if (isDate(v)) return v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2);
  var s = half(v);
  if (s === '初期') return '0000-00';
  var m = s.match(/^(\d{4})[-\/](\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) : s;
}

/**
 * 貼り付けから今月の記録行を作る。records：既存の記録（{month, owner, code, start, basis}）。
 * 保有開始は、その銘柄を含む最新の記録から引き継ぐ（「初期」も含む）。間が空いたら根拠に「再確認」。
 */
function makeRecordRows(paste, records, copied, nameMap) {
  var month = monthKey(copied), now = {};
  var copiedStr = copied.getFullYear() + '/' + ('0' + (copied.getMonth() + 1)).slice(-2) + '/' + ('0' + copied.getDate()).slice(-2);
  paste.forEach(function (r) {
    var k = ownerOf(r['保有金融機関'], nameMap) + '|' + half(r['銘柄コード']);
    var n = toNum(r['保有数']);
    now[k] = now[k] || { name: r['銘柄名'], shares: 0, bad: false };
    if (isNaN(n)) now[k].bad = true; else now[k].shares += n;
  });
  var past = records.filter(function (r) { return r.month < month; }).sort(function (a, b) { return a.month < b.month ? -1 : 1; });
  var months = past.map(function (r) { return r.month; }).filter(function (m, i, a) { return a.indexOf(m) === i; });
  var prevMonth = months[months.length - 1];
  return Object.keys(now).map(function (k) {
    var p = k.split('|'), last = null;
    past.forEach(function (r) {
      if (r.owner + '|' + r.code !== k) return;
      // 同じ月に同じ名義・銘柄が複数行（口座ごとに書いた初期分など）なら、保有開始は早い方
      if (last && last.month === r.month && earlier(last.start, r.start)) return;
      last = r;
    });
    // 名義が初めて、またはこの銘柄が前の記録では別の名義にだけある（口座名や名義の読み方が変わった）なら、保有開始は分からない
    var ownerKnown = past.some(function (r) { return r.owner === p[0]; }) && !(!last && past.some(function (r) { return r.code === p[1]; }));
    var start = last ? last.start : copiedStr, basis = last ? last.basis : (ownerKnown ? FIRST_SEEN : FIRST_SEEN + '（' + UNKNOWN_START + '）');
    basis = String(basis).replace(/（株数を読めない）/g, '');  // 前の月の印は持ち越さない（今月読めなければ下で付け直す）
    if (last && last.month !== prevMonth && String(basis).indexOf('再確認') < 0) basis = basis + '（間が空いた・再確認）';
    if (now[k].bad) basis = basis + '（株数を読めない）';
    return [month, p[0], p[1], now[k].name, now[k].shares, start, basis, copiedStr];
  });
}

/** a の保有開始が b より早い（同じも含む）か。読めない方は遅いとみなす。 */
function earlier(a, b) {
  var x = parseStart(a), y = parseStart(b);
  return !!x && (!y || x.date.getTime() <= y.date.getTime());
}

/** 名義：口座名の最後のかっこの中（例「SBI証券 NISA(太郎)」→太郎）。空白は除く。かっこが無ければ口座名そのまま。 */
function ownerOf(inst, nameMap) {
  var s = String(inst || ''), all = s.match(/[（(][^（）()]+[）)]/g);
  if (!all) return s.replace(/\s+/g, '');
  var name = half(all[all.length - 1].slice(1, -1)).replace(/\s+/g, '');
  return (nameMap || {})[name] || name;
}

/** 持ち株ファイルの口座名から、名義の付け方の心配を返す（警告の文の配列）。known：前の記録にある名義。 */
function ownerWarnings(paste, known) {
  var seen = {}, out = [];
  paste.forEach(function (r) {
    var inst = String(r['保有金融機関'] || ''), o = ownerOf(inst);
    if (seen[inst]) return; seen[inst] = true;
    if (!/[（(][^（）()]+[）)]/.test(inst)) out.push('口座名「' + inst + '」に名義のかっこがありません。同じ人の株が別の名義として数えられます。');
    else if (ACCOUNT_KIND.test(o)) out.push('口座名「' + inst + '」の名義が「' + o + '」と読めます。かっこは名義の1つだけにしてください。');
    else if (known && known.length && known.indexOf(o) < 0) out.push('名義「' + o + '」は前の記録にありません。口座名（CSV で使う人は呼び名）を変えたなら元に戻してください（保有開始が引き継がれません）。');
  });
  return out;
}

/**
 * 権利日の株数を、権利日より前で最も近い記録と、後で最も近い記録の2つから決める。
 * 前の記録にある：その株数（権利日の後に売っても優待はもらえる）。後の記録にだけある：要確認の印。
 */
function holdingsAt(records, rightsDate) {
  var rd = rightsDate.getTime();
  var dated = records.filter(function (r) { return r.copied; });
  var before = dated.filter(function (r) { return r.copied <= rd; }).map(function (r) { return r.copied; });
  var after = dated.filter(function (r) { return r.copied > rd; }).map(function (r) { return r.copied; });
  var b = before.length ? Math.max.apply(null, before) : null, a = after.length ? Math.min.apply(null, after) : null;
  var pick = function (t) {
    var o = {};
    records.forEach(function (r) {
      if (r.copied !== t) return;
      var k = r.owner + '|' + r.code, p = o[k];
      if (!p) { o[k] = r; return; }
      // 記録月が違う行（初期分と、同じ日付で保存した今月分など）は足さず、新しい記録月の方を使う
      if (p.month !== r.month) { if (String(r.month) > String(p.month)) o[k] = r; return; }
      // 同じ名義・銘柄・日付の行が複数（口座ごと）：株数を足し、保有開始は早い方
      // 根拠の印（株数を読めない・再確認・保有開始は不明）はどちらの行のものも残す
      var keep = earlier(p.start, r.start) ? p : r, other = keep === p ? r : p, basis = String(keep.basis || '');
      ['株数を読めない', '再確認', UNKNOWN_START].forEach(function (w) { if (String(other.basis || '').indexOf(w) >= 0 && basis.indexOf(w) < 0) basis += '（' + w + '）'; });
      o[k] = Object.assign({}, keep, { shares: (Number(p.shares) || 0) + (Number(r.shares) || 0), basis: basis });
    });
    return o;
  };
  var B = b ? pick(b) : {}, A = a ? pick(a) : {}, out = {};
  Object.keys(B).concat(Object.keys(A)).forEach(function (k) {
    if (out[k]) return;
    var rb = B[k], ra = A[k], r = rb || ra;
    var shares = r.shares, flag = '', st = parseStart(r.start);
    var knownBefore = st && st.date.getTime() <= rd && String(r.basis || '').indexOf(FIRST_SEEN) < 0;
    if (b && !rb && !knownBefore) flag = '権利日の直前の記録に無い（権利日の前後に買った可能性）';
    else if (!b && !knownBefore && a - rd > 45 * DAY) flag = '権利日より前の記録が無い（後の記録で推定）';
    out[k] = { shares: shares, start: r.start, basis: r.basis, flag: flag,
               startDate: st && !st.before2024 ? st.date : null, firstSeen: String(r.basis || '').indexOf(FIRST_SEEN) >= 0 };
  });
  return out;
}

/**
 * 優待の中身を、持っている株数と保有年数に合う段から短く取り出す。
 * stages：「株数:100株以上 内容:図書カード1,000円分（年2回） / 株数:300株以上（3年以上） 内容:…」。読めなければ空。
 * years：権利日での保有年数（分からなければ null。そのときは年数の条件を見ない）。
 */
function contentFor(stages, shares, years, rights) {
  // rights（権利月）を渡すと、株数の欄に別の月が書かれた段（「（3月末）」「（2026年9月末・記念）」など）は使わない
  var known = typeof years === 'number' && !isNaN(years), list = [];
  String(stages || '').split(' / ').forEach(function (st) {
    var m = st.match(/株数:(.*?)\s*内容:(.*)$/);
    if (!m) return;
    // 「2026年9月末分まで」「2027年3月31日分から」のような期間の書き方は、権利月として読まない
    var ms = (half(m[1]).replace(/\d{4}年\d{1,2}月[^）)（(、。・]{0,8}?(から|まで)/g, '').match(/\d{1,2}(?=月)/g) || []).map(Number);
    if (rights && ms.length && ms.indexOf(rights) < 0) return;
    var cond = half(m[1]), text = m[2].trim(), pre = text.match(/^(全区分|(\d+)年以上)[:：]/);
    if (pre) text = text.slice(pre[0].length);
    var minY = pre && pre[2] ? +pre[2] : 0, maxY = null, y;
    if ((y = cond.match(/(\d+)年以上/))) minY = Math.max(minY, +y[1]);
    if ((y = cond.match(/(\d+)か月以上/))) minY = Math.max(minY, +y[1] / 12);
    if ((y = cond.match(/(\d+)年未満/))) maxY = +y[1];
    text = text.replace(/[（(].*$/, '').trim();
    if (!text) return;
    list.push({ n: toNum((cond.replace(/,/g, '').match(/\d+/) || [''])[0]), minY: minY, maxY: maxY, text: text });
  });
  if (!list.length) return '';
  var ok = list.filter(function (x) {
    if (!isNaN(x.n) && shares < x.n) return false;
    if (known && (years + 0.02 < x.minY || (x.maxY !== null && years >= x.maxY))) return false;
    return true;
  });
  if (!ok.length) return list[0].text;
  var best = ok.reduce(function (a, b) {
    var an = isNaN(a.n) ? -1 : a.n, bn = isNaN(b.n) ? -1 : b.n;
    if (bn !== an) return bn > an ? b : a;
    return (known ? b.minY > a.minY : b.minY < a.minY) ? b : a;
  });
  return known ? pickTier(best.text, years) : best.text;
}

/** 「1年以上3年未満1,000円分／3年以上2,000円分」のような年数の段から、保有年数に合う1つを選ぶ。読めなければそのまま。 */
function pickTier(text, years) {
  var parts = text.split(/[／\/]/), re = /(?:継続|保有)?(?:(\d+)年以上(\d+)年未満|(\d+)〜(\d+)年未満|(\d+)年以上|(\d+)年未満)[＝=:：]?\s*/;
  if (parts.length < 2) return text;
  var head = '', tiers = [];
  for (var i = 0; i < parts.length; i++) {
    var m = parts[i].match(re);
    if (!m) return text;
    if (i === 0) head = parts[i].slice(0, m.index).replace(/^\d[\d,]*〜[\d,]*株未満[:：]/, '').replace(/[:：]\s*$/, ' ');
    var lo = +(m[1] || m[3] || m[5] || 0), hi = m[2] || m[4] || m[6];
    tiers.push({ lo: lo, hi: hi ? +hi : null, value: parts[i].slice(m.index + m[0].length).trim() });
  }
  var hit = tiers.filter(function (t) { return years + 0.02 >= t.lo && (t.hi === null || years < t.hi); })
    .sort(function (a, b) { return b.lo - a.lo; })[0];
  if (!hit || !hit.value) return text;
  return (head.trim() ? head.trim() + ' ' : '') + hit.value;
}

/** 「月ごとの最低株数」（例 9月:500株、6月:要確認）から、その権利月の決まりを返す。数字か '要確認'、無ければ null。 */
function monthRule(text, rightsMonth) {
  var out = null;
  half(text).split(/[,、\s]+/).forEach(function (t) {
    var m = t.match(/^(\d{1,2})月[:：](.+)$/);
    if (!m || +m[1] !== rightsMonth) return;
    out = /要確認/.test(m[2]) ? '要確認' : toNum(m[2]);
  });
  return typeof out === 'number' && isNaN(out) ? null : out;
}

/** 1銘柄・1名義の判定。返り値 {kind:'開ける'|'要確認'|'開けなくてよい', reason} */
function judge(cond, h, rightsDate) {
  var note = cond['メモ'] ? '（' + String(cond['メモ']).slice(0, 40) + '…）' : '';
  if (half(cond['優待あり']) === '未確認') return { kind: '要確認', reason: '優待の有無が未確認' + note };
  if (h.flag) return { kind: '要確認', reason: h.flag };
  if (String(h.basis || '').indexOf('株数を読めない') >= 0) return { kind: '要確認', reason: '株数を読めなかった' };
  var min = toNum(cond['最低株数']);
  if (!isNaN(min) && h.shares < min) return { kind: '開けなくてよい', reason: '株数不足（' + h.shares + '株、' + min + '株から）' };
  var keep = half(cond['継続保有_年']);
  if (keep === '') return { kind: '要確認', reason: '継続保有の条件が不明' + note };
  keep = Number(keep);
  var st = parseStart(h.start);
  if (keep > 0) {
    if (!st) return { kind: '要確認', reason: '保有開始が不明（' + keep + '年以上が必要）' };
    var held = yearsBetween(st.date, rightsDate);
    if (held + 0.02 >= keep) return { kind: '開ける', reason: keep + '年以上の保有を満たす' + note };
    if (st.before2024) return { kind: '要確認', reason: '2024年より前から保有。' + keep + '年以上かを確かめる' };
    if (String(h.basis || '').indexOf(UNKNOWN_START) >= 0) return { kind: '要確認', reason: '保有開始が分からない（最初の記録から保有。' + keep + '年以上が必要）' };
    if (h.firstSeen && keep - held <= 0.1) return { kind: '要確認', reason: '保有開始は、最初に記録した日からの推定。' + keep + '年にわずかに届かない' };
    return { kind: '開けなくてよい', reason: '保有期間不足（' + held.toFixed(1) + '年、' + keep + '年から）' };
  }
  if (h.startDate && h.startDate > rightsDate) {
    if (h.firstSeen || String(h.basis || '').indexOf(UNKNOWN_START) >= 0) return { kind: '要確認', reason: '権利日の後に初めて確認。権利日より前に買ったか確かめる' };
    return { kind: '開けなくてよい', reason: '権利日より後に購入' };
  }
  return { kind: '開ける', reason: '条件を満たす' + note };
}

/**
 * 今月の封筒一覧と警告を作る。records：記録（{month, owner, code, name, shares, start, basis, copied}）
 */
function buildList(conds, records, now, month) {
  var out = [], warns = [], seen = {}, unsure = [], noMonth = [];
  var latest = records.length ? Math.max.apply(null, records.map(function (r) { return r.copied || 0; })) : 0;
  conds.forEach(function (c) {
    var code = half(c['銘柄コード']), ari = half(c['優待あり']);
    seen[code] = true;
    if (['あり', '未確認', 'なし'].indexOf(ari) < 0) { warns.push('条件表の「優待あり」が読めない：' + code + ' ' + c['銘柄名']); return; }
    if (ari === 'なし') return;
    var ship = parseShipping(c['発送月']);
    if (!ship.length) {
      if (records.some(function (r) { return r.code === code && r.shares > 0; })) (ari === 'あり' ? noMonth : unsure).push(code + ' ' + c['銘柄名']);
      return;
    }
    // 年2回などで、一部の権利月だけ届く月が無いと、その回は一覧に出ないので知らせる（持ったことのある銘柄だけ）
    var lost = half(c['権利月']).split(/[,、]/).map(Number).filter(function (m) { return m && !ship.some(function (p) { return p.rights === m; }); });
    if (lost.length && records.some(function (r) { return r.code === code && r.shares > 0; }))
      warns.push(lost.join('・') + '月の権利分は届く月が分からず、一覧に出ません。封筒が来たら開けて確かめる：' + code + ' ' + c['銘柄名']);
    ship.forEach(function (p) {
      if (p.ship !== month) return;
      var rd = rightsDateFor(p.ship, p.rights, now.getFullYear());
      if (p.year && rd.getFullYear() !== p.year) return;   // 年つきは、その年の権利日の分だけ
      var hs = holdingsAt(records, rd);
      Object.keys(hs).forEach(function (k) {
        var parts = k.split('|');
        if (parts[1] !== code || hs[k].shares <= 0) return;
        var mo = monthRule(c['月ごとの最低株数'], p.rights);
        var j = judge(typeof mo === 'number' ? Object.assign({}, c, { '最低株数': mo }) : c, hs[k], rd);
        if (mo === '要確認' && j.kind === '開ける') j = { kind: '要確認', reason: p.rights + '月分は条件が細かい（条件表の説明を確かめる）' };
        out.push({ owner: parts[0], code: code, name: c['銘柄名'], kind: j.kind, reason: j.reason, shares: hs[k].shares,
                   min: toNum(typeof mo === 'number' ? mo : c['最低株数']),
                   type: c['優待の種類'], content: contentFor(c['必要株数の段階'], hs[k].shares, heldYears(hs[k].start, rd), p.rights) || c['優待の種類'], how: c['届け方'], deadline: c['申込み期限'], when: c['発送時期'], rights: p.rights });
      });
    });
  });
  // 安全網：名義ごとでは株数不足でも、株数不足の名義を合わせると最低株数に届く会社は「要確認」に回す
  // （同じ人の口座が別の名義に分かれて読まれたときの見逃しを防ぐ）
  var groups = {};
  out.forEach(function (x) { if (/^株数不足/.test(x.reason)) (groups[x.code + '|' + x.rights] = groups[x.code + '|' + x.rights] || []).push(x); });
  Object.keys(groups).forEach(function (g) {
    var xs = groups[g], owners = {};
    xs.forEach(function (x) { owners[x.owner] = Number(x.shares) || 0; });  // 条件表に同じ会社が2行あっても1人は1回だけ数える
    if (Object.keys(owners).length < 2) return;
    var sum = Object.keys(owners).reduce(function (s, o) { return s + owners[o]; }, 0), min = xs[0].min;
    if (isNaN(min) || sum < min) return;
    xs.forEach(function (x) { x.kind = '要確認'; x.reason = '名義ごとでは株数不足。' + xs.map(function (y) { return y.owner; }).join('・') + 'の合計は' + sum + '株（同じ人の口座なら開ける）'; });
  });
  if (noMonth.length) warns.push('優待はあるが、届く月が分からず一覧に出ない銘柄。封筒が来たら開けて確かめる：' + noMonth.join('、'));
  if (unsure.length) warns.push('優待があるか未確認で、届く月も分からない銘柄。封筒が来たら開けて確かめる：' + unsure.join('、'));
  var missing = records.filter(function (r) { return r.copied === latest && !seen[r.code]; })
    .map(function (r) { return r.code + ' ' + r.name; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
  if (missing.length) warns.push('条件表に無い銘柄（調べて足す）：' + missing.join('、'));
  if (!conds.length) warns.push('条件表が空か、見出しを読めませんでした。');
  return { list: out, warns: warns };
}

function cut(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }

function formatMail(list, year, month, warns) {
  var ym = year + '年' + month + '月';
  var count = function (k) { return list.filter(function (x) { return x.kind === k; }).length; };
  var subject = '【優待封筒】' + ym + '　開ける' + count('開ける') + '・要確認' + count('要確認');
  var lines = [ym + 'に届く見込みの株主の封筒です。', ''];
  (warns || []).forEach(function (w) { lines.push('⚠️ ' + w); });
  if ((warns || []).length) lines.push('');
  if (!list.length) lines.push('条件表の上では、今月届く優待の封筒はありません。', '');
  ['開ける', '要確認', '開けなくてよい'].forEach(function (kind) {
    var xs = list.filter(function (x) { return x.kind === kind; });
    if (!xs.length) return;
    lines.push('■ ' + kind + '（' + xs.length + '）');
    var owners = {};
    xs.forEach(function (x) { (owners[x.owner] = owners[x.owner] || []).push(x); });
    Object.keys(owners).forEach(function (o) {
      lines.push('◎ ' + o + 'あて');
      owners[o].forEach(function (x) {
        if (kind === '開けなくてよい') { lines.push('・' + x.name + '：' + x.reason); return; }
        var how = howLabel(x.how), dl = deadlineOf(x);
        var extra = [x.content || x.type, how, dl ? (dl === CHECK_INSIDE ? dl : '期限 ' + dl) : ''].filter(Boolean).join('／');
        lines.push('・' + x.name + '（' + x.code + '）' + (extra ? '：' + cut(extra, 80) : ''));
        if (kind === '要確認') lines.push('　理由：' + x.reason);
      });
    });
    lines.push('');
  });
  lines.push(FOOT);
  return { subject: subject, body: lines.join('\n'), html: formatHtml(list, ym, warns) };
}

var FOOT = '条件は各社の公式IRを AI が調べた結果で、読み違いがありえます。大事な優待は会社の公式ページで確かめてください。「開けなくてよい」の封筒も、迷ったら開けて確かめてください。';

/** 届け方は、封筒を開けるときに役立つものだけ短く（同封・未確認は書かない） */
function howLabel(how) {
  var s = String(how || '');
  if (/申込/.test(s)) return '申込みが必要';
  if (/^別送/.test(s)) return '別便で届く';
  return '';
}
var CHECK_INSIDE = '期限は封筒の中で確認';
/** 申込み期限を短く：かっこ内の説明は削る。日付が分からず申込みが要りそうなものは「封筒の中で確認」。 */
function deadlineOf(x) {
  var raw = String(x.deadline || ''), s = raw.split(/[（(]/)[0].trim();
  if (/^なし/.test(s)) return '';
  var m = s.match(/(\d{4})[年\/-](\d{1,2})[月\/-](\d{1,2})/g);
  if (m) { var last = m[m.length - 1].match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
    if (new Date(+last[1], +last[2] - 1, +last[3]) < new Date(new Date().toDateString())) return CHECK_INSIDE; }
  if (/\d/.test(s) && !/^未確認/.test(s)) return s;
  return (howLabel(x.how) === '申込みが必要' || /案内|選択|申込|ハガキ|はがき/.test(raw)) ? CHECK_INSIDE : '';
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/** 同じ会社（同じ区分）は1枚にまとめ、通数を数える。宛名（名義）はカードに書かない。 */
function mergeByCode(xs) {
  var o = {}, out = [];
  xs.forEach(function (x) { if (o[x.code]) { o[x.code].count++; return; } o[x.code] = Object.assign({}, x, { count: 1 }); out.push(o[x.code]); });
  return out;
}

/** メール用の HTML（カード型）。会社名を大きく、横に銘柄コード。名前順（かな・カナは五十音、漢字は文字コード順）。 */
/** 同じ会社が「開ける・要確認」と「開けなくてよい」に分かれたとき、名義を添える（どちらの封筒か分かるように）。 */
function splitCodes(list) {
  var k = {}; list.forEach(function (x) { (k[x.code] = k[x.code] || {})[x.kind === '開けなくてよい' ? 'no' : 'yes'] = true; });
  return function (code) { return !!(k[code] && k[code].yes && k[code].no); };
}
function ownersOf(list, x) {
  return list.filter(function (y) { return y.code === x.code && y.kind === x.kind; }).map(function (y) { return y.owner; })
    .filter(function (o, i, a) { return a.indexOf(o) === i; }).join('・');
}

function formatHtml(list, ym, warns) {
  var F = 'font-family:-apple-system,\'Hiragino Sans\',sans-serif;';
  var byName = function (a, b) { return String(a.name).localeCompare(String(b.name), 'ja'); };
  var split = splitCodes(list);
  var h = ['<div style="' + F + 'color:#1f2937;max-width:800px">', '<p style="font-size:15px;margin:0 0 12px">' + esc(ym) + 'に届く見込みの株主の封筒です。</p>'];
  (warns || []).forEach(function (w) { h.push('<p style="font-size:13px;color:#92400e;background:#fef3c7;padding:8px 10px;border-radius:6px;margin:0 0 8px">⚠️ ' + esc(w) + '</p>'); });
  if (!list.length) h.push('<p style="font-size:14px">条件表の上では、今月届く優待の封筒はありません。</p>');
  ['開ける', '要確認'].forEach(function (kind) {
    var xs = mergeByCode(list.filter(function (x) { return x.kind === kind; })).sort(byName);
    if (!xs.length) return;
    h.push('<p style="font-size:16px;font-weight:bold;margin:20px 0 8px">' + kind + '（' + xs.length + '）</p>');
    xs.forEach(function (x) {
      var dl = deadlineOf(x), how = howLabel(x.how);
      var sub = [cut(x.content || x.type, 30), how].filter(Boolean).map(esc).join('・');
      h.push('<div style="display:inline-block;vertical-align:top;box-sizing:border-box;width:250px;max-width:100%;border:1px solid ' + (dl ? '#f87171' : '#d1d5db') + ';border-radius:10px;padding:10px 12px;margin:0 8px 8px 0">' +
        '<div><span style="font-size:18px;font-weight:bold">' + esc(x.name) + '</span> <span style="font-size:12px;color:#6b7280">' + esc(x.code) + (x.count > 1 ? '・' + x.count + '通' : '') + (split(x.code) ? '・' + esc(ownersOf(list, x)) + 'あて' : '') + '</span></div>' +
        (sub ? '<div style="font-size:13px;color:#4b5563;margin-top:2px">' + sub + '</div>' : '') +
        (dl ? '<div style="font-size:13px;color:#dc2626;margin-top:2px">' + (dl === CHECK_INSIDE ? dl : '申込み期限 ' + esc(cut(dl, 40))) + '</div>' : '') +
        (kind === '要確認' ? '<div style="font-size:13px;color:#92400e;margin-top:2px">理由：' + esc(x.reason) + '</div>' : '') + '</div>');
    });
  });
  var no = mergeByCode(list.filter(function (x) { return x.kind === '開けなくてよい'; })).sort(byName);
  if (no.length) {
    h.push('<p style="font-size:14px;font-weight:bold;color:#6b7280;margin:20px 0 4px">開けなくてよい（' + no.length + '）</p>');
    no.forEach(function (x) { h.push('<div style="font-size:13px;color:#6b7280;margin:0 0 2px">・' + esc(x.name) + ' <span style="font-size:11px">' + esc(x.code) + (split(x.code) ? '・' + esc(ownersOf(list, x)) + 'あて' : '') + '</span>：' + esc(x.reason) + '</div>'); });
  }
  h.push('<p style="font-size:12px;color:#6b7280;margin:20px 0 0">' + esc(FOOT) + '</p></div>');
  return h.join('\n');
}

module.exports = { parseShipping: parseShipping, rightsDateFor: rightsDateFor, judge: judge, buildList: buildList,
  formatMail: formatMail, formatHtml: formatHtml, monthRule: monthRule, deadlineOf: deadlineOf, contentFor: contentFor, parseStart: parseStart, monthKey: monthKey, makeRecordRows: makeRecordRows, holdingsAt: holdingsAt, ownerOf: ownerOf, ownerWarnings: ownerWarnings,
  heldYears: heldYears, pickTier: pickTier, half: half, howLabel: howLabel, cut: cut, esc: esc, mergeByCode: mergeByCode, splitCodes: splitCodes, ownersOf: ownersOf, CHECK_INSIDE: CHECK_INSIDE };
