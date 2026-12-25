import { colors, space } from '@sumu/ui';
import type { Href } from 'expo-router';
import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../lib/store.ts';
import { connection } from '../lib/connection.ts';
import { useThemePaper, useWallpaper } from '../lib/looks.ts';
import { useBack } from '../lib/nav.ts';
import { t } from '../strings/index.ts';
import { wallpaperArt } from '../theme/art.ts';
import { IconButton } from './IconButton.tsx';
import { useKeyboardTop } from './keyboard.ts';
import { MAX_WIDTH, useLayout } from './layout.ts';
import { Notice } from './Notice.tsx';
import { Txt } from './Txt.tsx';

export interface ScreenProps {
  readonly title?: string;
  /** زر الرجوع أعلى اليمين. false للشاشات الجذرية. */
  readonly back?: boolean | (() => void);
  readonly fallback?: Href;
  /** زر الجهة المقابلة للرجوع. */
  readonly action?: ReactNode;
  readonly header?: ReactNode;
  /** شريط ثابت أسفل الشاشة، ويبقى فوق لوحة المفاتيح. */
  readonly footer?: ReactNode;
  readonly nav?: ReactNode;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  readonly scroll?: boolean;
  readonly showOffline?: boolean;
  readonly background?: string;
  /** الشاشة الرئيسية: خلفية الجوال اللي اختارها اللاعب، ثابتة خلف التمرير. */
  readonly wallpaper?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
  /** المحتوى كبر: المحادثة تنزل لآخر رسالة. */
  readonly onGrow?: () => void;
  readonly children: ReactNode;
  readonly testID?: string;
}

/** هيكل موحّد: منطقة آمنة، عنوان في المنتصف، محتوى قابل للتمرير، وإجراء ثابت بالأسفل. */
export function Screen({
  title,
  back = true,
  fallback,
  action,
  header,
  footer,
  nav,
  onRefresh,
  refreshing = false,
  scroll = true,
  showOffline = true,
  background: ground = colors.paper,
  wallpaper = false,
  style,
  scrollRef,
  onGrow,
  children,
  testID,
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const { margin } = useLayout();
  const paper = useThemePaper();
  const chosen = useWallpaper();
  const plain = ground === colors.paper || ground === colors.bankPaper;
  const background = plain && paper !== null ? paper : ground;
  const goBack = useBack(fallback);
  const online = useStore(connection, (state) => state.online);
  // لوحة المفاتيح تغطي شريط النظام، فما نترك له مساحة وهي مفتوحة.
  const typing = useKeyboardTop() !== null;
  const bottom = nav || typing ? 0 : insets.bottom;
  const notice =
    online || !showOffline ? null : (
      <View style={{ paddingHorizontal: margin, paddingBottom: space.sm }}>
        <Notice tone="warning" icon="offline" text={t.common.offline} />
      </View>
    );
  const body = (
    <View style={[styles.column, { paddingHorizontal: margin }, !scroll && styles.fill, style]}>
      {children}
    </View>
  );

  return (
    <View
      testID={testID}
      style={[styles.fill, { backgroundColor: background, paddingTop: insets.top }]}
    >
      {wallpaper && chosen !== null ? (
        <Image
          testID="wallpaper"
          source={wallpaperArt[chosen].light}
          resizeMode="cover"
          style={styles.wallpaper}
          accessible={false}
          aria-hidden
          fadeDuration={0}
        />
      ) : null}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
      >
        {header ??
          (title === undefined && back === false ? null : (
            <View style={[styles.column, styles.header, { paddingHorizontal: margin - 9 }]}>
              <View style={styles.side}>
                {back === false ? null : (
                  <IconButton
                    icon="back"
                    label={t.common.back}
                    onPress={typeof back === 'function' ? back : goBack}
                    testID="back"
                  />
                )}
              </View>
              <Txt
                v="title"
                w="bold"
                c="inkStrong"
                center
                numberOfLines={2}
                accessibilityRole="header"
                style={styles.title}
              >
                {title}
              </Txt>
              <View style={[styles.side, styles.end]}>{action}</View>
            </View>
          ))}
        {notice}
        {scroll ? (
          <ScrollView
            ref={scrollRef}
            // المتصفح: التمرير بالأسهم يشتغل حتى في شاشة ما فيها أزرار.
            tabIndex={Platform.OS === 'web' ? 0 : undefined}
            style={[styles.fill, Platform.OS === 'web' && styles.quiet]}
            contentContainerStyle={{ paddingBottom: (footer || nav ? 0 : bottom) + space.xl }}
            onContentSizeChange={onGrow}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
            refreshControl={
              onRefresh === undefined || Platform.OS === 'web' ? undefined : (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={colors.green}
                  colors={[colors.green]}
                />
              )
            }
          >
            {body}
          </ScrollView>
        ) : (
          body
        )}
        {footer === undefined || footer === null ? null : (
          <View
            style={[
              styles.column,
              styles.footer,
              { paddingHorizontal: margin - 8, paddingBottom: Math.max(bottom, space.md) + 4 },
            ]}
          >
            {footer}
          </View>
        )}
      </KeyboardAvoidingView>
      {nav}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  quiet: { outlineWidth: 0 },
  wallpaper: { position: 'absolute', top: 0, bottom: 0, width: '100%', height: '100%' },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingVertical: 6 },
  side: { width: 48 },
  end: { alignItems: 'flex-end' },
  title: { flex: 1 },
  footer: { paddingTop: space.md, gap: space.sm },
});
