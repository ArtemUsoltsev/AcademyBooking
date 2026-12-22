"""Збирає презентацію: deck.src.html -> index.html (картинки поруч) і один файл з усім вшитим.
Запуск з кореня репо: python docs/presentation/build.py"""
import base64, re, pathlib
here = pathlib.Path(__file__).parent
root = here.parent.parent
src = (here / 'deck.src.html').read_text(encoding='utf-8')
icons = (root / 'design' / 'icons.svg').read_text(encoding='utf-8')
icons = re.sub(r'<!--.*?-->', '', icons, flags=re.S)
qr = (here / 'img' / 'qr-stand.svg').read_text(encoding='utf-8')
html = src.replace('<!--ICONS-->', icons).replace('<!--QR-->', qr)
(here / 'index.html').write_text(html, encoding='utf-8')

MIME = {'.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml'}
def inline(m):
    path = here / m.group(2)
    return m.group(1) + 'data:' + MIME[path.suffix] + ';base64,' + base64.b64encode(path.read_bytes()).decode() + m.group(3)
single = re.sub(r'''((?:src=|url\()["'])((?:img|fonts)/[^"']+)(["'])''', inline, html)
single = single.replace("var logo='img/dtek-academy-logo.png'", "var logo=document.querySelector('.s-title img.logo').src")
(here / 'academybooking-dlia-dyrektoriv.html').write_text(single, encoding='utf-8')
print('index.html', len(html), '| single file', len(single))
