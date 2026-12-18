// "See what visitors will see" from sign-up's pack choice (decision 0078): the
// visitor's own screens for an industry pack, built from the pack alone, before
// any account exists. It needs no live demo and saves nothing; the phone keeps
// nothing either (the screens run in preview mode, as the staff preview does).
import type {
  EntryConfig,
  PackChoice,
  PreviewSignInRequest,
  PreviewSignInResponse,
  ScreeningRequest,
  ScreeningResponse,
} from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useState } from 'react';
import { call } from '../api.ts';
import { staffApi } from '../staff-api.ts';
import { EntryPage } from '../entry/EntryPage.tsx';
import { useStaffI18n } from '../i18n/staff.tsx';
import { PreviewBanner, PreviewPass } from '../staff/PreviewPage.tsx';

export function PackPreviewPage({ packId }: { packId: string }) {
  const { t, language } = useStaffI18n();
  const setup =
    new URLSearchParams(window.location.search).get('setup') === 'lean' ? 'lean' : 'full';
  const path = `/api/packs/${encodeURIComponent(packId)}/preview`;
  // Stable, so the screens load the pack once, not on every render.
  const load = useCallback(() => call<EntryConfig>('GET', `${path}?setup=${setup}`), [path, setup]);
  // The pack's name for the banner, read before the screens start, so the
  // banner (announced once) is said with it. A pack sign-up does not offer, or
  // a failed list: the screens say the pack was not found.
  const [pack, setPack] = useState<PackChoice | null | undefined>(undefined);
  useEffect(() => {
    staffApi.packs().then(
      (offered) => {
        setPack(offered.find((p) => p.id === packId) ?? null);
      },
      () => {
        setPack(null);
      },
    );
  }, [packId]);
  const exit = { href: '/signup', label: t('packPreview.exit') };
  if (pack === undefined)
    return (
      <p role="status" className="sr-only">
        {t('common.loading')}
      </p>
    );
  return (
    <EntryPage
      entryToken={`pack-${packId}`}
      preview={{
        load,
        signIn: (request: PreviewSignInRequest) =>
          call<PreviewSignInResponse>('POST', `${path}/visits?setup=${setup}`, request),
        screening: (request: ScreeningRequest) =>
          call<ScreeningResponse>('POST', `${path}/screening?setup=${setup}`, request),
        banner: (
          <PreviewBanner
            text={
              pack
                ? t('packPreview.banner', { pack: localize(pack.name, language) })
                : t('preview.banner')
            }
            exit={exit}
          />
        ),
        documentNote: t('preview.document'),
        pass: (pass, again) => (
          <PreviewPass pass={pass} again={again} exit={exit} end={t('packPreview.passEnd')} />
        ),
      }}
    />
  );
}
