import type {
  ClubCardDto,
  ClubPersonDto,
  MatchCardDto,
  TeamRefDto,
  TournamentCardDto,
} from '@sumu/contracts';
import { colors, icons } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { useServerNow } from '../lib/clock.ts';
import { countdown, days, money, when } from '../lib/format.ts';
import { isPast, leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { Face } from '../ui/Face.tsx';
import { Item } from '../ui/Item.tsx';
import { Press } from '../ui/Press.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';

export const CLUB_TOUCH = ['club', 'balance'] as const;
export const CONTRACT_DAYS = [7, 14, 30, 60] as const;

/** رموز الشعارات. رسم أصلي على شبكة 24، والباقي من أيقونات اللعبة. */
const GLYPHS: Readonly<Record<string, string>> = {
  falcon:
    'M3.6 8.2C7 7.2 9.6 8.6 12 12.2C14.4 8.6 17 7.2 20.4 8.2C19 13 16.2 16 12 17.4C7.8 16 5 13 3.6 8.2ZM12 12.2V20.4M10.2 6.4A2 2 0 0 1 13.8 6.2L15.8 7L13.8 8.2',
  palm: 'M12.4 21C12 16.6 12 13.4 12.6 10.2M12.6 10.2C10.6 7.2 7.4 6.6 4.4 8.6M12.6 10.2C10.4 9.6 7.2 10.8 6 13.8M12.6 10.2C12 7 13.6 4.2 17 3.6M12.6 10.2C15 8 18.4 8.2 20.4 10.8M12.6 10.2C15.4 10.4 17.4 12.4 17.6 15.2M8.4 21H16.4',
  mountain: 'M2.6 19.4L9.4 6.8L13 13.4L15.4 9.8L21.4 19.4ZM7.2 11L9.4 12.6L11.4 10.6',
  wave: 'M2.8 9.4C5 6.8 7.4 6.8 9.4 9.4C11.4 12 13.8 12 15.8 9.4C17.4 7.4 19.4 7 21.2 8.6M2.8 15.4C5 12.8 7.4 12.8 9.4 15.4C11.4 18 13.8 18 15.8 15.4C17.4 13.4 19.4 13 21.2 14.6',
  tower:
    'M8.6 20.6L9.6 9.4H14.4L15.4 20.6M7.4 9.4H16.6V4.6H14.4V6.4H13.1V4.6H10.9V6.4H9.6V4.6H7.4ZM12 14V17M5.8 20.6H18.2',
  sail: 'M11.2 3.2V16H4C7.4 12.6 9.8 8.4 11.2 3.2ZM13.8 7.4C17 9.6 19 12.4 19.8 16H13.8ZM3.6 18.4H20.4L18.4 21H5.6Z',
  star: icons.star.stroke,
  shield: icons.ball.stroke,
  bolt: icons.bolt.stroke,
  gem: icons.gem.stroke,
  flag: icons.flag.stroke,
  crown: icons.crown.stroke,
} as Readonly<Record<string, string>>;

/** شعار النادي: درع بلونه وعليه رمزه. */
export function Crest({
  crest,
  colour,
  size = 48,
}: {
  readonly crest: string;
  readonly colour: string;
  readonly size?: number;
}) {
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Path
          d="M24 1.6L43.4 7.4V23.6C43.4 35.4 35.2 42.8 24 46.6C12.8 42.8 4.6 35.4 4.6 23.6V7.4Z"
          fill={colour}
        />
        <Path
          d="M24 5.2L40 10V23.6C40 33.2 33.4 39.4 24 42.8C14.6 39.4 8 33.2 8 23.6V10Z"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity={0.34}
          strokeWidth={1.4}
        />
        <G transform="translate(12.4 11) scale(0.967)">
          <Path
            d={GLYPHS[crest] ?? icons.star.stroke}
            stroke="#FDF8F2"
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </G>
      </Svg>
    </View>
  );
}

const MATCH_TONE: Readonly<Record<MatchCardDto['status'], TagTone>> = {
  scheduled: 'gray',
  live: 'gold',
  done: 'mint',
};

/** نتيجة المباراة: أرقام الطرفين كل واحد جهة فريقه. */
export function Score({
  match,
  size = 24,
  color = 'inkStrong',
}: {
  readonly match: Pick<MatchCardDto, 'homeScore' | 'awayScore'>;
  readonly size?: number;
  readonly color?: 'inkStrong' | 'offWhite';
}) {
  return (
    <View style={styles.score}>
      <Txt w="bold" c={color} style={{ fontSize: size, lineHeight: size * 1.35 }}>
        {match.homeScore ?? 0}
      </Txt>
      <Txt w="bold" c={color} style={{ fontSize: size * 0.8, lineHeight: size * 1.35 }}>
        :
      </Txt>
      <Txt w="bold" c={color} style={{ fontSize: size, lineHeight: size * 1.35 }}>
        {match.awayScore ?? 0}
      </Txt>
    </View>
  );
}

function Side({ team, mine }: { readonly team: TeamRefDto; readonly mine: boolean }) {
  return (
    <View style={styles.side}>
      <Crest crest={team.crest} colour={team.colour} size={42} />
      <Txt v="label" w={mine ? 'bold' : 'semibold'} c="inkStrong" center numberOfLines={2}>
        {team.name}
      </Txt>
      <Txt v="caption" c="inkSoft" center>
        {t.clubs.rating(team.rating)}
      </Txt>
    </View>
  );
}

/** المباراة في سطر واحد: الفريقين والنتيجة لحد الحين أو موعدها. */
export function MatchBox({ match }: { readonly match: MatchCardDto }) {
  const router = useRouter();
  const now = useServerNow(match.status === 'live' ? 5_000 : 30_000);
  const started = isPast(match.kickoffAt, now);
  const score = `${match.homeScore ?? 0} ${t.clubs.versus} ${match.awayScore ?? 0}`;
  return (
    <Press
      testID={`match-${match.id}`}
      onPress={() => router.push({ pathname: '/clubs/match/[id]', params: { id: match.id } })}
      accessibilityLabel={[
        `${match.home.name} ${t.clubs.versus} ${match.away.name}`,
        started ? score : when(match.kickoffAt, now),
        t.clubs.status[match.status],
      ].join('، ')}
      style={styles.match}
    >
      <View style={styles.matchHead}>
        <Txt v="caption" c="inkSoft" style={styles.grow} numberOfLines={1}>
          {`${match.tournament}، ${t.clubs.round(match.round, match.rounds)}`}
        </Txt>
        <Tag text={t.clubs.status[match.status]} tone={MATCH_TONE[match.status]} />
      </View>
      <View style={styles.matchRow}>
        <Side team={match.home} mine={match.mine === 'home'} />
        <View style={styles.middle}>
          {match.homeScore === null ? (
            <Txt v="label" w="semibold" c="inkStrong" center>
              {when(match.kickoffAt, now)}
            </Txt>
          ) : (
            <Score match={match} />
          )}
        </View>
        <Side team={match.away} mine={match.mine === 'away'} />
      </View>
    </Press>
  );
}

/** عد تنازلي لبداية المباراة، أو حالتها. */
export function MatchClock({ match }: { readonly match: MatchCardDto }) {
  const now = useServerNow(1_000);
  if (isPast(match.kickoffAt, now)) return <>{t.clubs.status[match.status]}</>;
  const far = new Date(match.kickoffAt).getTime() - now.getTime() > 86_400_000;
  return <>{far ? when(match.kickoffAt, now) : countdown(match.kickoffAt, now)}</>;
}

export function ClubRow({
  club,
  note,
  last = false,
}: {
  readonly club: ClubCardDto;
  readonly note?: string;
  readonly last?: boolean;
}) {
  const router = useRouter();
  return (
    <Item
      testID={`club-${club.name}`}
      leading={<Crest crest={club.crest} colour={club.colour} />}
      title={club.name}
      subtitle={`${club.cityName}، ${club.disciplines.join('، ')}`}
      value={note ?? t.clubs.fans(club.fans)}
      onPress={() => router.push({ pathname: '/clubs/[id]', params: { id: club.id } })}
      last={last}
    />
  );
}

const TOURNAMENT_TONE: Readonly<Record<TournamentCardDto['status'], TagTone>> = {
  open: 'gray',
  running: 'gold',
  done: 'mint',
};

export function TournamentRow({
  card,
  last = false,
}: {
  readonly card: TournamentCardDto;
  readonly last?: boolean;
}) {
  const router = useRouter();
  const now = useServerNow();
  return (
    <Item
      testID={`tournament-${card.id}`}
      icon="trophy"
      tone={card.kind === 'league' ? 'gold' : 'green'}
      title={card.name}
      subtitle={`${t.clubs.teamsCount(card.teams)}، ${t.clubs.first(money(card.firstMinor, 'SAR'))}`}
      note={when(card.status === 'done' ? card.endsAt : card.startsAt, now)}
      trailing={
        <Tag
          text={t.clubs.tournamentStatus[card.status]}
          tone={card.mine ? 'mint' : TOURNAMENT_TONE[card.status]}
        />
      }
      onPress={() => router.push({ pathname: '/clubs/tournament/[id]', params: { id: card.id } })}
      last={last}
    />
  );
}

/** القدرة في دائرة: أخضر للعالي وذهبي للمتوسط ورمادي للبادي. */
export function SkillBadge({
  value,
  size = 46,
}: {
  readonly value: number;
  readonly size?: number;
}) {
  const [back, ink] =
    value >= 70
      ? [colors.mintCircle, colors.greenDarker]
      : value >= 45
        ? ['#FAEFD9', '#7A4E08']
        : ['#ECF0EE', colors.inkSoft];
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: back,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Txt
        w="bold"
        style={{ color: ink, fontSize: size * 0.37, lineHeight: size * 0.5 }}
        maxFontSizeMultiplier={1.2}
      >
        {Math.round(value)}
      </Txt>
    </View>
  );
}

/** اللاعب أو عضو الطاقم في قائمة، بقدرته ومركزه وحالته. */
export function ClubPersonRow({
  person,
  side,
  note,
  starter = false,
  onPress,
  last = false,
}: {
  readonly person: ClubPersonDto;
  readonly side?: string;
  readonly note?: string;
  readonly starter?: boolean;
  readonly onPress?: () => void;
  readonly last?: boolean;
}) {
  const now = useServerNow();
  const hurt = person.outUntil !== null && !isPast(person.outUntil, now);
  return (
    <Item
      testID={`person-${person.id}`}
      leading={
        person.player === null ? (
          <SkillBadge value={person.skill} />
        ) : (
          <Face player={person.player} size={46} />
        )
      }
      title={person.name}
      subtitle={[
        person.positionName ?? person.roleName,
        t.clubs.age(person.age),
        ...(person.player === null ? [] : [`${t.clubs.skill} ${person.skill}`]),
      ].join('، ')}
      value={side}
      note={note}
      onPress={onPress}
      last={last}
    >
      {starter || hurt || person.player !== null ? (
        <Tags>
          {starter ? <Tag text={t.clubs.starter} /> : null}
          {person.player === null ? null : <Tag text={t.clubs.real} tone="gold" />}
          {hurt && person.outUntil !== null ? (
            <Tag text={t.clubs.injured(leftUntil(person.outUntil, now))} tone="red" />
          ) : null}
        </Tags>
      ) : null}
    </Item>
  );
}

/** أرقام اللاعب الأساسية، نفسها في السوق والتشكيلة والمسيرة. */
export const personStats = (person: ClubPersonDto) => [
  { label: t.clubs.skill, value: String(person.skill) },
  {
    label: t.clubs.potentialLabel,
    value: t.clubs.potential(person.potential[0], person.potential[1]),
  },
  { label: t.clubs.fitness, value: `${person.fitness}%` },
  { label: t.clubs.morale, value: `${person.morale}%` },
];

/** مدة العقد من مدد ثابتة يقبلها السوق. */
export function DaysPicker({
  value,
  onChange,
}: {
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  return (
    <Segments
      label={t.clubs.days}
      value={String(value)}
      onChange={(next) => onChange(Number(next))}
      options={CONTRACT_DAYS.map((item) => ({ value: String(item), label: days(item) }))}
    />
  );
}

const styles = StyleSheet.create({
  score: { flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center' },
  match: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 10,
  },
  matchHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  side: { flex: 1, alignItems: 'center', gap: 4 },
  middle: { minWidth: 72, flexShrink: 1, alignItems: 'center' },
  grow: { flex: 1 },
});
