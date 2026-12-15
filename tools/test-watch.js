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
const forget = () => fs.rmSync(path.join(real, 'watch-listed.tsv'), { force: true });   // その月に出した会社の控えを消し、初めての list に戻す
forget();
const many = []; for (let i = 0; i < 30; i++) many.push(row(String(9400 + i), '架空三十' + i, 'あり', '4'));
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + many.join('\n'));
fs.appendFileSync(path.join(dl, '持ち株_2026-12-28.tsv'), '\n' + many.map(x => x.split('\t')[0] + '\t名\t100\t2026/12/28').join('\n'));
r = run('list', '--for', '2027-03');
ok(/届く月 0・権利月前 30・巡回 0/.test(r.stdout), '権利月前が30社以上の月は巡回しない');

// 持ち株ファイルが無ければ保有の記録の最新分を使う
fs.rmSync(path.join(dl, '持ち株_2026-12-28.tsv'));
fs.writeFileSync(path.join(real, 'records.tsv'), ['記録月\t名義\t銘柄コード\t銘柄名\t株数\t保有開始\t保有開始の根拠\tコピー日', '2026-11\tA\t9001\t架空二月\t100\t\t\t2026/11/01', '2026-12\tA\t9002\t架空三月\t100\t\t\t2026/12/01'].join('\n'));
r = run('list', '--for', '2027-02');
ok(r.stdout.includes('保有の記録（2026-12-01') && r.stdout.includes('\t9002\t') && !r.stdout.includes('\t9001\t'), '持ち株ファイルが無ければ記録の最新分を使う');

// 対象月に封筒が届く会社も見る（前の年に見たあとで廃止された会社を、判定の前に拾うため）
const ships = (code, name, ari, months, ship) => { const r = row(code, name, ari, months).split('\t'); r[11] = ship; return r.join('\t'); };
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + [ships('9501', '架空届く', 'あり', '12', '12>3'), ships('9502', '架空売った', 'あり', '12', '12>3'), ships('9503', '架空前に売った', 'あり', '12', '12>3'),
  ships('9504', '架空去年だけ', 'あり', '12', '2025/12>3'), ships('9505', '架空今回だけ', 'あり', '12', '2026/12>3'), ships('9506', '架空両方', 'あり', '4,12', '4>7,12>3'), ships('9507', '架空未確認届く', '未確認', '', '12>3'), ships('9508', '架空なし届く', 'なし', '', '12>3')].join('\n'));
const rec = (m, code, day) => [m, 'A', code, '名' + code, '100', '2020/01/01', '', day].join('\t');
const now5 = ['9501', '9504', '9505', '9506', '9507', '9508'];
fs.writeFileSync(path.join(real, 'records.tsv'), ['記録月\t名義\t銘柄コード\t銘柄名\t株数\t保有開始\t保有開始の根拠\tコピー日', rec('2026-06', '9503', '2026/06/28'),
  ...[...now5, '9502'].map(c => rec('2026-12', c, '2026/12/28')), ...now5.map(c => rec('2027-02', c, '2027/02/26'))].join('\n'));
forget();
r = run('list', '--for', '2027-03');
const arr = r.stdout.split('\n').filter(l => /^届く月（|^届く月・/.test(l)), has = c => arr.some(l => l.split('\t')[1] === c);
ok(has('9501') && arr[0].startsWith('届く月（12月の権利分）'), '対象月に封筒が届く会社が、権利月つきで出る');
ok(has('9502'), '権利日のあとに売った会社も出る');
ok(!has('9503'), '権利日より前に売った会社は出ない');
ok(!has('9504') && has('9505'), '年つきの届く月は、その年の権利日の分だけ出る');
ok(has('9506') && arr.some(l => l.startsWith('届く月・権利月前（12月の権利分）\t9506')) && r.stdout.split('\n').filter(l => l.includes('\t9506\t')).length === 1, '届く月と権利月前の両方に当たる会社は1回だけ');
ok(has('9507') && r.stdout.split('\n').filter(l => l.includes('\t9507\t')).length === 1, '「未確認」の会社も届く月に出て、巡回と重ならない');
ok(!has('9508'), '「なし」の会社は届く月に出ない');
ok(r.stdout.split('\n')[2].startsWith('届く月'), '届く月の会社を先に出す');
ok(!run('list', '--for', '2027-02').stdout.includes('届く月（'), '届かない月には出ない');
run('list', '--for', '2027-03');
// 廃止で「なし」に直すと list から外れるが、「直した」は記録できる
const condNow = fs.readFileSync(path.join(real, 'conditions.tsv'), 'utf8').split('\n').map(l => /^950[12]\t/.test(l) ? row(l.slice(0, 4), '架空廃止', 'なし', '') : l).join('\n');
fs.writeFileSync(path.join(real, 'conditions.tsv'), condNow);
ok(run('log', '--for', '2027-03', '9501', '直した', '廃止').status === 0 && run('log', '--for', '2027-03', '9502', '直した', '廃止').status === 0, '廃止で「なし」に直した会社も「直した」と記録できる（売った会社も）');
ok(run('log', '--for', '2027-03', '9503', '直した').status === 1, 'list に出ていない会社は「直した」でも断る');
const kinds = fs.readFileSync(path.join(real, 'watch.tsv'), 'utf8').split('\n').map(l => l.split('\t')).filter(c => /^950[12]$/.test(c[2])).map(c => c[4]);
ok(kinds.length === 2 && kinds.every(k => k === '届く月'), '控えの区分は list に出たときのまま');
run('list', '--for', '2027-04');
ok(run('log', '--for', '2027-03', '9502', '直した', '翌月に記録').status === 0, '次の月の list のあとでも、前の月の廃止を記録できる');
// 記録にまだ無く、持ち株ファイルにだけある会社も届く月に出る／届く月と権利月前を足して30社以上なら巡回しない
const soon = Array.from({ length: 28 }, (_, i) => String(9600 + i));
fs.appendFileSync(path.join(real, 'conditions.tsv'), '\n' + [...soon.map(c => ships(c, '架空五月' + c, 'あり', '2', '2>5')), row('9701', '架空六月一', 'あり', '6'), row('9702', '架空六月二', 'あり', '6'), ships('９７０３', '架空全角', 'あり', '2', '2>5')].join('\n'));
fs.writeFileSync(path.join(dl, '持ち株_2027-04-28.tsv'), ['銘柄コード\t銘柄名\t保有数\tコピー日', ...[...soon, '9701', '9702', '9703', '9100', '9101'].map(c => c + '\t名\t100\t2027/04/28')].join('\n'));
r = run('list', '--for', '2027-05');
ok(/届く月 29・権利月前 2・巡回 0/.test(r.stdout), '持ち株ファイルにだけある会社（条件表が全角でも）も届く月に出て、合わせて30社以上なら巡回しない');
fs.writeFileSync(path.join(real, 'conditions.tsv'), fs.readFileSync(path.join(real, 'conditions.tsv'), 'utf8').split('\n').map(l => /^960[0-4]\t/.test(l) ? row(l.slice(0, 4), '架空廃止', 'なし', '') : l).join('\n'));
ok(/巡回 0/.test(run('list', '--for', '2027-05').stdout), '途中で「なし」に直しても、同じ月の巡回は増えない');
fs.rmSync(path.join(dl, '持ち株_2027-04-28.tsv'));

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
