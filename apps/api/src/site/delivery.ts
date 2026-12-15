// Delivery scheduling on the front page (decision 0047): a line under the
// hero, a section after "Three steps. No binder.", a line under the prices, a
// question and a line in /llms.txt. All of it only while SCHEDULING_ENABLED is
// on; with it off the front page is byte for byte what it was before
// (site.test.ts compares it with a saved copy).
//
// Every claim is something the code does today: the booking window and the
// grid come from slots.ts; the doors, the six-character code and check-in
// attaching the booking are in domain/scheduling.ts. Nothing here mentions
// reminders, texts or integrations: there are none.
//
// The front page is English (decision 0046). Each line's Spanish is kept here,
// waiting for a Spanish front page; a test keeps every pair whole.
// es: needs a native read
import { HORIZON_DAYS, STEP_MINUTES } from '../domain/slots.ts';

export const DELIVERY_TEXT = {
  heroLine: {
    en: 'Carriers can book their delivery time, and the dock sees the day’s schedule.',
    es: 'Los transportistas pueden reservar la hora de su entrega, y el andén ve la agenda del día.',
  },
  heading: { en: 'Delivery scheduling', es: 'Citas de entrega' },
  body: {
    en: 'Carriers book a slot from your site’s booking link, with no account to create. Your dock sees the day’s bookings in one list. When the driver checks in at the gate, the booking attaches to that check-in.',
    es: 'Los transportistas reservan un horario desde el enlace de citas de su sitio, sin crear una cuenta. Su andén ve las citas del día en una sola lista. Cuando el conductor se registra en la entrada, la cita queda vinculada a ese registro.',
  },
  listLabel: { en: 'What it does today', es: 'Lo que hace hoy' },
  capacity: {
    en: 'Slot capacity per site: set how many dock doors you have, and a delivery or pickup time is offered while a door is free, never when every door is taken.',
    es: 'Capacidad por sitio: indique cuántas puertas de andén tiene, y una hora de entrega o recolección se ofrece mientras haya una puerta libre, nunca cuando todas están ocupadas.',
  },
  window: {
    en: `A ${String(HORIZON_DAYS)}-day booking window, in ${String(STEP_MINUTES)}-minute slots within your open hours.`,
    es: `Un periodo de reserva de ${String(HORIZON_DAYS)} días, en horarios de ${String(STEP_MINUTES)} minutos dentro de su horario de atención.`,
  },
  code: {
    en: 'A six-character booking code, matched at check-in so the visit is linked to its booking.',
    es: 'Un código de reserva de seis caracteres, que se compara al registrarse para vincular la visita con su cita.',
  },
  more: {
    en: 'How dock booking works',
    es: 'Cómo funcionan las citas para el andén',
  },
  // Pricing: every plan includes everything (decision 0010), so it is said once.
  included: {
    en: 'Every plan includes delivery scheduling.',
    es: 'Todos los planes incluyen las citas de entrega.',
  },
  faqQuestion: {
    en: 'Can carriers book a delivery time?',
    es: '¿Los transportistas pueden reservar una hora de entrega?',
  },
  faqAnswer: {
    en: `Yes. Send them your site’s booking link: they pick a time in the next ${String(HORIZON_DAYS)} days with no account and get a six-character code to type at check-in. A driver without a booking can still check in, and your staff decide at the gate.`,
    es: `Sí. Envíeles el enlace de citas de su sitio: eligen una hora en los próximos ${String(HORIZON_DAYS)} días sin crear una cuenta y reciben un código de seis caracteres para escribir al registrarse. Un conductor sin cita puede registrarse igual, y su personal decide en la entrada.`,
  },
  llms: {
    en: `Delivery scheduling: carriers book a delivery or pickup time from a site's booking link, with no account, in the next ${String(HORIZON_DAYS)} days on a ${String(STEP_MINUTES)}-minute grid, limited by the site's dock doors; the dock sees the day's bookings, and a six-character code links the booking to the driver's check-in. Included in the price.`,
    es: `Citas de entrega: los transportistas reservan una hora de entrega o recolección desde el enlace de citas de un sitio, sin cuenta, en los próximos ${String(HORIZON_DAYS)} días en intervalos de ${String(STEP_MINUTES)} minutos, según las puertas de andén del sitio; el andén ve las citas del día y un código de seis caracteres vincula la cita con el registro del conductor. Incluido en el precio.`,
  },
} as const satisfies Record<string, { en: string; es: string }>;

type Key = keyof typeof DELIVERY_TEXT;
const en = (key: Key) => DELIVERY_TEXT[key].en;

/** The solution page the section links to (registry.ts, SCHEDULING_PAGES). */
export const DOCK_PAGE = '/dock-scheduling';

/** The line under the hero's lead. */
export const deliveryHeroLine = () => `<p class="hero-sched">${en('heroLine')}</p>`;

/** The section after the plan. `icon` draws one of the page's sprite icons. */
export const deliverySection = (
  icon: (name: string) => string,
) => `<section class="sec tight sched" aria-labelledby="sched-h">
  <div class="wrap sched-grid">
    <div>
      <h2 id="sched-h" class="display">${en('heading')}</h2>
      <p class="lead">${en('body')}</p>
      <div class="actions sched-cta"><a class="btn ghost" href="${DOCK_PAGE}">${en('more')} ${icon('arrow')}</a></div>
    </div>
    <ul class="sched-list" aria-label="${en('listLabel')}">
      <li>${icon('truck')}<span>${en('capacity')}</span></li>
      <li>${icon('doc')}<span>${en('window')}</span></li>
      <li>${icon('check')}<span>${en('code')}</span></li>
    </ul>
  </div>
</section>`;

/** The line under the two plans. */
export const deliveryIncluded = (tick: string) =>
  `<p class="price-incl">${tick}${en('included')}</p>`;

/** The question, in the shape of the front page's FAQ items. */
export const DELIVERY_FAQ = { question: en('faqQuestion'), answer: en('faqAnswer') } as const;

/** The /llms.txt line. */
export const deliveryLlmsLine = () => `- ${en('llms')}`;

export const CSS_DELIVERY = `
.hero-sched{margin:14px 0 0;max-width:34rem;color:var(--muted);line-height:1.55;font-size:clamp(16px,1.3vw,18px);text-wrap:pretty}
.sched-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:56px;align-items:start}
.sched h2{margin:0 0 18px}
.sched-cta{margin-top:30px}
.sched-list{list-style:none;margin:0;padding:0;display:grid;gap:16px}
.sched-list li{display:flex;gap:16px;align-items:flex-start;background:#fff;border-radius:var(--r-lg);padding:22px 24px;box-shadow:0 0 0 1px var(--line);font-size:17px;line-height:1.45}
.sched-list svg{width:24px;height:24px;flex:none;color:var(--teal);margin-top:1px}
.price-incl{display:flex;align-items:center;gap:10px;margin:24px 0 0;font-weight:700;font-size:17px}
.price-incl svg{width:22px;height:22px;flex:none;color:#fff;background:#1BB37B;border-radius:50%;padding:4px}
@media (max-width:1100px){.sched-grid{grid-template-columns:1fr;gap:36px}}
@media (max-width:720px){.sched-list li{padding:18px;font-size:16px}}
`;
