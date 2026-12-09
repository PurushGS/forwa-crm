# CRMs in the Indian market: competitive research and v0.1 recommendations

*Prepared 9 Dec 2026 for GrowthSchool's in-house CRM (Forwa CRM). Companion data file: `indian-crm-research.json`.*

**How to read this.** Section 1 is the short version. Section 2 profiles each competitor. Section 3 lists features with a verdict on each. Section 4 covers personas and RBAC. Section 5 lists what we should not copy. Sources are linked inline. Wherever review sites, resellers and vendors disagree, the report says so. Anything not verified is marked **unknown**. Most pricing figures come from aggregators or resellers rather than the vendor's own page, so treat them as indicative.

**Method.** Public web only: vendor product, pricing and help-centre pages, plus G2, Capterra, Software Advice, GetApp and press coverage. No logins, no accounts, no forms submitted. G2 pages are partly gated, so review-theme counts come from G2 summaries as quoted in search results.

---

## 1. Executive summary: 10 takeaways

1. **The Indian edtech CRM market is won on lead *velocity*, not CRM breadth.** LeadSquared's flagship edtech proof point is upGrad cutting lead response time from 36 hours to 30 minutes ([case study](https://www.leadsquared.com/case-studies/upgrad-reduces-lead-response-tat)). Its main edtech pitch is rule-based auto-distribution with alerts ([edtech page](https://www.leadsquared.com/edtech-crm)). So **auto-assignment (round-robin) and a "first-touch" timestamp belong in v0.1**, not later.
2. **Every leader treats telephony and WhatsApp as integrations, not home-grown stacks.** LeadSquared plugs into Exotel, Tata Tele, Airtel and Interakt ([telephony connectors](https://help.leadsquared.com/category/integrations-apps/telephony-integrations), [WhatsApp connector](https://help.leadsquared.com/whatsapp-business-messaging-connector/)). Zoho, Freshsales and Vtiger use Exotel and Ozonetel plugins ([Exotel–Zoho](https://developer.exotel.com/docs/integrations/zoho-crm), [Exotel–Freshsales](https://developer.exotel.com/docs/integrations/freshsales), [Vtiger–Ozonetel](https://www.vtiger.com/integrations/ozonetel-integration/)). Superleap's G2 reviewers praise its Ameyo dialer sync ([G2](https://www.g2.com/products/superleap/reviews)). **Do not build telephony.** Build a clean "call activity" object, and in v0.2 connect one provider through webhooks.
3. **Speed is the #1 complaint about the market leader.** LeadSquared's G2 themes include slow loading and slow performance with large datasets ([G2](https://www.g2.com/products/leadsquared-sales-crm/reviews)). Meritto ([Software Advice](https://www.softwareadvice.com/crm/comprehensive-admission-suite-profile/)) and Vtiger ([Capterra](https://www.capterra.com/p/112491/vtiger-CRM/)) draw the same complaint. Our exit criterion of p95 list load under 400 ms at 1M leads is a real differentiator. Protect it.
4. **Complexity is the #2 complaint.** Zoho has 68 G2 mentions of complexity and 49 of poor interface design ([G2 via search](https://g2.com/products/zoho-crm/reviews?page=2)). Salesforce "needs a dedicated admin" ([Capterra](https://www.capterra.com/p/61368/Salesforce/reviews/?page=17)). LeadSquared users describe a steep learning curve and say they lean on the account rep. **Keep counsellor screens to a few verbs**: call, WhatsApp, disposition, next follow-up, stage.
5. **Per-seat pricing with onboarding fees and tier cliffs is the common trap.** HubSpot Professional costs ₹7,497 per seat per month plus ₹1.25 lakh mandatory onboarding ([HubSpot INR pricing](https://www.hubspot.com/pricing/sales?currencyCode=INR)). Reviewers also report contact-tier auto-upgrades ([Trustpilot](https://uk.trustpilot.com/review/hubspot.com?page=6)). Kylas wins Indian SMBs with flat, unlimited-user pricing ([techimply](https://www.techimply.com/profile/kylas)). Owning our CRM removes this tax. Never re-create it internally through seat-based thinking.
6. **The right RBAC model is roles × scope (own / team / all), plus field-level masking for phone numbers.** This is the converged design: Freshsales calls it "Scope" vs "Roles" ([Freshsales](https://support.freshsales.io/support/solutions/articles/216843-how-to-manage-user-permission-and-data-access-in-freshsales)), HubSpot uses owned / team / all ([HubSpot KB](https://knowledge.hubspot.com/records/assign-access-to-records)), and Zoho uses roles (data) vs profiles (actions) ([Zoho](https://www.zoho.com/crm/help/security/)). v0.1 has "own" and "all". **Add teams and team scope in v0.1.** Salesforce-style sharing rules can wait.
7. **Lead theft and export abuse are an Indian edtech reality, so gate export and audit it.** In LeadSquared a Sales User sees only their own leads and cannot run campaigns ([LeadSquared roles](https://help.leadsquared.com/?p=4073)). Restrict CSV export to admin and manager in v0.1, and log every export.
8. **The edtech funnel extends past "Won": application, payment, enrolment.** Meritto sells the whole journey (form builder, application manager, payment manager, loan connect, DocVerify) ([meritto.com](https://www.meritto.com)). GrowthSchool sells short-cycle cohort programs, so we need **payment-link and payment-status sync from Razorpay or Cashfree (v0.2)**. We do not need a university application portal.
9. **AI-native is now the competitive frame, and our MCP server is a genuine edge.** Superleap (our current vendor, which lists GrowthSchool among its testimonials) raised ₹36 crore pitching AI agents that qualify, follow up and update records ([Inc42](https://inc42.com/buzz/ai-native-crm-startup-superleap-bags-₹36-cr-led-by-peak-xvs-surge/), [superleap.com](https://www.superleap.com)). Meritto launched "Mio AI" agents ([CXOToday](https://cxotoday.com/media-coverage/meritto-launches-mio-ai-the-autonomous-agent-suite-purpose-built-for-education/)). With MCP and a clean API, we can get the same leverage from off-the-shelf agents. Every AI write must be audited as an AI actor.
10. **Compliance is arriving.** The DPDP Rules were notified on 13 Nov 2025, and the core fiduciary duties (notice, security, breach intimation, data-principal rights) apply from about 13 May 2027 ([Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/)). WhatsApp moved to per-message pricing on 1 Jul 2025 ([Meta](https://developers.facebook.com/docs/whatsapp/pricing)). **Capture consent, source and opt-out fields from day one (v0.1, S)**, so the 2027 erasure and consent work is a feature build, not a data archaeology project.

---

## 2. Competitor profiles

Scores: **edtech fit** runs from 1 (poor) to 5 (purpose-built for Indian edtech inside sales).

### 2.1 LeadSquared (India, Bengaluru): edtech fit 5/5
- **Positioning:** a "sales execution" CRM and marketing automation platform for high-velocity B2C, especially edtech, BFSI and healthcare. It calls itself the "#1 EdTech CRM", which is a vendor claim ([edtech page](https://www.leadsquared.com/edtech-crm)). Named edtech customers include BYJU's, Scaler, upGrad and Cuemath (same page). The upGrad case study reports TAT falling from 36 hours to 30 minutes ([link](https://www.leadsquared.com/case-studies/upgrad-reduces-lead-response-tat)).
- **Flagship features:**
  - Multi-source lead capture (ads, web, phone, offline, app installs).
  - **Distribution Engine** with round-robin, weighted and load/capacity-based routing, skipping unavailable or over-limit reps, plus a fallback user ([help: weighted](https://help.leadsquared.com/distribution-engine-how-weighted-distribution-works/), [product updates](https://help.leadsquared.com/news/product-updates-distribution-engine/), [distribution page](https://www.leadsquared.com/distribution-engine/)).
  - **Converse** omnichannel chat with WhatsApp through BSP connectors ([Converse](https://help.leadsquared.com/?p=15155)).
  - Telephony connectors (Exotel and others) ([category](https://help.leadsquared.com/category/integrations-apps/telephony-integrations), [Exotel UTC connector](https://support.exotel.com/support/solutions/articles/3000111960-exotel-leadsquared-utc-connector)).
  - Mobile CRM with **offline forms**, check-in/check-out, geo-tracking and geofenced check-ins for field teams ([mobile help](https://help.leadsquared.com/?p=8658), [field force](https://leadsquared.com/field-force-automation-software)).
- **What users love:** lead management and ease of use, with 34 and 27 mentions in G2's Freshsales comparison ([G2 compare](https://www.g2.com/compare/freshsales-vs-leadsquared-sales-crm)). Also distribution and mobile.
- **Top complaints:**
  - Slow loading (about 12 mentions) and slow performance on large datasets (about 10) ([G2](https://www.g2.com/products/leadsquared-sales-crm/reviews)).
  - A steep learning curve and an overly complex interface, especially on mobile.
  - Slow support responses.
  - Lag with large workflows and multiple tabs ([AWS Marketplace reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-6yhsrr4nzve5g)).
  - "Complex for a small team" ([Capterra](https://www.capterra.com/p/130199/LeadSquared/reviews/)).
- **Pricing:** per user per month. Aggregators conflict: Lite $15–25, Pro $50, Super $100 ([G2 pricing](https://g2.com/products/leadsquared-sales-mobile-crm/pricing), [Software Advice](https://www.softwareadvice.com/lead-nurturing/leadsquared-profile/)). LeadSquared's own sales pricing shows Sales Pro at $60 per user per month annually ([pricing](https://leadsquared.com/sales-crm-pricing)). Education plans are tiered by enrolment range ([education pricing](https://www.leadsquared.com/us/education/education-crm-pricing/)). Telephony and WhatsApp are billed by the provider.
- **Awards:** self-reported 2025 awards include Crozdesk Trusted Vendor of the Year, Power Product of the Year and LendTech Best Lending CRM, plus a 2021 G2 High Performer: Enterprise ([our story](https://www.leadsquared.com/our-story)). No 2024–25 G2 Leader badge was verified (**unknown**). G2 rating 4.5/5 from about 300 reviews.
- **RBAC model:**
  - Four fixed roles: Admin, Marketing User, Sales Manager, Sales User. Custom roles cannot be created ([roles](https://help.leadsquared.com/?p=4073)).
  - **Permission templates**, up to 50, apply at user, role or sales-group level, on select plans only ([templates](https://help.leadsquared.com/permission-templates/)).
  - **Sales groups** grant team leads visibility beyond their own leads ([sales groups](https://help.leadsquared.com/access-control-sales-users-groups/)). Alternatively, a reporting-manager hierarchy controls access.
  - By default, Sales Users see only the leads they own.

### 2.2 Zoho CRM (India, Chennai): edtech fit 3/5
- **Positioning:** a broad, customisable, value-priced CRM suite with a huge ecosystem. It is 4.1/5 on G2 from about 2,900 reviews and 4.3 on Capterra from about 7,000 ([G2](https://g2.com/products/zoho-crm/reviews?page=2), [Capterra](https://capterra.com/p/155928/Zoho-CRM/reviews/)).
- **Flagship features:** modules and fields, Blueprint process enforcement, assignment rules, territories, Zia AI, deep Zoho suite integration, and telephony through Exotel and others ([Exotel–Zoho](https://developer.exotel.com/docs/integrations/zoho-crm)). Field-level security can hide fields such as bank details ([role-based security](https://www.zoho.in/crm/role-based-security.html?src=ftrs)).
- **What users love:** customisation, price-to-value, and the suite.
- **Top complaints:** complexity (68), not user-friendly (52), limited customisation (61, which contradicts the "loves"), poor interface design (49), and slowness ([G2 via search](https://g2.com/products/zoho-crm/reviews?page=2)). Users say "you almost always need a developer" for changes ([Capterra](https://www.capterra.com/p/155928/Zoho-CRM/reviews/?page=2)).
- **Pricing (INR, per user per month, annual, ex-GST, reseller-reported):** Free for 3 users, Standard ₹800, Professional ₹1,400, Enterprise ₹2,400, Ultimate ₹2,600 ([itforsme](https://itforsme.in/pricing/zoho-crm-india), [Vedain](https://vedain.com/blog/hubspot-vs-zoho-crm-vs-freshsales-which-is-cheapest-for-a-10-person-sales-team-i)).
- **Awards:** Gartner SFA Magic Quadrant **Visionary** in 2024 and 2025, and Gartner MQ CRM Sales Platform **Challenger** in 2026. Forrester Wave Strong Performer (2025), Nucleus Value Matrix Leader, Postman Developers' Choice (2025) and Forbes Best CRM (2024, 2025) ([Zoho awards](https://www.zoho.com/crm/awards.html)). Also in the G2 Fall 2025 CRM Grid Leader quadrant ([Salesforce-hosted G2 report](https://www.salesforce.com/en-us/wp-content/uploads/sites/4/documents/reports/sales/g2-salesforce-sales-cloud-grid-report-crm-fall-2025.pdf)).
- **RBAC model:** this is the reference design.
  - **Roles** (a hierarchy that decides what data you see) are separate from **profiles** (what actions you can take).
  - Superiors see subordinates' data.
  - Data-sharing rules have a "Superiors Allowed" option, and "Share data with peers" exists.
  - **Territories** grant access by region, product or segment.
  - Administrator profiles see everything ([data security types](https://help.zoho.com/portal/en/kb/crm/security-control/data-security-types/articles/data-security-types), [overview](https://www.zoho.com/crm/help/security/)).

### 2.3 Zoho Bigin (India): edtech fit 2/5
- **Positioning:** a pipeline-first micro-CRM for teams "moving off spreadsheets". Around 70% of its Indian customers had never used a CRM before ([Bigin](https://www.bigin.com/en-in)). It is now adding team pipelines ([CXOToday](https://cxotoday.com/media-coverage/bigin-zohos-crm-for-small-businesses-grows-74-yoy-introduces-team-pipelines/)).
- **Features:** visual pipelines, web forms, workflows, mobile, and an upgrade path to Zoho CRM ([Capterra](https://capterra.in/software/204998/bigin-by-zoho-crm)).
- **Complaints:** advanced features are limited.
- **Pricing:** Express is ₹400 per user per month, annual (official clarification: [Bigin India pricing](https://www.bigin.com/articles/bigin-india-pricing-clarification.html)). Premier is about ₹720 (aggregator).
- **Awards:** **unknown**.
- **Relevance:** a good model of *simplicity* (the "Sheets-replacement" experience), but too thin for millions of leads.

### 2.4 Freshsales (Freshworks, India/US): edtech fit 3/5
- **Positioning:** an easy-to-use, AI-assisted (Freddy) sales CRM for SMB and mid-market, with built-in phone, chat and email.
- **Features:** built-in phone from Growth upward, territory management (Pro and up), contact scoring (Pro), and field-level permissions, custom modules and sandbox (Enterprise only) ([official pricing](https://www.freshworks.com/crm/pricing/)). Freddy AI forecasting and lead scoring sit in the top tiers ([Capterra pricing](https://www.capterra.com/p/155563/Freshsales/pricing/)).
- **Loves:** an intuitive interface. G2 rates it 4.5 from about 1,200 reviews, with a support score of 8.8 ([G2](https://www.g2.com/products/Freshsales/reviews)).
- **Complaints:** missing features (47) and limited features (32). Reporting and workflows have a steep learning curve (25), and native integrations are limited (same source).
- **Pricing:** $9, $39 or $59 per user per month on annual billing ([freshworks.com](https://www.freshworks.com/crm/pricing/)). INR figures vary by source.
- **Awards:** Freshworks calls itself the G2 SMB CRM segment leader (undated) ([Freshworks](https://freshworks.com/crm/g2-smb-grid)).
- **RBAC model:** **Roles** (actions) × **Scope** (record visibility: three default scopes, including territory scope) ([Freshsales help](https://support.freshsales.io/support/solutions/articles/216843-how-to-manage-user-permission-and-data-access-in-freshsales)). Territory hierarchy runs parent → child ([help](https://crmsupport.freshworks.com/support/solutions/articles/50000009235-what-is-territory-hierarchy-and-how-can-i-enable-it-)). Field permissions per role are editable, read-only or hidden ([help](https://crmsupport.freshworks.com/support/solutions/articles/50000002413-how-to-configure-field-permissions-for-roles-)).

### 2.5 Meritto, formerly NoPaperForms (India, Gurugram): edtech fit 5/5 for institutions, 3/5 for B2C cohort edtech
- **Positioning:** "The AI Operating System for Student Enrollments", covering inquiry, application, admission, payment and enrolment for more than 1,000 institutions ([meritto.com](https://www.meritto.com)).
- **Flagship features:**
  - Education CRM with **smart lead distribution by programme, campus, language or performance**.
  - Application form builder and application manager, plus a student portal.
  - Payment Cloud and **Loan Connect** (Collexo).
  - WhatsApp Business API, Echo live counselling chat, Amplify voice broadcasts.
  - GD/PI scheduling, DocVerify, merit lists.
  - Niaa and **Mio AI** autonomous agents ([CXOToday](https://cxotoday.com/media-coverage/meritto-launches-mio-ai-the-autonomous-agent-suite-purpose-built-for-education/)).
  - An "Admissions On The Go" mobile app.
- **Loves:** reminders, and counsellor performance reports ([Software Advice](https://www.softwareadvice.com/crm/comprehensive-admission-suite-profile/)).
- **Complaints:** occasional lag, and slow report downloads (same source).
- **Pricing:** quote-only. A competitor claims it charges per application ([LeadSquared](https://www.leadsquared.com/industries/education/nopaperforms-alternatives/)). FitGap lists $8,000 a year (both **unverified**).
- **Awards:** NoPaperForms was in the Deloitte Technology Fast 50 India 2024 ([Business Standard](https://business-standard.com/content/press-releases-ani/nopaperforms-wins-deloitte-s-2024-technology-fast-50-india-award-again-124122000740_1.html)). Entrepreneur India Hottest Startup and IDA Startup of the Year are undated ([about](https://www.meritto.com/about-us)).
- **RBAC:** **unknown** (not publicly documented).

### 2.6 Kylas (India): edtech fit 3/5
- **Positioning:** an SMB sales CRM with **flat, unlimited-user pricing**.
- **Features:** leads, deals, pipelines, workflows, built-in WhatsApp, field-sales tracking, a mobile app and an API ([G2](https://www.g2.com/products/kylas-sales-crm/discuss), [techimply](https://www.techimply.com/profile/kylas)).
- **Loves:** easy customisation and automation of reminders ([Capterra](https://www.capterra.com/p/210630/Kylas/)).
- **Complaints:** reporting is not advanced enough, and the brand is less known.
- **Pricing:** Elevate is about ₹12,999 or $250 per month **for the organisation**, with unlimited users and 100k records. There is a free tier of about 1,000 records, and field-sales add-ons cost about $10 per user (aggregators; sources conflict: [techimply](https://www.techimply.com/profile/kylas), [fitgap](https://us.fitgap.com/products/kylas-sales-crm)).
- **Awards:** Gartner Digital Markets "Category Leader" (GetApp 2025) ([Kylas blog](https://kylas.io/blog/kylas-sales-crm-getapp-category-leader-2025)) and FinancesOnline Rising Star (2021), both self-reported.
- **RBAC:** **unknown** in detail.

### 2.7 TeleCRM (India): edtech fit 3/5
- **Positioning:** a calling-first, WhatsApp-first CRM for Indian MSMEs. Agents call from their own phones, with calls auto-recorded and tracked ([telecrm.in](https://telecrm.in)).
- **Features:** 1-click "who to call next" dialer, callback scheduling, WhatsApp API with templates, chatbots and broadcasts, lead capture from FB/IG, IndiaMART, Justdial and 16+ portals, auto-assignment, leaderboards and role-based access (same page).
- **Loves:** lead management and WhatsApp campaigns ([G2](https://www.g2.com/products/telecrm/reviews)).
- **Complaints:** thin reviews. Prospeo, which has a commercial interest, reports WhatsApp reliability problems, inconsistent support and shallow reporting ([Prospeo](https://prospeo.io/s/telecrm-pricing-reviews-pros-and-cons)).
- **Pricing:** about ₹599–1,049 per user per month, with Meta WhatsApp charges extra ([Software Advice](https://www.softwareadvice.com/crm/telecrm-profile/), [Prospeo](https://prospeo.io/s/telecrm-pricing-reviews-pros-and-cons)).
- **Awards:** **unknown**.

### 2.8 Superleap (India, Bengaluru): our current vendor, edtech fit 4/5
- **Positioning:** an "AI-native CRM for Indian enterprise revenue teams", with four layers: SuperOS (data), SuperSense (conversation intelligence), **SuperAgents** (enrich, qualify, nurture and audit leads, human-in-the-loop) and Voice AI ([superleap.com](https://www.superleap.com)).
- **Customers and scale:** Aakash, Cuemath, Jain University, Razorpay, Cars24, and **GrowthSchool** (testimonial). It reportedly migrated about 5,000 Aakash counsellors across 400 locations in under 60 days (company-sourced, unverified) ([Entrepreneur India](https://india.entrepreneur.com/business-news/superleap-raises-inr-36-cr-in-pre-series-a-led-by-peak-xvs-surge)).
- **Funding:** ₹36 crore pre-Series A led by Peak XV's Surge ([Inc42](https://inc42.com/buzz/ai-native-crm-startup-superleap-bags-₹36-cr-led-by-peak-xvs-surge/)).
- **Features:** real-time lead assignment and distribution, custom objects, workflows, dashboards, 100+ integrations, an MCP offering, and mobile apps.
- **Reviews:** too few to be meaningful. G2 shows 4.3 from 2 reviews. Reviewers praise real-time call recordings and Ameyo dialer sync, and criticise **global lead search**, limited integrations and complicated report building ([G2](https://www.g2.com/products/superleap/reviews)).
- **Pricing:** not published ("transparent pricing", no figures).
- **Awards:** none listed.

### 2.9 Vtiger (India, Bengaluru): edtech fit 2/5
- **Positioning:** an affordable all-in-one CRM (sales, marketing, help desk) with an open-source heritage.
- **Features:** pipelines, workflows, a "Calendar Pro"-style activities view, and telephony through Exotel and Ozonetel ([Vtiger–Exotel](https://help.vtiger.com/article/147960422-Exotel-Telephony-Gateway), [Ozonetel](https://www.vtiger.com/integrations/ozonetel-integration/)).
- **Loves:** value for money, a generous free tier, and lower-tier features.
- **Complaints:** slow responses, a bare-bones mobile app, and advanced features that need extra spend or developers ([Capterra](https://www.capterra.com/p/112491/vtiger-CRM/), [Software Advice](https://www.softwareadvice.com/crm/vtiger-crm-profile/)).
- **Pricing:** One Pilot is free; Growth is $12, Professional $30 and Enterprise $42 per user per month.
- **Awards:** **unknown**. Rated about 4.3/5 from about 340 reviews.

### 2.10 Kapture CX (India, Bengaluru): edtech fit 2/5
- **Positioning:** a **service/CX** platform (omnichannel ticketing, agent assist, self-service, field service), not a sales CRM ([G2 features](https://www.g2.com/products/kapture-cx/features), [YourStory](https://yourstory.com/2024/09/kapture-cx-redefining-indias-customer-experience-landscape)).
- **Relevance to us:** post-enrolment learner support, not acquisition.
- **Pricing:** from about $39 per user per month (listing).
- **Awards:** Gartner Peer Insights Customers' Choice 2025 for CRM Customer Engagement Center (self-reported), and SaaSworthy Most Popular CRM Q1 2023 ([LatestLY](https://www.latestly.com/agency-news/business-news-kapture-cx-rewarded-with-most-popular-software-in-crm-for-q1-2023-and-featured-in-the-best-of-software-2023-list-4978043.html)). Capterra rates it 4.2 from 40 reviews.

### 2.11 Salesforce (US): edtech fit 3/5 (Education Cloud is aimed at institutions)
- **Positioning:** the enterprise platform default.
  - G2 2025 Best Software: Salesforce Sales Cloud was the #1 product overall ([G2 news](https://company.g2.com/news/g2s-2025-best-software-awards)).
  - Gartner SFA Magic Quadrant 2025 Leader ([Salesforce](https://www.salesforce.com/sales/resources/gartner-mq-leader-sfa-2025/)).
- **Features:** anything, given an admin and partners. Education Cloud covers recruitment and admissions ([pricing](https://www.salesforce.com/in/education/pricing/)).
- **Complaints:** needs a dedicated admin, small changes require hiring help, costs rise quickly once add-ons are needed, and it is hard for small teams ([Capterra](https://www.capterra.com/p/61368/Salesforce/reviews/?page=17)).
- **Pricing:** USD per user per month on the India page: Starter $25, Pro $100, Core $195, Advanced $395, Max $550 ([salesforce.com/in](https://www.salesforce.com/in/sales/pricing/)). Education Cloud editions run around $350 or more per user per month.
- **RBAC model:** the gold standard, and the most complex.
  - **Organisation-wide defaults** set the baseline, using least privilege.
  - The **role hierarchy** opens records upward.
  - **Sharing rules** can only widen access.
  - **Profiles plus permission sets** control object CRUD.
  - **Field-level security** is enforced on every entry point, including the API ([Trailhead](https://trailhead.salesforce.com/en/content/learn/modules/data_security/data_security_overview), [dev blog](https://developer.salesforce.com/blogs/2017/04/salesforce-data-security-model-explained-visually)).

### 2.12 HubSpot (US): edtech fit 2/5
- **Positioning:** an inbound marketing and CRM suite. Its free CRM is well liked. Sales Hub was the #1 Sales Product in G2's 2024 Best Software ([HubSpot news](https://www.hubspot.com/company-news/hubspot-ranks-1-in-sales-and-marketing-in-g2s-2024-best-software-awards)).
- **Complaints:**
  - A steep price curve from Starter to Professional.
  - Contact-tier auto-upgrades locked into contracts.
  - Feature gating ([Capterra](https://www.capterra.com/p/152373/HubSpot-CRM/reviews/3611933/), [Trustpilot](https://uk.trustpilot.com/review/hubspot.com?page=6)).
- **Pricing (official INR):** Starter from ₹585 per seat, Pro ₹7,497 per seat plus ₹1.25 lakh onboarding, Enterprise ₹12,500 per seat plus ₹2.92 lakh onboarding ([HubSpot](https://www.hubspot.com/pricing/sales?currencyCode=INR)). Marketing contacts are billed separately. That is bad for us: we would be paying for millions of leads.
- **RBAC model:**
  - Per object, record access is **All / Team / Owned-only**, with an optional "unassigned" checkbox.
  - Team scope requires Pro or Enterprise.
  - Users on several teams see the union of those teams.
  - Workflows and the API without a user ID bypass these permissions ([KB](https://knowledge.hubspot.com/records/assign-access-to-records)).

### 2.13 Interakt (India; Jio Haptik): WhatsApp-first, edtech fit 3/5 as an add-on
- **Positioning:** an official WhatsApp API BSP with a shared team inbox, catalogs, payments, bots and broadcasts, aimed mainly at D2C and e-commerce ([pricing](https://www.interakt.shop/pricing/?currency=INR)).
- **Pricing:** Growth ₹2,499 per month and Advanced ₹3,499 per month, plus tax and Meta per-message fees with a markup.
- **Integration:** has a native LeadSquared integration ([help](https://help.leadsquared.com/leadsquared-whatsapp-integration-with-interakt/)).
- **Ratings:** G2 4.5 from 66 reviews.

### 2.14 WATI (HK/India): WhatsApp-first, edtech fit 4/5 as an add-on
- **Positioning:** an omnichannel shared inbox, no-code chatbots, broadcasts and in-chat payments. It has an explicit **education** solution covering admissions reminders and student engagement ([WATI education](https://www.wati.io/en/education/)).
- **Pricing:** India from about ₹1,999 per month, plus a 12–20% markup on Meta rates. Growth is limited to 3 users (vendor and competitor blogs).
- **Ratings:** G2 4.6 from 481 reviews ([G2](https://www.g2.com/compare/wati-vs-gallabox)).
- **Complaints:** premium automation costs extra.

### 2.15 Gallabox (India, Bengaluru): WhatsApp-first, edtech fit 3/5 as an add-on
- **Positioning:** a shared inbox, WhatsApp Flows and bots, and a **native Razorpay, Stripe and Cashfree payment-link** integration through OAuth ([Razorpay app store](https://razorpay.com/app-store/gallabox), [docs](https://docs.gallabox.com/integrations/payment-gateways/overview)).
- **Pricing:** about $89 per month entry.
- **Ratings:** G2 4.6 from 169 reviews.

### 2.16 Market context
- **WhatsApp economics.** Meta has charged per delivered template message since 1 Jul 2025. In India, marketing messages cost about ₹0.86 and utility about ₹0.12–0.13 (July 2025). Service replies are free, and India marketing rates rose again in Jan 2026 ([Meta](https://developers.facebook.com/docs/whatsapp/pricing), [WATI](https://support.wati.io/en/articles/11561662-message-based-pricing-all-you-need-to-know)). Implication: **utility follow-ups are cheap and broadcasts are not**. The CRM should make 1:1 utility and service conversations easy, not push mass marketing.
- **Telephony.** In the Exotel click-to-call pattern, the agent's phone rings first, then the lead's. The call log and recording URL are posted back to the CRM by webhook ([Exotel docs](https://developer.exotel.com/docs/integrations/freshsales), [Frappe CRM Exotel](https://docs.frappe.io/crm/exotel)). This maps cleanly onto our inbound webhooks and activity timeline.
- **DPDP.** Rules notified 13–14 Nov 2025. Consent-manager provisions start around Nov 2026, and core obligations including erasure and data-principal rights from around 13 May 2027 ([Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/), [PIB](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf)).

### 2.17 Summary matrix (edtech-relevant capabilities)

| | Lead routing | Telephony | WhatsApp | Lead scoring | Mobile | Offline/field | Payments | Pricing model |
|---|---|---|---|---|---|---|---|---|
| LeadSquared | strong | strong (connectors) | strong (Converse+BSPs) | unknown | strong | strong | unknown | per user |
| Zoho CRM | strong | strong (Exotel etc.) | basic | strong (Zia/rules) | strong | basic | basic | per user |
| Bigin | basic | basic | basic | none | basic | none | none | per user, cheap |
| Freshsales | basic | strong (built-in) | unknown | basic | basic | unknown | none | per user |
| Meritto | strong | basic | strong | unknown | basic | none | strong | quote / per application |
| Kylas | unknown | unknown | strong | unknown | basic | strong (add-on) | none | flat per org |
| TeleCRM | basic | strong (SIM) | strong | unknown | strong | unknown | none | per user |
| Superleap | strong | strong (Ameyo, Voice AI) | unknown | unknown | basic | unknown | unknown | unpublished |
| Vtiger | basic | basic | unknown | basic | basic (weak) | none | none | per user |
| Salesforce | strong | strong (partners) | basic (partners) | strong | strong | strong | basic | per user, expensive |
| HubSpot | basic (Pro+) | basic | basic | strong (Pro+) | strong | none | basic | per seat + contacts + onboarding |
| WATI / Interakt / Gallabox | basic (chat assignment) | none | strong | none | basic | none | strong (Gallabox, Interakt) | per workspace + Meta fees |

---

## 3. Feature recommendations for Forwa CRM

Legend:
- **Verdict:** v0.1 (build now), v0.2 (next 1–2 weeks), Later, or Don't (integrate or buy instead, or never).
- **Effort:** S is under 2 days, M is 2–7 days, L is more than a week, for 2–3 engineers working with AI agents.

The JSON file carries 45 of these features with competitor coverage. It leaves out a few low-insight or already-planned rows (kanban, saved views, email/SMS, marketplace portals, own WhatsApp inbox, dialer, webhook log UI, sandbox, admin audit log, territories), or folds them into other rows (invoicing and EMI are combined). The judgement calls are the v0.1 additions. Each one is small, and each removes a reason for counsellors to keep a spreadsheet open.

### 3.1 Capture
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Source and UTM attribution fields (first and last touch, campaign, ad set) | **v0.1** | S | Marketing cannot judge ad spend without it, and it is painful to backfill later. | All leaders; HubSpot strongest |
| Meta Lead Ads and Google lead-form native connectors | **v0.2** | M | Most edtech leads come from Meta forms. Today a webhook plus Zapier or Pabbly covers it; a native connector removes the middleman. | LeadSquared, TeleCRM, Zoho, HubSpot |
| Re-enquiry handling (a duplicate submission logs a "re-enquired" activity, bumps the lead and notifies the owner) | **v0.1** | S | Re-enquiries are the hottest leads in edtech. Our dedupe currently just merges silently. | LeadSquared and Meritto (degree unknown) |
| Hosted web-form or landing-page builder | **Don't** | L | Marketing already has page tools. Post to our webhook instead. | LeadSquared, HubSpot, Meritto |
| Indian marketplace portals (IndiaMART, Justdial) | **Don't** | M | Irrelevant to B2C edtech. | TeleCRM, Kylas |

### 3.2 Data and dedupe
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Manual merge UI with field-by-field pick | **v0.2** | M | Import already flags conflicts. Someone needs a screen to resolve them. | Zoho, Salesforce, HubSpot |
| Consent, opt-out and DND flags with consent timestamp and source | **v0.1** | S | DPDP duties arrive in 2027. Capturing consent now is cheap; reconstructing it later is impossible. | Salesforce, HubSpot strong; others unknown |
| Right-to-erasure and retention jobs (DPDP) | **Later** | M | Required by May 2027. Design deletes through the record service now. | Salesforce, HubSpot |

### 3.3 Pipeline and counselling workflow
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Call disposition codes (Connected, RNR, Switched off, Call back, Not interested…) | **v0.1** | S | This is the counsellor's main action and what managers coach on. Without it, counsellors type free-text notes. | LeadSquared, TeleCRM, Meritto, Superleap |
| Next follow-up date-time on the lead, plus "Due today / Overdue" filters | **v0.1** | S | It replaces the Sheets "callback date" column on day one, without waiting for the Tasks UI. | Every competitor |
| Mandatory lost reason on Lost | **v0.1** | S | Managers and marketing need to know why leads are lost. | Zoho, Salesforce, HubSpot, LeadSquared |
| Kanban by stage | **v0.2** | S | Managers like it. Counsellors live in lists. | All |
| Multiple pipelines (per program or product) | **v0.2** | M | Different programs have different stages. | Zoho, Freshsales, HubSpot, Bigin |
| Enrolment / payment / onboarding objects (post-"Won" funnel) | **v0.2** | M | Use custom objects. Do not build an application portal. | Meritto strong; Salesforce Education Cloud |

### 3.4 Communication
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Click-to-WhatsApp (wa.me deep link with a template) and tap-to-call (tel:) | **v0.1** | S | It takes an hour to build and saves counsellors copy-pasting numbers. | TeleCRM, Kylas, LeadSquared |
| Cloud-telephony integration (Exotel, Ozonetel or Knowlarity): click-to-call, auto-logged calls with recording URL | **v0.2** | M | Calls are the job. One provider through webhooks gives call logs without building a stack. | LeadSquared, Zoho, Freshsales, Vtiger, Superleap |
| Own telephony stack (SIP, SIM dialer, recording storage) | **Don't** | L | Telecom regulation, DLT and carrier ops are a business in themselves. Every leader integrates rather than builds. | TeleCRM is the SIM-based exception |
| Power/predictive dialer | **Later** | M | Use the provider's dialer and sync dispositions back. | LeadSquared (via partners), Ozonetel |
| WhatsApp BSP integration (2-way messages on the timeline, templates) | **v0.2** | M | Integrate one BSP (WATI, Interakt or Gallabox). Message events become timeline activities. | LeadSquared Converse, Meritto, Kylas, TeleCRM |
| Building our own WhatsApp inbox or BSP | **Don't** | L | BSPs already solve Meta onboarding, templates and the inbox for about ₹2–8k a month. | — |
| Email and SMS sending from the CRM | **Later** | M | Low-impact channels for Indian B2C counselling. | Zoho, HubSpot, Freshsales |

### 3.5 Distribution and routing
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Auto-assignment: round-robin within a team, with an agent "available" toggle and a fallback owner | **v0.1** | M | Speed-to-lead is the #1 lever in edtech: upGrad went from 36 hours to 30 minutes. A manager hand-assigning thousands of leads a day does not scale. | LeadSquared strong, Meritto strong, Superleap, TeleCRM, Zoho |
| Weighted, capacity-capped and skill-based routing (language, program, city, performance) | **v0.2** | M | This is how the leaders balance load and match Hindi or Tamil speakers to leads. | LeadSquared, Meritto |
| First-touch timestamp and response-time (TAT) metric | **v0.1** | S | Without it, nobody can measure lead leakage. | LeadSquared, Superleap |
| SLA auto-reassign (lead untouched for N minutes) | **v0.2** | M | Stops leads rotting in an absent agent's queue. | LeadSquared |

### 3.6 Productivity
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Tasks UI and My Tasks | **v0.2** | M | Already planned. Follow-up date covers v0.1. | All |
| Saved views UI | **v0.2** | S | Already planned. | All |
| Bulk actions (reassign, stage change) | **v0.2** | M | Managers need it to rebalance work. | All |
| Global search across name, phone and email (fast, partial, normalised phone) | **v0.1** | S | Superleap reviewers complain specifically about global lead search. Make sure our existing search matches phone numbers in any format. | All; weak in Superleap per reviews |
| Real-time notifications (new lead assigned, re-enquiry) | **v0.2** | M | Counsellors should not need to refresh. | LeadSquared, Meritto (Zing), Freshsales |

### 3.7 Analytics
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Dashboards (stage funnel, source, owner) | **v0.2** | M | Already planned. | All |
| Counsellor leaderboard and activity report (calls, connects, dispositions, conversions) | **v0.2** | M | This is what Indian sales floors run on every day. | TeleCRM, LeadSquared, Meritto |
| BI / warehouse access (read replica, or scheduled export to Metabase or BigQuery) | **v0.2** | S | Don't build a report builder. Give analysts SQL. | Salesforce, Zoho (Analytics) |
| Drag-and-drop custom report builder | **Don't** | L | Users rate it the most complicated module everywhere. A BI tool does it better. | Zoho, Salesforce, Superleap (complained about) |

### 3.8 Marketing
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Rule-based lead scoring (source, engagement, recency, re-enquiry count) | **v0.2** | M | Helps counsellors call the best leads first. Start with simple rules. | Zoho, Freshsales, HubSpot, Salesforce |
| Predictive / ML lead scoring | **Later** | L | Needs clean outcome data first. | Freshsales Freddy, Zoho Zia, Salesforce Einstein |
| Segment sync to ad and messaging tools (audiences via API or webhook) | **Later** | M | Remarketing to lost leads is valuable, but do it through exports and the API. | HubSpot, Meritto |
| In-CRM campaign and broadcast engine (email, WhatsApp blasts) | **Don't** | L | WATI, Interakt and email tools do it better. Marketing broadcasts are also expensive per message. | LeadSquared, HubSpot, Meritto |

### 3.9 Payments
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Payment-link creation (Razorpay or Cashfree) and payment-status webhook that sets the stage to Won | **v0.2** | M | Closing equals payment for GrowthSchool. Auto-marking Won removes manual errors and commission disputes. | Meritto strong, Gallabox and Interakt (in chat) |
| EMI / loan-partner integration | **Later** | M | Useful for higher-ticket programs. | Meritto Loan Connect |
| Invoicing, GST and refunds | **Don't** | L | Keep these in finance tools and Razorpay. | Zoho (Books) |

### 3.10 AI
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| AI actor identity, permissions and audit for MCP and agent writes | **v0.1** | S | Every AI change must be traceable and limited, like a junior agent's. This is cheap now. | Superleap (human-in-the-loop), Salesforce Agentforce |
| AI call and chat summaries on the timeline | **Later** | M | Needs telephony recordings first. Could use an off-the-shelf model through the API. | Superleap SuperSense, Freshsales Freddy |
| AI qualification agents (WhatsApp or voice bots) | **Later** | L | Buy or plug in through MCP and webhooks. Don't build voice AI. | Superleap, Meritto Mio, Niaa |

### 3.11 Platform and API
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Idempotency keys and per-key rate limits on the API and inbound webhooks | **v0.1** | S | Ad tools retry, and duplicate leads from retries erode trust. | Salesforce, HubSpot |
| No-code workflow builder (if X then Y) | **Later** | L | Outbound webhooks plus n8n cover this for now. A builder is a product in itself. | All leaders |
| Webhook delivery log and replay UI | **v0.2** | S | Already planned. Ops needs it to debug lost leads. | HubSpot, Salesforce |
| Sandbox / staging workspace | **Later** | M | A Neon branch covers the migration need. | Salesforce, Freshsales Enterprise |

### 3.12 Admin and security
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Teams with team-scope visibility (own, team, all) | **v0.1** | M | Team leads must see their pod's leads, not everyone's. Retrofitting scopes later is risky. | LeadSquared (sales groups), HubSpot, Freshsales, Zoho, Salesforce |
| Export permission (admin and manager only) and export audit | **v0.1** | S | Counsellors exporting the lead base to a competitor is a known risk. | LeadSquared (role-limited), Salesforce, Zoho |
| Phone and email masking for agents (click-to-call works without revealing the number) | **v0.2** | M | Stops numbers being copied out. Depends on telephony integration. | LeadSquared, Kapture (unknown detail), Salesforce FLS |
| Full field-level security (hide or read-only per role) | **Later** | M | Masking covers 80% of the need. | Salesforce, Zoho, Freshsales Enterprise |
| Google Workspace SSO | **v0.2** | S | Already planned. Also gives instant offboarding when an agent leaves. | Zoho, HubSpot, Salesforce |
| Admin audit log (key created, role changed, export run) | **v0.2** | S | Already planned. | Salesforce, HubSpot |
| Territories / sharing rules / role hierarchy | **Later** | L | Over-engineering for a single-brand inside-sales floor. | Salesforce, Zoho, Freshsales |

### 3.13 Mobile
| Feature | Verdict | Effort | Rationale | Who has it |
|---|---|---|---|---|
| Mobile-responsive web for the list and record page | **v0.2** | M | Counsellors and managers check leads on their phones. A responsive web app is enough. | All |
| Native mobile app with SIM call-log sync | **Later** | L | Only needed if counsellors call from personal SIMs. Cloud telephony is cleaner. | TeleCRM, LeadSquared |
| Offline mode, field check-in and geo-tracking | **Don't** | L | GrowthSchool sells online through inside sales. There are no field reps. | LeadSquared, Kylas |

### 3.14 Proposed v0.1 additions (all S except two M)
These items are not yet in v0.1 and are worth adding:
1. Source and UTM attribution fields.
2. Re-enquiry activity and notification on dedupe hit.
3. Consent, opt-out and DND fields.
4. Disposition picklist plus next follow-up date, with Due-today and Overdue filters.
5. Mandatory lost reason.
6. Tap-to-call and click-to-WhatsApp links.
7. Round-robin auto-assignment within a team, with an availability toggle **(M)**.
8. First-touch timestamp.
9. Phone-format-tolerant search.
10. AI-actor audit and permissions.
11. Idempotency keys and rate limits.
12. Teams plus team scope **(M)**.
13. Export restricted to admin and manager, with an audit entry.

If time is tight, the order is: 7, 12, 4, 1, 13, then the rest.

---

## 4. Personas and RBAC

### 4.1 How competitors model access
| Vendor | Roles / actions | Record visibility | Teams / territories | Field-level security |
|---|---|---|---|---|
| **Salesforce** | Profile plus any number of permission sets ([Trailhead](https://trailhead.salesforce.com/en/content/learn/modules/data_security/data_security_overview)) | OWD baseline (private / read / read-write), with the role hierarchy opening access upward | Sharing rules (widen only), teams, Enterprise Territory Management | FLS, enforced including on the API |
| **Zoho CRM** | Profiles (actions) | Roles hierarchy (data); superiors see subordinates; peer sharing; sharing rules | Territories by region, product or segment ([Zoho](https://help.zoho.com/portal/en/kb/crm/security-control/data-security-types/articles/data-security-types)) | Yes, per profile |
| **Freshsales** | Custom roles (actions) | "Scope": three defaults, e.g. owned / territory / global ([help](https://support.freshsales.io/support/solutions/articles/216843-how-to-manage-user-permission-and-data-access-in-freshsales)) | Teams and territory hierarchy | Editable / read-only / hidden per role (top tier) |
| **HubSpot** | Seat plus permission sets | Per object: All / Team / Owned (+ unassigned) ([KB](https://knowledge.hubspot.com/records/assign-access-to-records)) | Teams (Pro+), Business Units | Property-level permissions (Enterprise) |
| **LeadSquared** | Four fixed roles (Admin, Marketing, Sales Manager, Sales User); permission templates ([help](https://help.leadsquared.com/?p=4073)) | Sales User sees owned leads only; widened through sales groups or reporting hierarchy | Sales groups ([help](https://help.leadsquared.com/access-control-sales-users-groups/)) | Through templates (details unknown) |
| **Meritto, Kylas, TeleCRM, Superleap, Bigin, Vtiger** | Role-based access advertised (TeleCRM: "role-based access") | **unknown** detail | unknown | unknown |

**Design recommendation for Forwa:**
- `role` (what you can do) × `scope` (own / team / all) per object, plus `team_id` on users and a denormalised team on records for fast filtering.
- Field masking as a per-role flag on the field definition (v0.2).
- No sharing rules and no territories.
- API keys are service accounts: a role, a scope, and an actor type of `api` or `ai`.

This matches what every modern CRM converged on (HubSpot and Freshsales) and avoids Salesforce's five interacting layers.

### 4.2 Personas
| Persona | Job to be done | Key needs | Visibility | How competitors model it |
|---|---|---|---|---|
| **Counsellor / inside sales agent** | Call and WhatsApp assigned leads fast, log outcomes, hit enrolment targets | Today's queue, one-tap call and WhatsApp, dispositions, follow-ups, re-enquiry alerts | own | LeadSquared Sales User (owned only); HubSpot Owned; Freshsales owned scope; Zoho lowest role |
| **Team lead** | Keep 8–15 counsellors productive, reassign stuck leads, coach on calls | Team queue, TAT and leakage, bulk reassign, call recordings | team | LeadSquared sales-group manager; HubSpot Team; Zoho mid-hierarchy role; Salesforce role hierarchy |
| **Sales manager / head of sales** | Hit revenue across teams, set routing and capacity | Dashboards, leaderboards, routing rules, forecasts | all (sales objects) | LeadSquared Sales Manager; Zoho senior role; Salesforce manager role above teams |
| **Marketing** | Generate cheap, high-quality leads and measure source ROI | UTM and source fields, funnel by source, segments and exports, no access to counsellor notes needed | all (read) on leads; no reassign | LeadSquared Marketing User (campaigns, no sales actions); HubSpot Marketing seat |
| **Ops / admissions / onboarding** | Move paid learners into cohorts, handle documents and refunds | Post-Won objects, payment status, bulk updates | all (enrolment objects) | Meritto application manager; Salesforce Education Cloud |
| **Finance / payments** | Reconcile payments, track EMI and refunds | Payment object, read-only lead link, export | all on payments; read leads | Usually a custom profile (Zoho, Salesforce); Meritto Payment Cloud |
| **Admin** | Configure fields, users, keys and integrations | Everything plus the audit log | all | Universal; Zoho Administrator profile overrides role |
| **Read-only leadership** | See the business, change nothing | Dashboards and export (audited) | all (read) | Salesforce read-only profile; HubSpot view-only seat |
| **External partner / affiliate** | Submit referrals and see their status and commissions | Submit leads, see only their own submissions with masked contact details | own (submitted-by) | Salesforce Experience Cloud partner portals; Meritto publisher panel; others unknown |
| **API / service account (incl. AI agents)** | Machine integrations: ads, BSP, telephony, MCP agents | Scoped keys, rate limits, idempotency, audit as a distinct actor | configurable | Salesforce integration users; HubSpot private apps (note: HubSpot API calls without a user ID bypass record permissions) |

---

## 5. What we should NOT copy

1. **Bloated menus and module sprawl** (Zoho, Salesforce, LeadSquared). Complexity is the top review complaint for all three. Counsellors need about 5 verbs.
2. **Per-seat and per-contact pricing logic.** Examples are HubSpot's contact-tier auto-upgrades and mandatory onboarding fees ([HubSpot INR](https://www.hubspot.com/pricing/sales?currencyCode=INR)). Internally, never gate features by role count or record count.
3. **Our own telephony stack.** Every leader integrates Exotel, Ozonetel or Ameyo. Telecom compliance and carrier operations are not our business.
4. **Our own WhatsApp BSP or broadcast engine.** Meta per-message economics punish mass marketing, and BSPs already exist for about ₹2–8k a month.
5. **A drag-and-drop report builder.** Superleap and Zoho users find it complicated. Use SQL or BI on a read replica instead.
6. **Salesforce-style five-layer sharing** (OWD, roles, sharing rules, teams, territories). Use role × scope plus teams.
7. **Admin-only configuration that needs a consultant.** Salesforce and Zoho reviewers say small changes need a developer. Keep fields and stages editable by ops in the UI.
8. **Field-sales features** (geo check-in, offline mode). They are irrelevant to GrowthSchool's online inside sales.
9. **A no-code workflow builder too early.** It is a product in itself. Outbound webhooks plus n8n or MCP agents cover it.
10. **Silent merges.** Our runbook already says never auto-merge on conflicting keys. Keep that, and surface re-enquiries instead of swallowing them.
11. **API paths that bypass permissions.** HubSpot API calls without a user ID skip record permissions. Every API, MCP and webhook write in Forwa must carry an actor and pass the same RBAC check.

---

## 6. Gaps and unknowns
- Exact current INR prices for LeadSquared, Freshsales and Salesforce. Aggregators conflict, and vendor pages are often USD or quote-only.
- RBAC details for Meritto, Kylas, TeleCRM, Superleap, Bigin and Vtiger. They are not publicly documented.
- LeadSquared lead-scoring and payment capabilities were not verified from public pages.
- Superleap pricing, review volume and WhatsApp capability are unknown. G2 has only 2 reviews.
- No India-specific (NASSCOM or ET) CRM award was verified for any vendor in this pass.
