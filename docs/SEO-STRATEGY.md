# SEO Strategy: Online Coding & Digital Skills Training in Ghana

## 0. Read this first

This site is **OpenNerd's**: name, logo, contact details, registration link and brand colours are yours. Some **page content still comes from the reference company** it was built from (people, statistics, programme details, a few photos). Run `python3 tools/check.py` any time: it lists exactly what is left. The build will not make the site indexable until every item is replaced (`launch` + `stillTemplate` in `site.config.json`).

**Keyword volumes are not included.** I had no keyword-volume tool, and invented numbers would mislead you. Section 2 gives clusters and intent; Section 8 says how to get real volumes free in about an hour.

---

## 1. What the SERP looks like (searched Nov 2026: "coding bootcamp Accra Ghana")

Results were dominated by:
- **Free / sponsored programmes** (scholarship-funded bootcamps, NGOs, girls-in-tech schemes).
- **Scholarship and "apply now" blog posts** on opportunity aggregators.
- **"Best coding schools in Ghana" listicles** from third-party sites, which name several competing schools.
- Very few *paid* institutes' own pages.

**What this means for you**
1. Searchers use words like *free, scholarship, apply, fully funded*. If you offer any scholarship or payment plan, a dedicated page for it is your cheapest ranking opportunity.
2. Listicles are the gatekeepers. Getting included in "best coding schools in Ghana" pages (outreach, section 6) matters as much as your own rankings.
3. Little paid-bootcamp content exists, so specific pages (one per programme, with real curriculum, fees and outcomes) have room to win.

---

## 2. Keyword clusters (intent -> target page)

OpenNerd is **online, live, on weekends, priced in cedis and dollars, with 80% of tuition covered**. Those are your differentiators, so target "online" + "Ghana" and the funding angle, not a city.

| Cluster | Example queries (verify volume) | Intent | Page |
|---|---|---|---|
| Core | online coding bootcamp Ghana, learn coding online Ghana, tech training Ghana | Commercial | `index.html` |
| Weekend / part-time | weekend coding classes Ghana, coding course while working, learn to code on weekends | Commercial | `index.html`, `software-engineering.html` |
| Full stack | full stack developer course online Ghana, learn React and Node.js, web development course Ghana | Commercial | `software-engineering.html` |
| Digital marketing | digital marketing course online Ghana, learn Canva and Meta ads | Commercial | `digital-marketing.html` |
| Kids | coding classes for kids Ghana, online coding for children | Commercial | `kids.html` |
| Funding | coding scholarship Ghana, tech course tuition covered, pay in cedis | Commercial / high intent | home fees section; **new page: `scholarships`** |
| Career | how to become a software developer in Ghana, remote developer jobs from Ghana | Informational | Blog (section 5) |
| Employers | hire junior developers Ghana, hire software developers Ghana | Commercial (B2B) | `hire.html` |
| Brand | OpenNerd reviews, fees, registration | Navigational | Home |

Rules: one primary keyword per page, title and H1 distinct but aligned, never two pages targeting the same query.

---

## 3. What is already built (technical SEO)

- Unique title, meta description, canonical, Open Graph and Twitter tags on every page; a branded social-sharing image.
- JSON-LD: `EducationalOrganization`, `WebSite`, `FAQPage` (home); `Course` + `BreadcrumbList` (course pages). No street address is published, because you are online-only.
- Three course landing pages + a 404 page, linked from the navigation, homepage cards and footer. Content lives in `tools/course_pages.py`.
- `sitemap.xml`, `robots.txt`, web manifest, favicons, `_headers` (caching + security headers).
- Responsive WebP images with dimensions, lazy loading, self-hosted fonts with metric-matched fallbacks, hashed and minified CSS/JS.
- Lighthouse (mobile): performance 99-100, best practices 100, accessibility 95-96 (small white text on the orange; see `src/css/brand.css` for the one-line option that makes it 100), layout shift 0.
- `python3 tools/check.py` audits links, anchors, ids, headings, titles/descriptions, schema, sitemap, contact details and outside links.

## 3b. GEO: being found and quoted by AI search (built)

"GEO" here means generative-engine optimisation: making pages easy for ChatGPT, Claude, Perplexity, Google AI Overviews and Apple to find, understand and cite. It rests on the same basics as SEO plus clear, quotable facts. Built in:

- **Answer-first FAQs.** The homepage and every course page show real questions with short, complete answers, and send the same text as `FAQPage` data. Edit the course answers in `FAQS` in `tools/course_pages.py` whenever fees, dates or schedules change. The answers must stay true: AI engines repeat them.
- **One connected entity.** Every page carries Organization, WebSite and WebPage data that point at each other, plus Course (with online mode, workload, level, what is taught and who it is for), Service (hiring) and Breadcrumb data. The organisation lists its alternate name "OpenNerd Tech Academy", contact points, service area (Ghana) and programme catalogue. Fill in `social`, `sameAs` and `foundingYear` in `site.config.json` so engines can confirm the entity from other sources.
- **Honest freshness.** `dateModified` and the sitemap `lastmod` change only when a page's content really changes (state is kept in `tools/.lastmod.json`; commit it).
- **Crawler rules.** At launch, `robots.txt` explicitly welcomes the AI search and answer crawlers (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Applebot) and, by default, the training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot). To opt out of model training only, set `"aiTraining": "block"` in `site.config.json`.
- **`llms.txt` and `llms-full.txt`.** A plain-Markdown map of the site and all FAQ answers, generated on every build. This is a proposed convention that few engines confirm they read, so treat it as a cheap extra, not a ranking lever.
- **Location signals.** `hreflang="en-GH"`, Ghana region tags, Ghana as the service area, cedi prices and Ghana-specific titles. The site is online-only, so no street address or map is claimed.

What moves the needle more than any markup: get real mentions of OpenNerd on other sites (graduate stories, press, LinkedIn, local directories, school and employer partners), keep the facts identical everywhere, and publish the content plan in section 5, because AI engines quote pages that answer specific questions.

## 4. Conversion layer (built)

- Sticky mobile bar: **Call / WhatsApp / Apply now**.
- Every "Apply now" / "Join the waitlist" button opens your registration page (`registerUrl` in `site.config.json`) in the same tab.
- WhatsApp links open with a pre-filled, page-specific message; "Join an Orientation" opens a WhatsApp enquiry.
- The enquiry form (`apply.html`, linked from every "Apply now" / "Join the waitlist" button) posts to the backend set as `submitUrl` in `site.config.json` (`backend/server`). It never opens WhatsApp, and it shows an error rather than silently discarding a lead.
- Events fired (GA4/GTM when you add an ID): `click_call`, `click_whatsapp`, `click_email`, `click_register`, `click_social`, `click_apply`, `generate_lead`. Mark `click_register` and `generate_lead` as key events.
- Inputs are 16 px on mobile, tap targets are at least 44 px, and each phone number is its own tap-to-call link.

**Still needed from you:** a deployed backend for the form (see `backend/server/SETUP.md`), real programme content, outcomes with proof, genuine reviews and the next intake date.

---

## 5. Content plan (first 12 posts, one per fortnight)

1. Best coding schools in Ghana (honest comparison, includes you and competitors)
2. Coding scholarships and free coding courses in Ghana: what's real
3. How to become a software developer in Ghana with no degree
4. Software engineer salary in Ghana vs remote USD roles
5. Digital marketing vs front-end development: which should you learn first?
6. Is a coding bootcamp worth it in Ghana? Costs, timelines, outcomes
7. AI tools every Ghanaian professional should learn
8. Best laptops for programming in Ghana (by budget)
9. Coding for kids: what age to start and what to teach
10. Student success stories (real, with permission)
11. How to hire your first junior developer in Ghana
12. Demo Day recap (annual, with photos and video)

Each post: one target query, 1,200+ words of original material, author byline, internal links to the matching course page, and a CTA to request a call. Refresh posts 1, 2 and 6 every 6 months.

---

## 6. Local SEO and authority

> **Note: OpenNerd now runs fully online.** Skip the Google Business Profile steps that need a physical address (a street address, opening hours, "visit us"). Focus instead on directories, "best coding schools in Ghana" listicles, reviews on your own site and social profiles, partner links and PR. Target "online" + "Ghana" keywords, not "Accra".

1. **Reviews**: ask every graduate for a public review (Google, Facebook, LinkedIn) and show real ones on the site. A Google Business Profile needs a physical address, so skip it while OpenNerd is online-only.
2. **Name and phone consistency**: name, phone and email must be identical on the site, Facebook, LinkedIn, Instagram and directories. Put your real values in `site.config.json`; the footer follows.
3. **Directories & listicles**: pitch inclusion to "best coding schools in Ghana" authors; list on Ghana business directories, Jobberman/education listings, tech community pages, university career pages.
4. **Partner links**: every employer, university or NGO partner should link to you from their own site.
5. **PR**: Demo Day, scholarships and graduate-hiring stories pitched to Ghanaian tech media (citinewsroom, Joy, TechCabal-style outlets).
6. **YouTube**: each video titled with the target query, with a link to the matching course page in the description.

---

## 7. 90-day plan

| Weeks | Actions |
|---|---|
| 1 | Replace all template data and copy; set `stillTemplate:false`, `launch:true`; deploy; submit `sitemap.xml` in Search Console; verify domain; create GA4 + mark `generate_lead` |
| 1–2 | Make name/phone/email consistent everywhere; request first 10 reviews |
| 2–4 | Write real curriculum/outcome content for each course page; publish scholarships & payment-plans page; Rich Results Test on home and one course page |
| 4–8 | Publish posts 1–4; outreach to 20 listicle/directory owners; add a testimonials page with real names |
| 8–12 | Posts 5–6; review Search Console queries, rewrite titles for pages with impressions but low CTR; add pages for queries you didn't expect |

## 8. Measuring

- **Search Console**: impressions, clicks, average position per page and query; coverage/indexing; Core Web Vitals.
- **Real keyword volumes (free)**: Google Keyword Planner (free Ads account, no spend), Search Console after 4 weeks, Google Trends for comparisons, "People also ask" and autocomplete on each cluster in section 2.
- **KPIs**: organic sessions, leads (`generate_lead`) by source, call/WhatsApp clicks, ranking for 10 tracked queries.
- Re-run Lighthouse after any template change; keep performance ≥ 90 on mobile.

## 9. Launch checklist

- [ ] `site.config.json`: your real domain, the six `social` profile links, GA4 ID; confirm the WhatsApp number is the one you answer
- [ ] Page copy, photos, logo, stats in `src/pages/` replaced with your own, and every claim verifiable
- [ ] `"stillTemplate": false`, `"launch": true`, then `python3 tools/seo.py`
- [ ] Host with HTTPS; enable clean URLs and gzip/brotli; deploy `_headers` (Netlify/Cloudflare) or equivalent
- [ ] `apply.html` form: deploy `backend/server`, set `submitUrl` in `site.config.json`, rebuild, and test a real submission
- [ ] Submit sitemap; test with Rich Results Test and PageSpeed Insights
- [ ] Add a privacy policy page (the apply form collects personal data) and a cookie notice if you enable analytics
- [ ] Read every FAQ answer on the course pages and the homepage; correct anything that is not true today
- [ ] Course fees and the 80% coverage claim on the site are confirmed correct

## 10. Optimisation pass (Dec 2026)
- Course pages now use the keyword-rich H1 from the `SEO` block in `tools/seo.py` (it was defined but never applied).
- Homepage title now names Ghana and the two course areas.
- `robots.txt` no longer disallows `/apply.html`, so crawlers can read its `noindex` tag (a Disallow hides it). `/api/` and `/admin/` stay blocked.
- More AI crawlers listed (search: DuckAssistBot, MistralAI-User, Amazonbot; training: Meta-ExternalAgent, cohere-ai).
- `about.html` is typed `AboutPage` in the schema graph.
- Each course page links to a related programme, All programmes and Hire (internal linking).
- `llms-full.txt` now carries each course's key facts (schedule, fee, cohort) and curriculum phases, not just FAQs.
- Fixed a content conflict: the Kids page said "8 and 16" in one place and 8–14 everywhere else.
