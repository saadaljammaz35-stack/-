import { Platform } from 'react-native';

/**
 * اللعبة من اليمين دائماً. الجوال يفهمها من `direction` في النمط، والمتصفح يحتاج السمة
 * صراحةً حتى تعني «البداية» يمين الشاشة. لا نستعمل يمين ويسار مطلقين في الأنماط، لأن
 * الجوال يعكسهما في الوضع العربي والمتصفح لا يعكسهما.
 */
export const rightToLeft: object | null = Platform.OS === 'web' ? { dir: 'rtl' } : null;
