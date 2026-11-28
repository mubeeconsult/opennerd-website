#!/usr/bin/env python3
"""Quality audit for the finished site in dist/.   Run after building:  python3 tools/check.py
Exit code 1 if any FAIL. WARN items need your attention but do not block."""
import glob, json, os, re, sys
from pathlib import Path
from urllib.parse import urlparse
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent; DIST = ROOT / 'dist'
C = json.load(open(ROOT / 'site.config.json'))
os.chdir(DIST)
FAIL, WARN = [], []
fail = lambda m: FAIL.append(m); warn = lambda m: WARN.append(m)
pages = {f: BeautifulSoup(open(f, encoding='utf8').read(), 'html.parser') for f in sorted(glob.glob('*.html'))}
if not pages: sys.exit('No pages in dist/. Run: python3 tools/seo.py')
ids = {f: [e['id'] for e in s.find_all(id=True)] for f, s in pages.items()}
RE_EXT = re.compile(r'^(https?:|mailto:|tel:|data:|sms:)')
SKIP_PAGES_FOR_INDEX = {'404.html', 'apply.html'}

# ---- 1. files, anchors, ids ----
for f, s in pages.items():
    refs = []
    for t in s.find_all(['a', 'link', 'script', 'img', 'source']):
        for k in ('href', 'src'):
            if t.get(k): refs.append(t[k])
        for k in ('srcset', 'imagesrcset'):
            refs += [p.strip().split(' ')[0] for p in (t.get(k) or '').split(',') if p.strip()]
    for u in refs:
        if RE_EXT.match(u) or u == '#': continue
        base, _, frag = u.partition('#'); base = base.split('?')[0]
        if base and not os.path.exists(base): fail(f'{f}: missing file {u}')
        tgt = base or f
        if frag and tgt in ids and frag not in ids[tgt]: fail(f'{f}: dead anchor {u}')
    dup = {i for i in ids[f] if ids[f].count(i) > 1}
    if dup: fail(f'{f}: duplicate ids {sorted(dup)}')
    for t in s.find_all(attrs={'aria-controls': True}):
        if t['aria-controls'] not in ids[f]: fail(f'{f}: aria-controls points to missing id {t["aria-controls"]}')
    for l in s.find_all('label', attrs={'for': True}):
        if l['for'] not in ids[f]: fail(f'{f}: <label for={l["for"]}> has no matching field')
    for a in s.find_all('a'):
        if not (a.get_text(strip=True) or a.get('aria-label') or a.find('img', alt=True)): fail(f'{f}: link with no accessible name: {str(a)[:80]}')
        if a.get('target') == '_blank' and 'noopener' not in (a.get('rel') or []): fail(f'{f}: target=_blank without rel=noopener: {a.get("href")}')
    for i in s.find_all('img'):
        if i.get('alt') is None or not (i.get('width') and i.get('height')): fail(f'{f}: <img> missing alt or width/height: {i.get("src")}')
    hs = [int(h.name[1]) for h in s.find_all(re.compile('^h[1-6]$'))]
    if hs.count(1) != 1: fail(f'{f}: {hs.count(1)} <h1> (needs exactly 1)')
    for a, b in zip(hs, hs[1:]):
        if b - a > 1: fail(f'{f}: heading level jumps h{a} -> h{b}')
    txt = ' '.join(BeautifulSoup(str(s), 'html.parser').stripped_strings)
    for bad in [r'\{[a-z_]+\}', r'\bundefined\b', r'\bNone\b', r'TODO', r'Lorem', r'Request a call', r'6 weeks', r'Hire a Grad\b(?!uate)']:
        if re.search(bad, txt): fail(f'{f}: leftover text matching /{bad}/')

# ---- 2. SEO ----
titles, descs = {}, {}
rb_txt = Path('robots.txt').read_text() if Path('robots.txt').exists() else ''
site_blocked = re.search(r'^Disallow:\s*/\s*$', rb_txt, re.M) is not None
for f, s in pages.items():
    ti = (s.title.string or '').strip(); d = (s.find('meta', attrs={'name': 'description'}) or {}).get('content', '')
    rob = (s.find('meta', attrs={'name': 'robots'}) or {}).get('content', '')
    if not ti or len(ti) > 62: fail(f'{f}: title length {len(ti)} (want 1-62)')
    if f not in SKIP_PAGES_FOR_INDEX and not 70 <= len(d) <= 160: fail(f'{f}: description length {len(d)} (want 70-160)')
    if not s.find('link', rel='canonical'): fail(f'{f}: no canonical')
    titles.setdefault(ti, []).append(f); descs.setdefault(d, []).append(f)
    if site_blocked and 'noindex' not in rob: fail(f'{f}: robots.txt blocks the site but the page is not noindex')
    if f in SKIP_PAGES_FOR_INDEX and 'noindex' not in rob: fail(f'{f}: should be noindex')
    for x in s.find_all('script', type='application/ld+json'):
        try:
            for n in json.loads(x.string)['@graph']:
                if n['@type'] == 'Course' and not all(k in n for k in ('name', 'description', 'provider')): fail(f'{f}: Course schema missing fields')
        except Exception as e: fail(f'{f}: invalid JSON-LD ({e})')
for k, v in {**titles, **descs}.items():
    if k and len(v) > 1 and not set(v) <= SKIP_PAGES_FOR_INDEX: fail(f'duplicate title/description on {v}: {k[:60]}')
if Path('sitemap.xml').exists():
    locs = re.findall(r'<loc>([^<]*)</loc>', Path('sitemap.xml').read_text())
    listed = {urlparse(u).path.strip('/') or 'index.html' for u in locs}
    for p in listed:
        if not Path(p).exists(): fail(f'sitemap lists a page that does not exist: {p}')
    for f in pages:
        if f not in SKIP_PAGES_FOR_INDEX and f not in listed: fail(f'sitemap is missing {f}')
        if f in SKIP_PAGES_FOR_INDEX and f in listed: fail(f'sitemap lists non-indexable {f}')
else: fail('sitemap.xml missing')

# ---- 3. contact details and outside links must match site.config.json ----
phones = {C['phone']} | ({C['phone2']} if C.get('phone2') else set())
allowed_hosts = {urlparse(C.get('registerUrl', '')).netloc, 'wa.me'} | {urlparse(u).netloc for u in (C.get('social') or {}).values() if u}
for f, s in pages.items():
    for a in s.find_all('a', href=True):
        h = a['href']
        if h.startswith('tel:') and h[4:] not in phones: fail(f'{f}: tel link {h} is not in site.config.json')
        if h.startswith('mailto:') and h[7:].split('?')[0] != C['email']: fail(f'{f}: mailto {h} is not the configured email')
        if 'wa.me/' in h and f'wa.me/{C["whatsapp"]}' not in h: fail(f'{f}: WhatsApp link uses a different number: {h[:50]}')
        if h.startswith('http') and urlparse(h).netloc not in allowed_hosts: fail(f'{f}: outside link not in the config: {h}')
    if C.get('registerUrl'):
        for a in s.find_all('a'):
            if a.get_text(strip=True) != 'Register for a course': continue
            ok = a.get('href', '').split('?')[0] == 'apply.html' if C['registerUrl'] == 'apply.html' else a.get('href') == C['registerUrl']
            if not ok: fail(f'{f}: a "Register for a course" button does not go to registerUrl')
unset = sorted(k for k, v in (C.get('social') or {}).items() if not v)
if unset: warn('social links not set in site.config.json (logos link to "#"): ' + ', '.join(unset))
if not C.get('registerUrl'): warn('registerUrl is empty')
if not C.get('submitUrl'): fail('submitUrl is empty: the apply form has nowhere to send enquiries (see backend/server/SETUP.md)')

# ---- 4. leftovers from the reference company (warning in pre-launch) ----
MARK = ['Jermaine', 'Eton College', 'Moonshot', 'Korkor', 'Gerald', 'Ofoe', 'Mubarak', 'Parsnip', 'tally.so']
for f, s in pages.items():
    html = str(s)
    hit = [m for m in MARK if m.lower() in html.lower()]
    if hit: warn(f'{f}: reference-company content still present: {", ".join(hit)}')

# ---- 4b. behaviours that must not silently regress ----
for f, s in pages.items():
    for a in s.find_all('a', href=re.compile('^tel:')):
        if ' / ' in a.get_text() : fail(f'{f}: one tel: link covers two numbers (only the first would dial)')
    if s.select_one('footer:not(.apply-foot)'):
        names = [a.get_text(strip=True) for a in s.select('footer a')]
        miss = [n for n in ('LinkedIn', 'Instagram', 'Facebook', 'X', 'YouTube', 'TikTok') if n not in names]
        if miss: fail(f'{f}: footer is missing social links: {miss}')
js = ' '.join(Path(p).read_text() for p in glob.glob('apply.*.js'))
if js and 'wa.me' in js: fail('apply form still contains a WhatsApp fallback: enquiries must go to the backend only')
if Path('assets/og-image.jpg').exists():
    from PIL import Image
    if Image.open('assets/og-image.jpg').size != (1200, 630): fail('og-image.jpg must be 1200x630')
else: fail('assets/og-image.jpg is missing')
if any('.yt{' in Path(p).read_text() for p in glob.glob('styles.*.css')): warn('unused YouTube styles are still in the CSS')

# ---- 5. weight budget ----
for f in pages:
    html = os.path.getsize(f); first = html + sum(os.path.getsize(p) for p in glob.glob('styles.*.css') + glob.glob('main.*.js'))
    if first > 150_000: warn(f'{f}: HTML+CSS+JS is {first // 1024} KB (budget 150 KB)')
for p in glob.glob('assets/*'):
    if p.endswith(('.webp', '.jpg', '.png')) and os.path.getsize(p) > 250_000: warn(f'{p}: image is {os.path.getsize(p) // 1024} KB')

print(f'Checked {len(pages)} pages.')
# ---- 5. search + AI-engine readiness ----
for f in sorted(glob.glob(str(ROOT / 'dist' / '*.html'))):
    name = os.path.basename(f); s = BeautifulSoup(open(f, encoding='utf-8').read(), 'html.parser')
    robots = (s.find('meta', attrs={'name': 'robots'}) or {}).get('content', '')
    indexable = robots.startswith('index')
    x = s.find('script', type='application/ld+json')
    if name not in SKIP_PAGES_FOR_INDEX or x:
        try: graph = json.loads(x.string)['@graph']
        except Exception: fail(f'{name}: structured data (JSON-LD) is missing or not valid JSON'); continue
        ids = {n['@id'] for n in graph if '@id' in n}
        for ref in re.findall(r'"@id": "([^"]+)"', json.dumps(graph)):
            if ref not in ids and not ref.endswith('#course'): fail(f'{name}: structured data points to {ref}, which is not defined on the page')
        page = next((n for n in graph if n['@type'] == 'WebPage'), None)
        if not page or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(page.get('dateModified', ''))): fail(f'{name}: WebPage schema has no valid dateModified')
        faq = next((n for n in graph if n['@type'] == 'FAQPage'), None)
        visible = len(s.select('.faq-wrap details'))
        if faq and len(faq['mainEntity']) != visible: fail(f'{name}: FAQ schema has {len(faq["mainEntity"])} questions but the page shows {visible}')
        if name.endswith('.html') and name not in ('index.html', 'hire.html', 'apply.html', '404.html') and not faq: warn(f'{name}: no FAQ section (course pages answer more AI-search questions with one)')
    if indexable and not s.find('link', attrs={'hreflang': 'en-GH'}): fail(f'{name}: indexable page has no hreflang')
for need in ('llms.txt', 'llms-full.txt', 'sitemap.xml', 'robots.txt'):
    if not (ROOT / 'dist' / need).exists(): fail(f'dist/{need} is missing (run tools/seo.py)')
hd = (ROOT / 'dist' / '_headers').read_text() if (ROOT / 'dist' / '_headers').exists() else ''
if 'Content-Security-Policy' not in hd: fail('dist/_headers has no Content-Security-Policy (run tools/seo.py)')
if C.get('launch') and 'Strict-Transport-Security' not in hd: fail('dist/_headers has no Strict-Transport-Security at launch')
if C.get('launch'):
    rb = (ROOT / 'dist' / 'robots.txt').read_text()
    if 'Sitemap:' not in rb: fail('robots.txt has no Sitemap line')
    if 'OAI-SearchBot' not in rb: fail('robots.txt does not mention the AI search crawlers')

for m in FAIL: print('  FAIL', m)
for m in WARN: print('  WARN', m)
print(f'\n{len(FAIL)} FAIL, {len(WARN)} WARN' + ('' if not FAIL else '   <- fix the FAIL items'))
sys.exit(1 if FAIL else 0)
