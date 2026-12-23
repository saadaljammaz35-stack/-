import { CURRENCIES, type CurrencyCode } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { symbol } from '../../../lib/format.ts';
import { useAccounts } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, NavRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function NewAccount() {
  const router = useRouter();
  const act = useAct();
  const accounts = useAccounts().data?.accounts ?? [];
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('SAR');
  const open = async () => {
    const body = { name: name.trim(), currency };
    const done = await act.run(
      `account:${JSON.stringify(body)}`,
      (options) => api('openAccount', { body }, options),
      { touch: ['balance'], done: t.extraAccount.opened },
    );
    if (done !== undefined) router.dismissTo('/bank/accounts');
  };
  return (
    <Screen
      testID="new-account"
      title={t.extraAccount.title}
      fallback="/bank/accounts"
      background={colors.bankPaper}
      footer={
        <Button
          testID="open-account"
          label={t.extraAccount.open}
          disabled={name.trim().length < 2}
          hint={t.extraAccount.nameHint}
          busy={act.busy !== null}
          onPress={() => void open()}
        />
      }
    >
      <View style={styles.body}>
        <Txt c="inkSoft">{t.extraAccount.body}</Txt>
        <Field
          testID="account-name"
          label={t.extraAccount.name}
          placeholder={t.extraAccount.nameHint}
          value={name}
          onChangeText={setName}
          maxLength={24}
        />
        <Options
          testID="currency"
          label={t.extraAccount.currency}
          value={currency}
          onChange={setCurrency}
          options={(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => ({
            value: code,
            label: CURRENCIES[code].nameAr,
            side: symbol(code),
          }))}
        />
        {accounts.length > 1 ? (
          <Card>
            <NavRow
              icon="swap"
              title={t.extraAccount.move}
              onPress={() => router.push('/bank/move')}
              last
            />
          </Card>
        ) : null}
        <Notice text={t.extraAccount.sameCurrency} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
