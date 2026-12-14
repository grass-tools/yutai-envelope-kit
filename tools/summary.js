// 合計・内訳・PDF つきのメールを作る（送らない。記録にも控えにも書かない）。判定は tools/judge.js、金額の読み取りは tools/amounts.js。
//
//   node tools/summary.js --for 2026-12     その月の分を $YUTAI_DATA/preview/（省けば data/real/preview/）に作る
//   node tools/summary.js --sample          架空データ（data/sample/）で作る
//   node tools/summary.js --no-file         持ち株ファイルを使わずに判定したという注意書きを付ける
//
// 先に node tools/monthly.js prepare を同じ月で実行してあれば、そのときの注意書き（⚠️）をそのまま使う。
// 出力：mail.html（見出しのアイコンは絵文字）・preview.html・mail.txt・list.pdf・outbox.json
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const g = require('./judge.js');
const A = require('./amounts.js');

const root = path.join(__dirname, '..'), ICONS = path.join(__dirname, 'icons');
const DATA = path.resolve(process.env.YUTAI_DATA || path.join(root, 'data/real'));
const OUT = path.join(DATA, 'preview');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DAY = 86400000;
// 列の順は tools/monthly.js と同じ（ずれは test-summary.js が見つける）
const RECORD_HEAD = ['記録月', '名義', '銘柄コード', '銘柄名', '株数', '保有開始', '保有開始の根拠', 'コピー日'];
const COND_HEAD = ['銘柄コード', '銘柄名', '優待あり', '権利月', '最低株数', '必要株数の段階', '継続保有_年', '継続保有条件',
                   '優待の種類', '届け方', '申込み期限', '発送月', '発送時期', '出どころURL', '確認日', 'メモ', '月ごとの最低株数'];
const NOTE = '条件表と持ち株から出した見込みです。実際に届いた物の記録ではありません。割引券は金額に入れていません。';
const NOT_SURE = '絶対ではありません。気になる封筒は開けて確かめてください。';
const NO_SYSTEM = '優待の制度がない';
const ASSUMED = '今の持ち株が続くと仮定した見込みです。記録を始める前の月は、今の持ち株からの逆算です。';
const UNSURE_MARK = '※ 要確認の封筒がある月です。その分は合計に入っていません（「–」でも0とは限りません）。';
const PDF_FAIL = 'チェック表の PDF を作れなかったので、今月は添付がありません。';
const OUTPUTS = ['outbox.json', 'list.pdf', 'mail.html', 'preview.html', 'mail.txt'];
// ポイントの橙は、今月の行・要確認の黄（#f59e0b・#b45309）と見分けられる色にする
const COLORS = { '金券': '#2563eb', 'デジタルギフト': '#7c3aed', '品物': '#16a34a', 'ポイント': '#ea580c' };
// 表示名。ポイントは本物のお金と見分けられるように「円換算」と書く
const LABELS = { '品物': '品物（相当額）', 'ポイント': 'ポイント（円換算）' };
const catLabel = c => LABELS[c] || c;
const SHORT = { 'デジタルギフト': 'デジタル' };
const POINT_NOTE = 'ポイントは、会社が示す円の額（1pt＝◯円など）に直して足しています。';

const readTsv = f => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '').map(l => l.split('\t'));
const toObj = (head, r) => Object.fromEntries(head.map((k, i) => [k, r[i] == null ? '' : r[i]]));
const toDate = s => { const m = String(s || '').match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const e = g.esc;
const num = n => n.toLocaleString('en-US');
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'ja');

function load(sample) {
  if (sample) {
    const dir = path.join(root, 'data/sample');
    return { conds: readJson(path.join(dir, 'conditions.json')), amounts: readJson(path.join(dir, 'amounts.json')),
             records: readJson(path.join(dir, 'records.json')).map(r => Object.assign(r, { copied: toDate(r.copied).getTime() })) };
  }
  const f = n => path.join(DATA, n);
  const rows = fs.existsSync(f('records.tsv')) ? readTsv(f('records.tsv')).slice(1) : readTsv(f('records-initial.tsv')).filter(r => r[0] !== '記録月');
  const records = rows.map(r => { const o = toObj(RECORD_HEAD, r), c = toDate(o['コピー日']);
    return { month: g.monthKey(o['記録月']), owner: o['名義'], code: o['銘柄コード'], name: o['銘柄名'],
             shares: Number(String(o['株数']).replace(/[^\d.]/g, '')) || 0, start: o['保有開始'], basis: o['保有開始の根拠'], copied: c ? c.getTime() : null }; });
  return { records, conds: readTsv(f('conditions.tsv')).filter(r => r[0] !== '銘柄コード').map(r => toObj(COND_HEAD, r)),
           amounts: fs.existsSync(f('amounts.json')) ? readJson(f('amounts.json')) : {} };
}

/** 注意書き。同じ月の monthly.js prepare の結果があればそれを使い、無ければ記録の古さと持ち株ファイルの名義を調べる。 */
function warnings(records, ym, now, noFile, listWarns) {
  const box = path.join(DATA, 'outbox.json');
  if (fs.existsSync(box)) {
    const o = readJson(box);
    if (o.month === ym && !o.sample) return { warns: String(o.body).split('\n').filter(l => l.startsWith('⚠️ ') && !l.includes(PDF_FAIL)).map(l => l.slice(3)), stale: /持ち株を要更新/.test(o.subject) };
  }
  const latest = Math.max(0, ...records.map(r => r.copied || 0)), d = new Date(latest);
  const age = latest ? (now - latest) / DAY : Infinity, warns = [];
  const dl = process.env.YUTAI_DOWNLOADS || path.join(os.homedir(), 'Downloads');
  if (!noFile && !process.env.YUTAI_DATA && fs.existsSync(dl)) {
    const files = fs.readdirSync(dl).filter(n => /^持ち株_.*\.tsv$/.test(n.normalize('NFC'))).sort((a, b) => a.normalize('NFC').localeCompare(b.normalize('NFC')));
    if (files.length) {
      const t = readTsv(path.join(dl, files[files.length - 1])), head = t[0].map(s => s.trim());
      warns.push(...g.ownerWarnings(t.slice(1).map(r => toObj(head, r)), [...new Set(records.map(r => r.owner))]));
    }
  }
  if (noFile || age > 45) warns.push(latest ? (d.getMonth() + 1) + '月' + d.getDate() + '日の持ち株の記録で判定しています（最近の持ち株ファイルがありません）。' : '持ち株の記録が見つかりません。');
  return { warns: warns.concat(listWarns), stale: age > 60 };
}

/** ある月の判定に、封筒1通ごとの金額（amount。無ければ null）を足す。 */
function monthList(data, year, month, now) {
  const res = g.buildList(data.conds, data.records, now || new Date(year, month - 1, 1), month);
  const taken = {};
  res.list.forEach(x => {
    if (data.amounts[x.code]) { x.amount = A.override(data.amounts[x.code]); return; }
    const rd = g.rightsDateFor(month, x.rights, year), h = g.holdingsAt(data.records, rd)[x.owner + '|' + x.code];
    // 条件表に同じ会社が2行あるときは、順に対応させる（judge.js の一覧も条件表の順）
    const rows = data.conds.filter(c => g.half(c['銘柄コード']) === x.code && g.parseShipping(c['発送月']).some(p => p.ship === month && p.rights === x.rights));
    const k = x.owner + '|' + x.code + '|' + x.rights, c = rows[taken[k] = (k in taken ? taken[k] + 1 : 0)];
    x.amount = c ? A.amountFromStages(c['必要株数の段階'], c['優待の種類'], x.shares, g.heldYears(h.start, rd), x.rights, rd) : null;
  });
  return res;
}

const zero = () => Object.assign(Object.fromEntries(A.CATS.map(c => [c, 0])), { sum: 0, other: 0, count: 0 });
function total(xs) {
  const t = zero();
  xs.forEach(x => { t.count++; if (x.amount) { t[x.amount.cat] += x.amount.yen; t.sum += x.amount.yen; } else t.other++; });
  return t;
}

function yearSummary(data, year) {
  const months = [], noAmount = new Map(), all = zero();
  let unsure = 0;
  for (let m = 1; m <= 12; m++) {
    const list = monthList(data, year, m).list, open = list.filter(x => x.kind === '開ける');
    unsure += list.filter(x => x.kind === '要確認').length;
    const t = total(open);
    Object.keys(all).forEach(k => { all[k] += t[k]; });
    t.unsure = list.filter(x => x.kind === '要確認').length;
    months.push(t);
    open.filter(x => !x.amount).forEach(x => {
      const text = g.cut(x.content || x.type, 30), k = x.code + '|' + text;
      if (!noAmount.has(k)) noAmount.set(k, { name: x.name, text, months: [] });
      const o = noAmount.get(k);
      if (!o.months.includes(m)) o.months.push(m);
    });
  }
  return { year, months, all, unsure, noAmount: [...noAmount.values()].sort((a, b) => a.months[0] - b.months[0] || byName(a, b)) };
}

/** 1月から記録がある前の年だけ（途中からの年は少なく見えるので出さない）。 */
function pastYears(data, year) {
  const first = Math.min(...data.records.map(r => r.copied).filter(Boolean)), out = [];
  for (let y = new Date(first).getFullYear(); y < year; y++) {
    if (first >= new Date(y, 1, 1).getTime()) continue;
    const s = yearSummary(data, y);
    if (s.all.count) out.push(s);
  }
  return out;
}

/** 今月の封筒を、カードと表で使う形にまとめる。 */
function view(data, list) {
  const split = g.splitCodes(list);
  const note = x => [x.count > 1 ? x.count + '通' : '', split(x.code) ? g.ownersOf(list, x) + 'あて' : ''].filter(Boolean).join('・');
  const cards = kind => g.mergeByCode(list.filter(x => x.kind === kind)).map(x => Object.assign(x, { note: note(x), dl: g.deadlineOf(x) }))
    .sort((a, b) => (!!b.dl - !!a.dl) || byName(a, b));
  const reason = x => {
    let m;
    if ((m = x.reason.match(/^株数不足（(\d+)株、(\d+)株から/))) return '株数が足りない（持ち' + num(+m[1]) + '株／必要' + num(+m[2]) + '株）';
    if ((m = x.reason.match(/^保有期間不足（[\d.]+年、([\d.]+)年から/))) return '継続保有が足りない（必要' + m[1] + '年）';
    return x.reason;
  };
  const no = g.mergeByCode(list.filter(x => x.kind === '開けなくてよい')).map(x => ({ name: x.name, note: note(x), why: reason(x) }));
  // 優待の制度がない会社（最新の記録で持っているもの）
  const latest = Math.max(0, ...data.records.map(r => r.copied || 0)), seen = new Set(list.map(x => x.code));
  data.conds.forEach(c => {
    const code = g.half(c['銘柄コード']);
    const held = data.records.find(r => r.copied === latest && r.code === code && r.shares > 0);
    if (g.half(c['優待あり']) !== 'なし' || seen.has(code) || !held) return;
    seen.add(code);
    no.push({ name: c['銘柄名'] || held.name || code, note: '', why: NO_SYSTEM });
  });
  return { open: cards('開ける'), check: cards('要確認'), no: no.sort(byName) };
}

// ---- HTML（本文は定期タスクが一字ずつ書き写すので短く。書式は各タグに直接書く：Gmail の送信で <style> と class は消える。表の閉じタグは省く）。icon(名前, 大きさ) は img タグを返す ----
const G = 'color:#6b7280';
const head = (icon, name, text) => '<p style="font-size:16px;font-weight:bold;margin:18px 0 8px">' + icon(name, 18) + text + '</p>';
const band = (icon, name, text, fg, bg) => '<p style="font-size:20px;font-weight:bold;color:' + fg + ';background:' + bg + ';border-left:6px solid ' + fg + ';padding:8px 12px;margin:22px 0 10px">' + icon(name, 22) + text + '</p>';
const small = t => ' <span style="font-size:12px;font-weight:normal;' + G + '">' + e(t) + '</span>';
const warnHtml = w => '<p style="font-size:13px;color:#92400e;background:#fef3c7;padding:8px 10px;border-radius:6px">⚠️ ' + e(w) + '</p>';
const square = c => '<span style="color:' + c + '">■</span>';

function totalCard(label, t) {
  const row = (c, name, v) => '<tr><td style="padding:2px 0">' + square(c) + ' ' + name + '<td align=right>' + v;
  return '<div style="border:1px solid #d1d5db;border-radius:10px;padding:12px 14px;margin-bottom:14px"><div style="font-size:13px;' + G + '">' + label +
    '</div><div style="font-size:26px;font-weight:bold">約 ' + num(t.sum) + '円' + (t.other ? ' <span style="font-size:13px;font-weight:normal;' + G + '">＋' + A.OTHER + ' ' + t.other + '件</span>' : '') +
    '</div><table style="width:100%;font-size:14px;border-collapse:collapse;margin-top:6px">' +
    A.CATS.map(c => row(COLORS[c], catLabel(c), num(t[c]) + '円')).join('') + row('#9ca3af', A.OTHER, t.other + '件') + '</table>' +
    (t['ポイント'] ? '<div style="font-size:12px;' + G + ';margin-top:4px">' + POINT_NOTE + '</div>' : '') + '</div>';
}

function noHtml(icon, v, full) {
  if (!v.no.length) return '';
  // 制度がない会社が多いときは、本文は社数の1行だけ。名前は PDF（full）に読点で並べる
  const nashi = v.no.filter(x => x.why === NO_SYSTEM), pack = nashi.length > 10;
  const lines = v.no.filter(x => !pack || x.why !== NO_SYSTEM).map(x => '・' + e(x.name) + (x.note ? '（' + e(x.note) + '）' : '') + '：' + e(x.why));
  if (pack) lines.push(full ? '・' + NO_SYSTEM + '（' + nashi.length + '社）：' + nashi.map(x => e(x.name)).join('、') : '・ほか' + nashi.length + '社は優待の制度がない（名前は添付の PDF）');
  return head(icon, 'mail-x', '今月：優待は届かない見込み（' + v.no.length + '）') + '<div style="font-size:12px;' + G + '"><div style="margin-bottom:4px">' + NOT_SURE + '</div>' +
    lines.join('<br>') + '</div>';
}

function yearHtml(icon, y, past, month) {
  const cell = n => n ? num(n) : '–';
  const row = (t, i) => {
    const cur = i + 1 === month;
    return '<tr style="' + (cur ? 'border-top:2px solid #f59e0b;border-bottom:2px solid #f59e0b;background:#fef3c7;font-weight:bold' : 'border-top:1px solid #e5e7eb') + '"><td align=left style="padding:' + (cur ? '6px 2px' : '4px 0') + '">' +
      (cur ? '▸' + month + '月<span style="font-size:10px;color:#b45309">（今月）</span>' : (i + 1) + '月') + (t.unsure ? '※' : '') + '<td>' + A.CATS.map(c => cell(t[c])).join('<td>') +
      '<td>' + (t.other ? t.other + '件' : '–') + '<td><b>' + cell(t.sum) + '</b>';
  };
  let h = head(icon, 'chart-column', '1年のまとめ') + totalCard(y.year + '年の合計（見込み）', y.all) +
    '<p style="font-size:12px;' + G + '">' + ASSUMED + '要確認' + (y.unsure ? '（年間' + y.unsure + '通）' : '') + 'は合計に入れていません。</p>' +
    head(icon, 'calendar-days', '月別') + '<table style="width:100%;font-size:13px;border-collapse:collapse;text-align:right"><tr style="' + G + '"><td align=left>月<td>' + A.CATS.map(c => SHORT[c] || c).join('<td>') + '<td>その他<td>金額計' +
    y.months.map(row).join('') + '</table>' + (y.unsure ? '<div style="font-size:12px;' + G + '">' + UNSURE_MARK + '</div>' : '');
  if (past.length) {
    const years = past.concat(y), max = Math.max(1, ...years.map(s => s.all.sum)), pct = n => Math.round(n * 1000) / 10 + '%';
    const bar = s => '<div style="font-size:13px;margin-top:8px">' + s.year + '年　<b>' + num(s.all.sum) + '円</b></div>' + (s.all.sum ?
      '<table style="width:' + pct(s.all.sum / max) + ';border-collapse:collapse"><tr>' + A.CATS.filter(c => s.all[c]).map(c =>
        '<td bgcolor="' + COLORS[c] + '" style="background-color:' + COLORS[c] + ';height:12px;font-size:8px;line-height:12px;width:' + pct(s.all[c] / s.all.sum) + '">&nbsp;</td>').join('') + '</tr></table>' : '');
    const prev = past[past.length - 1], diff = y.all.sum - prev.all.sum;
    h += head(icon, 'trending-up', '年ごとの推移') + years.map(bar).join('') + '<div style="font-size:12px;' + G + ';margin-top:6px">' +
      A.CATS.map(c => square(COLORS[c]) + (SHORT[c] || c)).join('　') +
      (prev.year === y.year - 1 ? '　／　前年より ' + (diff < 0 ? '−' : '+') + num(Math.abs(diff)) + '円' : '') + '</div>';
  }
  if (y.noAmount.length) h += head(icon, 'ticket', A.OTHER) + '<div style="font-size:13px"><div style="font-size:12px;' + G + '">条件が細かく、金額に入れなかった物を含みます。</div>' +
    y.noAmount.map(x => '・' + x.months.join('・') + '月 ' + e(x.name) + (x.text ? '：' + e(x.text) : '')).join('<br>') + '</div>';
  return h + '<p style="font-size:12px;' + G + ';margin-top:18px">' + NOTE + '</p>';
}

const WRAP = '<div style="font-family:-apple-system,\'Hiragino Sans\',sans-serif;color:#1f2937;max-width:420px">';
const ymText = r => r.year + '年' + r.month + '月';

function mailHtml(icon, r) {
  const v = r.view;
  const card = (x, check) => {
    const sub = [g.cut(x.content || x.type, 30), g.howLabel(x.how)].filter(Boolean).join('・');
    return '<div style="border:1px solid ' + (x.dl ? '#f87171' : check ? '#fbbf24' : '#d1d5db') + ';border-radius:10px;padding:10px 12px;margin-bottom:8px"><div style="font-size:18px;font-weight:bold">' + e(x.name) +
      (x.note ? small(x.note) : '') + '</div>' + (sub ? '<div style="font-size:13px;color:#4b5563">' + e(sub) + '</div>' : '') +
      (x.dl ? '<div style="font-size:13px;color:#dc2626">' + icon('clock', 14) + (x.dl === g.CHECK_INSIDE ? x.dl : '申込み期限 ' + e(g.cut(x.dl, 40))) + '</div>' : '') +
      (check ? '<div style="font-size:13px;color:#92400e">' + e(x.reason) + '</div>' : '') + '</div>';
  };
  let h = WRAP + (r.sample ? '<p style="font-size:12px;color:#b45309">見本：架空のデータ</p>' : '') + '<p style="font-size:15px">' + ymText(r) + 'に届く見込みの株主の封筒です。</p>' + r.warns.map(warnHtml).join('');
  if (!r.list.length) h += '<p style="font-size:14px">条件表の上では、今月届く優待の封筒はありません。</p>';
  if (v.open.length) h += band(icon, 'mail-open', '開ける（' + v.open.length + '）', '#15803d', '#dcfce7') + v.open.map(x => card(x)).join('');
  if (v.check.length) h += band(icon, 'triangle-alert', '要確認（' + v.check.length + '）', '#b45309', '#fef3c7') + v.check.map(x => card(x, true)).join('');
  return h + head(icon, 'gift', '今月の合計') + totalCard('今月の分（見込み）', r.monthTotal) + noHtml(icon, v, !!r.pdfError) + '<hr style="margin:20px 0">' + yearHtml(icon, r.yearData, r.past, r.month) + '</div>';
}

function pdfHtml(icon, r) {
  const v = r.view, count = k => r.list.filter(x => x.kind === k).length;
  const table = (title, xs, check) => !xs.length ? '' : '<h2>' + title + '</h2><table class="c"><thead><tr><th></th><th>会社</th><th>中身・理由</th><th>期限</th></tr></thead><tbody>' + xs.map(x =>
    '<tr><td>□</td><td><b>' + e(x.name) + '</b>' + (x.note ? small(x.note) : '') + '</td><td>' + e(check ? x.reason : [g.cut(x.content || x.type, 60), g.howLabel(x.how)].filter(Boolean).join('・')) +
    '</td><td style="color:#dc2626">' + (x.dl === g.CHECK_INSIDE ? '封筒の中で確認' : e(g.cut(x.dl, 40))) + '</td></tr>').join('') + '</tbody></table>';
  return '<!doctype html><meta charset="utf-8"><title>開ける封筒チェック表</title><style>@page{size:A4;margin:14mm}' +
    'body{margin:0;font-family:-apple-system,\'Hiragino Sans\',sans-serif;color:#1f2937;font-size:13px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    'h1{font-size:20px;margin:0 0 8px}h2{font-size:15px;margin:16px 0 4px;break-after:avoid}.c{width:100%;border-collapse:collapse;table-layout:fixed}.c th{text-align:left;font-size:12px}' +
    '.c td,.c th{padding:6px;border-bottom:1px solid #d1d5db;vertical-align:top;overflow-wrap:anywhere}.c th:nth-child(1){width:20px}.c th:nth-child(2){width:34%}.c th:nth-child(4){width:18%}' +
    'tr{break-inside:avoid}.y{break-before:page;max-width:640px}.y p{break-after:avoid}.y table{break-inside:avoid}.n div{font-size:11px!important;line-height:1.35}</style>' +
    '<h1>' + ymText(r) + '　開ける封筒チェック表' + (r.sample ? ' <span style="font-size:12px;color:#b45309">見本（架空）</span>' : '') + '</h1>' +
    '<div>開ける ' + count('開ける') + '通・要確認 ' + count('要確認') + '通。期限のある物を上に並べています。</div>' + r.warns.map(warnHtml).join('') +
    (r.list.length ? '' : '<p>条件表の上では、今月届く優待の封筒はありません。</p>') + table('開ける', v.open) + table('要確認', v.check, true) + '<div class="n">' + noHtml(icon, v, true) + '</div>' +
    '<div class="y">' + yearHtml(icon, r.yearData, r.past, r.month) + '</div>';
}

function textBody(r) {
  const nashi = r.view.no.filter(x => x.why === NO_SYSTEM);
  const sum = (label, s) => label + '：約 ' + num(s.sum) + '円（' + A.CATS.map(c => catLabel(c) + ' ' + num(s[c]) + '円').join('、') + '）＋' + A.OTHER + ' ' + s.other + '件';
  const lines = [g.formatMail(r.list, r.year, r.month, r.warns).body, ''];
  if (nashi.length > 10 && !r.pdfError) lines.push('ほか' + nashi.length + '社は' + NO_SYSTEM + '（名前は添付の PDF）', '');
  else if (nashi.length) lines.push('■ ' + NO_SYSTEM + '（' + nashi.length + '）', ...nashi.map(x => '・' + x.name), '');
  lines.push(sum('今月の合計（見込み）', r.monthTotal), sum(r.year + '年の合計（見込み）', r.yearData.all), ...r.past.map(p => sum(p.year + '年の合計（見込み）', p.all)));
  if ([r.monthTotal, r.yearData.all].concat(r.past.map(p => p.all)).some(s => s['ポイント'])) lines.push(POINT_NOTE);
  lines.push(ASSUMED + '要確認は合計に入れていません。', NOTE);
  return lines.join('\n');
}

const img = (size, src) => '<img src="' + src + '" width=' + size + ' height=' + size + ' style="vertical-align:-3px;margin-right:6px">';
const inlineIcon = (name, size) => img(size, 'data:image/png;base64,' + fs.readFileSync(path.join(ICONS, name + '.png')).toString('base64'));

// メールの見出しのアイコンは絵文字（画像を添付すると iPhone のメールアプリで添付として並ぶため）。PDF は tools/icons/ の画像のまま。
const EMOJI = { 'mail-open': '✉️', clock: '⏰', 'triangle-alert': '⚠️', gift: '🎁', 'mail-x': '📭', 'chart-column': '📊', 'calendar-days': '📅', 'trending-up': '📈', ticket: '🎫' };
// 高さはスマホ（Gmail・メールアプリ）に合わせる。Gmail のブラウザ版だけ少し下がるが、上げるとスマホで上にずれる
const emojiIcon = name => '<span style="margin-right:4px">' + EMOJI[name] + '</span>';
/** メール本文（添付の画像を使わない）。 */
const mailBody = r => mailHtml(emojiIcon, r);

function makePdf(html, file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yutai-pdf-'));
  try {
    const src = path.join(tmp, 'list.html');
    fs.writeFileSync(src, html);
    fs.rmSync(file, { force: true });
    const res = spawnSync(CHROME, ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--user-data-dir=' + path.join(tmp, 'profile'), '--no-pdf-header-footer', '--print-to-pdf=' + file, 'file://' + src], { timeout: 60000, stdio: 'ignore' });
    if (res.error || res.status !== 0 || res.signal || !fs.existsSync(file) || !fs.statSync(file).size) throw new Error('PDF を作れませんでした（Google Chrome）' + (res.error ? '：' + res.error.message : ''));
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

function build(data, now, opts) {
  const year = now.getFullYear(), month = now.getMonth() + 1, ym = year + '-' + String(month).padStart(2, '0');
  const res = monthList(data, year, month, now);
  const w = opts.warns ? { warns: opts.warns, stale: false } : opts.sample ? { warns: ['これは架空データのテスト送信です。'].concat(res.warns), stale: false } : warnings(data.records, ym, now, opts.noFile, res.warns);
  const r = { sample: !!opts.sample, year, month, ym, list: res.list, warns: w.warns, view: view(data, res.list),
              monthTotal: total(res.list.filter(x => x.kind === '開ける')), yearData: yearSummary(data, year), past: pastYears(data, year) };
  r.subject = opts.subject || (w.stale ? '【持ち株を要更新】' : '') + (opts.sample ? '【テスト・架空データ】' : '') + g.formatMail(res.list, year, month, []).subject;
  return r;
}

/** 出力を書く。PDF を作れなければ（Google Chrome が無いなど）、注意書きを足して PDF 抜きで作る。
 *  attachments は Gmail の send_message にそのまま渡せる形（content はファイルの場所の参照で、中身は送るときにアプリが入れる）。 */
function write(r) {
  fs.mkdirSync(OUT, { recursive: true });
  const file = n => path.join(OUT, n);
  let pdf = true;
  try { makePdf(pdfHtml(inlineIcon, r), file('list.pdf')); }
  catch (err) { pdf = false; r.pdfError = err.message; r.warns = r.warns.concat(PDF_FAIL); }
  const html = mailBody(r), body = textBody(r);
  const att = (p, filename, mimeType, inline) => ({ content: 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + ':' + p, filename, mimeType, inline });
  // ファイル名は英数字だけ（日本語の名前は iPhone のメールアプリで記号に崩れる）
  const attachments = pdf ? [att(file('list.pdf'), 'yutai_' + r.ym + '.pdf', 'application/pdf', false)] : [];
  fs.writeFileSync(file('mail.html'), html);
  fs.writeFileSync(file('preview.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + e(r.subject) + '</title><body style="margin:16px;background:#fff">' + html);
  fs.writeFileSync(file('mail.txt'), body);
  const mail = { subject: r.subject, body, html, attachments, checks: checkPoints(r) };
  fs.writeFileSync(file('outbox.json'), JSON.stringify(mail, null, 1));
  return mail;
}

/** 送ったあとの照合の要点：届いたメールにこの言葉が全部入っていれば、本文の大事な所は写し間違えていない。 */
function checkPoints(r) {
  const v = r.view;
  return [...new Set([r.subject, ymText(r) + 'に届く見込み', '約 ' + num(r.monthTotal.sum) + '円', '約 ' + num(r.yearData.all.sum) + '円']
    .concat(v.open.length ? ['開ける（' + v.open.length + '）'] : [], v.check.length ? ['要確認（' + v.check.length + '）'] : [])
    .concat(v.open.concat(v.check).map(x => x.name), r.warns.map(w => w.slice(0, 20))))];
}

function main(args) {
  // 途中で失敗したときに、前の回の一覧が残って送られないようにする（この道具の出力だけを消す）
  OUTPUTS.forEach(n => fs.rmSync(path.join(OUT, n), { force: true }));
  const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
  const sample = args.includes('--sample'), target = val('--for'), today = new Date();
  let now = sample ? new Date(2027, 5, 1) : today;
  if (target) {
    const m = String(target).match(/^(\d{4})-(\d{1,2})$/);
    if (!m || +m[2] < 1 || +m[2] > 12) throw new Error('--for は 2027-06 の形で書いてください');
    now = +m[1] === today.getFullYear() && +m[2] === today.getMonth() + 1 ? today : new Date(+m[1], +m[2] - 1, 1);
  }
  const data = load(sample);
  A.overrideWarnings(data.amounts).forEach(w => console.error('警告：' + w));
  const r = build(data, now, { sample, noFile: args.includes('--no-file') });
  const html = write(r).html;
  const open = r.list.filter(x => x.kind === '開ける'), read = open.filter(x => x.amount).length;
  console.log('件名：' + r.subject);
  console.log('開ける ' + open.length + '通（金額を読めた ' + read + '／読めない ' + (open.length - read) + '）');
  console.log('本文 HTML：' + html.length + '文字');
  console.log('出力：' + OUT);
}

module.exports = { build, load, write, mailHtml, mailBody, textBody, RECORD_HEAD, COND_HEAD };
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (err) { console.error('エラー：' + err.message); process.exit(1); }
}
