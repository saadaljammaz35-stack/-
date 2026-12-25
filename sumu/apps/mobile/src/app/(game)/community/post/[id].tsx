import { space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { PostCard } from '../../../../features/posts.tsx';
import { api } from '../../../../lib/api.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** منشور واحد وردوده، والمنشور اللي يرد عليه لو كان رد. */
export default function PostScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useInfiniteQuery({
    queryKey: ['post', id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api(
        'post',
        { params: { id }, query: pageParam === undefined ? {} : { cursor: pageParam } },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const live = query.data?.pages[0]?.post.status === 'live';
  return (
    <Screen
      testID="post"
      title={t.community.post}
      fallback="/community"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
      footer={
        live ? (
          <Button
            testID="write-reply"
            icon="chat"
            label={t.community.writeReply}
            onPress={() => router.push({ pathname: '/community/new', params: { replyTo: id } })}
          />
        ) : undefined
      }
    >
      <Load query={query}>
        {({ pages }) => {
          const first = pages[0];
          if (first === undefined) return null;
          const replies = pages.flatMap((page) => page.replies);
          return (
            <View style={styles.body}>
              {first.parent === null ? null : <PostCard post={first.parent} />}
              <PostCard post={first.post} large />
              <Section title={t.community.repliesTitle}>
                {replies.length === 0 ? (
                  <Txt c="inkSoft">{t.community.noReplies}</Txt>
                ) : (
                  <View style={styles.list}>
                    {replies.map((reply) => (
                      <PostCard key={reply.id} post={{ ...reply, replyTo: null }} />
                    ))}
                  </View>
                )}
                {query.hasNextPage ? (
                  <Button
                    kind="secondary"
                    label={t.common.more}
                    busy={query.isFetchingNextPage}
                    onPress={() => void query.fetchNextPage()}
                  />
                ) : null}
              </Section>
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  list: { gap: 14 },
});
