import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import {
  archiveItem, effectiveStatus, InventoryItem, isLow, isNeeded, isOpen, isOrdered,
  movementKinds, Procurement, remaining, requestAction, requestStatuses,
  stockAlerts, stockCategories, StockData, StockMovement, StorageLocation, undoMovement,
} from './stock';
import { AssetDates, Expense, money } from './types';
import { Button, colors, errorText, Form, Option, optionsOf, Pick, plain, qty, s, Search } from './StockControls';
import { CategoryEditor, EditorProps, LocationEditor, MovementEditor, StockItemEditor } from './StockItemEditor';
import { RequestActionEditor, RequestEditor } from './StockRequestEditor';
import { Editor, ItemCard, LocationCard, MovementCard, PurchaseSummary, RequestCard } from './StockCards';
import { stockStep } from './groupActions';

type Page = 'items' | 'requests' | 'locations' | 'movements';
type Props = StockData & Pick<EditorProps, 'apply'> & {
  page: Page; filter?: string; focusId?: string; today: string; expenses: Expense[];
  assetDates: (itemId: string) => AssetDates;
  openDeadline: (id: string) => void; openRequest: (id: string) => void;
  openItemsAt: (id: string) => void; openShopping: (requestId?: string) => void;
};
type Row = InventoryItem | Procurement | StorageLocation | StockMovement;
type Feedback = { message: string; error?: boolean; undo?: string };

const itemFilters = [
  { value: 'empty', label: 'Elfogyott' }, { value: 'low', label: 'Minimumon vagy alatta, de nem üres' },
  { value: 'ok', label: 'Minimum felett' }, { value: 'off', label: 'Készletfigyelés nélkül' },
  { value: 'archived', label: 'Archivált' },
];
const itemKinds = [{ value: 'consumable', label: 'Fogyóeszköz' }, { value: 'durable', label: 'Tartós tárgy' }];
const requestFilters = [
  { value: 'needed', label: 'Beszerzendő' }, { value: 'ordered', label: 'Átvételre vár' },
  { value: 'shortage', label: 'Utánpótlási értesítések' }, { value: 'all', label: 'Összes, lezártakkal' },
  ...optionsOf(requestStatuses),
];
const empty = {
  items: ['Még üres a leltár', 'Vedd fel az első fogyóeszközt vagy tartós tárgyat.'],
  locations: ['Hol tartod a dolgaidat?', 'Kezdd egy épülettel, majd adj hozzá helyiségeket, szekrényeket vagy polcokat.'],
  requests: ['Nincs nyitott igény', 'A készletminimum elérésekor itt láthatod a javaslatot. Kézzel is felvehetsz egy beszerzést.'],
  movements: ['Nincs még készletmozgás', 'Az első leltári tétel felvételekor a nyitókészlet automatikusan ide kerül.'],
};

function matchesItem(item: InventoryItem, status: string) {
  if (status === 'archived') return item.archived;
  if (item.archived) return false;
  switch (status) {
    case 'empty': return isLow(item) && !item.quantity;
    case 'low': return isLow(item) && item.quantity > 0;
    case 'ok': return item.monitor && !isLow(item);
    case 'off': return !item.monitor;
    default: return true;
  }
}

function matchesRequest(r: Procurement, status: string, today: string, alerts?: Set<string>) {
  switch (status) {
    case 'all': return true;
    case '': return isOpen(r);
    case 'needed': return isNeeded(r, today);
    case 'ordered': return isOrdered(r);
    case 'shortage': return alerts?.has(r.id);
    default: return status === effectiveStatus(r, today);
  }
}

// Az útvonal csak megjelenítésre szolgál: azonos nevű helyeknél is az ID-k alapján szűrünk.
function indexLocations(locations: StorageLocation[]) {
  const byId = new Map(locations.map(loc => [loc.id, loc]));
  const paths = new Map<string, string>();
  const ancestors = new Map<string, Set<string>>();
  for (const location of locations) {
    const labels: string[] = [];
    const ids = new Set<string>();
    let cursor: StorageLocation | undefined = location;
    while (cursor && !ids.has(cursor.id)) {
      ids.add(cursor.id);
      labels.push(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    paths.set(location.id, labels.reverse().join(' / '));
    ancestors.set(location.id, ids);
  }
  const options = locations.map(loc => ({ value: loc.id, label: paths.get(loc.id)! }))
    .sort((a, b) => a.label.localeCompare(b.label, 'hu'));
  return { paths, ancestors, options, sorted: options.map(o => byId.get(o.value)!) };
}

function purchaseSummaries(shopping: Props['shopping'], expenses: Expense[]) {
  const receipts = new Set(expenses.map(e => e.shoppingPurchaseGroupId).filter(Boolean));
  const result = new Map<string, PurchaseSummary>();
  for (const row of shopping) {
    if (!row.procurementId || !row.completed) continue;
    const entry: PurchaseSummary = result.get(row.procurementId) ?? { linkedReceipt: false, unpriced: false };
    if (row.purchaseGroupId && receipts.has(row.purchaseGroupId)) entry.linkedReceipt = true;
    if (row.amount === undefined) entry.unpriced = true;
    else entry.amount = (entry.amount ?? 0) + row.amount;
    result.set(row.procurementId, entry);
  }
  return result;
}

export default function StockScreen({
  page, filter = '', focusId, stock, shopping, expenses, today, apply, assetDates,
  openShopping, openDeadline, openItemsAt, openRequest,
}: Props) {
  const list = useRef<FlatList<Row>>(null);
  const items = page === 'items';
  const requests = page === 'requests';
  const locations = page === 'locations';
  const [query, search] = useState('');
  const [filtering, showFilters] = useState(false);
  const [focus, setFocus] = useState(focusId);
  const [status, setStatus] = useState(filter.startsWith('location:') ? '' : filter);
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [place, setPlace] = useState(filter.startsWith('location:') ? filter.slice('location:'.length) : '');
  const [selection, select] = useState('');
  const [editor, open] = useState<Editor>();
  const [feedback, show] = useState<Feedback>();
  const reset = () => {
    search(''); setStatus(''); setKind(''); setCategory(''); setPlace(''); select(''); setFocus(undefined);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  useEffect(() => {
    if (!feedback || feedback.error) return;
    const handle = setTimeout(() => show(undefined), feedback.undo ? 9000 : 3500);
    return () => clearTimeout(handle);
  }, [feedback]);

  const quick = useCallback((item: InventoryItem, step: 'use'|'unit'|'pack') => {
    try {
      // Mindig az aktuális állapotból számoljunk, ne a gomb utolsó kirajzolásakor látott készletből.
      let movement: StockMovement | undefined;
      const saved = apply(data => {
        const updated = stockStep(data,item,step);
        movement = updated.stock.movements[0];
        return updated;
      });
      if (saved && movement) show({ message: item.title + ' · ' + qty(movement.quantity, item.unit), undo: movement.id });
    } catch (e) { show({ message: errorText(e), error: true }); }
  }, [apply]);
  const direct = useCallback((request: Procurement, action: 'list' | 'resume') => {
    try {
      if (apply(data => requestAction(data, request.id, action))) {
        show({ message: action === 'list' ? 'Hozzáadva a bevásárlólistához.' : 'Újra aktuális a beszerzés.' });
      }
    } catch (e) { show({ message: errorText(e), error: true }); }
  }, [apply]);
  function undo(id: string) {
    try {
      if (apply(data => undoMovement(data, id))) show({ message: 'A készletmozgást visszavontad.' });
    } catch (e) { show({ message: errorText(e), error: true }); }
  }

  const tree = useMemo(() => indexLocations(stock.locations), [stock.locations]);
  const byId = useMemo(() => new Map(stock.items.map(i => [i.id, i])), [stock.items]);
  const atLocation = useMemo(() => {
    const entries = new Map<string, InventoryItem[]>();
    if (locations) for (const item of stock.items) {
      if (!item.locationId || item.archived) continue;
      for (const id of tree.ancestors.get(item.locationId) ?? []) {
        const bucket = entries.get(id) ?? [];
        bucket.push(item);
        entries.set(id, bucket);
      }
    }
    return entries;
  }, [stock.items, locations, tree]);
  const pending = useMemo(() => {
    const result = new Map<string, Procurement[]>();
    if (items) for (const r of stock.requests) {
      if (!isOpen(r) || !r.itemId) continue;
      const group = result.get(r.itemId) ?? [];
      if (r.automatic && !r.ordered) group.unshift(r);
      else group.push(r);
      result.set(r.itemId, group);
    }
    return result;
  }, [stock.requests, items]);
  const summaries = useMemo(() => requests ? purchaseSummaries(shopping, expenses) : undefined, [requests, shopping, expenses]);
  const itemOptions = useMemo(() => {
    if (locations || (items && editor?.type !== 'request')) return [];
    return stock.items.filter(item => !item.archived || page === 'movements' || requests && !editor)
      .map(item => ({ value: item.id, label: [
        item.title, item.brand, item.locationId && tree.paths.get(item.locationId), item.archived && 'Archiválva',
      ].filter(Boolean).join(' · ') }));
  }, [stock.items, tree, items, page, requests, locations, editor]);
  // Több éves mozgásnaplónál sem szükséges a termék nevét minden sorban újra normalizálni.
  const findText = query.trim() !== '';
  const itemIndex = useMemo(() => {
    const index = new Map<string, string>();
    if (findText) for (const item of stock.items) {
      index.set(item.id, plain([item.title, item.category, item.brand, item.model, item.manufacturer, item.barcode,
        item.note, item.locationId && tree.paths.get(item.locationId)].join(' ')));
    }
    return index;
  }, [stock.items, tree, findText]);
  const rows = useMemo((): Row[] => {
    const term = plain(query);
    function matches(item?: InventoryItem, extra?: string) {
      if (category && item?.category !== category) return false;
      if (place && (!item?.locationId || !tree.ancestors.get(item.locationId)?.has(place))) return false;
      if (selection && item?.id !== selection) return false;
      if (!term) return true;
      return !!(item && itemIndex.get(item.id)?.includes(term)) || !!(extra && plain(extra).includes(term));
    }
    if (items) return stock.items.filter(item =>
      (focus ? item.id === focus : matchesItem(item, status)) && (!kind || item.kind === kind) && matches(item));
    if (requests) {
      const alerts = status === 'shortage' ? new Set(stockAlerts(stock, today).map(a => a.requestId)) : undefined;
      return stock.requests.filter(r => (focus ? r.id === focus : matchesRequest(r, status, today, alerts)) &&
        matches(r.itemId ? byId.get(r.itemId) : undefined, r.title));
    }
    if (locations) return tree.sorted.filter(loc => {
      const own = plain(tree.paths.get(loc.id)).includes(term);
      return (!category && own) || atLocation.get(loc.id)?.some(item => matches(item));
    });
    return stock.movements.filter(m => (!status || m.kind === status) && matches(byId.get(m.itemId), m.note));
  }, [stock, items, requests, locations, query, place, category, kind, status, selection, focus, tree, byId, atLocation, today, itemIndex]);
  const estimate = useMemo(() => {
    let count = 0, sum = 0;
    if (requests) for (const entry of rows as Procurement[]) {
      if (isOpen(entry) && entry.unitPrice !== undefined) {
        count++;
        sum += remaining(entry) * entry.unitPrice;
      }
    }
    return count ? 'Várható még · ' + money(sum) + ' (' + count + ' árazott igény)' : '';
  }, [rows, requests]);

  const statuses: Option[] = items ? itemFilters : requests ? requestFilters : optionsOf(movementKinds);
  const selected = [
    focus && 'Kiválasztott tétel', statuses.find(o => o.value === status)?.label,
    itemKinds.find(o => o.value === kind)?.label, category, tree.paths.get(place), byId.get(selection)?.title,
  ].filter(Boolean).join(' · ');
  const searching = !!selected || !!query;
  const header = <View style={s.stack}>
    <View style={s.wrap}>
      {items && <Button label="Új tétel" icon="plus" tone="primary" grow onPress={() => open({ type: 'item' })} />}
      {requests && <Button label="Új igény" icon="plus" tone="primary" grow onPress={() => open({ type: 'request' })} />}
      {locations && <Button label="Új hely" icon="plus" tone="primary" grow onPress={() => open({ type: 'location' })} />}
      <Button label={filtering ? 'Bezárás' : 'Szűrők'} icon="tune-variant" tone={filtering || selected ? 'accent' : 'normal'}
        grow onPress={() => showFilters(!filtering)} />
      {requests && <Button icon="cart-outline" iconOnly label="Bevásárlólista megnyitása" onPress={() => openShopping()} />}
    </View>
    <Search value={query} set={search} placeholder="Név, kategória vagy hely" />
    {filtering && <View style={s.inset}>
      {!locations && <Pick label={page === 'movements' ? 'Mozgás típusa' : 'Állapot'} options={statuses}
        value={status} set={value => { setFocus(undefined); setStatus(value); }}
        empty={items ? 'Aktív tételek' : requests ? 'Nyitott igények' : 'Minden mozgás'} />}
      {items && <Pick label="Típus" value={kind} set={setKind} options={itemKinds} empty="Mindkét típus" />}
      <Pick label="Kategória" value={category} set={setCategory}
        options={optionsOf([...stockCategories, ...stock.categories])} empty="Minden kategória" />
      {items && <Button label="Saját kategóriák kezelése" icon="tag-outline" onPress={() => open({ type: 'category' })} />}
      {!locations && <Pick label="Tárolási hely és alhelyei" value={place} set={setPlace} options={tree.options} empty="Minden hely" />}
      {!items && !locations && <Pick label="Leltári tétel" value={selection} set={select} options={itemOptions} empty="Minden tétel" />}
      <Button label={'Találatok · ' + rows.length} tone="accent" onPress={() => showFilters(false)} />
    </View>}
    {searching && <View style={s.wrap}>
      <Text style={[s.label,{flexGrow:1,flexShrink:1}]}>{selected || 'Keresés'}</Text>
      <Button label="Alaphelyzet" icon="close" onPress={reset} />
    </View>}
    <View style={s.wrap}>
      <Text style={s.meta}>{rows.length} {locations ? 'hely' : page === 'movements' ? 'mozgás' : 'tétel'}</Text>
      {!!estimate && <Text style={[s.meta, { color: colors.blue }]}>{estimate}</Text>}
    </View>
  </View>;
  function render({ item: row }: { item: Row }) {
    if (page === 'movements' && 'previous' in row) return <MovementCard movement={row} title={byId.get(row.itemId)?.title} openRequest={openRequest} />;
    if (locations && 'name' in row) return <LocationCard location={row} parent={tree.paths.get(row.parentId ?? '')}
      count={atLocation.get(row.id)?.length ?? 0} open={open} openItemsAt={openItemsAt} />;
    if (requests && 'received' in row) {
      const item = row.itemId ? byId.get(row.itemId) : undefined;
      return <RequestCard request={row} item={item} path={tree.paths.get(item?.locationId ?? '')}
        summary={summaries?.get(row.id)} open={open} today={today} openShopping={openShopping} direct={direct} />;
    }
    if (!('archived' in row)) return null;
    return <ItemCard item={row} path={tree.paths.get(row.locationId ?? '')} pending={pending.get(row.id)}
      assetDates={assetDates}
      quick={quick} open={open} today={today} openDeadline={openDeadline} openRequest={openRequest} />;
  }

  function modal() {
    if (!editor) return null;
    const change: EditorProps['apply'] = (fn, dates) => {
      const ok = apply(fn, dates);
      if (ok) {
        if (editor.type === 'category') setCategory('');
        if ((editor.type === 'item' && !editor.item) || (editor.type === 'request' && !editor.request) ||
            (editor.type === 'location' && !editor.location)) reset();
        show({ message: 'Módosítás mentve.' });
      }
      return ok;
    };
    const props = { apply: change, close: () => open(undefined) };
    switch (editor.type) {
      case 'item': return <StockItemEditor {...props} item={editor.item} locations={tree.options}
        initialLocation={editor.item ? undefined : place} categories={stock.categories}
        dates={editor.item ? assetDates(editor.item.id) : undefined} />;
      case 'move': return <MovementEditor {...props} item={editor.item} kind={editor.kind} locations={tree.options} />;
      case 'category': return <CategoryEditor {...props} categories={stock.categories} />;
      case 'location': {
        const current = editor.location?.id;
        const choices = current ? tree.options.filter(o => !tree.ancestors.get(o.value)?.has(current)) : tree.options;
        return <LocationEditor {...props} locations={choices} location={editor.location} remove={editor.remove} initialParent={editor.parent} />;
      }
      case 'request': return <RequestEditor {...props} stock={stock} request={editor.request} initial={editor.initial} itemOptions={itemOptions} />;
      case 'action': return <RequestActionEditor {...props} request={editor.request} action={editor.action} today={today}
        packSize={editor.request.itemId ? byId.get(editor.request.itemId)?.packSize : undefined}
        listedAmount={shopping.find(i => !i.completed && i.procurementId === editor.request.id)?.amount} />;
      case 'archive': {
        const { item } = editor;
        const label = item.archived ? 'Visszaállítás' : 'Archiválás';
        return <Form title={label} save={label} close={props.close} submit={() => change(data => archiveItem(data, item.id, !item.archived))}>
          <Text style={s.title}>{item.title}</Text>
          <Text style={s.note}>{item.archived ? 'A tétel újra látható lesz az aktív leltárban.' :
            'A tétel az archívumba kerül, a készletmozgások megmaradnak. A függő automatikus javaslat lekerül a bevásárlólistáról is.'}</Text>
        </Form>;
      }
    }
  }

  return <View style={s.flex}>
    <FlatList<Row> ref={list} data={rows} keyExtractor={row => row.id} renderItem={render}
      style={s.flex} contentContainerStyle={s.list} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      initialNumToRender={6} maxToRenderPerBatch={8} windowSize={7}
      ListHeaderComponent={header}
      ListEmptyComponent={<View style={s.empty}>
        <Icon name={searching ? 'magnify' : locations ? 'map-marker-outline' : requests ? 'cart-outline'
          : items ? 'package-variant-closed' : 'history'} size={36} color={colors.mint} />
        <Text style={[s.name, { textAlign: 'center' }]}>{searching ? 'Nincs találat' : empty[page][0]}</Text>
        <Text style={[s.note, { textAlign: 'center' }]}>{searching ? 'Módosítsd a keresést vagy állítsd alaphelyzetbe a szűrőket.' : empty[page][1]}</Text>
      </View>} />
    {feedback && <View style={[s.foot, s.row]}>
      <Text style={[s.flex, s.label, { color: feedback.error ? colors.red : colors.mint }]}
        accessibilityLiveRegion="polite" numberOfLines={feedback.error ? undefined : 3}>{feedback.message}</Text>
      {!!feedback.undo && <Button label="Visszavonás" icon="undo" tone="accent" onPress={() => undo(feedback.undo!)} />}
      {feedback.error && <Button label="Bezárás" icon="close" iconOnly onPress={() => show(undefined)} />}
    </View>}
    {modal()}
  </View>;
}
