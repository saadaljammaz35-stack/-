import type { BeneficiaryDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, messageOf } from '../lib/api.ts';
import { keys, refresh } from '../lib/queries.ts';
import { queryClient } from '../lib/query.ts';
import { showToast } from '../lib/toast.ts';
import { draft, editDraft } from '../lib/transfer.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Txt } from '../ui/Txt.tsx';
import { beneficiaryName } from './names.ts';
import { useKept } from './useKept.ts';

type Mode = 'view' | 'remove' | 'block';

/** إدارة مستفيد محفوظ في نافذة واحدة: التأكيد يحل محل المحتوى ولا تُفتح نافذة فوقها. */
export function BeneficiarySheet({
  person,
  onClose,
  onChoose,
}: {
  readonly person: BeneficiaryDto | null;
  readonly onClose: () => void;
  readonly onChoose: (id: string) => void;
}) {
  const shown = useKept(person);
  const [mode, setMode] = useState<Mode>('view');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (person === null) return;
    setMode('view');
    setNickname(person.nickname ?? '');
    setError(null);
  }, [person]);

  if (shown === null) return null;
  const name = beneficiaryName(shown);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh('balance');
      showToast({ tone: 'success', title: message });
      onClose();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const forgetIfChosen = () => {
    if (draft.get().beneficiaryId === shown.id) editDraft({ beneficiaryId: null });
  };

  const clean = nickname.trim();
  const changed = clean !== (shown.nickname ?? '');

  return (
    <Sheet
      open={person !== null}
      title={
        mode === 'view'
          ? name
          : mode === 'remove'
            ? t.addBeneficiary.removeTitle(name)
            : t.blocked.blockTitle(name)
      }
      onClose={onClose}
      testID="manage-beneficiary"
    >
      {error === null ? null : <Notice tone="danger" text={error} />}
      {mode === 'view' ? (
        <>
          <Txt c="inkSoft">
            {`${shown.player.displayName} • ${shown.player.publicNo} • ${shown.player.cityName}`}
          </Txt>
          {shown.available ? null : <Notice tone="warning" text={t.transfer.problems.recipient} />}
          <Field
            testID="nickname"
            label={t.addBeneficiary.nickname}
            hint={t.addBeneficiary.nicknameHint}
            value={nickname}
            onChangeText={setNickname}
            maxLength={40}
          />
          {changed ? (
            <Button
              testID="save-nickname"
              kind="secondary"
              label={t.common.save}
              busy={busy}
              onPress={() =>
                void run(
                  () =>
                    api('renameBeneficiary', {
                      params: { id: shown.id },
                      body: { nickname: clean === '' ? null : clean },
                    }),
                  t.profile.saved,
                )
              }
            />
          ) : null}
          <View style={{ gap: space.sm }}>
            <Button
              testID="choose-beneficiary"
              label={t.addBeneficiary.choose}
              disabled={!shown.available}
              onPress={() => onChoose(shown.id)}
            />
            <Button
              testID="remove-beneficiary"
              kind="quiet"
              label={t.common.remove}
              onPress={() => setMode('remove')}
            />
            <Button
              testID="block-player"
              kind="quiet"
              label={t.blocked.block}
              onPress={() => setMode('block')}
            />
          </View>
        </>
      ) : (
        <>
          <Txt c="inkSoft">
            {mode === 'remove' ? t.addBeneficiary.removeBody : t.blocked.blockBody}
          </Txt>
          <View style={{ gap: space.sm }}>
            <Button
              testID="confirm-action"
              kind="danger"
              busy={busy}
              label={mode === 'remove' ? t.common.remove : t.blocked.block}
              onPress={() =>
                void run(
                  async () => {
                    if (mode === 'remove') {
                      await api('removeBeneficiary', { params: { id: shown.id } });
                    } else {
                      await api('block', { body: { publicNo: shown.player.publicNo } });
                      await queryClient.invalidateQueries({ queryKey: keys.blocks });
                    }
                    forgetIfChosen();
                  },
                  mode === 'remove' ? t.addBeneficiary.removed : t.blocked.blocked(name),
                )
              }
            />
            <Button kind="quiet" label={t.common.cancel} onPress={() => setMode('view')} />
          </View>
        </>
      )}
    </Sheet>
  );
}
