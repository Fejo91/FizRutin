import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { indexAssetDates, deadlineLabel, daysLeft, type Deadline } from './deadlines';
import { stockCounts } from './stock';
import type { Home, Ledger, Preferences } from './ledger';
import { Button, colors as c, Field, s } from './StockControls';
import { cardBase } from '../theme';
import DeadlineScreen from './DeadlineScreen';
import JournalScreen from '../garage/JournalScreen';
import { emptyGarage, serviceDues } from '../garage/model';
import StockScreen from './StockScreen';
import GroupsScreen, { FavoriteGroups } from './GroupsScreen';
import type { ApplyGroup } from './groupActions';
import type { useHomeNotifications } from './useHomeNotifications';

type Symbol = React.ComponentProps<typeof Icon>['name'];
const pages = {
  groups:'Eszközcsoportok',
  journal:'Napló és karbantartás',
  dashboard: 'Otthon', deadlines: 'Okmányok és határidők', items: 'Otthoni leltár', requests: 'Beszerzések',
  locations: 'Tárolási helyek', movements: 'Készletmozgások', alerts: 'Értesítések',
};
export type HomeRoute = {page: keyof typeof pages; filter?: string; focusId?: string};
type Props = {
  initial: HomeRoute; ledger: Ledger; today: string;
  back: () => void; openShopping: (requestId?:string) => void;
  active: boolean; calendar: (date:string,id:string)=>void;
  applyStock: React.ComponentProps<typeof StockScreen>['apply'];
  applyGroup: ApplyGroup;
  applyDeadline: React.ComponentProps<typeof DeadlineScreen>['apply'];
  applyJournal: React.ComponentProps<typeof JournalScreen>['apply'];
  notifications: ReturnType<typeof useHomeNotifications>;
  savePreferences: (p: Preferences) => void;
};
const sections: [keyof typeof pages, Symbol, string][] = [
  ['deadlines','calendar-clock-outline','Lejáratok, garanciák és megújítások'],
  ['items','package-variant-closed','Fogyóeszközök és tartós tárgyak'],
  ['groups','shape-outline','Közös készlet, bontás és csere'],
  ['requests','cart-outline','Igények, rendelések és átvétel'],
  ['locations','map-marker-outline','Helyiségek, polcok és tárolók'],
  ['movements','history','A készletváltozások előzményei'],
];

function indicators(home: Home, today: string) {
  const counts = stockCounts(home.stock, today);
  let overdue=0, soon=0, urgent: Deadline | undefined;
  for (const d of home.documents.deadlines) {
    if (d.archived) continue;
    const days=daysLeft(d.due,today);
    if (days<0) overdue++;
    else if (days<=90) soon++;
    if (days<=7 && (!urgent || d.due<urgent.due)) urgent=d;
  }
  return { ...counts, overdue, soon, urgent };
}

const blankJournal = emptyGarage();

export function HomeShortcut({home,today,open}: {home:Home;today:string;open:()=>void}) {
  const {overdue,soon,out,low,needed,ordered,urgent} = useMemo(() => indicators(home,today), [home.stock,home.documents,today]);
  const summary = [overdue && (overdue+' lejárt'), soon && (soon+' közelgő'), out && (out+' elfogyott'),
    low && (low+' kevés'), needed && (needed+' beszerzendő'), ordered && (ordered+' megrendelve')].filter(Boolean).join(' · ');
  return <Pressable onPress={open} accessibilityRole="button" style={[styles.tile, s.row, styles.shortcut]}>
    <Icon name="home-outline" size={25} color={c.mint}/>
    <View style={s.flex}>
      <Text style={s.name}>Otthon</Text>
      {urgent && <Text style={[s.label,{color:urgent.due<today ? c.red : c.warn}]}>
        {urgent.title} · {deadlineLabel(daysLeft(urgent.due,today))}
      </Text>}
      <Text style={[s.note, (overdue || out) ? {color: c.warn} : null]}>{summary || 'Napló, határidők, leltár és beszerzések'}</Text>
    </View>
    <Icon name="chevron-right" size={22} color={c.mint}/>
  </Pressable>;
}

export function DeadlineRow({d,today,open}: {d: Deadline; today:string; open:()=>void}) {
  const left = daysLeft(d.due,today);
  return <Pressable accessibilityRole="button" onPress={open} style={[styles.tile,s.row,{marginBottom:8}]}>
    <Icon name="calendar-clock-outline" size={21} color={left < 0 ? c.red : left <= 30 ? c.warn : c.mint}/>
    <View style={s.flex}>
      <Text style={s.label}>{d.title}</Text>
      <Text style={s.note}>{d.due} · {deadlineLabel(left)}</Text>
    </View>
    <Icon name="chevron-right" size={20} color={c.muted}/>
  </Pressable>;
}

function NotificationSettings({prefs,save,notifications}: {
  prefs:Preferences;save:Props['savePreferences'];notifications:Props['notifications'];
}) {
  const [time,setTime] = useState(prefs.time);
  const modes: [Preferences['mode'],string][] = [['immediate','Azonnal'],['daily','Naponta'],['off','Kikapcsolva']];
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  return <KeyboardAvoidingView style={s.flex} behavior={Platform.OS==='ios'?'padding':undefined}>
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={[styles.tile,s.stack]}>
        <Text style={s.name}>Készletjelzések</Text>
        <Text style={s.note}>Azonnali módban egy hiányról csak egyszer szólunk. A napi összesítő az összes aktuális hiányt mutatja.</Text>
        <View style={s.wrap}>{modes.map(([mode,label])=><Button key={mode} grow label={label}
          tone={prefs.mode === mode ? 'primary':'normal'} onPress={()=>save({...prefs,mode})}/>)}</View>
        {prefs.mode !== 'off' && <>
          <Field label="Összesítő és halasztott jelzések ideje" placeholder="09:00" value={time} maxLength={5}
            keyboardType="number-pad" set={v=>{
              const digits = v.replace(/\D/g,'').slice(0,4);
              setTime(digits.length > 2 ? digits.slice(0,2)+':'+digits.slice(2) : digits);
            }}/>
          {!valid && <Text style={[s.note,{color:c.warn}]}>Adj meg egy időpontot 00:00 és 23:59 között.</Text>}
          {time !== prefs.time && <Button disabled={!valid} label="Időpont mentése" onPress={()=>save({...prefs,time})}/>}
        </>}
      </View>
      <Text style={s.note}>A határidők figyelmeztetéseit és a diszkrét módot egyenként, az okmány szerkesztésekor állíthatod be.</Text>
      <Text style={s.note}>A Naplóban tervenként állíthatod be az előjelzést. A dátum szerinti értesítések 09:00-kor érkezhetnek. A kilométerhatárt a megadott óraállás alapján ellenőrizzük.</Text>
      <View style={[styles.tile,s.stack]}>
        <Text style={s.name}>Ütemezés ellenőrzése</Text>
        <Text style={[s.note, notifications.warning && {color:c.warn}]}>{notifications.status}</Text>
        {Platform.OS === 'android' && <>
          <Button label="Értesítési engedély" icon="bell-outline" onPress={notifications.requestAccess}/>
          <Button label="Ellenőrzés és javítás" icon="refresh" onPress={notifications.rebuild}/>
        </>}
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

export default function HomeScreen({active,calendar,initial,ledger,today,back,openShopping,applyGroup,applyStock,applyDeadline,applyJournal,notifications,savePreferences}:Props) {
  const {home,expenses,shopping} = ledger;
  const [history,setHistory] = useState<HomeRoute[]>(()=>initial.page==='dashboard' ? [initial] : [{page:'dashboard'},initial]);
  const {page} = history[history.length-1];
  const push = useCallback((target:HomeRoute) => setHistory(stack=>[...stack,target]), []);
  const openItemsAt = useCallback((id:string)=>push({page:'items',filter:'location:'+id}),[push]);
  const openRequest = useCallback((id:string)=>push({page:'requests',focusId:id}),[push]);
  const openDeadline = useCallback((id:string)=>push({page:'deadlines',focusId:id}),[push]);
  const assets = useMemo(()=>indexAssetDates(home.documents),[home.documents]);
  const assetDates = useCallback((itemId:string)=>assets.get(itemId) ?? {itemId},[assets]);
  const journalBack=useRef<(() => boolean)|undefined>(undefined);
  const goBack = () => {
    if (page==='journal' && journalBack.current?.()) return;
    if (history.length > 1) setHistory(stack=>stack.slice(0,-1));
    else back();
  };
  const {width,fontScale} = useWindowDimensions();
  const stats = useMemo(()=>indicators(home,today), [home.stock,home.documents,today]);
  const journal = home.garage ?? blankJournal;
  const dashboard=active && page==='dashboard';
  const reminders = useMemo(()=>dashboard ? serviceDues(journal,today).filter(d=>d.status==='due'||d.status==='soon') : [],[dashboard,journal,today]);
  const activeItems = useMemo(()=>home.stock.items.filter(i=>!i.archived),[home.stock.items]);
  useEffect(()=>{
    if (!active) return;
    const listener = BackHandler.addEventListener('hardwareBackPress',()=>{
      goBack();
      return true;
    });
    return ()=>listener.remove();
  },[active,history,back]);
  const tiles: [string,number,Symbol,string,HomeRoute['page'],string][] = [
    ['Lejárt határidő',stats.overdue,'calendar-alert',c.red,'deadlines','overdue'],
    ['90 napon belül lejár',stats.soon,'calendar-clock-outline',c.warn,'deadlines','soon'],
    ['Elfogyott',stats.out,'package-variant',c.red,'items','empty'],
    ['Minimumon vagy alatta',stats.low,'battery-low',c.warn,'items','low'],
    ['Beszerzendő',stats.needed,'cart-outline',c.blue,'requests','needed'],
    ['Átvételre vár',stats.ordered,'truck-outline',c.mint,'requests','ordered'],
  ];
  return <SafeAreaView style={s.sheet} edges={['top','left','right']}>
    <View style={s.sheetInner}>
      <View style={s.sheetHead}>
        <Button label="Vissza" icon="arrow-left" iconOnly onPress={goBack}/>
        <Text style={[s.title,s.flex]}>{pages[page]}</Text>
        {page!=='alerts' && <Button label="Otthoni értesítések" icon="bell-outline" iconOnly
          tone={notifications.warning?'danger':'normal'} onPress={()=>push({page:'alerts'})}/>}
      </View>
      {history.map(({page,filter,focusId},index) => {
        const key = [page,filter,focusId,index].join('/');
        return <Layer key={key} visible={index===history.length-1 && active}>
        {page==='dashboard' ? <ScrollView contentContainerStyle={s.list}>
        <FavoriteGroups groups={home.groups} open={push}/>
        {notifications.warning && <Pressable accessibilityRole="button" onPress={()=>push({page:'alerts'})} style={[styles.tile,s.row]}>
          <Icon name="bell-alert-outline" color={c.warn} size={22}/>
          <Text style={[s.flex,s.note,{color:c.warn}]}>{notifications.status}</Text>
          <Icon name="chevron-right" color={c.warn} size={20}/>
        </Pressable>}
        <Pressable accessibilityRole="button" style={[styles.tile,s.row,styles.shortcut]} onPress={()=>push({page:'journal'})}>
          <Icon name="notebook-outline" size={25} color={reminders.length?c.warn:c.mint}/>
          <View style={s.flex}>
            <Text style={s.name}>Napló és karbantartás</Text>
            <Text style={s.note}>{reminders.length
              ? reminders.length+' aktuális vagy közelgő terv'
              : journal.entries.length ? journal.entries.length+' bejegyzés · '+journal.vehicles.length+' téma' : 'Saját témák, járművek és előzmények'}</Text>
          </View>
          <Icon name="chevron-right" size={22} color={c.mint}/>
        </Pressable>
        <Text style={[s.label,{color:c.mint}]}>Áttekintés · {today}</Text>
        <View style={styles.grid}>
          {tiles.map(([label,count,icon,tint,target,filter])=>{
            const color = count ? tint : c.muted;
            return <Pressable key={filter} accessibilityRole="button" onPress={()=>push({page:target,filter})}
              style={({pressed})=>[styles.tile,styles.stat,(width/fontScale<345)&&{width:'100%'},pressed&&styles.pressed]}>
              <View style={s.row}>
                <Icon name={icon} color={color} size={22}/>
                <Text style={[s.value,{color}]}>{count}</Text>
              </View>
              <Text style={s.label}>{label}</Text>
            </Pressable>;
          })}
        </View>
        <Text style={[s.label,{color:c.mint,marginTop:8}]}>Nyilvántartások</Text>
        {sections.map(([key,icon,hint])=><Pressable key={key} accessibilityRole="button"
          style={({pressed})=>[s.row,styles.tile,pressed&&styles.pressed]} onPress={()=>push({page:key})}>
          <Icon name={icon} color={c.mint} size={24}/>
          <View style={s.flex}>
            <Text style={s.name}>{pages[key]}</Text>
            <Text style={s.note}>{hint}</Text>
          </View>
          <Icon name="chevron-right" color={c.muted} size={20}/>
        </Pressable>)}
        <Button label="Bevásárlólista megnyitása" icon="cart-outline" onPress={()=>openShopping()}/>
        <Pressable accessibilityRole="button" style={[styles.tile,s.row]} onPress={()=>push({page:'alerts'})}>
          <Icon name="bell-outline" color={notifications.warning?c.warn:c.blue} size={22}/>
          <View style={s.flex}><Text style={s.label}>Értesítések</Text>
            <Text style={s.note}>{notifications.warning ? 'Engedélyek és javítás' : notifications.status}</Text></View>
          <Icon name="chevron-right" color={c.muted} size={20}/>
        </Pressable>
      </ScrollView> : page==='alerts' ?
        <NotificationSettings prefs={home.alerts} save={savePreferences} notifications={notifications}/>
        : page==='groups' ? <GroupsScreen data={ledger} today={today} apply={applyGroup} applyStock={applyStock}
          focusId={focusId} open={push} back={goBack}/>
        : page==='journal' ? <JournalScreen backRef={journalBack} garage={journal} today={today} focusId={focusId}
          apply={applyJournal} calendar={calendar} statuses={notifications.journalStatus}/>
        : page==='deadlines' ? <DeadlineScreen key={key} state={home.documents} today={today} filter={filter}
          statuses={notifications.deadlineStatus} calendar={calendar} focusId={focusId} expenses={expenses} items={activeItems} apply={applyDeadline}/>
        : <StockScreen key={key} page={page} filter={filter} focusId={focusId}
          stock={home.stock} expenses={expenses} shopping={shopping} today={today} apply={applyStock}
          assetDates={assetDates} openShopping={openShopping}
          openItemsAt={openItemsAt} openRequest={openRequest} openDeadline={openDeadline}/>}
        </Layer>;
      })}
    </View>
  </SafeAreaView>;
}

// A fedett lista megőrzi a görgetést, szűrőket és űrlapokat. Csak visszatéréskor frissítjük.
const Layer = React.memo(function Layer({visible,children}:React.PropsWithChildren<{visible:boolean}>) {
  return <View style={visible?s.flex:[StyleSheet.absoluteFill,{opacity:0}]}
    pointerEvents={visible?'auto':'none'} accessibilityElementsHidden={!visible}
    importantForAccessibility={visible?'auto':'no-hide-descendants'}>{children}</View>;
}, (prev,next)=>!prev.visible && !next.visible);

const styles = StyleSheet.create({
  tile:cardBase,
  shortcut:{borderColor:'#255658',backgroundColor:'#0e2833'},
  grid:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',rowGap:9},
  stat:{width:'48.6%',gap:4},
  pressed:{backgroundColor:c.elevated},
});
