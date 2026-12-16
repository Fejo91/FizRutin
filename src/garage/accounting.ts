import type { Expense } from '../home/types';
import type { Ledger } from '../home/ledger';
import { emptyGarage, validateGarage, type Garage, type ServiceEntry, type Vehicle } from './model';

function bookedExpense(entry: ServiceEntry, topic: Vehicle): Expense {
  if (!entry.date || !entry.cost) throw new Error('Kiadáshoz dátum és pozitív összeg szükséges.');
  return {
    id:'journal-'+entry.id, journalId:entry.id, purchasedAt:entry.date, amount:entry.cost,
    source:'manual', merchant:topic.name+' · '+entry.title, category:topic.kind==='general' ? 'egyéb' : 'közlekedés',
    note:[entry.workshop,entry.note].filter(Boolean).join(' · ') || undefined,
  };
}

// A napló a forrás, a pénzügy a külön kért kiadásokat tükrözi.
// Azonos összeg, cím vagy dátum nem igazol egy kapcsolatot.
export function validateJournalExpenses(garage: Garage|undefined, expenses: Expense[]) {
  const booked = new Map(garage?.entries.filter(e=>e.booked).map(e=>[e.id,e]));
  for (const e of expenses) {
    if (e.journalId===undefined) continue;
    const row = booked.get(e.journalId);
    if (!row || e.id!=='journal-'+row.id || e.amount!==row.cost || e.purchasedAt!==row.date ||
        e.renewalId || e.shoppingPurchaseGroupId || e.pendingReceipt) throw new Error('Hibás vagy ismételt naplókiadás.');
    booked.delete(row.id);
  }
  if (booked.size) throw new Error('Egy naplóbejegyzéshez hiányzik a könyvelt kiadás.');
}

export function changeJournal(current: Ledger, change:(g:Garage)=>Garage): Ledger {
  const previous = current.home.garage ?? emptyGarage();
  const next = change(previous);
  if (next === previous) return current;
  const garage = validateGarage(next);
  const home = {...current.home,garage};
  if (previous.entries===next.entries && previous.vehicles===next.vehicles) return {...current,home};
  const vehicles = new Map(garage.vehicles.map(v=>[v.id,v]));
  const wanted = new Map<string,Expense>();
  for (const row of garage.entries) {
    if (row.booked) wanted.set(row.id,bookedExpense(row,vehicles.get(row.vehicleId)!));
  }
  const ids = new Set<string>();
  const kept:Expense[] = [];
  let dirty = false;
  for (const e of current.expenses) {
    ids.add(e.id);
    if (!e.journalId) { kept.push(e); continue; }
    const match = wanted.get(e.journalId);
    if (!match) {dirty=true;continue;}
    wanted.delete(e.journalId);
    if (match.amount===e.amount && match.purchasedAt===e.purchasedAt && match.merchant===e.merchant &&
        match.note===e.note && match.category===e.category) kept.push(e);
    else {dirty=true;kept.push(match);}
  }
  if (!dirty && !wanted.size) return {...current,home};
  for (const e of wanted.values()) if (ids.has(e.id)) throw new Error('Ütköző költésazonosító.');
  return {...current,home,expenses:[...wanted.values(),...kept]};
}
