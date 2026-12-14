// 金額の読み取り・合計・添付の番号を架空データで試す。使い方：node tools/test-summary.js
const fs = require('fs'), path = require('path');
const A = require('./amounts.js'), S = require('./summary.js');
let fail = 0;
const check = (name, got, want) => { const ok = got === want; if (!ok) fail++; console.log((ok ? 'OK ' : 'NG ') + name + ' → ' + got + (ok ? '' : '（期待 ' + want + '）')); };
const show = a => a ? a.cat + ':' + a.yen : 'なし';
const r = (text, type) => show(A.readAmount(text, type || ''));
check('QUOカード', r('QUOカード1,000円分（年2回）'), '金券:1000');
check('万円の書き方', r('QUOカード1.5万円'), '金券:15000');
check('お米券の単価と合計', r('おこめ券2枚（1枚440円相当・880円相当）'), '金券:880');
check('500円券×4枚は掛ける', r('商品券（500円券×4枚）'), '金券:2000');
check('単価と枚数が分からないものは入れない', r('QUOカード500円分を3枚'), 'なし');
check('デジタルギフト', r('デジタルギフト2,000円分'), 'デジタルギフト:2000');
check('円相当の品', r('自社製品3,000円相当の詰め合わせ'), '品物:3000');
check('額が同じ選択は品物', r('4,000円相当のQUOカード、煎茶から1点'), '品物:4000');
check('寄付も選べる同じ額', r('QUOカード3,000円分、または3,000円の寄付を選択'), '金券:3000');
check('相当と書かれない品は入れない', r('自社製品2,000円'), 'なし');
['カタログから選択：3,000円相当／5,000円相当', '買物割引券10枚（3,000円分）', '抽選でQUOカード1,000円分', 'QUOカード最大2,000円分',
 '20%引き（上限1,000円）', '自社製品6,500〜8,500円相当', '利用券6枚', '金額の記載なし', 'QUOカード1,000円分または割引券', '抽選の見学会＋QUOカード1,000円分', '自社製品＋割引券3,000円'].forEach(t => check('入れない：' + t, r(t), 'なし'));
['QUOカード1,000円分＋割引券', 'カタログ特別価格販売＋QUOカード1,000円', 'QUOカード1,000円分+補聴器購入割引券'].forEach(t => check('併記は金券だけ：' + t, r(t), r('QUOカード1,000円分')));
check('品名の無い額は種類が1つなら読む', r('1,500円分', 'QUO'), '金券:1500');
check('種類が複数なら入れない', r('1,500円分', 'QUO / 割引券・優待券'), 'なし');
const st = (stages, shares, years, rights) => show(A.amountFromStages(stages, 'QUO', shares, years, rights || 3, new Date(2027, rights || 3, 0)));
const g2 = (stages, rights, rd) => show(A.amountFromStages(stages, 'QUO', 100, 1, rights, rd));
const tier = '株数:100株以上 内容:QUOカード 1年以上3年未満1,000円分／3年以上2,000円分 / 株数:1,000株以上 内容:QUOカード5,000円分';
check('年数の段', st(tier, 100, 4), '金券:2000');
check('年数が分からなければ入れない', st(tier, 100, null), 'なし');
check('株数の段', st(tier, 1000, 4), '金券:5000');
check('段に届かなければ入れない', st(tier, 50, 4), 'なし');
check('記念の回は使わない', st('株数:100株以上 内容:QUOカード500円分 / 株数:100株以上（記念優待） 内容:QUOカード3,000円分', 100, 1), '金券:500');
const memo = '株数:100株以上（3月末） 内容:QUOカード500円分 / 株数:100株以上（2026年9月末・記念優待） 内容:記念QUOカード3,000円分';
check('年つきの記念の回は、その年月の権利分だけ数える', [g2(memo, 9, new Date(2026, 8, 30)), g2(memo, 9, new Date(2027, 8, 30)), g2(memo, 3, new Date(2027, 2, 31))].join(), '金券:3000,なし,金券:500');
const half = '株数:100株以上（6月） 内容:QUOカード1,000円分 / 株数:100株以上（12月） 内容:QUOカード2,000円分';
check('権利月に合う段', st(half, 100, 1, 6), '金券:1000');
check('12月の権利分は12月の段（カードの中身も同じ段）', st(half, 100, 1, 12), '金券:2000');
check('先の制度変更の段は使わない', st('株数:100株以上（2028年3月末から） 内容:QUOカード900円分', 100, 1), 'なし');
check('本文の権利月が違う段は使わない', st('株数:100 内容:2月権利：牛肉5,000円相当', 100, 1, 8), 'なし');
check('年数が金額の後ろの書き方は入れない', st('株数:100 内容:ギフトカード1,000円（1年未満）／1,500円（1年以上）', 100, 2), 'なし');
// ポイント（公式に「1pt＝◯円」と書かれたものだけ円に直す）
check('ポイントと換算', r('3,000ポイント(1pt≒1円)'), 'ポイント:3000');
check('全角と＝・相当の揺れ', r('ＷＥＢポイント２，０００ｐｔ（１ｐｔ＝１円相当）'), 'ポイント:2000');
check('換算が1円でないもの', r('WEBポイント500ポイント（1ポイント=2円）'), 'ポイント:1000');
check('円の額が書かれたポイント', r('2,000円相当のdポイント'), 'ポイント:2000');
check('選ぶ物が同じ額なら品物（相当額）', r('2,000円相当：Pontaポイント、詰合せ、寄付から1点'), '品物:2000');
['dポイント 1,500pt', 'プレミアム優待倶楽部ポイント3,000ポイント', '抽選で5,000ポイント(1pt=1円)', '最大3,000ポイント(1pt=1円)', '3,000ポイント(1pt=1円)上限あり',
 '1,000ポイント(1pt=1円)×2回', '毎月500ポイント(1pt=1円)', '1,000〜3,000ポイント(1pt=1円)', '3,000ポイント(1pt=1円)＋割引券', '株主ポイント（保有株数に応じて付与）'].forEach(t => check('入れない：' + t, r(t), 'なし'));
['年間6,000ポイント(1pt=1円)', '年間合計6,000ポイント(1pt=1円)', '6,000ポイント(1pt=1円、年2回の合計)', '3,000ポイント(11pt=1円)',
 'QUOカード1,000円分（ポイントサイト不可）', '電子マネー1,000円分（ポイント払い不可）', 'QUOカード1,000円分＋ポイント2倍', 'QUOカード1,000円分＋自社ポイント500pt',
 '500ポイント＋1,000円相当の自社製品', 'QUOカード1,000円分または自社ポイント2,000ポイント', '自社通販サイトで使える3,000ポイント(1pt=1円)', '当社専用3,000ポイント(1pt=1円)',
 '1,000ポイント(1pt=1円)✕2', '500ポイント(1pt=1円)年10回', '500ポイント(1pt=1円)年11回'].forEach(t => check('入れない（ポイント）：' + t, r(t), 'なし'));
check('プレミアム優待倶楽部は入れる', r('プレミアム優待倶楽部ポイント3,000ポイント(1ポイント≒1円相当、専用サイトで交換)'), 'ポイント:3000');
check('「10pt=1円」は1pt=1円にしない', r('3,000ポイント(10pt=1円)'), 'なし');
check('ポイント（◯円分）', r('2,000ポイント（2,000円分）'), 'ポイント:2000');
check('別の名前のポイントの段には換算を借りない', st('株数:100株以上 内容:3,000ポイント(1pt=1円) / 株数:300株以上 内容:dポイント4,000pt', 300, 1), 'なし');
check('換算の段が2つあれば借りない', st('株数:100株以上 内容:3,000ポイント(1pt=1円) / 株数:300株以上 内容:4,000ポイント(1pt=1円) / 株数:500株以上 内容:6,000ポイント', 500, 1), 'なし');
check('同じ名前なら借りる', st('株数:100株以上 内容:Vポイント3,000pt(1pt=1円) / 株数:300株以上 内容:Vポイント4,000pt', 300, 1), 'ポイント:4000');
const pts = '株数:100株以上 内容:3,000ポイント(1pt≒1円) / 株数:300株以上 内容:4,000ポイント / 株数:500株以上 内容:6,000ポイント';
check('換算が最初の段だけでも、ほかの段に使う', [100, 300, 500].map(n => st(pts, n, 1)).join(), 'ポイント:3000,ポイント:4000,ポイント:6000');
check('換算がどの段にも無ければ入れない', st('株数:100株以上 内容:3,000ポイント / 株数:300株以上 内容:4,000ポイント', 300, 1), 'なし');
check('上書きでポイント', show(A.override({ '区分': 'ポイント', '金額': 1500 })), 'ポイント:1500');
check('上書きのポイントに警告なし', A.overrideWarnings({ '1': { '区分': 'ポイント', '金額': 1500 } }).length, 0);
check('区分の列挙にポイント', A.overrideWarnings({ '1': { '区分': '金権', '金額': 1 } })[0].includes('品物・ポイント・'), true);
check('上書き', show(A.override({ '区分': '品物', '金額': 3000 })), '品物:3000');
check('上書きで金額なし', show(A.override({ '区分': A.OTHER })), 'なし');
check('打ち間違いは警告', A.overrideWarnings({ '_説明': 'x', '1': { '区分': '金権', '金額': 1 }, '2': { '区分': '品物', '金額': '3,000' }, '3': { '区分': A.OTHER }, '4': { '区分': '金券', '金額': 500 }, '5': null }).length, 3);
check('見本の amounts.json に警告なし', A.overrideWarnings(require('../data/sample/amounts.json')).length, 0);

// 年の合計・くじ・条件つき
['QUOカード1,000円分×2回', 'QUOカード1,000円分（年2回、合計2,000円）', '年間でQUOカード2,000円分', '通期でQUOカード2,000円分', 'QUOカード2,000円分（年2回の合計）',
 '抽せんでQUOカード1,000円分', '当選者にQUOカード1,000円分', '先着でQUOカード1,000円分', '100名様にQUOカード1,000円分', '100名にQUOカード1,000円分',
 '3,000円以上の買物で使える商品券1,000円分', '2,000円の会計につき使える食事券500円', '会計で使える食事券1,000円', 'QUOカード1,000円分（3年超）', 'QUOカード1,000円分（3年継続）',
 'QUOカード1,000円分（2年目）', 'QUOカード1,000円分（廃止予定）', 'QUOカード1,000円分（今回で終了）', 'QUOカード1,000円分（2028年度から）'].forEach(t => check('入れない：' + t, r(t), 'なし'));
const one = (cond, text, shares, rights) => st('株数:' + cond + ' 内容:' + text, shares || 100, 5, rights);
check('「100株以上」と年2回は読む', one('100株以上', 'QUOカード500円分（年2回）'), '金券:500');
check('くじが別の年数の段にあっても入れない', one('100', 'QUOカード 3年未満500円／3年以上1,000円（抽選）'), 'なし');
check('株数の欄の年超は入れない', one('100株以上（3年超）', 'QUOカード1,000円分'), 'なし');
check('本文の「3月末：」は3月だけ', one('100', '3月末：QUOカード500円分', 100, 9), 'なし');
check('本文の「3月末：」が合う', one('100', '3月末：QUOカード500円分', 100, 3), '金券:500');
check('本文の（3月に年1回）', one('100', 'QUOカード500円分（3月に年1回）', 100, 9), 'なし');
check('3・9月は両方', one('100', 'QUOカード500円分（3・9月）', 100, 3), '金券:500');
check('発送の月は権利月にしない', one('100', 'QUOカード500円分（6月下旬発送）', 100, 3), '金券:500');
check('月ごとに中身が並ぶ文は入れない', one('100', '3月末：QUOカード500円分、9月末：自社製品', 100, 9), 'なし');
check('先の年月からは使わない', one('100', 'QUOカード500円分（2027年9月末から）', 100, 3), 'なし');
check('株数の上限（未満）', one('100株以上500株未満', 'QUOカード500円分', 500), 'なし');
check('株数の上限（以下）', one('100株以上299株以下', 'QUOカード500円分', 300), 'なし');
check('株数の上限（〜）', one('100〜499株', 'QUOカード500円分', 500), 'なし');
check('上限の内なら読む', one('100〜499株', 'QUOカード500円分', 499), '金券:500');
check('上限だけの欄', one('500株未満', 'QUOカード500円分', 100), '金券:500');

// 合計・まとめ
const c = (code, name, extra) => Object.assign({ '銘柄コード': code, '銘柄名': name, '優待あり': 'あり', '最低株数': 100, '継続保有_年': 0, '発送月': '3>6,9>12', '優待の種類': 'QUO', '必要株数の段階': '株数:100株以上 内容:QUOカード1,000円分' }, extra);
const day = new Date(2027, 0, 10);
const rec = (owner, code) => ({ month: '0000-00', owner, code, name: code, shares: 100, start: '2020/01/01', basis: '証券会社の履歴', copied: day.getTime() });
const data = { amounts: {}, conds: [c('9001', '架空食品'), c('9002', '架空温泉', { '必要株数の段階': '株数:100 内容:入館割引券' }), c('9003', '架空化学', { '優待あり': 'なし', '発送月': '' })],
  records: [rec('A', '9001'), rec('B', '9001'), rec('A', '9002'), rec('A', '9003')] };
const june = S.build(data, new Date(2027, 5, 1), { sample: true });
check('今月の合計は名義分', june.monthTotal.sum, 2000);
check('金額を入れていない物の件数', june.monthTotal.other, 1);
check('年の合計は6月と12月', june.yearData.all.sum, 4000);
check('金額を入れていない物は会社でまとめる', june.yearData.noAmount.map(x => x.months.join('・')).join(), '6・12');
check('同じ会社は1枚', june.view.open.length, 2);
check('制度がない会社は届かない見込みに', june.view.no.map(x => x.why).join(), '優待の制度がない');
check('前の年のデータが無ければ推移は無し', june.past.length, 0);
const many = Array.from({ length: 11 }, (_, i) => String(9100 + i));
const packed = S.mailBody(S.build({ amounts: {}, conds: many.map(code => c(code, '', { '優待あり': 'なし', '発送月': '' })), records: many.map(code => rec('A', code)) }, new Date(2027, 5, 1), { sample: true }));
check('制度がない会社が多ければ本文は社数だけ', packed.includes('ほか11社は優待の制度がない') && !packed.includes('9100'), true);
const m = { html: S.mailBody(june) };
check('メールに画像を使わない（添付の画像なし）', /<img|cid:/.test(m.html), false);
check('アイコンは絵文字', m.html.includes('✉️') && m.html.includes('📊'), true);
check('推移の節ごと出さない', m.html.includes('年ごとの推移'), false);
check('丸1年の記録があれば推移を出す', S.build(data, new Date(2028, 5, 1), { sample: true }).past.map(p => p.year).join(), '2027');
check('上書きが優先', S.build(Object.assign({}, data, { amounts: { '9001': { '区分': '品物', '金額': 10 } } }), new Date(2027, 5, 1), { sample: true }).monthTotal['品物'], 20);
check('逆算の注記', m.html.includes('今の持ち株からの逆算です'), true);
check('要確認が無ければ※は無し', m.html.includes('※'), false);
const unsure = S.build({ amounts: {}, conds: [c('9001', '架空食品'), c('9004', '架空電機', { '優待あり': '未確認', '発送月': '3>6' })], records: [rec('A', '9001'), rec('A', '9004')] }, new Date(2027, 5, 1), { sample: true });
check('要確認は合計に入らない', unsure.monthTotal.sum + '/' + unsure.yearData.all.sum, '1000/2000');
const uh = S.mailBody(unsure);
check('要確認のある月に※と説明', uh.includes('6月<span style="font-size:10px;color:#b45309">（今月）</span>※') && uh.includes('※ 要確認の封筒がある月'), true);
check('要確認の無い月に※は無し', uh.includes('>12月※'), false);
// 年をまたぐ発送（12月の権利が翌年3月に届く）
const cross = (text, cond) => S.build({ amounts: {}, conds: [c('9001', '架空食品', { '発送月': '12>3', '必要株数の段階': '株数:100株以上' + (cond || '') + ' 内容:' + text })], records: [rec('A', '9001')] }, new Date(2027, 2, 1), { sample: true }).monthTotal.sum;
check('年またぎは前の年の12月が権利', cross('QUOカード1,000円分（12月末）'), 1000);
check('年またぎ：権利日より後に始まる制度は使わない', cross('QUOカード1,000円分（2027年1月から）'), 0);
check('年またぎ：権利日まで有効な制度は使う', cross('QUOカード1,000円分', '（2026年12月分まで）'), 1000);
// ポイントの内訳と一言
const pdata = { amounts: {}, conds: [c('9001', '架空食品'), c('9005', '架空通販', { '発送月': '3>6', '優待の種類': 'ポイント', '必要株数の段階': '株数:100株以上 内容:1,500ポイント(1pt=1円)' })],
  records: [rec('A', '9001'), rec('A', '9005')] };
const pj = S.build(pdata, new Date(2027, 5, 1), { sample: true }), pd = S.build(pdata, new Date(2027, 11, 1), { sample: true });
check('ポイントの月の合計', pj.monthTotal.sum + '/' + pj.monthTotal['ポイント'], '2500/1500');
check('年の合計にポイント', pj.yearData.all['ポイント'] + '/' + pj.yearData.all.sum, '1500/3500');
const ph = S.mailBody(pj), dh = S.mailBody(pd), note = '円の額（1pt＝◯円など）に直して';
check('内訳に「ポイント（円換算）」と色', ph.includes('#ea580c">■</span> ポイント（円換算）<td align=right>1,500円'), true);
check('月別の表にポイントの列', ph.includes('<td>品物<td>ポイント<td>その他'), true);
check('ポイントのある月は一言が出る（月と年の2か所）', ph.split(note).length - 1, 2);
check('ポイントの無い月は月の一言が出ない（年の分だけ）', dh.split(note).length - 1, 1);
check('ポイントの無い年は一言が出ない', m.html.includes(note) || S.textBody(june).includes(note), false);
check('文字だけの本文にもポイント（円換算）と一言', /ポイント（円換算） 1,500円/.test(S.textBody(pj)) && S.textBody(pj).includes(note), true);
const monthly = fs.readFileSync(path.join(__dirname, 'monthly.js'), 'utf8');
const headOf = name => JSON.stringify(eval(monthly.match(new RegExp('const ' + name + ' = (\\[[\\s\\S]*?\\]);'))[1]));
['RECORD_HEAD', 'COND_HEAD'].forEach(n => check('列の順が monthly.js と同じ：' + n, JSON.stringify(S[n]), headOf(n)));
process.exit(fail ? 1 : 0);
