// The front page (decision 0020; its look, decision 0024): server-rendered
// HTML with no JavaScript. The copy follows the brandscript: the site manager
// is the hero, Entrisa the guide. Every person, name and time in the
// illustrations is sample data, labelled as such. Its CSS goes after the shared
// rules in layout(), so the legal pages never load it.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';

// The yearly plan against twelve monthly payments: what it saves, and what it
// comes to a month. Worked out from the prices, never typed in.
const YEARLY_SAVING = PRICES.monthly * 12 - PRICES.yearly;
const YEARLY_PER_MONTH = (PRICES.yearly / 12).toFixed(2);

/* ---------------------------------------------------------------- styles */

const CSS_BASE = `
html{scroll-behavior:smooth}
img,svg{display:block}
section{scroll-margin-top:84px}
.display,h2{text-wrap:balance}
.display{font-family:var(--serif);font-weight:500;letter-spacing:-.018em;line-height:1.04;margin:0}
.display em{font-style:italic;font-weight:400;color:var(--teal)}
h2.display{font-size:clamp(38px,4.6vw,64px)}
.lead{font-size:clamp(18px,1.6vw,21px);color:var(--muted);line-height:1.55;max-width:34rem;margin:0}
.sec{padding:112px 0}
.sec.tight{padding-top:0}
.sec-head{max-width:46rem;margin-bottom:56px}
.sec-head h2{margin:14px 0 18px}
.actions{display:flex;flex-wrap:wrap;gap:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:56px;padding:0 28px;border-radius:999px;font:700 17px/1 var(--sans);text-decoration:none;border:2px solid transparent;transition:transform .15s,background .15s}
.btn:hover{transform:translateY(-1px)}
.btn.primary{background:var(--teal);color:#fff;box-shadow:0 10px 24px -10px rgba(3,110,126,.7)}
.btn.primary:hover{background:var(--teal-700)}
.btn.ghost{background:transparent;color:var(--ink);border-color:rgba(11,31,42,.25)}
.btn.ghost:hover{border-color:var(--ink)}
.btn.light{background:#fff;color:var(--teal-900)}
.btn svg{width:18px;height:18px}
.dot{width:9px;height:9px;border-radius:50%;background:#1BB37B;box-shadow:0 0 0 4px rgba(27,179,123,.2)}
.yn{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.yn span{display:flex;align-items:center;justify-content:center;gap:6px;height:38px;border-radius:11px;border:1.5px solid #CBD5D9;font-weight:700;font-size:14px;color:#33464f}
.yn span.on{background:var(--teal);border-color:var(--teal);color:#fff}
.yn svg{width:14px;height:14px}
@media (max-width:720px){
  .sec{padding:72px 0}
  .sec.tight{padding-top:0}
  .sec-head{margin-bottom:36px}
  .btn{width:100%}
  .actions{gap:12px}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.btn{transition:none}.btn:hover{transform:none}}
`;

const CSS_HERO = `
.hero{padding:40px 0 96px;overflow:hidden}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1.02fr) minmax(0,.98fr);gap:56px;align-items:center}
.hero-copy{min-width:0}
.hero h1{font-size:clamp(44px,5.6vw,80px);margin:0 0 26px}
.hero h1 .beat,.hero h1 .b2,.hero h1 .b3{display:block}
.hero .actions{margin-top:34px}
.fine{font-size:15px;color:var(--muted);margin:22px 0 0;max-width:30rem}
.fine strong{color:var(--ink)}
.stage{position:relative;height:700px}
.block{position:absolute;inset:0 0 0 24px;border-radius:var(--r-lg);overflow:hidden;background:radial-gradient(120% 80% at 80% 0%,rgba(95,207,188,.38),transparent 55%),linear-gradient(160deg,#0A8396 0%,var(--teal) 45%,var(--teal-900) 120%)}
.block::before{content:'';position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.18) 1.4px,transparent 1.6px);background-size:26px 26px;mask-image:linear-gradient(180deg,#000,transparent 80%);-webkit-mask-image:linear-gradient(180deg,#000,transparent 80%)}
.sample{position:absolute;left:28px;bottom:12px;font-size:13px;color:rgba(255,255,255,.85);z-index:1}
.phone{position:absolute;left:58px;top:40px;width:304px;height:620px;border-radius:50px;background:var(--ink);padding:11px;box-shadow:0 40px 80px -20px rgba(0,0,0,.55),0 0 0 2px #26414f inset;z-index:2}
.screen{position:relative;height:100%;border-radius:40px;background:#F7F8F8;overflow:hidden;color:var(--ink)}
.island{position:absolute;top:10px;left:50%;transform:translateX(-50%);width:92px;height:26px;border-radius:99px;background:var(--ink);z-index:3}
.status{display:flex;justify-content:space-between;padding:14px 26px 0;font:700 13px var(--sans);height:46px}
.status i{display:inline-flex;gap:4px;align-items:center}
.status b{display:block;width:16px;height:9px;border-radius:2.5px;border:1.5px solid var(--ink);position:relative}
.status b::after{content:'';position:absolute;inset:1.5px 4px 1.5px 1.5px;background:var(--ink);border-radius:1px}
.app-head{display:flex;align-items:center;justify-content:space-between;padding:6px 18px 10px}
.app-head .site{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px}
.app-head .site img{width:22px;height:22px}
.lang{display:inline-flex;background:#E3E8EA;border-radius:99px;padding:3px;font:700 12px var(--sans)}
.lang span{padding:5px 10px;border-radius:99px;color:#4a5d66}
.lang span.on{background:var(--ink);color:#fff}
.steps-bar{display:flex;gap:5px;padding:0 18px}
.steps-bar i{flex:1;height:5px;border-radius:9px;background:#D5DDE0}
.steps-bar i.done{background:var(--teal)}
.step-label{padding:8px 18px 10px;font-size:12px;font-weight:600;color:#5a6c75}
.card-ui{margin:0 14px 10px;background:#fff;border-radius:18px;padding:14px;box-shadow:0 1px 0 rgba(11,31,42,.06),0 0 0 1px rgba(11,31,42,.06)}
.card-ui .k,.stop-ui .k{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--teal-700)}
.card-ui .q{font-weight:700;font-size:15px;line-height:1.3;margin:5px 0 11px}
.lines i{display:block;height:7px;border-radius:6px;background:#E1E6E8;margin:7px 0}
.lines i:nth-child(2){width:92%}
.lines i:nth-child(3){width:70%}
.sig{margin-top:10px;height:62px;border-radius:12px;background:#F2F5F6;border:1.5px dashed #BAC6CB;position:relative}
.sig svg{position:absolute;left:10px;top:8px;width:150px;height:44px}
.sig small{position:absolute;right:10px;bottom:6px;font-size:11px;color:#4a5d66;font-weight:600}
.agree{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;margin-top:10px}
.agree b{width:18px;height:18px;border-radius:5px;background:var(--teal);display:grid;place-items:center;color:#fff}
.agree b svg{width:12px;height:12px}
.go{margin:12px 14px 0;height:46px;border-radius:14px;background:var(--ink);color:#fff;font-weight:700;font-size:15px;display:flex;align-items:center;justify-content:center}
.onsite{position:absolute;right:-10px;bottom:56px;width:272px;background:#fff;border-radius:22px;padding:18px;box-shadow:var(--shadow);z-index:4}
.onsite .head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.onsite .title{margin:0;font:700 15px var(--sans);display:flex;align-items:center;gap:8px}
.pill{font:700 12px var(--sans);padding:4px 10px;border-radius:99px;background:var(--mint-100);color:var(--teal-900)}
.person{display:grid;grid-template-columns:36px 1fr auto;gap:11px;align-items:center;padding:10px 0;border-top:1px solid #E8ECEE}
.person:first-of-type{border-top:0}
.av{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font:700 13px var(--sans);color:#fff}
.person strong{display:block;font-size:13.5px;line-height:1.2}
.person span{font-size:12.5px;color:#586a73}
.person time{font:600 12.5px var(--sans);color:#33464f}
.chip{position:absolute;display:inline-flex;align-items:center;gap:10px;background:#fff;border-radius:999px;padding:11px 18px 11px 12px;font-weight:700;font-size:15px;color:var(--ink);box-shadow:var(--shadow);z-index:5;white-space:nowrap}
.chip i{width:26px;height:26px;border-radius:50%;background:#1BB37B;display:grid;place-items:center;flex:none;color:#fff}
.chip i svg{width:14px;height:14px}
.chip.c1{right:34px;top:150px}
.chip.c2{right:-14px;top:52px}
.chip.c3{right:-10px;top:248px}
@media (max-width:1100px){
  .hero .wrap{grid-template-columns:1fr;gap:48px}
  .hero-copy{container-type:inline-size}
  .hero h1{font-size:clamp(36px,11.2cqw,72px);margin-bottom:76px}
  .stage{max-width:620px;margin:20px auto 0;width:100%}
}
@media (max-width:720px){
  .hero{padding:28px 0 64px}
  .hero h1{margin-top:18px}
  .block{inset:0}
  .sample{left:0;right:0;bottom:12px;text-align:center}
  .phone{left:50%;transform:translateX(-50%);top:112px;width:300px;height:580px}
  .onsite{left:50%;right:auto;transform:translateX(-50%);bottom:40px;width:min(330px,calc(100% - 36px));padding:14px 16px}
  .onsite .person:nth-of-type(n+3){display:none}
  .chip{font-size:13.5px;padding:8px 14px 8px 9px}
  .chip i{width:22px;height:22px}
  .chip.c1{left:14px;top:20px;right:auto}
  .chip.c2{right:14px;top:62px}
  .chip.c3{display:none}
}
`;

const CSS_PROBLEM = `
.problem{padding-bottom:96px}
.levels{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.lvl{background:#fff;border-radius:var(--r-lg);padding:34px;box-shadow:0 0 0 1px var(--line);position:relative;overflow:hidden;margin:0}
.lvl h3{font:500 clamp(26px,2.4vw,34px)/1.12 var(--serif);letter-spacing:-.01em;margin:0 0 12px}
.lvl p{margin:0;color:var(--muted);max-width:30rem}
.lvl .clip{position:absolute;right:26px;bottom:-18px;width:96px;transform:rotate(8deg);opacity:.9}
.lvl:first-child{padding-right:130px}
.quote{grid-column:1/-1;background:var(--ink);color:#fff;box-shadow:none;padding:56px clamp(28px,6vw,88px);display:flex;align-items:center}
.quote::before{content:'\\201C';position:absolute;left:clamp(14px,3vw,40px);top:-18px;font:400 160px/1 var(--serif);color:var(--teal)}
.quote p{font:400 clamp(28px,3.7vw,52px)/1.12 var(--serif);letter-spacing:-.012em;color:#fff;max-width:none;position:relative}
.stakes{list-style:none;margin:20px 0 0;padding:0;display:grid;grid-template-columns:repeat(4,1fr);gap:20px}
.stakes li{background:#FBF3E4;border:1px solid #EBD9B3;border-radius:24px;padding:20px 22px;display:flex;align-items:center;gap:14px}
.stakes svg{width:26px;height:26px;color:#A5640A;flex:none}
.stakes b{font:600 19px/1.25 var(--sans)}
@media (max-width:1100px){
  .levels{grid-template-columns:1fr}
  .stakes{grid-template-columns:1fr 1fr}
}
@media (max-width:720px){
  .problem{padding-bottom:64px}
  .lvl{padding:26px}
  .lvl:first-child{padding-right:26px;padding-bottom:84px}
  .quote{padding:64px 26px 40px}
  .quote::before{top:-8px;font-size:120px}
  .stakes{grid-template-columns:1fr}
}
`;

const CSS_FACTS = `
.facts{background:var(--ink);color:#fff;padding:72px 0}
.facts h2{font-size:clamp(30px,3.2vw,46px);color:#fff;margin:0 0 40px}
.facts h2 em,.facts b em{color:var(--mint)}
.facts ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,1fr)}
.facts li{display:flex;align-items:center;padding:6px 32px;border-left:1px solid rgba(255,255,255,.16)}
.facts li:first-child{border-left:0;padding-left:0}
.facts b{display:block;font:500 clamp(30px,3.1vw,44px)/1.08 var(--serif);letter-spacing:-.01em}
.facts b em{font-style:italic;font-weight:400}
@media (max-width:1100px){
  .facts ul{grid-template-columns:1fr 1fr;gap:36px 0}
  .facts li:nth-child(3){border-left:0;padding-left:0}
}
@media (max-width:720px){
  .facts{padding:56px 0}
  .facts h2{margin-bottom:28px}
  .facts ul{grid-template-columns:1fr;gap:0}
  .facts li{border-left:0;padding:22px 0;border-top:1px solid rgba(255,255,255,.16)}
  .facts li:first-child{border-top:0;padding-top:0}
}
`;

// The sections not yet redesigned, until the commits that replace them.
const LEGACY_STYLE = `
.legacy .hero{padding:2.5rem 0 1.5rem}
.legacy h1{font-size:clamp(2rem,6vw,3rem);line-height:1.1;margin:.2em 0}
.legacy h2{font-size:1.5rem;margin:2rem 0 .5rem}
.legacy h3{font-size:1.15rem;margin:1.25rem 0 .25rem}
.legacy .lead{font-size:1.2rem;color:var(--muted);max-width:42rem}
.legacy .cta.secondary{background:#fff;color:var(--ink);border:1px solid var(--line)}
.legacy .actions{display:flex;flex-wrap:wrap;gap:.75rem;margin:1.25rem 0}
.legacy .grid{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.legacy .card{border:1px solid var(--line);border-radius:.75rem;padding:1.25rem;background:#fff}
.legacy .price{font-size:2.25rem;font-weight:700}
.legacy .muted{color:var(--muted)}
.legacy ol.steps{list-style:none;padding:0;margin:0;display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));counter-reset:step}
.legacy ol.steps li{counter-increment:step;border:1px solid var(--line);border-radius:.75rem;padding:1.25rem;background:#fff}
.legacy ol.steps li::before{content:counter(step);display:inline-flex;align-items:center;justify-content:center;width:2rem;height:2rem;border-radius:999px;background:var(--teal);color:#fff;font-weight:700;margin-bottom:.5rem}
.legacy ol.steps h3{margin-top:0}
.legacy .card.recommended{border:2px solid var(--teal)}
.legacy .badge{font-size:.9rem;font-weight:700;color:var(--teal-700);margin:0}
.legacy details.faq{border-bottom:1px solid var(--line)}
.legacy details.faq summary{cursor:pointer;font-weight:600;min-height:3rem;display:flex;align-items:center;gap:.6rem;list-style:none}
.legacy details.faq summary::-webkit-details-marker{display:none}
.legacy details.faq summary::before{content:'+';color:var(--teal);font-weight:700;width:1rem}
.legacy details.faq[open] summary::before{content:'\u2212'}
.legacy details.faq p{margin:0 0 1rem}
.legacy ul.checks{padding-left:1.2rem}
.legacy main.wrap{padding-bottom:4rem}
`;

/* ---------------------------------------------------------------- markup */

// Icons, drawn once and reused with <use>. Decorative everywhere.
const ICONS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
  <symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-factory" viewBox="0 0 24 24"><path d="M3 20V9l5 3V9l5 3V6h3l1 14M3 20h18M17 10h1M17 14h1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-truck" viewBox="0 0 24 24"><path d="M2 6h12v10H2zM14 9h4l4 4v3h-8M6.5 19a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6zM17.5 19a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-gear" viewBox="0 0 24 24"><path d="M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM19 12l2-1.2-1.6-2.8-2.3.6a7 7 0 00-1.8-1L14.8 5h-3.2l-.5 2.6a7 7 0 00-1.8 1l-2.3-.6L5.4 10.8 7.4 12a7 7 0 000 2l-2 1.2L7 18l2.3-.6a7 7 0 001.8 1l.5 2.6h3.2l.5-2.6a7 7 0 001.8-1l2.3.6 1.6-2.8-2-1.2a7 7 0 000-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></symbol>
  <symbol id="i-stop" viewBox="0 0 24 24"><path d="M12 3l9 16H3zM12 10v4.5M12 17.2v.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-wifi-off" viewBox="0 0 24 24"><path d="M3 3l18 18M5 10a10 10 0 014.5-2.6M19 10a10 10 0 00-3.2-2M8.5 13.5a6 6 0 013-1.4M15.5 13.5a6 6 0 00-.6-.4M12 18h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-users" viewBox="0 0 24 24"><path d="M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16.5 4.5a3.3 3.3 0 010 6.3M18 14.3c2.2.6 3.5 2.6 3.5 5.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-doc" viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-down" viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</svg>`;

const icon = (name: string) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const tick = icon('check');
const trialButton = (signup: string, kind = 'primary') =>
  `<a class="btn ${kind}" href="${signup}">Start free trial ${icon('arrow')}</a>`;

const hero = (signup: string) => `<section class="hero" aria-labelledby="hero-h">
  <div class="wrap">
    <div class="hero-copy">
      <h1 id="hero-h" class="display"><span class="beat">Every visitor.</span> <span class="beat"><span class="b2">Screened, signed,</span> <span class="b3"><em>accounted for.</em></span></span></h1>
      <p class="lead">Visitor sign-in for plants and warehouses. Print a QR code and you're live.</p>
      <div class="actions">
        ${trialButton(signup)}
        <a class="btn ghost" href="#audit">See the audit packet</a>
      </div>
      <p class="fine"><strong>${String(TRIAL_DAYS)}-day free trial</strong> · Cancel anytime</p>
    </div>

    <div class="stage" role="img" aria-label="Illustration, with sample data: a visitor's phone showing a health question and a signed set of site rules, next to a staff list titled On site now with four names and arrival times.">
      <div class="block"><span class="sample">Illustration with sample data</span></div>
      <div class="phone" aria-hidden="true">
        <div class="screen">
          <div class="island"></div>
          <div class="status"><span>9:41</span><i><svg width="17" height="11" viewBox="0 0 17 11"><path d="M1 8h2v3H1zM5 6h2v5H5zM9 3.5h2V11H9zM13 1h2v10h-2z" fill="#0B1F2A"/></svg><b></b></i></div>
          <div class="app-head">
            <div class="site"><img src="/brand/entrisa-mark-light.svg" alt="" width="22" height="22">Riverside Plant</div>
            <div class="lang"><span class="on">EN</span><span>ES</span></div>
          </div>
          <div class="steps-bar"><i class="done"></i><i class="done"></i><i class="done"></i><i></i></div>
          <div class="step-label">Step 3 of 4 · Health and site rules</div>
          <div class="card-ui">
            <div class="k">Health check</div>
            <div class="q">Any vomiting, diarrhea or fever in the last 48 hours?</div>
            <div class="yn"><span>Yes</span><span class="on">${tick}No</span></div>
          </div>
          <div class="card-ui">
            <div class="k">Site rules</div>
            <div class="lines"><i></i><i></i><i></i></div>
            <div class="agree"><b>${tick}</b>I have read and agree</div>
            <div class="sig">
              <svg viewBox="0 0 150 44" fill="none"><path d="M6 30c6-18 12-24 15-18s-8 24-2 20c6-4 8-14 14-14 5 0 0 12 6 12 7 0 9-11 15-11 5 0 3 9 8 9 7 0 10-8 17-8 4 0 5 4 9 4 4 0 7-3 12-5" stroke="#0B1F2A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <small>Signed</small>
            </div>
          </div>
          <div class="go">Check in</div>
        </div>
      </div>
      <div class="onsite" aria-hidden="true">
        <div class="head"><p class="title"><span class="dot"></span>On site now</p><span class="pill">4 people</span></div>
        <div class="person"><div class="av" style="background:#036E7E">DW</div><div><strong>Dana Whitfield</strong><span>Visitor</span></div><time>8:42 AM</time></div>
        <div class="person"><div class="av" style="background:#B7571F">MR</div><div><strong>Marcos Reyes</strong><span>HVAC contractor</span></div><time>8:15 AM</time></div>
        <div class="person"><div class="av" style="background:#5B4BB0">PN</div><div><strong>Priya Nair</strong><span>Auditor</span></div><time>9:05 AM</time></div>
        <div class="person"><div class="av" style="background:#2F6B3F">TB</div><div><strong>Tom Becker</strong><span>Driver</span></div><time>9:20 AM</time></div>
      </div>
      <div class="chip c1" aria-hidden="true"><i>${tick}</i>Screening passed</div>
      <div class="chip c2" aria-hidden="true"><i>${tick}</i>Insurance on file</div>
      <div class="chip c3" aria-hidden="true"><i>${tick}</i>Rules signed in Spanish</div>
    </div>
  </div>
</section>`;

const problem = `<section class="sec problem" aria-labelledby="problem-h">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="problem-h" class="display">A clipboard or a <span style="white-space:nowrap">Google Form</span> <em style="white-space:nowrap">was never a system.</em></h2>
    </div>
    <div class="levels">
      <article class="lvl">
        <h3>Neither screens visitors or keeps records</h3>
        <svg class="clip" viewBox="0 0 120 150" aria-hidden="true"><rect x="14" y="14" width="92" height="124" rx="10" fill="#E9E3D4" stroke="#CFC7B3" stroke-width="2"/><rect x="40" y="6" width="40" height="20" rx="6" fill="#B9B09A"/><path d="M30 48h60M30 66h60M30 84h46M30 102h58M30 120h34" stroke="#B9B09A" stroke-width="3" stroke-linecap="round"/></svg>
      </article>
      <article class="lvl">
        <h3>You're the one who answers for it</h3>
        <p>The auditor asks. The alarm sounds. You don't know.</p>
      </article>
      <blockquote class="lvl quote">
        <p>Everyone who walks in should go home safe, and you shouldn't need a binder to prove it.</p>
      </blockquote>
    </div>
    <ul class="stakes" aria-label="What a clipboard or a Google Form leaves to chance">
      <li>${icon('doc')}<b>A finding at audit</b></li>
      <li>${icon('stop')}<b>A sick visitor on the floor</b></li>
      <li>${icon('gear')}<b>A contractor without insurance</b></li>
      <li>${icon('users')}<b>A gap at roll call</b></li>
    </ul>
  </div>
</section>`;

const facts = `<section class="facts" aria-labelledby="guide-h">
  <div class="wrap">
    <h2 id="guide-h" class="display">Built for <em>the front door.</em></h2>
    <ul>
      <li><b><em>English</em> and Spanish</b></li>
      <li><b>No app to <em>install</em></b></li>
      <li><b>Audit packet in <em>one tap</em></b></li>
      <li><b><em>$${String(PRICES.monthly)}</em> per location</b></li>
    </ul>
  </div>
</section>`;

export function homePage(appUrl: string): string {
  const signup = `${escapeHtml(appUrl)}/signup`;
  const body = `${ICONS}
<main>
${hero(signup)}
${problem}
${facts}
<div class="legacy wrap">
<section aria-labelledby="who">
  <h2 id="who">Who it's for</h2>
  <div class="grid">
    <div class="card"><h3>Food, beverage and supplement plants</h3><p>Illness screening that stops entry, food-safety rules signed in the visitor's language, and the records an SQF or FDA (21 CFR 111/117) auditor asks for.</p></div>
    <div class="card"><h3>Warehouses and 3PL</h3><p>Drivers, carriers and contractors signed in at the dock or the gate, site safety rules acknowledged, and a live list of who is on site.</p></div>
    <div class="card"><h3>Manufacturing</h3><p>Contractor rules, lockout/tagout and hot-work reminders, and current insurance on file before anyone starts work.</p></div>
  </div>
</section>


<section aria-labelledby="what">
  <h2 id="what">How it works</h2>
  <ol class="steps">
    <li><h3>Scan</h3><p>Visitors scan the QR code at your gate or dock, or use a tablet at the door.</p></li>
    <li><h3>Sign</h3><p>Screening questions, your rules signed in English or Spanish, certificate of insurance.</p></li>
    <li><h3>Know who's on site</h3><p>Live list, evacuation roll call that works without signal, audit packet in one tap.</p></li>
  </ol>
  <h3>In detail</h3>
  <ul class="checks">
    <li><strong>QR sign-in on the visitor's own phone,</strong> or a tablet at the door. English and Spanish.</li>
    <li><strong>Screening questions</strong> that can stop entry, with your own message.</li>
    <li><strong>Agreements signed</strong> with a drawn or typed signature, and the exact wording kept.</li>
    <li><strong>Certificates of insurance</strong> collected, reused while current, and flagged when they expire.</li>
    <li><strong>Host alerts</strong> by email when someone arrives for you.</li>
    <li><strong>Who is on site now,</strong> and an evacuation roll call that works without signal.</li>
    <li><strong>Audit packet</strong> (PDF) and spreadsheet of every visit, in one tap.</li>
  </ul>
</section>


<section aria-labelledby="pricing">
  <h2 id="pricing">Pricing</h2>
  <div class="grid">
    <div class="card">
      <p class="price">$${String(PRICES.monthly)}<span class="muted" style="font-size:1rem;font-weight:400"> per location per month</span></p>
      <p>Everything included. Billed monthly.</p>
    </div>
    <div class="card recommended">
      <p class="badge">Save $${String(YEARLY_SAVING)} a year (two months free)</p>
      <p class="price">$${String(PRICES.yearly)}<span class="muted" style="font-size:1rem;font-weight:400"> per location per year</span></p>
      <p class="muted">That's $${YEARLY_PER_MONTH} a month, billed yearly</p>
      <p>Everything included. Two months free.</p>
    </div>
  </div>
  <p><strong>${String(TRIAL_DAYS)}-day free trial.</strong> A card is required to start; you are not charged until the trial ends, and you can cancel any time before then. Prices in US dollars, plus any tax that applies. Text-message alerts and printed badges, if offered, are the only extras.</p>
  <div class="actions"><a class="cta" href="${signup}">Start free trial</a></div>
</section>

<section aria-labelledby="faq">
  <h2 id="faq">Questions before you start</h2>
  <details class="faq"><summary>Do I need a card for the trial?</summary><p>Yes. A card is required to start the ${String(TRIAL_DAYS)}-day free trial.</p></details>
  <details class="faq"><summary>When am I charged?</summary><p>Not until the trial ends, and not at all if you cancel before then. After that, each month or year until you cancel.</p></details>
  <details class="faq"><summary>How do I cancel?</summary><p>From the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.</p></details>
  <details class="faq"><summary>Can I get a refund?</summary><p>Cancel within 14 days after your first paid charge and we refund it in full on request. See <a href="#refunds">Refund &amp; Cancellation</a>.</p></details>
  <details class="faq"><summary>What happens to my records if I cancel?</summary><p>You can sign in and download them for 30 days after your subscription ends; then they are deleted.</p></details>
  <details class="faq"><summary>Does it work in Spanish?</summary><p>Yes. ${COMPANY.product} works in English and Spanish, and your rules can be signed in either.</p></details>
</section>

<section aria-labelledby="refunds">
  <h2 id="refunds">Refund &amp; Cancellation</h2>
  <ul>
    <li><strong>Cancel any time</strong> from the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.</li>
    <li><strong>Paid subscriptions</strong> stay active until the end of the period already paid for, then stop renewing.</li>
    <li><strong>Refunds:</strong> cancel within 14 days after your first paid charge and we refund it in full on request. After that, partly used periods are not refunded, except where the law requires it or we made a billing mistake.</li>
    <li><strong>Your records:</strong> you can sign in and download them for 30 days after your subscription ends; then they are deleted.</li>
  </ul>
  <p>Full terms: <a href="/terms#refunds">Terms of Service, section 4</a>.</p>
</section>

<section aria-labelledby="data">
  <h2 id="data">Your data</h2>
  <ul>
    <li><strong>Visit records and signed agreements</strong> are kept for the period each site chooses, from 1 to 7 years (2 years unless the site changes it). Every night, records older than that are deleted.</li>
    <li><strong>When a customer cancels,</strong> the site's staff can sign in and export its records for 30 days after the subscription ends. Then all of the site's data is deleted.</li>
    <li><strong>ID photos:</strong> ${COMPANY.product} does not collect them.</li>
    <li>The details are in the <a href="/privacy">Privacy Policy</a> and the <a href="/dpa">Data Processing Addendum</a>.</li>
  </ul>
</section>

<section aria-labelledby="contact">
  <h2 id="contact">Questions?</h2>
  <p>Email <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. We reply within two business days.</p>
</section>
</div>
</main>`;
  return layout(
    `${COMPANY.product}: Every visitor. Screened, signed, accounted for.`,
    `Visitor sign-in for plants and warehouses. Print a QR code and you're live. Screening, signed site rules and certificates of insurance. $${String(PRICES.monthly)} per location per month, ${String(TRIAL_DAYS)}-day free trial.`,
    appUrl,
    body,
    CSS_BASE + CSS_HERO + CSS_PROBLEM + CSS_FACTS + LEGACY_STYLE,
  );
}
