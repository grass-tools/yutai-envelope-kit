// マネーフォワード ME「資産内訳」(https://moneyforward.com/bs/portfolio) の株式の表を
// タブ区切りのファイル「持ち株_日付.tsv」としてダウンロードに保存する。外部へは何も送らない。
// 「\」は日本語環境で「¥」に化けるので使わない（タブ・改行は文字コードで作る）。
(function () {
  var t = document.querySelector('#portfolio_det_eq table.table-eq');
  if (!t) { alert('株式の表が見つかりません。マネーフォワードの「資産内訳」の画面で押してください。'); return; }
  var TAB = String.fromCharCode(9), NL = String.fromCharCode(10);
  var num = function (s) { return s.replace(/[,円%]/g, '').trim(); };
  var d = new Date(), p2 = function (n) { return ('0' + n).slice(-2); };
  var today = d.getFullYear() + '/' + p2(d.getMonth() + 1) + '/' + p2(d.getDate());
  var lines = [['銘柄コード', '銘柄名', '保有数', '平均取得単価', '現在値', '評価額', '評価損益', '保有金融機関', 'コピー日'].join(TAB)];
  var rows = t.tBodies[0].rows;
  for (var i = 0; i < rows.length; i++) {
    var c = rows[i].cells;
    if (c.length < 10) continue;
    var v = function (k) { return c[k].innerText.trim(); };
    lines.push([v(0), v(1), num(v(2)), num(v(3)), num(v(4)), num(v(5)), num(v(7)), v(9), today].join(TAB));
  }
  var name = '持ち株_' + today.split('/').join('-') + '.tsv';
  var url = URL.createObjectURL(new Blob([lines.join(NL) + NL], { type: 'text/tab-separated-values;charset=utf-8' }));
  var a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  alert((lines.length - 1) + '件の株を「' + name + '」としてダウンロードに保存しました。');
})();
