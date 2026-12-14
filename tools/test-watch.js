// 条件表の見張り（tools/watch.js）を架空データで試す。実データ（data/real）には触らない。
//   node tools/test-watch.js
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-test-'));
const real = path.join(tmp, 'real'), dl = path.join(tmp, 'dl');
fs.mkdirSync(path.join(real, 'conditions'), { recursive: true }); fs.mkdirSync(dl);
const env = Object.assign({}, process.env, { YUTAI_REAL: real, YUTAI_DOWNLOADS: dl });
const run = (...a) => spawnSync('node', [path.join(__dirname, 'watch.js'), ...a], { env, encoding: 'utf8' });
let fail = 0;
const ok = (c, msg) => { console.log((c ? '✅ ' : '❌ ') + msg); if (!c) fail++; };

// 条件表：権利月2月のあり・3月のあり・なし25社・未確認1社（列の順は monthly.js の COND_HEAD）
const row = (code, name, ari, months) => [code, name, ari, months, '100', '', '0', '', '', '', '', '', '', 'https://example.co.jp/' + code, '2026-12-01', '', ''].join('\t');
const conds = [row('9001', '架空二月', 'あり', '2,8'), row('9002', '架空三月', 'あり', '3')];
for (let i = 0; i < 25; i++) conds.push(row(String(9100 + i), '架空なし' + i, 'なし', ''));
conds.push(row('9200', '架空未確認', '未確認', ''));
fs.writeFileSync(path.join(real, 'conditions.tsv'), conds.join('\n'));
fs.writeFileSync(path.join(real, 'conditions', 'part1.json'), JSON.stringify([{ code: '9001' }, { code: '9100' }]));
// 持ち株ファイル：条件表の全社＋条件表に無い1社
const codes = ['9001', '9002', '9200', '9300', ...Array.from({ length: 25 }, (_, i) => String(9100 + i))];
fs.writeFileSync(path.join(dl, '持ち株_2026-12-28.tsv'), ['銘柄コード\t銘柄名\t保有数\tコピー日', ...codes.map(c => c + '\t名' + c + '\t100\t2026/12/28')].join('\n'));

let r = run('list', '--for', '2027-01');
ok(r.status === 0, 'list が動く');
const lines = r.stdout.split('\n');
ok(lines.some(l => l.startsWith('権利月前\t9001')), '翌月（2月）が権利月の会社が出る');
ok(!lines.some(l => l.includes('\t9002\t')), '権利月が翌月でない「あり」は出ない');
ok(lines.filter(l => l.startsWith('巡回')).length === 20, '「なし」「未確認」は20社だけ回す');
ok(lines.some(l => l.startsWith('条件表に無い\t9300')), '条件表に無い持ち株が出る');
ok(lines.some(l => l.includes('\t9001\t') && l.includes('data/real/conditions/part1.json')), '直す場所の json が出る');

ok(run('log', '--for', '2027-01', '9001', 'よく分からない').status === 1, '決まっていない結果は断る');
ok(run('log', '--for', '2027-01', '9300', '直した').status === 1, '条件表に無い会社を「直した」とは記録できない');
ok(run('log', '--for', '2027-01', '9002', '変化なし').status === 1, 'その月の list に出ていない会社は記録できない');
ok(fs.existsSync(path.join(real, 'watch-bak', 'conditions', 'part1.json')), '最初の list で条件表の元を写す');
ok(run('log', '--for', '2027-01', '9001', '直した', '株数が200株に変更').status === 0, '直した を記録できる');
ok(run('log', '--for', '2027-01', '9100', '変化なし').status === 0, '変化なし を記録できる');
ok(run('log', '--for', '2027-01', '9101', '読めず', '403').status === 0, '読めず を記録できる');

r = run('summary', '--for', '2027-01');
ok(/2社を公式ページで確かめました/.test(r.stdout) && /架空二月（9001）/.test(r.stdout), 'まとめに見た数と直した会社が出る');
ok(/読めなかった会社.*架空なし1（9101）/.test(r.stdout), 'まとめに読めなかった会社が出る');
ok(/控えはありません/.test(run('summary', '--for', '2027-02').stdout), '見張りをしていない月は何も足さない');

r = run('list', '--for', '2027-01');
ok(r.stdout.split('\n').some(l => l.includes('\t9001\t') && l.includes('\t済\t')), '同じ月にもう見た会社は「済」になる');
r = run('list', '--for', '2027-02');
const turn2 = r.stdout.split('\n').filter(l => l.startsWith('巡回')).map(l => l.split('\t')[1]);
ok(turn2.length === 20 && !turn2.includes('9100') && !turn2.includes('9101') && turn2.includes('9102'), '次の月は、見た会社を後回しにして、まだの会社から回す');

// 同じ月にやり直しても、巡回の20社は変わらない
const firstTurn = run('list', '--for', '2027-01').stdout.split('\n').filter(l => l.startsWith('巡回')).map(l => l.split('\t')[1]);
for (const c of firstTurn.slice(0, 10)) run('log', '--for', '2027-01', c, '変化なし');
const againTurn = run('list', '--for', '2027-01').stdout.split('\n').filter(l => l.startsWith('巡回')).map(l => l.split('\t')[1]);
ok(JSON.stringify(firstTurn) === JSON.stringify(againTurn), '同じ月にやり直しても巡回の20社は同じ');

// 足した の流れ：条件表に無い会社を条件表に足してから記録できる
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + row('9300', '架空新規', 'なし', ''));
ok(run('log', '--for', '2027-01', '9300', '足した', '公式に優待なし').status === 0, '条件表に足したあとは「足した」を記録できる');

// 12月が対象月なら1月が権利月の会社を見る
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + row('9003', '架空一月', 'あり', '1,7'));
fs.appendFileSync(path.join(dl, '持ち株_2026-12-28.tsv'), '\n9003\t名9003\t100\t2026/12/28');
ok(run('list', '--for', '2026-12').stdout.split('\n').some(l => l.startsWith('権利月前\t9003')), '12月の回は1月が権利月の会社を見る');

// 権利月が読めない「あり」は巡回に入る／公式でないURLは出さない
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + [ '9004', '架空随時', 'あり', '', '100', '', '0', '', '', '', '', '', '', 'https://www.kabuyutai.com/x', '', '', ''].join('\t'));
fs.appendFileSync(path.join(dl, '持ち株_2026-12-28.tsv'), '\n9004\t名9004\t100\t2026/12/28');
r = run('list', '--for', '2027-03');
const l9004 = r.stdout.split('\n').find(l => l.includes('\t9004\t')) || '';
ok(l9004.startsWith('巡回（あり・権利月が読めない'), '権利月が読めない「あり」は巡回に入る');
ok(l9004.includes('公式でないサイト由来・開かない') && !l9004.includes('kabuyutai'), '公式でないURLは出さない');

// 権利月前が30社以上の月は巡回しない
const many = []; for (let i = 0; i < 30; i++) many.push(row(String(9400 + i), '架空三十' + i, 'あり', '4'));
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + many.join('\n'));
fs.appendFileSync(path.join(dl, '持ち株_2026-12-28.tsv'), '\n' + many.map(x => x.split('\t')[0] + '\t名\t100\t2026/12/28').join('\n'));
r = run('list', '--for', '2027-03');
ok(/権利月前 30・巡回 0/.test(r.stdout), '権利月前が30社以上の月は巡回しない');

// 持ち株ファイルが無ければ保有の記録の最新分を使う
fs.rmSync(path.join(dl, '持ち株_2026-12-28.tsv'));
fs.writeFileSync(path.join(real, 'records.tsv'), ['記録月\t名義\t銘柄コード\t銘柄名\t株数\t保有開始\t保有開始の根拠\tコピー日', '2026-11\tA\t9001\t架空二月\t100\t\t\t2026/11/01', '2026-12\tA\t9002\t架空三月\t100\t\t\t2026/12/01'].join('\n'));
r = run('list', '--for', '2027-02');
ok(r.stdout.includes('保有の記録（2026-12-01') && r.stdout.includes('\t9002\t') && !r.stdout.includes('\t9001\t'), '持ち株ファイルが無ければ記録の最新分を使う');

// 控えに壊れた行（見出しなし・コード空・列不足・CRLF）があっても数を間違えない
fs.writeFileSync(path.join(real, 'watch.tsv'), '﻿2027-04-01\t2027-04\t9001\t架空二月\t権利月前\t直した\tx\r\n2027-04-01\t2027-04\t\t\t\t変化なし\t\r\n壊れた行\r\n');
r = run('summary', '--for', '2027-04');
ok(/1社を公式ページで確かめました。直した会社：架空二月（9001）/.test(r.stdout), '控えの壊れた行は数えない');

// json が壊れていれば list はエラーで止まる
fs.writeFileSync(path.join(real, 'conditions', 'part2.json'), '[{');
r = run('list', '--for', '2027-02');
ok(r.status === 1 && /JSON の形の誤り/.test(r.stderr), 'json が壊れていれば list はエラーで止まる');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fail ? '\n' + fail + '件失敗' : '\nすべて通りました');
process.exit(fail ? 1 : 0);
