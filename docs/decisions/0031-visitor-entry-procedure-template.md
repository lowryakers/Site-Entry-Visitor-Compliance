# 0031 Optional visitor-entry procedure text for plants

**Decided:** Entrisa offers an optional, prefilled "Visitor and contractor entry" procedure that a plant can copy into its own SOPs. It is a plain link in the getting-started panel (not a step, so the ten-minute budgets in 0012 do not move) and a card in Setup, for owners and admins. The screen shows the text with a Copy button (plain text that pastes into Word) and a .docx download.

- **One template, English.** TEMPLATE in packages/shared/src/procedure.ts. {{merge fields}} are filled from the site's own setup (names, visitor types and the agreements each signs, hosts, retention, tablet, the 12-hour automatic sign-out); [brackets] are for the plant, and are highlighted. Spanish later, after a native reader has checked it.
- **Only what exists.** It describes sign-in, screening, agreements, certificates of insurance, host alerts, sign-out, the on-site list, roll call (visitors only), records, retention (0021) and exports (0015). Escorts, areas, badges, permits, training records, employees, a paper backup and an offline mode do not exist, so each is a [bracket].
- **No claim of compliance** with or certification to any standard, and no standard named. The note at the top says: "Template to adapt to your site. Review against your own program and audit standard." A test refuses the usual standard names.
- **Word file without a library:** a .docx is a zip of XML, made with fflate (already installed for the PDF library). Served with cache-control no-store.
- **Nothing personal, no audit entry:** the data is names and settings only. Owners and admins only, like Setup (0022).
- **Public site unchanged** (0020, 0030): one script only. A free download on entrisa.com later is a static .docx made from the same template, linked from a page, with no script.

**Rejected:** a mandatory onboarding step (0012); a Word library such as docx (a large dependency for headings and lists); retyping the text in the app and the file (they would drift); Spanish now (an unreviewed translation of a procedure is worse than none).

**Later:** a Spanish version; the generic download on entrisa.com; an escort or area feature if customers ask (then the bracket becomes a field).
