// English is the source catalog. Every other language must supply every key,
// which the type of `es` enforces at compile time.
export const en = {
  'app.name': 'Site Entry',
  'app.tagline': 'Visitor and contractor compliance for plants, warehouses and job sites.',
  'language.switchTo': 'Español',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
