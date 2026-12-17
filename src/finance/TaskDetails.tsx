import React, { useState } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Task } from '../../App';
import { Button, colors, Field, s } from '../home/StockControls';
import { money } from '../home/types';
import { periodDraft, preparePeriod } from './billingPeriods';
import { hasSeries, recordedPayments, type DeleteTarget } from './taskEdit';

type Props = {
  root: Task;
  periods: Task[];
  year: number;
  close: () => void;
  addId: () => string;
  editRoot: () => void;
  reappearance: string;
  save: (period: Task, editing?: Task) => void;
  requestDelete: (target: DeleteTarget) => void;
};

function range(t: Task, year: number) {
  const { start, end } = periodDraft(t, year);
  return end && start !== end ? start+' – '+end : start;
}

function PeriodForm({ root, periods, year, addId, save, editing, switchTo, cancel }:
  Pick<Props,'root'|'periods'|'year'|'addId'|'save'> & {
    editing?: Task; switchTo: (task: Task)=>void; cancel: ()=>void;
  }) {
  const [draft,setDraft] = useState(() => editing ? periodDraft(editing,root.dueYear ?? year) : {start:'',end:'',amount:''});
  const [problem,setProblem] = useState<{error:string;conflict?:Task}>();
  const [review,setReview] = useState<{period:Task;redistributed:boolean}>();
  const change = (key: keyof typeof draft) => (value: string) => {
    setDraft(old => ({...old,[key]:value}));
    setProblem(undefined);
  };
  const submit = () => {
    Keyboard.dismiss();
    const result = preparePeriod(root, periods, draft, editing, editing?.id ?? addId(), new Date().toISOString(), year);
    if ('error' in result) setProblem(result);
    else if (editing) setReview(result);
    else save(result.period);
  };
  const conflict = problem?.conflict;
  if (review && editing) return <View style={s.card}>
    <Text style={s.name}>Időszak módosítása?</Text>
    <Text style={s.note}>Eredeti: {range(editing,root.dueYear ?? year)} · {money(editing.amount)}</Text>
    <Text style={s.label}>Javított: {range(review.period,year)} · {money(review.period.amount)}</Text>
    <Text style={s.note}>{review.redistributed
      ? 'A javított teljes összegből újraszámoljuk a befizetett részleteket. Az eredeti fizetési időpont megmarad.'
      : 'A terv változik. A már rögzített befizetések, törlések és visszavonások megmaradnak. Az új hónapok rendezetlenek.'}</Text>
    <Button label="Módosítások mentése" tone="primary" onPress={()=>save(review.period,editing)}/>
    <Button label="Vissza a szerkesztéshez" onPress={()=>setReview(undefined)}/>
  </View>;
  return <View style={s.stack}>
    <Text style={s.name}>{editing ? 'Időszak szerkesztése' : 'Új elszámolási időszak'}</Text>
    <Text style={s.note}>Egy hónap egy időszakhoz tartozhat. A tört hónap is teljes hónapnak számít.</Text>
    <Field date label="Kezdő dátum" value={draft.start} set={change('start')}/>
    <Field date label="Záró dátum (opcionális)" value={draft.end} set={change('end')}/>
    <Field label="Teljes összeg (Ft)" value={draft.amount} set={change('amount')} keyboardType="numeric"
      placeholder={String(editing?.amount ?? root.amount ?? 0)}/>
    {problem && <View style={s.error}>
      <Text accessibilityLiveRegion="polite" style={[s.note,{color:colors.red}]}>{problem.error}</Text>
      {conflict && conflict !== root && <>
        <Text style={s.label}>{range(conflict,root.dueYear ?? year)} · {money(conflict.amount)}</Text>
        <Button label="Meglévő időszak szerkesztése" icon="pencil-outline" onPress={()=>switchTo(conflict)}/>
      </>}
    </View>}
    {!editing && <Text style={s.note}>A teljes időszakot fizetettként rögzítjük, havi részletekre bontva.</Text>}
    <Button label={editing ? 'Módosítások áttekintése' : 'Időszak rögzítése fizetettként'} tone="primary" onPress={submit}/>
    <Button label="Mégse" onPress={cancel}/>
  </View>;
}

export default function TaskDetails(props: Props) {
  const {root,periods,year,close,editRoot,requestDelete,save} = props;
  const [editor,setEditor] = useState<{editing?:Task}>();
  const series = hasSeries(root,periods);
  const back = editor ? ()=>setEditor(undefined) : close;
  return <Modal visible animationType="slide" onRequestClose={back} statusBarTranslucent>
    <SafeAreaView style={s.sheet}>
      <KeyboardAvoidingView style={s.sheetInner} behavior={Platform.OS==='ios'?'padding':Platform.OS==='android'?'height':undefined}>
        <View style={s.sheetHead}>
          <Text style={[s.title,s.flex]} accessibilityRole="header">{editor?'Elszámolás':'Részletek'}</Text>
          <Button icon="close" iconOnly label={editor?'Szerkesztés bezárása':'Bezárás'} onPress={back}/>
        </View>
        {editor ?
          <ScrollView style={s.flex} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <Text style={s.label}>{root.title}</Text>
            <PeriodForm {...props} key={editor.editing ? 'edit:'+editor.editing.id : 'new'} editing={editor.editing}
              switchTo={editing=>setEditor({editing})} cancel={back}
              save={(period,editing)=>{save(period,editing);setEditor(undefined);}}/>
          </ScrollView>
          : <FlatList style={s.flex} contentContainerStyle={s.body}
            data={periods} keyExtractor={task=>task.id}
            ListHeaderComponent={<View style={s.stack}>
              <Text style={s.name}>{root.title}</Text>
              <View style={s.card}>
                <Text style={[s.meta,{color:colors.mint}]}>{series?'Alaptétel':'Egyszeri tétel'}</Text>
                <Text style={s.label}>{range(root,year)}{root.recurrence?' · '+root.recurrence:''}</Text>
                {root.itemType!=='reminder' && <Text style={s.name}>{money(root.amount)}</Text>}
                {!!root.note && <Text style={s.note}>{root.note}</Text>}
                {root.recurrence && <Text style={s.note}>Újra aktuális: {props.reappearance}</Text>}
                <Button label={series?'Alaptétel szerkesztése':'Tétel szerkesztése'} icon="pencil-outline" onPress={editRoot}/>
              </View>
              {root.itemType!=='reminder' && root.recurrence==='havi' &&
                <Button label="Új időszak hozzáadása" tone="primary" icon="plus" onPress={()=>setEditor({})}/>}
              {!!periods.length && <Text style={s.label}>Kapcsolódó időszakok ({periods.length})</Text>}
            </View>}
            renderItem={({item})=>{
              const label = range(item, root.dueYear ?? year);
              return <View style={s.card}>
                <Text style={s.label}>{label}</Text>
                <Text style={s.name}>{money(item.amount)}</Text>
                <Text style={s.note}>{recordedPayments(item)} rögzített befizetés</Text>
                <Button label="Időszak szerkesztése" a11y={'Időszak szerkesztése: '+label}
                  icon="pencil-outline" onPress={()=>setEditor({editing:item})}/>
                <Button label="Csak ezt az időszakot törlöm" a11y={'Időszak törlése: '+label}
                  tone="danger" onPress={()=>requestDelete({kind:'period',task:item})}/>
              </View>;
            }}
            ListFooterComponent={<View style={s.divider}>
              <Button label={series?'Teljes sorozat törlése':'Tétel törlése'} icon="trash-can-outline"
                tone="danger" onPress={()=>requestDelete({kind:'series',task:root})}/>
            </View>}/>
        }
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}
