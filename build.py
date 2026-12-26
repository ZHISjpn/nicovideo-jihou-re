#!/usr/bin/env python3
"""時報 Lite のビルド・パッケージ化プログラム（Python 3 標準ライブラリのみ）。

使い方（このファイルがあるフォルダで実行）:

    python3 build.py                      Firefox 版と Chromium 版の両方を作る
    python3 build.py --only firefox       Firefox 版だけ作る
    python3 build.py --only chromium      Chromium 版だけ作る
    python3 build.py --strict             警告があればビルドを中止する
    python3 build.py --clean              dist/ を削除する（ビルドはしない）

出力（dist/ フォルダ）:
    dist/firefox/                          Firefox 版（Manifest V2）のファイル一式
    dist/chromium/                         Chromium 版（Manifest V3）のファイル一式
    dist/jihou-lite-firefox-<版>.xpi       Firefox 用（about:addons から入れる）
    dist/jihou-lite-chromium-<版>.zip      Chromium 用（展開して「パッケージ化されていない拡張機能を読み込む」）

ログ（build-logs/ フォルダ）:
    実行のたびに、build-logs/build_<年月日>-<時分秒>.txt を1つ作ります（例: build_20261217-153045.txt）。
    うまくいかないときは、このログの中身をそのまま貼り付ければ、原因を調べられるようにしてあります。
    ログの中では、ホームフォルダのパスを「~」に置き換えます（ユーザー名が出ないようにするため）。

パッケージ（.xpi / .zip）は、一時フォルダで組み立ててから作ります。展開済みフォルダ（dist/firefox/ など）は、
そのあとで更新します。ブラウザで読み込んでいる、エクスプローラーで開いている、ウイルス対策ソフトが調べている、
などで更新できないときは、警告を出して、そのまま続けます（パッケージは作られます）。

Firefox 版と Chromium 版は、同じバージョン番号で扱います。
manifest.json（Firefox）と manifest.chromium.json（Chromium）の version が食い違うと、ビルドを中止します。

ビルドの前に、次を検査します。
  [エラー] 同梱するファイル（スクリプト・LICENSE.md など）や、マニフェストが参照するファイル（アイコンなど）が足りない
  [警告]   schedule.js の file: に書かれた時報動画が media/ に無い
  [警告]   icons/ が空
  [警告]   同梱するテキストファイルに、使わない方針の語（FORBIDDEN_WORDS）が含まれている

終了コード: 0=成功 / 1=ビルドできなかった（エラーまたは --strict での警告） / 2=想定外のエラー
"""
import argparse
import datetime
import hashlib
import json
import os
import platform
import re
import shutil
import stat
import sys
import tempfile
import time
import traceback
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
LOG_DIR = ROOT / "build-logs"

# 両ブラウザ共通で同梱するファイル／フォルダ（icons/ と media/ は利用者が用意する）。
# LICENSE.md は、配布物にライセンスを添えるため、必ず同梱する（無いとビルドできない）。
FILES = ["background.js", "schedule.js", "content.js", "account.js", "warning.html", "warning.js", "LICENSE.md"]
DIRS = ["icons", "media"]
SKIP_NAMES = {".DS_Store", "Thumbs.db", ".gitkeep"}

# ブラウザごとの設定
TARGETS = {
    "firefox": {"manifest": "manifest.json", "manifest_version": 2, "archive": "jihou-lite-firefox-{ver}.xpi"},
    "chromium": {"manifest": "manifest.chromium.json", "manifest_version": 3, "archive": "jihou-lite-chromium-{ver}.zip"},
}

# 同梱するテキストファイルに含めない語（商標への配慮）。
# このファイル自体にも、その語をそのまま書かないよう、二つに分けて書いてある。
FORBIDDEN_WORDS = ("niko" + "wari", "ニコ" + "割")
TEXT_SUFFIXES = {".js", ".json", ".html", ".css", ".md", ".txt"}

LIST_LIMIT = 200  # ログに載せるファイル一覧の最大件数


class BuildError(Exception):
    """ビルドを続けられない既知のエラー（メッセージをそのまま表示して終了する）。"""


# ---------------------------------------------------------------------------
# ログ
# ---------------------------------------------------------------------------
class Log:
    """画面とログファイルの両方へ出力する。ログファイルを作れなくても、ビルドは続ける。"""

    def __init__(self):
        self.path = None
        self._f = None
        self._t0 = time.time()
        self._home = str(Path.home())

    def open(self):
        try:
            LOG_DIR.mkdir(exist_ok=True)
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")  # 年月日-時分秒（各2桁・0埋め）
            n = 1
            while True:
                name = f"build_{stamp}.txt" if n == 1 else f"build_{stamp}_{n}.txt"
                try:
                    self._f = open(LOG_DIR / name, "x", encoding="utf-8")  # 既存なら上書きしない
                    self.path = LOG_DIR / name
                    break
                except FileExistsError:
                    n += 1
        except OSError as e:
            self._f = None
            print(f"[警告] ログファイルを作れませんでした（ビルドは続けます）: {e}")

    def _mask(self, text):
        # ユーザー名がログに出ないよう、ホームフォルダを「~」にする
        if self._home and self._home not in ("/", "\\"):
            text = text.replace(self._home, "~").replace(self._home.replace("\\", "/"), "~")
        return text

    def _write(self, text):
        if self._f:
            try:
                self._f.write(self._mask(text) + "\n")
                self._f.flush()
            except OSError:
                self._f = None

    def say(self, msg=""):
        """画面とログの両方に出す。"""
        print(msg)
        self._write(msg)

    def detail(self, msg=""):
        """ログだけに出す（画面には出さない）。"""
        self._write(msg)

    def elapsed(self):
        return time.time() - self._t0

    def close(self):
        if self._f:
            try:
                self._f.close()
            except OSError:
                pass
            self._f = None


LOG = Log()


def rel(p):
    """ROOT からの相対パス（"/" 区切り）。"""
    try:
        return Path(p).relative_to(ROOT).as_posix()
    except ValueError:
        return str(p)


def log_environment(argv):
    now = datetime.datetime.now().astimezone()
    LOG.detail("=" * 64)
    LOG.detail(" 時報 Lite ビルドログ")
    LOG.detail(" （うまくいかないときは、このファイルの中身をそのまま貼り付けてください）")
    LOG.detail("=" * 64)
    LOG.detail(f"開始時刻      : {now.strftime('%Y-%m-%d %H:%M:%S')} (UTC{now.strftime('%z')})")
    LOG.detail(f"コマンド      : {' '.join([Path(sys.argv[0]).name] + argv)}")
    LOG.detail(f"Python        : {sys.version.split()[0]} ({platform.python_implementation()}) / {sys.executable}")
    LOG.detail(f"OS            : {platform.platform()} / {platform.machine()}")
    LOG.detail(f"標準出力の文字コード: {getattr(sys.stdout, 'encoding', '?')}")
    LOG.detail(f"build.py の場所: {ROOT}")
    LOG.detail(f"現在のフォルダ : {Path.cwd()}")
    LOG.detail()


def log_sources():
    """入力ファイルの状態を、ログにだけ書く。"""
    LOG.detail("-" * 64)
    LOG.detail("[入力ファイルの状態]")
    for name in ["manifest.json", "manifest.chromium.json"] + FILES:
        p = ROOT / name
        LOG.detail(f"  {name:<26} {'あり  %d bytes' % p.stat().st_size if p.is_file() else '【なし】'}")
    for d in DIRS:
        p = ROOT / d
        if not p.is_dir():
            LOG.detail(f"  {d + '/':<26} 【フォルダなし】")
            continue
        files = sorted(x for x in p.rglob("*") if x.is_file() and x.name not in SKIP_NAMES)
        total = sum(x.stat().st_size for x in files)
        LOG.detail(f"  {d + '/':<26} {len(files)} ファイル / 合計 {total:,} bytes")
        for x in files[:LIST_LIMIT]:
            LOG.detail(f"      {rel(x)}  ({x.stat().st_size:,} bytes)")
        if len(files) > LIST_LIMIT:
            LOG.detail(f"      ...ほか {len(files) - LIST_LIMIT} ファイル（省略）")
    LOG.detail()


# ---------------------------------------------------------------------------
# ビルド処理
# ---------------------------------------------------------------------------
class Report:
    def __init__(self):
        self.errors = []
        self.warnings = []

    def error(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)


def load_json(name):
    path = ROOT / name
    if not path.is_file():
        raise BuildError(f"{name} がありません")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        raise BuildError(f"{name} を読み込めません: {e}")


def referenced_files(manifest):
    """マニフェストが直接参照しているファイルの一覧。"""
    refs = set(manifest.get("icons", {}).values())
    for cs in manifest.get("content_scripts", []):
        refs.update(cs.get("js", []))
        refs.update(cs.get("css", []))
    bg = manifest.get("background", {})
    refs.update(bg.get("scripts", []))
    if bg.get("service_worker"):
        refs.add(bg["service_worker"])
    return refs


def _force_writable(func, path, _exc):
    """削除に失敗したとき（読み取り専用の属性など）、属性を外して、もう一度試す。"""
    os.chmod(path, stat.S_IWRITE)
    func(path)


def rmtree_robust(path, retries=5, delay=0.4):
    """フォルダを削除する。Windows では、読み取り専用の属性や、ほかのアプリ（ブラウザ・エクスプローラー・
    ウイルス対策ソフトなど）による一時的な使用中で、削除に失敗することがあるため、
    属性を外し、少し待って、数回やり直す。それでも削除できなければ、最後のエラーを投げる。"""
    path = Path(path)
    last = None
    for _ in range(retries):
        try:
            if not path.exists():
                return
            if sys.version_info >= (3, 12):
                shutil.rmtree(path, onexc=_force_writable)
            else:
                shutil.rmtree(path, onerror=_force_writable)
            return
        except OSError as e:
            last = e
            time.sleep(delay)
    raise last


def stage(target, spec, report, base):
    """一時フォルダ base の中に、ファイル一式を組み立てる（dist/ の中身には依存しない）。"""
    out = base / target
    out.mkdir(parents=True)

    shutil.copyfile(ROOT / spec["manifest"], out / "manifest.json")
    for name in FILES:
        src = ROOT / name
        if not src.is_file():
            report.error(f"{name} がありません")
            continue
        shutil.copyfile(src, out / name)
    for d in DIRS:
        src = ROOT / d
        if not src.is_dir():
            report.error(f"{d}/ フォルダがありません（利用者が用意するフォルダです）")
            continue
        shutil.copytree(src, out / d, ignore=shutil.ignore_patterns(*SKIP_NAMES))
    return out


def check(out, manifest, report):
    """組み立てたフォルダの中身を検査する。結果の詳細は、ログにだけ書く。"""
    # 1) マニフェストが参照するファイルがあるか
    LOG.detail("  マニフェストが参照するファイル:")
    for ref in sorted(referenced_files(manifest)):
        ok = (out / ref).is_file()
        LOG.detail(f"    {'OK ' if ok else 'NG '} {ref}")
        if not ok:
            report.error(f"マニフェストが参照している {ref} が見つかりません")

    # 2) アイコン
    icon_dir = out / "icons"
    if icon_dir.is_dir() and not any(icon_dir.iterdir()):
        report.warn("icons/ が空です")

    # 3) schedule.js に書かれた時報動画があるか
    sched = out / "schedule.js"
    if sched.is_file():
        text = sched.read_text(encoding="utf-8")
        # コメント行を除いて、file: "…" を拾う
        body = "\n".join(l for l in text.splitlines() if not l.lstrip().startswith("//"))
        files = sorted(set(re.findall(r'file\s*:\s*"([^"]+)"', body)))
        LOG.detail("  schedule.js が指定している時報動画:")
        if not files:
            LOG.detail("    （なし）")
        for f in files:
            ok = (out / f).is_file()
            LOG.detail(f"    {'OK ' if ok else 'NG '} {f}")
            if not ok:
                report.warn(f"schedule.js が指定している時報動画 {f} が見つかりません（その時報は再生されません）")

    # 4) 使わない方針の語が混ざっていないか（語そのものは、画面にもログにも出さない）
    LOG.detail("  使わない方針の語の検査: 対象は同梱するテキストファイル")
    for p in sorted(out.rglob("*")):
        if p.is_file() and p.suffix.lower() in TEXT_SUFFIXES:
            try:
                lines = p.read_text(encoding="utf-8").splitlines()
            except UnicodeDecodeError:
                continue
            for lineno, line in enumerate(lines, 1):
                low = line.lower()
                for i, w in enumerate(FORBIDDEN_WORDS, 1):
                    if w.lower() in low:
                        report.warn(f"{p.relative_to(out).as_posix()} の {lineno} 行目に、"
                                    f"使わない方針の語（リストの {i} 番目）が含まれています")


def pack(folder, archive):
    """folder の中身を zip にする（manifest.json が最上階層に来る。区切りは常に "/"）。"""
    try:
        if archive.exists():
            archive.unlink()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
            for p in sorted(folder.rglob("*")):
                if p.name in SKIP_NAMES or p.is_dir():
                    continue
                z.write(p, p.relative_to(folder).as_posix())
    except PermissionError as e:
        raise BuildError(f"{rel(archive)} を書き込めません。ブラウザやエクスプローラーなどで、開いたり、"
                         f"読み込んだりしていないか、確認してください: {e}")


def refresh_unpacked(src, dest):
    """作ったファイル一式を、展開済みフォルダ dist/<ブラウザ>/ にコピーする。
    更新できなくても、ビルドは失敗にしない（パッケージは、すでにできているため）。"""
    try:
        rmtree_robust(dest)
        shutil.copytree(src, dest)
        LOG.detail(f"  展開済みフォルダを更新: {rel(dest)}")
    except OSError as e:
        LOG.say(f"  [警告] 展開済みフォルダ {rel(dest)}/ を更新できませんでした（古い内容が残っている可能性があります）: {e}")
        LOG.say("         ブラウザで読み込んでいる、エクスプローラーで開いている、ウイルス対策ソフトが調べている、")
        LOG.say("         などの可能性があります。パッケージ（.xpi / .zip）は作成済みです。")
        LOG.say("         展開済みフォルダが必要なときは、それらを閉じてから、もう一度実行してください。")
        LOG.detail(traceback.format_exc())


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def log_archive(archive):
    """できあがった zip の中身を、ログにだけ書く。"""
    LOG.detail(f"  できたファイルの中身: {rel(archive)}")
    with zipfile.ZipFile(archive) as z:
        infos = z.infolist()
        for info in infos[:LIST_LIMIT]:
            LOG.detail(f"    {info.filename}  ({info.file_size:,} bytes)")
        if len(infos) > LIST_LIMIT:
            LOG.detail(f"    ...ほか {len(infos) - LIST_LIMIT} ファイル（省略）")
        LOG.detail(f"    計 {len(infos)} ファイル")
    LOG.detail(f"  sha256: {sha256(archive)}")


def run(args):
    """ビルド本体。成功なら 0、ビルドできなかったら 1 を返す。"""
    if args.clean:
        if DIST.exists():
            try:
                rmtree_robust(DIST)
            except OSError as e:
                raise BuildError("dist/ を削除できません。ブラウザやエクスプローラーなどで、開いたり、"
                                 f"読み込んだりしていないか、確認してください: {e}")
            LOG.say("dist/ を削除しました")
        else:
            LOG.say("dist/ はありません")
        return 0

    log_sources()

    # 両方のマニフェストを読み、バージョンを照合する（--only のときも照合する）
    manifests = {t: load_json(spec["manifest"]) for t, spec in TARGETS.items()}
    versions = {t: m.get("version") for t, m in manifests.items()}
    LOG.detail("[マニフェスト]")
    for t, m in manifests.items():
        LOG.detail(f"  {TARGETS[t]['manifest']:<26} version={m.get('version')}  manifest_version={m.get('manifest_version')}")
    LOG.detail()
    if len(set(versions.values())) != 1:
        raise BuildError("バージョンが一致しません: " + " / ".join(f"{t}={v}" for t, v in versions.items())
                         + "（同じ番号にしてください）")
    ver = next(iter(versions.values()))
    for t, spec in TARGETS.items():
        if manifests[t].get("manifest_version") != spec["manifest_version"]:
            raise BuildError(f"{spec['manifest']} の manifest_version は {spec['manifest_version']} にしてください")

    targets = [args.only] if args.only else list(TARGETS)
    DIST.mkdir(exist_ok=True)

    LOG.say(f"時報 Lite  バージョン {ver}")
    built = []
    failed = False
    tmp = Path(tempfile.mkdtemp(prefix="jihou-lite-build-"))  # 組み立て用の一時フォルダ（終わったら削除する）
    LOG.detail(f"組み立て用の一時フォルダ: {tmp}")
    try:
        for t in targets:
            spec = TARGETS[t]
            report = Report()
            LOG.detail("-" * 64)
            LOG.detail(f"[{t}] 組み立てと検査")
            out = stage(t, spec, report, tmp)
            check(out, manifests[t], report)

            LOG.say(f"\n[{t}]")
            for w in report.warnings:
                LOG.say(f"  [警告] {w}")
            for e in report.errors:
                LOG.say(f"  [エラー] {e}")
            if report.errors or (args.strict and report.warnings):
                failed = True
                LOG.say("  -> このブラウザ用のパッケージは作りませんでした")
                continue
            archive = DIST / spec["archive"].format(ver=ver)
            pack(out, archive)
            log_archive(archive)
            built.append(archive)
            refresh_unpacked(out, DIST / t)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    LOG.say()
    if built:
        LOG.say("できたファイル:")
        for p in built:
            digest = sha256(p)
            LOG.say(f"  {rel(p)}  ({p.stat().st_size:,} bytes)  sha256={digest[:16]}...")
    return 1 if failed else 0


def main():
    ap = argparse.ArgumentParser(description="時報 Lite のビルド")
    ap.add_argument("--only", choices=sorted(TARGETS), help="指定したブラウザ用だけ作る")
    ap.add_argument("--strict", action="store_true", help="警告があればビルドを中止する")
    ap.add_argument("--clean", action="store_true", help="dist/ を削除して終了する")
    args = ap.parse_args()

    # 文字コードの違う端末でも、表示で落ちないようにする
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")

    LOG.open()
    log_environment(sys.argv[1:])
    code = 2
    try:
        code = run(args)
    except BuildError as e:
        LOG.say(f"[エラー] {e}")
        code = 1
    except Exception:  # noqa: BLE001  想定外のエラー: 詳細をログに残す
        LOG.say("[エラー] 想定外のエラーが起きました。ログファイルの中身を貼り付けてください。")
        LOG.detail(traceback.format_exc())
        print(traceback.format_exc())
        code = 2
    finally:
        LOG.detail()
        LOG.detail("=" * 64)
        LOG.detail(f"結果: {'成功' if code == 0 else '失敗'}  終了コード={code}  所要時間={LOG.elapsed():.2f}秒")
        LOG.detail("=" * 64)
        if LOG.path:
            print(f"\nログ: {rel(LOG.path)}")
        LOG.close()
    sys.exit(code)


if __name__ == "__main__":
    main()
