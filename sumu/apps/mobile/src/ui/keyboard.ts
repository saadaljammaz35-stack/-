import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** أعلى لوحة المفاتيح بإحداثيات الشاشة، أو null وهي مقفلة. */
export function useKeyboardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const ios = Platform.OS === 'ios';
    const shown = Keyboard.addListener(
      ios ? 'keyboardWillShow' : 'keyboardDidShow',
      ({ endCoordinates }) => setTop(endCoordinates.screenY),
    );
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setTop(null),
    );
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return top;
}
