import Feather from '@expo/vector-icons/Feather';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, space } from '@/theme/tokens';

import { Text } from '../Text';

export function CheckRow({ checked, onChange, children, testID }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; testID?: string }) {
  return (
    <Pressable onPress={() => onChange(!checked)} accessibilityRole="checkbox" accessibilityState={{ checked }} style={styles.row} testID={testID}>
      <View style={[styles.box, checked && styles.on]}>{checked ? <Feather name="check" size={14} color={colors.inverse} /> : null}</View>
      <Text variant="bodySmall" style={{ flex: 1 }}>
        {children}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.stoneDeep, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  on: { backgroundColor: colors.accent, borderColor: colors.accent },
});
