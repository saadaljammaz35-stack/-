import type { ShipmentDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ShipmentItem, ShipmentSheet } from '../../features/shipments.tsx';
import { useServerNow } from '../../lib/clock.ts';
import { useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Load } from '../../ui/Load.tsx';
import { Card } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Empty } from '../../ui/States.tsx';

type Tab = 'road' | 'ready' | 'past';
const tabOf = ({ status }: ShipmentDto): Tab =>
  status === 'transit' ? 'road' : status === 'arrived' ? 'ready' : 'past';

/** كل الشحنات في مكان واحد: طلبات الفروع، والنقل بينها، والتوصيل للبيت. */
export default function Shipments() {
  const { ref } = useLocalSearchParams<{ ref?: string }>();
  const query = useRead('shipments', {}, { every: 30_000 });
  const now = useServerNow();
  const [picked, setPicked] = useState<Tab | null>(null);
  const [open, setOpen] = useState<string | null>(ref ?? null);
  return (
    <Screen
      testID="shipments"
      title={t.shipments.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ items }) => {
          const chosen = items.find(({ id, reference }) => id === open || reference === open);
          const tab =
            picked ??
            (chosen !== undefined
              ? tabOf(chosen)
              : items.some((item) => tabOf(item) === 'ready')
                ? 'ready'
                : 'road');
          const shown = items.filter((item) => tabOf(item) === tab);
          return (
            <View style={styles.body}>
              <Segments<Tab>
                label={t.shipments.title}
                value={tab}
                onChange={setPicked}
                options={(['road', 'ready', 'past'] as const).map((value) => ({
                  value,
                  label:
                    `${t.shipments.tabs[value]} ${items.filter((item) => tabOf(item) === value).length || ''}`.trim(),
                }))}
              />
              {shown.length === 0 ? (
                <Empty icon="truck" title={t.shipments.empty} body={t.shipments.emptyBody} />
              ) : (
                <Card>
                  {shown.map((item, index) => (
                    <ShipmentItem
                      key={item.id}
                      shipment={item}
                      now={now}
                      onPress={() => setOpen(item.id)}
                      last={index === shown.length - 1}
                    />
                  ))}
                </Card>
              )}
              {chosen === undefined ? null : (
                <ShipmentSheet key={chosen.id} shipment={chosen} onClose={() => setOpen(null)} />
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
