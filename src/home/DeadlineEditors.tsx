import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { id, money } from './types';
import { Button, color, Field, Selector, Sheet, Toggle, s } from './DeadlineControls';
import {
  deleteDeadlineCategory, isDefaultCategory, reminderSteps, saveDeadline, saveDeadlineCategory, saveRenewal,
} from './deadlines';
import type { Deadline, DeadlineBook, DeadlineCategory, Renewal } from './deadlines';

type Form = {
  apply:(change:(book: DeadlineBook)=>DeadlineBook)=>boolean;
  close:()=>void;
};
type EditProps = Form & {
  record:Deadline;
  today:string;
};

function opt(value?:string) {
  return value?.trim() || undefined;
}
function parseMoney(value:string) {
  const raw = value.replace(/\s/g,'');
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('Az összeget egész forintban add meg.');
  return Number(raw);
}
export function errorText(error:unknown) {
  return error instanceof Error ? error.message : 'Nem sikerült a mentés. Próbáld újra.';
}

export function DeadlineEditor({record,apply,close,editing,categories,items}: EditProps & {
  editing:boolean; categories:DeadlineCategory[]; items:{id:string;title:string}[];
}) {
  const [draft,setDraft] = useState(record);
  const [more,setMore]=useState(false);
  const [schedule,setSchedule]=useState(false);
  const [estimate,setEstimate]=useState(String(draft.estimate ?? ''));
  const [custom,setCustom]=useState('');
  const [error,setError]=useState('');
  const change = (values:Partial<Deadline>)=>{
    setError('');
    setDraft(current=>({...current,...values}));
  };
  function withCustom() {
    if (!custom.trim()) return draft.offsets;
    const n = Number(custom.trim());
    if (!/^\d+$/.test(custom.trim()) || n>36500) throw new Error('Az értesítéshez 0 és 36 500 közötti egész napot adj meg.');
    return Array.from(new Set([...draft.offsets,n]));
  }
  function save() {
    try {
      const updated:Deadline = {
        ...draft, title:draft.title.trim(), start:opt(draft.start), related:opt(draft.related),
        note:opt(draft.note), place:opt(draft.place), estimate:parseMoney(estimate),
        offsets:draft.enabled ? withCustom() : draft.offsets,
        automaticTitle:record.automaticTitle && record.title===draft.title.trim(),
      };
      if (apply(book=>{
        const current = book.state.deadlines.find(d=>d.id===record.id);
        if (editing && current?.updatedAt !== record.updatedAt)
          throw new Error('A tétel közben megváltozott. Nyisd meg újra.');
        return {...book,state:saveDeadline(book.state,updated)};
      })) close();
    } catch (e) {
      setError(errorText(e));
    }
  }
  return <Sheet title={editing ? 'Határidő szerkesztése' : 'Új határidő'} close={close} save={save} error={error}>
    <Field label="Megnevezés" value={draft.title} placeholder="Például műszaki vizsga" change={title=>change({title})}/>
    <Field label="Lejárat vagy esedékesség" value={draft.due} type="date" change={due=>change({due})}/>
    <Selector label="Kategória" options={categories} selected={draft.categoryId} change={categoryId=>change({categoryId})}/>
    <Button label="További adatok" icon={more ? 'chevron-up' : 'chevron-down'} active={more} action={()=>setMore(!more)}/>
    {more && <>
      <Field label="Érvényesség kezdete" type="date" value={draft.start} change={start=>change({start})}/>
      {draft.link
        ? <Text style={s.meta}>A leltárhoz kapcsolt {draft.link==='warranty'?'garancia':'karbantartás'} dátuma a tárgynál is frissül.</Text>
        : items.length>0 && <Selector label="Kapcsolt leltári tétel" options={items} selected={draft.itemId}
            change={itemId=>change({itemId:itemId || undefined})} empty="Nincs kapcsolat"/>}
      <Field label="Kapcsolódó jármű vagy tárgy" value={draft.related} change={related=>change({related})}/>
      <Field label="Ügyintézés helye" value={draft.place} change={place=>change({place})}/>
      <Field label="Várható költség (Ft)" value={estimate} type="number" change={setEstimate}/>
      <Field label="Megjegyzés" value={draft.note} type="note" change={note=>change({note})}/>
    </>}
    <View style={s.divider}>
      <Toggle label="Figyelmeztetések" enabled={draft.enabled} change={enabled=>change({enabled})}/>
      {draft.enabled && <>
        <Text style={s.meta}>
          {draft.offsets.filter(n=>n>0).join(', ')}{draft.offsets.some(n=>n>0) ? ' nappal előtte' : ''}
          {draft.offsets.includes(0) ? (draft.offsets.length>1 ? ' és a lejárat napján' : 'A lejárat napján') : ''}
          {' · '}{draft.time}
        </Text>
        <Button label="Értesítések beállítása" active={schedule} icon="bell-outline" action={()=>setSchedule(!schedule)}/>
        {schedule && <>
          <Text style={s.label}>Mikor jelezzen?</Text>
          <View style={s.row}>
            {Array.from(new Set([...reminderSteps,...draft.offsets])).sort((a,b)=>b-a).map(days=>{
              const active = draft.offsets.includes(days);
              return <Button key={days} label={days ? days+' nap' : 'Lejárat napja'} active={active}
                icon={active?'check':undefined}
                action={()=>change({offsets:active ? draft.offsets.filter(n=>n!==days) : [...draft.offsets,days].sort((a,b)=>b-a)})}/>;
            })}
          </View>
          <Field label="Egyedi figyelmeztetés napokkal előtte" value={custom} placeholder="Például 45"
            type="number" change={setCustom}/>
          {!!custom && <Button icon="plus" label="Nap hozzáadása" action={()=>{
            try {change({offsets:withCustom().sort((a,b)=>b-a)});setCustom('');} catch(e) {setError(errorText(e));}
          }}/>}
          <Field label="Értesítési idő (budapesti idő)" value={draft.time} type="time" change={time=>change({time})}/>
          <Toggle label="Diszkrét értesítés" enabled={draft.discreet} change={discreet=>change({discreet})}/>
          <Text style={s.meta}>Diszkrét módban a figyelmeztetés nem tartalmazza a tétel nevét.</Text>
        </>}
      </>}
    </View>
  </Sheet>;
}

export function RenewalEditor({record,renewal,today,apply,close}:EditProps & {renewal?:Renewal}) {
  const [draft,setDraft] = useState<Renewal>(()=>renewal ?? {
    id:id(), renewedOn:today, start:today, due:'', previousStart:record.start, previousDue:record.due, booked:false,
  });
  const [cost,setCost]=useState(String(draft.cost ?? ''));
  const [error,setError]=useState('');
  function save() {
    try {
      const submitted = {...draft, cost:parseMoney(cost), note:opt(draft.note)};
      if (apply(book=>saveRenewal(book,record.id,submitted,!!renewal))) close();
    } catch(e) { setError(errorText(e)); }
  }
  return <Sheet close={close} title={renewal ? 'Megújítás javítása' : 'Megújítás'} save={save} error={error}>
    <View style={s.card}>
      <Text style={s.label}>{record.title}</Text>
      <Text style={s.meta}>Korábbi lejárat · {draft.previousDue}</Text>
      {record.estimate!==undefined && <Text style={s.meta}>Várható költség · {money(record.estimate)}</Text>}
    </View>
    {renewal && record.history[0]?.id===renewal.id && <>
      <Field label="Eredeti érvényesség kezdete" type="date" value={draft.previousStart}
        change={previousStart=>setDraft({...draft,previousStart:previousStart || undefined})}/>
      <Field label="Eredeti lejárat" type="date" value={draft.previousDue}
        change={previousDue=>setDraft({...draft,previousDue})}/>
    </>}
    <Field label="Megújítás dátuma" type="date" value={draft.renewedOn} change={renewedOn=>setDraft({...draft,renewedOn,
      start:draft.start===draft.renewedOn ? renewedOn : draft.start})}/>
    <Field label="Új érvényesség kezdete" type="date" value={draft.start} change={start=>setDraft({...draft,start})}/>
    <Field label="Új lejárat" type="date" value={draft.due} change={due=>setDraft({...draft,due})}/>
    <Field label="Tényleges költség (Ft, opcionális)" type="number" value={cost} change={setCost}/>
    <Toggle label="Rögzítés a költések között" enabled={draft.booked} change={booked=>setDraft({...draft,booked})}/>
    {renewal?.booked && <Text style={[s.meta,!draft.booked && {color:color.warning}]}>
      {draft.booked ? 'Mentéskor a kapcsolt költés is frissül.' : 'Mentéskor a kapcsolt költés törlődik.'}
    </Text>}
    <Field label="Megjegyzés" value={draft.note} type="note" change={note=>setDraft({...draft,note})}/>
  </Sheet>;
}

export function CategoryEditor({apply,close,categories,onRemoved}:Form & {
  categories:DeadlineCategory[]; onRemoved:(id:string)=>void;
}) {
  const [name,setName]=useState('');
  const [rename,setRename]=useState<string>();
  const [remove,setRemove]=useState<string>();
  const [error,setError]=useState('');
  function reset() {
    setName('');setRename(undefined);setError('');setRemove(undefined);
  }
  function save() {
    try {
      if (apply(book=>({...book,state:saveDeadlineCategory(book.state,name,rename)}))) reset();
    } catch(e) { setError(errorText(e)); }
  }
  function erase(key:string) {
    try {
      if (apply(book=>({...book,state:deleteDeadlineCategory(book.state,key)}))) {
        onRemoved(key);
        reset();
      }
    } catch(e) { setError(errorText(e)); }
  }
  const custom = categories.filter(c=>!isDefaultCategory(c.id));
  return <Sheet close={close} title="Saját kategóriák" error={error}>
    <Field label={rename ? 'Új név' : 'Kategória neve'} value={name} change={setName}/>
    <View style={s.row}>
      <Button primary label={rename ? 'Átnevezés' : 'Hozzáadás'} icon={rename?'pencil-outline':'plus'} action={save}/>
      {rename && <Button label="Mégse" action={reset}/>}
    </View>
    {!custom.length && <Text style={s.meta}>Itt jelennek meg a saját kategóriáid.</Text>}
    {custom.map(c=><View key={c.id} style={s.card}>
      <Text style={s.label}>{c.title}</Text>
      {remove===c.id
        ? <>
          <Text style={s.meta}>A határidők megmaradnak, az Egyéb kategóriába kerülnek.</Text>
          <View style={s.row}>
            <Button label="Mégse" action={reset}/>
            <Button label="Kategória törlése" danger action={()=>erase(c.id)}/>
          </View>
        </>
        : <View style={s.row}>
          <Button label="Átnevezés" action={()=>{reset();setRename(c.id);setName(c.title);}}/>
          <Button label="Törlés" danger action={()=>{reset();setRemove(c.id);}}/>
        </View>}
    </View>)}
  </Sheet>;
}
