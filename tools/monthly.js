// 案B：毎月1〜7日に Mac で動かす（送り済みの月は何もしない）判定と記録（Gmail で送るのは Claude の定期タスク）。
// 判定とメール文は tools/judge.js。条件表の見張りは tools/watch.js（その月の結果をメールに1〜2行足す）。
//
//   node tools/monthly.js check             1行目に「対象月：yyyy-MM」。続けて、その月を送り済みか（送信済み＝終了コード5）、記録より新しい持ち株ファイルがあるか（あり＝0、なし＝3）。証券会社の CSV で使う人（data/real/accounts.json がある人）は、新しい保有一覧の CSV があれば「CSVあり」（終了コード4。tools/broker-csv.js で持ち株ファイルに変えてから、もう一度 check）
//   node tools/monthly.js check --for 2026-12  対象月を決めて調べる（返事のあとの調べ直しで使う）
//   node tools/monthly.js check --pretend-missing  テスト用：あっても「なし」と答える
//   node tools/monthly.js prepare --for 2026-12  最新の持ち株ファイルを保有の記録に足し、その月の一覧（合計・内訳・PDF つき。tools/summary.js）を data/real/outbox.json に作る（返事が月をまたいでも、案内した月の分を作る。--for を省くと今月）
//   node tools/monthly.js done              送ったあと：送った一覧に控えを足し、使った持ち株ファイルをゴミ箱へ移す
//   node tools/monthly.js prepare --no-file 持ち株ファイルを使わず前の記録で判定し、必ず注意書きを付ける
//   node tools/monthly.js prepare --sample  架空データ（data/sample/）で一覧を作る（テスト送信用。実データに触らない）
//   node tools/monthly.js prepare --month 2027-06  ほかの月の見本を作る（今の記録で判定。記録・控え・ゴミ箱には触らない）
//
// 置き場：持ち株ファイル（証券会社の CSV から tools/broker-csv.js で作る。作った本人はブックマークでも作る）は ~/Downloads/持ち株_*.tsv。記録は data/real/（records.tsv・sent.tsv・outbox.json。Git の外）。
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..'), real = path.join(root, 'data/real');
const g = require('./judge.js');
const watch = require('./watch.js');
const csv = require('./broker-csv.js');  // 証券会社の CSV
const S = require('./summary.js');  // 合計・内訳・PDF つきのメール（出力は data/real/preview/）

const DL = process.env.YUTAI_DOWNLOADS || path.join(os.homedir(), 'Downloads');
const TRASH = path.join(os.homedir(), '.Trash');
const F = { records: path.join(real, 'records.tsv'), initial: path.join(real, 'records-initial.tsv'),
            cond: path.join(real, 'conditions.tsv'), sent: path.join(real, 'sent.tsv'), outbox: path.join(real, 'outbox.json') };
const RECORD_HEAD = ['記録月', '名義', '銘柄コード', '銘柄名', '株数', '保有開始', '保有開始の根拠', 'コピー日'];
const COND_HEAD = ['銘柄コード', '銘柄名', '優待あり', '権利月', '最低株数', '必要株数の段階', '継続保有_年', '継続保有条件',
                   '優待の種類', '届け方', '申込み期限', '発送月', '発送時期', '出どころURL', '確認日', 'メモ', '月ごとの最低株数'];
const SENT_HEAD = ['送信日', '名義', '銘柄コード', '銘柄名', '区分', '優待の種類', '理由', '発送時期', '対象月'];
const DAY = 86400000;

const readTsv = f => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '').map(l => l.split('\t'));
const writeTsv = (f, head, rows) => fs.writeFileSync(f, [head, ...rows].map(r => r.join('\t')).join('\n') + '\n');
const toObj = (head, r) => Object.fromEntries(head.map((k, i) => [k, r[i] == null ? '' : r[i]]));
const toDate = s => { const m = String(s || '').match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const ym = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const ymd = d => d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');

function loadRecordRows() {
  if (fs.existsSync(F.records)) return readTsv(F.records).slice(1);
  if (!fs.existsSync(F.initial)) throw new Error('保有開始の初期分（data/real/records-initial.tsv）がありません。手順書 docs/install.md の3で作ってください。');
  return readTsv(F.initial).filter(r => r[0] !== '記録月');
}
const toRecord = r => { const o = toObj(RECORD_HEAD, r), c = toDate(o['コピー日']);
  return { month: g.monthKey(o['記録月']), owner: o['名義'], code: o['銘柄コード'], name: o['銘柄名'],
           shares: Number(String(o['株数']).replace(/[^\d.]/g, '')) || 0, start: o['保有開始'], basis: o['保有開始の根拠'], copied: c ? c.getTime() : null }; };

/** ダウンロードの持ち株ファイルを新しい順に。名前の日付で並べ（写しや同期で変わる保存時刻より確か）、同じ日付なら保存が新しい方を先に。 */
function copies() {
  if (!fs.existsSync(DL)) return [];
  return fs.readdirSync(DL).filter(n => /^持ち株_.*\.tsv$/.test(n.normalize('NFC')))
    .map(n => { const d = toDate(n.normalize('NFC')); return { file: path.join(DL, n), day: d ? d.getTime() : 0, mtime: fs.statSync(path.join(DL, n)).mtimeMs }; })
    .sort((a, b) => (b.day - a.day) || (b.mtime - a.mtime));
}

function prepare(now, preview, noFile) {
  const warns = [], rows = loadRecordRows();
  const found = noFile ? [] : copies(), use = found[0];
  let copiedDate = null;
  if (use && !preview) {
    const t = readTsv(use.file), head = t[0].map(s => s.trim());
    if (head[0] !== '銘柄コード') throw new Error('持ち株ファイルの見出しを読めません：' + path.basename(use.file));
    const paste = t.slice(1).map(r => toObj(head, r));
    copiedDate = paste.length ? toDate(paste[0]['コピー日']) : null;
    if (!copiedDate) throw new Error('持ち株ファイルの「コピー日」を読めません：' + path.basename(use.file));
    const month = g.monthKey(copiedDate), same = rows.filter(r => g.monthKey(r[0]) === month);
    warns.push(...g.ownerWarnings(paste, [...new Set(rows.filter(r => g.monthKey(r[0]) < month).map(r => r[1]))]));
    const sameCopied = same.length ? toDate(same[0][7]) : null;
    if (!sameCopied || sameCopied < copiedDate) {
      const kept = rows.filter(r => g.monthKey(r[0]) !== month);
      const added = g.makeRecordRows(paste, kept.map(toRecord), copiedDate, {});
      rows.length = 0; rows.push(...kept, ...added);
      writeTsv(F.records, RECORD_HEAD, rows);
    }
  }
  if (!copiedDate) { const ts = rows.map(r => toDate(r[7])).filter(Boolean).map(d => d.getTime()); if (ts.length) copiedDate = new Date(Math.max(...ts)); }
  const age = copiedDate ? (now - copiedDate) / DAY : Infinity;
  if (!preview && (noFile || age > 45)) warns.push(copiedDate
    ? (copiedDate.getMonth() + 1) + '月' + copiedDate.getDate() + '日の持ち株の記録で判定しています（最近の持ち株ファイルがありません）。'
    : '持ち株の記録が見つかりません。');
  const conds = readTsv(F.cond).filter(r => r[0] !== '銘柄コード').map(r => toObj(COND_HEAD, r));
  const res = g.buildList(conds, rows.map(toRecord), now, now.getMonth() + 1);
  return { res, warns, used: found.map(x => x.file), stale: !preview && age > 60 };
}

function prepareSample(now) {
  const conds = JSON.parse(fs.readFileSync(path.join(root, 'data/sample/conditions.json'), 'utf8'));
  const recs = JSON.parse(fs.readFileSync(path.join(root, 'data/sample/records.json'), 'utf8'))
    .map(r => Object.assign(r, { copied: new Date(r.copied + 'T00:00:00').getTime() }));
  return { res: g.buildList(conds, recs, now, now.getMonth() + 1), warns: ['これは架空データのテスト送信です。'], used: [] };
}

/** 「2026-12」→ その月の Date（今月なら今日、ほかの月なら1日）。省けば今日。 */
function monthDate(s, name, firstDay) {
  if (!s) return new Date();
  const m = String(s).match(/^(\d{4})-(\d{1,2})$/);
  if (!m) throw new Error(name + ' は 2027-06 の形で書いてください');
  const today = new Date();
  return (!firstDay && +m[1] === today.getFullYear() && +m[2] === today.getMonth() + 1) ? today : new Date(+m[1], +m[2] - 1, 1);
}

function cmdPrepare(sample, month, noFile, target) {
  const preview = !!month;
  const now = sample ? new Date(2027, 5, 1) : preview ? monthDate(month, '--month', true) : monthDate(target, '--for');
  const { res, warns, used, stale } = sample ? prepareSample(now) : prepare(now, preview, noFile);
  if (preview) warns.unshift('これは見本です（今の持ち株で判定。実際に届く月の判定とは変わることがあります）。');
  if (!sample && !preview) warns.push(...watch.mailLines(ym(now)));  // 条件表の見張り（tools/watch.js）の結果を1〜2行
  const mail = g.formatMail(res.list, now.getFullYear(), now.getMonth() + 1, warns.concat(res.warns));
  if (sample) mail.subject = '【テスト・架空データ】' + mail.subject;
  if (preview) mail.subject = '【見本】' + mail.subject;
  if (stale) mail.subject = '【持ち株を要更新】' + mail.subject;
  fs.mkdirSync(real, { recursive: true });
  // 一覧の判定は上の res。メールの形（合計・内訳・PDF）は summary.js で作り、注意書きと件名はここのものを渡す
  const data = S.load(sample);
  require('./amounts.js').overrideWarnings(data.amounts).forEach(w => console.error('警告：' + w));  // amounts.json の書き間違い
  const r = S.build(data, now, { sample, warns: warns.concat(res.warns), subject: mail.subject });
  const m = S.write(r);
  fs.writeFileSync(F.outbox, JSON.stringify({ sample: sample || preview, made: ymd(new Date()), month: ym(now), subject: m.subject, body: m.body, html: m.html,
    attachments: m.attachments, checks: m.checks, list: res.list, used: preview ? [] : used }, null, 1));
  console.log('件名：' + m.subject + '\n\n' + m.body + '\n\n本文 HTML：' + m.html.length + '文字・添付' + m.attachments.length + '件' +
    (r.pdfError ? '\nPDF を作れませんでした（PDF 抜きで送ります）：' + r.pdfError : '') + '\n照合の要点：' + m.checks.join('｜'));
}

/** 記録より新しい持ち株ファイルがあるか。送信に失敗して残った古いファイルは「なし」とみなす（ファイル名の日付で比べる）。 */
function cmdCheck(pretendMissing, target) {
  const month = ym(monthDate(target, '--for'));
  console.log('対象月：' + month);
  if (pretendMissing) { console.log('なし：ダウンロードに持ち株_*.tsv がありません（テスト用の「無いふり」）'); return 3; }
  if (sentMonths().has(month)) { console.log('送信済み：' + month + ' の一覧は送ってあります'); return 5; }
  const found = copies(), ts = loadRecordRows().map(r => toDate(r[7])).filter(Boolean).map(d => d.getTime());
  const last = ts.length ? Math.max(...ts) : 0, d = found.length ? toDate(path.basename(found[0].file)) : null;
  // 読み込んでいない CSV が持ち株ファイルより新しければ、先にそれを読み込む
  const fresh = csv.newHoldings().filter(f => !d || f.day > d);
  if (fresh.length) { console.log('CSVあり：' + fresh.map(f => f.name).join('、') + '（node tools/broker-csv.js find で誰の分かを見る）'); return 4; }
  if (d && d.getTime() > last) { console.log('あり：' + path.basename(found[0].file)); return 0; }
  if (!found.length) { if (recentRecord(last, month)) return 0; console.log('なし：ダウンロードに' + (fs.existsSync(path.join(real, 'accounts.json')) ? '新しい保有一覧の CSV' : '持ち株_*.tsv') + 'がありません'); return 3; }
  if (recentRecord(last, month)) return 0;
  console.log('なし：' + path.basename(found[0].file) + ' は記録済みの古いファイルです');
  return 3;
}

/** 対象月の中で保存した持ち株がもう記録にあれば（前の月の分を遅れて送ったとき）、それで判定してよい。 */
function recentRecord(last, month) {
  const [y, m] = month.split('-').map(Number);
  if (!last || last < new Date(y, m - 1, 1).getTime()) return false;
  const d = new Date(last);
  console.log('あり：' + (d.getMonth() + 1) + '月' + d.getDate() + '日に保存した持ち株が記録にあるので、それで判定します');
  return true;
}

/** 送った一覧の控えにある対象月（古い行は送信日の年月）。 */
function sentMonths() {
  if (!fs.existsSync(F.sent)) return new Set();
  return new Set(readTsv(F.sent).slice(1).map(r => r[8] || String(r[0]).replace(/\//g, '-').slice(0, 7)));
}

function cmdDone() {
  if (!fs.existsSync(F.outbox)) throw new Error('送る一覧（outbox.json）がありません。先に prepare を実行してください。');
  const o = JSON.parse(fs.readFileSync(F.outbox, 'utf8'));
  if (!o.sample) {
    // 同じ月を送り直したときは、その月の古い控えを消して入れ替える（対象月で見る。古い行は送信日の年月）
    const target = o.month || o.made.replace(/\//g, '-').slice(0, 7);
    const old = (fs.existsSync(F.sent) ? readTsv(F.sent).slice(1) : []).filter(r => (r[8] || String(r[0]).replace(/\//g, '-').slice(0, 7)) !== target);
    const add = o.list.map(x => [o.made, x.owner, x.code, x.name, x.kind, x.type, x.reason, x.when, target].map(v => String(v == null ? '' : v).replace(/[\t\n]/g, ' ')));
    // 届く封筒が0の月も「送った」と分かるように1行残す（毎日の定期タスクが同じ月を二度送らないため）
    if (!add.length) add.push([o.made, '', '', '', '（今月の封筒なし）', '', '', '', target]);
    writeTsv(F.sent, SENT_HEAD, old.concat(add));
    o.used.filter(f => fs.existsSync(f)).forEach(f => {
      let dest = path.join(TRASH, path.basename(f));
      if (fs.existsSync(dest)) dest = dest.replace(/\.tsv$/, '_' + Date.now() + '.tsv');
      fs.renameSync(f, dest);
    });
    console.log('送った一覧に' + add.length + '行を足し、持ち株ファイル' + o.used.length + '件をゴミ箱へ移しました。');
  } else console.log('テスト送信・見本のため、記録とゴミ箱への移動はしません。');
  fs.unlinkSync(F.outbox);
}

const [cmd, ...args] = process.argv.slice(2);
const has = f => args.includes(f), val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
try {
  if (cmd === 'check') process.exitCode = cmdCheck(has('--pretend-missing'), val('--for'));
  else if (cmd === 'prepare') cmdPrepare(has('--sample'), val('--month'), has('--no-file'), val('--for'));
  else if (cmd === 'done') cmdDone();
  else { console.log('使い方：node tools/monthly.js check [--for 2026-12] [--pretend-missing] ／ prepare [--for 2026-12] [--no-file] ｜ prepare --sample ｜ prepare --month 2027-06 ／ done'); process.exit(2); }
} catch (e) { console.error('エラー：' + e.message); process.exit(1); }
