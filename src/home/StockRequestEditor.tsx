import React, { useState } from 'react';
import { Text, View } from 'react-native';
import {
  InventoryItem, isOpen, parseQuantity, Procurement, receive, remaining, requestAction,
  saveRequest, StockState,
} from './stock';
import { money, validDay } from './types';
import { Button, colors, Field, Form, inputNumber, Option, Pick, qty, s } from './StockControls';
import { EditorProps, price, UnitPick } from './StockItemEditor';

const destinations = [
  { value: 'suggest', label: 'Javasolt' },
  { value: 'list', label: 'Bevásárlólistára' },
  { value: 'order', label: 'Megrendelve' },
];

export function RequestEditor({ request, initial, stock, itemOptions, apply, close }: EditorProps & {
  request?: Procurement; initial?: InventoryItem; stock: StockState; itemOptions: Option[];
}) {
  const [itemId, setItemId] = useState(initial?.id ?? request?.itemId ?? '');
  const item = itemId ? stock.items.find(i => i.id === itemId) : undefined;
  const [title, setTitle] = useState(request?.title ?? '');
  const [customUnit, setUnit] = useState('db');
  const unit = item?.unit ?? request?.unit ?? customUnit;
  const [amount, setAmount] = useState(inputNumber(request?.quantity ?? initial?.packSize ?? 1));
  const [cost, setCost] = useState(inputNumber(request ? request.unitPrice : initial?.lastUnitPrice));
  const [destination, setDestination] = useState('suggest');
  const pending = !request && item && stock.requests.filter(r => r.itemId === item.id && isOpen(r));
  const estimate = Number(amount.replace(',', '.')) * Number(cost.replace(/\s/g, '').replace(',', '.'));

  function select(key: string) {
    const next = stock.items.find(i => i.id === key);
    setItemId(key);
    setAmount(inputNumber(next?.packSize ?? 1));
    setCost(inputNumber(next?.lastUnitPrice));
  }
  function submit() {
    const quantity = parseQuantity(amount, unit);
    const unitPrice = price(cost);
    return apply(data => {
      const updated = saveRequest(data, {
        id: request?.id, itemId: itemId || undefined, title, quantity, unit, unitPrice,
      });
      if (request || (destination !== 'list' && destination !== 'order')) return updated;
      const previous = new Set(data.stock.requests.map(r => r.id));
      const created = updated.stock.requests.find(r => !r.automatic && !previous.has(r.id));
      if (!created) throw new Error('A beszerzést nem sikerült létrehozni.');
      return requestAction(updated, created.id, destination);
    });
  }
  return <Form title={request ? 'Igény szerkesztése' : 'Új beszerzési igény'} close={close} submit={submit}>
    {request ? <View style={s.inset}>
      <Text style={s.name}>{request.title}</Text>
      {request.received > 0 && <Text style={s.note}>Már átvéve · {qty(request.received, unit)}</Text>}
      {request.automatic && <Text style={s.note}>A mennyiség átírásával kézi igény lesz belőle. A készlet változásakor már nem igazodik automatikusan a célkészlethez.</Text>}
      {request.listed && <Text style={s.note}>A mennyiség módosításakor a bevásárlólistán újra meg kell adni az árat.</Text>}
    </View> : <>
      <Pick label="Leltári tétel" value={itemId} set={select} options={itemOptions} empty="Leltártól független igény" />
      {item ? <Text style={s.note}>Készleten · {qty(item.quantity, item.unit)}</Text> : <>
        <Field label="Megnevezés" placeholder="Mit szeretnél beszerezni?" maxLength={160} value={title} set={setTitle} />
        <UnitPick unit={customUnit} set={setUnit} />
      </>}
      {!!pending && pending.length > 0 && <Text style={[s.note, { color: colors.warn }]}>
        Már van {pending.length} nyitott igény ehhez a tételhez. A mostani külön beszerzésként kerül be.
      </Text>}
      <Pick label="Kezdő állapot" value={destination} options={destinations} set={setDestination} />
    </>}
    <Field label={'Igényelt összmennyiség (' + unit + ')'} keyboardType="decimal-pad" value={amount} set={setAmount} />
    <Field label={'Becsült egységár (Ft/' + unit + ')'} placeholder="Opcionális" keyboardType="decimal-pad" value={cost} set={setCost} />
    <View style={s.inset}>
      {!!cost.trim() && Number.isFinite(estimate) && estimate >= 0 &&
        <Text style={s.label}>Becsült összeg · {money(estimate)}</Text>}
      <Text style={s.note}>Az igény és a rendelés nem változtatja a készletet. Tényleges költséget átvételkor adhatsz meg.</Text>
    </View>
  </Form>;
}

export type RequestOperation = 'order' | 'cancel' | 'defer' | 'receive';
const labels = {
  receive: ['Átvétel', 'Átvettem'],
  order: ['Rendelés rögzítése', 'Megrendelve'],
  cancel: ['Igény törlése', 'Törlés'],
  defer: ['Beszerzés halasztása', 'Halasztás'],
};

export function RequestActionEditor({ action, request, today, listedAmount, packSize, apply, close }: EditorProps & {
  action: RequestOperation; request: Procurement; today: string; listedAmount?: number; packSize?: number;
}) {
  const [date, setDate] = useState(action === 'defer' ? '' : today);
  const [quantity, setQuantity] = useState(inputNumber(remaining(request)));
  const [cost, setCost] = useState(inputNumber(listedAmount));
  const [title, save] = labels[action];
  const choose=(value:string)=>{
    setQuantity(value);
    // A teljes vásárlás ára nem használható fel egy kisebb részátvételhez.
    if (value!==quantity) setCost('');
  };
  function submit() {
    if (action !== 'receive') {
      return apply(data => requestAction(data, request.id, action, action === 'defer' ? date : undefined));
    }
    const count = parseQuantity(quantity, request.unit);
    const amount = price(cost);
    if (!validDay(date) || date > today) throw new Error('A vásárlás napja mai vagy korábbi érvényes dátum legyen.');
    return apply(data => receive(data, request.id, count, amount, date, request.received));
  }
  return <Form title={title} save={save} danger={action === 'cancel'} close={close} submit={submit}>
    <View style={s.inset}>
      <Text style={s.name}>{request.title}</Text>
      <Text style={s.note}>Hátralévő mennyiség · {qty(remaining(request), request.unit)}</Text>
    </View>
    {action === 'receive' ? <>
      <Field label={'Most átvett mennyiség (' + request.unit + ')'} value={quantity} set={choose} keyboardType="decimal-pad" />
      {!!packSize && packSize!==1 && <View style={s.wrap}>
        <Button label={'1 '+request.unit} disabled={remaining(request)<1} onPress={()=>choose('1')}/>
        <Button label={'1 csomag ('+qty(packSize,request.unit)+')'} icon="package-variant-closed"
          disabled={remaining(request)<packSize} onPress={()=>choose(inputNumber(packSize))}/>
      </View>}
      <Text style={s.meta}>Ha kevesebbet vettél át, a fennmaradó mennyiség nyitva marad.</Text>
      <Field label="Most fizetett teljes összeg (Ft)" value={cost} set={setCost} keyboardType="number-pad" placeholder="Opcionális" />
      <Field label="Vásárlás dátuma" date value={date} set={setDate} />
      <Text style={s.note}>{request.itemId ? 'Az átvétel növeli a készletet.' : 'Ez az igény nincs leltári tételhez kötve.'} A vásárlási előzményekben visszavonhatod. Ár nélkül nem keletkezik kiadás.</Text>
    </> : <>
      {action === 'order' && <Text style={s.note}>A rendelés a még át nem vett tételek közé kerül. Amikor megérkezik, rögzítsd az átvételt.</Text>}
      {action === 'defer' && <>
        <Field label="Újra aktuális ettől a naptól" date value={date} set={setDate} />
        <Text style={s.note}>A megadott naptól újra megjelenik a beszerzendő tételek között.</Text>
      </>}
      {action === 'cancel' && <>
        <Text style={s.note}>A fennmaradó igény lezárul, a korábbi átvételek és a készlet változatlanok maradnak.</Text>
        {(request.automatic || !!request.overrideCycle) && <Text style={s.note}>Új javaslat akkor készül, ha a készlet a minimum fölé emelkedik, majd újra eléri azt.</Text>}
      </>}
      {request.listed && <Text style={[s.note, { color: colors.warn }]}>A nyitott tétel lekerül a bevásárlólistáról.</Text>}
    </>}
  </Form>;
}
