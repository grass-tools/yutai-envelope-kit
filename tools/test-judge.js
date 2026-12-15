// tools/judge.js の判定とメール文を、架空データ（data/sample/）で試す。使い方：node tools/test-judge.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const g = require('./judge.js');
const conds = JSON.parse(fs.readFileSync(path.join(root, 'data/sample/conditions.json'), 'utf8'));
const recs = JSON.parse(fs.readFileSync(path.join(root, 'data/sample/records.json'), 'utf8'))
  .map(r => Object.assign(r, { copied: new Date(r.copied + 'T00:00:00').getTime() }));
let fail = 0;
const check = (name, got, want) => { const ok = got === want; if (!ok) fail++; console.log((ok ? 'OK ' : 'NG ') + name + ' → ' + got + (ok ? '' : '（期待 ' + want + '）')); };
const june = new Date(2027, 5, 1), res = g.buildList(conds, recs, june, 6), list = res.list;
const k = (o, c) => (list.find(x => x.owner === o && x.code === c) || {}).kind;
check('条件なし・100株で開ける', k('A', '9001'), '開ける');
check('株数不足', k('A', '9002'), '開けなくてよい');
check('1年以上・2025年買付で開ける', k('B', '9003'), '開ける');
check('1年以上・2026年11月買付は保有不足', k('A', '9003'), '開けなくてよい');
check('5年以上・2024年より前は要確認', k('A', '9004'), '要確認');
check('1年以上・2024年より前は開ける', g.judge({'最低株数':100,'継続保有_年':1}, {shares:100,start:'2024年より前'}, new Date(2027,2,31)).kind, '開ける');
check('優待有無が未確認は要確認', k('A', '9005'), '要確認');
check('継続条件が不明は要確認', k('A', '9006'), '要確認');
check('6月に届かない銘柄は載らない', k('A', '9007'), undefined);
check('優待なしは載らない', k('A', '9008'), undefined);
check('全角の発送月も読む', k('A', '9009'), '開ける');
check('権利日の後に初めて出た銘柄は要確認', k('A', '9010'), '要確認');
check('12月権利→3月届くは前年', g.rightsDateFor(3, 12, 2027).getFullYear(), 2026);
check('記録月「初期」は最も古い', g.monthKey('初期') < g.monthKey('2026-12'), true);
check('記録月が日付でも読む', g.monthKey(new Date(2027, 2, 1)), '2027-03');
const rows = g.makeRecordRows([{ '保有金融機関': 'X証券(A)', '銘柄コード': '9004', '銘柄名': '架空鉄道', '保有数': '1,000' }],
  [{ month: '0000-00', owner: 'A', code: '9004', start: '2024年より前', basis: '証券会社の履歴' }], new Date(2027, 0, 25), {});
check('初期の保有開始を引き継ぐ', rows[0][5], '2024年より前');
check('「1,000」を1000株と読む', rows[0][4], 1000);
check('記録月を yyyy-MM で書く', rows[0][0], '2027-01');
const m = g.formatMail(list, 2027, 6, res.warns);
check('HTMLに銘柄コードが入る', m.html.indexOf('9001') >= 0, true);
check('「月分」は書かない', /月分/.test(m.body + m.html), false);
const dl = d => g.deadlineOf({ deadline: d, how: '案内が届き後日Webで申込み' });
check('期限のかっこ書きは削る', dl('2027年5月31日（受付は2026年11月28日から）'), '2027年5月31日');
check('日付が未確認なら封筒の中で確認', dl('選択期間あり（案内に記載。具体的な日付は未確認）'), '期限は封筒の中で確認');
check('過ぎた日付は封筒の中で確認', dl('2020年1月26日'), '期限は封筒の中で確認');
check('期限なしは書かない', dl('なし（記載なし）'), '');
check('同封で未確認は書かない', g.deadlineOf({ deadline: '未確認', how: '封筒に同封' }), '');
const two = g.formatHtml([{ kind: '開ける', owner: 'A', code: '9001', name: '架空食品', type: 'QUO' }, { kind: '開ける', owner: 'B', code: '9001', name: '架空食品', type: 'QUO' }], '2027年6月', []);
check('同じ会社は1枚にまとめて通数を書く', (two.match(/架空食品/g) || []).length === 1 && two.indexOf('2通') >= 0, true);
check('カードに宛名を書かない', /A・|B・/.test(two), false);
const half1 = (months, ship, code) => g.buildList([{ '銘柄コード': '9200', '銘柄名': '架空商店', '優待あり': 'あり', '権利月': months, '最低株数': 100, '継続保有_年': 0, '発送月': ship }],
  [{ month: '2026-08', owner: 'A', code: code || '9200', name: '架空商店', shares: 100, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 7, 25).getTime() }], june, 6)
  .warns.filter(w => w.indexOf('届く月が分からず') >= 0).join();
check('片方の届く月が無ければ知らせる', half1('3,9', '3>6').indexOf('9月の権利分') === 0, true);
check('全部そろえば知らせない', half1('3,9', '3>6,9>12'), '');
check('持ったことのない銘柄は知らせない', half1('3,9', '3>6', '9999'), '');
// 年つきの届く月（記念優待など1回だけ）
const once = (ship, y, mo) => g.buildList([{ '銘柄コード': '9300', '銘柄名': '架空記念', '優待あり': 'あり', '権利月': '3', '最低株数': 100, '継続保有_年': 0, '発送月': ship }],
  [{ month: '2026-08', owner: 'A', code: '9300', name: '架空記念', shares: 200, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 7, 25).getTime() }], new Date(y, mo - 1, 1), mo).list.map(x => x.kind + x.rights).join();
check('年つきはその年に出る', once('3>6,2026/9>12', 2026, 12), '開ける9');
check('年つきは翌年は出ない', once('3>6,2026/9>12', 2027, 12), '');
check('年つきがあっても毎年の分は出る', once('3>6,2026/9>12', 2027, 6), '開ける3');
check('年をまたぐ年つき（権利日の年で数える）', once('2026/12>3', 2027, 3), '開ける12');
check('全角の年つきも読む', g.parseShipping('２０２６／９＞１２')[0].year, 2026);
const unsure = code => g.buildList([{ '銘柄コード': '9201', '銘柄名': '架空書店', '優待あり': '未確認', '発送月': '' }],
  [{ month: '2026-08', owner: 'A', code: code, name: '架空書店', shares: 100, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 7, 25).getTime() }], june, 6)
  .warns.filter(w => w.indexOf('届く月も分からない') >= 0).join();
check('未確認で届く月が無ければ知らせる', unsure('9201').indexOf('9201 架空書店') >= 0, true);
check('持っていなければ知らせない', unsure('9999'), '');
const noMonth = code => g.buildList([{ '銘柄コード': '9202', '銘柄名': '架空食堂', '優待あり': 'あり', '権利月': '6,12', '最低株数': 100, '継続保有_年': 0, '発送月': '' }],
  [{ month: '2026-08', owner: 'A', code: code, name: '架空食堂', shares: 100, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 7, 25).getTime() }], june, 6)
  .warns.filter(w => w.indexOf('一覧に出ない銘柄') >= 0).join();
check('優待はあるが届く月が無ければ知らせる', noMonth('9202').indexOf('9202 架空食堂') >= 0, true);
check('優待があり届く月が無くても、持っていなければ知らせない', noMonth('9999'), '');
const st = '株数:100株以上 内容:図書カード1,000円分（年2回） / 株数:1,000株以上 内容:図書カード3,000円分';
check('中身は株数に合う段から', g.contentFor(st, 200), '図書カード1,000円分');
check('多く持てば上の段', g.contentFor(st, 1000), '図書カード3,000円分');
const honda = '株数:100 内容:全区分:グッズ(抽選) / 株数:100 内容:1年以上:レース観戦 / 株数:100 内容:3年以上:工場見学';
check('本田：1年半なら1年以上の段', g.contentFor(honda, 100, 1.5), 'レース観戦');
check('本田：半年なら全区分', g.contentFor(honda, 100, 0.5), 'グッズ');
check('本田：4年なら3年以上の段', g.contentFor(honda, 100, 4), '工場見学');
const tier = '株数:100株以上 内容:オリジナルQUOカード 1年以上3年未満1,000円分／3年以上2,000円分';
check('段の中の年数：2年なら1年以上3年未満', g.contentFor(tier, 100, 2), 'オリジナルQUOカード 1,000円分');
check('段の中の年数：5年なら3年以上', g.contentFor(tier, 100, 5), 'オリジナルQUOカード 2,000円分');
check('年数が分からなければそのまま', g.contentFor(tier, 100, null), 'オリジナルQUOカード 1年以上3年未満1,000円分／3年以上2,000円分');
check('株数欄の年数条件', g.contentFor('株数:300株以上（1年以上3年未満） 内容:QUO1万円 / 株数:300株以上（3年以上） 内容:QUO1.5万円', 300, 3.5), 'QUO1.5万円');
check('月ごとの株数を読む', g.monthRule('9月:500株', 9), 500);
check('ほかの月は決まりなし', g.monthRule('9月:500株', 3), null);
check('要確認の月', g.monthRule('6月:要確認', 6), '要確認');
const cm = { '銘柄コード': '9100', '銘柄名': '架空工業', '優待あり': 'あり', '最低株数': 100, '継続保有_年': 0, '発送月': '3>6,9>12', '月ごとの最低株数': '9月:500株' };
const rm = [{ month: '2026-08', owner: 'A', code: '9100', name: '架空工業', shares: 100, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 7, 25).getTime() },
            { month: '2026-02', owner: 'A', code: '9100', name: '架空工業', shares: 100, start: '2025/01/01', basis: '証券会社の履歴', copied: new Date(2026, 1, 25).getTime() }];
check('9月分は500株から：100株なら開けなくてよい', g.buildList([cm], rm, new Date(2026, 11, 1), 12).list[0].kind, '開けなくてよい');
check('3月分は100株で開ける', g.buildList([cm], rm, new Date(2026, 5, 1), 6).list[0].kind, '開ける');
check('要確認の月は株数が足りても要確認', g.buildList([Object.assign({}, cm, { '月ごとの最低株数': '9月:要確認' })], rm, new Date(2026, 11, 1), 12).list[0].kind, '要確認');
check('段を読めなければ空', g.contentFor('', 100), '');
const memo = '株数:200株以上300株未満（3月末） 内容:QUOカード1,000円分 / 株数:100株以上（2026年9月末・記念優待） 内容:記念QUOカード3,000円分';
check('記念の段：9月の権利分は記念の段', g.contentFor(memo, 200, 1, 9), '記念QUOカード3,000円分');
check('記念の段：3月の権利分は3月の段', g.contentFor(memo, 200, 1, 3), 'QUOカード1,000円分');
check('期間の書き方（〜まで）は権利月にしない', g.contentFor('株数:100株以上（2026年9月末分まで・分割前） 内容:QUOカード500円分（年2回） / 株数:200株以上（2027年3月31日分から・分割後） 内容:QUOカード500円分', 100, 1, 3), 'QUOカード500円分');
check('「同封」は書かない', /同封/.test(m.body + m.html), false);
// 名義：最後のかっこ・空白・警告
check('名義は最後のかっこ', g.ownerOf('SBI証券(NISA)(太郎)'), '太郎');
check('名義の空白を除く', g.ownerOf('楽天証券（太郎 ）'), '太郎');
check('かっこが無ければ口座名', g.ownerOf('楽天証券'), '楽天証券');
const ow = g.ownerWarnings([{ '保有金融機関': '楽天証券' }, { '保有金融機関': 'SBI証券(NISA)' }, { '保有金融機関': 'X証券(次郎)' }, { '保有金融機関': 'Y証券(太郎)' }], ['太郎']);
check('名義の警告：かっこ無し・口座の種類・前の記録に無い名義の3件', ow.length, 3);
// 安全網：同じ人の口座が別の名義に分かれても見逃さない
const c100 = { '銘柄コード': '9200', '銘柄名': '架空薬品', '優待あり': 'あり', '最低株数': 100, '継続保有_年': 0, '発送月': '3>6' };
const rec = (o, n, start, basis) => ({ month: '2027-03', owner: o, code: '9200', name: '架空薬品', shares: n, start: start || '2025/01/01', basis: basis || '証券会社の履歴', copied: new Date(2027, 2, 25).getTime() });
const net = g.buildList([c100], [rec('太郎', 50), rec('NISA', 50)], june, 6).list;
check('安全網：50株＋50株は要確認', net.map(x => x.kind).join(), '要確認,要確認');
const fam = g.buildList([c100], [rec('太郎', 100), rec('花子', 50)], june, 6).list;
check('安全網：100株と50株なら50株の方は開けなくてよいのまま', fam.map(x => x.kind).join(), '開ける,開けなくてよい');
// 保有開始が分からない（前の記録が無い名義）
const c1y = Object.assign({}, c100, { '継続保有_年': 1 });
const first = g.makeRecordRows([{ '保有金融機関': 'Z証券(花子)', '銘柄コード': '9200', '銘柄名': '架空薬品', '保有数': '100' }], [], new Date(2027, 2, 25), {});
check('初めての名義は保有開始不明と書く', /保有開始は不明/.test(first[0][6]), true);
check('保有開始不明で1年以上の条件は要確認', g.buildList([c1y], [rec('花子', 100, first[0][5], first[0][6])], june, 6).list[0].kind, '要確認');
const known = g.makeRecordRows([{ '保有金融機関': 'Z証券(花子)', '銘柄コード': '9300', '銘柄名': '架空運輸', '保有数': '100' }],
  [{ month: '0000-00', owner: '花子', code: '9200', start: '2020/01/01', basis: '証券会社の履歴' }], new Date(2027, 2, 25), {});
check('知っている名義の新しい銘柄は今までどおり', known[0][6], '貼り付けで初めて確認');
// 初期分を口座ごとに書いても1つにまとめる
const two2 = [{ month: '0000-00', owner: '太郎', code: '9200', name: '架空薬品', shares: 50, start: '2026/10/01', basis: '証券会社の履歴', copied: new Date(2027, 0, 10).getTime() },
              { month: '0000-00', owner: '太郎', code: '9200', name: '架空薬品', shares: 50, start: '2019/04/01', basis: '証券会社の履歴', copied: new Date(2027, 0, 10).getTime() }];
const h2 = g.holdingsAt(two2, new Date(2027, 2, 31))['太郎|9200'];
check('同じ名義・銘柄・日付の行は株数を足す', h2.shares, 100);
check('保有開始は早い方', h2.start, '2019/04/01');
const inh = g.makeRecordRows([{ '保有金融機関': 'Z証券(太郎)', '銘柄コード': '9200', '銘柄名': '架空薬品', '保有数': '100' }], two2, new Date(2027, 2, 25), {});
check('引き継ぐ保有開始も早い方', inh[0][5], '2019/04/01');
// レビューで足した場面
const moved = g.makeRecordRows([{ '保有金融機関': 'SBI証券(NISA)(太郎)', '銘柄コード': '9200', '銘柄名': '架空薬品', '保有数': '100' }],
  [{ month: '2027-02', owner: 'NISA', code: '9200', start: '2020/01/01', basis: '証券会社の履歴' }, { month: '2027-02', owner: '太郎', code: '9300', start: '2020/01/01', basis: '証券会社の履歴' }], new Date(2027, 2, 25), {});
check('名義の読み方が変わった銘柄は保有開始不明', /保有開始は不明/.test(moved[0][6]), true);
const strNet = g.buildList([c100], [rec('太郎', '50'), rec('NISA', '50')], june, 6).list;
check('株数が文字でも安全網の合計は数で足す', /合計は100株/.test(strNet[0].reason), true);
const dupCond = g.buildList([c100, c100], [rec('太郎', 50), rec('花子', 30)], june, 6).list;
check('条件表に同じ会社が2行でも1人を2回数えない', dupCond.every(x => x.kind === '開けなくてよい'), true);
const mark = g.holdingsAt([Object.assign({}, two2[0], { basis: '証券会社の履歴（株数を読めない）' }), two2[1]], new Date(2027, 2, 31))['太郎|9200'];
check('まとめても株数を読めない印を残す', /株数を読めない/.test(mark.basis), true);
check('前の記録にある名義は警告しない', g.ownerWarnings([{ '保有金融機関': 'Y証券(太郎)' }], ['太郎']).length, 0);
// B：カードの名義・印の持ち越し
const sp = g.formatHtml([{ kind: '開ける', owner: '太郎', code: '9001', name: '架空食品', type: 'QUO' }, { kind: '開けなくてよい', owner: '花子', code: '9001', name: '架空食品', reason: '株数不足' }], '2027年6月', []);
check('同じ会社が分かれたらカードに名義', sp.indexOf('太郎あて') >= 0 && sp.indexOf('花子あて') >= 0, true);
check('分かれていなければ名義を書かない', /あて/.test(two), false);
const rb = g.makeRecordRows([{ '保有金融機関': 'Z証券(太郎)', '銘柄コード': '9200', '銘柄名': '架空薬品', '保有数': '100' }],
  [{ month: '2027-02', owner: '太郎', code: '9200', start: '2020/01/01', basis: '証券会社の履歴（株数を読めない）' }], new Date(2027, 2, 25), {});
check('読めた月は「株数を読めない」を外す', rb[0][6], '証券会社の履歴');
const sameDay = g.holdingsAt([Object.assign({}, two2[1], { month: '0000-00', shares: 100 }), Object.assign({}, two2[1], { month: '2027-01', shares: 100 })], new Date(2027, 2, 31))['太郎|9200'];
check('初期分と今月分が同じ日付でも株数を2倍にしない', sameDay.shares, 100);
console.log('\n' + m.subject + '\n' + m.body);
process.exit(fail ? 1 : 0);
