import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { ListingItem, ListingSheet } from '../../../../features/trade.tsx';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Card } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';

/** عرض بعينه، من منشور أو تنبيه. الشراء من ملخص الطلب هنا بس. */
export default function OneListing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [open, setOpen] = useState(false);
  const query = useRead('listing', { params: { id } });
  return (
    <Screen
      testID="one-listing"
      title={t.market.oneListing}
      fallback="/market?tab=players"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(listing) => (
          <View style={{ gap: space.lg, paddingTop: space.sm }}>
            <Card>
              <ListingItem listing={listing} onPress={() => setOpen(true)} last />
            </Card>
            {listing.status === 'open' ? (
              <Button
                testID="open-listing"
                label={t.market.openListing}
                onPress={() => setOpen(true)}
              />
            ) : (
              <Notice
                text={listing.status === 'sold' ? t.market.listingSold : t.market.listingCancelled}
              />
            )}
            {open && listing.status === 'open' ? (
              <ListingSheet listing={listing} onClose={() => setOpen(false)} />
            ) : null}
          </View>
        )}
      </Load>
    </Screen>
  );
}
