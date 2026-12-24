import type { BuildOptionDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BUILD_TOUCH } from '../../../features/projects.tsx';
import { PropertyPicture } from '../../../features/pictures.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { duration, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** وش ينفع على الأرض: التكلفة والقيمة والمدة لكل مبنى، وسبب المنع لو ما ينفع. */
export default function NewProject() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('buildOptions', { params: { id } });
  const [pick, setPick] = useState<BuildOptionDto | null>(null);
  return (
    <Screen testID="new-project" title={t.build.land} fallback="/projects">
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Txt c="inkSoft">
              {`${t.build.choose} ${t.build.area(data.area.toLocaleString('en-US'))}`}
            </Txt>
            <Card>
              {data.items.map((option, index) => (
                <Item
                  key={option.kind}
                  testID={`build-${option.kind}`}
                  leading={
                    <PropertyPicture
                      type={option.kind}
                      cityId={data.cityId}
                      width={56}
                      height={56}
                      round={14}
                    />
                  }
                  title={option.name}
                  subtitle={
                    option.problem ?? `${t.build.value} ${money(option.valueMinor, data.currency)}`
                  }
                  {...(option.problem === null
                    ? {
                        minor: option.costMinor,
                        currency: data.currency,
                        note: duration(option.hours * 3_600),
                      }
                    : {})}
                  onPress={option.problem === null ? () => setPick(option) : undefined}
                  last={index === data.items.length - 1}
                />
              ))}
            </Card>
            {pick === null ? null : (
              <Start
                propertyId={id}
                option={pick}
                currency={data.currency}
                onClose={() => setPick(null)}
              />
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Start({
  propertyId,
  option,
  currency,
  onClose,
}: {
  readonly propertyId: string;
  readonly option: BuildOptionDto;
  readonly currency: CurrencyCode;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const show = (minor: string) => money(minor, currency);
  const start = async () => {
    const body = { kind: option.kind, permitMinor: option.permitMinor };
    const done = await act.run(
      `build:${propertyId}:${option.kind}`,
      (options) => api('startProject', { params: { id: propertyId }, body }, options),
      { touch: BUILD_TOUCH, done: t.build.started, inline: true },
    );
    if (done === undefined) return;
    onClose();
    router.replace({ pathname: '/projects/[id]', params: { id: done.id } });
  };
  return (
    <ActionSheet
      open
      testID="build-sheet"
      title={option.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.build.start(show(option.permitMinor)), onPress: () => void start() }}
    >
      <Card>
        <Detail label={t.build.cost} value={show(option.costMinor)} strong />
        <Detail label={t.build.value} value={show(option.valueMinor)} strong />
        <Detail label={t.build.time} value={duration(option.hours * 3_600)} />
        <Detail label={t.build.permit} value={show(option.permitMinor)} />
        <Detail label={t.build.permitTime} value={duration(option.permitMinutes * 60)} last />
      </Card>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
