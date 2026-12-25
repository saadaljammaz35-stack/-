import { MAX_NOTE_LENGTH } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useBack } from '../../../lib/nav.ts';
import { useRead } from '../../../lib/queries.ts';
import { queryClient } from '../../../lib/query.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** كتابة ملاحظة أو تعديلها. ما ينحفظ شي إلا بزر الحفظ، والخروج يسأل لو فيه كلام ما انحفظ. */
export default function NotePage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('notes', {}, { enabled: id !== 'new' });
  if (id === 'new') return <Editor id={null} body="" pinned={false} />;
  const note = query.data?.items.find((item) => item.id === id);
  if (note !== undefined) return <Editor id={note.id} body={note.body} pinned={note.pinned} />;
  return (
    <Screen title={t.notes.title} fallback="/notes">
      <Load query={query}>{() => <Empty icon="edit" title={t.notes.removed} />}</Load>
    </Screen>
  );
}

const reload = () => queryClient.invalidateQueries({ queryKey: ['notes'] });

function Editor({
  id,
  body,
  pinned,
}: {
  readonly id: string | null;
  readonly body: string;
  readonly pinned: boolean;
}) {
  const act = useAct();
  const back = useBack('/notes');
  // ما نبدّل كلام اللاعب تحت يده لو تحدّثت القائمة وهو يكتب.
  const [start] = useState({ body, pinned });
  const [text, setText] = useState(start.body);
  const [pin, setPin] = useState(start.pinned);
  const [asking, setAsking] = useState<'leave' | 'remove' | null>(null);
  const changed = text.trim() !== start.body || pin !== start.pinned;
  const lose = changed && text.trim() !== '';

  useEffect(() => {
    // زر الرجوع في أندرويد بس.
    if (Platform.OS !== 'android') return undefined;
    const watch = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!lose) return false;
      setAsking('leave');
      return true;
    });
    return () => watch.remove();
  }, [lose]);

  const save = async () => {
    const input = { body: text.trim(), pinned: pin };
    const done = await act.run(
      `note:${id ?? 'new'}:${JSON.stringify(input)}`,
      (options) =>
        id === null
          ? api('addNote', { body: input }, options)
          : api('editNote', { params: { id }, body: input }),
      { done: t.notes.saved },
    );
    if (done === undefined) return;
    await reload();
    back();
  };

  return (
    <Screen
      testID="note-editor"
      title={id === null ? t.notes.add : t.notes.title}
      back={() => (lose ? setAsking('leave') : back())}
      action={
        id === null ? null : (
          <IconButton
            testID="delete-note"
            icon="trash"
            label={t.notes.remove}
            onPress={() => setAsking('remove')}
          />
        )
      }
      footer={
        <Button
          testID="save-note"
          label={t.notes.save}
          busy={act.busy !== null}
          disabled={text.trim() === '' || !changed}
          onPress={() => void save()}
        />
      }
    >
      <View style={styles.body}>
        <Field
          testID="note-body"
          label={t.notes.body}
          value={text}
          onChangeText={setText}
          maxLength={MAX_NOTE_LENGTH}
          multiline
          tall
          autoFocus={id === null}
        />
        <Card>
          <ToggleRow testID="pin-note" title={t.notes.pin} value={pin} onChange={setPin} last />
        </Card>
      </View>
      <ConfirmSheet
        open={asking === 'leave'}
        title={t.notes.leaveTitle}
        body={t.notes.leaveBody}
        action={t.notes.leave}
        onConfirm={back}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === 'remove'}
        title={t.notes.removeTitle}
        body={t.notes.removeBody}
        action={t.notes.remove}
        danger
        onConfirm={async () => {
          if (id === null) return;
          await api('deleteNote', { params: { id } });
          back();
          await reload();
        }}
        onClose={() => setAsking(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
