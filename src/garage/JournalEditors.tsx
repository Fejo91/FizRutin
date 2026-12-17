import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, color, Field, Selector, Sheet, Toggle, s } from '../home/DeadlineControls';
import { id, money, validDay } from '../home/types';
import {
  canCorrectReading, initialPlanEntry, kmText, removeEntry, saveEntry, savePlan, saveVehicle, serviceDues,
  type Garage, type ServiceEntry, type ServicePlan, type Vehicle,
} from './model';

export type JournalForm =
  | {kind:'topic'; vehicle?:Vehicle}
  | {kind:'reading'; vehicle:Vehicle}
  | {kind:'archiveTopic'; vehicle:Vehicle}
  | {kind:'plan'; vehicle:Vehicle; plan?:ServicePlan}
  | {kind:'archivePlan'; plan:ServicePlan}
  | {kind:'entry'; vehicle:Vehicle; plan?:ServicePlan; entry?:ServiceEntry}
  | {kind:'delete'; entry:ServiceEntry};
type Change = (garage:Garage)=>Garage;
export type Saved = {vehicleId:string; planId?:string; entryId?:string; message:string};
type Props = {
  garage:Garage; today:string; close:()=>void;
  save:(change:Change,result:Saved)=>boolean; form:JournalForm;
};

export function subject(v:Vehicle) {
  return [v.name,v.plate].filter(Boolean).join(' · ');
}

function number(value:string, label:string) {
  const clean=value.replace(/\s/g,'');
  if (!clean) return undefined;
  if (!/^\d+$/.test(clean) || !Number.isSafeInteger(Number(clean))) {
    throw new Error(label+': egész, nem negatív számot adj meg.');
  }
  return Number(clean);
}

const text = (value:string)=>value.trim() || undefined;
const fmt = (n?:number)=>n===undefined ? '' : String(n);
const message = (error:unknown)=>error instanceof Error ? error.message : 'Nem sikerült a mentés.';

function NextLimits({garage,today,vehicleId,planId}:{
  garage:Garage;today:string;vehicleId:string;planId?:string;
}) {
  const dues=React.useMemo(()=>serviceDues(garage,today).filter(d=>d.vehicle.id===vehicleId &&
    (!planId || d.plan.id===planId)),[garage,today,vehicleId,planId]);
  if (!dues.length) return <Text style={s.meta}>Nincs újabb aktív esedékesség.</Text>;
  return <View style={s.divider}>
    <Text style={s.label}>Javítás utáni határok</Text>
    {dues.map(d=><View key={d.plan.id} style={s.field}>
      <Text style={s.label}>{d.plan.title}</Text>
      <Text style={[s.meta,{color:d.status==='due'?color.red:d.status==='soon'?color.warning:color.mint}]}>
        {[d.dueDate,d.dueKm!==undefined && kmText(d.dueKm)].filter(Boolean).join(' vagy ') || 'Nincs kiindulópont'}
        {d.status==='due'?' · Esedékes':d.status==='soon'?' · Közeleg':''}
      </Text>
    </View>)}
  </View>;
}

function TopicEditor({garage,vehicle,quick,today,save,close}:Props & {vehicle?:Vehicle;quick:boolean}) {
  const [general,setGeneral]=useState(vehicle ? vehicle.kind==='general' : true);
  const [name,setName]=useState(vehicle?.name ?? '');
  const [plate,setPlate]=useState(vehicle?.plate ?? '');
  const [km,setKm]=useState(quick ? '' : fmt(vehicle?.km));
  const [asOf,setAsOf]=useState(quick ? today : vehicle?.asOf ?? today);
  const [note,setNote]=useState(vehicle?.note ?? '');
  const [correction,setCorrection]=useState(false);
  const [error,setError]=useState('');
  const lower = !general && vehicle?.km!==undefined &&
    ((km.trim()!=='' && Number(km.replace(/\s/g,'')) < vehicle.km) ||
      (!!vehicle.asOf && validDay(asOf) && asOf < vehicle.asOf));
  // Ne ellenőrizzük a teljes naplót minden egyes leütéskor.
  const [preview,setPreview]=useState<Garage>();
  function acknowledge(checked:boolean) {
    setCorrection(false);setPreview(undefined);
    if (!checked || !vehicle) return;
    try {
      const next=saveVehicle(garage,{...vehicle,km:number(km,'Óraállás'),asOf},today,true);
      setPreview(next);setCorrection(true);setError('');
    } catch (e) {setError(message(e));}
  }
  function submit() {
    try {
      if (lower && !correction) throw new Error('Erősítsd meg a korábbi vagy kisebb óraállásra javítást.');
      const next:Vehicle={
        id:vehicle?.id ?? id(), kind:general?'general':'vehicle', name:name.trim(), archived:!!vehicle?.archived,
        plate:general?undefined:text(plate), note:text(note),
        km:general?undefined:number(km,'Óraállás'), asOf:general?undefined:asOf,
      };
      save(g=>{
        if (vehicle && g.vehicles.find(v=>v.id===vehicle.id)!==vehicle) {
          throw new Error('Az óraállás közben megváltozott. Nyisd meg újra a témát.');
        }
        return saveVehicle(g,next,today,lower && correction,!quick);
      },{
        vehicleId:next.id,message:quick?'Óraállás frissítve.':'Naplótéma mentve.',
      });
    } catch (e) {setError(message(e));}
  }
  return <Sheet title={quick?'Óraállás frissítése':vehicle?'Téma szerkesztése':'Új naplótéma'} close={close} save={submit} error={error}>
    {quick && vehicle ? <Text style={s.heading}>{subject(vehicle)}</Text> : <>
      {!vehicle && <View style={s.row}>
        <Button label="Általános" icon="notebook-outline" active={general} action={()=>setGeneral(true)}/>
        <Button label="Jármű" icon="car-outline" active={!general} action={()=>setGeneral(false)}/>
      </View>}
      <Field label={general?'Téma neve':'Jármű neve'} value={name} change={setName}
        placeholder={general?'Például lakás, klíma vagy kert':'Például Opel Astra'}/>
      {!general && <Field label="Rendszám (nem kötelező)" value={plate} change={setPlate}/>}
    </>}
    {!general && <>
      {vehicle?.km!==undefined && <Text style={s.meta}>Legutóbb · {kmText(vehicle.km)} · {vehicle.asOf}</Text>}
      <Field type="number" label="Aktuális óraállás (km)" value={km}
        change={v=>{setKm(v);acknowledge(false);}}/>
      <Field type="date" label="Leolvasás dátuma" value={asOf} change={v=>{setAsOf(v);acknowledge(false);}}/>
      {lower && <Toggle label="Jóváhagyom a korábbi vagy kisebb értéket" enabled={correction} change={acknowledge}/>}
      {preview && vehicle && <NextLimits garage={preview} today={today} vehicleId={vehicle.id}/>}
      <Text style={s.meta}>A kilométeres határértékeket a megadott óraállással ellenőrizzük. A telefon nem követi az utakat.</Text>
    </>}
    {!quick && <Field type="note" label="Megjegyzés" value={note} change={setNote}/>}
  </Sheet>;
}

function draftFor(entry?:ServiceEntry,date='') {
  return {
    date:entry?.date ?? date, km:fmt(entry?.km), workshop:entry?.workshop ?? '',
    cost:fmt(entry?.cost), booked:!!entry?.booked, note:entry?.note ?? '',
  };
}
type Draft = ReturnType<typeof draftFor>;

function makeEntry(draft:Draft, title:string, vehicle:Vehicle, plan?:ServicePlan, entry?:ServiceEntry):ServiceEntry {
  return {
    id:entry?.id ?? id(), vehicleId:vehicle.id, planId:plan?.id, title:title.trim(),
    date:draft.date, km:vehicle.kind==='general'?undefined:number(draft.km,'Óraállás'),
    workshop:text(draft.workshop), note:text(draft.note), cost:number(draft.cost,'Költség'), booked:draft.booked,
  };
}

function Details({draft,update,vehicle,plan,today}:{
  draft:Draft; update:(draft:Draft)=>void; vehicle:Vehicle; plan?:Pick<ServicePlan,'everyKm'|'everyMonths'|'firstKm'|'firstDue'>; today:string;
}) {
  const set = (values:Partial<Draft>)=>update({...draft,...values});
  const general = vehicle.kind==='general';
  const dateOptional = !general && !plan?.everyMonths && !plan?.firstDue;
  const amount=draft.cost.replace(/\s/g,'');
  const canBook=validDay(draft.date) && draft.date<=today && /^\d+$/.test(amount) &&
    Number.isSafeInteger(Number(amount)) && Number(amount)>0;
  return <View style={s.group}>
    <Field label={dateOptional?'Elvégzés dátuma (elhagyható)':'Elvégzés dátuma'} type="date" value={draft.date} change={date=>set({date})}/>
    {dateOptional && <Text style={s.meta}>Ha csak az óraállást ismered, hagyd üresen a dátumot.</Text>}
    {!general && <>
      <Field label={plan?.everyKm || plan?.firstKm!==undefined?'Óraállás akkor (km)':'Óraállás akkor (km, ha ismert)'} type="number"
        value={draft.km} change={km=>set({km})}/>
      {vehicle.km!==undefined && <View style={s.group}>
        <Text style={s.meta}>A nyilvántartott állás · {vehicle.asOf} · {kmText(vehicle.km)}</Text>
        <Button label="Ezt az óraállást használom" action={()=>set({km:fmt(vehicle.km)})}/>
        {Number(draft.km.replace(/\s/g,''))>vehicle.km && <Text style={[s.meta,{color:color.warning}]}>
          A nagyobb állás a jármű adatait is frissíti, ha a dátum nem korábbi a leolvasásnál.
        </Text>}
      </View>}
    </>}
    <Field label={general?'Helyszín vagy szolgáltató':'Műhely vagy helyszín'} value={draft.workshop} change={workshop=>set({workshop})}/>
    <Field label="Költség (Ft, nem kötelező)" type="number" value={draft.cost} change={cost=>set({cost})}/>
    {(canBook || draft.booked) && <Toggle label="Kiadásként is elszámolom" enabled={draft.booked}
      change={booked=>set({booked:booked && canBook})}/>}
    <Text style={s.meta}>{draft.booked
      ? canBook?'A kapcsolt költés is frissül. Ha már külön rögzítetted, kapcsold ki.':'A könyveléshez dátum és pozitív költség szükséges.'
      : 'Csak a naplóban szerepel. Dátummal és pozitív költséggel külön bekapcsolhatod a könyvelést.'}</Text>
    <Field label="Bejegyzés megjegyzése" type="note" value={draft.note} change={note=>set({note})}/>
  </View>;
}

function PlanEditor({vehicle,plan,garage,today,save,close}:Props & {vehicle:Vehicle;plan?:ServicePlan}) {
  const general=vehicle.kind==='general';
  const [title,setTitle]=useState(plan?.title ?? '');
  const [months,setMonths]=useState(fmt(plan?.everyMonths));
  const [km,setKm]=useState(fmt(plan?.everyKm));
  const [firstDue,setFirstDue]=useState(plan?.firstDue ?? '');
  const [firstKm,setFirstKm]=useState(fmt(plan?.firstKm));
  const [days,setDays]=useState(String(plan?.warnDays ?? 7));
  const [warn,setWarn]=useState(String(plan?.warnKm ?? 500));
  const [enabled,setEnabled]=useState(plan?.enabled ?? true);
  const [discreet,setDiscreet]=useState(!!plan?.discreet);
  const [note,setNote]=useState(plan?.note ?? '');
  const [withLast,setWithLast]=useState(false);
  const [last,setLast]=useState(()=>draftFor());
  const [error,setError]=useState('');
  const history=!!plan && garage.entries.some(e=>e.planId===plan.id);
  const recurring=!!(months.trim() || (!general && km.trim()));
  const timed=!!(months || firstDue);
  const measured=!!(km || firstKm);
  function submit() {
    try {
      const next:ServicePlan={
        id:plan?.id ?? id(), vehicleId:vehicle.id, archived:!!plan?.archived, title:title.trim(),
        everyMonths:number(months,'Hónap'), everyKm:general?undefined:number(km,'Kilométer'),
        firstDue:text(firstDue), firstKm:general?undefined:number(firstKm,'Első óraállás'),
        warnDays:timed ? number(days,'Nap') ?? 0 : 0, warnKm:measured ? number(warn,'Kilométer') ?? 0 : 0,
        note:text(note), enabled, discreet,
      };
      const entry=initialPlanEntry(next,withLast && !history,()=>makeEntry(last,title,vehicle,next));
      save(g=>{
        const updated=savePlan(g,next);
        return entry ? saveEntry(updated,entry,today) : updated;
      },{vehicleId:vehicle.id,planId:next.id,message:entry?'Terv és előzmény mentve.':'Terv mentve.'});
    } catch (e) {setError(message(e));}
  }
  return <Sheet title={plan?'Terv szerkesztése':'Új terv'} close={close} save={submit} error={error}>
    <Text style={s.heading}>{subject(vehicle)}</Text>
    <Field label="Mit szeretnél észben tartani?" value={title} change={setTitle}
      placeholder={general?'Például klímatisztítás':'Például olajcsere'}/>
    {!plan && !general && <View style={s.row}>
      {['Olajcsere','Vezérléscsere','Gumik ellenőrzése'].map(name=>
        <Button key={name} label={name} active={title===name} action={()=>setTitle(name)}/>)}
    </View>}
    {!history && <View style={s.divider}>
      <Text style={s.label}>Első esedékesség</Text>
      <Text style={s.meta}>Egyszeri eseménynél csak a célt add meg. Ismétlődésnél az első teljesítésig érvényes.</Text>
      <Field label="Első tervezett dátum" type="date" value={firstDue} change={setFirstDue}/>
      {!general && <Field label="Első célállás (km)" type="number" value={firstKm} change={setFirstKm}/>}
    </View>}
    <View style={s.divider}>
      <Text style={s.label}>Ismétlődés</Text>
      <Text style={s.meta}>{general?'Egyszeri tervnél hagyd üresen.':
        'Ha mindkettőt megadod, az előbb elért határ számít. Egyszeri tervnél hagyd üresen.'}</Text>
      <Field label="Hány havonta?" type="number" value={months} change={setMonths} placeholder="Például 12"/>
      {!general && <>
        <Field label="Hány kilométerenként?" type="number" value={km} change={setKm} placeholder="Például 60 000"/>
        <View style={s.row}>
          {[10000,15000,60000].map(n=><Button key={n} label={kmText(n)} active={Number(km)===n} action={()=>setKm(String(n))}/>)}
        </View>
      </>}
      {!history && withLast && !recurring && <Text style={s.meta}>
        Egyszeri tervként mentjük. Az előző elvégzés nem kerül a naplóba.
      </Text>}
      {!history && recurring && <>
        <Toggle label="Az utolsó elvégzést is rögzítem" enabled={withLast} change={setWithLast}/>
        {withLast && <View style={s.card}>
          <Text style={s.meta}>A következő alkalom ettől az előzménytől számít.</Text>
          <Details draft={last} update={setLast} today={today} vehicle={vehicle}
            plan={{everyKm:Number(km),everyMonths:Number(months),firstDue,firstKm:firstKm?Number(firstKm):undefined}}/>
        </View>}
      </>}
    </View>
    <Field label="Terv megjegyzése" type="note" value={note} change={setNote}/>
    <View style={s.divider}>
      {timed && <Field label="Ennyi nappal előtte jelezzen" type="number" value={days} change={setDays}/>}
      {measured && <>
        <Field label="Ennyi km-rel előtte jelezzen" type="number" value={warn} change={setWarn}/>
        <Text style={s.meta}>A kilométeres határokat óraállás-frissítéskor ellenőrizzük.</Text>
      </>}
      <Toggle label="Értesítések" enabled={enabled} change={setEnabled}/>
      {enabled && <Toggle label="Diszkrét jelzés, név nélkül" enabled={discreet} change={setDiscreet}/>}
    </View>
  </Sheet>;
}

function EntryEditor({entry,vehicle,plan,garage,today,save,close}:Props & {
  entry?:ServiceEntry;vehicle:Vehicle;plan?:ServicePlan;
}) {
  const [title,setTitle]=useState(entry?.title ?? plan?.title ?? '');
  const [draft,setDraft]=useState(()=>draftFor(entry,plan && !plan.firstDue &&
    plan.firstKm===undefined && !garage.entries.some(e=>e.planId===plan.id) ? '' : today));
  const [error,setError]=useState('');
  const [confirm,setConfirm]=useState<{base:Garage; next:Garage; allowJoint:boolean; joint:boolean; jointRequired:boolean}>();
  const [planId,setPlanId]=useState(entry?.planId ?? plan?.id);
  const selected=garage.plans.find(p=>p.id===planId);
  const options=React.useMemo(()=>{
    if (plan) return [];
    const done = new Set<string>();
    for (const e of garage.entries) if (e.planId && e.id!==entry?.id) done.add(e.planId);
    return garage.plans.filter(p=>p.vehicleId===vehicle.id && !p.archived &&
      (p.everyKm || p.everyMonths || !done.has(p.id)));
  },[entry,plan,garage,vehicle.id]);
  function submit() {
    try {
      const updated=makeEntry(draft,title,vehicle,selected,entry);
      if (entry && !confirm) {
        const allowJoint=canCorrectReading(vehicle,entry,updated);
        const jointRequired=allowJoint && updated.date>vehicle.asOf!;
        const next=saveEntry(garage,updated,today,jointRequired);
        setError('');
        setConfirm({base:garage,next,allowJoint,joint:false,jointRequired});
        return;
      }
      save(g=>{
        if (!confirm) return saveEntry(g,updated,today);
        if (g!==confirm.base) throw new Error('A napló közben megváltozott. Ellenőrizd újra a bejegyzést.');
        if (confirm.jointRequired && !confirm.joint) throw new Error('Az újabb dátum miatt csak a járművel együtt javítható. Erősítsd meg a közös javítást.');
        return confirm.next;
      },{vehicleId:vehicle.id,entryId:updated.id,planId,
        message:entry?'Bejegyzés javítva.':'Bejegyzés mentve.'});
    } catch (e) {setError(message(e));}
  }
  if (confirm) return <Sheet title="Javítás megerősítése" close={()=>setConfirm(undefined)} save={submit} saveLabel="Javítás" error={error}>
    <Text style={s.heading}>{title}</Text>
    <Text style={s.meta}>{[subject(vehicle),draft.date,draft.km && draft.km+' km'].filter(Boolean).join(' · ')}</Text>
    {confirm.jointRequired && <Text style={s.meta}>Az újabb dátumhoz tartozó alacsonyabb állást csak együtt lehet javítani.</Text>}
    {confirm.allowJoint && <Toggle label="A jármű aktuális óraállását is javítom" enabled={confirm.joint} change={joint=>{
      try {
        const next=saveEntry(confirm.base,makeEntry(draft,title,vehicle,selected,entry),today,joint||confirm.jointRequired);
        setConfirm({...confirm,next,joint});setError('');
      } catch (e) {setError(message(e));}
    }}/>}
    {vehicle.km!==undefined && <Text style={s.label}>
      Javítás utáni óraállás · {kmText(confirm.next.vehicles.find(v=>v.id===vehicle.id)!.km!)}
    </Text>}
    {!confirm.allowJoint && entry?.km!==undefined && Number(draft.km.replace(/\s/g,''))<entry.km &&
      <Text style={s.meta}>A jármű leolvasását külön kezeljük. Ha szükséges, az Óraállás gombbal javíthatod.</Text>}
    <NextLimits garage={confirm.next} today={today} vehicleId={vehicle.id} planId={confirm.joint?undefined:planId}/>
    {entry?.planId!==planId && <Text style={s.label}>Új kapcsolat · {selected?.title ?? 'Önálló bejegyzés'}</Text>}
    {entry?.booked && !draft.booked && <Text style={s.error}>A kapcsolt költés is törlődik.</Text>}
    {draft.booked && <Text style={s.label}>Kiadásként is elszámolva · {draft.cost} Ft</Text>}
  </Sheet>;
  return <Sheet title={entry?'Bejegyzés javítása':plan?'Elvégzés rögzítése':'Új bejegyzés'} close={close} save={submit}
    saveLabel={entry?'Tovább':'Mentés'} error={error}>
    <Text style={s.heading}>{subject(vehicle)}</Text>
    {!plan && !selected?.archived && !!options.length ? <Selector label="Kapcsolódó terv" empty="Önálló bejegyzés"
      options={options} selected={planId} change={key=>{
        const next=options.find(p=>p.id===key);
        if (!title || title===selected?.title) setTitle(next?.title ?? '');
        setPlanId(next?.id);
      }}/> : selected && <Text style={s.meta}>Terv · {selected.title}</Text>}
    <Field label="Megnevezés" value={title} change={setTitle}/>
    <Details draft={draft} update={setDraft} plan={selected} today={today} vehicle={vehicle}/>
  </Sheet>;
}

export function JournalEditor(props:Props) {
  const {form,save,close,today}=props;
  const [error,setError]=useState('');
  if (form.kind==='topic' || form.kind==='reading') return <TopicEditor {...props} vehicle={form.vehicle} quick={form.kind==='reading'}/>;
  if (form.kind==='plan') return <PlanEditor {...props} vehicle={form.vehicle} plan={form.plan}/>;
  if (form.kind==='entry') return <EntryEditor {...props} vehicle={form.vehicle} plan={form.plan} entry={form.entry}/>;
  if (form.kind==='delete') {
    const {entry}=form;
    return <Sheet title="Bejegyzés törlése" close={close} saveLabel="Törlés" danger error={error} save={()=>{
      try {
        save(g=>removeEntry(g,entry.id),{vehicleId:entry.vehicleId,planId:entry.planId,message:'Bejegyzés törölve.'});
      } catch (e) {setError(message(e));}
    }}>
      <Text style={s.heading}>{entry.title}</Text>
      <Text style={s.meta}>{[entry.date,entry.km!==undefined && kmText(entry.km),entry.cost!==undefined && money(entry.cost)].filter(Boolean).join(' · ')}</Text>
      <Text style={s.label}>A törlés végleges, és módosíthatja a következő esedékességet.</Text>
      {entry.booked && <Text style={s.error}>A hozzá kapcsolt költés is törlődik.</Text>}
    </Sheet>;
  }
  const topic=form.kind==='archiveTopic';
  const archived=topic?form.vehicle.archived:form.plan.archived;
  return <Sheet title={archived?'Visszaállítás':'Archiválás'} close={close}
    saveLabel={archived?'Visszaállítás':'Archiválás'} error={error} save={()=>{
      try {
        const message=archived?'Visszaállítva.':'Archiválva.';
        if (topic) save(g=>saveVehicle(g,{...form.vehicle,archived:!archived},today,false,true),{vehicleId:form.vehicle.id,message});
        else save(g=>savePlan(g,{...form.plan,archived:!archived}),{vehicleId:form.plan.vehicleId,message});
      } catch (e) {setError(message(e));}
    }}>
    <Text style={s.heading}>{topic?subject(form.vehicle):form.plan.title}</Text>
    <Text style={s.label}>{archived?'Újra aktív lesz.':'Az értesítések szünetelnek. Az előzmények és kiadások megmaradnak.'}</Text>
  </Sheet>;
}
