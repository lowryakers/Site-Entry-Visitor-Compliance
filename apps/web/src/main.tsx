import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { I18nProvider, initialLanguage, loadCatalog } from './i18n/i18n.tsx';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// The visitor's language is known before anything is drawn, and its words are
// fetched first, so the first screen is already in it. Spanish that cannot be
// fetched (no signal) starts in English rather than not at all; the language
// switch fetches it again.
const language = initialLanguage();
void loadCatalog(language)
  .then(
    () => language,
    () => 'en' as const,
  )
  .then((ready) => {
    createRoot(root).render(
      <StrictMode>
        <I18nProvider language={ready}>
          <App />
        </I18nProvider>
      </StrictMode>,
    );
  });
