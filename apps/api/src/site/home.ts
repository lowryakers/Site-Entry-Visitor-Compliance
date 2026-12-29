// The front page (decision 0020; its look, decision 0024): server-rendered
// HTML with no JavaScript. The copy follows the brandscript: the site manager
// is the hero, Entrisa the guide. Every person, name and time in the
// illustrations is sample data, labelled as such. Its CSS goes after the shared
// rules in layout(), so the legal pages never load it.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, type JsonLdNode, layout, SITE_MARK, softwareApplication } from './pages.ts';
import { CSS_DELIVERY, DELIVERY_FAQ, DELIVERY_TEXT, deliverySection } from './delivery.ts';
import { CSS_WHO, industriesSection } from './industries.ts';
import { PRICING_TEXT as P, SAMPLE_PACKET_PATH } from './pricing.ts';
import { CSS_TRY, tryBand, tryEn } from './try.ts';
import { CSS_VIDEO, videoSection } from './video.ts';

/* ---------------------------------------------------------------- styles */

const CSS_BASE = `
html{scroll-behavior:smooth}
img,svg{display:block}
section{scroll-margin-top:84px}
/* The menu's How it works lands the video's heading just under the header, as
   Pricing's does: the page's scroll padding already clears the header, so the
   section gives back its own top padding (.sec) instead of adding 84px more. */
#how-it-works{scroll-margin-top:-128px}
.display,h2{text-wrap:balance}
.display{font-family:var(--display);font-weight:500;letter-spacing:-.02em;line-height:1.04;margin:0}
/* The accent as text only at display sizes (24px and up): 4.48:1 on paper. */
.display em{font-style:normal;font-weight:500;font-synthesis:none;color:var(--accent)}
h2.display{font-size:clamp(38px,4.6vw,64px)}
.lead{font-size:clamp(18px,1.6vw,21px);color:var(--muted);line-height:1.55;max-width:34rem;margin:0}
main p,main li,.lead{text-wrap:pretty}
.sec{padding:128px 0}
.sec.tight{padding-top:0}
.sec-head{max-width:46rem;margin-bottom:56px}
.sec-head h2{margin:14px 0 18px}
.actions{display:flex;flex-wrap:wrap;gap:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:56px;padding:0 28px;border-radius:999px;font:700 17px/1 var(--sans);text-decoration:none;border:2px solid transparent}
.btn.primary{background:var(--accent);color:#fff;box-shadow:0 10px 24px -10px rgba(200,67,20,.6)}
.btn.primary:hover,.btn.primary:active{background-color:var(--accent-700)}
.btn.primary:focus-visible{box-shadow:0 0 0 3px #fff}
.btn.ghost{background:transparent;color:var(--ink);border-color:rgba(11,59,60,.3)}
.btn.ghost:hover{border-color:var(--ink)}
.btn.ghost:active{background-color:rgba(11,59,60,.08)}
.btn.light{background:#fff;color:var(--teal-900)}
.btn.light:active{background-color:var(--paper-2)}
/* On the dark teal chapters: a white button with teal text, a white outline, white rings. */
.on-dark .btn.primary{background:#fff;color:var(--teal-900);box-shadow:none}
.on-dark .btn.primary:hover,.on-dark .btn.primary:active{background-color:var(--paper-2)}
.on-dark .btn.ghost{color:#fff;border-color:rgba(255,255,255,.85)}
.on-dark .btn.ghost:hover{border-color:#fff;background-color:rgba(255,255,255,.08)}
.closer :focus-visible,.on-dark :focus-visible,.plan.rec :focus-visible,.t-food :focus-visible{outline-color:#fff}
.btn svg{width:18px;height:18px}
.dot{width:9px;height:9px;border-radius:50%;background:#12805C;box-shadow:0 0 0 4px rgba(18,128,92,.2)}
.yn{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.yn span{display:flex;align-items:center;justify-content:center;gap:6px;height:38px;border-radius:11px;border:1.5px solid #CBD5D9;font-weight:700;font-size:14px;color:#33464f}
.yn span.on{background:var(--teal);border-color:var(--teal);color:#fff}
.yn svg{width:14px;height:14px}
@media (max-width:720px){
  .sec{padding:84px 0}
  #how-it-works{scroll-margin-top:-84px}
  .sec.tight{padding-top:0}
  .sec-head{margin-bottom:36px}
  .btn{width:100%}
  .actions{gap:12px}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
/* The buttons (decision 0114, addendum 2026-12-29): on a device that hovers,
   a 2px lift, a deeper shadow and the arrow 3px on; the same on keyboard
   focus, its ring kept and drawn at once (a ring never fades in); a press
   to 97% everywhere. Screen only, so print
   never catches anything mid-move. */
@media screen and (prefers-reduced-motion:no-preference){
  .btn{transition:translate var(--dur-fast) var(--ease-out),scale 90ms var(--ease-spring),background-color var(--dur-fast) var(--ease-out),border-color var(--dur-fast) var(--ease-out)}
  .btn svg{transition:translate var(--dur-fast) var(--ease-out)}
  .btn:focus-visible{translate:0 -2px}
  .btn:focus-visible svg{translate:3px 0}
  .btn:active{scale:.97}
  @media (hover:hover){
    .btn:hover{translate:0 -2px}
    .btn:hover svg{translate:3px 0}
    .btn:hover:not(:focus-visible){box-shadow:0 14px 28px -14px rgba(6,33,34,.5);transition:translate var(--dur-fast) var(--ease-out),scale 90ms var(--ease-spring),background-color var(--dur-fast) var(--ease-out),border-color var(--dur-fast) var(--ease-out),box-shadow var(--dur-fast) var(--ease-out)}
    .btn.primary:hover:not(:focus-visible){box-shadow:0 14px 28px -12px rgba(200,67,20,.7)}
  }
  /* Cards lift 4px (the video 3px) with a softer, deeper shadow; an industry card presses to 99%. */
  :is(.lvl,.plan,.panel,.tile.ind,.how-player){transition:translate 240ms var(--ease-out),box-shadow 240ms var(--ease-out),scale var(--dur-fast) var(--ease-spring)}
  .tile.ind:active{scale:.99}
  @media (hover:hover){
    :is(.lvl,.plan,.panel,.tile.ind):hover{translate:0 -4px}
    .how-player:hover{translate:0 -3px}
    :is(.lvl:not(.quote),.plan:not(.rec)):hover{box-shadow:0 0 0 1px var(--line),0 22px 44px -24px rgba(11,59,60,.42)}
    :is(.lvl.quote,.plan.rec,.panel):hover{box-shadow:var(--lift),0 30px 60px -30px rgba(0,0,0,.4)}
    .tile.ind:not(.is-active):hover{box-shadow:0 0 0 1px #76878F,0 22px 44px -24px rgba(11,59,60,.42)}
    .tile.ind.is-active:hover{box-shadow:inset 0 0 0 3px #fff,0 0 0 1px var(--teal),0 22px 44px -24px rgba(11,59,60,.5)}
  }
}
/* Motion (decision 0114 and its addenda): /site/motion-v2.js adds motion-on
   to <html> where motion is welcome; everything below then moves with
   translate, scale and stroke-dashoffset only. Nothing fades (text at part
   opacity is below AA for that moment) and nothing blurs (WebKit draws a
   blurred element slowly). With no script, reduced motion or in print none of
   it applies and everything is simply there, in place.
   - Reveals: headings, cards and pictures start 14px low and rise in 320ms
     as they come into view (is-visible), siblings 65ms apart (--i); once
     settled (is-settled) the script drops --i, so a hover answers at once.
   - The hero (hero-in, once on arrival): the headline, lead, buttons and
     price line rise in turn; the stage settles, the phone, the On site card
     and the three pills rise after it; the green dot pulses once; the
     signature draws itself once on screen (sig-on). From 768px the stage is
     three planes (par: --par, 0 to 1 over the hero's height).
   - The two dark chapters start with round top corners and flatten as they
     reach 32% of the screen (chapter-flat).
   - Three steps (stacked, 1100px and under) and the evacuation and audit
     panels each finish in their own way, once; an industry card's sample
     settles 8px as it opens (the script, on the switch only). */
@keyframes rise-in{from{translate:0 var(--rise,var(--dist-reveal))}to{translate:none}}
@keyframes settle-in{from{translate:0 10px;scale:.985}to{translate:none;scale:none}}
@keyframes settle-8{from{translate:0 8px}to{translate:none}}
@keyframes pop-in{from{scale:.7}to{scale:none}}
@keyframes pulse-once{50%{scale:1.38}}
@media screen and (prefers-reduced-motion:no-preference){
  /* Hidden at once (no transition), so nothing ever slides down out of place;
     only the reveal moves. */
  html.motion-on :is(main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div):not(.is-visible){translate:0 var(--dist-reveal);transition:none}
  html.motion-on :is(main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div).is-visible{transition:translate var(--dur-base) var(--ease-out) calc(var(--i,0) * 65ms)}
  html.motion-on :is(.lvl,.plan,.panel,.tile.ind,.how-player).is-visible{transition:translate var(--dur-base) var(--ease-out) calc(var(--i,0) * 65ms),box-shadow 240ms var(--ease-out),scale var(--dur-fast) var(--ease-spring)}
  html.motion-on.hero-in .hero :is(h1 .beat,.lead,.actions,.fine,.stage .phone,.stage .onsite,.stage .chip){animation:rise-in var(--rd,520ms) var(--ease-out) var(--rl,0ms) backwards}
  html.motion-on.hero-in .hero h1 .beat+.beat{--rl:75ms}
  html.motion-on.hero-in .hero .lead{--rd:420ms;--rl:140ms}
  html.motion-on.hero-in .hero .actions{--rd:380ms;--rl:210ms}
  html.motion-on.hero-in .hero .fine{--rd:360ms;--rl:260ms}
  html.motion-on.hero-in .hero .stage .block{animation:settle-in 560ms var(--ease-out) 160ms backwards}
  html.motion-on.hero-in .hero .stage .phone{--rise:22px;--rd:580ms;--rl:230ms}
  html.motion-on.hero-in .hero .stage .onsite{--rise:28px;--rd:620ms;--rl:330ms}
  html.motion-on.hero-in .hero .stage .chip{--rise:10px;--rd:360ms;--rl:420ms}
  html.motion-on.hero-in .hero .stage .chip.c1{--rl:490ms}
  html.motion-on.hero-in .hero .stage .chip.c3{--rl:560ms}
  html.motion-on.hero-in .hero .stage .onsite .dot{animation:pulse-once 520ms var(--ease-out) 760ms}
  html.motion-on .hero .sig path{stroke-dasharray:var(--sig-len,170);stroke-dashoffset:var(--sig-len,170)}
  html.motion-on .hero .sig.sig-on path{stroke-dashoffset:0;transition:stroke-dashoffset 660ms var(--ease-out) var(--sig-delay,0ms)}
  html.motion-on.hero-in .hero .sig{--sig-delay:500ms}
  html.motion-on :is(section.story.on-dark,section.closer.on-dark){border-radius:36px 36px 0 0}
  html.motion-on :is(section.story.on-dark,section.closer.on-dark).chapter-flat{border-radius:0;transition:border-radius var(--dur-slow) var(--ease-out)}
  /* The corners above "Three steps" show the band above it, not the paper. */
  html.motion-on .facts{box-shadow:0 36px 0 var(--ink)}
  html.motion-on header.top{transition:box-shadow var(--dur-base) var(--ease-io),background-color var(--dur-base) var(--ease-io),border-color var(--dur-base) var(--ease-io)}
  html.motion-on details.is-moving{overflow:hidden}
  html.motion-on .panel .bar i{transform-origin:left}
  html.motion-on .panel:not(.is-visible) .bar i{transform:scaleX(0)}
  html.motion-on .panel.is-visible .bar i{transition:transform var(--dur-slow) var(--ease-out) 120ms}
  html.motion-on .panel.is-visible:not(.is-settled) .roll li.ok .cb{animation:pop-in 340ms var(--ease-spring) 180ms backwards}
  html.motion-on .panel.is-visible:not(.is-settled) .roll li.ok:nth-child(2) .cb{animation-delay:260ms}
  html.motion-on .panel.is-visible:not(.is-settled) .roll li.ok:nth-child(3) .cb{animation-delay:340ms}
  html.motion-on .panel.is-visible:not(.is-settled) .doc-card li{animation:settle-8 var(--dur-base) var(--ease-out) 120ms backwards}
  html.motion-on .panel.is-visible:not(.is-settled) .doc-card li:nth-child(2){animation-delay:185ms}
  html.motion-on .panel.is-visible:not(.is-settled) .doc-card li:nth-child(3){animation-delay:250ms}
  html.motion-on .panel.is-visible:not(.is-settled) .doc-card li:nth-child(4){animation-delay:315ms}
  /* The video's Captions row travels with the player, so it is always under it. */
  html.motion-on .how-player:not(.is-visible)+.how-tools{translate:0 var(--dist-reveal);transition:none}
  html.motion-on .how-player.is-visible+.how-tools{transition:translate var(--dur-base) var(--ease-out)}
}
@media screen and (max-width:767px) and (prefers-reduced-motion:no-preference){
  html.motion-on :is(section.story.on-dark,section.closer.on-dark):not(.chapter-flat){border-radius:24px 24px 0 0}
  html.motion-on .facts{box-shadow:0 24px 0 var(--ink)}
}
@media screen and (min-width:768px) and (prefers-reduced-motion:no-preference){
  html.motion-on .hero .stage.par :is(.block,.phone,.onsite,.chip){will-change:transform}
  html.motion-on .hero .stage.par .block{transform:translate3d(0,calc(var(--par,0) * 20px),0)}
  html.motion-on .hero .stage.par :is(.phone,.chip){transform:translate3d(0,calc(var(--par,0) * -36px),0)}
  html.motion-on .hero .stage.par .onsite{transform:translate3d(0,calc(var(--par,0) * -68px),0)}
}
@media screen and (max-width:1100px) and (prefers-reduced-motion:no-preference){
  html.motion-on .how-grid .step{position:relative}
  html.motion-on .how-grid .step::before{content:'';position:absolute;left:0;top:40px;bottom:40px;width:4px;border-radius:0 4px 4px 0;background:var(--accent);transform:scaleY(0);transform-origin:top}
  html.motion-on .how-grid .step.is-visible::before{transform:scaleY(1);transition:transform 480ms var(--ease-out) calc(var(--i,0) * 65ms + 120ms)}
  html.motion-on .step-2.is-visible:not(.is-settled) .checklist i{animation:pop-in 340ms var(--ease-spring) 80ms backwards}
  html.motion-on .step-2.is-visible:not(.is-settled) .checklist div:nth-child(2) i{animation-delay:150ms}
  html.motion-on .step-2.is-visible:not(.is-settled) .checklist div:nth-child(3) i{animation-delay:220ms}
  html.motion-on .step-3.is-visible:not(.is-settled) .mini-live .dot{animation:pulse-once 520ms var(--ease-out) 360ms}
}
html.motion-on header.top.nav-scrolled{background:rgba(246,244,239,.98);border-bottom-color:rgba(11,31,42,.1);box-shadow:0 12px 32px -18px rgba(6,33,34,.45)}
@media print{html.motion-on header.top.nav-scrolled{box-shadow:none}}
`;

const CSS_HERO = `
.hero{padding:40px 0 96px;overflow:hidden}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1.02fr) minmax(0,.98fr);gap:56px;align-items:center}
.hero-copy{min-width:0}
.hero h1{font-size:clamp(44px,5.6vw,78px);margin:0 0 26px}
.hero h1 .beat,.hero h1 .b2,.hero h1 .b3{display:block}
.hero .actions{margin-top:34px}
.fine{font-size:15px;color:var(--muted);margin:22px 0 0;max-width:30rem}
.fine a.fine-price{color:inherit;text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:1px}
.stage{position:relative;height:700px}
.block{position:absolute;inset:0 0 0 24px;border-radius:var(--r-lg);overflow:hidden;background:var(--glow),var(--stage)}
.block::before{content:'';position:absolute;inset:0;background-image:var(--dots);background-size:26px 26px;mask-image:linear-gradient(180deg,#000,transparent 80%);-webkit-mask-image:linear-gradient(180deg,#000,transparent 80%)}
.sample{position:absolute;left:28px;bottom:12px;font-size:13px;color:rgba(255,255,255,.85);z-index:1}
.phone{position:absolute;left:58px;top:40px;width:304px;height:620px;border-radius:50px;background:var(--ink);padding:11px;box-shadow:var(--lift),0 0 0 2px #26414f inset;z-index:2}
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
.chip i{width:26px;height:26px;border-radius:50%;background:#12805C;display:grid;place-items:center;flex:none;color:#fff}
.chip i svg{width:14px;height:14px}
.chip.c1{right:34px;top:150px}
.chip.c2{right:-14px;top:52px}
.chip.c3{right:-10px;top:248px}
@media (max-width:1100px){
  .hero .wrap{grid-template-columns:1fr;gap:48px}
  .hero-copy{container-type:inline-size}
  .hero h1{font-size:clamp(36px,11.2cqw,78px);margin-bottom:26px}
  .stage{max-width:620px;margin:20px auto 0;width:100%}
}
@media (max-width:720px){
  .hero{padding:28px 0 64px}
  .hero h1{margin-top:18px}
  .stage{height:740px}
  .block{inset:0}
  .sample{left:0;right:0;bottom:12px;text-align:center}
  .phone{left:50%;transform:translateX(-50%);top:112px;width:300px;height:580px}
  .onsite{left:50%;right:auto;transform:translateX(-50%);bottom:80px;width:min(330px,calc(100% - 36px));padding:14px 16px}
  .onsite .person:nth-of-type(n+3){display:none}
  .chip{font-size:13.5px;padding:8px 14px 8px 9px}
  .chip i{width:22px;height:22px}
  .chip.c1{left:14px;top:20px;right:auto}
  .chip.c2{right:14px;top:62px}
  .chip.c3{display:none}
  /* The price and trial line centres under the full-width buttons, on one line. */
  .fine{text-align:center;margin:16px auto 0}
}
`;

const CSS_PROBLEM = `
.problem{padding-bottom:96px}
.problem .sec-head{max-width:58rem}
.levels{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.lvl{background:#fff;border-radius:var(--r-lg);padding:34px;box-shadow:0 0 0 1px var(--line);position:relative;overflow:hidden;margin:0}
.lvl h3{font:500 clamp(26px,2.4vw,34px)/1.12 var(--display);letter-spacing:-.015em;margin:0 0 12px}
.lvl h3{text-wrap:balance}
.lvl p{margin:0;color:var(--muted);max-width:30rem}
.lvl .clip{position:absolute;right:26px;bottom:-18px;width:96px;transform:rotate(8deg);opacity:.9}
.lvl:first-child{padding-right:130px}
.quote{grid-column:1/-1;background:var(--ink);color:#fff;box-shadow:none;padding:56px clamp(28px,6vw,88px);display:flex;align-items:center}
.quote::before{content:'\\201C';position:absolute;left:clamp(14px,3vw,40px);top:-18px;font:400 160px/1 var(--display);color:var(--accent-on-dark)}
.quote p{font:500 clamp(28px,3.7vw,52px)/1.12 var(--display);letter-spacing:-.015em;color:#fff;max-width:none;position:relative}
.stakes{list-style:none;margin:20px 0 0;padding:0;display:grid;grid-template-columns:repeat(4,1fr);gap:20px}
.stakes li{background:var(--accent-tint);border:1px solid var(--accent-border);border-radius:24px;padding:20px 22px;display:flex;align-items:center;gap:14px}
.stakes svg{width:26px;height:26px;color:var(--accent-700);flex:none}
.stakes b{font:600 19px/1.25 var(--sans)}
@media (max-width:1100px){
  .levels{grid-template-columns:1fr}
  .stakes{grid-template-columns:1fr 1fr}
}
@media (max-width:420px){#problem-h{font-size:clamp(28px,9.4vw,38px)}}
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
.facts h2 em,.facts b em{color:var(--accent-on-dark)}
.facts ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,1fr)}
.facts li{display:flex;align-items:center;padding:6px 32px;border-left:1px solid rgba(255,255,255,.16)}
.facts li:first-child{border-left:0;padding-left:0}
.facts b{display:block;font:500 clamp(30px,3.1vw,44px)/1.08 var(--display);letter-spacing:-.015em}
.facts b em{font-style:normal;font-weight:500;font-synthesis:none}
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

const CSS_PLAN = `
/* "Three steps": the hero's backdrop (gradient, glow, dots), so the page reads
   in chapters. The glow and the dots start below the heading, fading in, and
   the dots stay out of the text column, so the accent and the dimmed steps
   keep their contrast over what is really behind them (e2e/home-contrast.spec.ts). */
.story{position:relative;color:#fff;background:var(--stage)}
.story::before,.story::after{content:'';position:absolute;pointer-events:none}
.story::before{inset:260px 0 0 50%;background-image:var(--dots);background-size:26px 26px;mask-image:linear-gradient(180deg,transparent,#000 220px,transparent 92%);-webkit-mask-image:linear-gradient(180deg,transparent,#000 220px,transparent 92%)}
.story::after{inset:240px 0 0;background:var(--glow) 0 0/100% min(100%,1100px) no-repeat;mask-image:linear-gradient(180deg,transparent,#000 260px);-webkit-mask-image:linear-gradient(180deg,transparent,#000 260px)}
.story>.wrap{position:relative;z-index:1}
.story .sec-head h2{color:#fff}
.story .sec-head h2 em{color:var(--accent-on-dark)}
.how-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
.how-grid article{background:#fff;color:var(--ink);border-radius:var(--r-lg);padding:28px;box-shadow:var(--lift);display:flex;flex-direction:column}
.viz{height:230px;border-radius:24px;background:linear-gradient(160deg,var(--paper),var(--paper-2));display:grid;place-items:center;position:relative;overflow:hidden}
.num{font:500 56px/1 var(--display);font-synthesis:none;color:var(--teal);margin:26px 0 6px;letter-spacing:-.01em}
.how-grid h3{font:500 29px/1.1 var(--display);letter-spacing:-.015em;margin:0 0 10px}
.how-grid p{margin:0;color:var(--muted)}
.how-cta{margin-top:40px}
.qr-sign{background:#fff;border-radius:22px;padding:16px 16px 12px;text-align:center;box-shadow:var(--shadow);transform:rotate(-3deg)}
.qr-sign svg{width:122px;height:122px;margin:0 auto}
.qr-sign b{display:block;font-size:13.5px;margin-top:9px}
.qr-sign small{color:#586a73;font-size:12px}
.checklist{width:78%;display:grid;gap:10px}
.checklist div{display:flex;align-items:center;gap:12px;background:#fff;border-radius:14px;padding:12px 14px;font-weight:700;font-size:15px;box-shadow:0 6px 16px -8px rgba(11,59,60,.3)}
.checklist i{width:24px;height:24px;border-radius:50%;background:#12805C;display:grid;place-items:center;flex:none;color:#fff}
.checklist i svg{width:13px;height:13px}
.checklist span{margin-left:auto;font:700 12px var(--sans);color:var(--teal-700);background:var(--mint-100);padding:3px 9px;border-radius:99px}
.mini-live{width:78%;background:#fff;border-radius:18px;padding:14px;box-shadow:var(--shadow)}
.mini-live .row{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:700;padding:6px 0}
.mini-live .row.plain{font-weight:600;color:#33464f}
.mini-live .row small{margin-left:auto;font-weight:600;color:#586a73}
.mini-live .btns{display:flex;gap:8px;margin-top:10px}
.mini-live .btns span{flex:1;text-align:center;font:700 12.5px var(--sans);padding:9px 6px;border-radius:10px;background:var(--ink);color:#fff}
.mini-live .btns span+span{background:var(--mint-100);color:var(--teal-900)}
@media (max-width:1100px){
  .how-grid{grid-template-columns:1fr}
  .how-grid article{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 32px;align-items:center}
  .how-grid .viz{height:260px}
}
@media (max-width:720px){
  .how-grid article{display:flex;flex-direction:column;align-items:stretch;padding:22px}
  .how-grid .viz{height:auto;min-height:220px;padding:24px 0}
  .mini-live{width:88%}
}
/* The scroll story (wide screens, scroll-driven animation, motion welcome):
   the product picture stays pinned below the header while the three steps
   scroll past, and shows the step at the middle of the screen. Each step's
   words are their own view timeline; the pictures (in the second column,
   overlapping, sticky) and the orange bar follow them. Otherwise, and before
   any of this applies, the three cards above. Nothing traps focus or scroll:
   the steps are plain text in a taller column. */
/* A picture swaps whole (step timing, never part opacity: its words would be
   below AA for that moment), as its step's top reaches the middle (30% of the
   step's cover range); the next one rises 16px into place, on top. */
@keyframes viz-first{0%,70%{opacity:1;animation-timing-function:step-end}70.1%,100%{opacity:0}}
@keyframes viz-mid{0%{opacity:0;translate:0 16px;animation-timing-function:step-end}30%{opacity:1;translate:0 16px;animation-timing-function:ease-out}38%,70%{opacity:1;translate:none;animation-timing-function:step-end}70.1%,100%{opacity:0;translate:none}}
@keyframes viz-last{0%{opacity:0;translate:0 16px;animation-timing-function:step-end}30%{opacity:1;translate:0 16px;animation-timing-function:ease-out}38%,100%{opacity:1;translate:none}}
@keyframes step-on{0%,25%{opacity:.72}37%,62%{opacity:1}74%,100%{opacity:.72}}
@keyframes bar-on{0%,25%{transform:scaleY(0)}37%,62%{transform:scaleY(1)}74%,100%{transform:scaleY(0)}}
@supports (animation-timeline:view()) and (timeline-scope:none){
  @media screen and (min-width:1101px) and (prefers-reduced-motion:no-preference){
    /* The picture is taller than a step, so the first step starts and the last
       ends half the difference further out: it is pinned for all three. */
    .how-grid{--viz-h:min(500px,calc(100vh - 140px));--step-h:max(44vh,300px);--pin-gap:max(0px,calc((var(--viz-h) - var(--step-h)) / 2));grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:0 72px;timeline-scope:--step-1,--step-2,--step-3}
    .how-grid article{display:contents}
    .step-copy{grid-column:1;min-height:var(--step-h);display:flex;flex-direction:column;justify-content:center;position:relative;padding-left:36px;animation:step-on 1ms linear both;animation-range:cover 0% cover 100%}
    .step-copy::before{content:'';position:absolute;left:0;top:calc(50% - 64px);width:6px;height:128px;border-radius:9px;background:var(--accent-on-dark);animation:bar-on 1ms linear both;animation-range:cover 0% cover 100%}
    .step-copy .num,.step-copy h3,.step-copy p{color:#fff}
    .step-copy .num{margin-top:0}
    .how-grid h3{font-size:clamp(36px,3vw,44px)}
    .how-grid p{font-size:20px}
    .how-grid .viz{grid-column:2;grid-row:1/4;align-self:start;position:sticky;top:calc(50vh - var(--viz-h) / 2);height:var(--viz-h);border-radius:var(--r-lg);box-shadow:var(--lift);animation:1ms linear both;animation-range:cover 0% cover 100%}
    .how-grid .viz>*{scale:1.25}
    .how-grid .checklist,.how-grid .mini-live{width:68%}
    .step-1 .step-copy{grid-row:1;view-timeline-name:--step-1;margin-top:var(--pin-gap)}
    .step-2 .step-copy{grid-row:2;view-timeline-name:--step-2}
    .step-3 .step-copy{grid-row:3;view-timeline-name:--step-3;margin-bottom:var(--pin-gap)}
    .step-1 .step-copy,.step-1 .step-copy::before{animation-timeline:--step-1}
    .step-2 .step-copy,.step-2 .step-copy::before{animation-timeline:--step-2}
    .step-3 .step-copy,.step-3 .step-copy::before{animation-timeline:--step-3}
    .step-1 .viz{animation-name:viz-first;animation-timeline:--step-1}
    .step-2 .viz{animation-name:viz-mid;animation-timeline:--step-2}
    .step-3 .viz{animation-name:viz-last;animation-timeline:--step-3}
  }
}
`;
const CSS_SUCCESS = `
.counts{position:relative;background:radial-gradient(70% 60% at 85% 100%,rgba(19,85,87,.95),transparent 70%),var(--ink);color:#fff}
.counts::before{content:'';position:absolute;inset:0;pointer-events:none;background-image:var(--dots);background-size:26px 26px;mask-image:radial-gradient(55% 55% at 85% 100%,#000,transparent);-webkit-mask-image:radial-gradient(55% 55% at 85% 100%,#000,transparent)}
.counts>.wrap{position:relative}
.counts .sec-head h2{color:#fff}
.counts .sec-head h2 em{color:var(--accent-on-dark)}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:stretch}
.panel{background:#fff;color:var(--ink);border-radius:var(--r-lg);padding:30px;display:flex;flex-direction:column;box-shadow:var(--lift)}
.panel .head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px}
.panel .title{font:700 19px var(--sans);margin:0}
.badge-offline{display:inline-flex;align-items:center;gap:8px;background:var(--mint-100);color:var(--teal-900);font:700 12.5px var(--sans);padding:6px 12px;border-radius:99px}
.badge-offline.plain{background:#F1F4F5;color:#33464f}
.badge-offline svg{width:15px;height:15px}
.meter{margin:14px 0 8px;font-weight:700;font-size:15px;display:flex;justify-content:space-between}
.meter span+span{color:#586a73;font-weight:600}
.bar{height:10px;border-radius:99px;background:#E4EAEC;overflow:hidden}
.bar i{display:block;height:100%;width:60%;background:linear-gradient(90deg,var(--teal),#12805C);border-radius:99px}
.roll{list-style:none;margin:18px 0 0;padding:0;display:grid;gap:10px}
.roll li{display:flex;align-items:center;gap:14px;padding:12px 14px;border-radius:14px;background:#F4F7F7;font-weight:700;font-size:15.5px}
.roll li span.m{margin-left:auto;font-weight:600;font-size:13px;color:#586a73}
.roll .cb{width:26px;height:26px;border-radius:8px;border:2px solid #AAB9BF;display:grid;place-items:center;flex:none;background:#fff;color:#fff}
.roll li.ok .cb{background:#12805C;border-color:#12805C}
.roll li.ok .cb svg{width:14px;height:14px}
.roll li.open{background:#FFF5DD}
.roll li.open .cb{border-color:var(--amber)}
.doc-card{margin-top:16px;border:1px solid #E1E6E8;border-radius:16px;padding:20px;background:#FBFCFC}
.doc-card .name{font:500 24px/1.15 var(--display);letter-spacing:-.015em;margin:0 0 2px}
.doc-card small{color:#586a73;font-size:13.5px}
.doc-card ul{list-style:none;margin:16px 0 0;padding:0}
.doc-card li{display:flex;align-items:center;gap:12px;padding:11px 0;border-top:1px solid #E8ECEE;font-weight:600;font-size:15.5px}
.doc-card li svg{width:20px;height:20px;color:var(--teal);flex:none}
.doc-card li span{margin-left:auto;font-size:13px;font-weight:600;color:#586a73}
.dl{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}
.dl span{display:inline-flex;align-items:center;gap:8px;font:700 14.5px var(--sans);padding:12px 18px;border-radius:99px;background:var(--teal);color:#fff}
.dl span+span{background:#fff;color:var(--ink);box-shadow:0 0 0 1.5px #CBD5D9 inset}
.dl svg{width:16px;height:16px}
@media (max-width:1100px){.pair{grid-template-columns:1fr}}
@media (max-width:720px){.panel{padding:22px}.doc-card li span{display:none}}
`;

const CSS_PRICING = `
.price-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:stretch}
.plan{display:flex;flex-direction:column;justify-content:center;background:#fff;border-radius:var(--r-lg);padding:38px;box-shadow:0 0 0 1px var(--line);position:relative}
.plan p{margin:0}
.plan.rec{background:var(--teal);color:#fff;box-shadow:var(--lift)}
.plan .badge{display:inline-block;align-self:flex-start;background:var(--amber);color:#2b1d00;font:700 13.5px var(--sans);padding:6px 13px;border-radius:99px;margin:0 0 16px}
.plan .tier{font:700 15px var(--sans);letter-spacing:.08em;text-transform:uppercase;margin:0 0 10px;color:var(--muted)}
.plan.rec .tier{color:#fff}
.price{font:500 clamp(56px,6vw,84px)/1 var(--display);letter-spacing:-.025em}
.price small{font:600 17px var(--sans);letter-spacing:0;margin-left:8px}
.plan .sub{margin-top:10px}
.price-note{max-width:760px;margin:28px 0 24px;color:var(--muted);font-size:16px}
.price-note strong{color:var(--ink)}
.price-note .cmp-link{margin:12px 0 0}
.price-note .cmp-link a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.price-facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;margin:32px 0 0}
.price-facts h3{font:700 15px var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
.price-facts p,.price-facts ul{margin:0}
.price-facts .clock{font-weight:700;font-size:18px}
.price-facts ul{list-style:none;padding:0}
.price-facts li{display:flex;align-items:flex-start;gap:10px;margin:0 0 8px}
.price-facts .incl svg{width:20px;height:20px;flex:none;margin-top:3px;color:#fff;background:#12805C;border-radius:50%;padding:3px}
.price-facts .sample-packet{margin:4px 0 0}
.price-facts .sample-packet a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.price-facts .not-incl li::before{content:"–";color:var(--muted);width:20px;flex:none;text-align:center}
.price-facts .not-incl .why{color:var(--muted)}
.price-facts li>span{min-width:0;overflow-wrap:anywhere}
@media (max-width:1100px){.price-grid{grid-template-columns:1fr}.price-facts{grid-template-columns:1fr}}
@media (max-width:720px){.plan{padding:28px}.price small{display:block;margin:8px 0 0}}
`;

const CSS_FAQ = `
.faq-sec{padding-bottom:56px}
section[aria-labelledby="faq"]{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:64px;align-items:start}
section[aria-labelledby="faq"] .sec-head{margin:0}
/* The questions, then Refund & Cancellation and Your data as two more rows
   (their own class, so the FAQ data never counts them), all closed. */
.faq-list>details{border-top:1px solid var(--line)}
.faq-list>details:last-child{border-bottom:1px solid var(--line)}
.faq-list summary{cursor:pointer;font:600 19px/1.3 var(--sans);min-height:68px;display:flex;align-items:center;justify-content:space-between;gap:20px;list-style:none;padding:14px 0}
.faq-list summary::-webkit-details-marker{display:none}
.faq-list summary::after{content:'+';flex:none;width:36px;height:36px;border-radius:50%;background:#fff;box-shadow:0 0 0 1px var(--line) inset;display:grid;place-items:center;font:500 22px/1 var(--sans);color:var(--teal-700)}
.faq-list details[open]>summary::after{content:'\\2212';background:var(--teal);color:#fff;box-shadow:none}
details.faq p{margin:0 0 22px;color:var(--muted);max-width:36rem}
/* A row opens and closes to its height (320ms) where motion-v2.js runs: by
   CSS where the browser animates to auto (interpolate-size), by the script
   elsewhere (iPhone Safari). A row opened by a link to something in it
   (/#refunds) opens at once (instant), so the jump lands where it should.
   With no script, or reduced motion, rows open at once. Its circle turns half
   a turn with a spring; a ring around it on hover. */
@media screen and (prefers-reduced-motion:no-preference){
  @supports (interpolate-size:allow-keywords){
    html.motion-on :is(details.faq,details.fine-row){interpolate-size:allow-keywords}
    html.motion-on :is(details.faq,details.fine-row)::details-content{block-size:0;overflow-y:clip;transition:block-size var(--dur-base) var(--ease-out),content-visibility var(--dur-base) allow-discrete}
    html.motion-on :is(details.faq,details.fine-row)[open]::details-content{block-size:auto}
    html.motion-on :is(details.faq,details.fine-row).instant::details-content{transition:none}
  }
}
@media (prefers-reduced-motion:no-preference){
  .faq-list summary::after{transition:rotate 280ms var(--ease-spring),background-color var(--dur-fast) var(--ease-out),box-shadow var(--dur-fast) var(--ease-out)}
  .faq-list details[open]>summary::after{rotate:180deg}
}
@media (hover:hover){
  .faq-list summary:hover::after{box-shadow:0 0 0 1px var(--line) inset,0 0 0 4px rgba(11,59,60,.1)}
  .faq-list details[open]>summary:hover::after{box-shadow:0 0 0 4px rgba(11,59,60,.16)}
}
/* Opening /#refunds or /#data opens the row (the browser opens a <details>
   around a link's target) and lands it whole below the sticky header: the
   heading sits just under the summary, so it keeps the summary's height above it. */
details.fine-row section{position:relative;padding:0 0 26px;max-width:40rem}
details.fine-row section>h2{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;scroll-margin-top:104px}
details.fine-row ul{margin:0;padding-left:1.15rem;display:grid;gap:10px;color:var(--muted);font-size:16px}
details.fine-row li::marker{color:var(--teal)}
details.fine-row li strong{color:var(--ink)}
details.fine-row p{color:var(--muted);margin:14px 0 0;font-size:16px}
@media (max-width:1100px){section[aria-labelledby="faq"]{grid-template-columns:1fr;gap:32px}}
@media (max-width:720px){.faq-list summary{font-size:17px}}
`;
const CSS_FINE = `
/* One contact card under the questions: in a row on a wide screen, stacked on a phone. */
.fine-print{padding:0 0 128px}
section[aria-labelledby="contact"]{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:baseline;gap:12px 40px;background:#fff;border-radius:var(--r-lg);padding:30px 36px;box-shadow:0 0 0 1px var(--line)}
section[aria-labelledby="contact"] h2{font:500 30px/1.1 var(--display);letter-spacing:-.015em;margin:0}
section[aria-labelledby="contact"] p{margin:0;color:var(--muted);font-size:16px}
@media (max-width:1100px){section[aria-labelledby="contact"]{grid-template-columns:1fr;gap:10px}}
@media (max-width:720px){.fine-print{padding-bottom:84px}section[aria-labelledby="contact"]{padding:26px}}
`;
const CSS_CLOSER = `
.closer{background:var(--glow),var(--stage);color:#fff;position:relative;overflow:hidden;text-align:center;padding:136px 0}
.closer::before{content:'';position:absolute;inset:0;background-image:var(--dots);background-size:28px 28px;mask-image:linear-gradient(0deg,#000,transparent 45%);-webkit-mask-image:linear-gradient(0deg,#000,transparent 45%)}
.closer .wrap{position:relative}
.closer h2{font-size:clamp(40px,5.4vw,76px);margin:0 auto 38px;max-width:18ch;color:#fff}
.closer h2 em{color:var(--accent-on-dark)}
.closer .actions{justify-content:center}
@media (max-width:720px){.closer{padding:88px 0}}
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
/** Beside the trial button while the demo is on (decision 0049): secondary. */
const demoButton = (demo: boolean) =>
  demo ? `<a class="btn ghost" href="/try">${tryEn('button2')}</a>` : '';

// The sample QR code (decorative) on the Scan step: a real 25-module code for
// https://entrisa.com, so anyone who scans it from the page lands somewhere useful.
const QR_PATH =
  'M0 0h7v1h-7zM8 0h2v1h-2zM11 0h2v1h-2zM14 0h1v1h-1zM18 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM11 1h1v1h-1zM13 1h2v1h-2zM16 1h1v1h-1zM18 1h1v1h-1zM24 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h6v1h-6zM16 2h1v1h-1zM18 2h1v1h-1zM20 2h3v1h-3zM24 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM10 3h5v1h-5zM18 3h1v1h-1zM20 3h3v1h-3zM24 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM9 4h2v1h-2zM14 4h1v1h-1zM18 4h1v1h-1zM20 4h3v1h-3zM24 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h4v1h-4zM14 5h1v1h-1zM18 5h1v1h-1zM24 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h7v1h-7zM12 7h1v1h-1zM14 7h3v1h-3zM0 8h1v1h-1zM2 8h1v1h-1zM6 8h2v1h-2zM10 8h1v1h-1zM13 8h2v1h-2zM16 8h1v1h-1zM19 8h1v1h-1zM22 8h1v1h-1zM24 8h1v1h-1zM2 9h4v1h-4zM9 9h1v1h-1zM13 9h1v1h-1zM15 9h1v1h-1zM18 9h2v1h-2zM21 9h1v1h-1zM23 9h2v1h-2zM0 10h3v1h-3zM6 10h1v1h-1zM9 10h3v1h-3zM15 10h1v1h-1zM20 10h3v1h-3zM24 10h1v1h-1zM1 11h5v1h-5zM7 11h2v1h-2zM10 11h2v1h-2zM13 11h1v1h-1zM18 11h2v1h-2zM21 11h1v1h-1zM0 12h3v1h-3zM4 12h6v1h-6zM12 12h2v1h-2zM15 12h2v1h-2zM18 12h2v1h-2zM24 12h1v1h-1zM1 13h1v1h-1zM4 13h1v1h-1zM7 13h3v1h-3zM12 13h1v1h-1zM15 13h5v1h-5zM23 13h2v1h-2zM0 14h3v1h-3zM5 14h2v1h-2zM9 14h2v1h-2zM12 14h4v1h-4zM18 14h1v1h-1zM21 14h2v1h-2zM24 14h1v1h-1zM4 15h2v1h-2zM8 15h5v1h-5zM14 15h2v1h-2zM19 15h3v1h-3zM0 16h4v1h-4zM6 16h1v1h-1zM13 16h8v1h-8zM23 16h1v1h-1zM8 17h1v1h-1zM13 17h4v1h-4zM20 17h1v1h-1zM24 17h1v1h-1zM0 18h7v1h-7zM8 18h2v1h-2zM11 18h1v1h-1zM16 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM24 18h1v1h-1zM0 19h1v1h-1zM6 19h1v1h-1zM9 19h1v1h-1zM13 19h1v1h-1zM15 19h2v1h-2zM20 19h1v1h-1zM23 19h2v1h-2zM0 20h1v1h-1zM2 20h3v1h-3zM6 20h1v1h-1zM9 20h1v1h-1zM11 20h3v1h-3zM15 20h6v1h-6zM23 20h2v1h-2zM0 21h1v1h-1zM2 21h3v1h-3zM6 21h1v1h-1zM9 21h2v1h-2zM12 21h1v1h-1zM15 21h1v1h-1zM17 21h1v1h-1zM20 21h1v1h-1zM22 21h2v1h-2zM0 22h1v1h-1zM2 22h3v1h-3zM6 22h1v1h-1zM8 22h1v1h-1zM10 22h1v1h-1zM12 22h4v1h-4zM19 22h3v1h-3zM23 22h2v1h-2zM0 23h1v1h-1zM6 23h1v1h-1zM11 23h2v1h-2zM14 23h1v1h-1zM16 23h1v1h-1zM19 23h2v1h-2zM0 24h7v1h-7zM8 24h1v1h-1zM13 24h2v1h-2zM16 24h2v1h-2zM21 24h1v1h-1zM24 24h1v1h-1z';

const hero = (signup: string, demo: boolean) => `<section class="hero" aria-labelledby="hero-h">
  <div class="wrap">
    <div class="hero-copy">
      <h1 id="hero-h" class="display"><span class="beat">Every visitor.</span> <span class="beat"><span class="b2">Screened, signed,</span> <span class="b3"><em>accounted for.</em></span></span></h1>
      <p class="lead">Put a QR code at your entrance and dock. Visitors scan, answer your screening questions, and sign your rules on their own phone.</p>
      <div class="actions">
        ${trialButton(signup)}
        ${demoButton(demo)}
      </div>
      <p class="fine"><a class="fine-price" href="#pricing">$${String(PRICES.monthly)}/month per location</a> · ${String(TRIAL_DAYS)}-day free trial</p>
    </div>

    <div class="stage" role="img" aria-label="Illustration, with sample data: a visitor's phone showing a health question and a signed set of site rules, next to a staff list titled On site now with four names and arrival times.">
      <div class="block"><span class="sample">Illustration with sample data</span></div>
      <div class="phone" aria-hidden="true">
        <div class="screen">
          <div class="island"></div>
          <div class="status"><span>9:41</span><i><svg width="17" height="11" viewBox="0 0 17 11"><path d="M1 8h2v3H1zM5 6h2v5H5zM9 3.5h2V11H9zM13 1h2v10h-2z" fill="#0B1F2A"/></svg><b></b></i></div>
          <div class="app-head">
            <div class="site"><img src="${SITE_MARK}" alt="" width="22" height="22">Riverside Plant</div>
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
        <div class="person"><div class="av" style="background:var(--teal)">DW</div><div><strong>Dana Whitfield</strong><span>Visitor</span></div><time>8:42 AM</time></div>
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
        <h3>No screening, no signed rules, no way to search it later.</h3>
        <svg class="clip" viewBox="0 0 120 150" aria-hidden="true"><rect x="14" y="14" width="92" height="124" rx="10" fill="#E9E3D4" stroke="#CFC7B3" stroke-width="2"/><rect x="40" y="6" width="40" height="20" rx="6" fill="#B9B09A"/><path d="M30 48h60M30 66h60M30 84h46M30 102h58M30 120h34" stroke="#B9B09A" stroke-width="3" stroke-linecap="round"/></svg>
      </article>
      <article class="lvl">
        <h3>When an auditor asks or the alarm goes off</h3>
        <p>You're digging through a binder or guessing who's still in the building.</p>
      </article>
      <blockquote class="lvl quote">
        <p>Everyone who walks in should go home safe, and you shouldn't need a binder to prove it.</p>
      </blockquote>
    </div>
    <ul class="stakes" aria-label="What a clipboard or a Google Form leaves to chance">
      <li>${icon('doc')}<b>Audit finding</b></li>
      <li>${icon('stop')}<b>Sick visitor on site</b></li>
      <li>${icon('gear')}<b>Expired COI</b></li>
      <li>${icon('users')}<b>Gap at roll call</b></li>
    </ul>
  </div>
</section>`;

const facts = `<section class="facts" aria-labelledby="guide-h">
  <div class="wrap">
    <h2 id="guide-h" class="display">Just a QR code <em>and a phone</em></h2>
    <ul>
      <li><b><em>English</em> &amp; Spanish</b></li>
      <li><b>Works in any <em>phone browser</em></b></li>
      <li><b><em>One-click</em> audit packet</b></li>
      <li><b><em>$${String(PRICES.monthly)}</em>/month per location</b></li>
    </ul>
  </div>
</section>`;

const plan = (
  signup: string,
  demo: boolean,
) => `<section class="sec story on-dark" aria-labelledby="what">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="what" class="display">Three steps. <em>No binder.</em></h2>
    </div>
    <div class="how-grid">
      <article class="step step-1">
        <div class="viz"><div class="qr-sign" aria-hidden="true"><svg viewBox="0 0 25 25" shape-rendering="crispEdges"><path fill="#0B1F2A" d="${QR_PATH}"/></svg><b>Scan to sign in</b><small>Entrance · Dock · Front desk</small></div></div>
        <div class="step-copy">
          <div class="num" aria-hidden="true">01</div>
          <h3>Scan</h3>
          <p>QR code at your entrance or dock.</p>
        </div>
      </article>
      <article class="step step-2">
        <div class="viz"><div class="checklist" aria-hidden="true">
          <div><i>${tick}</i>Screening questions</div>
          <div><i>${tick}</i>Rules signed<span>EN / ES</span></div>
          <div><i>${tick}</i>Certificate of insurance</div>
        </div></div>
        <div class="step-copy">
          <div class="num" aria-hidden="true">02</div>
          <h3>Sign</h3>
          <p>Screening, signed rules, insurance.</p>
        </div>
      </article>
      <article class="step step-3">
        <div class="viz"><div class="mini-live" aria-hidden="true">
          <div class="row"><span class="dot"></span>On site now<small>4 people</small></div>
          <div class="row plain">Roll call, no signal needed</div>
          <div class="btns"><span>Roll call</span><span>Audit packet</span></div>
        </div></div>
        <div class="step-copy">
          <div class="num" aria-hidden="true">03</div>
          <h3>Know who's on site</h3>
          <p>Live list, roll call, audit packet.</p>
        </div>
      </article>
    </div>
    <div class="actions how-cta">${trialButton(signup)}${demoButton(demo)}</div>
  </div>
</section>`;

const who = `<section class="sec tight" aria-labelledby="who">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="who" class="display">Built for your <em>workplace</em></h2>
    </div>
    ${industriesSection(icon)}
  </div>
</section>`;

const roll = (name: string, role: string, ok: boolean) =>
  `<li class="${ok ? 'ok' : 'open'}"><span class="cb">${ok ? tick : ''}</span>${name}<span class="m">${role}</span></li>`;
const packetLine = (what: string, note: string) =>
  `<li>${icon('doc')}${what}<span>${note}</span></li>`;

const success = `<section class="sec counts" aria-labelledby="counts-h">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="counts-h" class="display">Ready for an evacuation. <em>Ready for an audit.</em></h2>
    </div>
    <div class="pair">
      <div class="panel" role="img" aria-label="Illustration, with sample data: an evacuation roll call showing three of five people accounted for, marked as working offline.">
        <div class="head"><p class="title">Evacuation roll call</p><span class="badge-offline">${icon('wifi-off')}Works offline</span></div>
        <div class="meter"><span>3 of 5 accounted for</span><span>2 to find</span></div>
        <div class="bar"><i></i></div>
        <ul class="roll">
          ${roll('Dana Whitfield', 'Visitor', true)}
          ${roll('Marcos Reyes', 'HVAC contractor', true)}
          ${roll('Priya Nair', 'Auditor', true)}
          ${roll('Tom Becker', 'Driver', false)}
          ${roll('Luis Ortega', 'Contractor', false)}
        </ul>
      </div>
      <div class="panel" id="audit" role="img" aria-label="Illustration, with sample data: an audit packet listing the visit log, screening results, signed site rules and certificates of insurance, with PDF and spreadsheet downloads.">
        <div class="head"><p class="title">Audit packet</p><span class="badge-offline plain">One click</span></div>
        <div class="doc-card">
          <p class="name">Visit records</p>
          <small>Riverside Plant · sample data</small>
          <ul>
            ${packetLine('Every visit, in order', 'who and when')}
            ${packetLine('Screening results', 'per visit')}
            ${packetLine('Signed site rules', 'exact wording kept')}
            ${packetLine('Certificates of insurance', 'current and expired')}
          </ul>
          <div class="dl"><span>${icon('down')}Audit packet (PDF)</span><span>${icon('down')}Spreadsheet</span></div>
        </div>
      </div>
    </div>
  </div>
</section>`;

/** The Included list: scheduling just before the records line (always the
 * last item), and only while it is on. */
const includedItems = (scheduling: boolean): readonly string[] =>
  scheduling
    ? [...P.included.en.slice(0, -1), DELIVERY_TEXT.included.en, ...P.included.en.slice(-1)]
    : P.included.en;

// The paragraph under the plans is one of the parts a payment processor
// reviewed (test/api/fixtures/stripe-reviewed.html): keep it word for word.
// The comparison link (decision 0066) is its own paragraph, outside it.
const pricing = (
  signup: string,
  scheduling: boolean,
) => `<section class="sec" aria-labelledby="pricing">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="pricing" class="display">One price per location. <em>Everything included.</em></h2>
    </div>
    <div class="price-grid">
      <div class="plan rec">
        <p class="badge">${P.yearlyBadge.en}</p>
        <p class="tier">${P.yearlyTier.en}</p>
        <p class="price">$${String(PRICES.yearly)}<small>${P.yearlyUnit.en}</small></p>
        <p class="sub">${P.yearlySub.en}</p>
      </div>
      <div class="plan">
        <p class="tier">${P.monthlyTier.en}</p>
        <p class="price">$${String(PRICES.monthly)}<small>${P.monthlyUnit.en}</small></p>
      </div>
    </div>
    <div class="price-facts">
      <div>
        <h3>${P.clockHeading.en}</h3>
        <p class="clock">${P.clockTrial.en}, ${P.clockRefund.en}.</p>
      </div>
      <div>
        <h3>${P.includedHeading.en}</h3>
        <ul class="incl">${includedItems(scheduling)
          .map((item) => `<li>${tick}${escapeHtml(item)}</li>`)
          .join('')}</ul>
        <p class="sample-packet"><a href="${SAMPLE_PACKET_PATH}">${P.samplePacket.en}</a></p>
      </div>
      <div>
        <h3>${P.notIncludedHeading.en}</h3>
        <ul class="not-incl">${P.notIncluded.en
          .map(
            ([item, why]) =>
              `<li><span>${item}${why ? ` <span class="why">(${why})</span>` : ''}</span></li>`,
          )
          .join('')}</ul>
      </div>
    </div>
    <div class="price-note">
<p><strong>${String(TRIAL_DAYS)}-day free trial.</strong> A payment method is required to start; you are not charged until the trial ends, and you can cancel any time before then. Prices in US dollars, plus any tax that applies.</p>
<p>Sites in the US and Canada can sign up today, billed in US dollars, with visitor sign-in in English and Spanish.</p>
<p class="cmp-link"><a href="/compare">How ${COMPANY.product} compares</a> · <a href="/plain-terms">${P.plainTerms.en}</a></p>
    </div>
    <div class="actions">${trialButton(signup)}</div>
  </div>
</section>`;

/** The visible "Questions, answered" items, and the FAQPage data built from the
 * same words (decision 0043). Answers are HTML; the data gets their text. */
const FAQ_ITEMS: readonly { question: string; answer: string }[] = [
  {
    question: 'Do I need a payment method for the trial?',
    answer: `Yes. A payment method is required to start the ${String(TRIAL_DAYS)}-day free trial.`,
  },
  {
    question: 'When am I charged?',
    answer:
      'Not until the trial ends, and not at all if you cancel before then. After that, each month or year until you cancel.',
  },
  {
    question: 'How do I cancel?',
    answer: `From the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.`,
  },
  {
    question: 'Does it work in Spanish?',
    answer: `Yes. ${COMPANY.product} works in English and Spanish, and your rules can be signed in either.`,
  },
];

/** The questions shown: delivery scheduling's after the others, only while it is on. */
const faqItems = (scheduling: boolean) => (scheduling ? [...FAQ_ITEMS, DELIVERY_FAQ] : FAQ_ITEMS);

/**
 * What the front page tells search engines (schema.org), after the
 * Organization layout() gives every page: the product with its two prices per
 * location, and the FAQ above. No ratings or reviews: there are none to show.
 */
export const homeStructuredData = (scheduling: boolean): readonly JsonLdNode[] => [
  softwareApplication(),
  {
    '@type': 'FAQPage',
    mainEntity: faqItems(scheduling).map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer.replace(/<[^>]+>/g, '') },
    })),
  },
];

// The FAQ, data and contact <section> tags stay bare: tests find them by their
// exact tag. Refund & Cancellation and Your data are the list's last two rows,
// each its reviewed <section> inside a closed <details> of its own class.
const faq = (scheduling: boolean) => `<div class="sec tight faq-sec">
  <div class="wrap">
<section aria-labelledby="faq">
    <div class="sec-head">
      <h2 id="faq" class="display">Questions, <em>answered.</em></h2>
    </div>
    <div class="faq-list">
${faqItems(scheduling)
  .map(
    (item) =>
      `  <details class="faq"><summary>${item.question}</summary><p>${item.answer}</p></details>\n`,
  )
  .join('')}  <details class="fine-row"><summary>Refund &amp; Cancellation</summary>
${refunds}
  </details>
  <details class="fine-row"><summary>Your data</summary>
${yourData}
  </details>
    </div>
</section>
  </div>
</div>`;

// The Refund & Cancellation section is reviewed too: word for word.
const refunds = `<section aria-labelledby="refunds">
  <h2 id="refunds">Refund &amp; Cancellation</h2>
  <ul>
    <li><strong>Cancel any time</strong> from the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.</li>
    <li><strong>Paid subscriptions</strong> stay active until the end of the period already paid for, then stop renewing.</li>
    <li><strong>Refunds:</strong> ask within 60 days after your first paid charge and we refund everything you have paid, in full, for any reason, and your plan ends. Ask from the Billing page, where the refund is issued at once, or by email. After 60 days, partly used periods are not refunded, except where the law requires it or we made a billing mistake.</li>
    <li><strong>Your records:</strong> you can sign in and download them for 30 days after your subscription ends; then they are deleted.</li>
  </ul>
  <p>Full terms: <a href="/terms#refunds">Terms of Service, section 4</a>.</p>
</section>`;

const yourData = `<section aria-labelledby="data">
  <h2 id="data">Your data</h2>
  <ul>
    <li><strong>Visit records and signed agreements</strong> are kept for the period each site chooses, from 1 to 7 years (2 years unless the site changes it). Every night, records older than that are deleted.</li>
    <li><strong>When a customer cancels,</strong> the site's staff can sign in and export its records for 30 days after the subscription ends. Then all of the site's data is deleted.</li>
    <li><strong>ID photos:</strong> ${COMPANY.product} does not collect them.</li>
    <li>The details are in the <a href="/privacy">Privacy Policy</a> and the <a href="/dpa">Data Processing Addendum</a>.</li>
  </ul>
</section>`;

const contact = `<div class="fine-print">
  <div class="wrap">
<section aria-labelledby="contact">
  <h2 id="contact">Questions?</h2>
  <p>Email <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>, or visit <a href="/support">Support</a>.</p>
</section>
  </div>
</div>`;

const closer = (signup: string) => `<section class="closer on-dark" aria-labelledby="closer-h">
  <div class="wrap">
    <h2 id="closer-h" class="display">Ditch the <em>clipboard.</em></h2>
    <div class="actions">${trialButton(signup, 'light')}</div>
  </div>
</section>`;

export function homePage(
  appUrl: string,
  options: { demo?: boolean; scheduling?: boolean } = {},
): string {
  const signup = `${escapeHtml(appUrl)}/signup`;
  // Delivery scheduling (decision 0047): its lines and section only while the
  // server switch is on; off, the page is exactly as before.
  const scheduling = options.scheduling === true;
  // The demo band, under the hero (decision 0049), only while the demo is on.
  const body = `${ICONS}
<main>
${hero(signup, options.demo === true)}
${options.demo ? tryBand() : ''}
${problem}
${facts}
${plan(signup, options.demo === true)}
${videoSection(scheduling)}
${scheduling ? `${deliverySection(icon)}\n` : ''}${who}
${success}
${pricing(signup, scheduling)}
${faq(scheduling)}
${contact}
${closer(signup)}
</main>`;
  return layout(
    `Visitor Sign-In App for Plants & Warehouses | ${COMPANY.product}`,
    `QR visitor sign-in for plants and warehouses: screening, signed site rules, insurance certificates. $${String(PRICES.monthly)}/location a month, ${String(TRIAL_DAYS)}-day free trial.`,
    appUrl,
    body,
    CSS_BASE +
      CSS_HERO +
      CSS_PROBLEM +
      CSS_FACTS +
      CSS_PLAN +
      CSS_WHO +
      CSS_SUCCESS +
      CSS_PRICING +
      CSS_FAQ +
      CSS_FINE +
      CSS_CLOSER +
      (options.demo ? CSS_TRY : '') +
      CSS_VIDEO +
      (scheduling ? CSS_DELIVERY : ''),
    // The industry cards', the video's and the motion's scripts (decisions
    // 0046, 0050, 0114): the front page only.
    {
      path: '/',
      jsonLd: homeStructuredData(scheduling),
      scripts: ['/site/industries-v1.js', '/site/video-v11.js', '/site/motion-v2.js'],
      demo: options.demo === true,
      scheduling,
    },
  );
}
