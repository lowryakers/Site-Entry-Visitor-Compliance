// A later version of the pack a site started from (decision 0078).
//
// The site's content was copied from a pack and is the site's own. The newest
// pack_baselines row holds the pack content the site was given. An update is
// the difference between that and the pack as it is now (in the same lean or
// full setup), checked item by item against what the site has today:
//
// - something the pack adds is added, unless the site already has one by that name;
// - something the pack changes is changed where the site still has the
//   pack's earlier version. Where the site changed it itself, the site's own
//   is kept and the list says so;
// - something the pack removes stays on the site. An update never removes.
//
// Nothing is applied until an owner or admin applies it. Then every change is
// a new row or a settings change, never an edit of evidence: new wording is a
// new agreement revision, so each signature keeps pointing at what was signed.
// A new baseline row records the version applied.
import {
  Pack,
  packContent,
  Question,
  Questions,
  type AgreementReuse,
  type DocumentKind,
  type LocalizedText,
  type PackChange,
  type PackChangeKind,
  type PackChangeOutcome,
  type PackUpdate,
  type PackUpdateApplied,
  type PackUpdateApply,
  type Setup,
} from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { HttpError } from '../http/http-error.ts';

type Actor = { orgId: string; userId: string };
type PackAgreement = Pack['agreements'][number];
type PackType = Pack['visitorTypes'][number];

interface SiteAgreement {
  id: string;
  retired: boolean;
  requireSignature: boolean;
  reuse: AgreementReuse;
  reuseMonths: number | null;
  revision: number;
  title: LocalizedText;
  body: LocalizedText;
}

interface SiteType {
  id: string;
  name: LocalizedText;
  questions: Question[];
  documents: DocumentKind[];
  agreementKeys: string[];
}

export interface Site {
  agreements: Map<string, SiteAgreement>;
  types: Map<string, SiteType>;
}

interface Baseline {
  packId: string;
  version: number;
  setup: Setup;
  content: Pack;
}

/** One change as shown, and the key it is recorded under in the audit log. */
interface Planned extends PackChange {
  key: string;
}

/** What applying writes. Worked out in full before anything is written. */
interface Writes {
  newAgreements: PackAgreement[];
  revisions: { agreementId: string; revision: number; title: LocalizedText; body: LocalizedText }[];
  settings: {
    agreementId: string;
    requireSignature: boolean;
    reuse: AgreementReuse;
    reuseMonths: number | null;
  }[];
  newTypes: PackType[];
  typeUpdates: Map<
    string,
    {
      name?: LocalizedText;
      documents?: DocumentKind[];
      questions?: Question[];
      addAgreementKeys: string[];
    }
  >;
}

interface Plan {
  baseline: Baseline;
  target: Pack;
  changes: Planned[];
  writes: Writes;
}

// ── Comparing ───────────────────────────────────────────────────────────────

/** JSON with keys in order, so two equal values compare equal however they were built. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** A pack question as a site stores it: `essential` belongs to the pack. */
function asSiteQuestion(q: PackType['questions'][number]): Question {
  const { essential: _essential, ...question } = q;
  return Question.parse(question);
}

const settingsOf = (a: {
  requireSignature: boolean;
  reuse: AgreementReuse;
  reuseMonths: number | null;
}) => ({ requireSignature: a.requireSignature, reuse: a.reuse, reuseMonths: a.reuseMonths });

// ── Reading ─────────────────────────────────────────────────────────────────

/** The newest record of what pack content reached this site; null when none, or not recorded. */
async function readBaseline(tx: TenantTx): Promise<Baseline | 'unknown'> {
  const row = await tx
    .selectFrom('pack_baselines')
    .select(['pack_id', 'pack_version', 'setup', 'content'])
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (!row || row.content === null || row.pack_version === null || row.setup === null)
    return 'unknown';
  const content = Pack.safeParse(row.content);
  // Content stored by an older app whose pack shape no longer parses: not compared.
  if (!content.success) return 'unknown';
  return {
    packId: row.pack_id,
    version: row.pack_version,
    setup: row.setup as Setup,
    content: content.data,
  };
}

async function readSite(tx: TenantTx): Promise<Site> {
  const agreements = await tx
    .selectFrom('agreements as a')
    .innerJoin('agreement_revisions as r', 'r.agreement_id', 'a.id')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('agreement_revisions as newer')
            .select('newer.id')
            .whereRef('newer.agreement_id', '=', 'r.agreement_id')
            .whereRef('newer.revision', '>', 'r.revision'),
        ),
      ),
    )
    .select([
      'a.id',
      'a.key',
      'a.retired_at',
      'a.require_signature',
      'a.reuse',
      'a.reuse_months',
      'r.revision',
      'r.title',
      'r.body',
    ])
    .execute();
  const types = await tx
    .selectFrom('visitor_types')
    .select(['id', 'key', 'name', 'questions', 'documents'])
    .execute();
  const links = await tx
    .selectFrom('visitor_type_agreements as l')
    .innerJoin('agreements as a', 'a.id', 'l.agreement_id')
    .select(['l.visitor_type_id', 'a.key'])
    .orderBy('l.position')
    .execute();
  return {
    agreements: new Map(
      agreements.map((a) => [
        a.key,
        {
          id: a.id,
          retired: a.retired_at !== null,
          requireSignature: a.require_signature,
          reuse: a.reuse as AgreementReuse,
          reuseMonths: a.reuse_months,
          revision: a.revision,
          title: a.title as LocalizedText,
          body: a.body as LocalizedText,
        },
      ]),
    ),
    types: new Map(
      types.map((t) => [
        t.key,
        {
          id: t.id,
          name: t.name as LocalizedText,
          questions: Questions.parse(t.questions),
          documents: t.documents as DocumentKind[],
          agreementKeys: links.filter((l) => l.visitor_type_id === t.id).map((l) => l.key),
        },
      ]),
    ),
  };
}

// ── Planning ────────────────────────────────────────────────────────────────

/** The changes from `base` to `target`, against the site as it is. Pure: writes nothing. */
export function planUpdate(base: Pack, target: Pack, site: Site): Omit<Plan, 'baseline'> {
  const changes: Planned[] = [];
  const writes: Writes = {
    newAgreements: [],
    revisions: [],
    settings: [],
    newTypes: [],
    typeUpdates: new Map(),
  };
  const note = (
    kind: PackChangeKind,
    key: string,
    subject: LocalizedText,
    outcome: PackChangeOutcome,
    typeName: LocalizedText | null = null,
  ) => {
    changes.push({ kind, key, subject, outcome, typeName });
    return outcome === 'apply';
  };

  // Agreements first: a new or changed visitor type may sign a new agreement.
  const baseAgreements = new Map(base.agreements.map((a) => [a.key, a]));
  // Agreement keys the site will have, unretired, once the update is applied.
  const usable = new Set([...site.agreements].filter(([, a]) => !a.retired).map(([key]) => key));
  for (const a of target.agreements) {
    const before = baseAgreements.get(a.key);
    const mine = site.agreements.get(a.key);
    if (!before) {
      if (note('agreement_added', a.key, a.title, mine ? 'exists' : 'apply')) {
        writes.newAgreements.push(a);
        usable.add(a.key);
      }
      continue;
    }
    const outcomeFor = (pack: unknown, site: unknown): PackChangeOutcome =>
      !mine ? 'cannot' : mine.retired ? 'retired' : same(pack, site) ? 'apply' : 'yours';
    if (!same({ t: before.title, b: before.body }, { t: a.title, b: a.body })) {
      const outcome = outcomeFor(
        { t: before.title, b: before.body },
        mine && { t: mine.title, b: mine.body },
      );
      if (note('agreement_reworded', a.key, a.title, outcome) && mine)
        writes.revisions.push({
          agreementId: mine.id,
          revision: mine.revision + 1,
          title: a.title,
          body: a.body,
        });
    }
    if (!same(settingsOf(before), settingsOf(a))) {
      const outcome = outcomeFor(settingsOf(before), mine && settingsOf(mine));
      if (note('agreement_settings', a.key, a.title, outcome) && mine)
        writes.settings.push({ agreementId: mine.id, ...settingsOf(a) });
    }
  }
  const targetAgreements = new Set(target.agreements.map((a) => a.key));
  for (const a of base.agreements) {
    const mine = site.agreements.get(a.key);
    if (!targetAgreements.has(a.key) && mine && !mine.retired)
      note('agreement_removed', a.key, mine.title, 'kept');
  }

  const titleOf = (key: string): LocalizedText =>
    target.agreements.find((a) => a.key === key)?.title ??
    site.agreements.get(key)?.title ?? { en: key };

  const baseTypes = new Map(base.visitorTypes.map((t) => [t.key, t]));
  for (const t of target.visitorTypes) {
    const before = baseTypes.get(t.key);
    const mine = site.types.get(t.key);
    if (!before) {
      if (note('type_added', t.key, t.name, mine ? 'exists' : 'apply')) writes.newTypes.push(t);
      continue;
    }
    const typeName = mine?.name ?? t.name;
    const update: NonNullable<ReturnType<Writes['typeUpdates']['get']>> = {
      addAgreementKeys: [],
    };
    const outcomeFor = (pack: unknown, site: unknown): PackChangeOutcome =>
      !mine ? 'cannot' : same(pack, site) ? 'apply' : 'yours';

    if (!same(before.name, t.name)) {
      if (note('type_renamed', t.key, t.name, outcomeFor(before.name, mine?.name), typeName))
        update.name = t.name;
    }
    if (!same(before.documents, t.documents)) {
      const outcome = outcomeFor(before.documents, mine?.documents);
      if (note('type_documents', t.key, t.name, outcome, typeName)) update.documents = t.documents;
    }

    // Questions, in the pack's order, each checked against the list as it
    // would stand after the ones before it: a change that would leave the
    // site's questions invalid (a condition on a question the site removed,
    // more than the limit) is not made.
    let questions = mine ? [...mine.questions] : [];
    let questionsChanged = false;
    const baseQuestions = new Map(before.questions.map((q) => [q.key, asSiteQuestion(q)]));
    let previousKey: string | null = null;
    for (const packQuestion of t.questions) {
      const q = asSiteQuestion(packQuestion);
      const was = baseQuestions.get(q.key);
      const index = questions.findIndex((e) => e.key === q.key);
      const key = `${t.key}.${q.key}`;
      if (!was) {
        if (!mine || index >= 0) {
          note('question_added', key, q.label, mine ? 'exists' : 'cannot', typeName);
        } else {
          const after = previousKey ? questions.findIndex((e) => e.key === previousKey) : -1;
          const next = [...questions];
          next.splice(after + 1, 0, q);
          const ok = Questions.safeParse(next).success;
          if (note('question_added', key, q.label, ok ? 'apply' : 'cannot', typeName)) {
            questions = next;
            questionsChanged = true;
          }
        }
      } else if (!same(was, q)) {
        const current = index >= 0 ? questions[index] : undefined;
        let outcome: PackChangeOutcome = !mine ? 'cannot' : same(was, current) ? 'apply' : 'yours';
        let next = questions;
        if (outcome === 'apply') {
          next = questions.map((e) => (e.key === q.key ? q : e));
          if (!Questions.safeParse(next).success) outcome = 'cannot';
        }
        if (note('question_changed', key, q.label, outcome, typeName)) {
          questions = next;
          questionsChanged = true;
        }
      }
      if (questions.some((e) => e.key === q.key)) previousKey = q.key;
    }
    if (questionsChanged) update.questions = questions;
    const targetQuestions = new Set(t.questions.map((q) => q.key));
    for (const q of before.questions) {
      const kept = mine?.questions.find((e) => e.key === q.key);
      if (!targetQuestions.has(q.key) && kept)
        note('question_removed', `${t.key}.${q.key}`, kept.label, 'kept', typeName);
    }

    // The agreements this type signs: new ones are added at the end.
    for (const key of t.agreements.filter((k) => !before.agreements.includes(k))) {
      const outcome: PackChangeOutcome = !mine
        ? 'cannot'
        : mine.agreementKeys.includes(key)
          ? 'exists'
          : site.agreements.get(key)?.retired
            ? 'retired'
            : usable.has(key)
              ? 'apply'
              : 'cannot';
      if (note('type_agreement_added', `${t.key}.${key}`, titleOf(key), outcome, typeName))
        update.addAgreementKeys.push(key);
    }

    if (
      mine &&
      (update.name || update.documents || update.questions || update.addAgreementKeys.length)
    )
      writes.typeUpdates.set(mine.id, update);
  }
  const targetTypes = new Set(target.visitorTypes.map((t) => t.key));
  for (const t of base.visitorTypes) {
    const mine = site.types.get(t.key);
    if (!targetTypes.has(t.key) && mine) note('type_removed', t.key, mine.name, 'kept');
  }
  return { target, changes, writes };
}

async function plan(tx: TenantTx, packs: ReadonlyMap<string, Pack>): Promise<Plan | PackUpdate> {
  const baseline = await readBaseline(tx);
  if (baseline === 'unknown') return { status: 'unknown' };
  const pack = packs.get(baseline.packId);
  const current = {
    status: 'current',
    packName: baseline.content.name,
    version: baseline.version,
  } as const;
  // A pack that is no longer shipped has nothing newer to offer.
  if (!pack || pack.version <= baseline.version) return current;
  const target = packContent(pack, baseline.setup);
  const planned = planUpdate(baseline.content, target, await readSite(tx));
  // A new version that changes nothing in this site's setup (the lean setup
  // leaves most of a pack out) is not offered.
  if (planned.changes.length === 0) return current;
  return { baseline, ...planned };
}

const shown = (p: Plan): PackUpdate => ({
  status: 'available',
  packName: p.target.name,
  fromVersion: p.baseline.version,
  toVersion: p.target.version,
  changes: p.changes.map(({ key: _key, ...change }) => change),
});

export async function packUpdate(
  tx: TenantTx,
  packs: ReadonlyMap<string, Pack>,
): Promise<PackUpdate> {
  const p = await plan(tx, packs);
  return 'status' in p ? p : shown(p);
}

// ── Applying ────────────────────────────────────────────────────────────────

export async function applyPackUpdate(
  tx: TenantTx,
  actor: Actor,
  packs: ReadonlyMap<string, Pack>,
  request: PackUpdateApply,
): Promise<PackUpdateApplied> {
  // One update at a time per site: a second tap waits, then finds it applied.
  await tx.selectFrom('organizations').select('id').forUpdate().executeTakeFirstOrThrow();
  const p = await plan(tx, packs);
  if (
    'status' in p ||
    p.baseline.version !== request.fromVersion ||
    p.target.version !== request.toVersion
  ) {
    throw new HttpError(
      409,
      'pack_update_changed',
      'This update has changed or was already applied. Here is the current one.',
    );
  }
  const { writes } = p;

  const agreementIds = new Map<string, string>();
  for (const [key, a] of (await readSite(tx)).agreements)
    if (!a.retired) agreementIds.set(key, a.id);
  for (const a of writes.newAgreements) {
    const created = await tx
      .insertInto('agreements')
      .values({
        org_id: actor.orgId,
        key: a.key,
        require_signature: a.requireSignature,
        reuse: a.reuse,
        reuse_months: a.reuseMonths,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('agreement_revisions')
      .values({
        org_id: actor.orgId,
        agreement_id: created.id,
        revision: 1,
        title: JSON.stringify(a.title),
        body: JSON.stringify(a.body),
      })
      .execute();
    agreementIds.set(a.key, created.id);
  }
  // New wording is a new revision: every signature keeps its own words.
  for (const r of writes.revisions) {
    await tx
      .insertInto('agreement_revisions')
      .values({
        org_id: actor.orgId,
        agreement_id: r.agreementId,
        revision: r.revision,
        title: JSON.stringify(r.title),
        body: JSON.stringify(r.body),
      })
      .execute();
  }
  // A setting, not wording: nobody is asked to sign again because of it (decision 0035).
  for (const s of writes.settings) {
    await tx
      .updateTable('agreements')
      .set({ require_signature: s.requireSignature, reuse: s.reuse, reuse_months: s.reuseMonths })
      .where('id', '=', s.agreementId)
      .execute();
  }

  const link = async (typeId: string, keys: string[], from: number) => {
    const rows = keys.flatMap((key, i) => {
      const agreement_id = agreementIds.get(key);
      return agreement_id
        ? [{ org_id: actor.orgId, visitor_type_id: typeId, agreement_id, position: from + i }]
        : [];
    });
    if (rows.length) await tx.insertInto('visitor_type_agreements').values(rows).execute();
  };

  const last = await tx
    .selectFrom('visitor_types')
    .select(sql<number>`coalesce(max(sort_order), -1)`.as('n'))
    .executeTakeFirstOrThrow();
  for (const [i, t] of writes.newTypes.entries()) {
    const created = await tx
      .insertInto('visitor_types')
      .values({
        org_id: actor.orgId,
        key: t.key,
        name: JSON.stringify(t.name),
        questions: JSON.stringify(t.questions.map(asSiteQuestion)),
        documents: t.documents,
        sort_order: last.n + 1 + i,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await link(created.id, t.agreements, 0);
  }
  for (const [typeId, u] of writes.typeUpdates) {
    if (u.name || u.documents || u.questions) {
      await tx
        .updateTable('visitor_types')
        .set({
          ...(u.name ? { name: JSON.stringify(u.name) } : {}),
          ...(u.documents ? { documents: u.documents } : {}),
          ...(u.questions ? { questions: JSON.stringify(u.questions) } : {}),
        })
        .where('id', '=', typeId)
        .execute();
    }
    if (u.addAgreementKeys.length) {
      const end = await tx
        .selectFrom('visitor_type_agreements')
        .select(sql<number>`coalesce(max(position), -1)`.as('n'))
        .where('visitor_type_id', '=', typeId)
        .executeTakeFirstOrThrow();
      await link(typeId, u.addAgreementKeys, end.n + 1);
    }
  }

  await tx
    .insertInto('pack_baselines')
    .values({
      org_id: actor.orgId,
      pack_id: p.target.id,
      pack_version: p.target.version,
      setup: p.baseline.setup,
      content: JSON.stringify(p.target),
      reason: 'update',
    })
    .execute();
  const applied = p.changes.filter((c) => c.outcome === 'apply').length;
  const kept = p.changes.length - applied;
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'pack.updated',
      subject_type: 'pack',
      subject_id: p.target.id,
      data: JSON.stringify({
        from: p.baseline.version,
        to: p.target.version,
        changes: p.changes.map((c) => ({ kind: c.kind, key: c.key, outcome: c.outcome })),
      }),
    })
    .execute();
  return { applied, kept, update: await packUpdate(tx, packs) };
}
