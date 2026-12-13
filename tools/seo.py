#!/usr/bin/env python3
"""Reads src/ + site.config.json and writes the optimised site to dist/.
Run from anywhere:  python3 tools/seo.py
Does: responsive WebP images, per-page <head> (title/description/canonical/OG/robots), JSON-LD schema,
3 course landing pages + 404, sitemap/robots/manifest/_headers, minified + hashed CSS/JS, mobile CTA bar."""
import os, json, re, sys, hashlib, base64, shutil, datetime, urllib.parse
from copy import copy
from pathlib import Path
from bs4 import BeautifulSoup
from bs4.dammit import EntitySubstitution
from bs4.formatter import HTMLFormatter
from PIL import Image
try:
    import rcssmin, rjsmin
except ImportError:          # fallback so the build still runs without the optional minifiers (output is just a little larger)
    class rcssmin:
        @staticmethod
        def cssmin(s): s = re.sub(r'/\*.*?\*/', '', s, flags=re.S); s = re.sub(r'\s+', ' ', s); return re.sub(r'\s*([{};:,>])\s*', r'\1', s).replace(';}', '}')
    class rjsmin:
        @staticmethod
        def jsmin(s): return s
sys.path.insert(0, str(Path(__file__).resolve().parent))
import course_pages

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'src'                                   # everything you edit
PAGES_DIR, CSSD, JSD, ORIG, FONTS = SRC / 'pages', SRC / 'css', SRC / 'js', SRC / 'images', SRC / 'fonts'
OUT = ROOT / 'dist'                                  # the finished site: deploy this folder
ASSETS = OUT / 'assets'
C = json.load(open(ROOT / 'site.config.json', encoding='utf-8'))
def _validate(C):
    """Fail early, with a clear message, instead of shipping a broken phone link or a wrong URL."""
    errs = []; chk = lambda ok, msg: None if ok else errs.append(msg)
    chk(re.fullmatch(r'\+\d{8,15}', C.get('phone', '')), 'phone must look like +233244152039')
    if C.get('phone2'): chk(re.fullmatch(r'\+\d{8,15}', C['phone2']), 'phone2 must look like +233240856309')
    chk(re.fullmatch(r'\d{8,15}', C.get('whatsapp', '')), 'whatsapp must be digits only, with the country code, e.g. 233244152039')
    chk(re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', C.get('email', '')), 'email is not a valid address')
    chk(str(C.get('url', '')).startswith('https://'), 'url must start with https://')
    n = len([x for x in (C.get('phone'), C.get('phone2')) if x]); chk(len(C.get('phoneDisplay', '').split(' / ')) == n, f'phoneDisplay must show {n} number(s) separated by " / "')
    if C.get('registerUrl'): chk(C['registerUrl'] == 'apply.html' or C['registerUrl'].startswith('https://'), 'registerUrl must be "apply.html" (the built-in form) or start with https://')
    if C.get('submitUrl'): chk(C['submitUrl'].startswith(('https://', '/')), 'submitUrl must be a path on this site such as /api/enquiries (backend/server) or start with https:// (the full address of the server, if it is hosted separately)')
    for k, v in (C.get('social') or {}).items():
        if v: chk(v.startswith('https://'), f'social.{k} must start with https://')
    if errs: sys.exit('Fix site.config.json:\n' + '\n'.join('  - ' + e for e in errs))
_validate(C)
TODAY = datetime.date.today().isoformat()
CT = C.get('content') or {}                      # facts only the school can supply (fees, dates, team, policies); empty = not shown
PCT = CT.get('scholarshipPercent', 80)
course_pages.CFG = C
URL, NAME, BRAND = C['url'].rstrip('/'), C['name'], C['brand']
REGISTER = C.get('registerUrl')            # where every "Apply now" / "Join the waitlist" button goes: "apply.html" (built-in form) or an external https:// page
REGISTER_INTERNAL = REGISTER == 'apply.html'
LAUNCH = C['launch']
if LAUNCH and C.get('stillTemplate', True):
    sys.exit('STOP: launch is true but stillTemplate is still true. Replace every value in site.config.json and the page copy in src/ '
             'with your own business details first, then set "stillTemplate": false.')
if LAUNCH and 'example.com' in URL:
    sys.exit('STOP: set "url" in site.config.json to your real domain before launching.')

SOCIAL_KEYS = [('linkedin', 'LinkedIn'), ('instagram', 'Instagram'), ('facebook', 'Facebook'), ('x', 'X'), ('youtube', 'YouTube'), ('tiktok', 'TikTok')]
SOCIAL = {k: ((C.get('social') or {}).get(k) or '').strip() for k, _ in SOCIAL_KEYS}
_I = lambda body: f'<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{body}</svg>'
SOCIAL_ICON = {
    'linkedin': _I('<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect width="4" height="12" x="2" y="9"/><circle cx="4" cy="4" r="2"/>'),
    'instagram': _I('<rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/>'),
    'facebook': _I('<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>'),
    'x': _I('<path d="M4 4l16 16M20 4L4 20"/>'),
    'youtube': _I('<path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17"/><path d="m10 15 5-3-5-3z"/>'),
    'tiktok': _I('<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.4 2.4 2.1 4 4.5 4.2"/>')}
# Reference-company people, handles and contact details. The build refuses to go live while any remain.
MARKERS = ['Jermaine', 'Korkor', 'Ofoe', 'Gerald', 'Mubarak', 'Eton College', 'Moonshot', 'Parsnip']

esc = lambda s: s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
SLUGS = ['software-engineering', 'digital-marketing', 'kids']
KEYS = {'software engineering': 0, 'digital marketing': 1, 'coding - kids': 2}
PROG_LABEL = {}  # slug -> option text, written into apply.js

# ---- search copy (edit freely) ----
SEO = {
  'index': dict(title=f'{BRAND} | Online Coding & Digital Marketing Courses in Ghana',
                desc=f'Beginner-friendly software engineering and digital marketing programmes taught live online, with {PCT}% of tuition covered. Apply now.'),
  'hire': dict(title=f'Hire Trained Software Developers in Ghana | {BRAND}',
               desc='Hire trained developers and digital marketers at no cost to you. Tell us the role and we will shortlist matched graduates, or attend Demo Day.'),
  'about': dict(title=f'About {BRAND} | Live Online Tech Training', desc='Who runs OpenNerd, what we teach, how live weekend classes work, and how to contact our admissions team.'),
  'privacy': dict(title=f'Privacy policy | {BRAND}', desc='What personal information OpenNerd collects through its website and application form, why we collect it, and how to contact us about it.'),
  'apply': dict(title=f'Apply | {BRAND}', desc='Tell us how to reach you and we will follow up about your programme.'),
  'software-engineering': dict(h1='Online Full Stack Developer Course in Ghana', title=f'Online Full Stack Developer Course in Ghana | {BRAND}',
      desc='Intensive full-stack developer bootcamp: HTML, CSS, JavaScript, React, Node, Express and PostgreSQL, ending in a deployed capstone. ' + f'{PCT}% fees covered.'),
  'digital-marketing': dict(h1='Digital Marketing & Creative Bootcamp in Ghana', title=f'Digital Marketing Bootcamp in Ghana | {BRAND}',
      desc='Go from zero to a live ad campaign. Learn graphic design, video editing and Meta and TikTok ads in an intensive online sprint. ' + f'{PCT}% fees covered.'),
  'kids': dict(h1='Online Coding for Kids in Ghana (Ages 8–14)', title=f'Online Coding Classes for Kids in Ghana | {BRAND}',
      desc='Project-based online coding, AI and leadership classes for kids aged 8–14 in Ghana, held on Saturdays. Join the waitlist.'),
  '404': dict(title=f'Page not found | {BRAND}', desc='This page could not be found.'),
}

# ---- structured-data facts (keep in step with the page copy) ----
KNOWS_ABOUT = ['Software engineering', 'Full-stack web development', 'Digital marketing', 'Graphic design and video editing', 'Coding for kids', 'Online tech education in Ghana']
COURSE_LD = {   # extra Course fields per page: workload as an ISO 8601 duration, level, what is taught, who it is for
  'software-engineering': dict(workload=None, level='Beginner', audience='Complete beginners and aspiring web developers',
      teaches=['HTML and CSS', 'JavaScript', 'React', 'Node.js and Express', 'PostgreSQL', 'Git and GitHub', 'Authentication and automated testing']),
  'digital-marketing': dict(workload=None, level='Beginner', audience='Beginners, freelancers, small business owners and founders',
      teaches=['Graphic design', 'Short-form video editing', 'Ad copywriting', 'Meta (Instagram and Facebook) advertising', 'TikTok advertising', 'Campaign analytics']),
  'kids': dict(workload=None, level='Beginner', audience=dict(min=8, max=14),
      teaches=['Coding', 'Artificial intelligence basics', 'Creative design', 'Presenting and leadership']),
}
# AI search / answer engines (they quote and link your pages) vs. bots that collect training data. Set "aiTraining": "block" in site.config.json to opt out of the second group.
AI_SEARCH_BOTS = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Applebot', 'DuckAssistBot', 'MistralAI-User', 'Amazonbot']
AI_TRAIN_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Meta-ExternalAgent', 'cohere-ai']

# ---- last-modified dates: a page only gets a new date when its content really changed (used by sitemap.xml and the page schema) ----
STATE = ROOT / 'tools' / '.lastmod.json'
_old = json.loads(STATE.read_text(encoding='utf-8')) if STATE.exists() else {}
MOD, _new = {}, {}
def lastmod(file, sig):
    o = _old.get(file, {}); d = o['date'] if o.get('sig') == sig else TODAY
    _new[file] = dict(sig=sig, date=d); MOD[file] = d; return d

# ---------- images ----------
IMG = {}
OUT.mkdir(exist_ok=True); ASSETS.mkdir(parents=True, exist_ok=True)
for old in OUT.glob('*.html'): old.unlink()          # clean build: no stale pages
for old in list(ASSETS.glob('*.woff2')) + list(ASSETS.glob('*.woff')): old.unlink()        # drop fonts that are no longer used
for f in list(FONTS.glob('*.woff2')) + list(FONTS.glob('*.woff')): shutil.copy(f, ASSETS / f.name)
for old in ASSETS.glob('*.webp'): old.unlink()

def make_set(path, stem, widths=(480, 800, 1200)):
    im = Image.open(path).convert('RGB'); W, H = im.size
    ws = sorted({min(w, W) for w in widths}); info = {'srcset': [], 'sizes_px': {}}
    for w in ws:
        h = round(H * w / W); im.resize((w, h), Image.LANCZOS).save(ASSETS / f'{stem}-{w}.webp', 'WEBP', quality=76, method=6)
        info['srcset'].append(f'assets/{stem}-{w}.webp {w}w'); info['sizes_px'][w] = h
    mid = 800 if 800 in ws else ws[-1]
    info.update(src=f'assets/{stem}-{mid}.webp', w=mid, h=info['sizes_px'][mid]); return info

for f in (ORIG / 'people').glob('*.jpg'): IMG[f'assets/people/{f.name}'] = make_set(f, f.stem.lower())
for f in (ORIG / 'courses').glob('*.jpg'): IMG[f'assets/courses/{f.name}'] = make_set(f, 'c-' + f.stem)
logo = Image.open(ORIG / 'logo-source.png').convert('RGBA'); lh = 96; lw = round(logo.width * lh / logo.height)
logo.resize((lw, lh), Image.LANCZOS).save(ASSETS / 'logo.webp', 'WEBP', quality=90, method=6)
IMG['assets/logo.png'] = dict(src='assets/logo.webp', w=lw, h=lh)
# icons = the emblem ONLY (no "OpenNerd" lettering), cropped tight so it fills the browser tab
# emblem = everything left of the first wide transparent gap (the lettering follows it; letters are closer together than that gap)
alpha = logo.getchannel('A').point(lambda v: 255 if v > 20 else 0); cols = [alpha.crop((x, 0, x + 1, logo.height)).getbbox() is not None for x in range(logo.width)]
x = next(i for i, c in enumerate(cols) if c); gap = 0
while x < logo.width and gap < max(8, int(logo.height * 0.07)): gap = 0 if cols[x] else gap + 1; x += 1
emb = logo.crop((0, 0, x - gap, logo.height)); emb = emb.crop(emb.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox())
side = max(emb.size); sq = Image.new('RGBA', (side, side), (0, 0, 0, 0)); sq.paste(emb, ((side - emb.width) // 2, (side - emb.height) // 2), emb); emb = sq
def icon(size, pad_pct, bg=None):
    pad = int(side * pad_pct); canvas = Image.new('RGBA', (side + 2 * pad,) * 2, bg or (0, 0, 0, 0)); canvas.alpha_composite(emb, (pad, pad))
    return canvas.resize((size, size), Image.LANCZOS)
icon(32, .02).save(ASSETS / 'favicon-32.png', optimize=True)                                   # browser tab: transparent, fills the square
for size, name in [(180, 'apple-touch-icon'), (192, 'icon-192'), (512, 'icon-512')]:           # home-screen icons: white tile, small margin
    icon(size, .12, (255, 255, 255, 255)).convert('RGB').save(ASSETS / f'{name}.png', optimize=True)
icon(64, .02).save(OUT / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
if (ORIG / 'og-image.jpg').exists(): shutil.copy(ORIG / 'og-image.jpg', ASSETS / 'og-image.jpg')   # branded sharing image (src/images/og-image.jpg)
else:
    g = Image.open(ORIG / 'people' / 'hire-event.jpg').convert('RGB'); g = g.resize((1200, round(g.height * 1200 / g.width)), Image.LANCZOS)
    top = (g.height - 630) // 2; g.crop((0, top, 1200, top + 630)).save(ASSETS / 'og-image.jpg', quality=82, optimize=True, progressive=True)

# ---------- CSS / JS (minified, content-hashed so they can be cached forever) ----------
def emit(prefix, ext, text):
    h = hashlib.sha1(text.encode()).hexdigest()[:8]
    for old in OUT.glob(f'{prefix}.*.{ext}'): old.unlink()
    (OUT / f'{prefix}.{h}.{ext}').write_text(text, encoding='utf-8'); return f'{prefix}.{h}.{ext}'

CSS = emit('styles', 'css', rcssmin.cssmin((CSSD / 'styles.css').read_text(encoding='utf-8') + (CSSD / 'seo.css').read_text(encoding='utf-8') + (CSSD / 'course-pages.css').read_text(encoding='utf-8') + (CSSD / 'brand.css').read_text(encoding='utf-8') + (CSSD / 'polish.css').read_text(encoding='utf-8')))
MAINJS = emit('main', 'js', rjsmin.jsmin((JSD / 'main.js').read_text(encoding='utf-8') + (JSD / 'seo.js').read_text(encoding='utf-8')))

# ---------- load source pages ----------
REPL = [('wa.me/233244152039', 'wa.me/' + C['whatsapp']), ('+233 244 152 039', C['phoneDisplay']), ('+233244152039', C['phone']),
        ('16a Parsnip Street, East Legon, Accra, near the A&amp;C Mall', esc(C['addressDisplay'])),
        ('16a Parsnip Street, East Legon, Accra (near A&amp;C Mall)', esc(C['addressDisplay']))]
def _start():
    co = CT.get('cohorts') or {}
    return next((co[k]['start'] for k in ('software-engineering', 'digital-marketing') if (co.get(k) or {}).get('start')), '')
def _orient():
    o = CT.get('orientation') or {}
    return (o.get('date') or '') + (f" at {o['time']}" if o.get('date') and o.get('time') else '')
def _ext(url):   # an outside link written by the school: must be https
    return esc(url) if str(url).startswith('https://') else ''
def _fee_details():
    out = ''
    for slug, title in (('software-engineering', 'Software Engineering'), ('digital-marketing', 'Digital Marketing & Creative')):
        f = (CT.get('fees') or {}).get(slug) or {}
        if not f.get('youPay'): continue
        m = course_pages._money
        rows = [('Fee', course_pages.price(slug)), ('Scholarship', f'{PCT}% of tuition covered')]
        if f.get('fullTuition'): rows.insert(0, ('Full tuition', m(f['fullTuition'])))
        if f.get('deposit') and f.get('monthly') and f.get('months'): rows.append(('Payment plan', f"{m(f['deposit'])} to start, then {m(f['monthly'])} a month for {f['months']} months"))
        if f.get('includes'): rows.append(('Included', f['includes']))
        out += f'<div class="fee-detail"><b>{esc(title)}</b><dl>' + ''.join(f'<dt>{esc(a)}</dt><dd>{esc(b)}</dd>' for a, b in rows) + '</dl></div>'
    return out or ('<p class="fee-detail">Exact amounts for each programme, and the payment-plan breakdown, are confirmed by our admissions team. '
                   'Ask on WhatsApp or by email and we will send them.</p>')
def _policies():
    items = course_pages.policy_items()
    return '<ul class="policy-list">' + ''.join(f'<li>{course_pages.fmt(i)}</li>' for i in items) + '</ul>' if items else ''
def _orientation():
    o = CT.get('orientation') or {}; when = _orient()
    if when:
        link = _ext(o.get('joinLink')) or 'apply.html'; ext = link.startswith('https://')
        return (f'<div class="orient-box"><p><b>{esc(when)}</b>. Meet the team, see how a live class works and ask your questions.</p>'
                f'<a class="btn btn-primary" href="{link}"' + (' rel="noopener noreferrer"' if ext else '') + '>Join the orientation</a></div>')
    return ('<div class="orient-box"><p>Orientation dates are not set yet. Tell us you are interested and we will message you the date, time and joining link.</p>'
            '<a class="btn btn-primary" href="apply.html">Get notified</a></div>')
def _demo_day():
    d = (CT.get('demoDay') or {}).get('date')
    if d: return f'<p><b>{esc(d)}</b>. Employers can <a href="mailto:{C["email"]}">email us</a> to attend and meet a graduating cohort.</p>'
    return f'<p>The next Demo Day date will be announced here. <a href="mailto:{C["email"]}">Email us</a> and we will tell you as soon as it is set.</p>'
def _stories(section):
    st = CT.get('stories') or []
    if not st: return ''
    cards = ''.join('<article class="person-card"><h3>' + esc(s.get('name', '')) + '</h3><div class="role">' + esc(s.get('programme', '')) + '</div><p>' + esc(s.get('text', '')) + '</p>'
                    + (f'<p><a href="{_ext(s["link"])}" rel="noopener noreferrer">See their project</a></p>' if _ext(s.get('link')) else '') + '</article>' for s in st)
    body = '<div class="section-head"><span class="kicker">Graduate stories</span><h2>What graduates built</h2></div><div class="people-grid">' + cards + '</div>'
    return f'<section style="background:var(--alt)"><div class="wrap">{body}</div></section>' if section else body
def _team():
    tm = CT.get('team') or []
    if not tm: return ''
    cards = ''.join('<article class="person-card"><h3>' + esc(p.get('name', '')) + '</h3><div class="role">' + esc(p.get('role', '')) + '</div><p>' + esc(p.get('bio', '')) + '</p></article>' for p in tm)
    return f'<section style="background:var(--alt)"><div class="wrap"><div class="section-head"><span class="kicker">Our team</span><h2>Who runs and teaches at OpenNerd</h2></div><div class="people-grid">{cards}</div></div></section>'
def _partners():
    ps = (CT.get('about') or {}).get('partners') or []
    if not ps: return ''
    return '<section><div class="wrap"><div class="section-head"><span class="kicker">Partners</span><h2>Who we work with</h2></div><ul class="cp-list">' + ''.join(f'<li><span>{esc(p)}</span></li>' for p in ps) + '</ul></div></section>'
def _about_facts():
    a = CT.get('about') or {}; rows = []
    if a.get('startedYear'): rows.append(('Started', a['startedYear']))
    if a.get('registration'): rows.append(('Registration', a['registration']))
    rows.append(('Where we teach', (a.get('location') or C.get('addressDisplay') or '') or 'Live online. Students join from Ghana, Nigeria, Cameroon, Liberia, Gambia and beyond.'))
    rows.append(('Admissions', [C['email']] + [x.strip() for x in C['phoneDisplay'].split('/')]))
    cell = lambda v: '<br>'.join(f'<span style="white-space:nowrap">{esc(x)}</span>' for x in v) if isinstance(v, list) else esc(v)
    return '<dl>' + ''.join(f'<div><dt>{esc(k)}</dt><dd>{cell(v)}</dd></div>' for k, v in rows) + '</dl>'
def _banner():
    s = _start()
    return ((f'Next cohort starts {s}.', 'Apply now') if s else ('Cohort dates to be announced.', 'Get notified'))
def _hero_note():
    if _orient(): return f'Next orientation: {esc(_orient())}. <a href="#orientation">Join an orientation</a>'
    if _start(): return f'Next cohort starts {esc(_start())}. <a href="apply.html">Apply now</a>'
    return 'Dates are being finalised. <a href="apply.html">Get notified when they are announced</a>.'
def tok(s):
    s = s.replace('[[PCT]]', str(PCT)).replace('[[BANNER_TEXT]]', _banner()[0]).replace('[[BANNER_APPLY]]', _banner()[1]).replace('[[HERO_NOTE]]', _hero_note())
    s = re.sub(r'\[\[FEE:([a-z-]+)\]\]', lambda m: course_pages.price(m.group(1)) or f'{PCT}% fees covered', s)
    s = re.sub(r'\[\[COHORT:([a-z-]+)\]\]', lambda m: esc(course_pages.cohort_text(m.group(1))), s)
    for k, fn in (('FEE_DETAILS', _fee_details), ('POLICIES', _policies), ('ORIENTATION', _orientation), ('DEMO_DAY', _demo_day), ('TEAM', _team), ('PARTNERS', _partners), ('ABOUT_FACTS', _about_facts)):
        s = s.replace(f'[[{k}]]', fn())
    s = s.replace('[[STORIES_SECTION]]', _stories(True)).replace('[[STORIES]]', _stories(False))
    s = s.replace('[[ADMISSIONS_WITHIN]]', f" within {CT['admissionsResponse']}" if CT.get('admissionsResponse') else '')
    s = s.replace('[[ANALYTICS_NOTE]]', 'We also use Google Analytics to count visits and see which pages are used.' if C['analytics']['ga4'] else '')
    return s
def load(name):
    t = (PAGES_DIR / f'{name}.html').read_text(encoding='utf-8')
    for a, b in REPL: t = t.replace(a, b)
    return BeautifulSoup(tok(t), 'html.parser')
index, hire, apply_, about, privacy = load('index'), load('hire'), load('apply'), load('about'), load('privacy')
def split_phones(soup):
    """Two numbers in one link would dial only the first: give each number its own tel: link."""
    nums = [(n, d) for n, d in zip([C['phone'], C.get('phone2')], C['phoneDisplay'].split(' / ')) if n]
    if len(nums) < 2: return
    for a in list(soup.select('a[href^="tel:"]')):
        node = next((t for t in a.find_all(string=True) if nums[0][1] in t and nums[1][1] in t), None)
        if node is None: continue
        frag = BeautifulSoup('<span class="phones">' + '<span class="sep"> / </span>'.join(f'<a href="tel:{n}">{d}</a>' for n, d in nums) + '</span>', 'html.parser')
        for el in list(frag.contents): node.insert_before(el)
        node.extract(); a.name = 'div'; del a['href']
for _s in (index, hire, about, privacy): split_phones(_s)

def slug_of(text):
    t = text.lower()
    for k, i in KEYS.items():
        if k in t: return SLUGS[i]

def retarget(soup):
    for a in soup.find_all('a', href=True):
        if a['href'].endswith('#courses'):
            art = a.find_parent('article'); s = slug_of((art.h3 if art else a).get_text(' '))
            if s: a['href'] = f'{s}.html'
        elif art_apply(a):
            art = a.find_parent('article'); s = slug_of(art.h3.get_text(' ')) if art and art.h3 else None
            if s: a['href'] = f'apply.html?programme={s}'
art_apply = lambda a: a['href'] == 'apply.html' and a.find_parent('article')
for s in (index, hire): retarget(s)

_pol = CT.get('policies') or {}
for _q, _k in (('Do I get a certificate?', 'certificate'), ('What is the refund policy?', 'refund'), ('What is the attendance policy?', 'attendance')):
    if _pol.get(_k):
        _d = BeautifulSoup(f'<details><summary>{esc(_q)}</summary><p>{esc(_pol[_k])}</p></details>', 'html.parser')
        index.select_one('.faq-wrap').append(_d)

# course data from the homepage cards
COURSES = []
for art in index.select('article.course'):
    parts = [p.strip(' ·') for p in art.select_one('.facts-line').get_text(' ', strip=True).split('•')]
    m = re.search(r'GHS\s*([\d,]+)', ' '.join(parts))
    COURSES.append(dict(slug=slug_of(art.h3.get_text(' ')), title=art.h3.get_text(strip=True), desc=art.p.get_text(' ', strip=True),
                        tags=[t.get_text(strip=True) for t in art.select('.tag')], parts=parts, price=m.group(1).replace(',', '') if m else None))
COURSES.sort(key=lambda c: SLUGS.index(c['slug']))      # stable page order regardless of what is on the homepage
for o in apply_.select('#programme option'):
    s = slug_of(o.get_text()) if o.get('value') != '' else None
    if s: PROG_LABEL[s] = o.get('value') or o.get_text(strip=True)

# shared header/footer for generated pages
def shell_part(el):
    el = copy(el)
    for a in el.find_all('a', href=True):
        if a['href'].startswith('#'): a['href'] = 'index.html' + a['href']
    return str(el)
ANN, NAV = shell_part(index.select_one('.announce')), shell_part(index.select_one('nav'))
TOP = ANN + NAV
FOOT = shell_part(index.select_one('footer'))
for _s in (hire, about, privacy):      # one menu, one footer, everywhere
    _s.select_one('.announce').replace_with(BeautifulSoup(ANN, 'html.parser')); _s.select_one('nav').replace_with(BeautifulSoup(NAV, 'html.parser')); _s.select_one('footer').replace_with(BeautifulSoup(FOOT, 'html.parser'))
FAQ = str(index.select_one('.faq-wrap')); CTA = str(index.select_one('.cta-band').find_parent('section'))
FAQ_LD = [{'@type': 'Question', 'name': d.summary.get_text(' ', strip=True),
           'acceptedAnswer': {'@type': 'Answer', 'text': d.p.get_text(' ', strip=True)}} for d in index.select('.faq-wrap details')]
SHELL = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>{}</body></html>'
wa = lambda msg: f'https://wa.me/{C["whatsapp"]}?text={urllib.parse.quote(msg)}'

def course_soup(c):
    main = course_pages.render(c['slug'], dict(C=C, social=SOCIAL))
    return BeautifulSoup(SHELL.format(TOP + main + FOOT), 'html.parser')

def notfound_soup():
    main = '''<main id="main"><header class="chero"><div class="wrap"><span class="kicker">404</span><h1>Page not found</h1>
<p class="lede">We could not find that page. It may have moved or the link may be wrong. Try one of our courses, or tell us what you were looking for.</p>
<div class="hero-ctas"><a class="btn btn-primary" href="index.html#courses">See our courses</a><a class="btn btn-outline" href="index.html">Go to homepage</a><a class="btn btn-outline" href="apply.html">Apply now</a></div></div></header></main>'''
    return BeautifulSoup(SHELL.format(TOP + main + FOOT), 'html.parser')

# ---------- per-page processing ----------
PAGES = [dict(file='about.html', soup=about, key='about', index=True, msg='Hi, I would like to know more about OpenNerd.', crumb='About'),
         dict(file='privacy.html', soup=privacy, key='privacy', index=True, msg='Hi', crumb='Privacy policy'),
         dict(file='index.html', soup=index, key='index', index=True, msg='Hi, I would like to know more about your programmes.'),
         dict(file='hire.html', soup=hire, key='hire', index=True, msg='Hi, I would like to hire developers from your graduates.', crumb='Hire a Graduate'),
         dict(file='apply.html', soup=apply_, key='apply', index=False, msg='Hi, I would like to apply.')]
for c in COURSES:
    PAGES.append(dict(file=f'{c["slug"]}.html', soup=course_soup(c), key=c['slug'], index=True, course=c,
                      msg=f'Hi, I am interested in the {c["title"]}.', crumb=c['title']))
PAGES.append(dict(file='404.html', soup=notfound_soup(), key='404', index=False, msg='Hi'))

def process(p):
    soup, key = p['soup'], p['key']; seo = SEO[key]; body = soup.body; lcp = None
    for t in soup.head.find_all(['title', 'link', 'script']): t.decompose()
    for t in soup.head.find_all('meta', attrs={'name': ['description', 'robots']}): t.decompose()
    for t in body.find_all('script'): t.decompose()
    # course pages: use the keyword-rich H1 from the SEO block (it was defined but never applied)
    if p.get('course') and seo.get('h1') and body.find('h1'):
        _h1 = body.find('h1'); _h1.clear(); _h1.append(seo['h1'])
    # images
    for img in body.find_all('img'):
        info = IMG.get(img.get('src', ''))
        if not info: continue
        img['src'] = info['src']; img['width'] = info['w']; img['height'] = info['h']; img['decoding'] = 'async'
        in_hero = bool(img.find_parent(class_=['hero-img', 'chero', 'cp-hero']))
        if 'srcset' in info:
            img['srcset'] = ', '.join(info['srcset'])
            img['sizes'] = ('(max-width: 920px) 92vw, 560px' if in_hero else '(max-width: 920px) 92vw, 360px' if img.find_parent(class_='story')
                            else '(max-width: 920px) 92vw, 540px')
        if in_hero and not lcp:
            img['fetchpriority'] = 'high'; lcp = img
        elif not img.find_parent('nav') and not img.find_parent(class_='apply-top'): img['loading'] = 'lazy'
    # lazy-render below-the-fold sections on the homepage
    for h in body.select('footer h3, footer h4'): h.name = 'h2'   # footer column titles are top-level headings: valid order on every page
    if key == 'index' and not os.environ.get('NO_DEFER'):
        for s in body.find_all('section')[3:]: s['class'] = s.get('class', []) + ['defer-render']
    # WhatsApp prefilled message
    for a in body.select('a[href*="wa.me/"]'): a['href'] = wa(p['msg'])
    # a11y
    for n in body.find_all('nav'): n['aria-label'] = 'Main'
    main = body.find('main')
    if main: main['id'] = 'main'
    body.insert(0, BeautifulSoup('<a class="skip" href="#main">Skip to main content</a>', 'html.parser'))
    if key != 'apply':
        quick = BeautifulSoup('<aside aria-label="Quick contact"></aside>', 'html.parser').aside     # a landmark, so the floating buttons are not "outside the page"
        body.append(quick)
        quick.append(BeautifulSoup(f'<div class="mobile-cta"><a href="tel:{C["phone"]}" aria-label="Call OpenNerd admissions">Call</a><a href="{wa(p["msg"])}" aria-label="WhatsApp OpenNerd admissions">WhatsApp</a>'
                                  f'<a class="primary" href="apply.html" data-track="register">Apply now</a></div>', 'html.parser'))
        quick.append(BeautifulSoup(f'<a class="wa-float" href="{wa(p["msg"])}" target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp">'
                                  '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>'
                                  '<span>Chat with us</span></a>', 'html.parser'))
    # footer: current year, and the full set of social links (same six as the campus section)
    for sp in body.select('footer .foot-bottom span'): sp.string = re.sub(r'©\s*\d{4}', f'© {datetime.date.today().year}', sp.get_text())
    _live = [(k, n) for k, n in SOCIAL_KEYS if SOCIAL[k]]
    _first = next((a for a in body.select('footer a') if a.get_text(strip=True) == 'LinkedIn'), None)
    if _first is not None:
        _box = _first.parent
        if _live:
            _box.clear(); _box['class'] = ['social-row', 'foot-social']; del _box['style']
            _lbl = soup.new_tag('small'); _lbl.string = 'Follow us'; _box.insert_before(_lbl)
            _box.append(BeautifulSoup(''.join(f'<a class="social-link" href="{esc(SOCIAL[k])}" target="_blank" rel="noopener noreferrer"'
                                              f' aria-label="{n}" data-track="social">{SOCIAL_ICON[k]}<span class="vh">{n}</span></a>' for k, n in _live), 'html.parser'))
        else: _box.decompose()
    for slot in body.select('[data-social]'):
        if _live:
            slot.clear()
            slot.append(BeautifulSoup(''.join(f'<a class="social-link" href="{esc(SOCIAL[k])}" target="_blank" rel="noopener noreferrer"'
                                              f' aria-label="{n}" data-track="social">{SOCIAL_ICON[k]}</a>' for k, n in _live), 'html.parser'))
        else:
            row = slot.find_parent(class_='contact-row')
            (row or slot).decompose()
    for a in list(body.select('footer a')):
        if a.get_text(strip=True) == 'Blog':
            if C.get('blogUrl'): a['href'] = C['blogUrl']
            else: a.decompose()
    # every Apply button goes to the registration page, in the same tab (a prefilled ?programme= is kept)
    if REGISTER:
        for a in body.find_all('a'):
            if a.get_text(strip=True) in ('Apply now', 'Join the waitlist', 'Get notified'):
                if REGISTER_INTERNAL and not a.get('href', '').startswith('apply.html'): a['href'] = 'apply.html'
                elif not REGISTER_INTERNAL: a['href'] = REGISTER
                a['data-track'] = 'register'
    for a in body.select('.announce a[href$="#orientation"]'): a['data-track'] = 'orientation'
    js = [MAINJS] + ([emit('apply', 'js', rjsmin.jsmin((JSD / 'pow.js').read_text(encoding='utf-8') + '\n' + (JSD / 'apply.js').read_text(encoding='utf-8').replace('/*PROGS*/ {}', json.dumps(PROG_LABEL)).replace("/*ENDPOINT*/ ''", json.dumps(C.get('submitUrl') or ''))))] if key == 'apply' else [])
    for j in js: body.append(BeautifulSoup(f'<script src="{j}" defer></script>', 'html.parser'))
    # last-modified date: changes only when this page's content changed (asset file names are ignored so a CSS tweak does not touch every page)
    mod = lastmod(p['file'], hashlib.sha1((re.sub(r'\b[0-9a-f]{8}\.(css|js)\b', '', str(body)) + seo['title'] + seo['desc']).encode()).hexdigest())
    # JSON-LD: one connected graph per page (Organization + WebSite + WebPage, plus Course / FAQ / Service / Breadcrumb where they apply)
    org_id, web_id = f'{URL}/#org', f'{URL}/#website'; addr = C['address']
    canon = f'{URL}/' if p['file'] == 'index.html' else f'{URL}/{p["file"]}'
    og = f'{URL}/assets/og-image.jpg'
    org = {'@type': ['EducationalOrganization'] + (['LocalBusiness'] if C.get('address') else []), '@id': org_id, 'name': NAME,
           'alternateName': list(C.get('alternateName') or []), 'url': f'{URL}/', 'description': SEO['index']['desc'],
           'logo': {'@type': 'ImageObject', 'url': f'{URL}/assets/icon-512.png', 'width': 512, 'height': 512}, 'image': og,
           'telephone': [x for x in (C['phone'], C.get('phone2')) if x], 'email': C['email'],
           'areaServed': [{'@type': 'Country', 'name': a} for a in C['areaServed']], 'knowsAbout': KNOWS_ABOUT,
           'contactPoint': [{'@type': 'ContactPoint', 'contactType': 'admissions', 'telephone': C['phone'], 'email': C['email'], 'availableLanguage': 'English', 'areaServed': 'GH'}]}
    if not org['alternateName']: del org['alternateName']
    if COURSES: org['hasOfferCatalog'] = {'@type': 'OfferCatalog', 'name': f'{NAME} programmes', 'itemListElement': [{'@id': f'{URL}/{c["slug"]}.html#course'} for c in COURSES]}
    if C.get('address'): org['address'] = {'@type': 'PostalAddress', 'streetAddress': addr['street'], 'addressLocality': addr['locality'], 'addressRegion': addr['region'], 'addressCountry': addr['country']}
    if C.get('foundingYear'): org['foundingDate'] = C['foundingYear']
    _same = [u for u in SOCIAL.values() if u] + list(C.get('sameAs') or [])
    if _same: org['sameAs'] = _same
    if C['geo']: org['geo'] = {'@type': 'GeoCoordinates', 'latitude': C['geo']['lat'], 'longitude': C['geo']['lng']}
    if C['openingHours']: org['openingHours'] = C['openingHours']
    page = {'@type': 'WebPage', '@id': f'{canon}#webpage', 'url': canon, 'name': seo['title'], 'description': seo['desc'], 'inLanguage': 'en-GH',
            'isPartOf': {'@id': web_id}, 'about': {'@id': org_id}, 'dateModified': mod, 'primaryImageOfPage': {'@type': 'ImageObject', 'url': og}}
    if key == 'about': page['@type'] = ['WebPage', 'AboutPage']
    ld = []
    if p['index']:
        ld = [org, {'@type': 'WebSite', '@id': web_id, 'url': f'{URL}/', 'name': NAME, 'publisher': {'@id': org_id}, 'inLanguage': 'en-GH'}, page]
        if key == 'index':
            ld.append({'@type': 'FAQPage', '@id': f'{canon}#faq', 'mainEntity': FAQ_LD}); page['mainEntity'] = {'@id': org_id}
        if p.get('crumb'):
            ld.append({'@type': 'BreadcrumbList', '@id': f'{canon}#breadcrumb', 'itemListElement': [{'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': f'{URL}/'},
                       {'@type': 'ListItem', 'position': 2, 'name': p['crumb'], 'item': canon}]})
            page['breadcrumb'] = {'@id': f'{canon}#breadcrumb'}
        if key == 'hire':
            ld.append({'@type': 'Service', '@id': f'{canon}#service', 'name': 'Hire trained graduates', 'serviceType': 'Graduate recruitment', 'description': seo['desc'],
                       'provider': {'@id': org_id}, 'areaServed': org['areaServed'], 'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'GHS', 'description': 'No cost to employers'}})
            page['mainEntity'] = {'@id': f'{canon}#service'}
    if p.get('course'):
        c = p['course']; x = COURSE_LD.get(c['slug'], {})
        crs = {'@type': 'Course', '@id': f'{canon}#course', 'name': c['title'], 'description': c['desc'], 'url': canon, 'inLanguage': 'en',
               'provider': {'@id': org_id}, 'courseMode': 'online', 'isAccessibleForFree': False}
        if x.get('level'): crs['educationalLevel'] = x['level']
        if x.get('teaches'): crs['teaches'] = x['teaches']
        a = x.get('audience')
        if isinstance(a, dict): crs['audience'] = {'@type': 'PeopleAudience', 'suggestedMinAge': a['min'], 'suggestedMaxAge': a['max']}
        elif a: crs['audience'] = {'@type': 'Audience', 'audienceType': a}
        inst = {'@type': 'CourseInstance', 'courseMode': 'online', 'inLanguage': 'en'}
        if x.get('workload'): inst['courseWorkload'] = x['workload']
        crs['hasCourseInstance'] = inst
        _f = course_pages.fee(c['slug'])
        if c['price']: crs['offers'] = {'@type': 'Offer', 'price': c['price'], 'priceCurrency': 'GHS', 'category': 'Paid', 'url': canon}
        if _f.get('youPay') and _f.get('youPayUsd'):
            crs['offers'] = [{'@type': 'Offer', 'price': str(_f['youPay']), 'priceCurrency': 'GHS', 'category': 'Paid', 'url': canon}, {'@type': 'Offer', 'price': str(_f['youPayUsd']), 'priceCurrency': 'USD', 'category': 'Paid', 'url': canon}]
        ld.append(crs); page['mainEntity'] = {'@id': f'{canon}#course'}
        qa = course_pages.faq(c['slug'])
        if qa: ld.append({'@type': 'FAQPage', '@id': f'{canon}#faq', 'mainEntity': [{'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a_}} for q, a_ in qa]})
    # head
    robots = 'index,follow,max-image-preview:large,max-snippet:-1' if (LAUNCH and p['index']) else 'noindex,nofollow'
    h = f'''<title>{esc(seo['title'])}</title><meta name="description" content="{esc(seo['desc'])}"><meta name="robots" content="{robots}">
<link rel="canonical" href="{canon}"><meta name="theme-color" content="#1A2E47">
<meta property="og:type" content="website"><meta property="og:site_name" content="{esc(NAME)}"><meta property="og:locale" content="en_GH">
<meta property="og:title" content="{esc(seo['title'])}"><meta property="og:description" content="{esc(seo['desc'])}"><meta property="og:url" content="{canon}">
<meta property="og:image" content="{og}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="{esc(NAME)}: live online tech courses in Ghana">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{esc(seo['title'])}"><meta name="twitter:description" content="{esc(seo['desc'])}"><meta name="twitter:image" content="{og}"><meta name="twitter:image:alt" content="{esc(NAME)}: live online tech courses in Ghana"><meta name="geo.region" content="GH"><meta name="geo.placename" content="Ghana">
<link rel="icon" href="favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png"><link rel="apple-touch-icon" href="assets/apple-touch-icon.png"><link rel="manifest" href="site.webmanifest">
<link rel="preload" href="assets/poppins-700-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="assets/inter-400-latin.woff2" as="font" type="font/woff2" crossorigin>'''
    if lcp: h += f'<link rel="preload" as="image" href="{lcp["src"]}" imagesrcset="{lcp["srcset"]}" imagesizes="{lcp["sizes"]}" fetchpriority="high">'
    if LAUNCH and p['index']: h += f'<link rel="alternate" hreflang="en-GH" href="{canon}"><link rel="alternate" hreflang="x-default" href="{canon}">'
    h += f'<link rel="stylesheet" href="{CSS}">'
    ga = C['analytics']['ga4']
    if ga: h += (f"<script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}gtag('js',new Date());gtag('config','{ga}');"
                 f"addEventListener('load',()=>setTimeout(()=>{{var s=document.createElement('script');s.async=1;s.src='https://www.googletagmanager.com/gtag/js?id={ga}';document.head.appendChild(s)}},1500))</script>")
    if ld: h += '<script type="application/ld+json">' + json.dumps({'@context': 'https://schema.org', '@graph': ld}, ensure_ascii=False) + '</script>'
    soup.head.append(BeautifulSoup(h, 'html.parser'))
    PENDING.append((p['file'], soup.prettify(formatter=HTML5)))

PENDING = []
HTML5 = HTMLFormatter(entity_substitution=EntitySubstitution.substitute_xml, void_element_close_prefix='')    # <br> not <br/>
for p in PAGES: process(p)
if LAUNCH:   # launch safety check on the finished pages: reference-company details, and missing social links
    found = sorted({(n, m) for n, h in PENDING for m in MARKERS if m.lower() in h.lower()})
    if found: sys.exit('STOP: reference-company details are still in the finished pages:\n' + '\n'.join(f'  {n}: {m}' for n, m in found))
    if not any(SOCIAL.values()): sys.exit('STOP: add at least one social media profile link to "social" in site.config.json (accounts you leave empty are not shown on the site).')
for name, html in PENDING: (OUT / name).write_text(html, encoding='utf-8')

# ---------- sitemap, robots, manifest, headers ----------
urls = [p for p in PAGES if p['index']]
STATE.write_text(json.dumps(_new, indent=1, sort_keys=True) + '\n', encoding='utf-8')
(OUT / 'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + ''.join(
    f'<url><loc>{URL}/{"" if p["file"] == "index.html" else p["file"]}</loc><lastmod>{MOD[p["file"]]}</lastmod></url>\n' for p in urls) + '</urlset>\n', encoding='utf-8')
def _group(bots, allow=True):
    return ''.join(f'User-agent: {b}\n' for b in bots) + ('Allow: /\nDisallow: /api/\nDisallow: /admin/\n' if allow else 'Disallow: /\n') + '\n'
if LAUNCH:
    robots_txt = ('# Search engines and AI answer engines may crawl everything except the form and the server routes.\n' + _group(['*'])
                  + '# AI search / answer engines: allowed, so they can cite and link your pages.\n' + _group(AI_SEARCH_BOTS)
                  + f'# AI training crawlers: {"blocked" if C.get("aiTraining") == "block" else "allowed"} (change with \"aiTraining\" in site.config.json).\n'
                  + _group(AI_TRAIN_BOTS, allow=C.get('aiTraining') != 'block') + f'Sitemap: {URL}/sitemap.xml\n')
else:
    robots_txt = '# Pre-launch: blocking all crawlers. Set "launch": true in site.config.json when ready.\nUser-agent: *\nDisallow: /\n'
(OUT / 'robots.txt').write_text(robots_txt, encoding='utf-8')

# llms.txt (short map of the site for AI assistants) and llms-full.txt (adds every FAQ answer). Plain Markdown, generated from the same data as the pages.
def _llms(full):
    L = [f'# {NAME}', '', f'> {NAME} ({", ".join(C.get("alternateName") or [NAME])}) is a Ghana-based tech academy. It teaches beginner-friendly software engineering and digital marketing programmes live online, '
        'plus online coding classes for kids aged 8 to 14, with ' + f'{PCT}% of tuition covered on the career programmes. Fees are shown in Ghana cedis (GHS) and US dollars (USD).', '',
        '## Programmes']
    for c in COURSES: L.append(f'- [{c["title"]}]({URL}/{c["slug"]}.html): {SEO[c["slug"]]["desc"]}')
    L += ['', '## For employers', f'- [Hire a graduate]({URL}/hire.html): {SEO["hire"]["desc"]}', '', '## Contact',
          f'- Email: {C["email"]}', f'- Phone: {C["phoneDisplay"]}', f'- WhatsApp: https://wa.me/{C["whatsapp"]}', f'- Apply: {URL}/apply.html', '']
    if full:
        L += ['## Frequently asked questions', '']
        for q, a in [(d['name'], d['acceptedAnswer']['text']) for d in FAQ_LD]: L += [f'### {q}', a, '']
        for c in COURSES:
            d = {'software-engineering': course_pages.SE, 'digital-marketing': course_pages.DM, 'kids': course_pages.KIDS}[c['slug']]
            L += [f'## {c["title"]}: key facts', '', f'Page: {URL}/{c["slug"]}.html', d['lede'], '']
            for a, b in course_pages.resolve(c['slug'], d['facts']): L.append(f'- {a}: {b}')
            L.append('')
            for it in (d.get('phases') or {}).get('items', []):
                L.append(f'- {it[1]}: ' + (it[2] if isinstance(it[3], list) else it[3].split(chr(10))[0]))
            L.append('')
            L += [f'## {c["title"]}: questions and answers', '']
            for q, a in course_pages.faq(c['slug']): L += [f'### {q}', a, '']
    return '\n'.join(L).rstrip() + '\n'
(OUT / 'llms.txt').write_text(_llms(False), encoding='utf-8'); (OUT / 'llms-full.txt').write_text(_llms(True), encoding='utf-8')
(OUT / 'site.webmanifest').write_text(json.dumps({'name': NAME, 'short_name': BRAND, 'id': '/', 'lang': 'en-GH', 'scope': '/', 'start_url': '/', 'display': 'browser', 'theme_color': '#1A2E47', 'background_color': '#F7F8FA',
    'icons': [{'src': 'assets/icon-192.png', 'sizes': '192x192', 'type': 'image/png'}, {'src': 'assets/icon-512.png', 'sizes': '512x512', 'type': 'image/png'}]}, indent=2), encoding='utf-8')
# Security + caching headers. Netlify and Cloudflare Pages read this file; backend/server applies the "/*" block itself, so there is one source of truth.
_ga = C['analytics']['ga4']; _post = (C.get('submitUrl') or '')
_inline = sorted({base64.b64encode(hashlib.sha256(m.encode()).digest()).decode() for _, h in PENDING for m in re.findall(r'<script>(.*?)</script>', h, re.S)})   # the Google Analytics snippet, if enabled
CSP = '; '.join([
    "default-src 'self'",
    "script-src 'self'" + ''.join(f" 'sha256-{x}'" for x in _inline) + (' https://www.googletagmanager.com' if _ga else ''),
    "style-src 'self' 'unsafe-inline'",                                   # the pages use style="" attributes
    "img-src 'self' data:" + (' https://www.google-analytics.com https://www.googletagmanager.com' if _ga else ''),
    "font-src 'self'",
    "connect-src 'self'" + (f" {urllib.parse.urlsplit(_post).scheme}://{urllib.parse.urlsplit(_post).netloc}" if _post.startswith('https://') else '')
                         + (' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com' if _ga else ''),
    "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"] + (['upgrade-insecure-requests'] if LAUNCH else []))
(OUT / '_headers').write_text(f'''# Netlify / Cloudflare Pages headers (generated by tools/seo.py, do not edit by hand)
/*.html
  Cache-Control: public, max-age=0, must-revalidate
/styles.*.css
  Cache-Control: public, max-age=31536000, immutable
/main.*.js
  Cache-Control: public, max-age=31536000, immutable
/apply.*.js
  Cache-Control: public, max-age=31536000, immutable
/assets/*
  Cache-Control: public, max-age=2592000
/robots.txt
  Cache-Control: public, max-age=0, must-revalidate
/sitemap.xml
  Cache-Control: public, max-age=0, must-revalidate
/llms.txt
  Cache-Control: public, max-age=0, must-revalidate
/llms-full.txt
  Cache-Control: public, max-age=0, must-revalidate
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Content-Security-Policy: {CSP}
''' + ('  Strict-Transport-Security: max-age=31536000; includeSubDomains\n' if LAUNCH else ''), encoding='utf-8')
(OUT / '_redirects').write_text('/index.html / 301\n', encoding='utf-8')                   # one address for the homepage (Netlify and Cloudflare Pages)
print('built', len(PAGES), 'pages |', 'LAUNCH MODE (indexable)' if LAUNCH else 'PRE-LAUNCH (noindex + robots Disallow)')
