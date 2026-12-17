import React, { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { Button, color, Selector, s } from '../home/DeadlineControls';
import { money } from '../home/types';
import { JournalEditor, subject, type JournalForm, type Saved } from './JournalEditors';
import { historyIndex, journalIndex, rowId, type Filter, type Row, type Tab, type ViewState } from './search';
import { kmText, type Garage, type ServiceDue, type ServiceEntry, type ServicePlan, type Vehicle } from './model';

type Status = {next?:string;error?:string};
type Props = {
  garage:Garage; today:string; focusId?:string;
  backRef?:React.RefObject<(() => boolean)|undefined>;
  apply:(change:(g:Garage)=>Garage)=>boolean;
  calendar:(due:string,planId:string)=>void;
  statuses:ReadonlyMap<string,Status>;
};
const tabs:[Tab,string][]=[['plan','Tervek'],['entry','Előzmények'],['topic','Témák']];
const filters:[Filter,string][]=[
  ['all','Aktív'],['attention','Esedékes és közeli'],['completed','Teljesített egyszeri'],['archive','Archivált'],
];
const dueColor={due:color.red,soon:color.warning,ok:color.mint,unknown:color.blue};
const dueName={due:'Esedékes',soon:'Közeleg',ok:'Tervezett',unknown:'Nincs kiindulópont'};
const info=(entry:ServiceEntry)=>[entry.date,entry.km!==undefined && kmText(entry.km)].filter(Boolean).join(' · ');

function DueInfo({due}:{due:ServiceDue}) {
  const {status,dueKm,dueDate,kmLeft,daysLeft}=due;
  const tint=dueColor[status];
  return <View style={[s.group,local.due]}>
    <Text style={[s.label,{color:tint}]}>{dueName[status]}</Text>
    {dueDate && daysLeft!==undefined && <View style={s.between}>
      <Text style={s.label}>{dueDate}</Text>
      <Text style={s.meta}>{daysLeft<0 ? -daysLeft+' napja esedékes' : daysLeft===0?'Ma':daysLeft+' nap múlva'}</Text>
    </View>}
    {dueKm!==undefined && kmLeft!==undefined && <View style={s.between}>
      <Text style={s.label}>{kmText(dueKm)}</Text>
      <Text style={s.meta}>{kmLeft<0 ? kmText(-kmLeft)+' túllépés' : kmLeft===0?'Elérted a határt':kmText(kmLeft)+' van hátra'}</Text>
    </View>}
    {status==='unknown' && <Text style={s.meta}>Add meg az utolsó elvégzést vagy a terv első célját.</Text>}
  </View>;
}

function Notice({due,status}:{due:ServiceDue;status?:Status}) {
  const {plan}=due;
  if (!plan.enabled) return <Text style={s.meta}>Értesítések kikapcsolva.</Text>;
  return <View style={s.group}>
    <Text style={s.label}>{plan.discreet?'Diszkrét értesítés':'Értesítés'}</Text>
    {due.dueKm!==undefined && <Text style={s.meta}>Óraállás frissítésekor · {plan.warnKm?kmText(plan.warnKm)+'-rel előtte':'a cél elérésekor'}</Text>}
    {due.dueDate && <Text style={s.meta}>{plan.warnDays?plan.warnDays+' nappal előtte':'Az esedékesség napján'}
      {' · '}{status?.next?'Ütemezve: '+status.next:'Nincs igazolt jövőbeli értesítés.'}</Text>}
    {!!status?.error && <Text style={[s.meta,{color:color.warning}]}>{status.error}</Text>}
  </View>;
}

function cycle(p:ServicePlan) {
  return [p.everyMonths && p.everyMonths+' havonta',p.everyKm && kmText(p.everyKm)+'-enként'].filter(Boolean).join(' vagy ') || 'Egyszeri';
}

function Title({title,subtitle,expanded,toggle,icon}:{
  title:string;subtitle:string;expanded:boolean;toggle:()=>void;icon:React.ComponentProps<typeof Icon>['name'];
}) {
  return <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{expanded}}
    accessibilityLabel={title+' · '+subtitle+', részletek'} style={local.line}>
    <Icon name={icon} color={color.mint} size={22}/>
    <View style={s.flex}>
      <Text style={s.meta}>{subtitle}</Text>
      <Text style={local.title}>{title}</Text>
    </View>
    <Icon name={expanded?'chevron-up':'chevron-down'} color={color.muted} size={20}/>
  </Pressable>;
}

export default function JournalScreen({garage,today,focusId,apply,calendar,statuses,backRef}:Props) {
  const history=useMemo(()=>historyIndex(garage.entries),[garage.entries]);
  const index=useMemo(()=>journalIndex(garage,today,history),[garage,today,history]);
  const [start]=useState(()=>{
    const p=focusId ? index.plans.get(focusId) : undefined;
    const entry=focusId ? garage.entries.find(e=>e.id===focusId) : undefined;
    const vehicleId=entry?.vehicleId ?? p?.vehicleId;
    const archived=p && (p.archived || index.vehicles.get(p.vehicleId)?.archived);
    return {tab:(entry?'entry':p || index.dues.size?'plan':garage.entries.length?'entry':'topic') as Tab,
      vehicleId,filter:(archived?'archive':p && !index.dues.has(p.id)?'completed':'all') as Filter};
  });
  const [tab,setTab]=useState<Tab>(start.tab);
  const [topic,setTopic]=useState(start.vehicleId ?? '');
  const [planId,setPlanId]=useState('');
  const [query,setQuery]=useState('');
  const [filterOpen,setFilterOpen]=useState(false);
  const [filter,setFilter]=useState<Filter>(start.filter);
  const [expanded,setExpanded]=useState(focusId);
  const [pin,setPin]=useState(focusId);
  const [compact,setCompact]=useState(!!focusId);
  const [form,setForm]=useState<JournalForm>();
  const submitted=useRef<JournalForm|undefined>(undefined);
  const [notice,setNotice]=useState('');
  const list=useRef<FlatList<Row>>(null);
  const current=index.vehicles.get(topic);
  const chosen=current ?? (index.active.length===1 ? index.active[0] : undefined);
  const offset=useRef(0);
  const stack=useRef<ViewState[]>([]);
  const pending=useRef<number|undefined>(undefined);
  const needle=React.useDeferredValue(query);
  const rows=useMemo(()=>index.search({tab,topic,planId,filter,pin,query:needle}),[index,needle,topic,tab,filter,planId,pin]);
  React.useLayoutEffect(()=>{
    if (!backRef) return;
    backRef.current=()=>{
      const saved=stack.current.pop();
      if (!saved) return false;
      setTab(saved.tab);setTopic(saved.topic);setPlanId(saved.planId);setQuery(saved.query);
      setFilter(saved.filter);setFilterOpen(saved.filterOpen);setExpanded(saved.expanded);
      setPin(saved.pin);setCompact(saved.compact);setNotice('');
      pending.current=saved.offset;
      return true;
    };
    return ()=>{backRef.current=undefined;};
  },[backRef]);
  React.useLayoutEffect(()=>{
    const target=pending.current;
    if (target===undefined || query!==needle) return;
    const frame=requestAnimationFrame(()=>{
      list.current?.scrollToOffset({offset:target,animated:false});
      pending.current=undefined;
    });
    return ()=>cancelAnimationFrame(frame);
  },[rows,needle,query]);
  function show(next:Tab,vehicleId='',relatedPlan='',focus?:string,mode:Filter='all') {
    if (next!==tab || compact || vehicleId!==topic || relatedPlan!==planId) {
      stack.current.push({tab,topic,planId,query,filter,filterOpen,expanded,pin,compact,offset:offset.current});
      if (stack.current.length>20) stack.current.shift();
    }
    pending.current=undefined;
    setTab(next);setTopic(vehicleId);setPlanId(relatedPlan);setQuery('');setFilter(mode);
    setFilterOpen(false);
    setExpanded(focus);setPin(focus);setNotice('');setCompact(false);
    list.current?.scrollToOffset({offset:0,animated:false});
  }
  function save(change:(g:Garage)=>Garage,result:Saved) {
    if (!form || submitted.current===form) return false;
    submitted.current=form;
    try {
      if (!apply(change)) { submitted.current=undefined; return false; }
    } catch (e) { submitted.current=undefined; throw e; }
    const {vehicleId,entryId,planId:plan}=result;
    if (form?.kind==='topic' && !form.vehicle) show('topic','','',vehicleId);
    if (form?.kind==='plan') show('plan',vehicleId,'',plan);
    if (form?.kind==='entry') {
      if (form.plan && (form.plan.everyKm || form.plan.everyMonths) && tab==='plan') show('plan',vehicleId,'',plan);
      else show('entry',vehicleId,planId && planId===plan?planId:'',entryId);
    }
    if (form?.kind==='archiveTopic' || form?.kind==='archivePlan' || form?.kind==='delete') {
      setExpanded(undefined);setPin(undefined);setCompact(false);
    }
    setNotice(result.message);setForm(undefined);
    return true;
  }
  function actions(vehicle:Vehicle,mode:Tab='topic') {
    if (vehicle.archived) return null;
    return <View style={s.row}>
      {mode!=='entry' && <Button primary label="Új terv" icon="plus" action={()=>setForm({kind:'plan',vehicle})}/>}
      {mode!=='plan' && <Button primary={mode==='entry'} label="Bejegyzés" icon="notebook-plus-outline"
        action={()=>setForm({kind:'entry',vehicle,plan:planId && !index.plans.get(planId)?.archived ? index.dues.get(planId)?.plan : undefined})}/>}
      {vehicle.kind!=='general' && <Button label="Óraállás" icon="speedometer" description={'Óraállás · '+subject(vehicle)} action={()=>setForm({kind:'reading',vehicle})}/>}
    </View>;
  }
  function render({item}:{item:Row}) {
    const {vehicle:v}=item;
    const key=rowId(item);
    const open=expanded===key;
    const toggle=()=>setExpanded(open?undefined:key);
    const card=[s.card,open && local.open];
    if (item.kind==='topic') {
      return <View style={card}>
        <Title title={subject(v)} subtitle={v.archived?'Archivált':v.kind==='general'?'Általános napló':'Jármű'}
          icon={v.kind==='general'?'notebook-outline':'car-outline'} expanded={open} toggle={toggle}/>
        {v.km!==undefined && <Text style={s.label}>{kmText(v.km)} · {v.asOf}</Text>}
        {!!v.note && <Text style={s.meta} numberOfLines={open?undefined:2}>{v.note}</Text>}
        <View style={s.row}>
          <Button label={v.archived?'Tervek':(index.planCounts.get(v.id)??0)+' terv'} action={()=>show('plan',v.id,'',undefined,v.archived?'archive':'all')}/>
          <Button label={(index.entryCounts.get(v.id)??0)+' bejegyzés'} icon="history" action={()=>show('entry',v.id)}/>
        </View>
        {actions(v)}
        {open && <View style={s.divider}>
          <View style={s.row}>
            <Button label="Szerkesztés" icon="pencil-outline" action={()=>setForm({kind:'topic',vehicle:v})}/>
            <Button label={v.archived?'Visszaállítás':'Archiválás'} icon="archive-outline"
              action={()=>setForm({kind:'archiveTopic',vehicle:v})}/>
          </View>
        </View>}
      </View>;
    }
    if (item.kind==='entry') {
      const e=item.entry;
      const p=e.planId?index.plans.get(e.planId):undefined;
      return <View style={card}>
        <Title title={e.title} subtitle={subject(v)} expanded={open} toggle={toggle} icon="notebook-check-outline"/>
        <Text style={[s.label,{color:color.mint}]}>{info(e)}</Text>
        {!!e.workshop && <Text style={s.meta}>{e.workshop}</Text>}
        {e.cost!==undefined && <Text style={s.label}>{money(e.cost)} · {e.booked?'Könyvelve':'Csak a naplóban'}</Text>}
        {!!e.note && <Text style={s.meta} numberOfLines={open?undefined:2}>{e.note}</Text>}
        {open && <View style={s.divider}>
          {!!p && <Button label={'Terv · '+p.title} icon="calendar-clock-outline"
            action={()=>show('plan',v.id,'',p.id,p.archived||v.archived?'archive':index.dues.has(p.id)?'all':'completed')}/>}
          {v.archived ? <Text style={s.meta}>A módosításhoz állítsd vissza a témát.</Text>
            : <View style={s.row}>
              <Button label="Javítás" icon="pencil-outline" action={()=>setForm({kind:'entry',vehicle:v,entry:e})}/>
              <Button label="Törlés" icon="trash-can-outline" danger action={()=>setForm({kind:'delete',entry:e})}/>
            </View>}
        </View>}
      </View>;
    }
    const {plan:p,due}=item;
    const count=index.historyCounts.get(p.id)??0;
    return <View style={card}>
      <Title title={p.title} subtitle={subject(v)} expanded={open} toggle={toggle} icon="calendar-clock-outline"/>
      <Text style={s.meta}>{cycle(p)}</Text>
      {due?<DueInfo due={due}/>:<Text style={s.label}>{v.archived||p.archived?'Archivált':'Teljesítve'}</Text>}
      {due?.last && <Text style={s.meta}>Utoljára · {info(due.last)}</Text>}
      {!!p.note && <Text style={s.meta} numberOfLines={open?undefined:2}>{p.note}</Text>}
      <View style={s.row}>
        {!!due && <Button label={due.status==='unknown'?'Előzmény felvétele':'Elvégeztem'} icon="check"
          action={()=>setForm({kind:'entry',vehicle:v,plan:p})}/>}
        {due?.dueKm!==undefined && (!chosen || compact) && <Button label="Óraállás" icon="speedometer"
          description={'Óraállás · '+subject(v)} action={()=>setForm({kind:'reading',vehicle:v})}/>}
        {count>0 && <Button label={'Előzmények ('+count+')'} icon="history" action={()=>show('entry',v.id,p.id)}/>}
      </View>
      {open && <View style={s.divider}>
        {due && <Notice due={due} status={statuses.get(p.id)}/>}
        {due?.dueDate && <Button label="Megnyitás a naptárban" icon="calendar-outline" action={()=>calendar(due.dueDate!,p.id)}/>}
        {v.archived ? <Text style={s.meta}>A módosításhoz állítsd vissza a témát.</Text>
          : <View style={s.row}>
            {!p.archived && <Button label="Szerkesztés" icon="pencil-outline" action={()=>setForm({kind:'plan',vehicle:v,plan:p})}/>}
            <Button label={p.archived?'Visszaállítás':'Archiválás'} icon="archive-outline"
              action={()=>setForm({kind:'archivePlan',plan:p})}/>
          </View>}
      </View>}
    </View>;
  }
  const filterName=filter==='all'?'':filter==='booked'?'Csak könyvelt':filters.find(([key])=>key===filter)?.[1];
  const header=compact ? <View style={s.row}>
    <Button label="Tervek" icon="calendar-clock-outline" action={()=>show('plan',topic)}/>
    <Button label="Összes előzmény" icon="history" action={()=>show('entry',topic)}/>
    <Button label="Témák" icon="notebook-outline" action={()=>show('topic')}/>
  </View> : <View style={s.group}>
    <View style={s.row}>
      {tabs.map(([key,title])=><Button key={key} active={key===tab} label={title}
        action={()=>show(key,key==='topic'?'':topic)}/>)}
    </View>
    {tab==='topic'
      ? <View style={s.between}>
        <Button label="Új naplótéma" icon="plus" primary action={()=>setForm({kind:'topic'})}/>
        <Button label="Archivált" active={filter==='archive'} action={()=>setFilter(filter==='archive'?'all':'archive')}/>
      </View> : index.topics.length>0 && <>
        {index.topics.length>1 && <Selector options={index.topics} label="Naplótéma" selected={topic} empty="Minden téma"
          change={key=>show(tab,key,'',undefined,tab==='plan' && index.vehicles.get(key)?.archived?'archive':'all')}/>}
        {chosen && !chosen.archived ? <>
          {chosen.km!==undefined && <Text style={s.meta}>{[index.topics.length===1 && subject(chosen),kmText(chosen.km),chosen.asOf].filter(Boolean).join(' · ')}</Text>}
          {actions(chosen,tab)}
        </> : !chosen && <Text style={s.meta}>Új tervhez vagy bejegyzéshez válassz egy témát, vagy nyisd meg a Témák fület.</Text>}
        {!!planId && <Button label={(index.plans.get(planId)?.title??'Terv')+' · szűrés törlése'} action={()=>show('entry',topic)} icon="close"/>}
        <Pressable onPress={()=>setFilterOpen(v=>!v)} accessibilityRole="button" accessibilityState={{expanded:filterOpen}} style={local.line}>
          <Icon name="filter-variant" size={20} color={color.mint}/>
          <Text style={[s.flex,s.label]}>{[filterName,query.trim()].filter(Boolean).join(' · ') || 'Keresés és szűrés'} · {rows.length}</Text>
          <Icon name={filterOpen?'chevron-up':'chevron-down'} size={20} color={color.muted}/>
        </Pressable>
        {filterOpen && (tab==='plan' ? <View style={s.row}>
          {filters.map(([key,title])=><Button key={key} label={title} active={key===filter}
            action={()=>{setFilter(key);setPin(undefined);}}/>)}
        </View>:<View style={s.row}>
          <Button label="Csak könyvelt" active={filter==='booked'}
            action={()=>setFilter(filter==='booked'?'all':'booked')}/>
        </View>)}
      </>}
    {garage.vehicles.length>0 && (tab==='topic'||filterOpen) && <TextInput value={query} onChangeText={value=>{setQuery(value);setPin(undefined);}}
      accessibilityLabel="Keresés a naplóban" placeholder="Keresés a naplóban…" placeholderTextColor={color.muted} style={s.input}/>}
    {!!notice && <Text style={[s.meta,{color:color.mint}]} accessibilityLiveRegion="polite">{notice}</Text>}
  </View>;
  return <View style={s.center}>
    <FlatList ref={list} data={rows} keyExtractor={row=>row.kind+':'+rowId(row)} renderItem={render}
      onScroll={event=>{offset.current=Math.max(0,event.nativeEvent.contentOffset.y);}} scrollEventThrottle={64}
      initialNumToRender={7} windowSize={7} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={local.content} ListHeaderComponent={header}
      ListEmptyComponent={<View style={s.card}>
        <Icon name="notebook-outline" size={28} color={color.mint}/>
        <Text style={s.label}>{garage.vehicles.length?'Nincs találat ebben a nézetben.':'Mi az, amire emlékezni szeretnél?'}</Text>
        {garage.vehicles.length===0 ? <>
          <Text style={s.meta}>Hozz létre egy naplótémát például a klímának vagy az autónak. Írd fel az előzményeket, majd állíts be egyszeri vagy ismétlődő emlékeztetőket.</Text>
          {tab!=='topic' && <Button label="Új naplótéma" primary action={()=>setForm({kind:'topic'})}/>}
        </> : <Button label="Összes aktív téma" action={()=>show('topic')}/>}
      </View>}/>
    {form && <JournalEditor garage={garage} today={today} form={form} save={save} close={()=>setForm(undefined)}/>}
  </View>;
}

const local=StyleSheet.create({
  content:{paddingHorizontal:16,paddingTop:6,paddingBottom:54,gap:12},
  line:{flexDirection:'row',alignItems:'center',gap:10,minHeight:44},
  title:{...s.label,fontSize:17,lineHeight:22},
  open:{borderColor:color.mint},
  due:{backgroundColor:color.background,borderRadius:13,padding:12},
});
