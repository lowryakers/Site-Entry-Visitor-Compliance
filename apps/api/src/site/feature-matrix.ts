// The feature comparison's data (decision 0066): Entrisa beside five visitor
// sign-in vendors, feature by feature and plan by plan. Every vendor cell was
// read from the vendor's own public pages on the date it carries, with the
// page it came from. Converted verbatim from Lowry's feature-matrix.json:
// change a status, plan and checked_on together, in one PR, after opening the
// cell's source_url (re-checked every 90 days, decision 0066).
//
// Entrisa's own prices and trial are NOT here: the pages and downloads read
// PRICES and TRIAL_DAYS (packages/shared/src/plans.ts), so a price change
// needs no edit to this file. The vendor figures must equal competitors.ts
// where both have them; a test fails if they differ. Vizito is here only, and
// its price stays in euros, as published.
import type { Pair } from './competitors.ts';

/** A vendor's own status: the vendor's lowest-priced plan that has it. */
export type VendorStatus =
  'included' | 'addon' | 'higher_tier' | 'listed_plan_unknown' | 'not_listed';
/** The status at the plan named in the price row: what the pages show. */
export type MatchStatus = 'included' | 'extra' | 'plan_not_stated' | 'not_listed';
export type EntrisaStatus = 'included' | 'not_offered';
export type VendorId = 'envoy' | 'sign_in_app' | 'greetly' | 'facilityos' | 'vizito';
export type GroupId = 'signin' | 'agreements' | 'records' | 'gaps';

export interface MatrixCell {
  status: VendorStatus;
  /** The vendor's lowest-priced plan that has it (null when not stated or not listed). */
  plan: string | null;
  source_url: string;
  /** ISO date the cell was read from source_url. */
  checked_on: string;
  /** Our English summary of the vendor's page. */
  note: string;
  match_status: MatchStatus;
}

export interface MatrixFeature {
  id: string;
  group: GroupId;
  label: Pair;
  entrisa: { status: EntrisaStatus; note: Pair; source_ref: string };
  cells: Readonly<Record<VendorId, MatrixCell>>;
}

export interface MatrixCompetitor {
  id: VendorId;
  name: string;
  product: string;
  /** Its comparison page (decision 0052), or null. */
  alt_page: string | null;
  entry_plan: string;
  compare_plan: string;
  year_usd: number | null;
  year_eur?: number;
  price: string;
  usd_verified: boolean;
  from: boolean;
  source_url: string;
  /** The plan the pages price and judge every cell at. */
  match: {
    plan: string;
    year: number | null;
    currency: 'USD' | 'EUR';
    from: boolean;
    price_text: string;
    note: string;
    source_url: string;
    rank: number;
  };
  price_verified_on?: string;
}

export interface MatrixData {
  schema: number;
  generated_on: string;
  checked_on: string;
  recheck: { every_days: number; next_on: string };
  status_labels: Readonly<Record<VendorStatus | 'not_offered', Pair>>;
  status_help: Readonly<Record<VendorStatus | 'not_offered', Pair>>;
  match_labels: Readonly<Record<MatchStatus | 'not_offered', Pair>>;
  match_help: Pair;
  /** Entrisa's name and where its figures live; the figures themselves are PRICES. */
  entrisa: { name: string; source_ref: string };
  core_rows: readonly string[];
  vendor_trademark_note: Pair;
  /** Rows not shown yet, with why. */
  pending_rows: readonly { id: string; note: string }[];
  competitors: readonly MatrixCompetitor[];
  features: readonly MatrixFeature[];
}

export const MATRIX = {
  schema: 2,
  generated_on: '2026-12-13',
  checked_on: '2026-12-13',
  recheck: {
    every_days: 90,
    next_on: '2027-03-13',
  },
  status_labels: {
    included: {
      en: 'Included',
      // es: needs a native read
      es: 'Incluido',
    },
    addon: {
      en: 'Add-on',
      // es: needs a native read
      es: 'Complemento',
    },
    higher_tier: {
      en: 'Higher plan',
      // es: needs a native read
      es: 'Plan superior',
    },
    listed_plan_unknown: {
      en: 'Offered, plan not stated',
      // es: needs a native read
      es: 'Se ofrece, plan no indicado',
    },
    not_listed: {
      en: 'Not listed',
      // es: needs a native read
      es: 'No indicado',
    },
    not_offered: {
      en: 'Not offered today',
      // es: needs a native read
      es: 'No se ofrece hoy',
    },
  },
  status_help: {
    included: {
      en: "In the vendor's first plan by price (a free plan counts), per its public pages.",
      // es: needs a native read
      es: 'En el primer plan del proveedor por precio (un plan gratuito cuenta), según sus páginas públicas.',
    },
    addon: {
      en: 'Sold separately, or listed as an optional add-on or separate module.',
      // es: needs a native read
      es: 'Se vende por separado, o aparece como complemento opcional o módulo aparte.',
    },
    higher_tier: {
      en: "Available on a plan above the vendor's first plan by price.",
      // es: needs a native read
      es: 'Disponible en un plan superior al primer plan del proveedor por precio.',
    },
    listed_plan_unknown: {
      en: "The vendor's public pages describe it but do not say which plan includes it.",
      // es: needs a native read
      es: 'Las páginas públicas del proveedor lo describen, pero no indican qué plan lo incluye.',
    },
    not_listed: {
      en: 'Not found on the public pages we checked on the date shown. This does not mean the vendor lacks it.',
      // es: needs a native read
      es: 'No lo encontramos en las páginas públicas que revisamos en la fecha indicada. Esto no significa que el proveedor no lo tenga.',
    },
    not_offered: {
      en: 'Entrisa does not offer this today.',
      // es: needs a native read
      es: 'Entrisa no ofrece esto hoy.',
    },
  },
  match_labels: {
    included: {
      en: 'Included',
      // es: needs a native read
      es: 'Incluido',
    },
    extra: {
      en: 'Costs extra',
      // es: needs a native read
      es: 'Cuesta extra',
    },
    plan_not_stated: {
      en: 'Plan not stated',
      // es: needs a native read
      es: 'Plan no indicado',
    },
    not_listed: {
      en: 'Not listed',
      // es: needs a native read
      es: 'No indicado',
    },
    not_offered: {
      en: 'Not offered today',
      // es: needs a native read
      es: 'No se ofrece hoy',
    },
  },
  match_help: {
    en: 'Status is for the plan named in the price row: Included means that plan has it; Costs extra means it is an add-on or needs a higher plan; Plan not stated means the vendor describes it but not which plan has it; Not listed means we did not find it on their public pages.',
    // es: needs a native read
    es: 'El estado corresponde al plan indicado en la fila de precios: Incluido significa que ese plan lo tiene; Cuesta extra significa que es un complemento o requiere un plan superior; Plan no indicado significa que el proveedor lo describe pero no dice qué plan lo incluye; No indicado significa que no lo encontramos en sus páginas públicas.',
  },
  entrisa: {
    name: 'Entrisa',
    source_ref:
      'packages/shared/src/plans.ts (PRICES, TRIAL_DAYS); decision 0067 (price from 2026-12-13). The pages and the downloads read PRICES; these two numbers are for reference and a test keeps them equal.',
  },
  core_rows: [
    'qr_phone',
    'unlimited',
    'esign',
    'revisions',
    'pdf_packet',
    'coi',
    'rollcall',
    'packs',
  ],
  vendor_trademark_note: {
    en: 'Envoy, SwipedOn, Sign In App, Greetly, iLobby, FacilityOS and Vizito are trademarks of their owners. Entrisa is not affiliated with them. Prices and features change; check their pages.',
    // es: needs a native read
    es: 'Envoy, SwipedOn, Sign In App, Greetly, iLobby, FacilityOS y Vizito son marcas de sus respectivos dueños. Entrisa no está afiliada con ellos. Los precios y las funciones cambian; consulte sus páginas.',
  },
  pending_rows: [
    {
      id: 'scheduling',
      note: 'Appointment scheduling for deliveries and visits (decision 0047) is built but off by default. Add this row only after SCHEDULING_ENABLED is on in production and the privacy policy line is published.',
    },
  ],
  competitors: [
    {
      id: 'envoy',
      name: 'Envoy Visitors',
      product: 'Envoy Visitors',
      alt_page: '/envoy-alternative',
      entry_plan: 'Basic (free, limited)',
      compare_plan: 'Premium',
      year_usd: 4344,
      price:
        '$362 per location/month billed annually (Premium). Basic is free: limited features, up to 100 entries/month.',
      usd_verified: true,
      from: false,
      source_url: 'https://envoy.com/pricing',
      match: {
        plan: 'Premium',
        year: 4344,
        currency: 'USD',
        from: false,
        price_text: '$362 per location/month, billed annually',
        note: 'Basic is free but limited to 100 entries a month; Enterprise and Critical are custom priced.',
        source_url: 'https://envoy.com/pricing',
        rank: 1,
      },
    },
    {
      id: 'sign_in_app',
      name: 'SwipedOn / Sign In App',
      product: 'Sign In App',
      alt_page: '/swipedon-alternative',
      entry_plan: 'Core',
      compare_plan: 'Core',
      year_usd: 630,
      price:
        "Core $630 per site / year, Enhanced $1,260, Pro $1,890, Enterprise by contact. In US dollars as read from the vendor's page in a US browser on 2026-12-13. The page's currency depends on the visitor's location.",
      usd_verified: true,
      from: false,
      source_url: 'https://signinapp.com/pricing',
      match: {
        plan: 'Core',
        year: 630,
        currency: 'USD',
        from: false,
        price_text: '$630 per site / year',
        note: 'Enhanced $1,260 and Pro $1,890 per site / year; Enterprise is by contact.',
        source_url: 'https://signinapp.com/pricing',
        rank: 0,
      },
      price_verified_on: '2026-12-13',
    },
    {
      id: 'greetly',
      name: 'Greetly',
      product: 'Greetly',
      alt_page: '/greetly-alternative',
      entry_plan: 'Essential',
      compare_plan: 'Essential',
      year_usd: 1188,
      price: '$99/month, billed yearly (Essential). Pro $159/month.',
      usd_verified: true,
      from: false,
      source_url: 'https://www.greetly.com/pricing',
      match: {
        plan: 'Essential',
        year: 1188,
        currency: 'USD',
        from: false,
        price_text: '$99/month, billed yearly',
        note: 'Pro is $159/month, billed yearly.',
        source_url: 'https://www.greetly.com/pricing',
        rank: 0,
      },
    },
    {
      id: 'facilityos',
      name: 'iLobby (FacilityOS VisitorOS)',
      product: 'FacilityOS VisitorOS',
      alt_page: '/ilobby-alternative',
      entry_plan: 'Corporate',
      compare_plan: 'Corporate',
      year_usd: 2700,
      price: 'Starting at $225/month (Corporate, iPad included). Enhanced starting at $299/month.',
      usd_verified: true,
      from: true,
      source_url: 'https://www.facilityos.com/pricing',
      match: {
        plan: 'Corporate plus add-ons',
        year: 2700,
        currency: 'USD',
        from: true,
        price_text: 'Starting at $225/month',
        note: 'QR sign-in, roll call (EmergencyOS) and insurance-certificate tracking (ContractorOS) are priced separately; the page gives no price for them.',
        source_url: 'https://www.facilityos.com/pricing',
        rank: 0,
      },
    },
    {
      id: 'vizito',
      name: 'Vizito',
      product: 'Vizito',
      alt_page: null,
      entry_plan: 'Standard',
      compare_plan: 'Standard',
      year_eur: 359.4,
      year_usd: null,
      price:
        'EUR 359.40 per location per year, billed yearly (Standard, up to 100 visits/month). Pro EUR 719.40, Enterprise EUR 1,199.40.',
      usd_verified: false,
      from: false,
      source_url: 'https://vizito.eu/pricing/',
      match: {
        plan: 'Enterprise',
        year: 1199.4,
        currency: 'EUR',
        from: false,
        price_text: 'EUR 1,199.40 per location per year, billed yearly',
        note: 'Unlimited visits needs Enterprise. Standard is EUR 359.40 a year and allows up to 100 visits a month; Pro is EUR 719.40 and allows 300.',
        source_url: 'https://vizito.eu/pricing/',
        rank: 2,
      },
    },
  ],
  features: [
    {
      id: 'qr_phone',
      group: 'signin',
      label: {
        en: 'Visitors sign in on their own phone by scanning a QR code (no app, no tablet)',
        // es: needs a native read
        es: 'Los visitantes se registran en su propio teléfono escaneando un código QR (sin aplicación ni tableta)',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'The main way to sign in. No app to install.',
          // es: needs a native read
          es: 'Es la forma principal de registrarse. No hay aplicación que instalar.',
        },
        source_ref: 'docs/brief.md; decision 0005',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "Pricing page row 'Let visitors sign in by scanning a QR code, no iPad required': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Mobile Sign In: Visitors scan a QR code to sign in and out from their own phone.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "Listed as 'TOUCHLESS employee and visitor check-in' on both plans; the page does not say how touchless check-in works.",
          match_status: 'included',
        },
        facilityos: {
          status: 'addon',
          plan: 'Corporate (optional add-on)',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Touchless sign-in' (QR on the visitor's phone) is listed under Corporate's Optional Add-ons and as included in Enhanced (starting at $299/month).",
          match_status: 'extra',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "FAQ: every plan includes contactless sign-in; table row 'Touchless sign-in for visitors using their own smartphone'.",
          match_status: 'included',
        },
      },
    },
    {
      id: 'kiosk',
      group: 'signin',
      label: {
        en: 'Tablet kiosk mode at the entrance',
        // es: needs a native read
        es: 'Modo quiosco con tableta en la entrada',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Optional. Your own tablet; QR sign-in needs no hardware.',
          // es: needs a native read
          es: 'Opcional. Su propia tableta; el registro por QR no necesita equipo.',
        },
        source_ref: 'docs/brief.md; apps/web/e2e/kiosk.spec.ts',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Enable multiple sign-in kiosks' and 'Let visitors sign out on iPad kiosk' are Yes on every plan.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Kiosk Sign In' on an iPad or Android tablet.",
          match_status: 'included',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "The page lists 'Run Greetly on multiple kiosks simultaneously' as a Pro feature; a single-kiosk feature is not named.",
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: 'A 10.9-inch iPad with a mount is included in the Corporate price.',
          match_status: 'included',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'iPad, Android and PC kiosk support'; FAQ says unlimited kiosks and QR codes per location.",
          match_status: 'included',
        },
      },
    },
    {
      id: 'unlimited',
      group: 'signin',
      label: {
        en: 'No limit on sign-ins, staff accounts or hosts at the one price',
        // es: needs a native read
        es: 'Sin límite de registros, cuentas de personal ni anfitriones con el precio único',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'One price per location. Usage never changes the bill.',
          // es: needs a native read
          es: 'Un precio por ubicación. El uso nunca cambia la factura.',
        },
        source_ref:
          'decision 0014 (no per-visitor, per-host or per-document pricing); no caps found in apps/api/src/domain',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: 'Basic (free): up to 100 entries/month and up to 50 employees in the directory. Premium: unlimited.',
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'All plans include: Unlimited sign-ins, Unlimited users, Unlimited devices connected.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited users, check-ins, and hosts.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited users, visitors and sign-ins.'",
          match_status: 'included',
        },
        vizito: {
          status: 'higher_tier',
          plan: 'Enterprise',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: 'Standard: up to 100 registrations/month; Pro: up to 300; Enterprise: unlimited. Page says nothing is blocked when a plan is exceeded, but asks you to move up if usage stays above the plan.',
          match_status: 'included',
        },
      },
    },
    {
      id: 'prereg',
      group: 'signin',
      label: {
        en: 'Invite or pre-register visitors before they arrive',
        // es: needs a native read
        es: 'Invitar o preregistrar a los visitantes antes de que lleguen',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Staff email an invite, and the visitor or contractor fills in their details, documents and signatures before they arrive.',
          // es: needs a native read
          es: 'El personal envía una invitación por correo, y el visitante o contratista completa sus datos, documentos y firmas antes de llegar.',
        },
        source_ref: 'decision 0088 (pre-registration invites)',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Guests can provide details before they arrive'; 'Send invite emails.'",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Visitor Pre-Registration.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Preregister visitors from admin.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'addon',
          plan: 'Corporate (optional add-on)',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Pre-registration' under Optional Add-ons.",
          match_status: 'extra',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Pre-registration of visitors.'",
          match_status: 'included',
        },
      },
    },
    {
      id: 'questions',
      group: 'agreements',
      label: {
        en: 'Your own screening questions at sign-in',
        // es: needs a native read
        es: 'Sus propias preguntas de salud al registrarse',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Per visitor type; industry templates come ready-made.',
          // es: needs a native read
          es: 'Por tipo de visitante; las plantillas por industria vienen listas.',
        },
        source_ref: 'docs/brief.md',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Customize visitor sign-in fields' is Yes on every plan; conditional questions and rules are Premium.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Custom Sign In Fields'.",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Custom fields and visitor data capture' and 'Healthy and safety screening questions'.",
          match_status: 'included',
        },
        facilityos: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url: 'https://www.facilityos.com/industries/food-beverage/visitor-management',
          checked_on: '2026-12-13',
          note: 'The food-industry page lists pre-screening questions; the pricing page does not say which plan includes them.',
          match_status: 'plan_not_stated',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Customize the fields and questions'.",
          match_status: 'included',
        },
      },
    },
    {
      id: 'stop_entry',
      group: 'agreements',
      label: {
        en: 'A failed screening answer (such as illness) stops sign-in, and the stop is recorded',
        // es: needs a native read
        es: 'Una respuesta que no pasa las preguntas de salud (por ejemplo, enfermedad) detiene el registro, y queda anotado que se detuvo',
      },
      entrisa: {
        status: 'included',
        note: {
          en: "The visitor sees your site's own message. The refusal is recorded without the answer.",
          // es: needs a native read
          es: 'El visitante ve el mensaje de su sitio. La negativa queda anotada sin la respuesta.',
        },
        source_ref: 'decision 0010; decision 0021',
      },
      cells: {
        envoy: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "Envoy's SQF guide says health fields are collected 'for staff review'; automatic denial is not stated.",
          match_status: 'not_listed',
        },
        sign_in_app: {
          status: 'higher_tier',
          plan: 'Enhanced',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Sign In Quizzes: Require people to pass a short quiz on site rules or safety before they are allowed to sign in.' This is a quiz, not a health question.",
          match_status: 'extra',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Healthy and safety screening questions' are listed on both plans; stopping entry on an answer is not stated.",
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url: 'https://www.facilityos.com/industries/food-beverage/visitor-management',
          checked_on: '2026-12-13',
          note: "Food-industry page: 'pre-screening questions ... ensuring individuals not meeting specific criteria are denied entry'. Plan not stated.",
          match_status: 'plan_not_stated',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Require staff approval during sign in' is listed; stopping entry on a screening answer is not stated.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'esign',
      group: 'agreements',
      label: {
        en: 'Visitors sign your agreements on their phone (draw or type)',
        // es: needs a native read
        es: 'Los visitantes firman sus acuerdos en el teléfono (dibujando o escribiendo)',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Per visitor type, in English and Spanish.',
          // es: needs a native read
          es: 'Por tipo de visitante, en inglés y español.',
        },
        source_ref: 'docs/brief.md; decision 0006',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Have visitors sign legal documents digitally': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Notices and Documents ... capture acceptance or a signature, such as an NDA, before entry.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Legal document eSignatures.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url: 'https://www.facilityos.com/visitoros/visitor-nda-document-signing',
          checked_on: '2026-12-13',
          note: "Document signing at sign-in is described on a feature page; the pricing page lists only 'Store legal and compliance documents' for Corporate.",
          match_status: 'plan_not_stated',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Show custom agreements such as NDA's or health and safety'; signing is described on the agreements help page.",
          match_status: 'included',
        },
      },
    },
    {
      id: 'revisions',
      group: 'agreements',
      label: {
        en: 'The record keeps the exact wording each person signed (numbered revisions)',
        // es: needs a native read
        es: 'El registro conserva el texto exacto que firmó cada persona (revisiones numeradas)',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Each change is a new revision; old signatures keep the words actually signed, with a fingerprint.',
          // es: needs a native read
          es: 'Cada cambio es una revisión nueva; las firmas anteriores conservan el texto firmado, con una huella digital.',
        },
        source_ref: 'decision 0015; docs/brief.md',
      },
      cells: {
        envoy: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        sign_in_app: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: 'Signed documents can be viewed with the visit; wording history is not stated.',
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/faq/general/agreements/index.md',
          checked_on: '2026-12-13',
          note: "Help page: 'You can prove who signed which version of the document, on which date.' Agreements are in every plan per the pricing FAQ.",
          match_status: 'included',
        },
      },
    },
    {
      id: 'resign',
      group: 'agreements',
      label: {
        en: 'You choose how long a signed agreement lasts before people sign again',
        // es: needs a native read
        es: 'Usted decide cuánto dura un acuerdo firmado antes de que se firme de nuevo',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Every visit, once until the wording changes, or every 1 to 24 months.',
          // es: needs a native read
          es: 'En cada visita, una vez hasta que cambie el texto, o cada 1 a 24 meses.',
        },
        source_ref: 'decision 0035',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Prompt guests to re-sign after a number of days': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Speedy repeat visitor process' is listed; agreement re-signing is not stated.",
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url: 'https://www.facilityos.com/visitoros/visitor-nda-document-signing',
          checked_on: '2026-12-13',
          note: "Feature page: 'configurable document cadences, such as requiring re-acknowledgment every six months'. Plan not stated.",
          match_status: 'plan_not_stated',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/faq/general/agreements/index.md',
          checked_on: '2026-12-13',
          note: 'Help page: an agreement can be set to expire after a number of days and be reviewed again.',
          match_status: 'included',
        },
      },
    },
    {
      id: 'languages',
      group: 'agreements',
      label: {
        en: 'Visitor sign-in in English and Spanish',
        // es: needs a native read
        es: 'Registro de visitantes en inglés y español',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Every visitor and staff screen, agreement and industry template, in English and Spanish.',
          // es: needs a native read
          es: 'Todas las pantallas de visitantes y personal, los acuerdos y las plantillas por industria, en inglés y español.',
        },
        source_ref: 'docs/brief.md (bilingual from day one); apps/web/src/i18n',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Choose from 31 languages.'",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Multi-Language Support.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Multilingual - Visitors can check in using ANY language.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url: 'https://www.facilityos.com/industries/food-beverage/visitor-management',
          checked_on: '2026-12-13',
          note: "Food-industry page: 'multilingual support'. Plan not stated.",
          match_status: 'plan_not_stated',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Support for 31 languages.'",
          match_status: 'included',
        },
      },
    },
    {
      id: 'coi',
      group: 'records',
      label: {
        en: 'Contractors upload a certificate of insurance; it is flagged when expired and you get an email before it expires',
        // es: needs a native read
        es: 'Los contratistas suben un certificado de seguro; se marca cuando vence y usted recibe un correo antes de que venza',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Reused while current. Warn by default, or block sign-in if you choose.',
          // es: needs a native read
          es: 'Se reutiliza mientras esté vigente. Avisa por defecto, o bloquea el registro si usted lo decide.',
        },
        source_ref: 'decision 0016',
      },
      cells: {
        envoy: {
          status: 'listed_plan_unknown',
          plan: null,
          source_url:
            'https://envoy.help/en/articles/14020000-pre-registration-document-uploads-for-visitors',
          checked_on: '2026-12-13',
          note: 'Help center: required document uploads (such as insurance documents) with expiration and re-upload rules, approved by an admin. The article does not state which plan includes it.',
          match_status: 'plan_not_stated',
        },
        sign_in_app: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'addon',
          plan: 'ContractorOS (separate product)',
          source_url:
            'https://www.facilityos.com/contractoros/automated-document-expiration-reminders',
          checked_on: '2026-12-13',
          note: 'Certificate expiry tracking and reminders are described for ContractorOS, a separate FacilityOS product; price not stated on the page.',
          match_status: 'extra',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'host_alert',
      group: 'records',
      label: {
        en: 'The person a visitor came to see gets an alert on arrival',
        // es: needs a native read
        es: 'La persona a quien viene a ver el visitante recibe un aviso cuando llega',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Email, and Slack, Microsoft Teams or Google Chat if the site connects one. Text messages are not offered today.',
          // es: needs a native read
          es: 'Por correo, y por Slack, Microsoft Teams o Google Chat si el sitio conecta uno. Los mensajes de texto no se ofrecen hoy.',
        },
        source_ref: 'decisions 0017, 0113',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Notify hosts when their visitors arrive.'",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Host Notifications' by email, SMS, Slack or Teams (SMS is Enhanced and above).",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: 'Email, text, voice, Slack, Teams notifications.',
          match_status: 'included',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited real-time notifications (SMS, email, call).'",
          match_status: 'included',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Automatically notify the host on the arrival of their visitor.'",
          match_status: 'included',
        },
      },
    },
    {
      id: 'rollcall',
      group: 'records',
      label: {
        en: 'Evacuation roll call: who is on site, marked safe one by one, kept as a drill record',
        // es: needs a native read
        es: 'Pase de lista de evacuación: quién está en el sitio, marcado a salvo uno por uno, guardado como registro de simulacro',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Works offline. Any staff member can run it.',
          // es: needs a native read
          es: 'Funciona sin conexión. Cualquier miembro del personal puede hacerlo.',
        },
        source_ref: 'decision 0018',
      },
      cells: {
        envoy: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Send emergency notifications to visitors' is a Premium feature; a roll call is not listed.",
          match_status: 'not_listed',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Evacuation Management: a live shared report of everyone on site.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Evacuation roll call and safety log.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'addon',
          plan: 'EmergencyOS Corporate (separate module)',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Digital roll call' is listed under EmergencyOS Corporate, starting at $275/month; EmergencyOS Basic (email notifications, past-event logging) is included with VisitorOS.",
          match_status: 'extra',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Listed as 'Emergency overview for evacuations' (an overview, not described as a roll call).",
          match_status: 'included',
        },
      },
    },
    {
      id: 'csv',
      group: 'records',
      label: {
        en: 'Download your visit records as a spreadsheet (CSV)',
        // es: needs a native read
        es: 'Descargar sus registros de visitas como hoja de cálculo (CSV)',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Any range up to a year.',
          // es: needs a native read
          es: 'Cualquier rango de hasta un año.',
        },
        source_ref: 'decision 0015',
      },
      cells: {
        envoy: {
          status: 'included',
          plan: 'Basic (free)',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Sort, filter, and export visitor data.'",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Audit Logs and Exports.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'1-click download as a CSV.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited export of visitor data (CSV and XLS).'",
          match_status: 'included',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Export visitor logs to a Excel or CSV file.'",
          match_status: 'included',
        },
      },
    },
    {
      id: 'pdf_packet',
      group: 'records',
      label: {
        en: 'One-click PDF audit packet with each signature and the wording signed',
        // es: needs a native read
        es: 'Paquete de auditoría en PDF con un clic, con cada firma y el texto firmado',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Cover page, every visit, every signed revision, with fingerprints.',
          // es: needs a native read
          es: 'Portada, cada visita y cada revisión firmada, con huellas digitales.',
        },
        source_ref: 'decision 0015',
      },
      cells: {
        envoy: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        sign_in_app: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Audit Logs and Exports' is listed; a PDF packet is not named.",
          match_status: 'not_listed',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "Listed as '1-click download as a PDF' (of the visitor log) and 'See visitor photos and electronically signed legal documents'. Not described as an audit packet.",
          match_status: 'included',
        },
        facilityos: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'packs',
      group: 'records',
      label: {
        en: 'Ready-made questions and agreements for food plants and warehouses',
        // es: needs a native read
        es: 'Preguntas y acuerdos listos para plantas de alimentos y almacenes',
      },
      entrisa: {
        status: 'included',
        note: {
          en: 'Food, beverage and supplement plants; warehouse, 3PL and manufacturing; plus a general pack.',
          // es: needs a native read
          es: 'Plantas de alimentos, bebidas y suplementos; almacén, 3PL y manufactura; y un paquete general.',
        },
        source_ref: 'docs/brief.md; packs/*.json; decision 0033',
      },
      cells: {
        envoy: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: 'Envoy has a public SQF guide, but ready-made packs are not listed on its pricing page.',
          match_status: 'not_listed',
        },
        sign_in_app: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        greetly: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        facilityos: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: 'The food-industry page describes configurable workflows; ready-made packs are not named.',
          match_status: 'not_listed',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'badges',
      group: 'gaps',
      label: {
        en: 'Printed visitor badges',
        // es: needs a native read
        es: 'Gafetes impresos para visitantes',
      },
      entrisa: {
        status: 'not_offered',
        note: {
          en: 'Not offered today.',
          // es: needs a native read
          es: 'No se ofrece hoy.',
        },
        source_ref: 'docs/brief.md (coming next); compare.ts betterFit',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Print name badges for each visitor': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Custom Visitor Badges'; printer hardware is bought separately.",
          match_status: 'included',
        },
        greetly: {
          status: 'higher_tier',
          plan: 'Pro',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Print visitor badges' is Pro only.",
          match_status: 'extra',
        },
        facilityos: {
          status: 'addon',
          plan: 'Corporate (optional add-on)',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Badge printing & templates' under Optional Add-ons; a printer is a separate add-on.",
          match_status: 'extra',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "'Print out a badge automatically after a sign in.'",
          match_status: 'included',
        },
      },
    },
    {
      id: 'sms',
      group: 'gaps',
      label: {
        en: 'Text-message alerts to hosts',
        // es: needs a native read
        es: 'Avisos por mensaje de texto a los anfitriones',
      },
      entrisa: {
        status: 'not_offered',
        note: {
          en: 'Not offered today. Email only.',
          // es: needs a native read
          es: 'No se ofrece hoy. Solo correo.',
        },
        source_ref: 'docs/brief.md; compare.ts betterFit',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'SMS host notifications': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'higher_tier',
          plan: 'Enhanced',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited SMS Notifications' is not in Core.",
          match_status: 'extra',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Text notifications - unlimited.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Unlimited real-time notifications (SMS, email, call).'",
          match_status: 'included',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: 'SMS included, up to 100 a month on Standard.',
          match_status: 'included',
        },
      },
    },
    {
      id: 'id_scan',
      group: 'gaps',
      label: {
        en: 'ID scanning or ID verification',
        // es: needs a native read
        es: 'Escaneo o verificación de identificación',
      },
      entrisa: {
        status: 'not_offered',
        note: {
          en: 'Not offered today.',
          // es: needs a native read
          es: 'No se ofrece hoy.',
        },
        source_ref: 'compare.ts betterFit; decision 0021 (ID photos not collected)',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Enterprise',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'ID scanning' is Enterprise and Critical (custom pricing).",
          match_status: 'extra',
        },
        sign_in_app: {
          status: 'higher_tier',
          plan: 'Enhanced',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'ID Scanning.'",
          match_status: 'extra',
        },
        greetly: {
          status: 'higher_tier',
          plan: 'Pro',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Government-issued ID scanning' is Pro only.",
          match_status: 'extra',
        },
        facilityos: {
          status: 'addon',
          plan: 'Corporate (optional add-on)',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'ID Validation' under Optional Add-ons.",
          match_status: 'extra',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'photos',
      group: 'gaps',
      label: {
        en: 'Visitor photo at sign-in',
        // es: needs a native read
        es: 'Foto del visitante al registrarse',
      },
      entrisa: {
        status: 'not_offered',
        note: {
          en: 'Not offered today.',
          // es: needs a native read
          es: 'No se ofrece hoy.',
        },
        source_ref: 'decision 0021',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'Capture visitor photos with the iPad camera': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'included',
          plan: 'Core',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Sign In Photos.'",
          match_status: 'included',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Capture visitor photos.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
        vizito: {
          status: 'not_listed',
          plan: null,
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: "Not listed on the vendor's public pricing or feature pages we checked.",
          match_status: 'not_listed',
        },
      },
    },
    {
      id: 'sso',
      group: 'gaps',
      label: {
        en: 'Single sign-on and employee directory sync',
        // es: needs a native read
        es: 'Inicio de sesión único y sincronización del directorio de empleados',
      },
      entrisa: {
        status: 'not_offered',
        note: {
          en: 'Not offered today. Staff sign in by emailed link.',
          // es: needs a native read
          es: 'No se ofrece hoy. El personal inicia sesión con un enlace por correo.',
        },
        source_ref: 'decision 0009; compare.ts betterFit',
      },
      cells: {
        envoy: {
          status: 'higher_tier',
          plan: 'Premium',
          source_url: 'https://envoy.com/pricing',
          checked_on: '2026-12-13',
          note: "'SAML single sign-on': Basic No, Premium Yes.",
          match_status: 'included',
        },
        sign_in_app: {
          status: 'higher_tier',
          plan: 'Pro',
          source_url: 'https://signinapp.com/pricing',
          checked_on: '2026-12-13',
          note: "'Single Sign-On (SSO)' is Pro; directory sync (Entra ID, Google) is in Core.",
          match_status: 'extra',
        },
        greetly: {
          status: 'included',
          plan: 'Essential',
          source_url: 'https://www.greetly.com/pricing',
          checked_on: '2026-12-13',
          note: "'Single Sign-On with Azure.'",
          match_status: 'included',
        },
        facilityos: {
          status: 'included',
          plan: 'Corporate',
          source_url: 'https://www.facilityos.com/pricing',
          checked_on: '2026-12-13',
          note: "'Single Sign-On (SSO) security' and Active Directory integration.",
          match_status: 'included',
        },
        vizito: {
          status: 'included',
          plan: 'Standard',
          source_url: 'https://vizito.eu/pricing/',
          checked_on: '2026-12-13',
          note: 'SSO with Microsoft or Google on every plan; SAML and directory sync are Enterprise.',
          match_status: 'included',
        },
      },
    },
  ],
} as const satisfies MatrixData;

/** The features and vendors typed as the interface, for code that walks every
 * row (the literal types are too narrow to iterate over). */
export const MATRIX_FEATURES: readonly MatrixFeature[] = MATRIX.features;
export const MATRIX_VENDORS: readonly MatrixCompetitor[] = MATRIX.competitors;
