#!/usr/bin/env bash
# 配布用の ZIP を作る: plugin/wp-evo-manager/ → dist/wp-evo-manager.zip（最上位のフォルダーは wp-evo-manager/）
# 管理画面の「プラグインのアップロード」でそのまま導入できる形。リリースのワークフロー（.github/workflows/release.yml）と CI でも使う。
#   ./bin/zip.sh            （npm run zip でも同じ）
# ビルド済みの assets/build/app.js をそのまま入れるので、先に npm run build を済ませておくこと。
set -euo pipefail

cd "$(dirname "$0")/.."
SRC=plugin
NAME=wp-evo-manager
OUT=dist/$NAME.zip

[ -f "$SRC/$NAME/$NAME.php" ] || { echo "見つかりません: $SRC/$NAME/$NAME.php" >&2; exit 1; }
[ -f "$SRC/$NAME/assets/build/app.js" ] || { echo "ビルド済みの app.js がありません。npm run build を実行してください" >&2; exit 1; }

mkdir -p dist
rm -f "$OUT"

# 入れないもの: OS・エディタの一時ファイル、ソースマップ
python3 - "$SRC" "$NAME" "$OUT" <<'PY'
import os
import sys
import zipfile
from fnmatch import fnmatch

src, name, out = sys.argv[1:4]
EXCLUDE = ['.DS_Store', 'Thumbs.db', '*.map', '*~', '*.swp', '.gitkeep']
count = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    base = os.path.join(src, name)
    for root, dirs, files in os.walk(base):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.'))
        for f in sorted(files):
            if any(fnmatch(f, p) for p in EXCLUDE):
                continue
            path = os.path.join(root, f)
            z.write(path, os.path.relpath(path, src))
            count += 1
print(f'{out}: {count} files, {os.path.getsize(out) // 1024} KB')
PY

# 必須のファイルが入っていることを確かめる
python3 - "$OUT" "$NAME" <<'PY'
import sys
import zipfile

out, name = sys.argv[1:3]
names = zipfile.ZipFile(out).namelist()
required = [f'{name}/{name}.php', f'{name}/readme.txt', f'{name}/assets/build/app.js']
missing = [r for r in required if r not in names]
if not any(n.startswith(f'{name}/languages/') and n.endswith('.mo') for n in names):
    missing.append(f'{name}/languages/*.mo')
if any(not n.startswith(f'{name}/') for n in names):
    missing.append(f'(最上位が {name}/ でないファイルがある)')
if missing:
    sys.exit('ZIP に足りないものがあります: ' + ', '.join(missing))
print('ZIP の中身 OK')
PY
