import { createLedgerStorage } from './persistLedger';
import { createStorage, UncertainWrite } from './storage';

// Minden betöltött felületnek saját írási sora és lap-gyorsítótára van.
// Bizonytalan írás után a régi felület műveletei többé nem futhatnak le,
// akkor sem, ha egy új betöltés már ellenőrizte és feloldotta a tárat.
export function createStorageSession(db:ReturnType<typeof createStorage>, restart:()=>void) {
  const ledgerStorage=createLedgerStorage(db.multiSet,db.replaceDamaged);
  let queue=Promise.resolve();
  let interrupted=false;
  function queueAppStorageWrite<T>(operation:()=>Promise<T>) {
    const result=queue.then(async()=>{
      if (interrupted || db.isLocked()) throw new UncertainWrite();
      try {
        return await operation();
      } catch (reason) {
        if (reason instanceof UncertainWrite) {
          interrupted=true;
          ledgerStorage.reset();
          restart();
        }
        throw reason;
      }
    });
    queue=result.then(()=>undefined,()=>undefined);
    return result;
  }
  async function ready() {
    await queue;
    if (interrupted || db.isLocked()) throw new UncertainWrite();
  }
  return {queueAppStorageWrite,ledgerStorage,ready};
}
