import type { CaseGroundDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COURT_TOUCH } from '../../../features/courts.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** رفع دعوى من سجل فعلي: العقد أو الشحنة أو العملية. الخادم يتحقق من العلاقة والمهلة. */
export default function FileCase() {
  const { claim, id, companyId } = useLocalSearchParams<{
    claim: CaseGroundDto['claim'];
    id: string;
    companyId?: string;
  }>();
  const query = useRead('caseGround', {
    params: { claim, id },
    query: companyId === undefined ? {} : { companyId },
  });
  return (
    <Screen testID="file-case" title={t.courts.fileTitle} fallback="/courts">
      <Load query={query}>{(ground) => <Form ground={ground} />}</Load>
    </Screen>
  );
}

function Form({ ground }: { readonly ground: CaseGroundDto }) {
  const router = useRouter();
  const act = useAct();
  const [statement, setStatement] = useState('');
  const send = async () => {
    const body = {
      claim: ground.claim,
      subjectId: ground.subjectId,
      statement: statement.trim(),
      ...(ground.companyId === null ? {} : { companyId: ground.companyId }),
    };
    const done = await act.run(
      `file:${ground.claim}:${ground.subjectId}`,
      (options) => api('fileCase', { body }, options),
      { touch: COURT_TOUCH, done: t.courts.sent },
    );
    if (done !== undefined) {
      router.replace({ pathname: '/courts/[id]', params: { id: done.id } });
    }
  };
  return (
    <View style={styles.body}>
      <Card>
        <Detail label={t.courts.court} value={ground.courtName} />
        <Detail label={t.courts.defendant} value={ground.against} />
        <Detail label={ground.claimName} value={ground.title} />
        <Detail
          label={t.courts.asked}
          value={money(ground.askedMinor, ground.currency)}
          strong
          last
        />
      </Card>
      <Txt c="inkSoft">{ground.asks}</Txt>
      <Txt v="label" c="inkSoft">
        {t.courts.upTo}
      </Txt>
      {ground.needs.length === 0 ? null : (
        <Section title={t.courts.needs}>
          {ground.needs.map((need, index) => (
            <Txt key={need} v="label" c="inkSoft">
              {`${index + 1}. ${need}`}
            </Txt>
          ))}
        </Section>
      )}
      <Field
        testID="statement"
        label={t.courts.statement}
        hint={t.courts.statementHint}
        value={statement}
        onChangeText={setStatement}
        maxLength={500}
        multiline
      />
      <Txt v="label" c="inkSoft">
        {t.courts.free}
      </Txt>
      <Button
        testID="send-case"
        label={t.courts.send}
        disabled={statement.trim().length < 10}
        busy={act.busy !== null}
        onPress={() => void send()}
      />
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
