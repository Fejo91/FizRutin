import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { channelId, homeNotificationTarget, syncAlerts } from './alerts';
import type { AlertDriver, AlertStatus, Observed, StockReceipt } from './alerts';
import type { Home } from './ledger';

const receiptKey = '@fizrutin/home-processed-cycles';
const notAndroid = Platform.OS !== 'android';
const checking = {status: 'Értesítések ellenőrzése…', warning: false};

async function setupChannel() {
  await Notifications.setNotificationChannelAsync(channelId, {
    name: 'Otthon · Határidők és beszerzések',
    description: 'A beállított határidők és a készlethiány helyi figyelmeztetései.',
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    sound: 'default',
  });
  return Notifications.getNotificationChannelAsync(channelId);
}

function observed(request: Notifications.NotificationRequest): Observed {
  // Az Android DateTrigger.toBundle() a milliszekundumot "value" néven adja
  // vissza. A napi triggerben csak az óra és a perc van, az azonnaliban egyik sem.
  const trigger = request.trigger as {
    type?: string; channelId?: string; value?: number; hour?: number; minute?: number;
  } | null;
  return {
    identifier: request.identifier, title: request.content.title, body: request.content.body,
    data: request.content.data, channel: trigger?.channelId,
    trigger: trigger?.type === 'daily'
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

const driver: AlertDriver = {
  async snapshot() {
    const channel = await setupChannel();
    const [permission, scheduled, presented, raw] = await Promise.all([
      Notifications.getPermissionsAsync(),
      Notifications.getAllScheduledNotificationsAsync(),
      Notifications.getPresentedNotificationsAsync(),
      AsyncStorage.getItem(receiptKey),
    ]);
    return {
      access: !permission.granted ? 'denied' : channel?.importance === Notifications.AndroidImportance.NONE
        ? 'disabled' : 'ready',
      scheduled: scheduled.map(observed),
      presented: presented.map(n => observed(n.request)),
      receipts: readReceipts(raw),
      budapestDevice: Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Budapest',
    };
  },
  cancel: identifier => Notifications.cancelScheduledNotificationAsync(identifier),
  dismiss: identifier => Notifications.dismissNotificationAsync(identifier),
  persist: rows => AsyncStorage.setItem(receiptKey, JSON.stringify(rows)),
  async schedule({identifier, title, body, data, trigger}) {
    const [hour, minute] = typeof trigger === 'string' ? trigger.split(':').map(Number) : [0,0];
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {title, body, data, sound: 'default', autoDismiss: true},
      trigger: typeof trigger === 'string'
        ? { type: Notifications.SchedulableTriggerInputTypes.DAILY, channelId, hour, minute }
        : typeof trigger === 'number'
          ? { type: Notifications.SchedulableTriggerInputTypes.DATE, channelId, date: new Date(trigger) }
          : { channelId },
    });
  },
};

// Sorosítás: egy időben egy művelet olvashatja/írhatja az Android riasztásait
// és a már jelzett készletciklusokat. Gyors egymás utáni szerkesztésnél
// az új pillanatkép a megszakított ellenőrzés eredményét is összeveti.
let work = Promise.resolve();
export function useHomeNotifications(home: Home, ready: boolean, today: string) {
  const [result, setResult] = useState<AlertStatus>(notAndroid
    ? {status: 'A helyi értesítések Androidon érhetők el.', warning: false}
    : checking);
  const [revision, setRevision] = useState(0);
  const force = useRef(false);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const rebuild = useCallback(() => {
    if (notAndroid) return;
    force.current = true;
    setResult(checking);
    refresh();
  }, [refresh]);
  const requestAccess = useCallback(async () => {
    if (notAndroid) return;
    try {
      const channel = await setupChannel();
      const access = await Notifications.getPermissionsAsync();
      if (!access.granted && access.canAskAgain) await Notifications.requestPermissionsAsync();
      else if (!access.granted || channel?.importance === Notifications.AndroidImportance.NONE) await Linking.openSettings();
      refresh();
    } catch {
      setResult({warning: true, status: 'Az értesítési engedélyt az Android beállításaiban ellenőrizd.'});
    }
  }, [refresh]);
  useEffect(() => {
    if (!ready || notAndroid) return;
    const app = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const listener = Notifications.addNotificationReceivedListener(notification => {
      if (homeNotificationTarget(notification.request.content.data)) refresh();
    });
    return () => { app.remove(); listener.remove(); };
  }, [ready, refresh]);
  useEffect(() => {
    if (!ready || notAndroid) return;
    let active = true;
    work = work.then(async () => {
      if (!active) return;
      try {
        const status = await syncAlerts(home, driver, force.current, Date.now, () => active);
        if (active) {
          force.current = false;
          setResult(status);
        }
      } catch {
        if (active) setResult({
          warning: true, status: 'Az Otthon értesítései nem ellenőrizhetők. Próbáld újra az újraépítést.',
        });
      }
    });
    return () => { active = false; };
  }, [home, ready, today, revision]);
  return {...result, rebuild, requestAccess};
}
