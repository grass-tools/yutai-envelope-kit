// 条件表の見張り：毎月の定期タスクが、持ち株が決まったあと・封筒の判定（prepare）の前に使う。
// 見るのは持ち株の会社だけ。どの会社を見るかはこの道具が決め、公式ページを読んで直すのは定期タスクの Claude。
//
//   node tools/watch.js list [--for 2027-01]   今月見る会社を出す（対象月の翌月が権利月の「あり」／「なし」「未確認」などから前の月までに見た日が古い順に20社／条件表に無い持ち株）。
//                                              その月の最初の list で、条件表の元（conditions/*.json・machine.json）を data/real/watch-bak/ に写す
//   node tools/watch.js log --for 2027-01 <銘柄コード> <結果> [メモ]   1社見るごとに控えに1行足す。結果は 変化なし・直した・未確認にした・読めず・足した のどれか。その月の list に出た会社だけ
//   node tools/watch.js summary --for 2027-01  その月の控えをまとめる（prepare がメールの1〜2行に使う）
//
// 控え：data/real/watch.tsv（Git の外）。条件表の元：data/real/conditions/*.json と data/real/machine.json。
// 持ち株：ダウンロードの最新の持ち株_*.tsv（記録と同じか新しいとき）、無ければ保有の記録（records.tsv。無ければ records-initial.tsv）のうちコピー日が一番新しい分。
const fs = require('fs'), path = require('path'), os = require('os');
const real = process.env.YUTAI_REAL || path.join(__dirname, '..', 'data/real');
const DL = process.env.YUTAI_DOWNLOADS || path.join(os.homedir(), 'Downloads');
const F = { watch: path.join(real, 'watch.tsv'), cond: path.join(real, 'conditions.tsv'), records: path.join(real, 'records.tsv'),
            initial: path.join(real, 'records-initial.tsv'), json: path.join(real, 'conditions'), machine: path.join(real, 'machine.json'),
            bak: path.join(real, 'watch-bak') };
const WATCH_HEAD = ['日付', '対象月', '銘柄コード', '銘柄名', '区分', '結果', 'メモ'];
const RESULTS = ['変化なし', '直した', '未確認にした', '読めず', '足した'];
const ROTATE = 20, BUSY = 30; // 「なし」「未確認」を毎月20社ずつ回す（約120社なら半年で一回り）。権利月前が30社以上の月（2月など）は回さない
const NOT_OFFICIAL = /kabuyutai|yahoo|irbank|minkabu|kabutan|nikkei/i; // AI に読ませない・表に写さないサイト（docs/research-rules.md「AI に読ませないサイト」）

const readTsv = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '').map(l => l.split('\t')) : [];
const toDate = s => { const m = String(s || '').match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const clean = s => String(s == null ? '' : s).replace(/[\t\r\n]+/g, ' ').trim();

function targetMonth(s) {
  if (!s) { const t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1); }
  const m = String(s).match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error('--for は 2027-01 の形で書いてください');
  return m[1] + '-' + pad(m[2]);
}

/** 控えの行（見出し・会社コードの空の行・列の足りない行は捨てる）。 */
const watchRows = () => readTsv(F.watch).filter(r => r[0] !== '日付' && r.length >= 6 && /^\d{4}-\d{2}$/.test(r[1]) && String(r[2]).trim());

/** 持ち株の銘柄コード（コード→名前）。 */
function holdings() {
  const files = fs.existsSync(DL) ? fs.readdirSync(DL).filter(n => /^持ち株_.*\.tsv$/.test(n.normalize('NFC')))
    .map(n => ({ f: path.join(DL, n), d: (toDate(n.normalize('NFC')) || new Date(0)).getTime(), m: fs.statSync(path.join(DL, n)).mtimeMs }))
    .sort((a, b) => (b.d - a.d) || (b.m - a.m)) : [];
  const out = new Map();
  const recRows = fs.existsSync(F.records) ? readTsv(F.records).slice(1) : readTsv(F.initial).filter(r => r[0] !== '記録月');
  const recLast = Math.max(0, ...recRows.map(r => (toDate(r[7]) || new Date(0)).getTime()));
  if (files.length && files[0].d >= recLast) {
    const t = readTsv(files[0].f), head = (t[0] || []).map(s => s.trim()), ci = head.indexOf('銘柄コード'), ni = head.indexOf('銘柄名');
    if (ci < 0) throw new Error('持ち株ファイルの見出しを読めません：' + path.basename(files[0].f));
    t.slice(1).forEach(r => { if (r[ci] && r[ci].trim()) out.set(r[ci].trim(), (r[ni] || '').trim()); });
    if (out.size) return { codes: out, from: path.basename(files[0].f) };
  }
  recRows.filter(r => (toDate(r[7]) || new Date(0)).getTime() === recLast).forEach(r => out.set(r[2], r[3]));
  if (!out.size) throw new Error('持ち株の記録が見つかりません。');
  return { codes: out, from: '保有の記録（' + ymd(new Date(recLast)) + ' 保存分）' };
}

/** 銘柄コード → その会社が書いてある json ファイル（直す場所）。 */
function jsonPlaces() {
  const at = new Map();
  if (!fs.existsSync(F.json)) return at;
  fs.readdirSync(F.json).filter(n => n.endsWith('.json')).sort().forEach(n => {
    let a; try { a = JSON.parse(fs.readFileSync(path.join(F.json, n), 'utf8')); } catch (e) { throw new Error(n + ' を読めません（JSON の形の誤り）：' + e.message); }
    (Array.isArray(a) ? a : []).forEach(x => at.set(String(x.code), 'data/real/conditions/' + n));
  });
  return at;
}
function machineCodes() {
  if (!fs.existsSync(F.machine)) return new Set();
  try { return new Set(Object.keys(JSON.parse(fs.readFileSync(F.machine, 'utf8')))); }
  catch (e) { throw new Error('machine.json を読めません（JSON の形の誤り）：' + e.message); }
}

/** その月に見る会社。巡回の順番は「前の月までに見た日」で決めるので、同じ月に何度出しても同じ20社になる。 */
function plan(target) {
  const next = Number(target.slice(5)) % 12 + 1;
  const { codes, from } = holdings();
  const cond = new Map(readTsv(F.cond).filter(r => r[0] !== '銘柄コード').map(r => [r[0], r]));
  const seen = new Map();
  watchRows().filter(r => r[1] < target).forEach(r => { if (!seen.has(r[2]) || seen.get(r[2]) < r[0]) seen.set(r[2], r[0]); });
  const rights = [], rotate = [], missing = [];
  for (const [code, name] of codes) {
    const r = cond.get(code);
    if (!r) { missing.push({ code, name, kind: '条件表に無い' }); continue; }
    const nm = r[1] || name, months = String(r[3]).split(',').filter(Boolean).map(Number);
    if (r[2] === 'あり' && months.length) { if (months.includes(next)) rights.push({ code, name: nm, url: r[13], kind: '権利月前' }); }
    else rotate.push({ code, name: nm, url: r[13], kind: '巡回', sub: (r[2] || '未確認') + (r[2] === 'あり' ? '・権利月が読めない' : ''), seen: seen.get(code) || '' });
  }
  rotate.sort((a, b) => a.seen.localeCompare(b.seen) || a.code.localeCompare(b.code));
  const turn = rights.length >= BUSY ? [] : rotate.slice(0, ROTATE);
  return { next, from, size: codes.size, codes, rights, turn, missing, all: [...rights, ...turn, ...missing] };
}

/** その月の最初の list で、条件表の元を写しておく（直しを戻せるように。前の月の写しは上書き）。 */
function backup(target) {
  const mark = path.join(F.bak, '対象月.txt');
  if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').trim() === target) return false;
  fs.rmSync(F.bak, { recursive: true, force: true });
  fs.mkdirSync(path.join(F.bak, 'conditions'), { recursive: true });
  if (fs.existsSync(F.json)) fs.readdirSync(F.json).filter(n => n.endsWith('.json')).forEach(n => fs.copyFileSync(path.join(F.json, n), path.join(F.bak, 'conditions', n)));
  if (fs.existsSync(F.machine)) fs.copyFileSync(F.machine, path.join(F.bak, 'machine.json'));
  fs.writeFileSync(mark, target + '\n');
  return true;
}

function list(target) {
  const places = jsonPlaces(), machine = machineCodes(), p = plan(target);
  const done = new Set(watchRows().filter(r => r[1] === target).map(r => r[2]));
  const made = backup(target);
  const url = u => !u ? '' : NOT_OFFICIAL.test(u) ? '（公式でないサイト由来・開かない）' : u;
  const line = x => [x.kind + (x.sub ? '（' + x.sub + (x.seen ? '・前回' + x.seen : '・初回') + '）' : ''), x.code, x.name, done.has(x.code) ? '済' : '未',
    (places.get(x.code) || '（json に無い。見つかれば data/real/conditions/added.json に足す）') + (machine.has(x.code) ? '＋machine.json' : ''), url(x.url)].join('\t');
  console.log('対象月：' + target + '（権利月が' + p.next + '月の会社を見る）／持ち株：' + p.from + '／' + p.size + '社' + (made ? '／条件表の元を data/real/watch-bak/ に写しました' : ''));
  console.log(['区分', '銘柄コード', '銘柄名', '今月', '直す場所', '前回の出どころURL'].join('\t'));
  p.all.forEach(x => console.log(line(x)));
  console.log('計：権利月前 ' + p.rights.length + '・巡回 ' + p.turn.length + '・条件表に無い ' + p.missing.length + '（「今月」が済の会社は、もう見たので飛ばしてよい）');
}

function log(target, code, result, memo) {
  if (!code) throw new Error('銘柄コードを書いてください');
  if (!RESULTS.includes(result)) throw new Error('結果は ' + RESULTS.join('・') + ' のどれかにしてください');
  const p = plan(target);
  // 「足した」は、条件表に足したあとは巡回に入って list から外れることがあるので、持ち株の会社なら受け付ける
  const x = p.all.find(a => a.code === code) || (result === '足した' && p.codes.has(code) ? { code, name: p.codes.get(code), kind: '条件表に無い' } : null);
  if (!x) throw new Error(code + ' は ' + target + ' の list に出ていない会社です（記録しません）');
  const cond = new Map(readTsv(F.cond).filter(r => r[0] !== '銘柄コード').map(r => [r[0], r]));
  if (['直した', '足した', '未確認にした'].includes(result) && !cond.has(code)) throw new Error(code + ' が条件表にありません。json に足して build-conditions.py を実行してから記録してください');
  const body = watchRows();
  body.push([ymd(new Date()), target, code, clean((cond.get(code) || [])[1] || x.name), x.kind, result, clean(memo)]);
  fs.mkdirSync(real, { recursive: true });
  fs.writeFileSync(F.watch, [WATCH_HEAD, ...body].map(r => r.join('\t')).join('\n') + '\n');
  console.log('控えに足しました：' + target + ' ' + code + ' ' + result);
}

/** その月の控えのまとめ（同じ会社を2度記録したら後の方）。 */
function summarize(target) {
  const last = new Map(); watchRows().filter(r => r[1] === target).forEach(r => last.set(r[2], r));
  const by = k => [...last.values()].filter(r => r[5] === k).map(r => (r[3] || '') + '（' + r[2] + '）');
  const unread = by('読めず');
  return { checked: last.size - unread.length, fixed: [...by('直した'), ...by('足した'), ...by('未確認にした')], unread };
}

/** メールに足す行（見張りをしていない月は空）。 */
function mailLines(target) {
  const s = summarize(target), out = [];
  if (!s.checked && !s.unread.length) return out;
  out.push('条件表の見直し：' + s.checked + '社を公式ページで確かめました' + (s.fixed.length ? '。直した会社：' + s.fixed.join('、') + '（詳しくは定期タスクの画面）' : '（直した会社なし）'));
  if (s.unread.length) out.push('公式ページを読めなかった会社（手で確かめてください）：' + s.unread.join('、'));
  return out;
}

module.exports = { mailLines, summarize };

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
  const rest = args.filter((a, i) => a !== '--for' && args[i - 1] !== '--for');
  try {
    const target = targetMonth(val('--for'));
    if (cmd === 'list') list(target);
    else if (cmd === 'log') log(target, rest[0], rest[1], rest.slice(2).join(' '));
    else if (cmd === 'summary') { const l = mailLines(target); console.log(l.length ? l.join('\n') : target + ' の見張りの控えはありません'); }
    else { console.log('使い方：node tools/watch.js list [--for 2027-01] ／ log --for 2027-01 <銘柄コード> <結果> [メモ] ／ summary --for 2027-01'); process.exit(2); }
  } catch (e) { console.error('エラー：' + e.message); process.exit(1); }
}
