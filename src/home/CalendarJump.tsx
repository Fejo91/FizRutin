import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, color, Field, Sheet, s } from './DeadlineControls';

export default function CalendarJump({year,months,today,select,close}: {
  year:number; months: string[]; today:Date; select:(year:number,month:number)=>void; close:()=>void;
}) {
  const [input,setInput] = useState(String(year));
  const value = Number(input);
  const valid = value >= 1900 && value <= 9999 && Number.isInteger(value);
  return <Sheet title="Ugrás a naptárban" close={close}>
    <Field label="Év" value={input} change={v=>setInput(v.replace(/\D/g,'').slice(0,4))} type="number" />
    <View style={s.row}>
      <Button label="Előző év" icon="chevron-left" action={()=>setInput(String(Math.max(1900,(valid?value:year)-1)))}/>
      <Button label="Következő év" action={()=>setInput(String(Math.min(9999,(valid?value:year)+1)))}/>
    </View>
    <Button label="Aktuális hónap" primary action={()=>select(today.getFullYear(),today.getMonth())}/>
    {valid ? <View style={s.row}>{months.map((label,i)=>
      <View key={i} style={{flexGrow:1,flexBasis:'45%'}}><Button label={label} action={()=>select(value,i)}/></View>)}</View>
    : <Text style={{color:color.warning}}>Adj meg egy évet 1900 és 9999 között.</Text>}
  </Sheet>;
}
