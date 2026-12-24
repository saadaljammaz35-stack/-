import type { RouteOutput } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH, CompanyRow } from '../../../features/company.tsx';
import { CompanyLogo } from '../../../features/pictures.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money, percent } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** «منشآتي»: كل شركة أملك فيها أو أعمل بصلاحية، ودعوات الشراكة اللي تنتظر توقيعي. */
export default function Companies() {
  const router = useRouter();
  const query = useRead('companies', {});
  const found = () => router.push('/company/new');
  return (
    <Screen
      testID="companies"
      title={t.company.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        query.data === undefined ? null : (
          <Button testID="found-company" label={t.company.found} onPress={found} />
        )
      }
    >
      <Load query={query}>
        {({ companies, invites }) => (
          <View style={styles.body}>
            {invites.length === 0 ? null : (
              <Section title={t.company.invites}>
                {invites.map((invite) => (
                  <Invite key={invite.company.id} invite={invite} />
                ))}
              </Section>
            )}
            {companies.length === 0 && invites.length === 0 ? (
              <Empty icon="briefcase" title={t.company.empty} body={t.company.emptyBody} />
            ) : null}
            {companies.map((company) => (
              <CompanyRow
                key={company.id}
                company={company}
                onPress={() =>
                  router.push({ pathname: '/company/[id]', params: { id: company.id } })
                }
              />
            ))}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Invite({ invite }: { readonly invite: RouteOutput<'companies'>['invites'][number] }) {
  const act = useAct();
  const now = useServerNow();
  const { company } = invite;
  const answer = (accept: boolean) =>
    act.run(
      `invite:${company.id}:${accept}`,
      (options) => api('answerInvite', { params: { id: company.id }, body: { accept } }, options),
      { touch: COMPANY_TOUCH, done: accept ? t.company.signed : t.company.declined },
    );
  return (
    <Item
      boxed
      testID="company-invite"
      leading={<CompanyLogo logo={company.logo} colour={company.colour} />}
      title={company.name}
      subtitle={`${t.company.inviteBy(invite.founder)}، ${company.sectorName}`}
      note={
        invite.expiresAt === null ? undefined : t.market.endsIn(leftUntil(invite.expiresAt, now))
      }
    >
      <View style={styles.terms}>
        <Item
          icon="briefcase"
          tone="gold"
          title={t.company.inviteTerms(
            percent(invite.sharePpm, 2),
            money(invite.contributionMinor, company.currency),
          )}
          subtitle={`${t.company.reviewCapital} ${money(invite.capitalMinor, company.currency)}`}
          last
        />
        <Button
          testID="sign-invite"
          label={t.company.sign}
          busy={act.busy?.endsWith('true') === true}
          disabled={act.busy !== null}
          onPress={() => void answer(true)}
        />
        <Button
          kind="quiet"
          testID="decline-invite"
          label={t.company.decline}
          disabled={act.busy !== null}
          onPress={() => void answer(false)}
        />
      </View>
    </Item>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  terms: { gap: 8, paddingTop: 6 },
});
