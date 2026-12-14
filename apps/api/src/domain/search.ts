// Text search for staff screens (decision 0076): a term matches anywhere in a
// field, ignoring case and accents, so "lopez" finds "López" and "LOP" finds
// "lopez". Done with Postgres's built-in translate() and lower(), no extension:
// every letter with an accent in Latin-1 and Latin Extended-A/B is mapped to
// its plain letter, on both sides of the comparison, then lowered. No index:
// a search reads one site's own rows (decision 0076 has the numbers).
import { sql, type RawBuilder } from 'kysely';

/** Every accented Latin letter (U+00C0 to U+024F) whose plain form is one ASCII letter. */
function accentTable(): { from: string; to: string } {
  let from = '';
  let to = '';
  for (let cp = 0xc0; cp <= 0x24f; cp++) {
    const ch = String.fromCodePoint(cp);
    const plain = ch.normalize('NFD').replace(/\p{M}/gu, '');
    if (plain !== ch && /^[A-Za-z]$/.test(plain)) {
      from += ch;
      to += plain;
    }
  }
  return { from, to };
}

export const ACCENTS = accentTable();

/**
 * A text expression without accents, in lower case. translate() with this
 * table costs several microseconds a call, so plain ASCII text (as many bytes
 * as characters, which is most names) skips it: lowering it is the same thing.
 */
export const folded = (expr: RawBuilder<unknown>) =>
  sql<string>`(CASE WHEN octet_length(${expr}) = char_length(${expr}) THEN lower(${expr})
    ELSE lower(translate(${expr}, ${ACCENTS.from}, ${ACCENTS.to})) END)`;

/**
 * A LIKE pattern that finds the term anywhere: the term's own \, % and _ are
 * escaped (they are text to find, not wildcards), then it is folded like the
 * fields it is compared with.
 */
export const anywhere = (term: string) => {
  const escaped = term.replace(/[\\%_]/g, (c) => `\\${c}`);
  return sql<string>`'%' || ${folded(sql`${escaped}::text`)} || '%'`;
};

/** True when any of the fields holds the term, anywhere, ignoring case and accents. */
export function matchesAny(term: string, fields: RawBuilder<unknown>[]) {
  const pattern = anywhere(term);
  return sql<boolean>`(${sql.join(
    fields.map((f) => sql`${folded(sql`coalesce(${f}, '')`)} LIKE ${pattern}`),
    sql` OR `,
  )})`;
}
