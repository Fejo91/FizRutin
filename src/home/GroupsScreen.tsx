import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import type { Ledger } from './ledger';
import type { HomeRoute } from './HomeScreen';
import { groupIndex, groupSummary, removeGroup, saveGroup, type EquipmentGroup } from './groups';
import { openReserve, undoReserve, type ApplyGroup, type GroupUndo } from './groupActions';
import { GroupEditor } from './GroupEditor';
import { Badge, Button, colors as c, errorText, Field, Form, inputNumber, plain, qty, s, Search } from './StockControls';
import { itemBadge, requestBadge } from './StockBadges';
import { locationPath, parseQuantity, remaining, type InventoryItem } from './stock';
import type { EditorProps } from './StockItemEditor';
import { RequestEditor } from './StockRequestEditor';
import { kmText, type ServiceDue } from '../garage/model';

type Summary = ReturnType<typeof groupSummary>;
type Product=Summary['members'][number];
type Props={
  data:Ledger; today:string; focusId?:string; open:(page:HomeRoute)=>void; back:()=>void;
  apply:ApplyGroup; applyStock:EditorProps['apply'];
};
type Editor={kind:'edit'; group?:EquipmentGroup} | {kind:'delete'; group:EquipmentGroup}
  | {kind:'request'; item:InventoryItem} | {kind:'consume'; product:Product};
const linkColor=(g:EquipmentGroup)=>c[g.color];

function timing(d:ServiceDue) {
  return [d.dueDate,d.dueKm!==undefined ? kmText(d.dueKm):undefined].filter(Boolean).join(' vagy ') || 'Még nincs kiindulópont';
}

export function FavoriteGroups({groups,open}:{groups?:EquipmentGroup[];open:Props['open']}) {
  const favorites=groups?.filter(g=>g.favorite);
  if (!favorites?.length) return null;
  return <View style={s.stack}>
    <Text style={s.meta}>KEDVENC CSOPORTOK</Text>
    {favorites.map(g=><Pressable accessibilityRole="button" key={g.id} style={[s.card,s.row]}
      onPress={()=>open({page:'groups',focusId:g.id})}>
      <Icon name={g.icon} color={linkColor(g)} size={23}/>
      <Text style={[s.label,s.flex]}>{g.name}</Text>
      <Icon name="chevron-right" color={c.muted} size={20}/>
    </Pressable>)}
  </View>;
}

function GroupCard({group,summary,open,toggle}:{
  group:EquipmentGroup;summary:Summary;open:()=>void;toggle:()=>void;
}) {
  const {members,empty,low,deferred,ordered,needed,deadlines}=summary;
  return <View style={[s.card,{borderLeftColor:linkColor(group),borderLeftWidth:3}]}>
    <View style={s.row}>
      <Pressable style={[s.flex,s.row]} onPress={open} accessibilityRole="button">
        <Icon name={group.icon} size={26} color={linkColor(group)}/>
        <View style={s.flex}>
          <Text style={s.name}>{group.name}</Text>
          <Text style={s.meta}>{members.length} leltári tétel</Text>
        </View>
      </Pressable>
      <Button label={(group.favorite?'Kivétel a kedvencekből: ':'Kedvencekhez: ')+group.name} iconOnly
        icon={group.favorite?'star':'star-outline'} tone={group.favorite?'accent':'normal'} onPress={toggle}/>
    </View>
    {!!members.length && <View style={s.wrap}>
      {!!empty && <Badge label={empty+' elfogyott'} color={c.red} icon="package-variant"/>}
      {!!low && <Badge label={low+' minimumon vagy alatta'} color={c.warn} icon="alert-circle-outline"/>}
      {!!deferred && <Badge label={deferred+' elhalasztva'} color={c.muted} icon="clock-outline"/>}
      {!!needed && <Badge label={needed+' beszerzendő'} color={c.warn} icon="cart-plus"/>}
      {!!ordered && <Badge label={ordered+' úton'} icon="truck-outline"/>}
      {!empty && !low && !deferred && !needed && !ordered && <Text style={s.meta}>Nincs nyitott beszerzés vagy hiány.</Text>}
    </View>}
    {!!deadlines.length && <Text style={s.note}>{deadlines[0].plan.title} · {timing(deadlines[0])}</Text>}
    <Button label="Csoport megnyitása" tone="accent" icon="arrow-right" onPress={open}/>
  </View>;
}

function Consume({product,group,data,apply,close,success}:{
  product:Product; group:EquipmentGroup; data:Ledger; apply:ApplyGroup; close:()=>void; success:(a:GroupUndo)=>void;
}) {
  const {item,plan}=product;
  const [amount,setAmount]=useState(inputNumber(Math.min(item.quantity,1)));
  const [km,setKm]=useState('');
  const kilometer=!!plan && (plan.firstKm!==undefined || !!plan.everyKm);
  const title=plan?'Csere':'Bontás';
  return <Form title={title} save={title+' rögzítése'} close={close} submit={()=>{
    const distance=km.trim().replace(/\s/g,'');
    if (kilometer && !/^\d{1,8}$/.test(distance)) throw new Error('Add meg a jelenlegi kilométeróra-állást.');
    const result=openReserve(data,{groupId:group.id,itemId:item.id,amount:parseQuantity(amount,item.unit),
      km:kilometer ? Number(distance) : undefined});
    if (!apply(data,result.after)) return false;
    success(result);
    return true;
  }}>
    <Text style={s.name}>{item.title}</Text>
    <Text style={s.note}>Készleten: {qty(item.quantity,item.unit)} · A felhasználás nem új kiadás.</Text>
    <Field label={'Felhasznált mennyiség ('+item.unit+')'} keyboardType="decimal-pad" value={amount} set={setAmount}/>
    {plan && <Text style={s.label}>Ezt a tervet teljesíted ma: {plan.title}</Text>}
    {kilometer && <Field label="Mai óraállás (km)" keyboardType="number-pad" value={km} set={setKm}/>}
    <Text style={s.note}>A készlet csökken{group.topicId?', a naplóba új bejegyzés kerül':''}. A beállított minimum elérésekor az app ellenőrzi az utánpótlást.</Text>
  </Form>;
}

export default function GroupsScreen({data,today,focusId,open,back,apply,applyStock}:Props) {
  const {groups,stock,garage}=data.home;
  const {width,fontScale}=useWindowDimensions();
  const stacked=width/fontScale<345;
  const [query,search]=useState('');
  const [editor,show]=useState<Editor>();
  const [error,setError]=useState('');
  const [undo,setUndo]=useState<GroupUndo>();
  const lock=useRef(false);
  const index=useMemo(()=>groupIndex(stock,garage,today),[stock.items,stock.requests,garage,today]);
  const group=groups?.find(g=>g.id===focusId);
  const details=useMemo(()=>group && groupSummary(group,index),[group,index]);
  const visible=useMemo(()=>{
    const text=plain(query);
    return groups?.filter(g=>!text || plain(g.name+' '+(g.note??'')).includes(text) ||
      g.members.some(m=>plain(index.items.get(m.itemId)?.title).includes(text)))
      .sort((a,b)=>Number(b.favorite)-Number(a.favorite) || a.name.localeCompare(b.name,'hu')) ?? [];
  },[groups,query,index]);
  useEffect(()=>{
    if (undo && undo.after!==data) setUndo(undefined);
  },[data,undo]);
  const guarded=(action:()=>void)=>{
    setError('');
    try { action(); } catch(e) { setError(errorText(e)); }
  };
  const success=(result:GroupUndo)=>{
    setError(''); setUndo(result);
  };
  const openAction=(row:Product)=>{
    if (!group || lock.current) return;
    if (row.plan?.firstKm!==undefined || row.plan?.everyKm || row.item.quantity<1) {
      show({kind:'consume',product:row}); return;
    }
    guarded(()=>{
      const result=openReserve(data,{groupId:group.id,itemId:row.item.id,amount:1});
      if (apply(data,result.after)) {
        lock.current=true;
        setTimeout(()=>{lock.current=false;},700);
        success(result);
      }
    });
  };
  const close=()=>show(undefined);
  const feedback=error ? <View style={[s.foot,s.error]}>
    <Text accessibilityLiveRegion="polite" style={s.note}>{error}</Text>
    <Button label="Rendben" onPress={()=>setError('')}/>
  </View> : undo && data===undo.after ? <View style={s.foot}>
    <Text style={s.note} accessibilityLiveRegion="polite" numberOfLines={2}>
      Maradt {qty(undo.after.home.stock.movements[0].quantity,undo.after.home.stock.movements[0].unit)} · {undo.after.home.stock.movements[0].note}
    </Text>
    <View style={s.wrap}>
      <Button grow label="Visszavonás" icon="undo" tone="accent" onPress={()=>guarded(()=>{
        if (apply(data,undoReserve(data,undo))) setUndo(undefined);
      })}/>
      <Button icon="close" iconOnly label="Visszavonás bezárása" onPress={()=>setUndo(undefined)}/>
    </View>
  </View> : null;

  const listHeader=<View style={s.stack}>
    <Button label="Új eszközcsoport" icon="plus" tone="primary" onPress={()=>show({kind:'edit'})}/>
    {!!groups?.length && <Search placeholder="Csoport vagy termék keresése" value={query} set={search}/>}
    {!stock.items.length && <Button label="Tétel felvétele a leltárban" icon="package-variant-closed" onPress={()=>open({page:'items'})}/>}
  </View>;
  const detailHeader=group && details && <View style={s.stack}>
    <View style={s.card}>
      <View style={s.row}>
        <Icon name={group.icon} color={linkColor(group)} size={27}/>
        <Text style={[s.flex,s.name]}>{group.name}</Text>
        <Button label="Csoport szerkesztése" icon="pencil-outline" iconOnly onPress={()=>show({kind:'edit',group})}/>
      </View>
      {!!group.note && <Text style={s.note}>{group.note}</Text>}
      {details.topic && <Button icon="notebook-outline" label={details.topic.name+(details.topic.archived?' · archivált':'')}
        onPress={()=>open({page:'journal',focusId:group.topicId})}/>}
      {details.deadlines.map(d=><Pressable accessibilityRole="button" key={d.plan.id} style={s.pickRow}
        onPress={()=>open({page:'journal',focusId:d.plan.id})}>
        <Icon name="calendar-clock-outline" size={20} color={d.status==='due'?c.red:d.status==='soon'?c.warn:c.mint}/>
        <View style={s.flex}>
          <Text style={s.label}>{d.plan.title}</Text>
          <Text style={s.meta}>{d.status==='due'?'Esedékes · ':d.status==='soon'?'Hamarosan · ':''}{timing(d)}</Text>
        </View>
        <Icon name="chevron-right" size={20} color={c.muted}/>
      </Pressable>)}
    </View>
    <Text style={s.label}>Közös leltári tételek · {details.members.length}</Text>
  </View>;

  function productCard(row:Product) {
    const {item,pending,plan}=row;
    const path=locationPath(stock.locations,item.locationId);
    const closed=plan && !index.due.has(plan.id);
    return <View style={s.card}>
      <View style={s.wrap}>
        <Badge {...itemBadge(item)}/>
        <Text style={s.meta}>{item.category}</Text>
      </View>
      <Text style={s.name}>{item.title}</Text>
      {!!path && <Text style={s.meta}>{path}</Text>}
      <View style={s.wrap}>
        <Text style={s.value}>{qty(item.quantity,item.unit)}</Text>
        {item.monitor && <Text style={s.meta}>Min. {qty(item.minimum,item.unit)} · Cél {qty(item.target,item.unit)}</Text>}
      </View>
      {pending.map(req=>{
        const badge=requestBadge(req,today);
        const partial=req.received>0 && (req.ordered||req.listed);
        return <Pressable key={req.id} style={s.pickRow} accessibilityRole="button"
          onPress={()=>open({page:'requests',focusId:req.id})}>
          <Icon name={badge.icon} size={19} color={badge.color}/>
          <Text style={[s.flex,s.label,{color:badge.color}]}>
            {badge.label}{partial?(req.ordered?' · úton':' · listán'):''} · {qty(remaining(req),req.unit)}
          </Text>
          <Icon name="chevron-right" size={18} color={c.muted}/>
        </Pressable>;
      })}
      {!item.archived && item.kind==='consumable' && <>
        {plan && <Text style={s.meta}>{plan.title}{closed?' · lezárt vagy archivált':''}</Text>}
        {closed || details?.topic?.archived ?
          <Button label="Naplókapcsolat módosítása" onPress={()=>show({kind:'edit',group})}/> :
          <Button label={item.quantity<1 && item.quantity>0 ? 'Mennyiség megadása' :
              (plan?'Csere':'Bontás')+' · −1 '+item.unit}
            tone="primary" icon={plan?'swap-horizontal':'package-variant'}
            disabled={!item.quantity} a11y={(plan?'Csere: ':'Bontás: ')+item.title} onPress={()=>openAction(row)}/>}
      </>}
      <View style={stacked?s.stack:s.wrap}>
        {!item.archived && !pending.length && <Button grow={!stacked} label="Beszerzés" icon="cart-plus"
          tone="accent" onPress={()=>show({kind:'request',item})}/>}
        <Button grow={!stacked} label="Leltár" icon="cube-outline" onPress={()=>open({page:'items',focusId:item.id})}/>
      </View>
    </View>;
  }

  return <>
    {group && details ? <FlatList contentContainerStyle={s.list} data={details.members} keyExtractor={r=>r.item.id}
      ListHeaderComponent={detailHeader} keyboardShouldPersistTaps="handled"
      renderItem={({item})=>productCard(item)}
      ListEmptyComponent={<Text style={s.note}>A csoport még üres. A szerkesztésnél rendelj hozzá leltári tételeket.</Text>}
      ListFooterComponent={<View style={s.stack}>
        <Button label="Tételek és kapcsolatok" icon="pencil-outline" onPress={()=>show({kind:'edit',group})}/>
        <Button label="Csoport törlése" tone="danger" icon="delete-outline" onPress={()=>show({kind:'delete',group})}/>
      </View>}/>
      : <FlatList contentContainerStyle={s.list} data={visible} keyExtractor={g=>g.id} ListHeaderComponent={listHeader}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        renderItem={({item:g})=><GroupCard group={g} summary={groupSummary(g,index)}
          toggle={()=>guarded(()=>apply(data,saveGroup(data,{...g,favorite:!g.favorite},g)))}
          open={()=>open({page:'groups',focusId:g.id})}/>}
        ListEmptyComponent={<Text style={s.note}>{query?'Nincs találat.':
          'Például: Fogszabályzó és ápolás, Autó vagy Kert. Egy termék több csoportban is szerepelhet, a készlet közös marad.'}</Text>}/>}
    {feedback}
    {editor?.kind==='edit' && <GroupEditor data={data} original={editor.group} apply={apply} close={close}/>}
    {editor?.kind==='request' && <RequestEditor initial={editor.item} stock={stock} apply={applyStock}
      itemOptions={[...index.items.values()].filter(i=>!i.archived).map(i=>({value:i.id,label:i.title}))} close={close}/>}
    {editor?.kind==='consume' && group && <Consume product={editor.product} group={group} data={data}
      apply={apply} success={success} close={close}/>}
    {editor?.kind==='delete' && <Form title="Csoport törlése?" save="Törlés" danger close={close}
      submit={()=>{
        if (!apply(data,removeGroup(data,editor.group))) return false;
        back();
        return true;
      }}>
      <Text style={s.name}>{editor.group.name}</Text>
      <Text style={s.note}>Csak a csoport szűnik meg. A leltári tételek, mozgások, igények, naplók és előzmények megmaradnak.</Text>
    </Form>}
  </>;
}
