// Appointment and delivery scheduling on the front page (decision 0047): a
// section after the video, an item of the pricing's Included list (just
// before the records line), a question and a line in /llms.txt. All of it only while SCHEDULING_ENABLED is
// on; with it off the front page is byte for byte what it was before
// (site.test.ts compares it with a saved copy).
//
// Every claim is something the code does today: the booking window and the
// grid come from slots.ts; the doors, the six-character code and check-in
// attaching the booking are in domain/scheduling.ts; the 'visit' kind (a
// booking that uses no door) is in @app/shared/scheduling. Nothing here mentions
// reminders, texts or integrations: there are none.
//
// The front page is English (decision 0046). Each line's Spanish is kept here,
// waiting for a Spanish front page; a test keeps every pair whole.
// es: needs a native read
import { HORIZON_DAYS, STEP_MINUTES } from '../domain/slots.ts';

export const DELIVERY_TEXT = {
  heading: { en: 'Appointment & delivery scheduling', es: 'Citas y entregas programadas' },
  body: {
    en: 'Any client or carrier can schedule an appointment with your unique booking link — no account needed. Your team sees the day’s delivery and appointment schedule. At check-in, the appointment links right to the visit.',
    es: 'Cualquier cliente o transportista puede programar una cita con el enlace de citas único de su sitio, sin necesidad de una cuenta. Su equipo ve la agenda de entregas y citas del día. Al registrarse, la cita queda vinculada directamente a la visita.',
  },
  listLabel: { en: 'What it does today', es: 'Lo que hace hoy' },
  capacity: {
    en: 'Match your dock capacity: set your number of dock doors, and delivery or pickup times show up when a door is free.',
    es: 'Ajústelo a la capacidad de su andén: indique cuántas puertas de andén tiene, y las horas de entrega o recolección aparecen cuando hay una puerta libre.',
  },
  window: {
    en: `${String(HORIZON_DAYS)}-day window in ${String(STEP_MINUTES)}-minute slots, inside your receiving hours.`,
    es: `Un periodo de ${String(HORIZON_DAYS)} días en horarios de ${String(STEP_MINUTES)} minutos, dentro de su horario de recepción.`,
  },
  code: {
    en: 'Six-character confirmation code links the driver’s check-in straight to their appointment.',
    es: 'Un código de confirmación de seis caracteres vincula el registro del conductor directamente con su cita.',
  },
  more: {
    en: 'See how scheduling works',
    es: 'Vea cómo funcionan las citas',
  },
  // Pricing: the last item of the Included list, with the same tick as the
  // others (one price, everything included: decision 0010).
  included: { en: 'Appointment & delivery scheduling', es: 'Citas y entregas programadas' },
  faqQuestion: {
    en: 'Can clients or carriers book an appointment?',
    es: '¿Los clientes o transportistas pueden reservar una cita?',
  },
  faqAnswer: {
    en: `Yes. Send them your site’s booking link: they pick a delivery, pickup, or visit in the next ${String(HORIZON_DAYS)} days with no account and get a six-character code for check-in. Anyone without an appointment can still check in, and your team decides at the dock or entrance.`,
    es: `Sí. Envíeles el enlace de citas de su sitio: eligen una entrega, una recolección o una visita en los próximos ${String(HORIZON_DAYS)} días sin crear una cuenta y reciben un código de seis caracteres para registrarse. Quien no tenga cita puede registrarse igual, y su equipo decide en el andén o en la entrada.`,
  },
  llms: {
    en: `Appointment & delivery scheduling: clients and carriers book a delivery, pickup or visit from a site's booking link, with no account, in the next ${String(HORIZON_DAYS)} days on a ${String(STEP_MINUTES)}-minute grid, with deliveries and pickups limited by the site's dock doors; the site's team sees the day's schedule, and a six-character code links the appointment to the check-in. Included in the price.`,
    es: `Citas y entregas programadas: clientes y transportistas reservan una entrega, una recolección o una visita desde el enlace de citas de un sitio, sin cuenta, en los próximos ${String(HORIZON_DAYS)} días en intervalos de ${String(STEP_MINUTES)} minutos, con las entregas y recolecciones limitadas por las puertas de andén del sitio; el equipo del sitio ve la agenda del día, y un código de seis caracteres vincula la cita con el registro. Incluido en el precio.`,
  },
} as const satisfies Record<string, { en: string; es: string }>;

type Key = keyof typeof DELIVERY_TEXT;
const en = (key: Key) => DELIVERY_TEXT[key].en;
/** A line for the page's HTML: "&" as "&amp;". */
const html = (key: Key) => en(key).replace(/&/g, '&amp;');

/** The solution page the section links to (registry.ts, SCHEDULING_PAGES). */
export const DOCK_PAGE = '/dock-scheduling';

/** The section after the plan. `icon` draws one of the page's sprite icons. */
export const deliverySection = (
  icon: (name: string) => string,
) => `<section class="sec tight sched" aria-labelledby="sched-h">
  <div class="wrap sched-grid">
    <div>
      <h2 id="sched-h" class="display">${html('heading')}</h2>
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

/** The question, in the shape of the front page's FAQ items. */
export const DELIVERY_FAQ = { question: en('faqQuestion'), answer: en('faqAnswer') } as const;

/** The /llms.txt line. */
export const deliveryLlmsLine = () => `- ${en('llms')}`;

export const CSS_DELIVERY = `
.sched-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:56px;align-items:start}
.sched h2{margin:0 0 18px}
.sched-cta{margin-top:30px}
.sched-list{list-style:none;margin:0;padding:0;display:grid;gap:16px}
.sched-list li{display:flex;gap:16px;align-items:flex-start;background:#fff;border-radius:var(--r-lg);padding:22px 24px;box-shadow:0 0 0 1px var(--line);font-size:17px;line-height:1.45}
.sched-list svg{width:24px;height:24px;flex:none;color:var(--teal);margin-top:1px}
@media (max-width:1100px){.sched-grid{grid-template-columns:1fr;gap:36px}}
@media (max-width:720px){.sched-list li{padding:18px;font-size:16px}}
`;
