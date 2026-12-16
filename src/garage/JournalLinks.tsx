import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { colors, s } from '../home/StockControls';
import type { JournalRow } from './overview';

type Props = {open:(id?:string)=>void; rows:JournalRow[]};
export function JournalLinks({rows,open,limit}: Props & {limit?:number}) {
  if (!rows.length) return null;
  return <View style={[s.stack,{marginBottom:8}]}>
    {limit && <Text style={s.label}>Napló · {rows.length} közelgő vagy esedékes</Text>}
    {rows.slice(0,limit).map(row=>{
      const tint=row.past ? colors.mint : row.status==='due' ? colors.red : row.status==='soon' ? colors.warn : colors.blue;
      return <Pressable key={(row.past?'history:':'plan:')+row.id} accessibilityRole="button"
        onPress={()=>open(row.id)} style={[s.row,{padding:12,borderWidth:1,borderRadius:16,borderColor:colors.line,backgroundColor:colors.surface}]}>
        <Icon name={row.past?'notebook-check-outline':'calendar-clock-outline'} size={21} color={tint}/>
        <View style={s.flex}>
          <Text style={[s.note,{color:tint}]}>{row.past?'Naplóbejegyzés':row.status==='due'?'Esedékes':row.status==='soon'?'Hamarosan':'Tervezett'}</Text>
          <Text style={s.label}>{row.title}</Text>
          <Text style={s.note}>{row.detail}</Text>
        </View>
        <Icon name="chevron-right" size={19} color={colors.muted}/>
      </Pressable>;
    })}
    {limit && rows.length>limit && <Pressable accessibilityRole="button" onPress={()=>open()} style={{padding:12}}>
      <Text style={[s.label,{color:colors.mint}]}>Összes terv megnyitása ›</Text>
    </Pressable>}
  </View>;
}
