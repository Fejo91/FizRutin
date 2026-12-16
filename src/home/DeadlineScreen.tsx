import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { money, plain } from './types';
import type { DeadlineAlertStatus } from './alerts';
import type { Expense } from './types';
import {
  daysLeft, deadlineLabel, matchesDeadline, newDeadline, removeDeadline, saveDeadline,
} from './deadlines';
import type { Deadline, DeadlineBook, DeadlineState, Renewal } from './deadlines';
import { Button, color, Selector, Sheet, s } from './DeadlineControls';
import { CategoryEditor, DeadlineEditor, errorText, RenewalEditor } from './DeadlineEditors';

type Props = {
  statuses: ReadonlyMap<string,DeadlineAlertStatus>;
  calendar: (date:string,id:string)=>void;
  filter?:string;
  focusId?:string;
  state:DeadlineState;
  expenses:Expense[];
  today:string;
  items:{id:string;title:string}[];
  apply:(change:(book:DeadlineBook)=>DeadlineBook)=>boolean;
};
type Form =
  | {kind:'new'|'edit'|'delete'; record:Deadline}
  | {kind:'renew'; record:Deadline; renewal?:Renewal}
  | {kind:'categories'};
const filters = [
  ['active','Aktív'],['overdue','Lejárt'],['soon','90 napon belül'],['week','0–7 nap'],
  ['month','8–30 nap'],['quarter','31–90 nap'],['later','90 nap felett'],['archived','Archivált'],
];

function indicator(left:number) {
  if (left < 0) return {tint:color.red,icon:'alert-octagon-outline'} as const;
  if (left <= 7) return {tint:color.urgent,icon:'alert-outline'} as const;
  if (left <= 30) return {tint:color.orange,icon:'clock-alert-outline'} as const;
  if (left <= 90) return {tint:color.warning,icon:'calendar-clock'} as const;
  return {tint:color.green,icon:'calendar-check-outline'} as const;
}

const DeadlineCard = React.memo(function DeadlineCard({d,today,category,asset,expanded,toggle,edit,archive,status,calendar}:{
  status?: DeadlineAlertStatus; calendar: Props['calendar'];
  d:Deadline; today:string; category?:string; asset?:string; expanded:boolean;
  toggle:(id:string)=>void; edit:(form:Form)=>void; archive:(record:Deadline)=>void;
}) {
  const left=daysLeft(d.due,today);
  const {tint,icon}=indicator(left);
  const linked = [asset,d.related].filter(Boolean).join(' · ');
  const archivedWithItem = d.link && !asset;
  return <View style={[s.card,expanded && local.selected]}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}}
      accessibilityLabel={d.title+', '+deadlineLabel(left)+', részletek'}
      style={s.group} onPress={()=>toggle(d.id)}>
      <View style={local.line}>
        <View style={[local.icon,{backgroundColor:tint+'16'}]}>
          <Icon name={icon} color={tint} size={23}/>
        </View>
        <View style={s.flex}>
          <Text style={s.meta}>{category}{d.archived?' · Archivált':''}</Text>
          <Text style={local.title}>{d.title}</Text>
        </View>
        <Icon name={expanded?'chevron-up':'chevron-down'} size={21} color={color.muted}/>
      </View>
      <View style={s.between}>
        <Text style={[s.label,{color:tint}]}>{deadlineLabel(left)}</Text>
        <Text style={s.label}>{d.due}</Text>
      </View>
      {!!linked && <Text style={s.meta} numberOfLines={expanded?undefined:1}>{linked}</Text>}
    </Pressable>
    {!d.archived && <View style={s.between}>
      <Button label="Megújítva" icon="autorenew" description={'Megújítva · '+d.title}
        action={()=>edit({kind:'renew',record:d})}/>
      <Button label="Szerkesztés" icon="pencil-outline" description={'Szerkesztés · '+d.title}
        action={()=>edit({kind:'edit',record:d})}/>
    </View>}
    {expanded && <View style={s.divider}>
      {d.start && <Text style={s.meta}>Érvényesség kezdete · {d.start}</Text>}
      {d.place && <Text style={s.meta}>Ügyintézés · {d.place}</Text>}
      {d.estimate!==undefined && <Text style={s.meta}>Várható költség · {money(d.estimate)}</Text>}
      {d.note && <Text style={s.label}>{d.note}</Text>}
      <View style={local.line}>
        <Icon name={d.enabled && !d.archived?'bell-outline':'bell-off-outline'} color={color.blue} size={18}/>
        <Text style={[s.meta,s.flex]}>
          {d.archived ? 'Archiválva, az értesítések szünetelnek.' : d.enabled
            ? [d.discreet?'Diszkrét jelzés':'Jelzés',d.time,
              d.offsets.filter(n=>n>0).join(', ').replace(/(.+)/,'$1 nappal előtte'),
              d.offsets.includes(0)?'a lejárat napján':''].filter(Boolean).join(' · ')
            : 'Értesítések kikapcsolva'}
        </Text>
      </View>
      {!d.archived && d.enabled && <>
        <Text style={s.meta}>{status?.next ? 'Következő ütemezett értesítés · '+status.next : 'Nincs igazolt jövőbeli értesítés.'}</Text>
        {!!status?.error && <Text style={[s.meta,{color:color.warning}]}>{status.error}</Text>}
      </>}
      {!d.archived && <Button label="Ugrás a naptárban" icon="calendar-outline" action={()=>calendar(d.due,d.id)}/>}
      {archivedWithItem && <Text style={s.meta}>A visszaállításhoz először aktiváld a tárgyat a leltárban.</Text>}
      <View style={s.row}>
        {d.archived && <Button label="Szerkesztés" icon="pencil-outline" action={()=>edit({kind:'edit',record:d})}/>}
        {!archivedWithItem && <Button label={d.archived?'Visszaállítás':'Archiválás'}
          icon={d.archived?'archive-arrow-up-outline':'archive-outline'} action={()=>archive(d)}/>}
        <Button label="Törlés" icon="trash-can-outline" danger action={()=>edit({kind:'delete',record:d})}/>
      </View>
      {d.history.length>0 && <Text style={s.label}>Megújítások ({d.history.length})</Text>}
      {d.history.slice().reverse().map(r=><View key={r.id} style={s.divider}>
        <Text style={[s.label,{color:color.mint}]}>{r.renewedOn}</Text>
        <Text style={s.meta}>Korábban · {r.previousStart ? r.previousStart+' – ' : ''}{r.previousDue}</Text>
        <Text style={s.meta}>Megújítva · {r.start} – {r.due}</Text>
        {r.cost!==undefined && <Text style={s.label}>
          {money(r.cost)} · {r.booked?'A költések között is szerepel':'Csak az előzményben'}
        </Text>}
        {r.note && <Text style={s.meta}>{r.note}</Text>}
        <Button label="Megújítás javítása" icon="pencil-outline" action={()=>edit({kind:'renew',record:d,renewal:r})}/>
      </View>)}
    </View>}
  </View>;
});

export default function DeadlineScreen({filter,focusId,state,today,items,apply,statuses,calendar}:Props) {
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState(()=>focusId && state.deadlines.find(d=>d.id===focusId)?.archived
    ? 'archived' : filter ?? 'active');
  const [category,setCategory]=useState('');
  const [advanced,setAdvanced]=useState(false);
  const [reverse,setReverse]=useState(false);
  const [expanded,setExpanded]=useState(focusId);
  const [focus,setFocus]=useState(focusId);
  const [form,setForm]=useState<Form>();
  const [error,setError]=useState('');
  const [feedback,setFeedback]=useState('');
  const toggle=useCallback((key:string)=>setExpanded(current=>current===key ? undefined : key),[]);
  const edit=useCallback((values:Form)=>{setForm(values);setError('');setFeedback('');},[]);
  const close=()=>{setForm(undefined);setError('');};
  const categories=useMemo(()=>new Map(state.categories.map(c=>[c.id,c.title])),[state.categories]);
  const assets=useMemo(()=>new Map(items.map(item=>[item.id,item.title])),[items]);
  const shown=useMemo(()=>{
    const needle=plain(query);
    return state.deadlines.filter(d=>{
      if (focus) return d.id===focus;
      if (!matchesDeadline(d,status,today) || (category && d.categoryId!==category)) return false;
      if (!needle) return true;
      return plain([d.title,d.note,d.place,d.related,d.itemId && assets.get(d.itemId),categories.get(d.categoryId)]
        .join(' ')).includes(needle);
    }).sort((a,b)=>(reverse?-1:1)*a.due.localeCompare(b.due) || a.title.localeCompare(b.title,'hu'));
  },[state.deadlines,query,status,today,category,reverse,assets,categories,focus]);
  const archive=useCallback((record:Deadline)=>{
    try {
      if (apply(book=>({...book,state:saveDeadline(book.state,{...record,archived:!record.archived,archivedByItem:undefined})}))) {
        setFeedback(record.archived?'A határidő visszakerült az aktívak közé.':'A határidő az archívumba került.');
        setExpanded(undefined);
        setFocus(undefined);
      }
    } catch(e) {setFeedback(errorText(e));}
  },[apply]);
  function remove(d:Deadline) {
    try {
      if (apply(book=>removeDeadline(book,d.id))) {
        setFocus(undefined);setExpanded(undefined);close();
        setFeedback('Határidő törölve.');
      }
    } catch(e){setError(errorText(e));}
  }
  const renderCard = useCallback(({item}:{item:Deadline})=><DeadlineCard
    d={item} today={today} category={categories.get(item.categoryId)} asset={item.itemId ? assets.get(item.itemId) : undefined}
    status={statuses.get(item.id)} calendar={calendar}
    expanded={expanded===item.id} edit={edit} archive={archive} toggle={toggle}/>,
    [today,categories,assets,expanded,edit,archive,toggle,statuses,calendar]);
  function reset() {
    setStatus('active');setQuery('');setCategory('');setAdvanced(false);setFocus(undefined);setFeedback('');
  }
  const save:Props['apply']=change=>{
    if (!apply(change)) return false;
    if (form && form.kind!=='categories') {
      if (form.kind==='new') reset();
      setFeedback(form.kind==='renew'?'Megújítás mentve.':'Határidő mentve.');
    }
    return true;
  };
  return <View style={s.center}>
    <FlatList
      data={shown} keyExtractor={d=>d.id} renderItem={renderCard}
      initialNumToRender={8} windowSize={7}
      contentContainerStyle={local.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      ListHeaderComponent={<View style={s.group}>
        {focus ? <Button label="Összes határidő" icon="format-list-bulleted" action={reset}/> : <>
          <View style={s.between}>
            <Button primary label="Új határidő" icon="plus" action={()=>edit({kind:'new',record:newDeadline()})}/>
            <Button label="Kategóriák" icon="tag-outline" action={()=>edit({kind:'categories'})}/>
          </View>
          <View style={local.line}>
            <TextInput value={query} onChangeText={setQuery} placeholder="Határidő keresése…"
              placeholderTextColor={color.muted} accessibilityLabel="Határidő keresése" style={[s.input,s.flex]}/>
            <Button icon="tune-variant" label="Szűrők" active={advanced || !!category || reverse} action={()=>setAdvanced(!advanced)}/>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={local.filters}>
            {filters.map(([key,title])=><Button key={key} active={key===status} label={title} action={()=>setStatus(key)}/>)}
          </ScrollView>
          {advanced && <View style={s.card}>
            <Selector label="Kategória" options={state.categories} selected={category} empty="Minden kategória" change={setCategory}/>
            <Button label={reverse?'Legtávolabbi lejárat elöl':'Legközelebbi lejárat elöl'}
              icon={reverse?'sort-descending':'sort-ascending'} action={()=>setReverse(!reverse)}/>
          </View>}
          <Text style={s.meta}>{shown.length} határidő{category?' · '+categories.get(category):''}</Text>
        </>}
        {!!feedback && <Text accessibilityLiveRegion="polite" style={s.meta}>{feedback}</Text>}
      </View>}
      ListEmptyComponent={<View style={s.card}>
        <Icon name="calendar-blank-outline" size={27} color={color.mint}/>
        <Text style={s.label}>{focus?'A kiválasztott határidő már nem elérhető.':
          state.deadlines.length ? 'Nincs ilyen határidő.' : 'Még nincs határidőd.'}</Text>
        {!state.deadlines.length && !focus
          ? <Text style={s.meta}>Az első tételhez elég egy megnevezés és egy dátum.</Text>
          : <Button label="Aktív határidők" action={reset}/>}
      </View>}/>
    {form?.kind==='categories' &&
      <CategoryEditor apply={apply} close={close} categories={state.categories}
        onRemoved={key=>{if(key===category)setCategory('');}}/>}
    {(form?.kind==='new'||form?.kind==='edit') &&
      <DeadlineEditor record={form.record} editing={form.kind==='edit'} items={items} categories={state.categories}
        today={today} apply={save} close={close}/>}
    {form?.kind==='renew' &&
      <RenewalEditor record={form.record} renewal={form.renewal} today={today} apply={save} close={close}/>}
    {form?.kind==='delete' &&
      <Sheet title="Határidő törlése" close={close} save={()=>remove(form.record)} saveLabel="Törlés" danger error={error}>
        <Text style={s.heading}>{form.record.title}</Text>
        <Text style={s.label}>A határidő, a figyelmeztetések és a megújítási előzmények végleg törlődnek.</Text>
        {form.record.link && <Text style={s.meta}>A dátum a kapcsolt tárgy adatlapjáról is eltűnik.</Text>}
        <Text style={s.meta}>A rögzített költések önálló tételként megmaradnak. Ha később még szükséged lehet az előzményekre, válaszd az archiválást.</Text>
      </Sheet>}
  </View>;
}

const local = StyleSheet.create({
  content: {paddingHorizontal:16,paddingTop:6,paddingBottom:54,gap:12},
  filters:{gap:8},
  selected:{borderColor:'#2b7c7c'},
  line:{flexDirection:'row',alignItems:'center',gap:10},
  icon:{width:42,height:42,borderRadius:14,alignItems:'center',justifyContent:'center'},
  title:{fontFamily:'SpaceGrotesk_600SemiBold',fontSize:17,lineHeight:22,color:color.text},
});
