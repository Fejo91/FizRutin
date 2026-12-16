import React, { useRef, useState } from 'react';
import {
  FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Text, TextInput, TextInputProps, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';

type SymbolName = React.ComponentProps<typeof Icon>['name'];
export type Option = { value: string; label: string };
export const optionsOf = (names: readonly string[]): Option[] => names.map(value => ({ value, label: value }));
export const plain = (s?: string) =>
  (s || '').toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const number = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 3 });
export const qty = (n: number, unit: string) => number.format(n) + ' ' + unit;
export const inputNumber = (n?: number) => n === undefined ? '' : String(n).replace('.', ',');
export const errorText = (err: unknown) =>
  err instanceof Error ? err.message : 'Nem sikerült menteni a módosítást. Próbáld újra.';

const regular = 'SpaceGrotesk_400Regular';
const medium = 'SpaceGrotesk_500Medium';
const bold = 'SpaceGrotesk_600SemiBold';
export const colors = {
  background: '#07111f', surface: '#0f1d2e', elevated: '#17283e', line: '#27394d',
  text: '#f4f7fb', soft: '#bdc9d8', muted: '#94a9c2', mint: '#5eead4', blue: '#7dd3fc',
  warn: '#fbbf24', red: '#fb7185', ink: '#05201c',
};

export const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 105, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  stack: { gap: 10 },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetInner: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.line },
  body: { padding: 16, gap: 16, paddingBottom: 44 },
  list: { padding: 14, gap: 10, paddingBottom: 36 },
  foot: { paddingHorizontal: 16, paddingVertical: 10, gap: 8, borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 20, lineHeight: 26, fontFamily: bold },
  name: { color: colors.text, fontSize: 17, lineHeight: 22, fontFamily: bold },
  label: { color: colors.text, fontFamily: medium, fontSize: 14, lineHeight: 19 },
  value: { color: colors.text, fontFamily: bold, fontSize: 21, lineHeight: 28, fontVariant: ['tabular-nums'] },
  note: { color: colors.soft, fontFamily: regular, fontSize: 13, lineHeight: 19 },
  meta: { color: colors.muted, fontFamily: medium, fontSize: 12, lineHeight: 17 },
  card: { padding: 14, backgroundColor: colors.surface, borderRadius: 19, borderWidth: 1, borderColor: colors.line, gap: 10 },
  inset: { padding: 12, backgroundColor: colors.elevated, borderRadius: 13, gap: 8 },
  badge: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 10, maxWidth: '100%' },
  badgeLabel: { fontFamily: bold, fontSize: 12, lineHeight: 16, flexShrink: 1 },
  divider: { borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, gap: 10 },
  empty: { gap: 9, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 26 },
  button: { minHeight: 44, maxWidth: '100%', borderRadius: 13, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 7 },
  buttonLabel: { fontFamily: bold, fontSize: 13, lineHeight: 18, flexShrink: 1, textAlign: 'center' },
  field: { gap: 6 },
  input: { fontFamily: medium, color: colors.text, backgroundColor: colors.surface, fontSize: 16, minWidth: 0, paddingHorizontal: 12, paddingVertical: 11, minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 13 },
  pickRow: { minHeight: 46, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 12, flexDirection: 'row', gap: 9, alignItems: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  active: { backgroundColor: '#113538', borderColor: '#2a7775' },
  error: { borderWidth: 1, borderColor: '#884656', borderRadius: 12, backgroundColor: '#311f2b', padding: 10 },
});

export function Button({ label, icon, onPress, tone = 'normal', disabled, a11y, grow, iconOnly }: {
  label: string; icon?: SymbolName; onPress: () => void; disabled?: boolean;
  tone?: 'primary' | 'normal' | 'danger' | 'accent'; a11y?: string; grow?: boolean; iconOnly?: boolean;
}) {
  const [ink, bg, border] = {
    primary: [colors.ink, colors.mint, colors.mint],
    normal: [colors.soft, colors.elevated, colors.line],
    danger: [colors.red, '#301e2b', '#553245'],
    accent: [colors.mint, '#103339', '#255658'],
  }[tone];
  return <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, grow && s.grow,
      { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.4 : pressed ? 0.65 : 1 }]}>
    {icon && <Icon name={icon} size={iconOnly ? 21 : 18} color={ink} />}
    {!iconOnly && <Text style={[s.buttonLabel, { color: ink }]}>{label}</Text>}
  </Pressable>;
}

export function Badge({ label, icon, color = colors.blue }: {
  label: string; icon: SymbolName; color?: string;
}) {
  return <View style={[s.badge, { backgroundColor: color + '15' }]}>
    <Icon name={icon} color={color} size={16} />
    <Text style={[s.badgeLabel, { color }]}>{label}</Text>
  </View>;
}

export function Field({ label, value, set, date, ...props }: TextInputProps & {
  label: string; value: string; set: (value: string) => void; date?: boolean;
}) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value}
      placeholderTextColor={colors.muted} maxLength={date ? 10 : 240} selectionColor={colors.mint}
      style={[s.input, props.multiline && { minHeight: 82, textAlignVertical: 'top' }]}
      {...(date ? { keyboardType: 'number-pad', placeholder: 'ÉÉÉÉ-HH-NN' } as const : {})}
      {...props} onChangeText={v => {
        if (!date) return set(v);
        const digits = v.replace(/\D/g, '').slice(0, 8);
        set([digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join('-'));
      }} />
  </View>;
}

export function Search({ value, set, placeholder }: { value: string; set: (value: string) => void; placeholder: string }) {
  return <View style={[s.input, s.row, { paddingVertical: 0 }]}>
    <Icon name="magnify" size={20} color={colors.muted} />
    <TextInput accessibilityLabel={placeholder} placeholder={placeholder} value={value} onChangeText={set}
      style={[s.flex, { minHeight: 46, color: colors.text, fontFamily: medium, fontSize: 15 }]}
      autoCorrect={false} placeholderTextColor={colors.muted} returnKeyType="search" />
    {value !== '' && <Pressable onPress={() => set('')} accessibilityRole="button" accessibilityLabel="Keresés törlése" hitSlop={10}>
      <Icon name="close-circle" size={20} color={colors.soft} />
    </Pressable>}
  </View>;
}

export function Toggle({ label, value, set, hint }: { label: string; value: boolean; set: (value: boolean) => void; hint?: string }) {
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label}
    onPress={() => set(!value)} style={[s.row, { minHeight: 46 }]}>
    <View style={s.flex}>
      <Text style={s.label}>{label}</Text>
      {hint && <Text style={s.meta}>{hint}</Text>}
    </View>
    <Icon name={value ? 'toggle-switch' : 'toggle-switch-off-outline'} color={value ? colors.mint : colors.muted} size={38} />
  </Pressable>;
}

export function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, set] = useState(false);
  return <View style={s.stack}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
      onPress={() => set(!open)} style={s.pickRow}>
      <Text style={[s.flex, s.label, { color: colors.blue }]}>{label}</Text>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={22} color={colors.blue} />
    </Pressable>
    {open && children}
  </View>;
}

function Sheet({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  return <Modal animationType="slide" visible onRequestClose={close} statusBarTranslucent>
    <SafeAreaView style={s.sheet}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        style={s.sheetInner}>
        <View style={s.sheetHead}>
          <Text style={[s.title, s.flex]} accessibilityRole="header">{title}</Text>
          <Button icon="close" iconOnly label="Bezárás" onPress={close} />
        </View>
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

type FormProps = {
  title: string; save?: string; danger?: boolean; close: () => void;
  submit: () => boolean; children: React.ReactNode;
};
export function Form({ title, save = 'Mentés', danger, close, submit, children }: FormProps) {
  const [error, setError] = useState('');
  const saving = useRef(false);
  const commit = () => {
    if (saving.current) return;
    saving.current = true;
    Keyboard.dismiss();
    try {
      if (!submit()) throw new Error('A módosítást nem sikerült menteni.');
      close();
    } catch (e) {
      saving.current = false;
      setError(errorText(e));
    }
  };
  return <Sheet title={title} close={close}>
    <ScrollView style={s.flex} keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
      {children}
    </ScrollView>
    <View style={s.foot}>
      {!!error && <View style={s.error}><Text accessibilityLiveRegion="polite" style={[s.note, { color: '#ffc0cb' }]}>{error}</Text></View>}
      <View style={s.wrap}>
        <Button label="Mégse" onPress={close} grow />
        <Button label={save} onPress={commit} tone={danger ? 'danger' : 'primary'} grow />
      </View>
    </View>
  </Sheet>;
}

export function Pick({ label, value, set, options, empty, create }: {
  label: string; value?: string; set: (value: string) => void; options: Option[]; empty?: string;
  create?: { label: string; onPress: () => void };
}) {
  const [open, show] = useState(false);
  const [query, search] = useState('');
  const all = empty ? [{ value: '', label: empty }, ...options] : options;
  const selected = all.find(o => o.value === (value ?? ''))?.label ?? 'Válassz';
  const close = () => { show(false); search(''); };
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <View style={s.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={label + ', ' + selected}
        style={[s.pickRow, { flexShrink: 1, flexGrow: 1, minWidth: 0 }]}
        onPress={() => { Keyboard.dismiss(); show(true); }}>
        <Text style={[s.flex, s.label, { color: value ? colors.text : colors.muted }]}>{selected}</Text>
        <Icon name="chevron-down" size={21} color={colors.blue} />
      </Pressable>
      {create && <Button icon="plus" iconOnly label={create.label} onPress={create.onPress} />}
    </View>
    {open && <Sheet title={label} close={close}>
      {all.length > 8 && <View style={{ padding: 14, paddingBottom: 0 }}>
        <Search value={query} set={search} placeholder="Keresés" />
      </View>}
      <FlatList keyboardShouldPersistTaps="handled" contentContainerStyle={s.list}
        data={query ? all.filter(o => plain(o.label).includes(plain(query))) : all}
        keyExtractor={o => o.value}
        ListEmptyComponent={<Text style={s.note}>Nincs találat.</Text>}
        renderItem={({ item }) => {
          const active = item.value === (value ?? '');
          return <Pressable accessibilityRole="radio" accessibilityState={{ checked: active }}
            onPress={() => { set(item.value); close(); }} style={[s.pickRow, active && s.active]}>
            <Text style={[s.label, s.flex]}>{item.label}</Text>
            {active && <Icon name="check-bold" size={18} color={colors.mint} />}
          </Pressable>;
        }} />
    </Sheet>}
  </View>;
}
