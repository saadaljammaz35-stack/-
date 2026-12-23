import { colors, space } from '@sumu/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, messageOf } from '../lib/api.ts';
import { refresh } from '../lib/queries.ts';
import { showToast } from '../lib/toast.ts';
import { t } from '../strings/index.ts';
import { AvatarImage } from '../ui/Avatar.tsx';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Txt } from '../ui/Txt.tsx';
import type { FoundPlayer } from './PlayerSearch.tsx';
import { useKept } from './useKept.ts';

/** معاينة قبل الحفظ: الاسم والرقم والمدينة والبنك، ثم اسم مستعار اختياري يراه صاحبه فقط. */
export function NewBeneficiarySheet({
  player,
  onClose,
  onSaved,
}: {
  readonly player: FoundPlayer | null;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}) {
  const shown = useKept(player);
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publicNo = player?.publicNo;

  useEffect(() => {
    if (publicNo === undefined) return;
    setNickname('');
    setError(null);
  }, [publicNo]);

  const save = async () => {
    if (player === null) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api('addBeneficiary', {
        body: { publicNo: player.publicNo, nickname: nickname.trim() === '' ? null : nickname },
      });
      await refresh('balance');
      showToast({ tone: 'success', title: t.addBeneficiary.saved(player.displayName) });
      onSaved(saved.id);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={player !== null}
      title={t.addBeneficiary.preview}
      onClose={onClose}
      testID="new-beneficiary"
    >
      {shown === null ? null : (
        <>
          <View style={styles.head}>
            <AvatarImage avatar={shown.avatar} size={76} />
            <Txt testID="preview-name" v="title" w="bold" c="inkStrong" center>
              {shown.displayName}
            </Txt>
          </View>
          <Card>
            <Detail label={t.addBeneficiary.publicNo} value={shown.publicNo} latin />
            <Detail label={t.addBeneficiary.city} value={shown.cityName} />
            <Detail label={t.addBeneficiary.bank} value={t.bank.title} last />
          </Card>
          <Field
            testID="nickname"
            label={t.addBeneficiary.nickname}
            hint={t.addBeneficiary.nicknameHint}
            value={nickname}
            onChangeText={setNickname}
            maxLength={40}
          />
          {error === null ? null : <Notice tone="danger" text={error} />}
          <Button
            testID="save-beneficiary"
            label={t.addBeneficiary.save}
            busy={busy}
            onPress={() => void save()}
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    backgroundColor: colors.paper,
  },
});
