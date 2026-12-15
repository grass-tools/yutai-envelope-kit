// 証券会社（SBI証券・楽天証券）の CSV を読み、判定のプログラムが読む「持ち株_日付.tsv」に変える。ネットには出ない。
// 判定・記録・メールは tools/monthly.js が、この tsv を読んで行う。
//
//   node tools/broker-csv.js find
//       ダウンロードの CSV を調べ、誰の分かの見当と、次に打つ import の命令を出す（何も変えない）
//   node tools/broker-csv.js import --as "SaveFile.csv=太郎" --as "assetbalance(JP)_….csv=花子"
//       保有一覧を 持ち株_日付.tsv に変える。初回と口座を足したときは、取引履歴の CSV も渡すと保有開始を計算する。使った CSV はゴミ箱へ
//       --closed 太郎:SBI証券  もう使わない・全部売った口座（前は CSV があった口座が無いときは、売ったことにしないよう止まるため）
//       --keep                 CSV をゴミ箱へ移さない（試すとき）
//   node tools/broker-csv.js undo
//       直前の import を無かったことにする（誰の分かを間違えたとき。メールの一覧を作る前だけ）。CSV はダウンロードへ戻す
//
// 読む CSV（中身で見分けるので、ファイル名は変わってもよい）：
//   保有一覧＝SBI「保有証券一覧」・楽天「保有商品一覧 → 国内株式」／取引履歴＝SBI「約定履歴照会」・楽天「取引履歴（国内株式）」
// CSV に名義の欄は無い。誰の分かは本人に確かめ、--as で受け取る。口座の組み合わせは data/real/accounts.json に控える。
const fs = require('fs'), path = require('path'), os = require('os');
const real = process.env.YUTAI_REAL || path.join(__dirname, '..', 'data/real');
const DL = process.env.YUTAI_DOWNLOADS || path.join(os.homedir(), 'Downloads');
const TRASH = process.env.YUTAI_TRASH || path.join(os.homedir(), '.Trash');
const F = { records: path.join(real, 'records.tsv'), initial: path.join(real, 'records-initial.tsv'), accounts: path.join(real, 'accounts.json'), last: path.join(real, 'import-last.json') };
const RECORD_HEAD = ['記録月', '名義', '銘柄コード', '銘柄名', '株数', '保有開始', '保有開始の根拠', 'コピー日'];
const SBI = 'SBI証券', RAKUTEN = '楽天証券', DAY = 86400000;

const half = s => String(s == null ? '' : s).replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
const num = s => { const t = half(s).replace(/[,株\s]/g, ''); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; };
const isCode = s => /^\d[\dA-Z]\d[\dA-Z]\d?$/.test(half(s));   // 5桁は優先株など
const toDate = s => { const m = String(s || '').match(/(\d{4})[\/年-](\d{1,2})[\/月-](\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const ymd = (d, sep) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(sep || '/');
const midnight = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const nfc = s => String(s).normalize('NFC');

/** CSV の文字を読む。証券会社の CSV は Shift_JIS。開き直して保存した UTF-8 も読む。 */
function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch (e) { return new TextDecoder('shift_jis').decode(buf); }
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

/** 中身で種類を見分けて読む。関係ない CSV は null、形が変わって読めなければ Error。 */
function readBroker(text) {
  const rows = parseCsv(text).map(r => r.map(half)), top = rows.slice(0, 15);
  const has = (r, ...w) => w.every(x => r.some(c => c.startsWith(x)));
  if (top.some(r => /^保有証券一覧/.test(r[0] || ''))) return holdings(rows, SBI, '保有株数');
  if (top.some(r => /^■(現在の評価額合計|特定口座|NISA|一般口座)/.test(r[0] || ''))) return holdings(rows, RAKUTEN, '保有数量');
  if (top.some(r => /^約定履歴照会/.test(r[0] || ''))) return trades(rows, SBI, '取引', '約定数量', /現物買/, /現物売/);
  if (top.some(r => has(r, '約定日', '受渡日', '銘柄コード', '売買区分', '数量'))) return trades(rows, RAKUTEN, '売買区分', '数量', /^買付/, /^売付/);
  return null;
}

function holdings(rows, broker, sharesHead) {
  const list = {}; let c = null, heads = 0;
  rows.forEach((r, i) => {
    const code = r.indexOf('銘柄コード'), shares = r.findIndex(x => x.startsWith(sharesHead));
    if (code >= 0 && shares >= 0) { c = { code, shares, name: r.findIndex(x => x.startsWith('銘柄名')) }; heads++; return; }
    if (r.filter(x => x !== '').length === 1) { c = null; return; }  // 区分の題（特定・NISA・投資信託など）。見出しが出るまで読まない
    if (!c || !isCode(r[c.code])) return;
    const n = num(r[c.shares]), k = r[c.code];
    if (isNaN(n)) throw new Error(broker + 'の保有一覧の' + (i + 1) + '行目の株数を読めません。CSV の形が変わった可能性があります。');
    list[k] = list[k] || { code: k, name: r[c.name] || k, shares: 0 };
    list[k].shares += n;
  });
  // 見出しが無くても、銘柄らしい行が1つも無ければ「0銘柄」（全部売った口座など。import は --closed と言われるまで止まる）
  if (!heads && rows.some(r => r.some((x, i) => isCode(x) && r[i + 1] && isNaN(num(r[i + 1])) && r.slice(i + 2).some(y => !isNaN(num(y)))))) throw new Error(broker + 'の保有一覧に、国内株式の見出し（銘柄コード・' + sharesHead + '）がありません。国内株式の CSV か、形が変わっていないかを確かめてください。');
  return { kind: '保有一覧', broker, list: Object.values(list).filter(x => x.shares > 0) };
}

function trades(rows, broker, sideHead, sharesHead, buy, sell) {
  const at = rows.findIndex(r => r.includes('約定日') && r.includes('銘柄コード') && r.includes(sideHead));
  if (at < 0) throw new Error(broker + 'の取引履歴の見出しを読めません。CSV の形が変わった可能性があります。');
  const h = rows[at], col = { day: h.indexOf('約定日'), settle: h.indexOf('受渡日'), name: h.findIndex(x => x === '銘柄' || x === '銘柄名'), code: h.indexOf('銘柄コード'), side: h.indexOf(sideHead), n: h.findIndex(x => x.startsWith(sharesHead)) };
  // SBI は前置きに照会した期間がある（ただし入っている売買は直近2年だけ。historyFrom で直す）。楽天は始まりの日が分からない
  let from = null;
  const p = rows.slice(0, at).findIndex(r => r.includes('約定開始年月日'));
  if (p >= 0) from = toDate(rows[p + 1][rows[p].indexOf('約定開始年月日')]);
  const list = [];
  rows.slice(at + 1).forEach((r, i) => {
    if (!isCode(r[col.code])) return;
    const day = toDate(r[col.day]), n = num(r[col.n]), side = buy.test(r[col.side]) ? 1 : sell.test(r[col.side]) ? -1 : 0;
    if (!day || isNaN(n)) throw new Error(broker + 'の取引履歴の' + (at + i + 2) + '行目を読めません。CSV の形が変わった可能性があります。');
    list.push({ code: r[col.code], name: r[col.name] || r[col.code], day, settle: toDate(r[col.settle]) || day, n, side });  // side 0＝入庫・出庫・信用など（保有開始を決めない印）
  });
  return { kind: '取引履歴', broker, from, list };
}

/**
 * 保有開始：最後に0株になったあと、最初に買った日。今の株数から新しい順に売買を戻して求める（同じ日に売って買い直した分は、続けて保有とみる）。
 * 買い足して今の株数になった株は、100株（100株未満しか無い株は今の株数）に届いた日を入れる。継続保有は「100株以上を◯年」と数える会社が多いため。
 * その前から少し持っていた・履歴の始まりより前から持っている・入庫がある・分割などで合わない株は、根拠に「保有開始は不明」と書く
 * （judge.js は、入れた日からで年数が足りれば「開ける」、足りなければ「要確認」にする）。
 */
function startOf(shares, list, from) {
  const vague = d => ({ start: d ? ymd(d) : '不明', basis: d ? '証券会社の履歴では、遅くともこの日から保有（保有開始は不明）' : '証券会社の履歴では分からない（保有開始は不明）' });
  const need = Math.min(100, shares), days = {};
  list.forEach(t => { const k = t.day.getTime(), d = days[k] = days[k] || { day: t.day, net: 0, buy: false, other: false };
    d.net += t.side * t.n; if (t.side > 0) d.buy = true; if (!t.side) d.other = true; });
  let left = shares, last = null;
  for (const d of Object.values(days).sort((a, b) => b.day - a.day)) {
    if (d.other) return vague(d.day);
    left -= d.net; last = d.day;
    if (Math.abs(left) < 1e-6 && d.buy) return { start: ymd(d.day), basis: '証券会社の履歴' };
    if (left < need - 1e-6) return vague(d.day);   // この日より前は、必要な株数に足りないか、株数が合わない
  }
  return vague(from || last);
}

/** 履歴の本当の始まり。SBI は前置きに古い日を書いても、実際に入るのは落とした日から2年分だけ。 */
function historyFrom(from, day) {
  if (!from) return null;
  const two = new Date(day.getFullYear() - 2, day.getMonth(), day.getDate());
  return from > two ? from : two;
}

/** ダウンロードの証券会社の CSV。保有一覧の日付は、ファイル名の日付（楽天）か、保存した日（SBI）。 */
function scan() {
  if (!fs.existsSync(DL)) return [];
  const out = [];
  fs.readdirSync(DL).filter(n => /\.csv$/i.test(n)).forEach(n => {
    const file = path.join(DL, n), st = fs.statSync(file);
    if (!st.isFile() || st.size > 5e6) return;
    let d; try { d = readBroker(decode(fs.readFileSync(file))); } catch (e) { d = { error: e.message }; }
    if (!d) return;
    const m = nfc(n).match(/_(20\d{2})(\d{2})(\d{2})(?=[_. (])/);
    out.push(Object.assign(d, { name: nfc(n), file, mtime: st.mtimeMs, day: m ? new Date(+m[1], +m[2] - 1, +m[3]) : midnight(st.mtimeMs) }));
  });
  return out.sort((a, b) => b.mtime - a.mtime);
}

const readRows = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim()).map(l => l.split('\t')).filter(r => r[0] !== '記録月') : null;
const recordFile = () => fs.existsSync(F.records) ? F.records : fs.existsSync(F.initial) ? F.initial : null;
/** いちばん新しい記録の持ち株：{名義: {コード: 株数}} と、その日付。 */
function lastRecord() {
  const rows = (recordFile() ? readRows(recordFile()) : []).map(r => ({ r, day: (toDate(r[7]) || new Date(0)).getTime() })), by = {};
  const day = Math.max(0, ...rows.map(x => x.day));
  // 同じ日に初期分と毎月分があれば、毎月分だけを数える
  const on = rows.filter(x => day && x.day === day), month = on.map(x => x.r[0] === '初期' ? '0000-00' : x.r[0]).sort().pop();
  on.filter(x => (x.r[0] === '初期' ? '0000-00' : x.r[0]) === month).forEach(({ r }) => { (by[r[1]] = by[r[1]] || {})[r[2]] = (by[r[1]][r[2]] || 0) + (num(r[4]) || 0); });
  return { by, day };
}
const readAccounts = () => fs.existsSync(F.accounts) ? JSON.parse(fs.readFileSync(F.accounts, 'utf8')) : [];
const sharesOf = f => Object.fromEntries(f.list.map(x => [x.code, x.shares || 1]));
/** 2つの持ち株の近さ（0〜1）。銘柄の重なりと、株数まで同じ割合の平均。 */
function near(a, b) {
  const A = Object.keys(a), all = new Set([...A, ...Object.keys(b)]);
  if (!A.length || !all.size) return 0;
  return (A.filter(c => c in b).length + A.filter(c => a[c] === b[c]).length) / 2 / all.size;
}
/**
 * 1つの CSV を1人に割り当てる（同じ人に2つは割り当てない）。全員分の近さの合計がいちばん大きい組み合わせを選ぶ。
 * 1つずつ近い順に決めると、妻が夫と同じ株を買い足した月に逆になるため。僅差のほかの組み合わせがあれば close の印を付ける。
 */
function assign(files, cands, score) {
  const fs6 = files.slice(0, 6), all = [];
  const go = (i, used, total, pick) => {
    if (i === fs6.length) { all.push({ total, pick }); return; }
    go(i + 1, used, total, pick);
    cands.forEach(c => { if (used.includes(c)) return; const v = score(fs6[i], c); if (v >= 0.4) go(i + 1, [...used, c], total + v, [...pick, [fs6[i], c, v]]); });
  };
  go(0, [], 0, []);
  // 合計が同じなら、新しい CSV を使う組（落とし直しの新しい方）を先に
  const fresh = x => x.pick.reduce((t, [f]) => t + f.mtime, 0);
  all.sort((a, b) => (b.total - a.total) || (fresh(b) - fresh(a)));
  all[0].pick.forEach(([f, c, v]) => { f.owner = c.owner; f.rate = v; });
  const rival = all.slice(1).find(x => x.pick.length === all[0].pick.length && x.pick.some(([f, c]) => f.owner && c.owner !== f.owner));
  if (rival && all[0].total - rival.total < 0.15 * all[0].pick.length) all[0].pick.forEach(([f]) => { f.close = true; });
}

/** 誰の分かの見当。保有一覧は前の記録と、取引履歴は保有一覧と見比べる。決め手が無ければ owner は空。似た CSV どうしには印（twin）を付ける。 */
function guess(files) {
  const { by } = lastRecord(), accounts = readAccounts(), kinds = k => files.filter(f => f.kind === k);
  files.forEach(f => { f.owner = ''; f.rate = 0; });
  [SBI, RAKUTEN].forEach(b => {
    const hold = kinds('保有一覧').filter(f => f.broker === b), hist = kinds('取引履歴').filter(f => f.broker === b);
    // 記録は口座ごとではなく人ごとなので、「この CSV の株が、その人の記録にどれだけあるか」で見る
    const names = accounts.filter(a => a.broker === b).map(a => a.owner);
    assign(hold, names.filter(o => by[o]).map(owner => ({ owner, has: by[owner] })), (f, c) => {
      const x = sharesOf(f), k = Object.keys(x); return k.length ? (k.filter(z => z in c.has).length + k.filter(z => x[z] <= c.has[z]).length) / 2 / k.length : 0; });
    assign(hist, hold.filter(f => f.owner), (f, c) => { const x = sharesOf(f), k = Object.keys(x), y = sharesOf(c); return k.length ? k.filter(z => z in y).length / k.length : 0; });
    [hold, hist].forEach(g => g.forEach((f, i) => { const t = g.slice(0, i).find(o => near(sharesOf(f), sharesOf(o)) >= 0.8); if (t) f.twin = t.name; }));
  });
  return files;
}

/** 記録より新しい保有一覧の CSV と、形が変わって読めない証券会社の CSV（monthly.js の check が使う。CSV で使っている人＝accounts.json がある人だけ）。 */
function newHoldings() {
  if (!fs.existsSync(F.accounts)) return [];
  const { day } = lastRecord();
  return scan().filter(f => (f.kind === '保有一覧' || f.error) && f.day.getTime() > day);
}

function cmdFind() {
  const accounts = readAccounts(), { day } = lastRecord(), time = f => { const d = new Date(f.mtime); return ymd(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + 'に保存'; };
  const all = scan(), done = accounts.length ? all.filter(f => f.day.getTime() <= day) : [], now = all.filter(f => !done.includes(f));
  const bad = now.filter(f => f.error), files = guess(now.filter(f => !f.error));
  done.forEach(f => console.log('使わない：' + f.name + '　記録済みの日（' + ymd(new Date(day)) + '）までの CSV'));
  bad.forEach(f => console.log('読めない：' + f.name + '　' + f.error));
  files.forEach(f => console.log([f.kind, f.broker, f.name, time(f), f.list.length + (f.kind === '保有一覧' ? '銘柄' : '件'),
    '見当：' + (f.owner ? f.owner + '（' + Math.round(f.rate * 100) + '%が一致' + (f.close ? '。ほかの人の分にも似ているので、よく確かめる' : '') + '）' : '分からない')].join('｜')));
  files.filter(f => f.twin).forEach(f => console.log('似ている：' + f.name + ' は ' + f.twin + ' とほぼ同じ中身。同じ口座の落とし直しなら新しい方だけを使い、家族の別の口座なら両方使う（本人に聞く）'));
  const hold = files.filter(f => f.kind === '保有一覧'), key = a => a.owner + ':' + a.broker;
  if (!hold.length) { if (bad.length) return 1; console.log('なし：ダウンロードに、新しい SBI証券・楽天証券の保有一覧の CSV がありません'); return 3; }
  const lack = accounts.filter(a => !hold.some(f => key(f) === key(a)));
  if (lack.length) console.log('足りない口座：' + lack.map(a => a.owner + 'の' + a.broker).join('、') + '（見当がつかなかった CSV がその分なら、本人に聞いて当てはめる）');
  const sure = new Set(accounts.map(a => a.owner)).size === 1 && !bad.length && !lack.length && hold.length === accounts.length && hold.every(f => f.owner && f.rate >= 0.7);
  console.log('本人への確認：' + (sure ? '要らない（1人で使っていて、口座の数も中身も前の記録と合う）' : '要る（誰の分かを聞いてから import する）'));
  console.log('次の命令：node tools/broker-csv.js import ' + files.filter(f => !sure || f.kind === '保有一覧').map(f => '--as "' + f.name + '=' + (f.owner || '＜名前＞') + '"').join(' '));
  return 0;
}

/** ある日（受渡日で数える。株主名簿は受渡しの済んだ株で決まるため）の、1人の株数と保有開始。books＝その人の口座ごとの {hold, hist}。 */
function holdingsOn(books, day) {
  const out = {};
  books.forEach(({ hold, hist }) => {
    const now = {}, after = {}, name = {};
    hold.list.forEach(x => { now[x.code] = x.shares; name[x.code] = x.name; });
    (hist ? hist.list : []).forEach(t => { name[t.code] = name[t.code] || t.name; if (t.settle > day) after[t.code] = (after[t.code] || 0) + t.side * t.n; });   // 入庫・出庫（side 0）は、前から持っていたとみなす
    Object.keys(name).forEach(code => {
      const n = (now[code] || 0) - (after[code] || 0);
      if (n < 1e-6) return;
      const st = hist ? startOf(n, hist.list.filter(t => t.code === code && t.settle <= day), historyFrom(hist.from, hist.day))
        : { start: '不明', basis: '取引履歴の CSV が無い（保有開始は不明）' };
      const o = out[code] = out[code] || { code, name: name[code], shares: 0, starts: [] };
      o.shares += n; o.starts.push(st);
    });
  });
  // 口座が2つなら早い方の日。1つでも「保有開始は不明」なら、その印を残す（足りない年数を決めつけない）
  return Object.values(out).map(o => Object.assign(o, earliest(o.starts)));
}
function earliest(starts) {
  const s = [...starts].sort((a, b) => (a.start === '不明') - (b.start === '不明') || (a.start < b.start ? -1 : 1))[0], vague = starts.find(x => x.basis.includes('保有開始は不明'));
  return { start: s.start, basis: (vague || s).basis };
}

/** 直前の import の控え（undo 用）を添えて、まとめて書く。途中で失敗したら全部元に戻す。 */
function commit(writes, tsv) {
  const before = Object.keys(writes).map(f => [f, fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null]);
  const back = () => before.forEach(([f, t]) => { if (t !== null) fs.writeFileSync(f, t); else if (fs.existsSync(f)) fs.unlinkSync(f); });
  try {
    Object.entries(writes).forEach(([f, t]) => fs.writeFileSync(f, t));
    fs.writeFileSync(F.last, JSON.stringify({ before, after: Object.entries(writes), records: fs.existsSync(F.records) ? fs.readFileSync(F.records, 'utf8') : null, tsv, moved: [] }));
  } catch (e) { back(); throw e; }
}

function cmdImport(as, closed, keep) {
  if (!as.length) throw new Error('--as "ファイル名=名前" がありません。先に find を実行してください。');
  const all = scan(), owners = {}, seen = new Set();
  const files = as.map(s => {
    const i = s.lastIndexOf('='), name = nfc(s.slice(0, i)), owner = half(s.slice(i + 1)).replace(/\s+/g, '');
    if (i < 1 || !owner || /[（）()＜＞<>|\t:]/.test(owner)) throw new Error('--as は "ファイル名=名前" の形で書いてください（名前に記号は使えません）：' + s);
    const f = all.find(x => x.name === name);
    if (!f) throw new Error('ダウンロードに証券会社の CSV として見つかりません：' + name);
    if (f.error) throw new Error(name + '：' + f.error);
    if (seen.has(name)) throw new Error('同じ CSV が2回書かれています：' + name + '。1つの CSV は1人の1口座分です。');
    seen.add(name);
    return Object.assign({}, f, { owner });
  });
  const hold = files.filter(f => f.kind === '保有一覧'), hist = files.filter(f => f.kind === '取引履歴');
  if (!hold.length) throw new Error('保有一覧の CSV がありません。');
  files.forEach(f => { const k = [f.kind, f.owner, f.broker].join('|');
    if (owners[k]) throw new Error(f.owner + 'の' + f.broker + 'の' + f.kind + 'が2つあります（' + owners[k] + '、' + f.name + '）。足すと二重になるので、1つだけにしてください。'); owners[k] = f.name; });
  const key = a => a.owner + ':' + a.broker, accounts = readAccounts(), last = lastRecord();
  const days = hold.map(f => f.day.getTime()), day = new Date(Math.max(...days));   // いちばん新しい日にそろえる（使わなかった落とし直しの CSV を、次に「新しい」と読まないため）
  const old = accounts.length ? hold.filter(f => f.day.getTime() <= last.day) : [];
  if (old.length) throw new Error('記録済みの日（' + ymd(new Date(last.day)) + '）までの CSV です：' + old.map(f => f.name).join('、') + '。この口座の保有一覧を落とし直してください。');
  if (Math.max(...days) - Math.min(...days) > 10 * DAY) throw new Error('保有一覧の CSV の日付が10日より離れています。同じころの CSV を落とし直してください。');
  const empty = hold.filter(f => !f.list.length);
  if (empty.length) throw new Error('国内株式が1つも無い CSV です：' + empty.map(f => f.name).join('、') + '。国内株式の保有一覧かを確かめてください。全部売った口座なら、この CSV を外して --closed ' + empty.map(key).join(' --closed ') + ' を付けてください。');
  // 前はあった口座の CSV が無いと、その株を全部売ったことになる。閉じた口座と言われたとき以外は止まる
  const now = hold.map(f => ({ owner: f.owner, broker: f.broker })), added = now.filter(b => !accounts.some(a => key(a) === key(b)));
  const lack = accounts.filter(a => !closed.includes(key(a)) && !now.some(b => key(b) === key(a)));
  if (lack.length) throw new Error('前はあった口座の CSV がありません：' + lack.map(key).join('、') + '。落とし忘れなら足してください。もう使わない口座なら --closed ' + lack.map(key).join(' --closed ') + ' を付けてください。');
  const tsv = path.join(DL, '持ち株_' + ymd(day, '-') + '.tsv');
  if (fs.existsSync(tsv)) throw new Error('同じ日の持ち株ファイルがもうあります：' + path.basename(tsv) + '。二重に数えないよう止めました。直前の import のやり直しなら undo を、そうでなければ使わない方を本人がゴミ箱へ移してください。');
  const stray = hist.filter(f => !hold.some(h => key(h) === key(f)));
  if (stray.length) throw new Error('取引履歴だけで、保有一覧の無い口座があります：' + stray.map(f => f.name + '（' + key(f) + '）').join('、') + '。誰の分かを確かめてください。');

  const writes = {}, notes = [], books = o => hold.filter(f => f.owner === o).map(h => ({ hold: h, hist: hist.find(x => key(x) === key(h)) }));
  const toRow = (month, o, x, copied) => [month, o, x.code, x.name.replace(/\t/g, ' '), x.shares, x.start, x.basis, copied];
  const used = [...hold], text = rows => [RECORD_HEAD, ...rows].map(r => r.join('\t')).join('\n') + '\n';
  if (!recordFile()) {
    // 初回：今の持ち株の初期分と、取引履歴から戻した過去12か月の月末の持ち株（権利日のあとに売り買いした株を、権利日の株数で判定するため）
    const people = [...new Set(hold.map(f => f.owner))], rows = [], eve = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1);
    people.forEach(o => holdingsOn(books(o), day).forEach(x => { if (hold.some(f => f.owner === o && f.list.some(y => y.code === x.code))) rows.push(toRow('初期', o, x, ymd(eve))); }));
    // 注文は約定したが受渡しがまだの株も、今の持ち株として入れる
    hold.forEach(f => f.list.forEach(x => { if (!rows.some(r => r[1] === f.owner && r[2] === x.code)) rows.push(toRow('初期', f.owner, Object.assign({}, x, startOf(x.shares, ((hist.find(h => key(h) === key(f)) || { list: [] }).list).filter(t => t.code === x.code), null)), ymd(eve))); }));
    const vague = rows.filter(r => r[6].includes('保有開始は不明')).length, n = rows.length;
    const limit = Math.max(0, ...hist.map(h => { const d = historyFrom(h.from, h.day); return d ? d.getTime() : 0; }));
    if (hist.length) for (let i = 12; i >= 1; i--) {
      const end = new Date(day.getFullYear(), day.getMonth() - i + 1, 0);
      if (end.getTime() >= limit) people.forEach(o => holdingsOn(books(o), end).forEach(x => rows.push(toRow(ymd(end, '-').slice(0, 7), o, x, ymd(end)))));
    }
    // 直近の月末に無かった株（新しく買った・買い直した）は、正しい保有開始を伝える行を足す（コピー日は空。無いと、売る前の古い開始日が引き継がれる）
    const lastMonth = rows.map(r => r[0]).filter(m => m !== '初期').sort().pop();
    if (lastMonth) rows.filter(r => r[0] === '初期' && !rows.some(x => x[0] === lastMonth && x[1] === r[1] && x[2] === r[2])).forEach(r => rows.push([lastMonth, ...r.slice(1, 7), '']));
    const sold = new Set(rows.map(r => r[1] + r[2]).filter(k => !rows.some(r => r[0] === '初期' && r[1] + r[2] === k)));
    if (sold.size) notes.push('過去12か月に全部売った株：' + sold.size + '銘柄（権利日に持っていれば封筒が届く。条件表を作るときは、この株も調べる）');
    writes[F.initial] = text(rows); used.push(...hist);
    notes.push('保有開始の初期分を作りました：' + n + '行（うち、いつ買ったかが履歴に無いもの ' + vague + '行。年数が足りるか分からない会社は「要確認」に入ります）');
    const bare = hold.filter(h => !hist.some(x => key(x) === key(h)));
    if (bare.length) notes.push('取引履歴の CSV が無い口座：' + bare.map(key).join('、') + '（保有開始は「不明」。このごろ売った株も分からない）');
  } else if (added.length) {
    // 口座を足したとき：前の月までの記録に、その口座の株を足す（足さないと、権利日の株数が足りない・今月から持っていると決めつけてしまう）。
    // 取引履歴があれば、その日の株数と保有開始を戻す。無ければ、今の株を前から持っていたとみなし「保有開始は不明」とする
    const file = recordFile(), rows = readRows(file), mk = m => m === '初期' ? '0000-00' : m, thisMonth = ymd(day, '-').slice(0, 7); let n = 0;
    hold.filter(h => added.some(a => key(a) === key(h))).forEach(h => {
      const own = hist.find(x => key(x) === key(h)), book = [{ hold: h, hist: own }]; if (own) used.push(own);
      const groups = [...new Set(rows.filter(r => mk(r[0]) < thisMonth && toDate(r[7])).map(r => r[0] + '\t' + r[7]))];
      const merge = (month, copied, x) => {
        const mine = rows.find(r => r[0] === month && r[7] === copied && r[1] === h.owner && r[2] === x.code);
        if (!mine) { rows.push(toRow(month, h.owner, x, copied)); return; }
        const e = earliest([{ start: mine[5], basis: mine[6] || '' }, x]);
        mine[4] = (num(mine[4]) || 0) + x.shares; mine[5] = e.start; mine[6] = e.basis;
      };
      groups.forEach(g => { const [month, copied] = g.split('\t'); holdingsOn(book, toDate(copied)).forEach(x => merge(month, copied, x)); });
      // 直近の記録に無い今の株は、保有開始だけを伝える行を足す（コピー日は空）
      const lastMonth = groups.map(g => g.split('\t')[0]).sort((a, b) => mk(a) < mk(b) ? -1 : 1).pop() || '初期';
      h.list.forEach(x => { n++;
        const st = own ? startOf(x.shares, own.list.filter(t => t.code === x.code), historyFrom(own.from, own.day)) : { start: '不明', basis: '取引履歴の CSV が無い（保有開始は不明）' };
        // 保有開始だけを伝える行が前からあれば、早い方の日と「不明」の印をそちらにも移す（日付のある行が優先され、印が消えるため）
        rows.filter(r => r[1] === h.owner && r[2] === x.code && !r[7]).forEach(r => { const e = earliest([{ start: r[5], basis: r[6] || '' }, st]); r[5] = e.start; r[6] = e.basis; });
        if (!rows.some(r => r[0] === lastMonth && r[1] === h.owner && r[2] === x.code)) rows.push(toRow(lastMonth, h.owner, Object.assign({}, x, st), '')); });
      const sold = own ? new Set(own.list.map(t => t.code).filter(c => !h.list.some(x => x.code === c) && rows.some(r => r[1] === h.owner && r[2] === c))) : new Set();
      if (sold.size) notes.push('足した口座で、過去12か月に全部売った株：' + [...sold].join('、') + '（権利日に持っていれば封筒が届く。条件表に無ければ、この株も調べる）');
    });
    writes[file] = text(rows);
    notes.push('足した口座：' + added.map(key).join('、') + '（' + n + '銘柄の株数と保有開始を、前の記録に足しました。取引履歴が無ければ、前から持っていて保有開始は「不明」とみなす）');
  }
  const idle = hist.filter(f => !used.includes(f));
  if (idle.length) notes.push('今回は使わなかった取引履歴：' + idle.map(f => f.name).join('、') + '（保有開始は前の記録を使う。CSV はダウンロードに残した）');
  const lines = [['銘柄コード', '銘柄名', '保有数', '保有金融機関', 'コピー日']];
  hold.forEach(f => f.list.forEach(x => lines.push([x.code, x.name.replace(/\t/g, ' '), x.shares, f.broker + '(' + f.owner + ')', ymd(day)])));
  writes[F.accounts] = JSON.stringify(now, null, 1) + '\n';
  writes[tsv] = lines.map(r => r.join('\t')).join('\n') + '\n';
  fs.mkdirSync(real, { recursive: true });
  commit(writes, tsv);

  hold.forEach(f => console.log(f.owner + '：' + f.broker + ' ' + f.list.length + '銘柄・' + f.list.reduce((t, x) => t + x.shares, 0) + '株'));
  notes.forEach(n => console.log(n));
  console.log('作りました：' + path.basename(tsv));
  if (keep) return;
  // ここまでで読み込みは終わっている。ゴミ箱へ移せなくても、読み込みは成功のまま知らせる
  const moved = [], stuck = [];
  used.forEach(f => { let to = path.join(TRASH, path.basename(f.file)); if (fs.existsSync(to)) to = to.replace(/(\.csv)?$/i, '_' + Date.now() + '.csv');
    try { fs.renameSync(f.file, to); moved.push([f.file, to]); } catch (e) { stuck.push(f.name); } });
  fs.writeFileSync(F.last, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(F.last, 'utf8')), { moved })));
  if (moved.length) console.log('使った CSV ' + moved.length + '件をゴミ箱へ移しました。');
  if (stuck.length) console.log('注意：ゴミ箱へ移せなかった CSV があります（本人に移してもらう）：' + stuck.join('、'));
}

function cmdUndo() {
  if (!fs.existsSync(F.last)) throw new Error('取り消せる import がありません。');
  const o = JSON.parse(fs.readFileSync(F.last, 'utf8'));
  if (o.after.some(([f, t]) => !fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== t) || o.records !== (fs.existsSync(F.records) ? fs.readFileSync(F.records, 'utf8') : null))
    throw new Error('import のあとに記録が進んでいる（一覧を作った・手で直した）ので、取り消せません。');
  o.before.forEach(([f, t]) => { if (t !== null) fs.writeFileSync(f, t); else fs.unlinkSync(f); });
  const back = o.moved.filter(([from, to]) => fs.existsSync(to) && !fs.existsSync(from));
  back.forEach(([from, to]) => fs.renameSync(to, from));
  fs.unlinkSync(F.last);
  console.log('直前の import を取り消しました。CSV ' + back.length + '件をダウンロードへ戻しました' + (back.length < o.moved.length ? '（残りはゴミ箱に無い。落とし直す）' : '') + '。');
}

module.exports = { decode, readBroker, startOf, historyFrom, newHoldings };
if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2), vals = f => args.map((a, i) => a === f ? args[i + 1] : null).filter(Boolean);
  try {
    if (cmd === 'find') process.exitCode = cmdFind();
    else if (cmd === 'undo') cmdUndo();
    else if (cmd === 'import') cmdImport(vals('--as'), vals('--closed').map(nfc), args.includes('--keep'));
    else { console.log('使い方：node tools/broker-csv.js find ／ import --as "ファイル名=名前" [--as …] [--closed 名前:証券会社] [--keep] ／ undo'); process.exitCode = 2; }
  } catch (e) { console.error('エラー：' + e.message); process.exitCode = 1; }
}
