// The "Visitor and contractor entry" procedure a plant can copy into its own
// SOPs (decision 0031). ONE template, here; the screen, the Copy button and the
// .docx download all come from it. Plain TypeScript with no imports of values,
// so the staff app can load it without the validation library.
//
// Conventions inside TEMPLATE:
//   {{field}}   filled from the site's own setup (see `procedureFields`).
//   [bracket]   for the plant to fill in. Entrisa does not do this, or cannot know it.
//   a line that is exactly {{field}} where the field is a list becomes bullets.
// Never write a claim of compliance or certification in the template; a test
// refuses the usual standard names.

/** What the server knows about a site, nothing more (no names of visitors, no emails). */
export interface ProcedureData {
  organizationName: string;
  locationName: string;
  /** A calendar date, already formatted for the reader, e.g. "December 8, 2026". */
  today: string;
  visitorTypes: {
    name: string;
    agreementTitles: string[];
    questionCount: number;
    screeningCount: number;
    asksInsurance: boolean;
  }[];
  hostCount: number;
  retentionYears: number;
  expiredDocuments: 'warn' | 'block';
  autoSignOutHours: number;
  hasTablet: boolean;
  agreementCount: number;
  agreementsWithSpanish: number;
}

export const TEMPLATE = `# Visitor and contractor entry procedure

> Template to adapt to your site. Review against your own program and audit standard.
> Items in [square brackets] are for you to complete or delete. Everything else was filled in from your Entrisa setup on {{today}}. Remove these two lines before use.

Document number: [number]. Revision: [revision]. Effective date: [date]. Owner: [role]. Approver: [name and role].

## 1. Purpose

This procedure sets out how {{organizationName}} controls who enters {{locationName}} as a visitor, contractor or driver, and what is recorded when they do. [Add the reason for this procedure in your own words, for example the program or policy it supports.]

## 2. Scope

It applies to everyone who comes to {{locationName}} and is not an employee: {{visitorTypes}}. [State whether temporary staff, inspectors, auditors and customers are covered, and which areas of the site this procedure applies to.]

## 3. Responsibilities

- [Role, for example plant manager]: owns this procedure and approves changes to it.
- [Role, for example reception or gate staff]: sees that every visitor, contractor and driver has signed in before they go further, and [meets them, or hands them to their host].
- Hosts, the people visitors name when they sign in: meet the visitor, and [escort them or stay responsible for them while on site].
- [Role]: is the Entrisa owner or admin. Keeps the site's questions, agreements, host list and retention setting up to date, and makes any export.
- Any staff member with an Entrisa sign-in: signs people out when needed and runs the evacuation roll call.
- Visitors, contractors and drivers: follow the rules they sign, and sign out when they leave.

## 4. Procedure

### 4.1 Arrival

1. Visitors, contractors and drivers report to [entrance, reception or gate] and do not go further until they have signed in.
2. A QR poster is displayed at [place]. {{tabletLine}}
3. [Say how someone who cannot use a phone is helped, for example staff opens the link on a tablet for them.]

### 4.2 Signing in on Entrisa

1. The visitor scans the QR code with their phone camera (no app to install) or opens the link, and chooses who they are: {{visitorTypes}}.
2. They give their name, an email or phone (at least one), optionally their company, and the person they are here to see.
3. They answer this site's questions, which are set by this site and can be changed in Entrisa. A question set to stop entry (for example recent illness) shows the site's own message and the visitor is not signed in. The refusal is recorded without the answer.
4. {{documentLine}}
5. They sign each agreement listed below, by drawing or typing their name.
6. Their phone then shows a pass with their name, who they are seeing, when they arrived and a live clock. [Say whether staff must see the pass before the visitor goes further.]
7. {{languageLine}}

### 4.3 Rules visitors accept at sign-in

What each type answers and signs today:

{{typeLines}}

[Add any rule, restricted area or requirement that is not in these agreements, for example PPE, photography, phones, or areas that need an escort.]

### 4.4 Host notified

{{hostLine}}

### 4.5 Escort and supervision

Entrisa does not track escorts or areas. [Say who must be escorted, in which areas, by whom, and what happens if an escort is not available.]

### 4.6 Signing out

1. Visitors sign out from the pass on their phone. If they have closed it, scanning the same QR code again leads to sign out.
2. Staff can sign anyone out from the on-site list. [Say who checks the list, and when, for example at the end of each shift.]
3. A visit that nobody closes is closed automatically after {{autoSignOutHours}} hours and is recorded as an automatic sign-out, not as a departure time.
4. [Say what is returned or checked on leaving, for example keys, badges, PPE or tools. Entrisa does not print badges or track items.]

### 4.7 Evacuation

Staff open the on-site list to see who is signed in, and can start a roll call: one tap per person as they are accounted for, shared across staff phones, and kept as a record of the drill. It covers visitors, contractors and drivers only. [Say how employees are accounted for, where the assembly point is, who runs the roll call, and how often drills are done.]

## 5. Contractors

Contractors sign in as contractors, with the questions and agreements in section 4. {{documentLine}} Owners and admins are emailed 14 days before a certificate on file expires. [Say what a contractor needs before starting work, for example orientation, permits for hot work, lockout or confined spaces, tool and material control, approved chemicals, and who approves the job. Entrisa does not issue or track permits.] [Say how approved contractors are listed and reviewed.]

## 6. Records

- Kept for each visit: name and contact details, company, visitor type, the host named, arrival time, and how and when the visit ended.
- Screening answers are kept as "passed" and nothing more, never the answer, with a fingerprint of the questions as they were asked.
- Each agreement signed is kept with its exact wording, language, the signed name, the drawn mark when there is one, the time, and a fingerprint of the wording. Changing an agreement creates a new version; earlier signatures keep the words actually signed.
- Any certificate of insurance given is kept with its expiry date and whether it was current that day.
- Retention: {{retentionYears}}. Older records are deleted automatically every night. [Confirm this matches your own record retention rules, and say who downloads records first if they are needed for longer.]
- Who can see them: any staff member sees who is on site, the log and each visit. Only an Entrisa owner or admin can export (an audit packet in PDF, or a spreadsheet, for up to a year at a time), and each export is written to an activity log with who made it and for which dates.
- If the subscription ends, staff can still sign in and export for 30 days, then the site's records are deleted. [Say who is responsible for exporting first.]
- [Say where any other records are kept, for example paper backup sheets, and who reviews the log, how often.]

## 7. When the system is unavailable

Entrisa needs an internet connection on the visitor's phone and on staff devices; sign-in does not work offline. [Say who decides the system is down and how visitors are told.]

1. [Paper backup: name the form, where it is kept, and who is responsible for it.]
2. [Say how paper entries are checked, entered or scanned into your records afterwards, and where they are kept.]
3. [Say how an evacuation is handled while the system is down, for example a printed on-site list or a paper sign-in sheet.]
4. [Say who is told if the outage lasts longer than a shift.]

## 8. Review and training

- [Say how often this procedure is reviewed, and by whom.] Review it when site rules, areas or contractors change, and when the Entrisa setup described above changes.
- [Say who trains gate staff, hosts and Entrisa administrators, and how that training is recorded. Entrisa does not keep training records.]
- [Say how drill records and the visit log are reviewed, and how often.]

Revision history: [date, change, approver].
`;

const bullets = (items: string[]): string => items.map((i) => `- ${i}`).join('\n');
const list = (items: string[]): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The text for each {{field}}. Pure and English-only. */
export function procedureFields(d: ProcedureData): Record<string, string> {
  const names = d.visitorTypes.map((t) => t.name);
  const askers = d.visitorTypes.filter((t) => t.asksInsurance).map((t) => t.name);
  const typeLines = d.visitorTypes.map((t) => {
    const parts = [
      t.agreementTitles.length ? `signs ${list(t.agreementTitles)}` : 'signs no agreement',
      t.questionCount
        ? `answers ${plural(t.questionCount, 'question', 'questions')}${
            t.screeningCount ? ` (${t.screeningCount} can stop entry)` : ''
          }`
        : 'answers no questions',
    ];
    if (t.asksInsurance) parts.push('gives a certificate of insurance');
    return `${t.name}: ${parts.join('; ')}.`;
  });
  const documentLine = askers.length
    ? `Signing in as ${list(askers)} asks for a certificate of insurance (a photo or PDF, with its expiry date). If it is expired or missing, ${
        d.expiredDocuments === 'block'
          ? 'sign-in stops with a message to contact staff, and the refusal is recorded.'
          : 'Entrisa lets the person in and flags it for staff on the on-site list, in the log and on the visit.'
      }`
    : 'No visitor type is asked for a document today. [Say whether contractors must show insurance or other documents, and how you check them.]';
  const spanish =
    d.agreementCount === 0 || d.agreementsWithSpanish === d.agreementCount
      ? 'Visitors can use Entrisa in English or Spanish, and each agreement is shown in their language.'
      : `Visitors can use Entrisa in English or Spanish. ${d.agreementsWithSpanish} of ${d.agreementCount} agreements have Spanish wording; the others are shown in English. The record shows the language actually shown.`;
  return {
    organizationName: d.organizationName,
    locationName: d.locationName,
    today: d.today,
    visitorTypes: list(names) || '[visitor types]',
    typeLines: bullets(typeLines),
    documentLine,
    languageLine: `${spanish} [Say how you help someone who reads neither.]`,
    tabletLine: d.hasTablet
      ? 'A tablet at [place] shows the same sign-in and resets after every visitor.'
      : 'No tablet is set up. [Delete this line, or say where a tablet is used.]',
    hostLine:
      d.hostCount > 0
        ? `The visitor picks the person they are here to see from the site's list (${plural(d.hostCount, 'person', 'people')}); picking one is optional. When they sign in, that person gets an email with who arrived, their company, type, where and when, and anything to watch for, such as an expired certificate. If sign-in is stopped for someone who named a host, the host is told that they could not sign in and may be waiting at the entrance; the reason is never given. [Say who meets the visitor if the host is away.]`
        : 'No host list is set up, so the visitor types a name and no one is emailed. [Say who meets visitors and how they are told, or add hosts in Entrisa so each is emailed.]',
    autoSignOutHours: String(d.autoSignOutHours),
    retentionYears: `${plural(d.retentionYears, 'year', 'years')} from the visit`,
  };
}

/** Every {{field}} the template uses. */
export const templateFields = (template: string = TEMPLATE): string[] => [
  ...new Set([...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '')),
];

/** The template with every field filled. Throws on a field it cannot fill. */
export function mergeProcedure(data: ProcedureData, template: string = TEMPLATE): string {
  const fields = procedureFields(data);
  return template
    .split('\n')
    .map((line) => {
      const whole = /^\{\{(\w+)\}\}$/.exec(line);
      return whole?.[1] === 'typeLines' ? (fields.typeLines ?? '') : line;
    })
    .join('\n')
    .replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
      const value = fields[name];
      if (value === undefined) throw new Error(`procedure template: unknown field {{${name}}}`);
      return value;
    });
}

export type Block =
  | { kind: 'title' | 'h2' | 'h3' | 'p' | 'note'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'number'; n: number; text: string };

/** The merged text as blocks, for the screen and the .docx. */
export function procedureBlocks(merged: string): Block[] {
  const blocks: Block[] = [];
  for (const line of merged.split('\n')) {
    const text = line.trim();
    if (!text) continue;
    let m: RegExpExecArray | null;
    if (text.startsWith('### ')) blocks.push({ kind: 'h3', text: text.slice(4) });
    else if (text.startsWith('## ')) blocks.push({ kind: 'h2', text: text.slice(3) });
    else if (text.startsWith('# ')) blocks.push({ kind: 'title', text: text.slice(2) });
    else if (text.startsWith('> ')) blocks.push({ kind: 'note', text: text.slice(2) });
    else if (text.startsWith('- ')) blocks.push({ kind: 'bullet', text: text.slice(2) });
    else if ((m = /^(\d+)\. (.*)$/.exec(text)))
      blocks.push({ kind: 'number', n: Number(m[1]), text: m[2] ?? '' });
    else blocks.push({ kind: 'p', text });
  }
  return blocks;
}

/** What the Copy button puts on the clipboard: plain text that pastes cleanly into Word or an SOP system. */
export function procedurePlainText(merged: string): string {
  const out: string[] = [];
  let before: Block | undefined;
  for (const b of procedureBlocks(merged)) {
    const listed = (x: Block | undefined) => x?.kind === 'bullet' || x?.kind === 'number';
    if (before && !(listed(before) && listed(b))) out.push('');
    before = b;
    if (b.kind === 'title' || b.kind === 'h2') out.push(b.text.toUpperCase());
    else if (b.kind === 'bullet') out.push(`• ${b.text}`);
    else if (b.kind === 'number') out.push(`${b.n}. ${b.text}`);
    else out.push(b.text);
  }
  return `${out.join('\n')}\n`;
}

/**
 * The note at the top of the free template on the website (decision 0053), in
 * place of the two lines that say the text was filled in from a site's setup.
 */
export const ANY_SITE_NOTE = [
  'Template to adapt to your site. It is not legal advice, and using it does not by itself meet any standard. Review it against your own program and audit standard.',
  'Items in [square brackets] are for you to complete or delete.',
] as const;

/**
 * What each {{field}} becomes in the free template, for a plant to fill in
 * (decision 0053). Every field the template uses has one (a test checks).
 */
export const ANY_SITE_PLACEHOLDERS: Record<string, string> = {
  today: '[date]',
  organizationName: '[company name]',
  locationName: '[site name]',
  visitorTypes: '[the kinds of visitor, for example visitors, contractors and drivers]',
  tabletLine: '[Say whether a tablet at the entrance offers the same sign-in, and where.]',
  documentLine:
    '[Say who must give a certificate of insurance or other document, and what happens if it is expired or missing.]',
  languageLine:
    '[Say which languages sign-in and the agreements are offered in, and how you help someone who reads none of them.]',
  typeLines:
    '[For each kind of visitor: the agreements they sign and the questions they answer, including any that stop entry.]',
  hostLine:
    '[Say how the person a visitor is here to see is told they have arrived, and who meets the visitor if that person is away.]',
  autoSignOutHours: '[number]',
  retentionYears: '[how long, for example 2 years from the visit]',
};

/**
 * The template for any site, with no setup behind it: the note above in place
 * of the opening note, and every {{field}} a [bracket]. The free Word and PDF
 * files on the website both come from this one function. Throws on a field
 * without a placeholder, so a new field cannot slip through as "{{x}}".
 */
export function anySiteProcedure(template: string = TEMPLATE): string {
  const lines = template.split('\n');
  const first = lines.findIndex((line) => line.startsWith('> '));
  let end = first;
  while (end >= 0 && lines[end]?.startsWith('> ')) end++;
  if (first >= 0) lines.splice(first, end - first, ...ANY_SITE_NOTE.map((line) => `> ${line}`));
  return lines.join('\n').replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
    const value = ANY_SITE_PLACEHOLDERS[name];
    if (value === undefined) throw new Error(`procedure template: no placeholder for {{${name}}}`);
    return value;
  });
}
