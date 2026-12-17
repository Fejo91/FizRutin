import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { Ledger } from './ledger';
import { id } from './types';
import { Button, colors, Field, Fold, Form, Pick, qty, s, Toggle } from './StockControls';
import { groupColors, groupIcons, saveGroup, type EquipmentGroup } from './groups';
import type { ApplyGroup } from './groupActions';

export function GroupEditor({original,data,apply,close}:{
  original?:EquipmentGroup; data:Ledger; apply:ApplyGroup; close:()=>void;
}) {
  const [draft,set]=useState<EquipmentGroup>(()=>original ?? {
    id:id(),name:'',icon:'package-variant-closed',color:'mint',favorite:false,members:[],
  });
  const patch=(changes:Partial<EquipmentGroup>)=>set(old=>({...old,...changes}));
  const {stock,garage}=data.home;
  const items=new Map(stock.items.map(i=>[i.id,i]));
  const selected=new Set(draft.members.map(m=>m.itemId));
  const options=stock.items.filter(i=>!i.archived && !selected.has(i.id)).map(i=>({
    value:i.id,label:[i.title,i.brand,qty(i.quantity,i.unit)].filter(Boolean).join(' · '),
  }));
  const topics=(garage?.vehicles ?? []).filter(t=>!t.archived || t.id===draft.topicId)
    .map(t=>({value:t.id,label:t.name+(t.archived?' · archivált':'')}));
  const plans=(garage?.plans ?? []).filter(p=>p.vehicleId===draft.topicId);
  return <Form title={original?'Csoport szerkesztése':'Új eszközcsoport'} close={close}
    submit={()=>apply(data,saveGroup(data,draft,original))}>
    <Field label="Csoport neve" placeholder="Pl. Fogszabályzó és ápolás" maxLength={100}
      value={draft.name} set={name=>patch({name})}/>
    <Toggle label="Kedvenc" hint="Kitűzés az Otthon tetejére" value={draft.favorite} set={favorite=>patch({favorite})}/>
    <View style={s.wrap}>
      {(Object.keys(groupIcons) as EquipmentGroup['icon'][]).map(icon=>
        <Button key={icon} icon={icon} label={groupIcons[icon]} iconOnly
          tone={draft.icon===icon?'primary':'normal'} onPress={()=>patch({icon})}/>)}
    </View>
    <Fold label={'Szín és megjegyzés · '+groupColors[draft.color]}>
      <View style={s.wrap}>
        {(Object.keys(groupColors) as EquipmentGroup['color'][]).map(color=>
          <View key={color} style={{borderBottomColor:colors[color],borderBottomWidth:3}}>
            <Button label={groupColors[color]} icon={color===draft.color?'check':undefined} onPress={()=>patch({color})}/>
          </View>)}
      </View>
      <Field label="Megjegyzés" multiline maxLength={2000} value={draft.note??''} set={note=>patch({note})}/>
    </Fold>
    <View style={s.divider}>
      <Text style={s.name}>Kapcsolatok</Text>
      {topics.length ? <Pick label="Naplótéma" options={topics} value={draft.topicId} empty="Naplózás nélkül"
        set={topicId=>{
          if (topicId!==(draft.topicId??'')) patch({topicId:topicId||undefined,members:draft.members.map(({itemId})=>({itemId}))});
        }}/> : <Text style={s.note}>Ha a cseréket is vezetnéd, előbb hozz létre egy témát a Naplóban. Később is összekapcsolhatod.</Text>}
      {draft.topicId && <Text style={s.note}>A bontás bekerül a naplóba. Ha tervet is választasz, a csere teljesíti azt. Témaváltáskor válaszd ki újra a terveket.</Text>}
      <Text style={s.label}>Leltári tételek · {selected.size}</Text>
      {options.length ? <Pick key={selected.size} label="Tétel hozzáadása" options={options}
        set={itemId=>patch({members:[{itemId},...draft.members]})}/>
      : <Text style={s.note}>{selected.size?'Nincs több választható tétel.':'A leltárban még nincs aktív tétel. A csoportot üresen is elmentheted.'}</Text>}
      {draft.members.map(m=>{
        const item=items.get(m.itemId)!;
        const choices=plans.filter(p=>!p.archived || p.id===m.planId)
          .map(p=>({value:p.id,label:p.title+(p.archived?' · archivált':'')}));
        return <View style={s.inset} key={m.itemId}>
          <View style={s.row}>
            <View style={s.flex}><Text style={s.label}>{item.title}</Text>
              <Text style={s.meta}>{item.archived?'Archiválva':qty(item.quantity,item.unit)}</Text>
            </View>
            <Button icon="close" iconOnly label={'Kivétel a csoportból: '+item.title}
              onPress={()=>patch({members:draft.members.filter(row=>row!==m)})}/>
          </View>
          {item.kind==='consumable' && !!draft.topicId && (choices.length ?
            <Pick label="Csere terve" value={m.planId} options={choices} empty="Csak bejegyzés"
              set={planId=>patch({members:draft.members.map(row=>row===m?{...row,planId:planId||undefined}:row)})}/>
            : <Text style={s.meta}>A témához még nincs választható terv.</Text>)}
        </View>;
      })}
    </View>
  </Form>;
}
