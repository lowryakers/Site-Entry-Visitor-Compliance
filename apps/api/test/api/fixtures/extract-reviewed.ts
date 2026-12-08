// The parts of the front page a payment processor reviewed: the Pricing
// paragraph, the Refund & Cancellation section and the footer with its legal
// links. Changing them is a decision, not an edit: the test compares them with
// stripe-reviewed.html, which changes only on purpose.
export function reviewedParts(html: string): string {
  const pick = (re: RegExp, what: string) => {
    const found = re.exec(html)?.[0];
    if (!found) throw new Error(`front page has no ${what}`);
    return found;
  };
  return [
    pick(/<p><strong>\d+-day free trial\.<\/strong>[\s\S]*?<\/p>/, 'pricing paragraph'),
    pick(/<section aria-labelledby="refunds">[\s\S]*?<\/section>/, 'refund section'),
    pick(/<footer class="bottom">[\s\S]*?<\/footer>/, 'footer'),
  ].join('\n\n');
}
