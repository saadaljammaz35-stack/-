import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { PageMenu, SocialPageView } from '../../../../features/SocialPage.tsx';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { IconButton } from '../../../../ui/IconButton.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Screen } from '../../../../ui/Screen.tsx';

export default function PlayerPage() {
  const { no } = useLocalSearchParams<{ no: string }>();
  const [menu, setMenu] = useState(false);
  const query = useRead('playerPage', { params: { publicNo: no } });
  const page = query.data;
  return (
    <Screen
      testID="player-page"
      title={t.community.page}
      fallback="/community"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        page === undefined || page.mine ? undefined : (
          <IconButton
            testID="page-options"
            icon="more"
            label={t.community.pageOptions}
            onPress={() => setMenu(true)}
          />
        )
      }
    >
      <Load query={query}>{(data) => <SocialPageView page={data} />}</Load>
      {menu && page !== undefined ? <PageMenu page={page} onClose={() => setMenu(false)} /> : null}
    </Screen>
  );
}
