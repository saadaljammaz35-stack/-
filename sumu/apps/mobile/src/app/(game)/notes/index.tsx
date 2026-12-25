import type { NoteDto } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useServerNow } from '../../../lib/clock.ts';
import { when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** ملاحظات اللاعب الخاصة، محفوظة في حسابه فتلقاها من أي جهاز. */
export default function Notes() {
  const query = useRead('notes', {});
  const router = useRouter();
  const [text, setText] = useState('');
  const wanted = text.trim();
  return (
    <Screen
      testID="notes"
      title={t.notes.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        <Button
          testID="add-note"
          icon="plus"
          label={t.notes.add}
          onPress={() => router.push({ pathname: '/notes/[id]', params: { id: 'new' } })}
        />
      }
    >
      <Load query={query}>
        {({ items, max }) => {
          const shown = items.filter(({ body }) => wanted === '' || body.includes(wanted));
          return items.length === 0 ? (
            <Empty icon="edit" title={t.notes.empty} body={t.notes.emptyBody} />
          ) : (
            <View style={styles.body}>
              <Field
                testID="notes-search"
                label={t.notes.search}
                labelHidden
                placeholder={t.notes.search}
                icon="search"
                value={text}
                onChangeText={setText}
              />
              {shown.length === 0 ? <Empty icon="search" title={t.notes.noMatch} /> : null}
              {shown.map((note) => (
                <Row key={note.id} note={note} />
              ))}
              <Txt v="label" c="inkSoft" center>
                {t.notes.count(items.length, max)}
              </Txt>
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Row({ note }: { readonly note: NoteDto }) {
  const router = useRouter();
  const now = useServerNow();
  const [first = '', ...rest] = note.body.split('\n').filter((line) => line.trim() !== '');
  return (
    <Press
      testID="note-row"
      accessibilityLabel={note.pinned ? `${first}، ${t.notes.pinned}` : first}
      onPress={() => router.push({ pathname: '/notes/[id]', params: { id: note.id } })}
      style={styles.row}
    >
      <View style={styles.head}>
        <Txt w="bold" c="inkStrong" numberOfLines={1} style={styles.title}>
          {first}
        </Txt>
        {note.pinned ? <Tag text={t.notes.pinned} tone="gold" /> : null}
      </View>
      {rest.length === 0 ? null : (
        <Txt c="inkSoft" numberOfLines={2}>
          {rest.join(' ')}
        </Txt>
      )}
      <Txt v="caption" c="inkSoft">
        {when(note.updatedAt, now)}
      </Txt>
    </Press>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md, paddingTop: space.sm },
  row: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 3,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1 },
});
