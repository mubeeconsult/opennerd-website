"""Content + HTML renderers for the three course pages (transcribed from the reference screenshots).
Edit the text here (or replace it with your own programme content), then run tools/seo.py."""
import re

esc = lambda s: s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
fmt = lambda s: re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', esc(s))
CHECK, CROSS = '<i class="cp-ck">✓</i>', '<i class="cp-ck x">✕</i>'
ICON = lambda p: f'<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{p}</svg>'
I = dict(
    monitor='<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    rocket='<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    mic='<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/>',
    globe='<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    user='<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    case='<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    cap='<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/>',
    code='<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    spark='<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4M22 5h-4M4 17v2M5 18H3"/>',
    palette='<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    mega='<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>')

# ------------------------------------------------------------------ config-driven facts
CFG = {}   # set by tools/seo.py: the parsed site.config.json
def _c(): return CFG.get('content', {})
def pct(): return _c().get('scholarshipPercent', 80)
def T(s): return s.replace('[[PCT]]', str(pct()))
def _money(v): return f'GHS {v:,}' if isinstance(v, (int, float)) else f'GHS {v}'
def fee(slug): return (_c().get('fees') or {}).get(slug) or {}
def cohort(slug): return (_c().get('cohorts') or {}).get(slug) or {}
def cohort_text(slug):
    s = cohort(slug).get('start')
    return s if s else 'Dates to be announced'
def price(slug):
    f = fee(slug)
    if not f.get('youPay'): return ''
    return _money(f['youPay']) + (f" (${f['youPayUsd']:,})" if f.get('youPayUsd') else '')
def tuition_fact(slug):
    p = price(slug)
    return f'{p} · {pct()}% covered' if p else f'{pct()}% of fees covered'
def cost_answer(slug):
    f = fee(slug)
    if f.get('youPay'):
        a = f"The fee is {price(slug)}, with {pct()}% of tuition covered."
        if f.get('deposit') and f.get('monthly') and f.get('months'):
            a += f" You can pay upfront, or on a payment plan: {_money(f['deposit'])} to start, then {_money(f['monthly'])} a month for {f['months']} months."
        else: a += ' You can pay upfront or on a payment plan.'
        if f.get('includes'): a += ' Included: ' + f['includes']
        return a + ' Fees are shown in Ghana cedis (GHS) and US dollars (USD).'
    return (f'{pct()}% of tuition fees are covered. Fees are shown in Ghana cedis (GHS) and US dollars (USD), and you can pay upfront or on a payment plan. '
            'Apply and our admissions team will confirm the exact amount and the next cohort date.')
def when_note(slug):
    c = cohort(slug)
    if c.get('start'):
        return f"Next cohort starts {c['start']}." + (f" Apply by {c['deadline']}." if c.get('deadline') else '')
    return ''
def policy_items():
    p = _c().get('policies') or {}
    return [f'**{k}:** {p[key]}' for k, key in (('Certificate', 'certificate'), ('Refunds', 'refund'), ('Attendance', 'attendance')) if p.get(key)]

# ------------------------------------------------------------------ content
SE = dict(theme='', pill='Intensive bootcamp', h1='Software Engineering (Full-Stack Developer)', img='assets/people/campus2.jpg',
    alt='OpenNerd students learning in a live online software engineering class',
    lede='Graduates build, test, and deploy complete full-stack web applications from scratch, mastering modern frontend interfaces, backend APIs, relational databases, and production deployment for Ghana’s tech ecosystem and remote engineering teams.',
    facts=[('Duration', '8 modules · 4 phases'), ('Delivery', '146 bite-sized lessons + 7 hands-on labs'), ('Schedule', 'Online Saturdays & Sundays · 1pm–4pm GMT'), ('Tuition', '[[TUITION]]'), ('Next cohort', '[[COHORT]]')],
    phases=dict(pill='Curriculum', h2="What you'll build, phase by phase", sub='Four milestone-gated phases across 8 modules: web foundations and responsive interfaces first, then interactive JavaScript & React, then backend servers and PostgreSQL, finishing with auth, testing, and a deployed full-stack capstone.', items=[
        ('H1–7', 'Phase 1 · Web Foundations, HTML & CSS', 'Understand the web & build responsive interfaces', [
            '**Module 1: Foundations (Hours 1–3):** Request-response cycle, VS Code & DevTools, terminal navigation (pwd, cd, ls, mkdir, rm), and Git/GitHub version control workflows.',
            '**Module 2: HTML & CSS (Hours 4–7):** Semantic HTML, accessible forms and tables, CSS box model, specificity, Flexbox, CSS Grid, and responsive media queries.',
            '**Milestone 1 (Labs 1 & 2):** Initialized GitHub repository with clean commit history and a responsive portfolio page with a working contact form.']),
        ('H8–14', 'Phase 2 · JavaScript & React Frontend', 'Interactive apps & component-based UI', [
            '**Module 3: JavaScript (Hours 8–11):** Node.js execution, variables, functions, arrays/objects, DOM manipulation, events, ES modules, JSON, and async/await API fetching.',
            '**Module 4: React (Hours 12–14):** Vite setup, JSX, components, props, useState, controlled forms, useEffect data fetching, React Router, and POST requests.',
            '**Milestone 2 (Labs 3 & 4):** Vanilla JS to-do & public-API viewer, followed by a multi-page React movie or recipe search application.']),
        ('H15–18', 'Phase 3 · Node, Express & PostgreSQL', 'REST APIs & relational databases', [
            '**Module 5: Backend with Node & Express (Hours 15–16):** Express servers, HTTP methods, route/query params, custom middleware, full CRUD REST APIs, error handling, and CORS.',
            '**Module 6: PostgreSQL (Hours 17–18):** Relational schemas, CREATE, INSERT, SELECT, UPDATE, DELETE, primary/foreign keys, JOINs, environment variables, and parameterized pg queries.',
            '**Milestone 3 (Labs 5 & 6):** A full Bookmarks REST API connected to React and migrated to a persistent PostgreSQL database.']),
        ('H19–24', 'Phase 4 · Auth, Testing, Deployment & Capstone', 'Secure, test & ship a production full-stack app', [
            '**Module 7: Auth, Testing & Deployment (Hours 19–21):** Password hashing (bcrypt), JWT authentication, protected routes, unit/API/component testing (Vitest & Supertest), debugging, and cloud deployment.',
            '**Module 8: Capstone: Task Manager (Hours 22–24):** End-to-end build of a multi-user Task Manager with database seeding, ownership checks, full React UI, bug-hunt debugging, live deployment, and GitHub portfolio polish.',
            '**Milestone 4 (Lab 7 & Capstone):** Authenticated, tested, and publicly deployed full-stack Task Manager ready for job applications.'])]),
    table=dict(pill='Milestones', h2='Four milestones gate the programme', head=('Milestone', 'When', 'The bar'), rows=[
        ('M1: GitHub Repo + Responsive Portfolio', 'End of Hour 7 (Labs 1–2)', 'Clean Git branches/commits and a mobile-responsive HTML/CSS portfolio'),
        ('M2: Multi-Page React Search App', 'End of Hour 14 (Labs 3–4)', 'Working client-side routing, state management, and live external API integration'),
        ('M3: Full-Stack PostgreSQL API', 'End of Hour 18 (Labs 5–6)', 'Express REST API connected to React with relational SQL tables and safe queries'),
        ('M4: Deployed Full-Stack Capstone', 'End of Hour 24 (Lab 7 + M8)', 'JWT auth, passing Vitest/Supertest suite, live production URL, and job-ready README')]),
    outcomes=('Outcomes', 'What graduates can do', [
        'Navigate the terminal, manage source code with Git/GitHub, and debug browser and server errors',
        'Build responsive, accessible user interfaces with semantic HTML, Flexbox, CSS Grid, and React',
        'Fetch, parse, and handle asynchronous API data cleanly using modern JavaScript (async/await)',
        'Architect and build RESTful backend APIs with Node.js, Express, validation, and CORS',
        'Design relational PostgreSQL schemas with foreign keys, JOINs, and SQL-injection-safe queries',
        'Implement secure user registration, bcrypt password hashing, and JWT route protection',
        'Write automated unit, API, and component tests with Vitest and Supertest before deploying live']),
    who=('Who it’s for', 'This programme is right for you if...', [
        'You’re a complete beginner looking for a clear, structured roadmap into full-stack web development',
        'You prefer short, focused 8–10 minute lessons paired with hands-on labs over long, passive lectures',
        'You want to learn how frontend, backend, and databases actually connect in real production apps',
        'You’re building your own startup idea or side project and want to ship an MVP end-to-end',
        'You want a deployed, tested full-stack capstone project on GitHub to showcase to employers']),
    admission=None)

DM = dict(theme='cp-teal', pill='Intensive bootcamp', h1='Digital Marketing & Creative', img='assets/courses/dm-sprint.jpg',
    alt='OpenNerd students working on laptops in a live digital marketing and SEO workshop',
    lede='Participants go from zero to a live digital campaign through practical, hands-on training, learning essential graphic design, short-form video editing, and paid marketing workflows built for Ghana’s tech builders, founders, freelancers, and beginners who need fast, real-world results.',
    facts=[('Duration', '4 phases'), ('Delivery', 'Online · live hands-on sprint'), ('Schedule', 'Online Saturdays & Sundays · 1pm–3pm GMT'), ('Tuition', '[[TUITION]]'), ('Next cohort', '[[COHORT]]')],
    phases=dict(pill='Curriculum', h2="What you'll build, phase by phase", sub='Four milestone-gated phases: visual design fundamentals first, then short-form video editing, then ad copywriting and live ad campaigns.', items=[
        ('H1–6', 'Phase 1 · Design & visual foundations', 'Visual fundamentals before AI', 'Core graphic design principles: layout, typography, color contrast, and visual hierarchy. No AI templates first: you learn how to make scroll-stopping flyers and ad creatives from scratch.\n**Milestone 1:** complete brand kit and 3 campaign graphics.'),
        ('H7–12', 'Phase 2 · Video editing & hooks', 'Edit short-form videos that hold attention', 'Hands-on video editing: cutting raw footage, crafting 3-second hooks, pacing, clean audio, and dynamic captions for Reels, TikTok, and Video ads.\n**Milestone 2:** a polished 30-second promotional video ad ready for social media.'),
        ('H13–18', 'Phase 3 · Digital marketing & ad campaigns', 'Write copy & launch effective ads', 'Ad copywriting, offer framing, Meta Business Suite setup, TikTok Ads Campaign, and audience targeting for Ghanaian and global markets.\n**Milestone 3:** a live Instagram/Facebook ad campaign configured and published with your own visuals.'),
        ('H19–24', 'Phase 4 · Analytics, portfolio & capstone', 'Campaign tracking, portfolio & live pitch', 'Reading ad performance metrics (CTR, reach, leads), optimizing budgets, and packaging your work into a client-ready portfolio. A final sprint where you present your complete campaign.\n**Milestone 4:** graduation, assessed on your live campaign assets.')]),
    table=dict(pill='Milestones', h2='Four milestones gate the programme', head=('Milestone', 'When', 'The bar'), rows=[
        ('M1: Brand Kit + Campaign Graphics', 'End of Hour 6', 'Clean layout, typography, and clear visual hierarchy'),
        ('M2: 30-Second Video Ad', 'End of Hour 12', 'Strong 3-second hook, clean cuts, and readable captions'),
        ('M3: Live Ad Campaign Setup', 'End of Hour 18', 'Ad creative, copy, and targeting ready to publish'),
        ('M4: Graduation Capstone', 'End of Hour 24', 'Complete multi-asset campaign presented and reviewed')]),
    outcomes=('Outcomes', 'What graduates can do', [
        'Take a product or business idea from blank page to a live social media campaign',
        'Design clean brand kits, social media flyers, and high-converting ad creatives',
        'Edit engaging short-form Reels, TikToks, and product promo videos',
        'Use AI tools effectively to brainstorm hooks, write ad copy, and speed up content workflows',
        'Set up, target, and launch Meta (Instagram & Facebook) ad campaigns with confidence',
        'Read basic campaign analytics to see what is working and avoid wasted ad spend',
        'Package design, video, and campaign assets into a starter portfolio for freelance clients']),
    who=('Who it’s for', 'This programme is right for you if...', [
        'You’re a complete beginner who wants practical digital skills without months of theory',
        'You’re a full-stack developer or tech founder who wants to design and market your own apps',
        'You’re a small business owner or freelancer looking to create your own ads and social content',
        'You’re visual and creative and want a fast, structured entry point into digital marketing',
        'You want an intensive, hands-on sprint with real deliverables by the end of the training']),
    admission=None)

KIDS = dict(theme='cp-orange', pill='Ages 8–14 · Live online · Coming Soon', h1='OpenNerd Coding - Kids',
    lede='A live online programme for children aged 8–14. Every Saturday, kids learn to code, explore AI and build real projects, growing into confident creators, problem-solvers and young leaders.',
    facts=[('Ages', '8–14'), ('Schedule', 'Online Saturdays · 12noon–3pm GMT'), ('Duration', '1–2 years'), ('Admissions', '[[KIDS_ADMISSIONS]]')],
    person=dict(name='A sample learner journey', sub='Meet Efua · an illustrative example', rows=[
        ('user', 'Week 1', 'Joins her first live Saturday class and writes her first lines of code'),
        ('monitor', 'Month 3', 'Builds an interactive story page to show her family'),
        ('code', 'Year 1', 'Makes a simple game and presents it to the class'),
        ('rocket', 'Year 2', 'Designs and ships a project that solves a problem at home or school')],
        badge='Illustrative only · not a real student', quote=('Start early. Stay curious.', 'Every builder begins with a first project.')),
    grow=dict(pill='What your child learns', h2='Four skills, one Saturday habit', sub='Every term mixes hands-on making with the confidence to share it, so children leave each class with something they built.', cards=[
        ('code', 'Code', 'Code real projects', 'Learn how websites, apps and games work by building small ones, step by step.'),
        ('spark', 'AI', 'Meet AI, safely', 'Discover what AI can do, how to use it responsibly, and how to stay the one in charge.'),
        ('palette', 'Create', 'Create and design', 'Turn ideas into stories, visuals and prototypes, and learn to think like a maker.'),
        ('mega', 'Lead', 'Speak and lead', 'Present projects to the class, give and take feedback, and grow in confidence.')]),
    steps=dict(pill='How it works', h2='A Saturday with OpenNerd Coding', items=[
        ('Join live', 'Log in from home for a live online class, every Saturday from 12noon to 3pm GMT.'),
        ('Build together', 'Learn a new idea, then put it to work straight away in a hands-on project with an instructor guiding.'),
        ('Show what you made', 'Share the finished piece with the class and take home something real to be proud of.')]),
    works=('For parents', 'What you need to know', ['Ages 8–14, taught live online', 'Classes every Saturday, 12noon–3pm GMT', 'A 1–2 year pathway', 'Join the waitlist to be told when admissions open']),
    fit=('Is it right for your child?', 'Your child will love it if…', ['They are curious about how apps, games and websites work', 'They enjoy making things and trying new ideas', 'They are between 8 and 14 years old', 'They can join a live online class on Saturdays']),
    band=('Coming Soon', 'Be first in line for OpenNerd Coding - Kids', 'Join the waitlist and our admissions team will reach out when classes open.'))

def ctas(slug, primary=None, dark=False, wa=False):
    primary = primary or ('Join the waitlist' if slug == 'kids' else 'Apply now')
    return (f'<div class="hero-ctas"><a class="btn btn-primary" href="apply.html?programme={slug}">{primary}</a>'
            + ('<a class="btn btn-outline" href="https://wa.me/0">WhatsApp Us</a>' if wa else '') + '</div>')

def pill(t, cls=''): return f'<span class="cp-pill {cls}">{esc(t)}</span>'
def facts(f): return '<div class="cp-facts">' + ''.join(f'<div class="cp-fact"><small>{esc(a)}</small><b>{esc(b)}</b></div>' for a, b in f) + '</div>'
def ul(items, mark=CHECK): return '<ul class="cp-list">' + ''.join(f'<li>{mark}<span>{fmt(i)}</span></li>' for i in items) + '</ul>'
def center(p, h2, sub=''): return f'<div class="cp-center">{pill(p)}<h2>{esc(h2)}</h2>{f"<p>{esc(sub)}</p>" if sub else ""}</div>'

def resolve(slug, rows):
    """Fill the [[TUITION]] / [[COHORT]] / [[KIDS_ADMISSIONS]] placeholders in the fact rows from site.config.json."""
    rep = {'[[TUITION]]': tuition_fact(slug), '[[COHORT]]': cohort_text(slug),
           '[[KIDS_ADMISSIONS]]': (cohort('kids').get('start') or 'Coming Soon')}
    return [(a, rep.get(b, b)) for a, b in rows]

def next_note(slug):
    w = when_note(slug)
    if w: return f'<p class="cp-next">{esc(w)}</p>'
    return f'<p class="cp-next">Dates are not set yet. <a href="apply.html?programme={slug}">Get notified when they are announced</a>.</p>'

def hero(slug, d, right):
    return (f'<header class="cp-hero"><div class="wrap"><div class="cp-hero-grid"><div>{pill(d["pill"])}<h1>{esc(d["h1"]).replace("Coding - Kids", '<span class="nw">Coding - Kids</span>')}</h1>'
            f'<p class="cp-lede">{esc(d["lede"])}</p>{ctas(slug, wa=False)}</div>{right}</div>{facts(resolve(slug, d["facts"]))}{next_note(slug)}</div></header>')

TIMES = {'software-engineering': '1pm to 4pm', 'digital-marketing': '1pm to 3pm'}
NEED = {
  'career': ['A laptop. OpenNerd does not provide one.', 'A stable internet connection for live classes.',
             'Weekends free: live classes run on Saturdays and Sundays, {t} GMT, and every session is recorded.',
             'Computer literacy and the willingness to practise between classes.', 'A short intake assessment before you start.'],
  'kids': ['A laptop or computer and a stable internet connection to join the live class.', 'A parent or guardian as the contact for admissions.',
           'Saturdays free: classes run 12noon to 3pm GMT.']}

def need_section(slug):
    items = [i.replace('{t}', TIMES.get(slug, '')) for i in NEED['kids' if slug == 'kids' else 'career']] + policy_items()
    return f'<section class="cp-sec" id="need"><div class="wrap">{center("What you need", "Before you apply")}<div class="safety">{ul(items)}</div></div></section>'

def safety_section():
    s = _c().get('kidsSafety') or {}
    rows = [(k, s[key]) for k, key in (('Who teaches', 'instructorVetting'), ('Supervision in online classes', 'supervision'), ('Recordings', 'recordings'),
                                      ('Children’s data', 'dataHandling'), ('Breaks', 'breaks'), ('Age groups', 'ageGrouping')) if s.get(key)]
    if rows: body = ul([f'**{k}:** {v}' for k, v in rows])
    else: body = ('<p>Safeguarding comes first for any programme with children. Ask the admissions team anything about how classes are run and supervised '
                  'on WhatsApp or by email before you join the waitlist. Read how we handle your family’s details in our <a href="privacy.html">privacy policy</a>.</p>')
    return f'<section class="cp-sec alt" id="safety"><div class="wrap">{center("Safety & safeguarding", "How we look after children in class")}<div class="safety">{body}</div></div></section>'

def phases(d):
    out = center(d['pill'], d['h2'], d['sub']) + '<div class="cp-phases">'
    for badge, eye, title, text in d['items']:
        soft = badge.endswith('~'); badge = badge.rstrip('~')
        out += (f'<article class="cp-phase"><span class="cp-badge{" soft" if soft else ""}">{esc(badge)}</span><div>{f"<div class=cp-eyebrow>{esc(eye)}</div>" if eye else ""}'
                f'<h3>{esc(title)}</h3>{ul(text) if isinstance(text, list) else "".join(f"<p>{fmt(t)}</p>" for t in text.split(chr(10)))}</div></article>')
    out += '</div>'
    return f'<section class="cp-sec"><div class="wrap">{out}</div></section>'

def table(d):
    head = ''.join(f'<th>{esc(h)}</th>' for h in d['head'])
    rows = ''.join('<tr>' + f'<td><b>{esc(r[0])}</b></td><td>{esc(r[1])}</td><td>{esc(r[2])}</td></tr>' for r in d['rows'])
    return (f'<section class="cp-sec alt"><div class="wrap">{center(d["pill"], d["h2"])}<div class="cp-tablecard" tabindex="0" role="region" aria-label="{esc(d['h2'])}"><table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div></div></section>')

# ------------------------------------------------------------------ FAQs (shown on each course page AND sent to search/AI engines as FAQPage data)
# Keep answers factual and consistent with the page above; edit them whenever fees, dates or schedules change.
FAQS = {
  'software-engineering': [
    ('What is the OpenNerd Software Engineering (Full-Stack Developer) programme?',
     'It is a project-based online bootcamp taught live. Across 8 modules in 4 phases you learn HTML, CSS, JavaScript, React, Node.js, Express and PostgreSQL, and finish with a tested, deployed full-stack capstone project.'),
    ('Do I need experience to join the full-stack developer course?',
     'No. The programme is built for complete beginners. You need computer literacy, willingness to learn, and a pass in the short intake assessment.'),
    ('When are the classes?',
     'Live classes run online on Saturdays and Sundays from 1pm to 4pm GMT, so you can train while working or studying. Every session is recorded.'),
    ('How much does the Software Engineering programme cost?',
     '[[COST:software-engineering]]'),
    ('What will I be able to do after the programme?',
     'You will be able to build responsive interfaces with React, create REST APIs with Node.js and Express, design PostgreSQL databases, add secure sign-in with JWT, write automated tests, and deploy a full-stack application.'),
  ],
  'digital-marketing': [
    ('What is the OpenNerd Digital Marketing & Creative programme?',
     'It is an online sprint in four phases where you learn graphic design, short-form video editing, ad copywriting, and Meta (Instagram and Facebook) and TikTok ad campaigns, and finish with a live campaign and a starter portfolio.'),
    ('Do I need a marketing or design background?',
     'No. The programme is open to complete beginners, freelancers, small business owners and developers who want to market their own products.'),
    ('When are the classes?',
     'The programme is taught live online. Weekend classes run on Saturdays and Sundays from 1pm to 3pm GMT, and every session is recorded.'),
    ('How much does the Digital Marketing programme cost?',
     '[[COST:digital-marketing]]'),
    ('What will I have at the end of the programme?',
     'You will have a brand kit, social media designs, short promotional videos, a launched ad campaign and a starter portfolio you can show to freelance clients or employers.'),
  ],
  'kids': [
    ('What is OpenNerd Coding - Kids?',
     'It is a live online coding programme for children aged 8 to 14. Every Saturday, kids learn to code, explore AI safely, create and design, and present their projects to the class.'),
    ('What ages is the kids coding programme for?',
     'It is for children and teenagers aged 8 to 14. No previous coding experience is needed, only curiosity and a device to join the live class.'),
    ('When are the kids classes?',
     'Classes are live online every Saturday from 12noon to 3pm GMT. The programme is a 1 to 2 year pathway.'),
    ('How much does OpenNerd Coding - Kids cost?',
     'Fees for OpenNerd Coding - Kids have not been announced yet. Join the waitlist and our admissions team will send the details when admissions open.'),
    ('When does OpenNerd Coding - Kids start?',
     '[[WHEN:kids]]'),
  ],
}

def faq(slug):
    """FAQ entries for a course with fees and dates filled in from site.config.json."""
    out = []
    for q, a in FAQS.get(slug, []):
        if a.startswith('[[COST:'): a = cost_answer(a[7:-2])
        elif a.startswith('[[WHEN:'):
            w = when_note(a[7:-2]); a = (w + ' Join the waitlist and our admissions team will contact you with the details.') if w else 'Admissions dates have not been announced yet. Join the waitlist and our admissions team will contact you when classes open.'
        out.append((q, a))
    return out

def faq_section(slug):
    qa = faq(slug)
    if not qa: return ''
    items = ''.join(f'<details><summary>{esc(q)}</summary><p>{esc(a)}</p></details>' for q, a in qa)
    return (f'<section class="cp-sec alt" id="faq"><div class="wrap">{center("FAQ", "Common questions")}'
            f'<div class="faq-wrap">{items}</div></div></section>')

def two(left, right, slug=None, alt=False, ctas_right=False, shade=None):
    shade = alt if shade is None else shade          # background shading is separate from the tick/cross style
    def col(c, mark, extra=''): return f'<div>{pill(c[0])}<h3>{esc(c[1])}</h3>{ul(c[2], mark)}{extra}</div>'
    return (f'<section class="cp-sec{" alt" if shade else ""}"><div class="wrap"><div class="cp-two">{col(left, CHECK)}'
            f'{col(right, CROSS if alt else CHECK, ctas(slug) if ctas_right else "")}</div></div></section>')

def render_standard(slug, d):
    img = f'<img class="cp-img" src="{d["img"]}" alt="{esc(d["alt"])}">'
    out = hero(slug, d, img) + phases(d['phases'])
    if d.get('table'): out += table(d['table'])
    shaded = not d.get('table')                       # no table section -> shade the next block to keep the rhythm
    out += two(d['outcomes'], d['who'], slug, ctas_right=True, shade=shaded)
    if d['admission']: out += two(d['admission'][0], d['admission'][1], slug, alt=True, shade=not shaded)
    return out + need_section(slug) + faq_section(slug)

def render_kids(slug, d):
    p = d['person']
    rows = ''.join(f'<li><span class="cp-ti">{ICON(I[i])}</span><div><small>{esc(l)}</small><span>{esc(t)}</span></div></li>' for i, l, t in p['rows'])
    card = (f'<aside class="cp-person" aria-label="{esc(p["name"])}"><span class="cp-ill">{esc(p["badge"])}</span><h2>{esc(p["name"])}</h2><p class="cp-ps">{esc(p["sub"])}</p><ul>{rows}</ul>'
            f'<p class="cp-q"><i>“</i><span>{esc(p["quote"][0])}<b>{esc(p["quote"][1])}</b></span></p></aside>')
    g = d['grow']
    cards = ''.join(f'<article class="cp-pillar"><span class="cp-ico">{ICON(I[i])}</span><small>{esc(tag)}</small><h3>{esc(t)}</h3><p>{esc(x)}</p></article>' for i, tag, t, x in g['cards'])
    st = d['steps']
    steps = ''.join(f'<li><span class="cp-stepn">{n}</span><h3>{esc(t)}</h3><p>{esc(x)}</p></li>' for n, (t, x) in enumerate(st['items'], 1))
    w, f, bd = d['works'], d['fit'], d['band']
    return (hero(slug, d, card)
            + f'<section class="cp-sec"><div class="wrap">{center(g["pill"], g["h2"], g["sub"])}<div class="cp-pillars">{cards}</div></div></section>'
            + f'<section class="cp-sec alt"><div class="wrap">{center(st["pill"], st["h2"])}<ol class="cp-steps">{steps}</ol></div></section>'
            + f'<section class="cp-sec"><div class="wrap"><div class="cp-two"><div>{pill(w[0])}<h3>{esc(w[1])}</h3>{ul(w[2])}</div>'
            f'<div>{pill("Good fit")}<h3>{esc(f[1])}</h3>{ul(f[2])}</div></div></div></section>'
            + safety_section() + need_section(slug) + faq_section(slug)
            + f'<section class="cp-sec"><div class="wrap"><div class="cp-band">{pill(bd[0], "on-dark")}<h2>{esc(bd[1])}</h2><p>{esc(bd[2])}</p>{ctas(slug)}</div></div></section>')

RELATED = {'software-engineering': ('digital-marketing', 'Digital Marketing & Creative', 'Design, video editing and live Meta and TikTok ad campaigns.'),
           'digital-marketing': ('software-engineering', 'Software Engineering (Full-Stack Developer)', 'HTML, CSS, JavaScript, React, Node, Express and PostgreSQL.'),
           'kids': ('software-engineering', 'Software Engineering (Full-Stack Developer)', 'For teenagers and adults ready for a career programme.')}
def related_section(slug):
    r = RELATED.get(slug)
    if not r: return ''
    s, title, blurb = r
    return (f'<section class="cp-sec"><div class="wrap"><div class="cp-center"><h2>Explore another programme</h2></div>'
            f'<p style="text-align:center"><a href="{s}.html"><b>{esc(title)}</b></a>: {esc(blurb)} '
            f'<a href="index.html#courses">See all programmes</a> or <a href="hire.html">hire an OpenNerd graduate</a>.</p></div></section>')

def render(slug, ctx):
    body = {'software-engineering': lambda: render_standard(slug, SE),
            'digital-marketing': lambda: render_standard(slug, DM),
            'kids': lambda: render_kids(slug, KIDS)}[slug]()
    theme = {'software-engineering': SE, 'digital-marketing': DM, 'kids': KIDS}.get(slug, {}).get('theme', '')
    return f'<main id="main" class="cp {theme}">{body}{related_section(slug)}</main>'
