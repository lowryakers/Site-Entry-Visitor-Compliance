// The public sample audit packet (decision 0070): what a real packet looks
// like, built from the demo site's own set-up (decision 0049: Sample Foods
// Plant, made from the food pack) and a fixed week of made-up visitors.
//
// It reads no database at all. The demo's rows are erased every night and
// belong to an organization; the sample is the same every time, never empty,
// and cannot show anyone's real visit because it is never given one.
import {
  shownQuestions,
  type Language,
  type Pack,
  type VisitDetail,
  type VisitDocument,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { DEMO_SITE } from '../domain/demo.ts';
import {
  wordingHash,
  type ExportRecords,
  type ExportRollCall,
  type ExportSignature,
  type ExportVisit,
  type ExportWording,
} from './records.ts';

/** The week the sample covers, Monday to Friday, at the demo site. */
export const SAMPLE_RANGE = { from: '2026-11-16', to: '2026-11-20' } as const;
/** When the sample says it was made: the Friday evening, Denver time. */
export const SAMPLE_GENERATED_AT = new Date('2026-11-21T00:30:00Z');
/** Staff at the made-up site. Nobody real; the demo has no users. */
export const SAMPLE_STAFF = { manager: 'Sample manager', supervisor: 'Sample supervisor' } as const;
/** Check-ins refused at the door that week: a count, as in every packet. */
const SAMPLE_REFUSALS = 2;
/**
 * The seal printed on the sample's cover (decision 0082): the night of the
 * Friday the sample ends. A made-up value, worked out the same way every time
 * so it looks like a real one; the cover already says the packet is a sample.
 */
export const SAMPLE_SEAL = {
  day: SAMPLE_RANGE.to,
  hash: createHash('sha256').update(`sample:${SAMPLE_RANGE.to}`, 'utf8').digest('hex'),
} as const;

/** Denver is seven hours behind UTC in November. */
const denver = (day: string, time: string) => new Date(`${day}T${time}:00-07:00`);
const minutes = (d: Date, n: number) => new Date(d.getTime() + n * 60_000);
const sampleId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface SampleVisitor {
  n: number;
  firstName: string;
  lastName: string;
  company: string | null;
  type: 'visitor' | 'contractor' | 'driver';
  language: Language;
  day: string;
  time: string;
  /** Minutes on site, and how the visit ended. */
  stay: number;
  out: 'self' | 'host' | 'auto';
  answers: Record<string, string>;
  insurance?: { atSignIn: 'current' | 'expired' | 'missing'; expiresOn: string | null };
}

// Made-up people, companies, emails (example.invalid) and phones (555-01xx,
// reserved for fiction). Sam Rivera is the demo's own made-up visitor.
const VISITORS: SampleVisitor[] = [
  {
    n: 1,
    firstName: 'Dana',
    lastName: 'Whitfield',
    company: 'Northfield Packaging Supply',
    type: 'visitor',
    language: 'en',
    day: '2026-11-16',
    time: '07:52',
    stay: 98,
    out: 'self',
    answers: { production_access: 'yes' },
  },
  {
    n: 2,
    firstName: 'Luis',
    lastName: 'Ortega',
    company: 'Ortega Refrigeración',
    type: 'contractor',
    language: 'es',
    day: '2026-11-16',
    time: '10:15',
    stay: 185,
    out: 'host',
    answers: { work_area: 'Cámara fría 2, compresor', high_risk_work: 'no' },
    insurance: { atSignIn: 'current', expiresOn: '2027-03-31' },
  },
  {
    n: 3,
    firstName: 'Priya',
    lastName: 'Raman',
    company: 'Summit Freight Lines',
    type: 'driver',
    language: 'en',
    day: '2026-11-17',
    time: '06:40',
    stay: 25,
    out: 'self',
    answers: {
      purpose: 'pickup',
      reference: 'PO 40117',
      trailer: 'TR-2208',
      enters_building: 'no',
    },
  },
  {
    n: 4,
    firstName: 'Sam',
    lastName: 'Rivera',
    company: null,
    type: 'visitor',
    language: 'en',
    day: '2026-11-18',
    time: '09:05',
    stay: 135,
    out: 'self',
    answers: { production_access: 'no' },
  },
  {
    n: 5,
    firstName: 'Marco',
    lastName: 'Bell',
    company: 'Bell Electric Service',
    type: 'contractor',
    language: 'en',
    day: '2026-11-18',
    time: '09:30',
    stay: 240,
    out: 'host',
    answers: { work_area: 'Packing line 1, panel B', high_risk_work: 'yes' },
    insurance: { atSignIn: 'expired', expiresOn: '2026-10-31' },
  },
  {
    n: 6,
    firstName: 'Ana',
    lastName: 'Flores',
    company: 'Transportes del Valle',
    type: 'driver',
    language: 'es',
    day: '2026-11-18',
    time: '10:05',
    stay: 50,
    out: 'self',
    answers: {
      purpose: 'delivery',
      reference: 'Pedido 7781',
      trailer: 'RV-114',
      enters_building: 'yes',
    },
  },
  {
    n: 7,
    firstName: 'Tom',
    lastName: 'Hale',
    company: 'Hale Pest Control',
    type: 'contractor',
    language: 'en',
    day: '2026-11-19',
    time: '08:00',
    stay: 70,
    out: 'self',
    answers: { work_area: 'Dock doors and warehouse perimeter', high_risk_work: 'no' },
    insurance: { atSignIn: 'missing', expiresOn: null },
  },
  {
    n: 8,
    firstName: 'Kim',
    lastName: 'Osei',
    company: 'Osei Quality Consulting',
    type: 'visitor',
    language: 'en',
    day: '2026-11-20',
    time: '13:10',
    stay: 0,
    out: 'auto',
    answers: { production_access: 'yes' },
  },
];

/** A drawn mark that looks like a hand signature, the same for a name every time. */
export function sampleDrawing(name: string): string {
  // Each letter sets the height of a stroke, so each name has its own mark.
  const letters = name.replace(/\s+/g, '');
  const codes = Array.from({ length: letters.length }, (_, i) => letters.charCodeAt(i));
  const step = Math.min(40, Math.floor(500 / codes.length));
  const points = codes.map((c, i) => {
    const y = 50 + ((c * 37 + i * 53) % 110);
    return `${i === 0 ? 'M' : 'L'}${40 + i * step} ${y}`;
  });
  // A closing underline, as many people sign.
  const end = 40 + (codes.length - 1) * step;
  points.push(`L${end + 20} 170`, `L${Math.max(60, end - 200)} 175`);
  return points.join(' ');
}

function answersOf(
  type: Pack['visitorTypes'][number],
  given: Record<string, string>,
): VisitDetail['answers'] {
  const answers: Record<string, string> = {};
  for (const q of type.questions) {
    if (!shownQuestions(type.questions, answers).includes(q)) continue;
    if (q.type === 'yes_no' && q.allowedAnswer !== undefined) answers[q.key] = q.allowedAnswer;
    else if (given[q.key] !== undefined) answers[q.key] = given[q.key] ?? '';
  }
  return shownQuestions(type.questions, answers).map((q) => {
    // A screening question keeps "passed", never the answer (decision 0021).
    if (q.type === 'yes_no' && q.allowedAnswer !== undefined)
      return { key: q.key, label: q.label, answer: null, screening: 'passed' as const };
    const answer = answers[q.key] ?? null;
    if (q.type === 'choice') {
      const option = q.options.find((o) => o.value === answer);
      return option
        ? { key: q.key, label: q.label, answer, answerLabel: option.label }
        : { key: q.key, label: q.label, answer };
    }
    return { key: q.key, label: q.label, answer };
  });
}

/** The sample's records, in the shape every packet is made from. */
export function sampleRecords(pack: Pack): ExportRecords {
  const wordings = new Map<string, ExportWording>();
  const visits: ExportVisit[] = VISITORS.map((v) => {
    const type = pack.visitorTypes.find((t) => t.key === v.type);
    if (!type) throw new Error(`the sample needs a ${v.type} visitor type in the ${pack.id} pack`);
    const signedInAt = denver(v.day, v.time);
    const signatures: ExportSignature[] = type.agreements.flatMap((key, i) => {
      const agreement = pack.agreements.find((a) => a.key === key);
      if (!agreement?.requireSignature) return [];
      const title = agreement.title[v.language];
      const body = agreement.body[v.language];
      const wordingKey = `${key}:${v.language}`;
      const contentSha256 = wordingHash(title, body);
      if (!wordings.has(wordingKey))
        wordings.set(wordingKey, {
          key: wordingKey,
          title,
          body,
          revision: 1,
          language: v.language,
          contentSha256,
        });
      return [
        {
          wordingKey,
          agreementTitle: title,
          revision: 1,
          language: v.language,
          signedName: `${v.firstName} ${v.lastName}`,
          method: 'drawn' as const,
          drawing: sampleDrawing(`${v.firstName} ${v.lastName}`),
          contentSha256,
          signedAt: minutes(signedInAt, i + 1),
        },
      ];
    });
    const documents: VisitDocument[] = v.insurance
      ? [
          {
            kind: 'insurance',
            status: v.insurance.atSignIn,
            expiresOn: v.insurance.expiresOn,
            documentId: null,
            source: 'sign_in',
            addedByName: null,
            addedAt: null,
            atSignIn: v.insurance.atSignIn,
            atSignInExpiresOn: v.insurance.expiresOn,
            notStored: false,
            upload: null,
            reading: null,
          },
        ]
      : [];
    const name = `${v.firstName}.${v.lastName}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z.]/g, '');
    return {
      id: sampleId(v.n),
      firstName: v.firstName,
      lastName: v.lastName,
      company: v.company,
      email: `${name}@example.invalid`,
      phone: `(555) 010-01${String(v.n).padStart(2, '0')}`,
      visitorTypeName: type.name,
      locationName: DEMO_SITE.locationName,
      timezone: DEMO_SITE.timezone,
      hostName: DEMO_SITE.host.name,
      language: v.language,
      answers: answersOf(type, v.answers),
      // The sample site has no safety video (decision 0089).
      safetyVideo: null,
      signedInAt,
      recordedOfflineAt: null,
      signedOutOfflineAt: null,
      signedOutAt: minutes(signedInAt, v.out === 'auto' ? 720 : v.stay),
      signedOutMethod: v.out,
      signedOutBy: v.out === 'host' ? SAMPLE_STAFF.manager : null,
      signatures,
      covered: [],
      documents,
    };
  });

  // Wednesday's evacuation drill, called against the three people on site.
  const drillAt = denver('2026-11-18', '10:40');
  const onSite = visits.filter(
    (v) => v.signedInAt <= drillAt && (v.signedOutAt === null || v.signedOutAt > drillAt),
  );
  const markers = [SAMPLE_STAFF.manager, SAMPLE_STAFF.supervisor];
  const rollCalls: ExportRollCall[] = [
    {
      id: sampleId(100),
      startedAt: drillAt,
      startedBy: SAMPLE_STAFF.manager,
      finishedAt: minutes(drillAt, 9),
      finishedBy: SAMPLE_STAFF.manager,
      people: onSite
        .map((v, i) => ({
          visitId: v.id,
          firstName: v.firstName,
          lastName: v.lastName,
          company: v.company,
          visitorTypeName: v.visitorTypeName,
          accountedAt: minutes(drillAt, 3 + i * 2),
          accountedBy: markers[i % markers.length] ?? SAMPLE_STAFF.manager,
        }))
        .sort((a, b) => a.lastName.localeCompare(b.lastName)),
    },
  ];

  return {
    organizationName: DEMO_SITE.organizationName,
    timezone: DEMO_SITE.timezone,
    generatedBy: SAMPLE_STAFF.manager,
    generatedAt: SAMPLE_GENERATED_AT,
    from: SAMPLE_RANGE.from,
    to: SAMPLE_RANGE.to,
    visits,
    wordings: [...wordings.values()],
    rollCalls,
    refusals: SAMPLE_REFUSALS,
    seal: { ...SAMPLE_SEAL },
  };
}
