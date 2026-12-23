// The free tools' pages (decision 0053): sign-in sheets, the entry procedure
// template and the health questionnaire. Server-rendered in the site's layout,
// readable with no script; every word from text.ts, every file from files.ts.
// Each page ends with "Do this on their phone instead" and the trial link.
import { procedureBlocks } from '@app/shared/procedure';
import { escapeHtml, layout } from '../pages.ts';
import { foodScreeningQuestions, procedureText, toolFile } from './files.ts';
import { NOTE, t, type ToolsKey } from './text.ts';

/** The free tools' paths, each its page's slug for the trial link (?from=). */
export const TOOL_PATHS = {
  sheets: '/visitor-sign-in-sheet',
  policy: '/visitor-policy-template',
  health: '/visitor-health-questionnaire',
  poster: '/qr-sign-in-poster',
} as const;

/** The FDA's personnel rule, at the eCFR (rule 7: a law links its source). */
export const CFR_117_10 =
  'https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-117/subpart-B/section-117.10';
/** The SQF program's own site. */
export const SQFI = 'https://www.sqfi.com/';

/** Rules for the tool pages, through layout()'s style argument. */
export const TOOL_STYLE = `
.tool .lead{font-size:1.1rem;color:var(--muted)}
.tool .free{font-weight:600}
.tool .note{border:2px solid var(--ink);background:#fff;border-radius:12px;padding:14px 16px;margin:1.5rem 0}
.tool .note p{margin:0}
.tool .file{background:#fff;border:1px solid var(--line);border-radius:16px;padding:20px;margin:1.5rem 0}
.tool .file h2{margin-top:0}
.tool .file img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:8px;margin:12px 0}
.tool .dl{display:inline-flex;align-items:center;min-height:44px;font-weight:700}
.tool ol.how{padding-left:1.4em}
.tool details.faq{border-top:1px solid var(--line);padding:4px 0}
.tool details.faq summary{cursor:pointer;font-weight:700;min-height:44px;display:flex;align-items:center}
.tool details.faq p{margin:0 0 12px}
.tool .phone{margin-top:3rem;background:var(--mint-100);border-radius:24px;padding:24px}
.tool .phone h2{margin-top:0}
.tool .phone .cta{margin-top:8px}
.tool blockquote{margin:0;padding:0}
`;

const signup = (appUrl: string, path: string) =>
  `${escapeHtml(appUrl)}/signup?from=${encodeURIComponent(path.slice(1))}`;

/** "Do this on their phone instead", and the trial link: the end of every tool page. */
export function phoneSection(appUrl: string, path: string, lead = ''): string {
  return `<section class="phone" aria-labelledby="phone-h">
<h2 id="phone-h">${t('phoneHeading')}</h2>
${lead ? `<p>${lead}</p>\n` : ''}<p>${t('phoneBody')}</p>
<p>${t('phonePrice')}</p>
<a class="cta" href="${signup(appUrl, path)}">${t('startTrial')}</a>
</section>`;
}

/** The boxed "Template to adapt" note. */
const noteBox = () => `<div class="note" role="note"><p>${escapeHtml(NOTE.en)}</p></div>`;

const list = (keys: readonly ToolsKey[], tag: 'ol' | 'ul', cls = '') =>
  `<${tag}${cls ? ` class="${cls}"` : ''}>${keys.map((k) => `<li>${t(k)}</li>`).join('')}</${tag}>`;

/** A preview image: 900 px on the long side, as make-tool-pdfs.ts renders it. */
export const PREVIEW_SIZE = { landscape: [900, 696], portrait: [696, 900] } as const;

function fileCard(
  heading: ToolsKey,
  body: ToolsKey,
  pdf: string,
  link: ToolsKey,
  alt: ToolsKey,
  shape: keyof typeof PREVIEW_SIZE,
): string {
  const file = toolFile(pdf);
  const [w, h] = PREVIEW_SIZE[shape];
  return `<section class="file" aria-labelledby="${escapeHtml(file.name)}-h">
<h2 id="${escapeHtml(file.name)}-h">${t(heading)}</h2>
<p>${t(body)}</p>
<img src="/tools/${file.preview ?? ''}" width="${String(w)}" height="${String(h)}" alt="${escapeHtml(t(alt))}" loading="lazy">
<a class="dl" href="/tools/${file.name}" download>${t(link)}</a>
</section>`;
}

/** The sheets page's questions, shown and as FAQPage data. */
export const SHEET_FAQ: readonly (readonly [ToolsKey, ToolsKey])[] = [
  ['sheetQ1', 'sheetA1'],
  ['sheetQ2', 'sheetA2'],
  ['sheetQ3', 'sheetA3'],
];

export function sheetsPage(appUrl: string, demo = false, scheduling = false): string {
  const path = TOOL_PATHS.sheets;
  const faq = SHEET_FAQ.map(([q, a]) => [t(q), t(a)] as const);
  const body = `<main class="doc tool">
<h1>${t('sheetH1')}</h1>
<p class="lead">${t('sheetLead')}</p>
<p class="free">${t('noEmail')}</p>
${fileCard('sheetVisitorH2', 'sheetVisitorBody', 'entrisa-visitor-sign-in-sheet-v1.pdf', 'sheetVisitorLink', 'sheetVisitorAlt', 'landscape')}
${fileCard('sheetFoodH2', 'sheetFoodBody', 'entrisa-food-visitor-sign-in-sheet-v1.pdf', 'sheetFoodLink', 'sheetFoodAlt', 'landscape')}
${fileCard('sheetContractorH2', 'sheetContractorBody', 'entrisa-contractor-sign-in-sheet-v1.pdf', 'sheetContractorLink', 'sheetContractorAlt', 'landscape')}
<h2>${t('howHeading')}</h2>
${list(['sheetHow1', 'sheetHow2', 'sheetHow3'], 'ol', 'how')}
<h2>${t('paperHeading')}</h2>
${list(['sheetPaper1', 'sheetPaper2', 'sheetPaper3'], 'ul')}
<h2>${t('faqHeading')}</h2>
${faq.map(([q, a]) => `<details class="faq"><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join('\n')}
${phoneSection(appUrl, path)}
</main>`;
  return layout(
    'Free Visitor Sign-In Sheet (PDF) | Entrisa',
    'A free printable visitor sign-in sheet (PDF, US Letter) with columns for name, company, host, time in and out, and signature. No email needed.',
    appUrl,
    body,
    TOOL_STYLE,
    {
      path,
      demo,
      scheduling,
      jsonLd: [
        {
          '@type': 'FAQPage',
          mainEntity: faq.map(([q, a]) => ({
            '@type': 'Question',
            name: q,
            acceptedAnswer: { '@type': 'Answer', text: a },
          })),
        },
      ],
    },
  );
}

export function policyPage(appUrl: string, demo = false, scheduling = false): string {
  const path = TOOL_PATHS.policy;
  // The sections, from the template itself: the page can never list one it lacks.
  const sections = procedureBlocks(procedureText())
    .filter((b) => b.kind === 'h2')
    .map((b) => `<li>${escapeHtml(b.text.replace(/^\d+\.\s*/, ''))}</li>`)
    .join('');
  const pdf = toolFile('entrisa-visitor-entry-procedure-template-v1.pdf');
  const docx = toolFile('entrisa-visitor-entry-procedure-template-v1.docx');
  const [w, h] = PREVIEW_SIZE.portrait;
  const body = `<main class="doc tool">
<h1>${t('policyH1')}</h1>
${noteBox()}
<p class="lead">${t('policyLead')}</p>
<p class="free">${t('noEmail')}</p>
<section class="file" aria-labelledby="policy-files-h">
<h2 id="policy-files-h">${t('policyInsideH2')}</h2>
<ol>${sections}</ol>
<img src="/tools/${pdf.preview ?? ''}" width="${String(w)}" height="${String(h)}" alt="${escapeHtml(t('policyAlt'))}" loading="lazy">
<p><a class="dl" href="/tools/${docx.name}" download>${t('policyDocx')}</a></p>
<p><a class="dl" href="/tools/${pdf.name}" download>${t('policyPdf')}</a></p>
</section>
<p>${t('policyEntrisaNote')}</p>
<h2>${t('howHeading')}</h2>
${list(['policyHow1', 'policyHow2', 'policyHow3'], 'ol', 'how')}
<p>${t('policyApproved')} <a href="${SQFI}" rel="noopener">${t('policySqfLink')}</a></p>
${phoneSection(appUrl, path, t('policyInApp'))}
</main>`;
  return layout(
    'Free Visitor & Contractor Entry Policy Template | Entrisa',
    'A free visitor and contractor entry procedure template for plants: screening, rules, insurance, sign-out and records. Word and PDF.',
    appUrl,
    body,
    TOOL_STYLE,
    { path, demo, scheduling },
  );
}

export function healthPage(appUrl: string, demo = false, scheduling = false): string {
  const path = TOOL_PATHS.health;
  const questions = foodScreeningQuestions();
  const pdf = toolFile('entrisa-visitor-health-questionnaire-v2.pdf');
  const [w, h] = PREVIEW_SIZE.portrait;
  const body = `<main class="doc tool">
<h1>${t('healthH1')}</h1>
${noteBox()}
<p class="lead">${t('healthLead')}</p>
<p class="free">${t('noEmail')}</p>
<section class="file" aria-labelledby="health-q-h">
<h2 id="health-q-h">${t('healthQuestionsH2')}</h2>
<ol>${questions.map((q) => `<li>${escapeHtml(q.label.en)}</li>`).join('')}</ol>
<img src="/tools/${pdf.preview ?? ''}" width="${String(w)}" height="${String(h)}" alt="${escapeHtml(t('healthAlt'))}" loading="lazy">
<a class="dl" href="/tools/${pdf.name}" download>${t('healthPdf')}</a>
</section>
<h2>${t('howHeading')}</h2>
${list(['healthHow1', 'healthHow2', 'healthHow3'], 'ol', 'how')}
<h2>${t('healthRuleH2')}</h2>
<p>${t('healthRule')} <a href="${CFR_117_10}" rel="noopener">${t('healthRuleLink')}</a></p>
${phoneSection(appUrl, path, t('healthPhone'))}
</main>`;
  return layout(
    'Food Plant Visitor Health Questionnaire (Free PDF) | Entrisa',
    'A free printable visitor health questionnaire for food plants, using the same illness questions Entrisa asks at sign-in. PDF, no email needed.',
    appUrl,
    body,
    TOOL_STYLE,
    { path, demo, scheduling },
  );
}
