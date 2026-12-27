// The front page's three industry cards (decision 0046). One is open at a time:
// it is the big teal card and shows a sample of what Entrisa does for that kind
// of site; the others are compact grey cards. /site/industries-v1.js makes a
// card's heading a button that opens it. Without that script the page is as
// before: food open, the others showing their descriptions.
//
// Every sample line is something the product does today, in its own words:
// the warehouse pack's driver questions, the staff app's "On site now" list and
// the message a visitor sees when the site needs a current certificate.

/** English and Spanish for each new string. The front page is English today;
 * the Spanish waits for a Spanish front page (a test keeps every pair whole). */
export const INDUSTRY_TEXT = {
  foodTitle: {
    en: 'Food, beverage and supplement plants',
    es: 'Plantas de alimentos, bebidas y suplementos',
  },
  foodDesc: {
    en: 'Screen out illness at the entrance and keep the visitor records SQF, BRCGS, FDA, and CFIA auditors ask for.',
    es: 'Detenga las enfermedades en la entrada y guarde los registros de visitantes que piden los auditores de SQF, BRCGS, la FDA y la CFIA.',
  },
  foodCaption: {
    en: 'Illustration, with sample data: a health check answered yes, and entry stopped.',
    es: 'Ilustración, con datos de ejemplo: una pregunta de salud respondida con sí y la entrada detenida.',
  },
  logisticsTitle: { en: 'Warehouses and 3PL', es: 'Almacenes y operadores logísticos (3PL)' },
  logisticsDesc: {
    en: 'Drivers and contractors checked in at the dock or front desk, with PO/BOL numbers and a live on-site list.',
    es: 'Conductores y contratistas registrados en el andén o en la recepción, con números de orden de compra o conocimiento de embarque y una lista en vivo de quién está en el sitio.',
  },
  logisticsCaption: {
    en: 'Illustration, with sample data: a driver signing in at the dock, and the list of who is on site now.',
    es: 'Ilustración, con datos de ejemplo: un conductor registrándose en el andén y la lista de quién está en el sitio ahora.',
  },
  // The warehouse pack's driver type and its questions (packs/warehouse_manufacturing.json).
  driver: { en: 'Driver', es: 'Conductor' },
  driverPurpose: {
    en: 'Are you picking up or delivering?',
    es: '¿Viene a recoger o a entregar?',
  },
  pickingUp: { en: 'Picking up', es: 'Recoger' },
  delivering: { en: 'Delivering', es: 'Entregar' },
  both: { en: 'Both', es: 'Ambos' },
  loadNumber: {
    en: 'PO, BOL or load number',
    es: 'Número de orden de compra, conocimiento de embarque o carga',
  },
  // The staff app's On site screen (apps/web/src/i18n/staff-*.ts).
  onSiteNow: { en: 'On site now', es: 'En el sitio ahora' },
  onSiteCount: { en: '3 on site', es: '3 en el sitio' },
  sampleData: { en: 'Sample data', es: 'Datos de ejemplo' },
  contractor: { en: 'Contractor', es: 'Contratista' },
  since642: { en: 'Since 6:42 AM', es: 'Desde las 6:42' },
  since715: { en: 'Since 7:15 AM', es: 'Desde las 7:15' },
  since730: { en: 'Since 7:30 AM', es: 'Desde las 7:30' },
  manufacturingTitle: { en: 'Manufacturing', es: 'Manufactura' },
  manufacturingDesc: {
    en: 'Make sure contractors sign your safety rules and have current insurance on file before work starts.',
    es: 'Asegúrese de que los contratistas firmen sus reglas de seguridad y tengan un seguro vigente en archivo antes de empezar a trabajar.',
  },
  manufacturingCaption: {
    en: 'Illustration, with sample data: a contractor’s certificate of insurance with a date that has passed, and the message the contractor sees.',
    es: 'Ilustración, con datos de ejemplo: el certificado de seguro de un contratista con una fecha vencida y el mensaje que ve el contratista.',
  },
  // The visitor's document step (apps/web/src/i18n/en.ts, es.ts).
  certificate: { en: 'Certificate of insurance', es: 'Certificado de seguro' },
  expirationDate: { en: 'Expiration date', es: 'Fecha de vencimiento' },
  expiredDate: { en: '11/30/2026', es: '30/11/2026' },
  expiredBlock: {
    en: 'This date has passed. This site needs a current certificate before you enter.',
    es: 'Esta fecha ya pasó. Este sitio necesita un certificado vigente antes de que entre.',
  },
} as const satisfies Record<string, { en: string; es: string }>;

type Key = keyof typeof INDUSTRY_TEXT;
const en = (key: Key) => INDUSTRY_TEXT[key].en;

/** The industry section. `icon` draws one of the page's sprite icons. */
export function industriesSection(icon: (name: string) => string): string {
  const card = (
    key: 'food' | 'logistics' | 'manufacturing',
    iconName: string,
    title: Key,
    desc: Key,
    caption: Key,
    sample: string,
    open: boolean,
  ) => `<article class="tile ind${open ? ' is-active' : ''}" data-ind="${key}">
        <span class="ind-check" aria-hidden="true">${icon('check')}</span>
        <div class="ico">${icon(iconName)}</div>
        <h3 class="ind-h" id="ind-${key}-h">${en(title)}</h3>
        <p class="ind-desc">${en(desc)}</p>
        <div class="ind-panel" id="ind-${key}-panel"${open ? '' : ' hidden'}>
          ${sample.replace('<div class="stop" aria-hidden="true">', `<div class="stop" role="img" aria-label="${en(caption)}">`)}
        </div>
      </article>`;

  // As before this change: the health check, word for word.
  const food = `<div class="stop" aria-hidden="true">
          <div class="stop-ui">
            <div class="k">Health check</div>
            <div class="q">Any vomiting, diarrhea or fever in the last 48 hours?</div>
            <div class="yn"><span class="warn">Yes</span><span>No</span></div>
            <div class="stop-msg">${icon('stop')}<div><b>Entry stopped</b>Please don't enter the plant today.</div></div>
          </div>
        </div>`;

  const onSite = (name: string, type: Key, since: Key) =>
    `<li>${name}<span>${en(type)} · ${en(since)}</span></li>`;
  const logistics = `<div class="stop" aria-hidden="true">
          <div class="stop-ui">
            <div class="k">${en('driver')}</div>
            <div class="q">${en('driverPurpose')}</div>
            <div class="yn yn3"><span>${en('pickingUp')}</span><span class="on">${en('delivering')}</span><span>${en('both')}</span></div>
            <div class="ind-fld"><span class="l">${en('loadNumber')}</span><span class="v">48213</span></div>
            <div class="ind-onsite">
              <div class="ind-row"><span class="ind-dot"></span>${en('onSiteNow')}<small>${en('onSiteCount')}</small></div>
              <ul>
                ${onSite('Luis Ortega', 'driver', 'since642')}
                ${onSite('Kim Nguyen', 'driver', 'since715')}
                ${onSite('Ray Doyle', 'contractor', 'since730')}
              </ul>
              <div class="ind-sample">${en('sampleData')}</div>
            </div>
          </div>
        </div>`;

  const manufacturing = `<div class="stop" aria-hidden="true">
          <div class="stop-ui">
            <div class="k">${en('certificate')}</div>
            <div class="ind-fld"><span class="l">${en('expirationDate')}</span><span class="v bad">${en('expiredDate')}</span></div>
            <div class="stop-msg">${icon('stop')}<div>${en('expiredBlock')}</div></div>
          </div>
        </div>`;

  return `<div class="bento inds" data-industries>
      ${card('food', 'factory', 'foodTitle', 'foodDesc', 'foodCaption', food, true)}
      ${card('logistics', 'truck', 'logisticsTitle', 'logisticsDesc', 'logisticsCaption', logistics, false)}
      ${card('manufacturing', 'gear', 'manufacturingTitle', 'manufacturingDesc', 'manufacturingCaption', manufacturing, false)}
    </div>`;
}

/**
 * The open card is the big teal one: on a wide screen it takes the left slot
 * (order), on a phone it opens in place. The others are compact grey cards:
 * text 6.5:1 (muted) and 14.3:1 (ink) on #E9EDEF, edge 3.2:1 on the card and
 * 3.3:1 on the page. The change animates as a view transition, 200ms, and not
 * at all under prefers-reduced-motion.
 */
export const CSS_WHO = `
.bento{display:grid;grid-template-columns:repeat(12,1fr);gap:20px}
.tile{border-radius:var(--r-lg);padding:36px;position:relative;overflow:hidden}
.tile h3{font:500 clamp(26px,2.3vw,32px)/1.12 var(--display);letter-spacing:-.015em;margin:22px 0 12px}
.tile p{margin:0}
.ico{width:56px;height:56px;border-radius:16px;display:grid;place-items:center}
.ico svg{width:28px;height:28px}
.ind{grid-column:span 12;display:flex;flex-direction:column;background:#E9EDEF;color:var(--ink);box-shadow:0 0 0 1px #76878F}
.ind .ico{background:#fff;color:var(--teal-700)}
.ind .ind-desc{color:var(--muted)}
.ind.is-active{background:var(--teal);color:#fff;box-shadow:inset 0 0 0 3px #fff,0 0 0 1px var(--teal)}
/* The open card says so without colour too: a white ring and a check badge
   (decorative; aria-expanded on its button says it). Only on .is-active, which
   /site/industries-v1.js moves; without the script the food card has it. */
.ind-check{display:none}
.ind.is-active .ind-check{display:grid;place-items:center;position:absolute;top:24px;right:24px;width:44px;height:44px;border-radius:50%;background:#fff;color:var(--teal);pointer-events:none}
.ind-check svg{width:24px;height:24px}
.ind.is-active .ico{background:rgba(255,255,255,.16);color:#fff}
.ind.is-active .ind-desc{color:#fff;font-size:18px;max-width:30rem}
.ind-panel[hidden]{display:none}
.ind-btn{display:block;width:100%;min-height:44px;margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:left;cursor:pointer}
.ind-btn::after{content:'';position:absolute;inset:0;border-radius:inherit}
.ind-btn:focus-visible{outline:3px solid var(--ink);outline-offset:4px;border-radius:6px}
.ind.is-active .ind-btn{cursor:default}
.ind.is-active .ind-btn:focus-visible{outline-color:#fff}
.ind[data-ind=food]{view-transition-name:ind-food}
.ind[data-ind=logistics]{view-transition-name:ind-logistics}
.ind[data-ind=manufacturing]{view-transition-name:ind-manufacturing}
::view-transition-group(ind-food),::view-transition-group(ind-logistics),::view-transition-group(ind-manufacturing){animation-duration:.2s;animation-timing-function:ease}
::view-transition-old(root),::view-transition-new(root){animation:none}
@media (prefers-reduced-motion:reduce){::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}}
@media (min-width:900px){
  .ind{grid-column:span 5}
  .ind.is-active{grid-column:span 7;grid-row:span 2;order:-1}
}
.stop{margin-top:auto;padding-top:34px}
.stop-ui{background:#fff;color:var(--ink);border-radius:22px;padding:20px;max-width:430px;box-shadow:var(--lift);transform:rotate(-1.5deg)}
.stop-ui .q{font-weight:700;margin:4px 0 12px;font-size:16px}
.stop-ui .yn{max-width:230px}
.stop-ui .yn3{grid-template-columns:repeat(3,1fr);max-width:none}
.stop-ui .yn span.warn{background:#B42318;border-color:#B42318;color:#fff}
.stop-msg{margin-top:14px;display:flex;gap:12px;background:#FDECEA;border-radius:14px;padding:13px 14px;color:#7A1A12;font-size:14.5px;line-height:1.4}
.stop-msg svg{width:22px;height:22px;flex:none;color:#B42318}
.stop-msg b{display:block}
.ind-fld{margin-top:12px;display:flex;flex-direction:column;gap:4px}
.ind-fld .l{font-size:13px;font-weight:600;color:#33464f}
.ind-fld .v{border:1.5px solid #CBD5D9;border-radius:11px;padding:8px 12px;font-weight:600}
.ind-fld .v.bad{border-color:#B42318}
.ind-onsite{margin-top:14px;border-top:1px solid #E3E8EA;padding-top:12px;font-size:14px}
.ind-row{display:flex;align-items:center;gap:8px;font-weight:700}
.ind-row small{margin-left:auto;font-weight:600;color:#44565F}
.ind-dot{width:8px;height:8px;border-radius:50%;background:#12805C}
.ind-onsite ul{list-style:none;margin:8px 0 0;padding:0}
.ind-onsite li{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-weight:600}
.ind-onsite li span{color:#44565F;font-weight:500;text-align:right}
.ind-sample{margin-top:6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#44565F}
@media (max-width:720px){.tile{padding:26px}}
`;
