// 証券会社の CSV の読み込み（tools/broker-csv.js）と、毎月の流れへのつなぎを架空データで試す。実データ（data/real）と本物のダウンロードには触らない。
//   node tools/test-broker-csv.js
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const B = require('./broker-csv.js');
let fail = 0;
const ok = (c, msg, more) => { console.log((c ? '✅ ' : '❌ ') + msg + (c || !more ? '' : '\n' + more)); if (!c) fail++; };
const D = (y, m, d) => new Date(y, m - 1, d);

// ---- 保有開始 ----
const T = (y, m, d, n, side) => ({ code: '9001', day: D(y, m, d), n: Math.abs(n), side: side === undefined ? Math.sign(n) : side });
const st = (sh, l, from) => { const x = B.startOf(sh, l, from); return x.start + (x.basis.includes('不明') ? '?' : ''); };
const from = D(2024, 12, 15);
ok(st(100, [T(2025, 3, 1, 100)], from) === '2025/03/01', '1回で買った株は、その日');
ok(st(100, [T(2025, 3, 1, 100), T(2025, 5, 1, -100), T(2025, 9, 1, 100)], from) === '2025/09/01', '全部売って買い直した株は、買い直した日');
ok(st(100, [], from) === '2024/12/15?', '履歴に売買が無い株は、履歴の始まりの日＋不明の印');
ok(st(100, [T(2025, 4, 4, 58)], from) === '2025/04/04?', '買い足して100株に届いた株は、届いた日＋不明の印');
ok(st(200, [T(2025, 3, 1, 100), T(2026, 3, 1, 100)], from) === '2025/03/01', '100株に届いたあとの買い足しでは、日が新しくならない');
ok(st(100, [T(2025, 1, 6, -100), T(2025, 1, 6, 100)], from) === '2024/12/15?', '同じ日に売って買い直した分（NISA への移し替え）は、続けて保有');
ok(st(100, [T(2025, 2, 1, 50)], null) === '2025/02/01?', '分割などで株数が合わない株は、不明の印');
ok(st(100, [T(2025, 2, 1, 100, 0)], null) === '2025/02/01?', '入庫した株は、不明の印');
ok(st(100, [], null) === '不明?', '手がかりが無ければ「不明」');
ok(B.historyFrom(D(2024, 1, 1), D(2026, 12, 15)).getTime() === from.getTime(), 'SBI の履歴の始まりは、前置きの日ではなく2年前');

// ---- CSV の見本（形は本物と同じ・中身は架空） ----
const sbiHold = (toku, nisa) => ['', '保有証券一覧', '', '株式（特定預り）合計', '', '評価額合計,評価損益合計', '99999,+999', '', '株式（特定預り）', '',
  '銘柄コード,銘柄名称,保有株数,売却注文中,取得単価,現在値,取得金額,評価額,評価損益', ...toku.map(([c, n]) => `${c},架空${c},${n},,10,11,1000,1100,+100`), '',
  '株式（NISA預り（成長投資枠）', '', '銘柄コード,銘柄名称,保有株数,売却注文中,取得単価,現在値,取得金額,評価額,評価損益', ...nisa.map(([c, n]) => `"${c}","架空,${c}","${n}",,10,11,1000,1100,+100`), '',
  '投資信託（金額/特定預り）合計', '', '評価額合計,評価損益合計', '9999,+99', '', '投資信託（金額/特定預り）', '', 'ファンド名,保有口数,売却注文中,取得単価,基準価額,取得金額,評価額,評価損益', '9999,9999,1,1,1,1,1,1'].join('\r\n');
const rakHold = list => ['■現在の評価額合計［円］,,"9,999"', '■特定口座', '', '銘柄コード,銘柄名,保有数量［株］,執行中［株］,平均取得価額［円］', ...list.map(([c, n]) => `${c},架空${c},"${n.toLocaleString('en-US')}",0,"1,000.00"`), ',,,合計,"9,999"'].join('\n');
const sbiHist = list => ['', '約定履歴照会 ', '', '商品指定,約定開始年月日,約定終了年月日,明細数,明細指定開始,明細指定終了', 'すべての商品,2024年01月01日,2026年12月15日,9,1,9', '',
  '約定日,銘柄,銘柄コード,市場,取引,期限,預り,課税,約定数量,約定単価,手数料/諸経費等,税額,受渡日,受渡金額/決済損益', ...list.map(([d, c, s, n]) => `"${d}","架空${c}","${c}","--","${s}","--"," 特定 ","--",${n},10,--,--,"${d}",1000`)].join('\r\n');
const rakHist = list => ['約定日,受渡日,銘柄コード,銘柄名,市場名称,口座区分,取引区分,売買区分,信用区分,弁済期限,数量［株］,単価［円］', ...list.map(([d, c, s, n]) => `"${d}","${d}","${c}","架空${c}","東証","特定","現物","${s}","-","-","${n}","10"`)].join('\n');
// Shift_JIS の書き出しは Node に無いので、対応表を作って変える
const table = {}; for (let a = 0x81; a <= 0xfc; a++) for (let b = 0x40; b <= 0xfc; b++) { const ch = new TextDecoder('shift_jis').decode(Uint8Array.of(a, b)); if (ch.length === 1 && ch !== '�' && !table[ch]) table[ch] = [a, b]; }
const sjis = s => Buffer.from([...s].flatMap(c => c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : table[c]));

// ---- リポの写しを作り、HOME も替えて、ふだんの命令をそのまま動かす ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-csv-test-')), repo = path.join(home, 'repo'), dl = path.join(home, 'Downloads'), real = path.join(repo, 'data/real');
fs.cpSync(__dirname, path.join(repo, 'tools'), { recursive: true }); fs.cpSync(path.join(__dirname, '../data/sample'), path.join(repo, 'data/sample'), { recursive: true });
// PDF は作らない。HOME を替えて Google Chrome を動かすと、Mac がキーチェーンの確認の窓を出すため（写しの中だけ、Chrome の場所を無いものに替える）
{ const f = path.join(repo, 'tools/summary.js'), t = fs.readFileSync(f, 'utf8'), n = t.replace(/const CHROME = '[^']+'/, "const CHROME = '/nonexistent'"); if (n === t) throw new Error('summary.js の CHROME の行が見つかりません'); fs.writeFileSync(f, n); }
[dl, path.join(home, '.Trash'), real].forEach(d => fs.mkdirSync(d, { recursive: true }));
const env = Object.assign({}, process.env, { HOME: home }); ['YUTAI_REAL', 'YUTAI_DOWNLOADS', 'YUTAI_TRASH', 'YUTAI_DATA'].forEach(k => delete env[k]);
const run = (tool, ...a) => { const r = spawnSync('node', [path.join(repo, 'tools', tool), ...a], { env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const put = (n, text, day) => { const f = path.join(dl, n); fs.writeFileSync(f, sjis(text)); fs.utimesSync(f, day, day); };
const ls = d => fs.readdirSync(d).map(n => n.normalize('NFC'));
const cells = f => fs.readFileSync(f, 'utf8').trim().split('\n').map(l => l.split('\t'));
const reset = () => [dl, real].forEach(d => fs.readdirSync(d).forEach(n => fs.rmSync(path.join(d, n), { recursive: true })));

// 夫婦が2人とも SBI、花子は楽天も。日付は今日（毎月の check が「今月」を見るため）
const today = new Date(), day = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9), prev = new Date(today.getFullYear(), today.getMonth() - 1, 5, 9);
const s8 = d => '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const taro = [['9001', 60], ['9002', 200], ['130A', 100]], hana = [['9003', 100], ['9004', 300]];
put('SaveFile.csv', sbiHold(taro, [['9001', 40]]), prev);
put('SaveFile (1).csv', sbiHold(hana, []), prev);
put(`assetbalance(JP)_${s8(prev)}_090000.csv`, rakHold([['9003', 1000], ['9005', 100]]), prev);
put('SaveFile_000001_000004.csv', sbiHist([['2025/03/01', '9001', '株式現物買', 100], ['2025/04/01', '9002', '株式現物買', 200], ['2025/04/02', '130A', '株式現物買', 100]]), prev);
put(`tradehistory(JP)_${s8(prev)}.csv`, rakHist([['2025/6/1', '9005', '買付', 100], ['2025/6/2', '9003', '入庫', 1000]]), prev);
put('家計.csv', '日付,金額\n2026/1/1,100', prev);
let r = run('broker-csv.js', 'find');
ok(r.code === 0 && /本人への確認：要る/.test(r.out) && (r.out.match(/見当：分からない/g) || []).length === 5 && !r.out.includes('家計.csv'), '初回の find：誰の分かは分からないと答え、関係ない CSV は出さない', r.out);
const first = ['SaveFile.csv=太郎', 'SaveFile (1).csv=花子', `assetbalance(JP)_${s8(prev)}_090000.csv=花子`, 'SaveFile_000001_000004.csv=太郎', `tradehistory(JP)_${s8(prev)}.csv=花子`].flatMap(x => ['--as', x]);
ok(run('broker-csv.js', 'import', '--as', 'SaveFile.csv=太郎', '--as', 'SaveFile (1).csv=太郎').code === 1 && !ls(dl).some(n => n.endsWith('.tsv')), '同じ人の同じ証券会社の保有一覧が2つあれば止まり、何も作らない');
r = run('broker-csv.js', 'import', ...first);
const tsv1 = ls(dl).find(n => /^持ち株_.*\.tsv$/.test(n));
ok(r.code === 0 && tsv1, '初回の import が通る', r.out);
let t = cells(path.join(dl, tsv1)).slice(1);
const sum = (o, c) => t.filter(x => x[3].endsWith(`(${o})`) && x[0] === c).reduce((s, x) => s + Number(x[2]), 0);
ok(sum('太郎', '9001') === 100 && sum('太郎', '130A') === 100 && sum('花子', '9003') === 1100 && sum('太郎', '9003') === 0 && !t.some(x => x[0] === '9999'), '特定と NISA・カンマ入り・英字入りを読み、夫婦を混ぜず、投資信託は読まない', JSON.stringify(t));
const ini = Object.fromEntries(cells(path.join(real, 'records-initial.tsv')).slice(1).map(x => [x[1] + x[2], x]));
ok(ini['太郎9001'][4] === '100' && ini['太郎9001'][5] === '2025/03/01' && ini['花子9005'][5] === '2025/06/01' && ini['花子9004'][5] === '不明' && /不明/.test(ini['花子9003'][6]), '取引履歴から保有開始の初期分を作り、履歴の無い口座は「不明」', JSON.stringify(ini));
ok(ls(dl).filter(n => n.endsWith('.csv')).join() === '家計.csv' && ls(path.join(home, '.Trash')).length === 5, '使った CSV だけがゴミ箱へ移る');

// 先月分を記録する
const COND = ['銘柄コード', '銘柄名', '優待あり', '権利月', '最低株数', '必要株数の段階', '継続保有_年', '継続保有条件', '優待の種類', '届け方', '申込み期限', '発送月', '発送時期', '出どころURL', '確認日', 'メモ', '月ごとの最低株数'];
const m1 = today.getMonth() + 1, rights = (m1 + 8) % 12 + 1;   // 3か月前の権利月の封筒が今月届く
fs.writeFileSync(path.join(real, 'conditions.tsv'), [COND, ...['9001', '9002', '130A', '9003', '9004', '9005'].map(c => [c, '架空' + c, 'あり', rights, 100, '', 0, '', 'QUO', '', '', rights + '>' + m1, '', 'https://example.co.jp', '2026-12-01', '', ''])].map(x => x.join('\t')).join('\n'));
const ymOf = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
ok(run('monthly.js', 'check', '--for', ymOf(prev)).code === 0, '変えた持ち株ファイルを、毎月の check が「あり」とみなす');
r = run('monthly.js', 'prepare', '--for', ymOf(prev)); ok(r.code === 0, '毎月の prepare が通る', r.out);
ok(run('monthly.js', 'done').code === 0, '毎月の done が通る');

// 今月：CSV を落としただけの状態から
ok(run('monthly.js', 'check').code === 3, 'CSV が無ければ「なし」（終了コード3）');
put('SaveFile.csv', sbiHold(hana, []), day); put('SaveFile (1).csv', sbiHold([['9001', 100], ['9002', 200], ['130A', 100]], []), day);   // 先月と逆の順に落とした
r = run('monthly.js', 'check'); ok(r.code === 4 && /CSVあり/.test(r.out), '新しい CSV があれば「CSVあり」（終了コード4）', r.out);
r = run('broker-csv.js', 'find');
ok(/SaveFile \(1\)\.csv.*見当：太郎/.test(r.out) && /SaveFile\.csv.*見当：花子/.test(r.out) && /本人への確認：要る/.test(r.out), '落とす順が変わっても、前の記録と見比べて誰の分かを当てる。2人なら必ず確認する', r.out);
ok(/足りない口座：花子の楽天証券/.test(r.out), '落とし忘れた口座を知らせる', r.out);
r = run('broker-csv.js', 'import', '--as', 'SaveFile.csv=花子', '--as', 'SaveFile (1).csv=太郎');
ok(r.code === 1 && /花子:楽天証券/.test(r.out), '落とし忘れのまま import すると止まる（全部売ったことにしない）', r.out);
ok(run('broker-csv.js', 'import', '--as', 'SaveFile.csv=花子', '--as', 'SaveFile (1).csv=太郎', '--closed', '花子:楽天証券').code === 0, '閉じた口座と伝えれば通る');
ok(run('monthly.js', 'check').code === 0, 'import のあとの check は「あり」');
r = run('monthly.js', 'prepare');
const box = JSON.parse(fs.readFileSync(path.join(real, 'outbox.json'), 'utf8'));
ok(r.code === 0 && box.list.some(x => x.owner === '太郎' && x.code === '9001') && !box.list.some(x => x.owner === '花子' && x.code === '9001'), '一覧が名義ごとに出る', r.out);
run('monthly.js', 'done');

// 1人で使う人：確認なしで進める
reset(); put('SaveFile.csv', sbiHold(taro, []), prev); run('broker-csv.js', 'import', '--as', 'SaveFile.csv=本人');
fs.copyFileSync(path.join(real, 'records-initial.tsv'), path.join(real, 'records.tsv')); fs.readdirSync(dl).forEach(n => fs.rmSync(path.join(dl, n)));
put('SaveFile.csv', sbiHold(taro, []), day);
r = run('broker-csv.js', 'find'); ok(/本人への確認：要らない/.test(r.out) && /--as "SaveFile\.csv=本人"/.test(r.out), '1人で使う人には確認を求めない', r.out);

// 形が変わった CSV・CSV を使わない人
put('SaveFile.csv', sbiHold(taro, []).replace(/保有株数/g, '株の数'), day);
r = run('broker-csv.js', 'import', '--as', 'SaveFile.csv=本人'); ok(r.code === 1 && /見出し/.test(r.out), '見出しが変わった CSV は、読まずに止まる', r.out);
put('SaveFile.csv', sbiHold([['9001', 'abc']], []), day);
r = run('broker-csv.js', 'import', '--as', 'SaveFile.csv=本人'); ok(r.code === 1 && /株数を読めません/.test(r.out), '株数が読めない行があれば止まる', r.out);
put('SaveFile.csv', sbiHold(taro, []), day); fs.rmSync(path.join(real, 'accounts.json'));
ok(run('monthly.js', 'check').code === 3, 'CSV を使っていない人（accounts.json が無い）の check は、CSV があっても今までどおり');


// ---- 点検で見つかった場面 ----
const g = require('./judge.js'), fmt = d => d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(), add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 9);
const imp = (...x) => run('broker-csv.js', 'import', ...x.flatMap(a => a.startsWith('--') ? a.split(' ') : ['--as', a]));
const conds = (codes, keep, min) => fs.writeFileSync(path.join(real, 'conditions.tsv'), [COND, ...codes.map(c => [c, '架空' + c, 'あり', rights, min || 100, '', keep, '', 'QUO', '', '', rights + '>' + m1, '', 'https://example.co.jp', '2026-12-01', '', ''])].map(x => x.join('\t')).join('\n'));
const result = () => { const r = run('monthly.js', 'prepare'); if (r.code) return { err: r.out }; return Object.fromEntries(JSON.parse(fs.readFileSync(path.join(real, 'outbox.json'), 'utf8')).list.map(x => [x.owner + x.code, x.kind])); };
// 権利日（3か月前の権利月の末日）のあとに売り買いした株。受渡日は約定日の2日あと
const rd = new Date(today.getFullYear(), m1 - 1 - 3, 0); const R = g.rightsDateFor(m1, rights, today.getFullYear());
const hist2 = list => sbiHist(list).replace(/"([\d/]+)"(,[^\n]*?),"\1",1000/g, (m, d, mid) => { const x = new Date(d); return `"${d}"${mid},"${fmt(add(x, 2))}",1000`; });
reset();
put('SaveFile.csv', sbiHold([['9001', 100], ['9002', 100], ['9003', 200], ['9006', 100], ['9007', 100]], []), day);
put('rireki.csv', hist2([['2025/01/10', '9001', '株式現物買', 100], [fmt(add(R, 5)), '9001', '株式現物売', 100], [fmt(add(R, 9)), '9001', '株式現物買', 100],   // 売って買い直した
  [fmt(add(R, 5)), '9002', '入庫', 100],                                   // 移した
  ['2025/01/10', '9003', '株式現物買', 300], [fmt(add(R, 5)), '9003', '株式現物売', 100],   // 一部だけ売った
  ['2025/01/10', '9004', '株式現物買', 300], [fmt(add(R, 5)), '9004', '株式現物売', 300],   // 全部売った
  ['2025/01/10', '9005', '株式現物買', 300], [fmt(add(R, -1)), '9005', '株式現物売', 300],  // 権利落ち日に売った（受渡しは権利日のあと）
  [fmt(add(R, 5)), '9006', '株式現物買', 100]]), day);                       // 権利日のあとに初めて買った
put('kankei.csv', '日付,メモ\n1,2', day);
r = imp('SaveFile.csv=本人', 'rireki.csv=本人'); conds(['9001', '9002', '9003', '9004', '9005', '9006'], 0);
let k = result();
ok(k['本人9001'] === '開ける', '権利日のあとに売って買い直した株は「開ける」', r.out + JSON.stringify(k));
ok(k['本人9002'] && k['本人9002'] !== '開けなくてよい', '権利日のあとに入庫した株を「開けなくてよい」にしない', JSON.stringify(k));
ok(k['本人9004'] === '開ける' && k['本人9005'] === '開ける', '権利日のあとに全部売った株（権利落ち日に売った分も）を「開ける」に出す', JSON.stringify(k));
ok(k['本人9006'] !== '開ける', '権利日のあとに初めて買った株は「開ける」にしない', JSON.stringify(k));
conds(['9003'], 0, 300); k = result(); ok(k['本人9003'] === '開ける', '権利日のあとに一部を売った株は、権利日の株数で判定する', JSON.stringify(k));

// 夫婦が同じ証券会社で似た株を持つ
reset(); const same = [['9001', 100], ['9002', 100], ['9003', 100], ['9004', 100], ['9005', 100]], more = [...same.slice(0, 4), ['9005', 200]];
put('SaveFile.csv', sbiHold(same, []), prev); put('SaveFile (1).csv', sbiHold(more, []), prev);
r = run('broker-csv.js', 'find');
ok((r.out.match(/--as "SaveFile/g) || []).length === 2 && /似ている：/.test(r.out) && /要る（/.test(r.out), '似た CSV が2つあっても黙って外さず、両方を命令に残して聞く', r.out);
ok(imp('SaveFile.csv=太郎', 'SaveFile.csv=花子').code === 1 && !ls(dl).some(n => n.endsWith('.tsv')), '同じ CSV を2人に割り当てると止まる');
ok(imp('SaveFile.csv=太郎', 'SaveFile (1).csv=花子').code === 0, '似た CSV でも、2人に分けて読み込める');
conds(['9001'], 0); fs.rmSync(path.join(real, 'outbox.json'), { force: true }); run('monthly.js', 'prepare', '--for', ymOf(prev)); run('monthly.js', 'done');
put('SaveFile.csv', sbiHold([...more.slice(0, 4), ['9005', 200], ['9006', 100]], []), day); put('SaveFile (1).csv', sbiHold(same, []), day);   // 逆の順
r = run('broker-csv.js', 'find');
ok(/SaveFile\.csv.*見当：花子/.test(r.out) && /SaveFile \(1\)\.csv.*見当：太郎/.test(r.out) && !/足りない口座/.test(r.out), '似た夫婦でも、株数の違いから1人ずつに当てはめる', r.out);

// 1人で使う人が家族の CSV を足した
reset(); put('SaveFile.csv', sbiHold(same, []), prev); imp('SaveFile.csv=本人'); conds(['9001'], 0); run('monthly.js', 'prepare', '--for', ymOf(prev)); run('monthly.js', 'done');
put('SaveFile.csv', sbiHold(same, []), day); put('SaveFile (1).csv', sbiHold([...same.slice(0, 3), ['9007', 100]], []), day);
r = run('broker-csv.js', 'find'); ok(/本人への確認：要る/.test(r.out), '1人で使っていても、口座の数が増えたら確認する', r.out);
fs.rmSync(path.join(dl, 'SaveFile.csv')); fs.renameSync(path.join(dl, 'SaveFile (1).csv'), path.join(dl, 'SaveFile.csv'));
put('SaveFile.csv', sbiHold([['9007', 100], ['9008', 100], ['9001', 100]], []), day);
r = run('broker-csv.js', 'find'); ok(/本人への確認：要る/.test(r.out), '中身が前の記録と大きく違えば確認する', r.out);

// 口座を足した：取引履歴があれば買った日、無ければ「不明」。どちらも「開けなくてよい」にしない
for (const withHist of [true, false]) {
  fs.readdirSync(dl).forEach(n => fs.rmSync(path.join(dl, n)));
  const keepRec = fs.readFileSync(path.join(real, 'records.tsv'), 'utf8'), keepAcc = fs.readFileSync(path.join(real, 'accounts.json'), 'utf8');
  put('SaveFile.csv', sbiHold(same, []), day); put('rakuten.csv', rakHold([['9009', 100], ['9001', 100]]), day);
  if (withHist) put('rakuten-rireki.csv', rakHist([['2021/6/1', '9009', '買付', 100], ['2021/6/1', '9001', '買付', 100]]), day);
  r = imp('SaveFile.csv=本人', 'rakuten.csv=本人', ...(withHist ? ['rakuten-rireki.csv=本人'] : [])); conds(['9001', '9009'], 2); fs.rmSync(path.join(real, 'sent.tsv'), { force: true });
  const rec0 = cells(path.join(real, 'records.tsv')); k = result(); const rec = cells(path.join(real, 'records.tsv')).filter(x => x[0] === ymOf(day) && x[2] === '9009')[0];
  ok(r.code === 0 && (withHist ? rec[5] === '2021/06/01' : /保有開始は不明/.test(rec[6])) && k['本人9001'] !== '開けなくてよい', withHist ? '足した口座の保有開始を、取引履歴から記録に足す' : '取引履歴が無ければ「不明」の印を付ける', r.out + JSON.stringify(rec) + JSON.stringify(k) + rec0.length);
  fs.writeFileSync(path.join(real, 'records.tsv'), keepRec); fs.writeFileSync(path.join(real, 'accounts.json'), keepAcc);
}

// 前の月の CSV が残っている
fs.readdirSync(dl).forEach(n => fs.rmSync(path.join(dl, n))); put('SaveFile.csv', sbiHold(same, []), prev);
ok(run('monthly.js', 'check').code === 3 && /使わない：SaveFile\.csv/.test(run('broker-csv.js', 'find').out) && /記録済み/.test(imp('SaveFile.csv=本人').out), '記録済みの日までの CSV は使わない');
// 読めない CSV・0銘柄・5桁コード
put('SaveFile.csv', sbiHold(same, []).replace(/保有株数/g, '株の数'), day);
ok(run('monthly.js', 'check').code === 4 && /読めない：/.test(run('broker-csv.js', 'find').out), '形が変わった CSV も「CSVあり」で知らせ、find が理由を出す');
put('SaveFile.csv', '\r\n保有証券一覧\r\n', day); r = imp('SaveFile.csv=本人'); ok(r.code === 1 && /--closed 本人:SBI証券/.test(r.out), '0銘柄の CSV は、閉じた口座と言われるまで止まる', r.out);
ok(B.readBroker(sbiHold([['25935', 100]], [])).list[0].code === '25935', '5桁コードの株を読み飛ばさない');

// 取り消し（undo）：誰の分かを間違えた初回をやり直す
reset(); put('SaveFile.csv', sbiHold(same, []), day); put('SaveFile (1).csv', sbiHold([['9008', 100]], []), day);
imp('SaveFile.csv=花子', 'SaveFile (1).csv=太郎'); r = run('broker-csv.js', 'undo');
ok(r.code === 0 && !fs.existsSync(path.join(real, 'records-initial.tsv')) && !fs.existsSync(path.join(real, 'accounts.json')) && ls(dl).sort().join() === 'SaveFile (1).csv,SaveFile.csv', '取り消すと、記録が消えて CSV が戻る', r.out + ls(dl));
put('dummy.csv', 'a', day); fs.writeFileSync(path.join(dl, '持ち株_' + g.monthKey(day) + '-' + String(day.getDate()).padStart(2, '0') + '.tsv'), 'x');
ok(imp('SaveFile.csv=太郎', 'SaveFile (1).csv=花子').code === 1 && !fs.existsSync(path.join(real, 'records-initial.tsv')), '途中で止まったときは、記録を何も残さない');
reset(); put('SaveFile.csv', sbiHold(same, []), day); imp('SaveFile.csv=太郎'); conds(['9001'], 0); result();
ok(run('broker-csv.js', 'undo').code === 1, '一覧を作ったあとは取り消せない');


// ---- 再点検で見つかった場面 ----
const wipe = () => fs.readdirSync(dl).forEach(n => fs.rmSync(path.join(dl, n)));
const month1 = (...files) => { r = imp(...files); run('monthly.js', 'prepare', '--for', ymOf(prev)); run('monthly.js', 'done'); wipe(); return r; };
// 妻が夫と同じ株を買い足した月
reset(); conds(['9001'], 0); const oto = ['9001', '9002', '9003', '9004', '9005'].map(c => [c, 100]);
put('SaveFile.csv', sbiHold(oto, []), prev); put('SaveFile (1).csv', sbiHold([['9001', 100], ['9002', 100]], []), prev); month1('SaveFile.csv=太郎', 'SaveFile (1).csv=花子');
put('SaveFile.csv', sbiHold(oto, []), prev); put('SaveFile.csv', sbiHold(oto, []), day); put('SaveFile (1).csv', sbiHold([['9001', 100], ['9002', 100], ['9003', 100]], []), new Date(day.getTime() + 60000));
r = run('broker-csv.js', 'find');
ok(/SaveFile\.csv.*見当：太郎/.test(r.out) && /SaveFile \(1\)\.csv.*見当：花子/.test(r.out), '妻が夫と同じ株を買い足した月も、夫婦を逆にしない', r.out);
// 2か月目の undo
imp('SaveFile.csv=花子', 'SaveFile (1).csv=太郎');
ok(run('broker-csv.js', 'undo').code === 0 && fs.existsSync(path.join(real, 'accounts.json')) && ls(dl).length === 2, '2か月目も、一覧を作る前なら取り消せる');
imp('SaveFile.csv=花子', 'SaveFile (1).csv=太郎'); run('monthly.js', 'prepare');
ok(run('broker-csv.js', 'undo').code === 1, '2か月目も、一覧を作ったあとは取り消せない');
// 口座の日付がずれ、落とし直しが残っている
reset(); conds(['9001', '9009'], 0); put('SaveFile.csv', sbiHold(oto, []), prev); put('rakuten.csv', rakHold([['9009', 100]]), prev); month1('SaveFile.csv=本人', 'rakuten.csv=本人');
const y2 = add(day, -2);
put('rakuten.csv', rakHold([['9009', 100]]), y2); put('SaveFile.csv', sbiHold(oto, []), day); put('SaveFile (1).csv', sbiHold(oto, []), day);
r = imp('rakuten.csv=本人', 'SaveFile (1).csv=本人');
ok(r.code === 0 && run('monthly.js', 'check').code === 0, '落とし直しの CSV が残っていても、読み込みのあとの check は「あり」', r.out + run('monthly.js', 'check').out);
// 同じ月に口座を足した・前の口座と同じ株
reset(); put('SaveFile.csv', sbiHold([['9001', 50], ['9002', 100]], []), add(day, -1)); imp('SaveFile.csv=本人'); conds(['9001', '9002'], 2); result(); run('monthly.js', 'done'); wipe();
put('SaveFile.csv', sbiHold([['9001', 50], ['9002', 100]], []), day); put('rakuten.csv', rakHold([['9001', 100], ['9002', 100]]), day); put('rr.csv', rakHist([['2020/6/1', '9001', '買付', 100], ['2020/6/1', '9002', '買付', 100]]), day);
r = imp('SaveFile.csv=本人', 'rakuten.csv=本人', 'rr.csv=本人'); fs.rmSync(path.join(real, 'sent.tsv')); k = result();
ok(k['本人9001'] === '開ける' && k['本人9002'] === '開ける', '同じ月に足した口座の株数と保有開始も、権利日の判定に入る', r.out + JSON.stringify(k));
// 売って、何か月もあとに買い直した株
reset(); put('SaveFile.csv', sbiHold([['9001', 100], ['9002', 100]], []), day);
put('rireki.csv', hist2([['2025/01/10', '9002', '株式現物買', 100], ['2025/01/10', '9001', '株式現物買', 100], [fmt(add(R, -60)), '9001', '株式現物売', 100], [fmt(add(day, -3)), '9001', '株式現物買', 100]]), day);
imp('SaveFile.csv=本人', 'rireki.csv=本人'); conds(['9001'], 1); k = result();
const re = cells(path.join(real, 'records.tsv')).find(x => x[0] === ymOf(day) && x[2] === '9001');
ok(re[5] === fmt(add(day, -3)).replace(/\/(\d)(?=\/|$)/g, '/0$1'), '買い直した株に、売る前の保有開始を引き継がない', JSON.stringify(re));
// 今月買ったばかりの株を、あとから足した口座（取引履歴なし）でも持っていた
reset(); put('SaveFile.csv', sbiHold([['9001', 100], ['9002', 100]], []), add(day, -1)); put('rireki.csv', hist2([['2025/01/10', '9002', '株式現物買', 100], [fmt(add(day, -4)), '9001', '株式現物買', 100]]), add(day, -1));
imp('SaveFile.csv=本人', 'rireki.csv=本人'); conds(['9001'], 1); result(); run('monthly.js', 'done'); wipe();
put('SaveFile.csv', sbiHold([['9001', 100], ['9002', 100]], []), day); put('rakuten.csv', rakHold([['9001', 100]]), day);
r = imp('SaveFile.csv=本人', 'rakuten.csv=本人'); fs.rmSync(path.join(real, 'sent.tsv')); k = result();
ok(r.code === 0 && k['本人9001'] !== '開けなくてよい', '履歴の無い口座を足したら、今月買った株でも「不明」の印が残る', r.out + JSON.stringify(k));
ok(B.readBroker('\r\n保有証券一覧\r\n\r\n投資信託（金額/特定預り）\r\n\r\nファンド名,保有口数,売却注文中,取得単価\r\n架空ファンド,1234,,10\r\n').list.length === 0, '投資信託だけの口座は「0銘柄」と読む');

fs.rmSync(home, { recursive: true });
console.log(fail ? '\n' + fail + '件が失敗しました' : '\nすべて通りました'); process.exitCode = fail ? 1 : 0;
