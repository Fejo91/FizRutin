import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import {
  InventoryItem, Procurement, StockMovement, StorageLocation,
  effectiveStatus, isLow, isOpen, remaining, stockStatus,
} from './stock';
import { AssetDates, money } from './types';
import { Badge, Button, colors, Fold, qty, s } from './StockControls';
import type { EditMovement } from './StockItemEditor';
import type { RequestOperation } from './StockRequestEditor';

export type Editor =
  | { type: 'item'; item?: InventoryItem }
  | { type: 'archive'; item: InventoryItem }
  | { type: 'move'; item: InventoryItem; kind: EditMovement }
  | { type: 'category' }
  | { type: 'location'; location?: StorageLocation; parent?: string; remove?: boolean }
  | { type: 'request'; initial?: InventoryItem; request?: Procurement }
  | { type: 'action'; request: Procurement; action: RequestOperation };
type Open = { open: (editor: Editor) => void };

const dateFormat = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const timestamp = (at: string) => dateFormat.format(new Date(at));

function ItemDetails({ item, dates, openDeadline }: {
  item: InventoryItem; dates?: AssetDates; openDeadline: (id: string) => void;
}) {
  const product = [item.manufacturer, item.brand, item.model].filter(Boolean).join(' · ');
  return <View style={s.inset}>
    {!!product && <Text style={s.label}>{product}</Text>}
    {!!item.barcode && <Text selectable style={s.note}>Vonalkód · {item.barcode}</Text>}
    {!!item.url && <Text selectable style={[s.note, { color: colors.blue }]}>{item.url}</Text>}
    {!!item.purchaseDate && <Text style={s.note}>Beszerzés · {item.purchaseDate}</Text>}
    {item.purchasePrice !== undefined && <Text style={s.note}>Beszerzési ár · {money(item.purchasePrice)}</Text>}
    {!!item.store && <Text style={s.note}>Üzlet · {item.store}</Text>}
    {item.kind === 'consumable' ? <>
      {item.monitor && <Text style={s.note}>Automatikus listázás: {item.autoList ? 'be' : 'ki'} · Értesítés: {item.notify ? 'be' : 'ki'}</Text>}
      {!!item.packSize && <Text style={s.note}>Kiszerelés · {qty(item.packSize, item.unit)}</Text>}
      {!!item.lastPurchaseDate && <Text style={s.note}>Utolsó vásárlás · {item.lastPurchaseDate}</Text>}
      {item.lastUnitPrice !== undefined && <Text style={s.note}>Utolsó egységár · {qty(item.lastUnitPrice, 'Ft/' + item.unit)}</Text>}
    </> : <>
      {!!item.maintenanceFrequency && <Text style={s.note}>Karbantartás · {item.maintenanceFrequency}</Text>}
      {!!dates?.warrantyStart && <Text style={s.note}>Garancia kezdete · {dates.warrantyStart}</Text>}
      {!!dates?.warrantyId && <Button label="Garancia megnyitása" icon="shield-check-outline"
        onPress={() => openDeadline(dates.warrantyId!)} />}
      {!!dates?.maintenanceId && <Button label="Karbantartás megnyitása" icon="tools"
        onPress={() => openDeadline(dates.maintenanceId!)} />}
    </>}
    <Text style={s.meta}>Létrehozva · {timestamp(item.createdAt)}</Text>
    <Text style={s.meta}>Módosítva · {timestamp(item.updatedAt)}</Text>
  </View>;
}

const operations: EditMovement[] = ['Felhasználás', 'Bevételezés', 'Készletkorrekció', 'Áthelyezés', 'Selejtezés'];

export const ItemCard = memo(function ItemCard({
  item, path, pending, assetDates, open, quick, openDeadline, openRequest, today,
}: Open & {
  item: InventoryItem; path?: string; pending?: Procurement[]; assetDates: (id: string) => AssetDates; today: string;
  quick: (item: InventoryItem, amount: 1 | -1) => void;
  openDeadline: (id: string) => void; openRequest: (id: string) => void;
}) {
  const consumable = item.kind === 'consumable';
  const dates = consumable ? undefined : assetDates(item.id);
  const low = isLow(item);
  const attention = item.quantity < item.minimum || !item.quantity ? colors.red : colors.warn;
  const tone = low ? attention : item.archived || (consumable && !item.monitor) ? colors.muted : consumable ? colors.mint : colors.blue;
  const status = item.archived ? 'Archiválva' : consumable ? stockStatus(item) : item.condition || 'Tartós tárgy';
  const first = pending?.[0];
  return <View style={s.card}>
    <View style={s.wrap}>
      <Badge label={status} icon={item.archived ? 'archive-outline' : low ? 'alert-circle-outline'
        : consumable ? 'basket-outline' : 'cube-outline'} color={tone} />
      <Text style={[s.meta, { flexShrink: 1 }]}>{item.category}</Text>
    </View>
    <View style={{ gap: 4 }}>
      <Text style={s.name}>{item.title}</Text>
      {!!path && <View style={s.row}>
        <Icon name="map-marker-outline" size={16} color={colors.muted} />
        <Text style={[s.note, s.flex]}>{path}</Text>
      </View>}
      {!!item.note && <Text style={s.note}>{item.note}</Text>}
    </View>
    <View style={s.wrap}>
      <View style={s.grow}>
        <Text style={[s.value, low && { color: tone }]}>{qty(item.quantity, item.unit)}</Text>
        {consumable && item.monitor && <Text style={s.meta}>Min. {qty(item.minimum, item.unit)} · Cél {qty(item.target, item.unit)}</Text>}
      </View>
      {!item.archived && <View style={s.row}>
        <Button label="−1" a11y={item.title + ' csökkentése eggyel'} disabled={item.quantity < 1} onPress={() => quick(item, -1)} />
        <Button label="+1" a11y={item.title + ' növelése eggyel'} tone="accent" onPress={() => quick(item, 1)} />
      </View>}
    </View>
    {!!dates?.warrantyEnd && <Text style={s.note}>Garancia lejárata · {dates.warrantyEnd}</Text>}
    {!!dates?.maintenance && <Text style={s.note}>Karbantartás · {dates.maintenance}</Text>}
    {!item.archived && <View style={s.wrap}>
      {first ? <Button grow tone="accent" icon={first.ordered ? 'truck-outline' : 'cart-outline'}
        label={effectiveStatus(first, today) + ' · ' + qty(remaining(first), item.unit)}
        onPress={() => openRequest(first.id)} /> :
        <Button label="Beszerzés" icon="cart-plus" grow tone="accent" onPress={() => open({ type: 'request', initial: item })} />}
      <Button icon="pencil-outline" iconOnly label={'Szerkesztés: ' + item.title} onPress={() => open({ type: 'item', item })} />
    </View>}
    <Fold label={item.archived ? 'Részletek' : 'Műveletek és részletek'}>
      {!item.archived && <>
        <View style={s.wrap}>
          {operations.map(kind => <Button label={kind} grow key={kind} onPress={() => open({ type: 'move', item, kind })} />)}
        </View>
        {pending?.slice(1).map(r => <Button key={r.id} icon="cart-outline"
          label={effectiveStatus(r, today) + ' · ' + qty(remaining(r), r.unit)} onPress={() => openRequest(r.id)} />)}
        {!!first && <Button label="További kézi beszerzés" icon="cart-plus" onPress={() => open({ type: 'request', initial: item })} />}
      </>}
      <ItemDetails item={item} dates={dates} openDeadline={openDeadline} />
      {!item.archived && <Button label="Archiválás" icon="archive-outline" onPress={() => open({ type: 'archive', item })} />}
    </Fold>
    {item.archived && <Button label="Visszaállítás" icon="archive-arrow-up-outline" tone="accent"
      onPress={() => open({ type: 'archive', item })} />}
  </View>;
});

export type PurchaseSummary = { amount?: number; linkedReceipt: boolean; unpriced: boolean };

export const RequestCard = memo(function RequestCard({ request, summary, item, path, open, today, openShopping, direct }: Open & {
  request: Procurement; summary?: PurchaseSummary; today: string; item?: InventoryItem; path?: string;
  openShopping: (requestId?: string) => void; direct: (request: Procurement, action: 'list' | 'resume') => void;
}) {
  const status = effectiveStatus(request, today);
  const active = isOpen(request);
  const deferred = status === 'Elhalasztva';
  const action = (action: RequestOperation) => open({ type: 'action', action, request });
  const partial = status === 'Részben átvéve';
  return <View style={s.card}>
    <View style={s.wrap}>
      <Badge label={status} icon={deferred ? 'clock-outline' : request.ordered && active ? 'truck-outline'
        : status === 'Átvéve' ? 'check-circle-outline' : 'cart-outline'}
        color={deferred || partial ? colors.warn : status === 'Törölve' ? colors.muted : status === 'Átvéve' ? colors.mint : colors.blue} />
      <Text style={s.meta}>{request.automatic ? 'Automatikus' : 'Kézi igény'}</Text>
      {partial && (request.ordered || request.listed) &&
        <Text style={s.meta}>{request.ordered ? 'Megrendelve' : 'Bevásárlólistán'}</Text>}
    </View>
    <View style={{ gap: 4 }}>
      <Text style={s.name}>{request.title}</Text>
      {item && <Text style={s.meta}>{[item.category, path, 'Készlet: ' + qty(item.quantity, item.unit)].filter(Boolean).join(' · ')}</Text>}
      {deferred && <Text style={[s.note, { color: colors.warn }]}>Újra aktuális · {request.deferredUntil}</Text>}
    </View>
    <View style={s.inset}>
      {active && <Text style={s.name}>Hátra van · {qty(remaining(request), request.unit)}</Text>}
      {(!active || request.received > 0) && <Text style={s.note}>Átvéve · {qty(request.received, request.unit)} / {qty(request.quantity, request.unit)}</Text>}
      {request.unitPrice !== undefined && <Text style={s.note}>
        {active ? 'Várható még' : 'Eredeti becslés'} · {money(request.unitPrice * (active ? remaining(request) : request.quantity))}
      </Text>}
      {request.received > 0 && <>
        {summary?.amount !== undefined && <Text style={[s.label, { color: colors.mint }]}>
          {summary.linkedReceipt ? 'Tételárak' : 'Rögzített költés'} · {money(summary.amount)}
        </Text>}
        {summary?.linkedReceipt && <Text style={s.meta}>A blokkhoz kapcsolt vásárlásnál a blokk összege számít, a tételár nem adódik hozzá újra.</Text>}
        {summary?.unpriced && <Text style={s.meta}>Van ár nélkül átvett tétel.</Text>}
        {!!request.removedQuantity && <Text style={s.meta}>Törölt vásárlási előzmény · {qty(request.removedQuantity, request.unit)}</Text>}
      </>}
    </View>
    {active && <View style={s.wrap}>
      {deferred ? <Button label="Folytatás" icon="play-outline" grow tone="accent" onPress={() => direct(request, 'resume')} /> : <>
        {!request.ordered && (request.listed ?
          <Button label="Listatétel megnyitása" icon="cart-outline" grow onPress={()=>openShopping(request.id)} /> :
          <Button label="Listára" icon="cart-plus" grow onPress={() => direct(request, 'list')} />)}
        {!request.ordered && <Button label="Megrendelve" icon="truck-outline" grow onPress={() => action('order')} />}
        <Button label="Átvettem" icon="check" grow tone="accent" onPress={() => action('receive')} />
      </>}
    </View>}
    <Fold label={active ? 'Igény kezelése' : 'Részletek'}>
      {request.unitPrice !== undefined && <Text style={s.note}>Becsült egységár · {qty(request.unitPrice, 'Ft/' + request.unit)}</Text>}
      <Text style={s.meta}>Létrehozva · {timestamp(request.createdAt)}</Text>
      <Text style={s.meta}>Módosítva · {timestamp(request.updatedAt)}</Text>
      {active && <View style={s.wrap}>
        <Button label="Szerkesztés" icon="pencil-outline" grow onPress={() => open({ type: 'request', request })} />
        {!request.ordered && <Button label="Halasztás" icon="clock-outline" grow onPress={() => action('defer')} />}
        <Button label="Igény törlése" icon="delete-outline" grow tone="danger" onPress={() => action('cancel')} />
      </View>}
      {request.received > 0 && <Button label="Vásárlások megnyitása" icon="cart-outline" onPress={()=>openShopping(request.id)} />}
    </Fold>
  </View>;
});

export const LocationCard = memo(function LocationCard({ location, parent, count, open, openItemsAt }: Open & {
  location: StorageLocation; parent?: string; count: number; openItemsAt: (id: string) => void;
}) {
  return <View style={s.card}>
    {!!parent && <Text style={s.meta}>{parent}</Text>}
    <View style={s.row}>
      <Icon name="map-marker-outline" size={20} color={colors.blue} />
      <Text style={[s.name, s.flex]}>{location.name}</Text>
    </View>
    <View style={s.wrap}>
      <Button grow label={'Leltár · ' + count} tone="accent" onPress={() => openItemsAt(location.id)} />
      <Button label="Új alhely" icon="plus" onPress={() => open({ type: 'location', parent: location.id })} />
      <Button icon="pencil-outline" iconOnly label={'Hely szerkesztése: ' + location.name}
        onPress={() => open({ type: 'location', location })} />
      <Button icon="delete-outline" iconOnly label={'Hely törlése: ' + location.name} tone="danger"
        onPress={() => open({ type: 'location', location, remove: true })} />
    </View>
  </View>;
});

export const MovementCard = memo(function MovementCard({ movement, title, openRequest }: {
  movement: StockMovement; title?: string; openRequest: (id: string) => void;
}) {
  return <View style={s.card}>
    <View style={s.wrap}>
      <Badge label={movement.kind} icon={movement.change > 0 ? 'arrow-up' : movement.change < 0 ? 'arrow-down' : 'swap-horizontal'}
        color={movement.change > 0 ? colors.mint : movement.change < 0 ? colors.warn : colors.blue} />
      <Text style={s.meta}>{timestamp(movement.at)}</Text>
    </View>
    <Text style={s.name}>{title ?? movement.itemId}</Text>
    <View style={s.wrap}>
      <Text style={s.label}>{qty(movement.previous, movement.unit)} → {qty(movement.quantity, movement.unit)}</Text>
      <Text style={s.note}>({movement.change > 0 ? '+' : ''}{qty(movement.change, movement.unit)})</Text>
    </View>
    {!!movement.note && <Text style={s.note}>{movement.note}</Text>}
    {!!movement.purchaseDate && <Text style={s.meta}>Vásárlás napja · {movement.purchaseDate}</Text>}
    {!!movement.requestId && <Button label="Beszerzés megnyitása" icon="cart-outline" onPress={() => openRequest(movement.requestId!)} />}
  </View>;
});
