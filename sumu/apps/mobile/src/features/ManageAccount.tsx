import type { BankAccountDto } from '@sumu/contracts';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Txt } from '../ui/Txt.tsx';
import { useAct } from './useAct.ts';

/** تسمية الحساب، وجعله الأساسي، والنقل منه، وإغلاقه بعد فحص التزاماته في الخادم. */
export function ManageAccount({ account }: { readonly account: BankAccountDto }) {
  const router = useRouter();
  const act = useAct();
  const [open, setOpen] = useState<'menu' | 'close' | null>(null);
  const [name, setName] = useState(account.name);
  const params = { id: account.id };
  const shut = () => setOpen(null);
  const run = async (work: () => Promise<unknown>, key: string, done: string) => {
    const result = await act.run(`${key}:${account.id}`, work, {
      touch: ['balance'],
      done,
      inline: true,
    });
    if (result !== undefined) shut();
  };
  return (
    <>
      <Button
        testID="manage-account"
        kind="quiet"
        icon="sliders"
        label={t.extraAccount.manage}
        onPress={() => {
          act.clear();
          setName(account.name);
          setOpen('menu');
        }}
      />
      <ActionSheet
        open={open === 'menu'}
        testID="account-sheet"
        title={account.name}
        onClose={shut}
        busy={act.busy !== null}
        error={act.error}
        action={{
          label: t.extraAccount.rename,
          disabled: name.trim().length < 2 || name.trim() === account.name,
          onPress: () =>
            void run(
              () => api('updateAccount', { params, body: { name: name.trim() } }),
              'rename',
              t.extraAccount.renamed,
            ),
        }}
      >
        <Field
          testID="account-name"
          label={t.extraAccount.name}
          value={name}
          onChangeText={setName}
          maxLength={24}
        />
        <View style={styles.actions}>
          {account.primary || account.currency !== 'SAR' ? null : (
            <Button
              testID="make-primary"
              kind="secondary"
              label={t.extraAccount.makePrimary}
              onPress={() =>
                void run(
                  () => api('updateAccount', { params, body: { primary: true } }),
                  'primary',
                  t.extraAccount.primaryDone,
                )
              }
            />
          )}
          <Button
            kind="secondary"
            icon="swap"
            label={t.extraAccount.move}
            onPress={() => {
              shut();
              router.push({ pathname: '/bank/move', params: { from: account.id } });
            }}
          />
          {account.primary ? null : (
            <Button
              testID="close-account"
              kind="danger"
              label={t.extraAccount.close}
              onPress={() => {
                act.clear();
                setOpen('close');
              }}
            />
          )}
        </View>
      </ActionSheet>
      <ActionSheet
        open={open === 'close'}
        title={t.extraAccount.closeTitle}
        onClose={shut}
        busy={act.busy !== null}
        error={act.error}
        action={{
          label: t.extraAccount.close,
          danger: true,
          onPress: () =>
            void run(() => api('closeAccount', { params }), 'close', t.extraAccount.closed),
        }}
        secondary={{ label: t.common.cancel, onPress: shut }}
      >
        <Txt c="inkSoft">{t.extraAccount.closeBody}</Txt>
      </ActionSheet>
    </>
  );
}

const styles = StyleSheet.create({ actions: { gap: 9 } });
