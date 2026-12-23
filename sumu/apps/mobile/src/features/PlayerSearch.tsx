import type { PlayerCardDto } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { messageOf } from '../lib/api.ts';
import { usePlayerSearch } from '../lib/queries.ts';
import { t } from '../strings/index.ts';
import { AvatarImage } from '../ui/Avatar.tsx';
import { Field } from '../ui/Field.tsx';
import { Icon } from '../ui/Icon.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Press } from '../ui/Press.tsx';
import { Skeleton } from '../ui/States.tsx';
import { Txt } from '../ui/Txt.tsx';

export type FoundPlayer = PlayerCardDto & { readonly beneficiaryId: string | null };

function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** بحث باسم اللاعب أو رقمه. النتيجة تعرض الرقم والمدينة لتمييز الأسماء المتشابهة، بلا أي هاتف. */
export function PlayerSearch({
  onPick,
  autoFocus = false,
}: {
  readonly onPick: (player: FoundPlayer) => void;
  readonly autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300);
  const query = usePlayerSearch(q);
  const active = text.trim() !== '';
  const players = q === '' ? [] : (query.data?.players ?? []);
  const settled = q === text.trim() && !query.isPlaceholderData;

  return (
    <View style={styles.wrap}>
      <Field
        testID="player-search"
        label={t.transfer.search}
        labelHidden
        placeholder={t.transfer.search}
        icon="personSearch"
        value={text}
        onChangeText={setText}
        autoFocus={autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        maxLength={40}
        trailing={
          active ? (
            <IconButton
              icon="close"
              size={18}
              label={t.common.remove}
              onPress={() => setText('')}
            />
          ) : null
        }
      />
      {!active ? null : (
        <View style={styles.results}>
          {query.isError && settled ? (
            <Notice tone="warning" text={messageOf(query.error)} />
          ) : query.data === undefined || (!settled && players.length === 0) ? (
            <Skeleton height={48} />
          ) : players.length === 0 ? (
            <View testID="search-empty">
              <Txt w="semibold">{t.transfer.searchEmpty(q)}</Txt>
              <Txt v="label" c="inkSoft">
                {t.transfer.searchHint}
              </Txt>
            </View>
          ) : (
            players.map((player, index) => (
              <PlayerRow
                key={player.publicNo}
                player={player}
                last={index === players.length - 1}
                onPress={() => {
                  setText('');
                  onPick(player);
                }}
              />
            ))
          )}
        </View>
      )}
    </View>
  );
}

export function PlayerRow({
  player,
  last,
  onPress,
}: {
  readonly player: FoundPlayer;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  const saved = player.beneficiaryId !== null;
  return (
    <Press
      testID={`player-${player.publicNo}`}
      accessibilityLabel={`${player.displayName}، ${t.transfer.playerNo(player.publicNo)}، ${player.cityName}${
        saved ? `، ${t.transfer.saved}` : ''
      }`}
      onPress={onPress}
      style={[styles.row, !last && styles.line]}
    >
      <View style={styles.inner}>
        <AvatarImage avatar={player.avatar} size={44} />
        <View style={styles.text}>
          <Txt w="semibold" c="inkStrong">
            {player.displayName}
          </Txt>
          <Txt v="label" c="inkSoft">
            {`${player.publicNo} • ${player.cityName}`}
          </Txt>
        </View>
        {saved ? (
          <Txt v="caption" w="semibold" c="greenLink">
            {t.transfer.saved}
          </Txt>
        ) : null}
        <Icon name="forward" size={18} color={colors.inkFaint} />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  results: {
    borderRadius: radius.chip,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  row: { minHeight: 60, paddingVertical: 7 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
});
