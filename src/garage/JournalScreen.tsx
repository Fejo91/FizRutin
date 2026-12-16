import React, { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { Button, color, Selector, s } from '../home/DeadlineControls';
import { money, plain } from '../home/types';
import { JournalEditor, subject, type JournalForm, type Saved } from './JournalEditors';
import { kmText, serviceDues, type Garage, type ServiceDue, type ServiceEntry, type ServicePlan, type Vehicle } from './model';

type Status = {next?:string;error?:string};
type Props = {
  garage:Garage; today:string; focusId?:string;
  apply:(change:(g:Garage)=>Garage)=>boolean;
  calendar:(due:string,planId:string)=>void;
  statuses:ReadonlyMap<string,Status>;
};
type Row =
  | {kind:'topic'; vehicle:Vehicle}
  | {kind:'plan'; vehicle:Vehicle; plan:ServicePlan; due?:ServiceDue}
  | {kind:'entry'; vehicle:Vehicle; entry:ServiceEntry};
type Tab=Row['kind'];
const tabs:[Tab,string][]=[['plan','Tervek'],['entry','Előzmények'],['topic','Témák']];
type Filter='all'|'attention'|'archive'|'completed'|'booked';
const filters:[Filter,string][]=[
  ['all','Aktív'],['attention','Esedékes és közeli'],['completed','Teljesített egyszeri'],['archive','Archivált'],
];
const dueColor={due:color.red,soon:color.warning,ok:color.mint,unknown:color.blue};
const dueName={due:'Esedékes',soon:'Közeleg',ok:'Tervezett',unknown:'Nincs kiindulópont'};
const priority={due:0,soon:1,unknown:2,ok:3};
const info=(entry:ServiceEntry)=>[entry.date,entry.km!==undefined && kmText(entry.km)].filter(Boolean).join(' · ');
const rowId=(row:Row)=>row.kind==='topic'?row.vehicle.id:row.kind==='entry'?row.entry.id:row.plan.id;
const has=(needle:string,...parts:(string|undefined)[])=>!needle || plain(parts.join(' ')).includes(needle);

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

export default function JournalScreen({garage,today,focusId,apply,calendar,statuses}:Props) {
  const index=useMemo(()=>{
    const vehicles=new Map(garage.vehicles.map(v=>[v.id,v]));
    const plans=new Map(garage.plans.map(p=>[p.id,p]));
    const dues=new Map(serviceDues(garage,today).map(d=>[d.plan.id,d]));
    const planCounts=new Map<string,number>(), historyCounts=new Map<string,number>();
    const entryCounts=new Map<string,number>();
    for (const p of garage.plans) if (dues.has(p.id)) planCounts.set(p.vehicleId,(planCounts.get(p.vehicleId)??0)+1);
    for (const e of garage.entries) {
      entryCounts.set(e.vehicleId,(entryCounts.get(e.vehicleId)??0)+1);
      if (e.planId) historyCounts.set(e.planId,(historyCounts.get(e.planId)??0)+1);
    }
    const active=garage.vehicles.filter(v=>!v.archived);
    const topics=garage.vehicles.map(v=>({id:v.id,title:subject(v)+(v.archived?' · Archivált':'')}));
    return {vehicles,plans,dues,planCounts,entryCounts,historyCounts,active,topics};
  },[garage,today]);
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
  const rows=useMemo(()=>{
    const needle=plain(query).replace(/(\d)\s+(?=\d)/g,'$1');
    const shown:Row[]=[];
    if (tab==='topic') {
      for (const v of garage.vehicles) {
        if (v.archived===(filter==='archive') && has(needle,v.name,v.plate,v.note)) shown.push({kind:'topic',vehicle:v});
      }
    } else if (tab==='entry') {
      for (const e of garage.entries) {
        if ((topic && topic!==e.vehicleId) || (planId && planId!==e.planId) || (filter==='booked' && !e.booked)) continue;
        const v=index.vehicles.get(e.vehicleId)!;
        if (has(needle,e.title,e.note,e.date,fmtKm(e.km),e.workshop,v.name,v.plate,e.planId?index.plans.get(e.planId)?.title:undefined)) {
          shown.push({kind:'entry',vehicle:v,entry:e});
        }
      }
      shown.sort((a,b)=>a.kind==='entry' && b.kind==='entry'
        ? b.entry.date.localeCompare(a.entry.date) || (b.entry.km??-1)-(a.entry.km??-1) : 0);
    } else {
      for (const p of garage.plans) {
        if (topic && topic!==p.vehicleId) continue;
        const vehicle=index.vehicles.get(p.vehicleId)!;
        const due=index.dues.get(p.id);
        const archived=p.archived || vehicle.archived;
        if (filter==='archive' ? !archived : filter==='completed' ? !!due || archived : !due) continue;
        if (filter==='attention' && due?.status!=='soon' && due?.status!=='due') continue;
        if (has(needle,p.title,p.note,vehicle.name,vehicle.plate,due?.dueDate,fmtKm(due?.dueKm))) {
          shown.push({kind:'plan',vehicle,plan:p,due});
        }
      }
      shown.sort((a,b)=>a.kind==='plan' && b.kind==='plan' && a.due && b.due ?
        priority[a.due.status]-priority[b.due.status] ||
        (a.due.dueDate??'~').localeCompare(b.due.dueDate??'~') ||
        (a.due.kmLeft??Infinity)-(b.due.kmLeft??Infinity) : 0);
    }
    if (pin) {
      const i=shown.findIndex(row=>rowId(row)===pin);
      if (i>0) shown.unshift(...shown.splice(i,1));
    }
    return shown;
  },[garage,index,query,topic,tab,filter,planId,pin]);
  function show(next:Tab,vehicleId='',relatedPlan='',focus?:string,mode:Filter='all') {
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
      {vehicle.kind!=='general' && <Button label="Óraállás" icon="speedometer" action={()=>setForm({kind:'reading',vehicle})}/>}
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
        <Button label="Archivált" active={filter==='archive'} action={()=>show('topic','','',undefined,filter==='archive'?'all':'archive')}/>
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
            action={()=>show('plan',topic,'',undefined,key)}/>)}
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

const fmtKm=(km?:number)=>km===undefined ? undefined : String(km);
const local=StyleSheet.create({
  content:{paddingHorizontal:16,paddingTop:6,paddingBottom:54,gap:12},
  line:{flexDirection:'row',alignItems:'center',gap:10,minHeight:44},
  title:{fontFamily:'SpaceGrotesk_600SemiBold',fontSize:17,lineHeight:22,color:color.text},
  open:{borderColor:'#2b7c7c'},
  due:{backgroundColor:'#0c1829',borderRadius:13,padding:12},
});
