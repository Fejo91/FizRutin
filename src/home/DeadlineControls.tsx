import React, { useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Switch, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';

type IconName = React.ComponentProps<typeof Icon>['name'];
export const color = {
  background:'#07111f', card:'#101f32', raised:'#1c2f47', border:'#28394e',
  text:'#f4f7fb', muted:'#a7bacd', mint:'#5eead4', blue:'#7dd3fc',
  red:'#fb7185', urgent:'#ff9870', orange:'#fdb365', warning:'#fbd56a', green:'#4ade80',
};
const regular = 'SpaceGrotesk_400Regular';
const strong = 'SpaceGrotesk_600SemiBold';

type ButtonProps = {
  label: string;
  action: () => void;
  icon?: IconName;
  primary?: boolean;
  danger?: boolean;
  active?: boolean;
  description?: string;
};
export function Button({label, action, icon, primary, danger, active, description}: ButtonProps) {
  const tint = primary ? color.background : danger ? color.red : active ? color.mint : color.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ?? label}
      accessibilityState={active === undefined ? undefined : {selected:active}}
      onPress={action}
      style={({pressed})=>[s.button, active && s.active, primary && s.primary, pressed && s.pressed]}>
      {icon && <Icon name={icon} color={tint} size={18}/>}
      <Text style={[s.buttonText, {color:tint}]}>{label}</Text>
    </Pressable>
  );
}

export function Toggle({label, enabled, change}: {label:string; enabled:boolean; change:(value:boolean)=>void}) {
  return <View style={s.toggle}>
    <Text style={[s.label,s.flex]}>{label}</Text>
    <Switch accessibilityLabel={label} value={enabled} onValueChange={change}
      trackColor={{true:'#185c60', false:color.border}} thumbColor={enabled ? color.mint : color.muted}/>
  </View>;
}

type FieldProps = {
  label:string;
  value?:string;
  change:(v:string)=>void;
  placeholder?:string;
  type?:'date'|'number'|'time'|'note';
};
export function Field({label,value,change,placeholder,type}:FieldProps) {
  const date = type === 'date';
  const time = type === 'time';
  const multiline = type === 'note';
  function onChange(raw:string) {
    if (!date && !time) return change(raw);
    const digits = raw.replace(/\D/g,'');
    const formatted = date ? [digits.slice(0,4),digits.slice(4,6),digits.slice(6,8)]
      : [digits.slice(0,2),digits.slice(2,4)];
    change(formatted.filter(Boolean).join(date ? '-' : ':'));
  }
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput
      accessibilityLabel={label} value={value ?? ''} style={[s.input,multiline && s.multiline]}
      placeholder={placeholder ?? (date ? 'ÉÉÉÉ-HH-NN' : time ? '09:00' : '')}
      onChangeText={onChange} placeholderTextColor={color.muted}
      keyboardType={date || time || type === 'number' ? 'number-pad' : 'default'}
      multiline={multiline} maxLength={multiline ? 2000 : 160}/>
  </View>;
}

type Choice = {id:string;title:string};
export function Selector({label,options,selected,change,empty}:{
  label:string; options:Choice[]; selected?:string; change:(key:string)=>void; empty?:string;
}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const filtered = open ? options.filter(entry=>
    entry.title.toLocaleLowerCase('hu-HU').includes(query.toLocaleLowerCase('hu-HU').trim())
  ) : [];
  function pick(key:string) {
    change(key);
    setOpen(false);
    setQuery('');
  }
  const current = options.find(o=>o.id===selected)?.title;
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <Button label={current ?? empty ?? 'Válassz kategóriát'} icon={open ? 'chevron-up' : 'chevron-down'}
      action={()=>setOpen(!open)} active={open}/>
    {open && <View style={s.group}>
      {options.length > 10 &&
        <TextInput style={s.input} accessibilityLabel={label + ' keresése'} value={query} onChangeText={setQuery}
          placeholder="Keresés…" placeholderTextColor={color.muted}/>}
      <View style={s.row}>
        {empty && <Button label={empty} action={()=>pick('')} active={!selected}/>}
        {filtered.slice(0,24).map(o=>
          <Button key={o.id} label={o.title} active={o.id===selected} action={()=>pick(o.id)}/>)}
      </View>
      {filtered.length>24 && <Text style={s.meta}>A többi találathoz pontosítsd a keresést.</Text>}
      {!filtered.length && <Text style={s.meta}>Nincs találat.</Text>}
    </View>}
  </View>;
}

export function Sheet({title,close,children,error,save,saveLabel,danger}:{
  title:string; close:()=>void; children:React.ReactNode; error?:string;
  save?:()=>void; saveLabel?:string; danger?:boolean;
}) {
  return <Modal visible animationType="slide" onRequestClose={close}>
    <SafeAreaView style={s.panel}>
      <KeyboardAvoidingView style={s.center} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.bar}>
          <Text style={[s.heading,s.flex]}>{title}</Text>
          <Pressable style={s.close} accessibilityLabel="Bezárás" accessibilityRole="button" onPress={close}>
            <Icon name="close" size={23} color={color.text}/>
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={s.sheetBody}>
          {children}
        </ScrollView>
        {(save || error) && <View style={s.footer}>
          {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
          {save && <View style={s.between}>
            <Button label="Mégse" action={close}/>
            <Button label={saveLabel ?? 'Mentés'} icon={danger ? 'trash-can-outline' : 'check'}
              primary={!danger} danger={danger} action={save}/>
          </View>}
        </View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

export const s = StyleSheet.create({
  flex:{flex:1,minWidth:0},
  panel:{flex:1, backgroundColor:color.background},
  center:{flex:1, alignSelf:'center', width:'100%', maxWidth:670},
  row:{flexDirection:'row', flexWrap:'wrap', alignItems:'center', gap:7},
  between:{flexDirection:'row', flexWrap:'wrap', alignItems:'center', justifyContent:'space-between', gap:8},
  group:{gap:10},
  button:{minHeight:42, borderRadius:13, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:6,
    maxWidth:'100%', paddingHorizontal:12, paddingVertical:9, borderWidth:1, borderColor:color.border, backgroundColor:color.raised},
  buttonText:{fontFamily:strong, fontSize:13, lineHeight:18, flexShrink:1},
  primary:{backgroundColor:color.mint, borderColor:color.mint},
  active:{backgroundColor:'#113a40', borderColor:'#256461'},
  pressed:{opacity:0.66},
  label:{fontFamily:strong, fontSize:14, lineHeight:20, color:color.text},
  meta:{fontFamily:regular, fontSize:13, lineHeight:19, color:color.muted},
  heading:{fontFamily:strong, fontSize:20, lineHeight:26, color:color.text},
  input:{backgroundColor:color.card, borderRadius:13, borderWidth:1, borderColor:color.border, color:color.text,
    fontSize:16, fontFamily:regular, minHeight:48, paddingVertical:11, paddingHorizontal:14},
  multiline:{minHeight:94, textAlignVertical:'top'},
  field:{gap:6},
  toggle:{flexDirection:'row', alignItems:'center', gap:8, minHeight:42, justifyContent:'space-between'},
  bar:{flexDirection:'row', alignItems:'center', gap:10, paddingHorizontal:16, paddingTop:10, paddingBottom:8},
  close:{height:44, width:44, alignItems:'center', justifyContent:'center', borderRadius:16, backgroundColor:color.raised},
  footer:{padding:16, gap:10, borderTopColor:color.border, borderTopWidth:1},
  error:{fontFamily:strong, color:color.red, fontSize:14, lineHeight:20},
  sheetBody:{paddingHorizontal:16, paddingTop:6, paddingBottom:52, gap:15},
  card:{padding:14, gap:11, backgroundColor:color.card, borderColor:color.border, borderWidth:1, borderRadius:18},
  divider:{borderTopColor:color.border, borderTopWidth:1, paddingTop:12, gap:9},
});
