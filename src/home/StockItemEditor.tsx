import React, { useState } from 'react';
import { Text, View } from 'react-native';
import {
  conditions, InventoryItem, parseQuantity, saveCategory, saveItem, saveLocation, StockData,
  stockCategories, units, moveStock, relocate, deleteCategory, deleteLocation, StorageLocation,
} from './stock';
import { AssetDates, id, validDay } from './types';
import { Button, colors, Field, Fold, Form, inputNumber, Option, optionsOf, Pick, qty, s, Toggle } from './StockControls';

export type EditorProps = {
  close: () => void;
  apply: (change: (data: StockData) => StockData, dates?: AssetDates) => boolean;
};

export function price(value: string) {
  const cleaned = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!cleaned) return undefined;
  if (!/^\d+(?:\.\d{1,3})?$/.test(cleaned) || Number(cleaned) > 999999999999) {
    throw new Error('Az ár 0 és 999 999 999 999 Ft között lehet, legfeljebb három tizedesjeggyel.');
  }
  return Number(cleaned);
}
const customUnit = '__unit__';
export function UnitPick({ unit, set }: { unit: string; set: (unit: string) => void }) {
  const [custom, setCustom] = useState(!units.includes(unit));
  return <View style={s.stack}>
    <Pick label="Mértékegység" options={[...optionsOf(units), { value: customUnit, label: 'Egyedi egység' }]}
      value={custom ? customUnit : unit} set={v => {
        setCustom(v === customUnit);
        set(v === customUnit ? '' : v);
      }} />
    {custom && <Field label="Egyedi mértékegység" value={unit} set={set} placeholder="pl. tégely" maxLength={40} />}
  </View>;
}

const optional = (value: string) => value.trim() || undefined;
function optionalDay(value: string, label: string) {
  if (value && !validDay(value)) throw new Error(label + ' mezőben valós dátumot adj meg ÉÉÉÉ-HH-NN formában.');
  return value || undefined;
}

export function StockItemEditor({ item, dates, locations, categories, initialLocation, apply, close }: EditorProps & {
  item?: InventoryItem; dates?: AssetDates; locations: Option[]; categories: string[]; initialLocation?: string;
}) {
  const [kind, setKind] = useState<InventoryItem['kind']>(item?.kind ?? 'consumable');
  const consumable = kind === 'consumable';
  const [monitor, setMonitor] = useState(item?.monitor ?? true);
  const [notify, setNotify] = useState(item?.notify ?? true);
  const [auto, setAuto] = useState(item?.autoList ?? false);
  const [newCategory, addCategory] = useState(false);
  const [newLocation, addLocation] = useState(false);
  const [draft, update] = useState({
    title: item?.title ?? '', quantity: inputNumber(item?.quantity ?? 1), unit: item?.unit ?? 'db',
    minimum: inputNumber(item?.minimum ?? 0), target: inputNumber(item?.target ?? 1), packSize: inputNumber(item?.packSize),
    category: item?.category ?? 'Egyéb', categoryName: '', locationId: item?.locationId ?? initialLocation ?? '', locationName: '',
    brand: item?.brand ?? '', model: item?.model ?? '', barcode: item?.barcode ?? '', note: item?.note ?? '',
    purchaseDate: item?.purchaseDate ?? '', purchasePrice: inputNumber(item?.purchasePrice),
    lastUnitPrice: inputNumber(item?.lastUnitPrice), lastPurchaseDate: item?.lastPurchaseDate ?? '',
    store: item?.store ?? '', url: item?.url ?? '', manufacturer: item?.manufacturer ?? '',
    condition: item?.condition ?? 'Használatban', frequency: item?.maintenanceFrequency ?? '',
    warrantyStart: dates?.warrantyStart ?? '', warrantyEnd: dates?.warrantyEnd ?? '', maintenance: dates?.maintenance ?? '',
  });
  const bind = (key: keyof typeof draft) => ({
    value: draft[key], set: (v: string) => update(current => ({ ...current, [key]: v })),
  });

  function submit() {
    const unit = draft.unit.trim();
    const itemId = item?.id ?? id();
    const linkedDates = consumable ? undefined : {
      itemId, warrantyId: dates?.warrantyId, maintenanceId: dates?.maintenanceId,
      warrantyStart: optionalDay(draft.warrantyStart, 'A garancia kezdete'),
      warrantyEnd: optionalDay(draft.warrantyEnd, 'A garancia lejárata'),
      maintenance: optionalDay(draft.maintenance, 'A karbantartás'),
    };
    const quantity = parseQuantity(draft.quantity, unit);
    const minimum = consumable && monitor ? parseQuantity(draft.minimum, unit) : item?.minimum ?? 0;
    const target = consumable && monitor ? parseQuantity(draft.target, unit) : item?.target ?? 1;
    const packSize = consumable && monitor
      ? draft.packSize.trim() ? parseQuantity(draft.packSize, unit) : undefined
      : item?.packSize;
    if (consumable && monitor && target <= minimum) {
      throw new Error('A célkészlet legyen nagyobb a minimumkészletnél.');
    }
    const input = {
      id: item?.id, kind, title: draft.title.trim(), unit, quantity, minimum, target, packSize,
      monitor: consumable && monitor, notify: consumable && notify, autoList: consumable && monitor && auto,
      category: newCategory ? draft.categoryName.trim() : draft.category,
      locationId: draft.locationId || undefined,
      brand: optional(draft.brand), model: optional(draft.model), barcode: optional(draft.barcode),
      note: optional(draft.note), store: optional(draft.store), url: optional(draft.url),
      purchaseDate: optionalDay(draft.purchaseDate, 'A beszerzés dátuma'), purchasePrice: price(draft.purchasePrice),
      ...(consumable ? {
        lastPurchaseDate: optionalDay(draft.lastPurchaseDate, 'Az utolsó beszerzés dátuma'),
        lastUnitPrice: price(draft.lastUnitPrice),
      } : {
        manufacturer: optional(draft.manufacturer), condition: optional(draft.condition),
        maintenanceFrequency: optional(draft.frequency),
      }),
    };
    return apply(data => {
      if (newCategory) data = saveCategory(data, draft.categoryName);
      if (newLocation) {
        data = saveLocation(data, { name: draft.locationName, parentId: input.locationId });
        const added = data.stock.locations.find(loc =>
          loc.parentId === input.locationId && loc.name === draft.locationName.trim());
        if (!added) throw new Error('Az új tárolási hely nem található.');
        return saveItem(data, { ...input, locationId: added.id }, itemId);
      }
      return saveItem(data, input, itemId);
    }, linkedDates);
  }

  return <Form title={item ? 'Tétel szerkesztése' : 'Új leltári tétel'} close={close} submit={submit}>
    {item ? <Text style={s.note}>{consumable ? 'Fogyóeszköz' : 'Tartós tárgy'} · {item.unit}</Text> :
      <View style={s.wrap}>
        <Button label="Fogyóeszköz" icon="basket-outline" tone={consumable ? 'accent' : 'normal'}
          grow onPress={() => setKind('consumable')} />
        <Button label="Tartós tárgy" icon="cube-outline" tone={consumable ? 'normal' : 'accent'}
          grow onPress={() => setKind('durable')} />
      </View>}
    <Field label="Megnevezés" placeholder={consumable ? 'pl. Fogkrém' : 'pl. Fúrógép'} maxLength={160} {...bind('title')} />
    <View style={[s.wrap, { alignItems: 'flex-start' }]}>
      <View style={s.grow}>
        <Field label={item ? 'Készlet (' + draft.unit + ')' : 'Nyitókészlet'} keyboardType="decimal-pad" {...bind('quantity')} />
      </View>
      {!item && <View style={s.grow}><UnitPick unit={draft.unit} set={bind('unit').set} /></View>}
    </View>
    {item && <Text style={s.meta}>A mennyiség változása készletkorrekcióként kerül a naplóba. A mértékegység és a típus végleges.</Text>}
    {consumable && <View style={s.inset}>
      <Toggle label="Készletfigyelés" hint="A minimum elérésekor beszerzési javaslat készül."
        value={monitor} set={setMonitor} />
      {monitor && <>
        <View style={[s.wrap, { alignItems: 'flex-start' }]}>
          <View style={s.grow}><Field label="Minimum" keyboardType="decimal-pad" {...bind('minimum')} /></View>
          <View style={s.grow}><Field label="Célkészlet" keyboardType="decimal-pad" {...bind('target')} /></View>
        </View>
        <Toggle label="Automatikusan a bevásárlólistára" value={auto} set={setAuto} />
        <Toggle label="Értesítést kérek" value={notify} set={setNotify} />
        <Field label="Kiszerelés" placeholder="Opcionális" keyboardType="decimal-pad" {...bind('packSize')} />
        <Text style={s.meta}>A javasolt mennyiséget egész kiszerelésekre kerekítjük felfelé.</Text>
      </>}
    </View>}
    {newCategory ? <View style={s.stack}>
      <Field label="Saját kategória neve" maxLength={100} {...bind('categoryName')} />
      <Button label="Korábbi kategória választása" icon="chevron-left" onPress={() => addCategory(false)} />
    </View> : <Pick label="Kategória" options={optionsOf([...stockCategories, ...categories])} {...bind('category')}
      create={{ label: 'Új kategória', onPress: () => addCategory(true) }} />}
    <View style={s.stack}>
      <Pick label={newLocation ? 'Az új hely szülője' : 'Tárolási hely'} empty={newLocation ? 'Legfelső szint' : 'Nincs megadva'}
        options={locations} {...bind('locationId')}
        create={newLocation ? undefined : { label: 'Új tárolási hely', onPress: () => addLocation(true) }} />
      {newLocation && <>
        <Field label="Új hely neve" maxLength={100} {...bind('locationName')} />
        <Button label="Új hely elvetése" icon="close" onPress={() => addLocation(false)} />
      </>}
    </View>
    {!consumable && <>
      <Pick label="Állapot" options={optionsOf(conditions)} empty="Nincs megadva" {...bind('condition')} />
      <Fold label="Garancia és karbantartás">
        <Text style={s.note}>A lejárat és a karbantartás megjelenik a határidők között. A dátum törlése archiválja a kapcsolt határidőt.</Text>
        <Field label="Garancia kezdete" date {...bind('warrantyStart')} />
        <Field label="Garancia lejárata" date {...bind('warrantyEnd')} />
        <Field label="Következő karbantartás" date {...bind('maintenance')} />
        <Field label="Karbantartási gyakoriság" placeholder="pl. Félévente" {...bind('frequency')} />
      </Fold>
    </>}
    <Fold label="Beszerzés és árak">
      <Text style={s.note}>Ezek az adatok csak a leltárhoz tartoznak. A pénzügyi kimutatásba a vásárlásnál megadott ár kerül.</Text>
      <Field label="Beszerzés dátuma" date {...bind('purchaseDate')} />
      <Field label="Beszerzési ár (Ft)" keyboardType="decimal-pad" {...bind('purchasePrice')} />
      <Field label="Üzlet, beszerzési hely" {...bind('store')} />
      {consumable && <>
        <Field label="Utolsó beszerzés dátuma" date {...bind('lastPurchaseDate')} />
        <Field label={'Utolsó egységár (Ft/' + draft.unit + ')'} keyboardType="decimal-pad" {...bind('lastUnitPrice')} />
      </>}
    </Fold>
    <Fold label="Termékadatok és megjegyzés">
      <Field label="Márka" {...bind('brand')} />
      {!consumable && <Field label="Gyártó" {...bind('manufacturer')} />}
      <Field label={consumable ? 'Típus' : 'Modellszám'} {...bind('model')} />
      <Field label="Vonalkód" autoCapitalize="none" {...bind('barcode')} />
      <Field label="Termék weboldala" keyboardType="url" autoCapitalize="none" placeholder="https://" maxLength={2000} {...bind('url')} />
      <Field label="Megjegyzés" multiline maxLength={2000} {...bind('note')} />
    </Fold>
  </Form>;
}

export type EditMovement = Parameters<typeof moveStock>[2] | 'Áthelyezés';
export function MovementEditor({ item, kind, locations, apply, close }: EditorProps & {
  item: InventoryItem; kind: EditMovement; locations: Option[];
}) {
  const transfer = kind === 'Áthelyezés';
  const correction = kind === 'Készletkorrekció';
  const [amount, setAmount] = useState(correction ? inputNumber(item.quantity) : '1');
  const [location, setLocation] = useState(item.locationId || '');
  const [note, setNote] = useState('');
  function submit() {
    if (kind === 'Áthelyezés') {
      if (location === (item.locationId || '')) throw new Error('Válassz másik tárolási helyet.');
      return apply(data => relocate(data, item.id, location || undefined, optional(note)));
    }
    return apply(data => moveStock(data, item.id, kind, parseQuantity(amount, item.unit), optional(note)));
  }
  return <Form title={kind} danger={kind === 'Selejtezés'} close={close} submit={submit}>
    <View style={s.inset}>
      <Text style={s.name}>{item.title}</Text>
      <Text style={s.note}>Jelenlegi készlet · {qty(item.quantity, item.unit)}</Text>
    </View>
    {transfer ? <Pick label="Új tárolási hely" value={location} set={setLocation} options={locations} empty="Nincs megadva" /> :
      <Field label={(correction ? 'Új készlet' : 'Mennyiség') + ' (' + item.unit + ')'}
        value={amount} set={setAmount} keyboardType="decimal-pad" />}
    <Field label="Megjegyzés" maxLength={2000} multiline value={note} set={setNote} />
  </Form>;
}

export function LocationEditor({ location, initialParent, remove, locations, apply, close }: EditorProps & {
  location?: StorageLocation; initialParent?: string; remove?: boolean; locations: Option[];
}) {
  const [name, setName] = useState(location?.name || '');
  const [parent, setParent] = useState(location?.parentId ?? initialParent ?? '');
  const title = remove ? 'Tárolási hely törlése' : location ? 'Tárolási hely szerkesztése' : 'Új tárolási hely';
  return <Form title={title} close={close} danger={remove} save={remove ? 'Törlés' : 'Mentés'}
    submit={() => apply(data => remove && location ? deleteLocation(data, location.id, parent || undefined)
      : saveLocation(data, { id: location?.id, name, parentId: parent || undefined }))}>
    {remove ? <>
      <Text style={s.title}>{location?.name}</Text>
      <Text style={s.note}>A közvetlenül itt lévő tárgyak és alhelyek a választott helyre kerülnek. Ha nem választasz helyet, az alhelyek önállóvá válnak, a tárgyak helye üres lesz.</Text>
    </> : <Field label="Hely neve" value={name} set={setName} maxLength={100} />}
    <Pick label={remove ? 'Áthelyezés ide' : 'Szülőhely'} value={parent} set={setParent}
      empty={remove ? 'Hely nélkül' : 'Legfelső szint'} options={locations} />
  </Form>;
}

export function CategoryEditor({ categories, apply, close }: EditorProps & { categories: string[] }) {
  const [old, select] = useState('');
  const [name, setName] = useState('');
  const [remove, setRemove] = useState(false);
  return <Form title="Saját kategóriák" close={close} danger={remove} save={remove ? 'Törlés' : 'Mentés'}
    submit={() => apply(data => remove ? deleteCategory(data, old) : saveCategory(data, name, old || undefined))}>
    <Pick label="Kategória" value={old} options={optionsOf(categories)} empty="Új kategória"
      set={v => { select(v); setName(v); setRemove(false); }} />
    {!remove && <Field label="Kategória neve" value={name} set={setName} maxLength={100} />}
    {!!old && <Toggle label="Kategória törlése" value={remove} set={setRemove} />}
    {remove && <Text style={[s.note, { color: colors.warn }]}>A kategória törlése után a hozzá tartozó tárgyak az Egyéb kategóriába kerülnek.</Text>}
  </Form>;
}
