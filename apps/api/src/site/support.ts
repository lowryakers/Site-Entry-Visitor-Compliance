// The public help page (decision 0039): how to reach us, in English and then
// Spanish, with the guides and the billing and refund pointers. Server-rendered
// like the legal pages; no script of its own.
import { COMPANY } from '@app/shared/legal';
import { escapeHtml, layout } from './pages.ts';

/** The public status page (UptimeRobot). The one outbound link on the public
 * site: the "loads nothing from another address" test allows exactly this. */
export const STATUS_URL: string | null = 'https://stats.uptimerobot.com/sEsW3ybXRK';

const email = escapeHtml(COMPANY.email);
const mail = `<a href="mailto:${email}">${email}</a>`;
const postal = escapeHtml(`${COMPANY.legalName}, ${COMPANY.mailingAddress}`);

function status(statusUrl: string | null, language: 'en' | 'es'): string {
  if (statusUrl)
    return `<p><a href="${escapeHtml(statusUrl)}" rel="noopener">${
      language === 'en' ? 'System status' : 'Estado del sistema'
    }</a></p>`;
  return language === 'en'
    ? '<p>A public status page is coming soon.</p>'
    : '<p>Pronto habrá una página pública de estado.</p>';
}

// es: needs a native read (the 60-day refund sentence under "Facturación y cancelación", decision 0080)
// es: needs a native read ("Dirección postal", the mailing address line)
export function supportPage(
  appUrl: string,
  statusUrl: string | null = STATUS_URL,
  demo = false,
  scheduling = false,
): string {
  const body = `<main class="doc">
<h1>Support · Soporte</h1>
<section aria-labelledby="help-en">
<h2 id="help-en">How to get help</h2>
<p>Email ${mail}.</p>
<p>Mailing address: ${postal}.</p>
<h3>What to include</h3>
<ul>
<li>Your site’s name.</li>
<li>What you were doing when it went wrong.</li>
<li>A screenshot, if you can.</li>
</ul>
<p>Never send a password or a sign-in link from your email.</p>
<h3>Billing and cancellation</h3>
<p>Your site’s owner manages or cancels the plan from the Billing page in ${escapeHtml(COMPANY.product)}. Within 60 days after your first paid charge, the owner can get a full refund from the same page; it is issued at once and the plan ends. Refund terms are in the <a href="/terms#refunds">Terms of Service</a>.</p>
<h3>Guides</h3>
<ul>
<li><a href="/quickstart">Quickstart: from sign-up to your first visitor</a></li>
<li><a href="/security">Security &amp; privacy at a glance</a></li>
</ul>
<h3>System status</h3>
${status(statusUrl, 'en')}
</section>
<section lang="es" aria-labelledby="help-es">
<h2 id="help-es">Cómo obtener ayuda</h2>
<p>Escríbanos a ${mail}.</p>
<p>Dirección postal: ${postal}.</p>
<h3>Qué incluir</h3>
<ul>
<li>El nombre de su sitio.</li>
<li>Qué estaba haciendo usted cuando ocurrió el error.</li>
<li>Una captura de pantalla, si puede.</li>
</ul>
<p>Nunca envíe una contraseña ni un enlace de acceso de su correo.</p>
<h3>Facturación y cancelación</h3>
<p>El dueño de su sitio administra o cancela el plan desde la página Facturación en ${escapeHtml(COMPANY.product)}. Dentro de los 60 días después de su primer cobro, el dueño puede obtener un reembolso completo desde la misma página; se emite al momento y el plan termina. Las condiciones de reembolso están en los <a href="/terms#refunds">Términos de servicio</a> (en inglés).</p>
<h3>Guías (en inglés)</h3>
<ul>
<li><a href="/quickstart">Guía de inicio rápido: del registro a su primer visitante</a></li>
<li><a href="/security">Seguridad y privacidad</a></li>
</ul>
<h3>Estado del sistema</h3>
${status(statusUrl, 'es')}
</section>
</main>`;
  return layout(
    `Support | ${COMPANY.product}`,
    `How to get help with ${COMPANY.product}: email support, what to include, billing and cancellation, the guides and system status. Soporte en español.`,
    appUrl,
    body,
    '',
    { path: '/support', demo, scheduling },
  );
}
