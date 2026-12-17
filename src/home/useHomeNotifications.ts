import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { budapestTime, channelId, homeNotificationTarget, syncAlerts, unavailableStatus } from './alerts';
import type { AlertDriver, AlertStatus, Observed, StockReceipt } from './alerts';
import type { Home } from './ledger';
import type { Task } from '../../App';
import { taskChannel, taskNotices, type NotificationRules } from '../notifications/taskNotices';
import { emptyDeadlines } from './deadlines';
import { emptyStock } from './stockModel';
import { deliveryStates, journalChannel, type JournalReceipt } from '../garage/notices';

const receiptKey = '@fizrutin/home-processed-cycles';
const journalKey = '@fizrutin/journal-notices';
const android = Platform.OS === 'android';
const ios = Platform.OS === 'ios';
const hasChannels = android && Number(Platform.Version) >= 26;
const checking: AlertStatus = {
  status:'Értesítések ellenőrzése…', warning:false, deadlineStatus:new Map(), journalStatus:new Map(),
};
const unavailable: AlertStatus = {
  ...checking, status:'Az Otthon helyi értesítései Androidon érhetők el.',
};

async function setupChannel(id: string) {
  if (!hasChannels) return null;
  const existing = await Notifications.getNotificationChannelAsync(id);
  if (existing) return existing;
  return Notifications.setNotificationChannelAsync(id, id === journalChannel ? {
    name: 'Napló és karbantartás',
    description: 'Karbantartási, kilométer- és időalapú jelzések.',
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    sound: 'default',
  } : id === taskChannel ? {
    name: 'Tételek és emlékeztetők',
    importance: Notifications.AndroidImportance.DEFAULT,
  } : {
    name: 'Otthon · Határidők és beszerzések',
    description: 'A beállított határidők és a készlethiány helyi figyelmeztetései.',
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    sound: 'default',
  });
}

function observed(request: Notifications.NotificationRequest): Observed {
  // Az Android DateTrigger.toBundle() a milliszekundumot "value" néven adja
  // vissza. A napi triggerben csak az óra és a perc van, az azonnaliban egyik sem.
  const trigger = request.trigger as {
    type?: string; channelId?: string; value?: number; hour?: number; minute?: number;
  } | null;
  return {
    identifier: request.identifier, title: request.content.title, body: request.content.body,
    data: request.content.data, channel: ios ? taskChannel : trigger?.channelId,
    // iOS-on az Expo relatív időközként tárolja az egyszeri DATE triggert.
    trigger: ios && typeof request.content.data?.scheduledAt === 'number' ? request.content.data.scheduledAt
      : trigger?.type === 'daily'
      ? String(trigger.hour).padStart(2, '0') + ':' + String(trigger.minute).padStart(2, '0')
      : trigger?.value ?? null,
  };
}
function readReceipts(raw: string | null): StockReceipt[] {
  const rows = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(rows) || !rows.every(r => r && typeof r.cycle === 'string' && Number.isFinite(r.at))) {
    throw new Error('A készletjelzések helyi állapota nem olvasható.');
  }
  return rows;
}

// Nem kerül exportba. Külön tároljuk, így a készletjelzések naplójának
// hibája nem állítja le a karbantartási emlékeztetőket és fordítva.
async function readJournal(): Promise<JournalReceipt[]> {
  const raw = await AsyncStorage.getItem(journalKey);
  const rows = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.every(r => r && typeof r.key === 'string' && Number.isFinite(r.at) &&
      (r.state===undefined || deliveryStates.includes(r.state)) &&
      (r.kmThreshold===undefined || Number.isSafeInteger(r.kmThreshold)))) {
    throw new Error('A Napló értesítési előzménye hibás.');
  }
  return rows;
}

async function readScheduled() {
  return (await Notifications.getAllScheduledNotificationsAsync()).map(observed);
}
const driver: AlertDriver = {
  async snapshot() {
    const [channel, payments, journal, permission, scheduled, presented, raw, journalReceipts] = await Promise.all([
      setupChannel(channelId), setupChannel(taskChannel), setupChannel(journalChannel),
      Notifications.getPermissionsAsync(), readScheduled(), Notifications.getPresentedNotificationsAsync(),
      android ? AsyncStorage.getItem(receiptKey).catch(() => undefined) : null,
      android ? readJournal().catch(()=>undefined) : [],
    ]);
    function access(c: typeof channel) {
      if (!permission.granted) return 'denied';
      return hasChannels && (!c || c.importance === Notifications.AndroidImportance.NONE) ? 'disabled' : 'ready';
    }
    let receipts: StockReceipt[] = [];
    let receiptsUnavailable = raw === undefined;
    try { receipts = readReceipts(raw ?? null); } catch { receiptsUnavailable = true; }
    return {
      access: access(channel), taskAccess: access(payments), limit: ios ? 60 : undefined,
      journalAccess:access(journal), journalReceipts, journalUnreadable:journalReceipts===undefined,
      scheduled,
      presented: presented.map(n => observed(n.request)),
      receipts, receiptsUnavailable,
      budapestDevice: Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Budapest',
    };
  },
  verify: readScheduled,
  verifyPresented: async () => (await Notifications.getPresentedNotificationsAsync()).map(n=>observed(n.request)),
  cancel: identifier => Notifications.cancelScheduledNotificationAsync(identifier),
  dismiss: identifier => Notifications.dismissNotificationAsync(identifier),
  persist: rows => AsyncStorage.setItem(receiptKey, JSON.stringify(rows)),
  persistJournal: rows => AsyncStorage.setItem(journalKey, JSON.stringify(rows)),
  async schedule({identifier, title, body, data, trigger}) {
    const [hour, minute] = typeof trigger === 'string' ? trigger.split(':').map(Number) : [0,0];
    const category = data.taskId ? taskChannel : data.kind === 'home-journal' ? journalChannel : channelId;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {title, body, data: ios ? {...data, scheduledAt:trigger} : data, sound: 'default', autoDismiss: true},
      trigger: typeof trigger === 'string'
        ? { type: Notifications.SchedulableTriggerInputTypes.DAILY, channelId, hour, minute }
        : typeof trigger === 'number'
          ? { type: Notifications.SchedulableTriggerInputTypes.DATE, channelId:android ? category : undefined, date:new Date(trigger) }
          : { channelId: category },
    });
  },
};

// Sorosítás: egy időben egy művelet olvashatja/írhatja az Android riasztásait
// és a már jelzett készletciklusokat. Gyors egymás utáni szerkesztésnél
// az új pillanatkép a megszakított ellenőrzés eredményét is összeveti.
let work = Promise.resolve();
const timeOfTask = (day: string) => budapestTime(day, '09:00');
const taskOnlyHome: Home = {
  documents: emptyDeadlines(), alerts: {mode:'off',time:'09:00'}, stock:emptyStock(),
};

export function useHomeNotifications(
  home: Home, ready: boolean, today: string, tasks: Task[], rules: NotificationRules,
) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const request = useCallback(async (task: boolean) => {
    if (!android && !ios) return;
    try {
      const channels = await Promise.all([setupChannel(channelId), setupChannel(taskChannel), setupChannel(journalChannel)]);
      const access = await Notifications.getPermissionsAsync();
      if (!access.granted && access.canAskAgain) await Notifications.requestPermissionsAsync();
      else if (!task && (!access.granted || channels.some(c =>
        c?.importance === Notifications.AndroidImportance.NONE))) await Linking.openSettings();
    } finally {
      refresh();
    }
  }, [refresh]);
  const requestAccess = useCallback(() => request(false).catch(() => undefined), [request]);
  const requestTaskAccess = useCallback(() => request(true).catch(() => undefined), [request]);
  useEffect(() => {
    if (!ready || (!android && !ios)) return;
    const app = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const listener = Notifications.addNotificationReceivedListener(notification => {
      const data = notification.request.content.data;
      if (homeNotificationTarget(data) || typeof data?.taskId === 'string') refresh();
    });
    return () => { app.remove(); listener.remove(); };
  }, [ready, refresh]);

  // A mozgásnapló, a helynevek és az előzmények nem részei a tervnek.
  // Gyors készletműveletnél az adott napra már kiszámított fizetési terv
  // változatlan; közben nem fogjuk meg a teljes leltár korábbi változatait.
  const plan = useMemo(() => {
    let cached: ReturnType<typeof taskNotices> | undefined;
    let date: string;
    return (day: string) => {
      if (!cached || date !== day) {
        cached = taskNotices(tasks, rules, day, timeOfTask);
        date = day;
      }
      return cached;
    };
  }, [tasks,rules]);
  const {documents,alerts,garage,stock:{items,requests}} = home;
  const input = useMemo(() => ({
    revision, today, plan,
    home: android ? {documents,alerts,garage,stock:{...emptyStock(),items,requests}} : taskOnlyHome,
  }), [revision,today,plan,documents,alerts,garage,items,requests]);
  const [result, setResult] = useState<{input: typeof input; value: AlertStatus}>();
  useEffect(() => {
    if (!ready || (!android && !ios)) return;
    let active = true;
    let waiting = true;
    function enqueue() {
      if (!waiting) return;
      waiting = false;
      work = work.then(async () => {
        if (!active) return;
        try {
          const value = await syncAlerts(input.home, driver, input.plan, Date.now, () => active);
          if (active) setResult({input,value});
        } catch {
          if (active) setResult({input,value: unavailableStatus(input.home,
            'Az értesítések nem ellenőrizhetők. Próbáld újra az ellenőrzést.',true)});
        }
      });
    }
    const timer = setTimeout(enqueue, 220);
    // Ha mentés után azonnal háttérbe kerül az app, ne várjuk ki a késleltetést.
    const transition = AppState.addEventListener('change', state => {
      if (state !== 'active') { clearTimeout(timer); enqueue(); }
    });
    return () => { active = false; clearTimeout(timer); transition.remove(); };
  }, [input,ready]);
  const status = !android ? unavailable : !ready || result?.input !== input ? checking : result.value;
  return useMemo(() => ({...status, rebuild:refresh, requestAccess, requestTaskAccess}),
    [status, refresh, requestAccess, requestTaskAccess]);
}
