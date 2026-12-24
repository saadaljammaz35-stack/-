import { Redirect } from 'expo-router';
import { useRead } from '../../../lib/queries.ts';
import { Load } from '../../../ui/Load.tsx';

/** «متجري»: يفتح أول منشأة لها فرع، ومن ما عنده يبدأ من «منشآتي». */
export default function MyStore() {
  const query = useRead('companies', {});
  return (
    <Load query={query}>
      {({ companies }) => {
        const mine = companies.find(({ branches }) => branches > 0);
        return mine === undefined ? (
          <Redirect href="/company" />
        ) : (
          <Redirect
            href={{ pathname: '/company/[id]', params: { id: mine.id, tab: 'branches' } }}
          />
        );
      }}
    </Load>
  );
}
