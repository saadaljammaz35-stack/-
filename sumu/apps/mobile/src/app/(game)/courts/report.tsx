import type { ReportDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COURT_TOUCH } from '../../../features/courts.tsx';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Category = ReportDto['category'];
const WORLD: readonly Category[] = ['market', 'unpaid'];
const PLATFORM: readonly Category[] = [
  'abuse',
  'spam',
  'exploit',
  'impersonation',
  'privacy',
  'safety',
];

type Target =
  | { readonly kind: 'character'; readonly publicNo: string; readonly name: string }
  | { readonly kind: 'company'; readonly id: string; readonly name: string };

/** بلاغ عن لاعب أو شركة. ما يعاقب أحد من نفسه: تحقيق ثم مراجعة وقرار مسبب. */
export default function FileReport() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    companyId?: string;
    publicNo?: string;
    name?: string;
    refKind?: string;
    refId?: string;
  }>();
  const [target, setTarget] = useState<Target | null>(
    params.companyId !== undefined
      ? { kind: 'company', id: params.companyId, name: params.name ?? '' }
      : params.publicNo !== undefined
        ? { kind: 'character', publicNo: params.publicNo, name: params.name ?? '' }
        : null,
  );
  const [category, setCategory] = useState<Category>(
    params.refKind === undefined ? 'market' : 'abuse',
  );
  const [note, setNote] = useState('');
  const act = useAct();
  const send = async () => {
    if (target === null) return;
    const { refKind, refId } = params;
    const body = {
      category,
      target:
        target.kind === 'company'
          ? { kind: 'company' as const, id: target.id }
          : { kind: 'character' as const, publicNo: target.publicNo },
      note: note.trim(),
      ...(refKind === undefined || refId === undefined
        ? {}
        : { ref: { kind: refKind, id: refId } }),
    };
    const done = await act.run(
      `report:${JSON.stringify(body)}`,
      (options) => api('fileReport', { body }, options),
      { touch: COURT_TOUCH, done: t.courts.reportSent },
    );
    if (done !== undefined) router.replace('/courts?tab=reports');
  };
  const group = (label: string, list: readonly Category[]) => (
    <Section title={label}>
      <Options<Category>
        label={label}
        testID="category"
        value={category}
        onChange={setCategory}
        options={list.map((value) => ({ value, label: t.courts.categories[value] }))}
      />
    </Section>
  );
  return (
    <Screen testID="file-report" title={t.courts.report} fallback="/courts?tab=reports">
      <View style={styles.body}>
        <Txt c="inkSoft">{t.courts.reportHint}</Txt>
        <Section title={t.courts.reportOn}>
          {target === null ? (
            <>
              <PlayerSearch
                onPick={(player) =>
                  setTarget({
                    kind: 'character',
                    publicNo: player.publicNo,
                    name: player.displayName,
                  })
                }
              />
              <Txt v="label" c="inkSoft">
                {t.courts.companyHint}
              </Txt>
            </>
          ) : (
            <Item
              boxed
              testID="report-target"
              icon={target.kind === 'company' ? 'briefcase' : 'person'}
              title={target.name}
              subtitle={target.kind === 'company' ? t.courts.onCompany : t.courts.onPlayer}
              trailing={
                <IconButton
                  icon="close"
                  label={t.courts.changeTarget}
                  onPress={() => setTarget(null)}
                />
              }
            />
          )}
        </Section>
        {group(t.courts.world, WORLD)}
        {group(t.courts.platform, PLATFORM)}
        <Field
          testID="report-note"
          label={t.courts.details}
          hint={t.courts.detailsHint}
          value={note}
          onChangeText={setNote}
          maxLength={500}
          multiline
        />
        <Button
          testID="send-report"
          label={t.courts.sendReport}
          disabled={target === null || note.trim().length < 10}
          busy={act.busy !== null}
          onPress={() => void send()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
