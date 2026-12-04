import { Route, Switch } from 'wouter';
import { EntryPage } from './entry/EntryPage.tsx';
import { PassPage } from './entry/PassPage.tsx';
import { useI18n } from './i18n/i18n.tsx';
import { Screen } from './ui/ui.tsx';

function Home() {
  const { t } = useI18n();
  return (
    <Screen title={t('app.name')}>
      <p className="text-lg leading-relaxed text-ink-muted">{t('app.tagline')}</p>
    </Screen>
  );
}

function NotFound() {
  const { t } = useI18n();
  return <Screen title={t('notFound.title')} />;
}

export function App() {
  return (
    <Switch>
      <Route path="/">
        <Home />
      </Route>
      <Route path="/e/:entryToken/pass/:passToken">
        {(params) => <PassPage entryToken={params.entryToken} passToken={params.passToken} />}
      </Route>
      <Route path="/e/:entryToken">
        {(params) => <EntryPage key={params.entryToken} entryToken={params.entryToken} />}
      </Route>
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}
