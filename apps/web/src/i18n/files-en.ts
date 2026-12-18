// A certificate kept on a visitor's own phone, to use at another site
// (decision 0096). Its own catalog, loaded only with the kept-file screens,
// never in the first download. The Spanish has every key.
export const filesEn = {
  'files.insurance.offer': 'Use the insurance certificate from last time? It expires {date}.',
  'files.insurance.kept':
    'Your insurance certificate is kept on this phone, so you can use it at another site.',
  'files.howKept':
    'Only this phone keeps it. A site gets its own copy only when you choose to send it. Signatures never go from one site to another.',
  'files.use': 'Use this certificate',
  'files.other': 'Choose another file',
  'files.forget': 'Forget my files',
  'files.forgotten': 'Your files are no longer kept on this phone.',
} as const;

export type FilesMessageKey = keyof typeof filesEn;
