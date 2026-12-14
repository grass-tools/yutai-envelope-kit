"""条件表（tools/monthly.js が読むタブ区切り data/real/conditions.tsv）を作る。
入力：data/real/conditions/*.json（各社の公式IRを調べた結果。形は data/sample/setup/conditions/例.json）が必須。
　　　data/real/machine.json（機械が読む列を人が決めたもの）と data/real/triage.tsv（優待なしの振り分け）は、あれば使う。
機械が読む列は文章から拾うので、出力を人が見て直す。直すときは入力の json を直して作り直す（conditions.tsv を手で直すと上書きされる）。
使い方：python3 tools/build-conditions.py（YUTAI_DATA で入力と出力のフォルダを替えられる。見本は YUTAI_DATA=data/sample/setup）"""
import glob, json, os, pathlib, re, sys

root = pathlib.Path(os.environ.get("YUTAI_DATA") or pathlib.Path(__file__).resolve().parent.parent / "data" / "real").resolve()
# 確認日は json に書かれた日だけを写す（無ければ空のまま。作り直した日を入れると、読んでいない会社が確かめ済みに見える）

def txt(v):
    if isinstance(v, list): return " / ".join(txt(x) for x in v)
    if isinstance(v, dict): return " ".join(f"{k}:{txt(x)}" for k, x in v.items())
    return "" if v is None else str(v)

def months(s, drop_kijun=False):
    out = []
    for m in re.finditer(r"(?<!\d)(\d{1,2})月(末基準|基準|末分|分|末日|末の|末に|末時点|末現在)?", s):
        n = int(m.group(1))
        if drop_kijun and m.group(2): continue
        if 1 <= n <= 12 and n not in out: out.append(n)
    return out

def min_shares(stages):
    nums = []
    for st in stages or []:
        s = txt(st.get("株数") if isinstance(st, dict) else st).replace(",", "")
        m = re.search(r"\d+", s)
        if m: nums.append(int(m.group()))
    return min(nums) if nums else ""

def keep_years(s):
    if s.startswith("なし"): return 0
    if "未確認" in s[:6]: return ""
    ys = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)年以上", s)]
    if "半年以上" in s: ys.append(0.5)
    return min(ys) if ys else ""

def pair_shipping(rights, ships):
    """権利月と届く月の一覧から「権利月>届く月」を作る（権利月のあと、いちばん近い届く月）。組めなければ空。"""
    out = []
    for r in rights:
        later = sorted(ships, key=lambda s: (s - r) % 12 or 12)
        if later: out.append(f"{r}>{later[0]}")
    return ",".join(out)

files = sorted(glob.glob(str(root / "conditions" / "*.json")))
if not files:
    sys.exit(f"条件表のもとがありません：{root / 'conditions'} に、各社の公式IRを調べた json を置いてください（手順書 docs/install.md の5、形は data/sample/setup/conditions/例.json）。")

rows = {}
for f in files:
    for d in json.load(open(f, encoding="utf-8")):
        a = d.get("優待あり")
        ari = "あり" if a is True else "なし" if a is False else "未確認"
        rows[str(d["code"])] = [
            str(d["code"]), d.get("name", ""), ari,
            ",".join(map(str, months(txt(d.get("権利確定月"))))),
            min_shares(d.get("必要株数の段階")),
            txt(d.get("必要株数の段階")),
            keep_years(txt(d.get("継続保有条件"))),
            txt(d.get("継続保有条件")), txt(d.get("優待の種類")), txt(d.get("届け方")),
            txt(d.get("申込み期限")),
            ",".join(map(str, months(txt(d.get("発送時期")), drop_kijun=True))),
            txt(d.get("発送時期")), txt(d.get("出どころURL")), txt(d.get("確認日")), txt(d.get("確認メモ")), ""]
        # machine.json が無くても読めるように、権利月と届く月から「3>6」の形を組む（machine.json があれば下で上書き）
        r = rows[str(d["code"])]
        r[11] = pair_shipping([int(x) for x in r[3].split(",") if x], [int(x) for x in r[11].split(",") if x])
        # 調べた人が機械の読む値を直接書いたときは、それを使う（「発送」は「3>6,9>12」の形）
        if d.get("発送"): r[11] = d["発送"]
        if d.get("最低株数") is not None: r[4] = d["最低株数"]
        if d.get("継続保有_年") is not None: r[6] = d["継続保有_年"]
        if d.get("月ごとの最低株数"): r[16] = d["月ごとの最低株数"]   # 月で最低株数が違う会社（例 "9月:500株"）

mfile = root / "machine.json"
if mfile.exists():
    for code, m in json.load(open(mfile, encoding="utf-8")).items():
        r = rows.get(str(code))
        if not r: continue
        r[3] = ",".join(map(str, m.get("権利月") or []))
        r[4] = "" if m.get("最低株数") is None else m["最低株数"]
        r[6] = "" if m.get("継続保有_年") is None else m["継続保有_年"]
        r[11] = m.get("発送") or ""
        if m.get("発送の確度") == "推定": r[12] = "（届く月は推定）" + r[12]
        if m.get("注意"): r[15] = m["注意"] + "／" + r[15]
        r[16] = m.get("月ごとの最低株数") or ""

# 振り分け表：「# 出どころ：URL」の行と「# なし：コード コード …」の行を読む。json に無い会社だけを「なし」（推定）にする
triage = root / "triage.tsv"
lines = triage.read_text(encoding="utf-8").splitlines() if triage.exists() else []
src = next((l.split("：", 1)[1].strip() for l in lines if l.startswith("# 出どころ：")), "")
for line in lines:
    if line.startswith("# なし"):
        for c in line.split("：", 1)[1].split():
            rows.setdefault(c, [c, "", "なし", "", "", "", "", "", "", "", "", "", "", src, "", "振り分け表の一覧に無い（推定なし）", ""])

out = "\n".join("\t".join(str(x).replace("\t", " ").replace("\n", " ") for x in r) for r in sorted(rows.values()))
(root / "conditions.tsv").write_text(out, encoding="utf-8")
unread = [r[0] + " " + r[1] for r in rows.values() if r[2] == "あり" and not r[11]]
print(f"{len(rows)}行を作りました：{root / 'conditions.tsv'}")
if unread: print("⚠️ 届く月を組めなかった会社（json の「権利確定月」「発送時期」を直す）：" + "、".join(unread))
