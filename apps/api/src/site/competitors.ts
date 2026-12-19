// The comparison pages' data (decision 0052): each competitor's published
// prices for one site, as Lowry read them on their own pricing pages, with the
// page and the day. Every figure a comparison page shows comes from here or
// from PRICES (packages/shared/src/plans.ts); a test refuses any other number.
//
// A price nobody has verified in US dollars (or one not published) is null,
// and the page says "see their pricing page" instead of guessing. Prices are re-checked every 90 days
// (decision 0052): change the figures and checkedOn together.
//
// Words are kept as { en, es } pairs (decision 0043: the site is English
// today). Price text is the vendor's own English, quoted; its Spanish is a
// translation for a future Spanish page.

/** English and Spanish for one public string. */
export interface Pair {
  en: string;
  es: string;
}

export interface CompetitorPlan {
  /** The plan's name, as the vendor writes it. */
  name: string;
  /** The price as published, word for word in English. */
  price: Pair;
  /** One site for one year, in US dollars: null when it is not public or not
   * verified, and the page then shows no figure for it. */
  perYearForOneSite: number | null;
  /** The published price is a starting price ("Starting at"). */
  from?: boolean;
}

export interface Competitor {
  /** The page's address: /{slug}. Also the sign-up link's `from`. */
  slug: 'envoy-alternative' | 'swipedon-alternative' | 'greetly-alternative' | 'ilobby-alternative';
  /** The name people search for, in the heading. */
  name: string;
  /** The product as it is sold today (some have been renamed or merged). */
  product: string;
  plans: CompetitorPlan[];
  /** What the vendor's page says about a free plan. */
  freePlan: Pair;
  /** Other facts from the vendor's pricing page, shown under the table. */
  notes: Pair[];
  /** The pricing page the figures come from. */
  sourceUrl: string;
  /** The day the figures were read from sourceUrl (ISO date). */
  checkedOn: string;
  /** The footnote: the names are theirs, and Entrisa is not affiliated. */
  trademarkNote: Pair;
  /** The page's <title>: 60 characters or fewer, ending " | Entrisa". */
  title: string;
  /** Its line in /llms.txt, when "Entrisa beside {product}: …" would not say
   * which product the page is about (decision 0107). Shown on no page. */
  llmsSummary?: string;
  /** The page's meta description: 70 to 160 characters. */
  description: Pair;
  /** Where the competitor may suit a site better: 2 to 4 honest lines. */
  betterFit: Pair[];
  /** Other vendors shown in the same table, priced by quote. */
  byQuote?: { name: string; sourceUrl: string; checkedOn: string }[];
}

const CHECKED_ON = '2026-12-12';
/** Sign In App's US-dollar prices, verified by Lowry (decision 0066). */
const SIGN_IN_APP_CHECKED_ON = '2026-12-13';
/** A title's year (decision 0107): the year its prices were checked. */
const yearOf = (checkedOn: string) => checkedOn.slice(0, 4);

const trademark = (names: string[]): Pair => {
  const and = (list: string[], word: string) =>
    list.length > 1
      ? `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1) ?? ''}`
      : (list[0] ?? '');
  const many = names.length > 1;
  return {
    en: `${and(names, 'and')} ${many ? 'are trademarks of their owners' : 'is a trademark of its owner'}. Entrisa is not affiliated with ${and(names, 'or')}. Prices change; check their page.`,
    // es: needs a native read
    es: `${and(names, 'y')} ${many ? 'son marcas de sus respectivos dueños' : 'es una marca de su dueño'}. Entrisa no está afiliada con ${and(names, 'ni')}. Los precios cambian; consulte su página.`,
  };
};

export const COMPETITORS: readonly Competitor[] = [
  {
    slug: 'envoy-alternative',
    name: 'Envoy Visitors',
    product: 'Envoy Visitors',
    plans: [
      {
        name: 'Basic',
        price: {
          en: 'Free: limited features, up to 100 entries/month',
          // es: needs a native read
          es: 'Gratis: funciones limitadas, hasta 100 registros al mes',
        },
        perYearForOneSite: 0,
      },
      {
        name: 'Premium',
        price: {
          en: '$362 per location/month billed annually',
          // es: needs a native read
          es: '$362 por ubicación al mes, con facturación anual',
        },
        perYearForOneSite: 4344,
      },
      {
        name: 'Enterprise',
        // es: needs a native read
        price: { en: 'Custom pricing', es: 'Precio a medida' },
        perYearForOneSite: null,
      },
      {
        name: 'Critical',
        // es: needs a native read
        price: { en: 'Custom pricing', es: 'Precio a medida' },
        perYearForOneSite: null,
      },
    ],
    freePlan: {
      en: 'Basic is free: limited features, up to 100 entries/month.',
      // es: needs a native read
      es: 'Basic es gratis: funciones limitadas, hasta 100 registros al mes.',
    },
    notes: [
      {
        en: 'Enterprise and Critical are custom pricing.',
        // es: needs a native read
        es: 'Enterprise y Critical tienen precio a medida.',
      },
    ],
    sourceUrl: 'https://envoy.com/pricing',
    checkedOn: CHECKED_ON,
    trademarkNote: trademark(['Envoy Visitors']),
    title: `Envoy Alternative (${yearOf(CHECKED_ON)}): Pricing Compared | Entrisa`,
    description: {
      en: 'Envoy Visitors and Entrisa compared for one plant or warehouse: published prices for a year, what each price includes, and when Envoy may fit better.',
      // es: needs a native read
      es: 'Envoy Visitors y Entrisa comparados para una planta o almacén: precios publicados por un año, qué incluye cada precio y cuándo Envoy puede convenir más.',
    },
    betterFit: [
      {
        en: 'Envoy’s Basic plan is free (limited features, up to 100 entries a month), which may be enough for a very small site.',
        // es: needs a native read
        es: 'El plan Basic de Envoy es gratis (funciones limitadas, hasta 100 registros al mes), lo que puede bastar para un sitio muy pequeño.',
      },
      {
        en: 'Envoy offers badge printing. Entrisa does not print badges today.',
        // es: needs a native read
        es: 'Envoy ofrece impresión de gafetes. Entrisa no imprime gafetes hoy.',
      },
      {
        en: 'Envoy offers single sign-on (SSO) and directory sync, for companies that manage staff accounts centrally.',
        // es: needs a native read
        es: 'Envoy ofrece inicio de sesión único (SSO) y sincronización de directorio, para empresas que administran las cuentas del personal de forma central.',
      },
      {
        en: 'Envoy offers an iPad kiosk for a staffed front desk.',
        // es: needs a native read
        es: 'Envoy ofrece un quiosco en iPad para una recepción con personal.',
      },
    ],
    byQuote: [
      { name: 'Sine', sourceUrl: 'https://www.sine.co/plans/', checkedOn: CHECKED_ON },
      { name: 'Eptura Visitor', sourceUrl: 'https://eptura.com/pricing/', checkedOn: CHECKED_ON },
      {
        name: 'Sign In Solutions',
        sourceUrl: 'https://signinsolutions.com/pricing',
        checkedOn: CHECKED_ON,
      },
    ],
  },
  {
    slug: 'swipedon-alternative',
    name: 'SwipedOn',
    product: 'Sign In App',
    // Read by Lowry in a US browser on 2026-12-13, in US dollars (decision
    // 0066). The page's currency depends on where the reader is.
    plans: [
      {
        name: 'Core',
        price: {
          en: '$630 per site / year',
          // es: needs a native read
          es: '$630 per site / year',
        },
        perYearForOneSite: 630,
      },
      {
        name: 'Enhanced',
        price: {
          en: '$1,260 per site / year',
          // es: needs a native read
          es: '$1,260 per site / year',
        },
        perYearForOneSite: 1260,
      },
      {
        name: 'Pro',
        price: {
          en: '$1,890 per site / year',
          // es: needs a native read
          es: '$1,890 per site / year',
        },
        perYearForOneSite: 1890,
      },
      {
        name: 'Enterprise',
        // es: needs a native read
        price: { en: 'Contact sales', es: 'Contact sales' },
        perYearForOneSite: null,
      },
    ],
    freePlan: {
      en: 'No free plan is listed.',
      // es: needs a native read
      es: 'No se indica un plan gratuito.',
    },
    notes: [
      {
        en: 'SwipedOn is now part of Sign In App: swipedon.com/pricing goes to Sign In App’s pricing page.',
        // es: needs a native read
        es: 'SwipedOn ahora forma parte de Sign In App: swipedon.com/pricing lleva a la página de precios de Sign In App.',
      },
      {
        en: 'Plans are priced per site, per year.',
        // es: needs a native read
        es: 'Los planes tienen precio por sitio, por año.',
      },
      {
        en: 'Prices are in US dollars as the page shows them in the US; it shows other currencies elsewhere.',
        // es: needs a native read
        es: 'Los precios están en dólares estadounidenses, como la página los muestra en EE. UU.; en otros lugares muestra otras monedas.',
      },
    ],
    sourceUrl: 'https://signinapp.com/pricing',
    checkedOn: SIGN_IN_APP_CHECKED_ON,
    trademarkNote: trademark(['SwipedOn', 'Sign In App']),
    title: `SwipedOn Alternative (${yearOf(SIGN_IN_APP_CHECKED_ON)}), Sign In App Merger | Entrisa`,
    llmsSummary: 'SwipedOn (now part of Sign In App): dated, sourced prices for one site',
    description: {
      en: 'SwipedOn is now part of Sign In App. See how Entrisa’s one price per location compares for a plant or warehouse, and when Sign In App may fit better.',
      // es: needs a native read
      es: 'SwipedOn ahora forma parte de Sign In App. Vea cómo se compara el precio único por ubicación de Entrisa para una planta o almacén, y cuándo Sign In App puede convenir más.',
    },
    betterFit: [
      {
        en: 'Sign In App offers time and attendance for your own staff.',
        // es: needs a native read
        es: 'Sign In App ofrece control de horario y asistencia para su propio personal.',
      },
      {
        en: 'Sign In App offers desk booking.',
        // es: needs a native read
        es: 'Sign In App ofrece reserva de escritorios.',
      },
      {
        en: 'Sign In App’s companion app can sign people in and out by geofencing, from where their phone is.',
        // es: needs a native read
        es: 'La aplicación complementaria de Sign In App puede registrar entradas y salidas por geocerca, según dónde esté el teléfono.',
      },
    ],
  },
  {
    slug: 'greetly-alternative',
    name: 'Greetly',
    product: 'Greetly',
    plans: [
      {
        name: 'Essential',
        price: {
          en: '$99/month, billed yearly',
          // es: needs a native read
          es: '$99 al mes, con facturación anual',
        },
        perYearForOneSite: 1188,
      },
      {
        name: 'Pro',
        price: {
          en: '$159/month, billed yearly',
          // es: needs a native read
          es: '$159 al mes, con facturación anual',
        },
        perYearForOneSite: 1908,
      },
    ],
    freePlan: {
      en: 'No free plan is listed.',
      // es: needs a native read
      es: 'No se indica un plan gratuito.',
    },
    notes: [],
    sourceUrl: 'https://www.greetly.com/pricing',
    checkedOn: CHECKED_ON,
    trademarkNote: trademark(['Greetly']),
    title: `Greetly Alternative (${yearOf(CHECKED_ON)}): Sign-In Pricing | Entrisa`,
    description: {
      en: 'Greetly and Entrisa compared for one plant or warehouse: published visitor sign-in prices for a year, what each includes, and when Greetly may fit better.',
      // es: needs a native read
      es: 'Greetly y Entrisa comparados para una planta o almacén: precios publicados de registro de visitantes por un año, qué incluye cada uno y cuándo Greetly puede convenir más.',
    },
    betterFit: [
      {
        en: 'Greetly offers text and voice notifications. Entrisa sends email alerts today.',
        // es: needs a native read
        es: 'Greetly ofrece avisos por mensaje de texto y por voz. Entrisa envía avisos por correo electrónico hoy.',
      },
      {
        en: 'Greetly’s Pro plan offers ID verification and badges. Entrisa does not check IDs or print badges today.',
        // es: needs a native read
        es: 'El plan Pro de Greetly ofrece verificación de identificación y gafetes. Entrisa no verifica identificaciones ni imprime gafetes hoy.',
      },
    ],
  },
  {
    slug: 'ilobby-alternative',
    name: 'iLobby',
    product: 'FacilityOS VisitorOS',
    plans: [
      {
        name: 'Corporate',
        price: {
          en: 'Starting at $225/month',
          // es: needs a native read
          es: 'Desde $225 al mes',
        },
        perYearForOneSite: 2700,
        from: true,
      },
    ],
    freePlan: {
      en: 'No free plan is listed.',
      // es: needs a native read
      es: 'No se indica un plan gratuito.',
    },
    notes: [
      {
        en: 'iLobby is now FacilityOS VisitorOS.',
        // es: needs a native read
        es: 'iLobby ahora es FacilityOS VisitorOS.',
      },
      {
        en: 'Corporate includes an iPad.',
        // es: needs a native read
        es: 'Corporate incluye un iPad.',
      },
      {
        en: 'Touchless (QR) sign-in is listed as an optional add-on.',
        // es: needs a native read
        es: 'El registro sin contacto (QR) aparece como un complemento opcional.',
      },
    ],
    sourceUrl: 'https://www.facilityos.com/pricing',
    checkedOn: CHECKED_ON,
    trademarkNote: trademark(['iLobby', 'FacilityOS']),
    title: `iLobby Alternative (${yearOf(CHECKED_ON)}): QR Sign-In, No iPad | Entrisa`,
    description: {
      en: 'iLobby is now FacilityOS VisitorOS. Compare its published price with Entrisa’s QR sign-in on visitors’ own phones, for one plant or warehouse.',
      // es: needs a native read
      es: 'iLobby ahora es FacilityOS VisitorOS. Compare su precio publicado con el registro por QR de Entrisa en el teléfono del visitante, para una planta o almacén.',
    },
    betterFit: [
      {
        en: 'FacilityOS includes an iPad with its Corporate plan, if you want managed hardware at a front desk.',
        // es: needs a native read
        es: 'FacilityOS incluye un iPad con su plan Corporate, si quiere equipo administrado en una recepción.',
      },
      {
        en: 'FacilityOS offers enterprise directory features for larger companies.',
        // es: needs a native read
        es: 'FacilityOS ofrece funciones de directorio empresarial para empresas más grandes.',
      },
    ],
  },
];
