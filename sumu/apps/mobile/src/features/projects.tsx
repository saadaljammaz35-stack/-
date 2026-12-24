import type { ProjectDto } from '@sumu/contracts';
import { useServerNow } from '../lib/clock.ts';
import { money } from '../lib/format.ts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { Item } from '../ui/Item.tsx';
import { Progress } from '../ui/Progress.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { PropertyPicture } from './pictures.tsx';

export const BUILD_TOUCH = ['balance', 'property', 'company'] as const;

export const PROJECT_TONE: Readonly<Record<ProjectDto['status'], TagTone>> = {
  permit: 'gray',
  plan: 'gold',
  bids: 'gold',
  contract: 'gold',
  building: 'mint',
  payment: 'red',
  done: 'mint',
  cancelled: 'gray',
};

export function ProjectItem({
  project,
  onPress,
}: {
  readonly project: ProjectDto;
  readonly onPress: () => void;
}) {
  const now = useServerNow();
  const live = project.closedAt === null;
  return (
    <Item
      boxed
      testID={`project-${project.reference}`}
      leading={
        <PropertyPicture
          type={project.kind}
          cityId={project.cityId}
          width={58}
          height={58}
          round={14}
        />
      }
      title={project.title}
      subtitle={[
        project.cityName,
        project.districtName,
        ...(project.companyName === null ? [] : [project.companyName]),
      ].join('، ')}
      minor={project.paidMinor}
      currency={project.currency}
      note={t.build.paidSoFar}
      onPress={onPress}
    >
      <Tags>
        <Tag text={t.build.status[project.status]} tone={PROJECT_TONE[project.status]} />
        {live && project.dueAt !== null ? (
          <Tag text={t.build.left(leftUntil(project.dueAt, now))} tone="gray" icon="clock" />
        ) : null}
      </Tags>
      {project.priceMinor === null || !live ? null : (
        <Progress
          value={project.progressPpm / 1_000_000}
          label={`${t.build.stages} ${money(project.priceMinor, project.currency)}`}
          height={6}
        />
      )}
    </Item>
  );
}
