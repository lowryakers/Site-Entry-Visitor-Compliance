import { useI18n } from './i18n/i18n.tsx';

export function App() {
  const { t, language, setLanguage } = useI18n();
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-8">
      <header className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => {
            setLanguage(language === 'en' ? 'es' : 'en');
          }}
          // The label is written in the language it switches to, and marked so.
          lang={language === 'en' ? 'es' : 'en'}
          className="min-h-(--spacing-touch) rounded-(--radius-control) px-4 text-sm font-medium text-ink-muted hover:bg-surface"
        >
          {t('language.switchTo')}
        </button>
      </header>
      <main className="flex flex-1 flex-col justify-center gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">{t('app.name')}</h1>
        <p className="text-lg leading-relaxed text-ink-muted">{t('app.tagline')}</p>
      </main>
    </div>
  );
}
