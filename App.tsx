import 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import { createStorage } from './src/home/storage';
import { createLedgerStorage, readLedgerStorage } from './src/home/persistLedger';
import { dayKey, type AssetDates, type ShoppingCategory, type Expense, type ShoppingItem } from './src/home/types';
import { changeStock, changeDeadline, emptyHome, validateHome, type Home, type Ledger } from './src/home/ledger';
import { clearCompleted, completeShopping, deleteShopping, parseQuantity, resizeShopping, syncShoppingDetails, undoShopping, type StockData } from './src/home/stock';
import HomeScreen, { DeadlineRow, HomeShortcut, type HomeRoute } from './src/home/HomeScreen';
import { homeNotificationTarget } from './src/home/alerts';
import { useHomeNotifications } from './src/home/useHomeNotifications';
import type { DeadlineBook } from './src/home/deadlines';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildPaymentSummary,
  createPaymentSummarySync,
  PAYMENT_SUMMARY_CHANNEL,
  PAYMENT_SUMMARY_ID,
} from './src/notifications/paymentSummary';
import { NavigationContainer, DefaultTheme, createNavigationContainerRef, useFocusEffect } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  useFonts,
  SpaceGrotesk_400Regular,
  SpaceGrotesk_500Medium,
  SpaceGrotesk_600SemiBold,
} from '@expo-google-fonts/space-grotesk';

type Task = {
  id: string;
  title: string;
  itemType?: 'payment' | 'reminder';
  amount?: number;
  dueMonth: number; // 0-11
  dueDay?: number;
  dueYear?: number; // Rögzített év, ha megadták
  endDueMonth?: number; // Záró hónap, ha intervallum
  endDueDay?: number; // Záró nap, ha intervallum
  endDueYear?: number; // Záró év, ha intervallum
  monthlyAmount?: number; // Az egy hónapra eső összeg (intervallum esetén)
  parentTaskId?: string; // Ha ez egy másik task intervalluma, annak az ID-je
  paid: boolean;
  note?: string;
  recurrence?: 'napi' | 'heti' | 'havi' | 'negyedéves' | 'féléves' | 'éves';
  paymentType?: 'rezsi' | 'előfizetés' | 'egyéb' | 'nincs összeg';
  autoRenew?: boolean;
  paidByMonth?: Record<string, boolean>; // YYYY-MM -> fizetettség felülírása
  paidByOccurrence?: Record<string, boolean>; // YYYY-MM-DD -> fizetettség felülírása
  paidAmounts?: Record<string, number>; // YYYY-MM-DD -> ténylegesen fizetett összeg
  paidAtByOccurrence?: Record<string, string>; // YYYY-MM-DD -> a rendezés tényleges időpontja ISO formátumban
  deletedOccurrences?: Record<string, boolean>; // YYYY-MM-DD -> előfordulás törölve
  billingPeriodLabel?: string; // Csak megjelenítési célú elszámolási időszak címke
  reappearanceMode?: ReappearanceMode; // Mikor váljon újra aktuálissá a következő előfordulás
  predictiveWindowDays?: number;
  annualVisibleFromMonth?: number; // Éves kötelezettségnél ettől a hónaptól látható rendezésig (0-11)
  annualDisplayMonths?: number[]; // Régi mentések kompatibilitásához; betöltéskor kezdő hónappá migráljuk
  // Coverage-period befizetés mezői (csak payment típushoz)
  coverageType?: 'none' | 'period'; // "none" = normál, "period" = időszakot fed le
  coverageStartDate?: string; // YYYY-MM-DD
  coverageEndDate?: string; // YYYY-MM-DD
  allocationMode?: 'dueDateOnly' | 'proratedByDays' | 'equalMonthlySplit'; // statisztikai szétosztás mód
  notificationIds?: string[];
};

type DueStatus = {
  label: string;
  tone: 'danger' | 'warning' | 'muted' | 'accent' | 'success' | 'default';
};

type ActivityStatus = 'late' | 'active' | 'upcoming' | 'settled' | 'background';
type VisibilityModeAfterPaid = 'hideUntilNext' | 'dimInCalendar' | 'alwaysShow';
type ReappearanceMode = 'periodStart' | 'daysBeforeDue';
type StatisticsBasis = 'dueDate' | 'coveragePeriod';

type AppSettings = {
  visibilityModeAfterPaid: VisibilityModeAfterPaid;
  showBackgroundSectionExpanded?: boolean;
  statisticsBasis?: StatisticsBasis;
  shoppingActive?: boolean;
  paymentSummaryEnabled?: boolean;
};

type ParsedBackupPayload = {
  tasks: Task[];
  settings: AppSettings;
  expenses?: Expense[];
  shoppingList?: ShoppingItem[];
  home: Home;
};

type ShoppingPurchaseGroup = {
  id: string;
  purchasedOn: string;
  completedAt: string;
  items: ShoppingItem[];
  totalAmount?: number;
};

type ShoppingNotificationAvailability =
  | 'unknown'
  | 'ready'
  | 'permissionDenied'
  | 'channelDisabled'
  | 'unsupported';

const appStorage = createStorage(AsyncStorage);
const { multiSet: persistImportTransaction, recoverPendingImportTransaction } = appStorage;
const ledgerStorage = createLedgerStorage(persistImportTransaction);

const Tab = createBottomTabNavigator();
const STORAGE_KEY = '@fizrutin/tasks';
const SETTINGS_STORAGE_KEY = '@fizrutin/settings';
const SHOPPING_NOTIFICATION_ID_KEY = '@fizrutin/shopping-notification-id';
const TASK_NOTIFICATION_SCHEMA_STORAGE_KEY = '@fizrutin/task-notification-schema';
const TASK_NOTIFICATION_SCHEMA_VERSION = 'reappearance-rules-v3';
const LAST_EXPORT_AT_STORAGE_KEY = '@fizrutin/last-export-at';
const MAX_IMPORT_TEXT_LENGTH = 20_000_000;
const AUTOMATIC_BACKUP_CURRENT_FILE = 'fizrutin-automatikus-mentes.json';
const AUTOMATIC_BACKUP_PREVIOUS_FILE = 'fizrutin-automatikus-mentes-elozo.json';
const AUTOMATIC_BACKUP_TEMP_FILE = 'fizrutin-automatikus-mentes.tmp';
const navigationRef = createNavigationContainerRef();

Notifications.setNotificationHandler({
  handleNotification: async (notification) => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: !['shopping-list', 'payment-summary'].includes(
      String(notification.request.content.data?.kind)
    ),
    shouldSetBadge: false,
  }),
});

const colors = {
  background: '#07111f',
  surface: 'rgba(15, 29, 46, 0.92)',
  surfaceStrong: 'rgba(29, 48, 69, 0.94)',
  border: 'rgba(148, 163, 184, 0.14)',
  text: '#f4f7fb',
  subtle: '#bdc9d8',
  muted: '#8191a5',
  accent: '#5eead4',
  accent2: '#7dd3fc',
  danger: '#fb7185',
  warning: '#fbbf24',
  success: '#4ade80',
};

const months = [
  'Január',
  'Február',
  'Március',
  'Április',
  'Május',
  'Június',
  'Július',
  'Augusztus',
  'Szeptember',
  'Október',
  'November',
  'December',
];

const monthFromLabels = [
  'januártól',
  'februártól',
  'márciustól',
  'áprilistól',
  'májustól',
  'júniustól',
  'júliustól',
  'augusztustól',
  'szeptembertől',
  'októbertől',
  'novembertől',
  'decembertől',
];

let taskStatusSnapshot: Task[] = [];
let shoppingNotificationSyncQueue: Promise<void> = Promise.resolve();
let shoppingNotificationRevision = 0;
let taskNotificationSyncQueue: Promise<void> = Promise.resolve();
const taskNotificationRevisions = new Map<string, number>();
let appStorageWriteQueue: Promise<void> = Promise.resolve();
let automaticBackupQueue: Promise<string | null> = Promise.resolve(null);
let cachedBudapestDateFormatter: Intl.DateTimeFormat | undefined;
let cachedHungarianNumberFormatter: Intl.NumberFormat | undefined;

function getBudapestDateFormatter() {
  cachedBudapestDateFormatter ??= new Intl.DateTimeFormat('hu-HU', {
    timeZone: 'Europe/Budapest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return cachedBudapestDateFormatter;
}

function getHungarianNumberFormatter() {
  cachedHungarianNumberFormatter ??= new Intl.NumberFormat('hu-HU');
  return cachedHungarianNumberFormatter;
}

function queueAppStorageWrite(operation: () => Promise<void>) {
  const queued = appStorageWriteQueue
    .catch(() => undefined)
    .then(operation);
  appStorageWriteQueue = queued.catch(() => undefined);
  return queued;
}

function queueShoppingNotificationSync(items: ShoppingItem[], active: boolean) {
  const revision = ++shoppingNotificationRevision;
  const snapshot = items.map((item) => ({ ...item }));
  shoppingNotificationSyncQueue = shoppingNotificationSyncQueue
    .catch(() => undefined)
    .then(() => revision === shoppingNotificationRevision
      ? syncShoppingNotification(snapshot, active)
      : undefined);
  return shoppingNotificationSyncQueue;
}

async function ensurePaymentSummaryChannel() {
  await Notifications.setNotificationChannelAsync(PAYMENT_SUMMARY_CHANNEL, {
    name: 'Rendezetlen fizetések',
    description: 'Az aktív, rendezetlen fizetések halk összefoglalója.',
    importance: Notifications.AndroidImportance.LOW,
    sound: null,
    enableVibrate: false,
    vibrationPattern: null,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

const queuePaymentSummarySync = createPaymentSummarySync({
  availability: async () => {
    await ensurePaymentSummaryChannel();
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return 'permissionDenied';
    const channel = await Notifications.getNotificationChannelAsync(PAYMENT_SUMMARY_CHANNEL);
    return channel?.importance === Notifications.AndroidImportance.NONE ? 'channelDisabled' : 'ready';
  },
  presented: async () => {
    const presented = await Notifications.getPresentedNotificationsAsync();
    return presented.find(({ request }) => request.identifier === PAYMENT_SUMMARY_ID)?.request.content;
  },
  show: async (summary) => {
    // Az állandó azonosító a meglévő értesítést frissíti, nem új kártyát ad hozzá.
    await Notifications.scheduleNotificationAsync({
      identifier: PAYMENT_SUMMARY_ID,
      content: {
        title: summary.title,
        body: summary.body,
        data: { targetTab: 'Teendők', kind: 'payment-summary' },
        sticky: true,
        autoDismiss: false,
        sound: false,
        priority: Notifications.AndroidNotificationPriority.LOW,
      },
      trigger: { channelId: PAYMENT_SUMMARY_CHANNEL },
    });
  },
  dismiss: async () => {
    await Notifications.cancelScheduledNotificationAsync(PAYMENT_SUMMARY_ID);
    await Notifications.dismissNotificationAsync(PAYMENT_SUMMARY_ID);
  },
});

function showMessage(title: string, message: string) {
  if (Platform.OS === 'web') window.alert(title + '\n' + message);
  else Alert.alert(title, message);
}

function hasDuplicateIds(items: Array<{ id: string }>) {
  const ids = new Set<string>();
  return items.some((item) => {
    if (ids.has(item.id)) return true;
    ids.add(item.id);
    return false;
  });
}

function hasDuplicateShoppingPurchaseGroupLinks(items: Expense[]) {
  const groupIds = new Set<string>();
  return items.some((item) => {
    if (!item.shoppingPurchaseGroupId) return false;
    if (groupIds.has(item.shoppingPurchaseGroupId)) return true;
    groupIds.add(item.shoppingPurchaseGroupId);
    return false;
  });
}

function hasConflictingShoppingPurchaseGroupDates(items: ShoppingItem[]) {
  const datesByGroup = new Map<string, string>();
  return items.some((item) => {
    if (!item.completed || !item.purchaseGroupId || !item.purchasedOn) return false;
    const knownDate = datesByGroup.get(item.purchaseGroupId);
    if (knownDate !== undefined && knownDate !== item.purchasedOn) return true;
    datesByGroup.set(item.purchaseGroupId, item.purchasedOn);
    return false;
  });
}

function createBackupPayload(
  tasks: Task[],
  expenses: Expense[],
  shoppingList: ShoppingItem[],
  settings: AppSettings,
  home: Home
) {
  return {
    version: 10 as const,
    home,
    exportedAt: new Date().toISOString(),
    settings,
    tasks: tasks.map(({ notificationIds: _notificationIds, ...task }) => task),
    expenses,
    shoppingList,
  };
}

function getAutomaticBackupUris() {
  const baseDir = FileSystem.documentDirectory;
  if (!baseDir) return null;
  return {
    current: `${baseDir}${AUTOMATIC_BACKUP_CURRENT_FILE}`,
    previous: `${baseDir}${AUTOMATIC_BACKUP_PREVIOUS_FILE}`,
    temporary: `${baseDir}${AUTOMATIC_BACKUP_TEMP_FILE}`,
  };
}

async function writeAutomaticDeviceBackup(payload: ReturnType<typeof createBackupPayload>) {
  const uris = getAutomaticBackupUris();
  if (!uris) return null;

  const raw = JSON.stringify(payload);
  if (raw.length > MAX_IMPORT_TEXT_LENGTH) throw new Error('A biztonsági mentés túl nagy.');
  await FileSystem.writeAsStringAsync(uris.temporary, raw, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  const currentInfo = await FileSystem.getInfoAsync(uris.current);
  if (currentInfo.exists) {
    await FileSystem.deleteAsync(uris.previous, { idempotent: true });
    await FileSystem.moveAsync({ from: uris.current, to: uris.previous });
  }
  await FileSystem.moveAsync({ from: uris.temporary, to: uris.current });
  return uris.current;
}

async function readAutomaticDeviceBackup(current: Ledger): Promise<unknown | null> {
  const uris = getAutomaticBackupUris();
  if (!uris) return null;

  for (const uri of [uris.current, uris.previous, uris.temporary]) {
    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) continue;
      const raw = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (raw.length > MAX_IMPORT_TEXT_LENGTH) continue;
      const payload = JSON.parse(raw);
      // Szintaktikailag helyes, de sérült állomány helyett próbáljuk az előzőt.
      if (!Number.isInteger(payload?.version) || payload.version < 5) continue;
      parseBackup(payload, {visibilityModeAfterPaid:'hideUntilNext'}, current);
      return payload;
    } catch (err) {
      console.warn('Automatikus mentés olvasási hiba', err);
    }
  }
  return null;
}

function normalizeImportedSettings(settings?: AppSettings): AppSettings {
  return {
    visibilityModeAfterPaid:
      settings?.visibilityModeAfterPaid === 'hideUntilNext' ||
      settings?.visibilityModeAfterPaid === 'alwaysShow' ||
      settings?.visibilityModeAfterPaid === 'dimInCalendar'
        ? settings.visibilityModeAfterPaid
        : 'dimInCalendar',
    // Ez csak átmeneti UI-állapot, import után is összecsukva induljon.
    showBackgroundSectionExpanded: false,
    statisticsBasis:
      settings?.statisticsBasis === 'coveragePeriod' || settings?.statisticsBasis === 'dueDate'
        ? settings.statisticsBasis
        : 'dueDate',
    shoppingActive: typeof settings?.shoppingActive === 'boolean' ? settings.shoppingActive : true,
    paymentSummaryEnabled: typeof settings?.paymentSummaryEnabled === 'boolean'
      ? settings.paymentSummaryEnabled : true,
  };
}

function parseBackup(payload: unknown, fallbackSettings: AppSettings, current: Ledger): ParsedBackupPayload {
  const {expenses, shopping: shoppingItems} = current;
  const parsedPayload = payload as any;
  const rejectImport = (message: string): never => {throw new Error(message);};
  if (
    !Array.isArray(parsedPayload) &&
    (!parsedPayload || typeof parsedPayload !== 'object')
  ) {
    return rejectImport('Az importált adat formátuma érvénytelen.');
  }

  const rawVersion = Array.isArray(parsedPayload) ? undefined : parsedPayload.version;
  if (
    rawVersion !== undefined &&
    (!Number.isInteger(rawVersion) || rawVersion < 1 || rawVersion > 10)
  ) {
    return rejectImport(
      Number.isInteger(rawVersion) && rawVersion > 10
        ? 'A mentés az app egy újabb, még nem támogatott verziójából származik.'
        : 'A mentés verziószáma érvénytelen.'
    );
  }

  const isCompleteBackupVersion = [5, 6, 7, 8, 9, 10].includes(rawVersion);
  if (isCompleteBackupVersion) {
    if (!parsedPayload.settings || typeof parsedPayload.settings !== 'object' || Array.isArray(parsedPayload.settings)) {
      return rejectImport(`A ${rawVersion}-os verziójú mentésből hiányoznak az érvényes beállítások.`);
    }
    if (!Array.isArray(parsedPayload.expenses) || !Array.isArray(parsedPayload.shoppingList)) {
      return rejectImport(`A ${rawVersion}-os verziójú mentés nem tartalmaz teljes költés- és bevásárlólista-adatot.`);
    }
  }

  const imported = Array.isArray(parsedPayload) ? parsedPayload : parsedPayload.tasks;

  if (!Array.isArray(imported)) {
    return rejectImport('Az importált adat nem tartalmaz érvényes tétellistát.');
  }

  if (rawVersion === 10) {
    const badId = (v: any) => typeof v?.id !== 'string' || !v.id.trim() || v.id !== v.id.trim();
    if (imported.some(badId) || parsedPayload.expenses.some(badId) || parsedPayload.shoppingList.some(badId)) {
      return rejectImport('Hiányzó vagy hibás azonosító.');
    }
    if (parsedPayload.shoppingList.some((v: any) => typeof v.completed !== 'boolean' ||
        (v.completed ? (!v.purchaseGroupId || !v.purchasedOn) : v.purchaseGroupId || v.completedAt || v.purchasedOn))) {
      return rejectImport('Hibás vásárlási állapot vagy hiányzó gyűjtő.');
    }
    const roots = new Set(imported.filter((t: any) => t.parentTaskId === undefined).map((t:any) => t.id));
    if (imported.some((t: any) => t.parentTaskId !== undefined && !roots.has(t.parentTaskId))) {
      return rejectImport('Egy ismétlődő tétel szülője nem található.');
    }
  } else if (parsedPayload.home !== undefined) {
    return rejectImport('Az Otthon adatokat csak 10-es verziójú mentésből lehet beolvasni.');
  }
  const taskCandidates = imported.map((item) => normalizeImportedTask(item));
  if (taskCandidates.some((item) => item === null)) {
    return rejectImport('A mentés legalább egy sérült vagy érvénytelen tételt tartalmaz; semmit sem importáltunk.');
  }
  const normalized = taskCandidates as Task[];
  if (hasDuplicateIds(normalized)) {
    return rejectImport('A mentésben ismétlődő tételazonosító található; semmit sem importáltunk.');
  }

  if (
    !Array.isArray(parsedPayload) &&
    parsedPayload.settings !== undefined &&
    (!parsedPayload.settings || typeof parsedPayload.settings !== 'object' || Array.isArray(parsedPayload.settings))
  ) {
    return rejectImport('A mentés beállításai érvénytelenek.');
  }

  const rawSettings = !Array.isArray(parsedPayload) ? parsedPayload.settings : undefined;
  if (rawSettings) {
    if (
      (rawSettings.visibilityModeAfterPaid !== undefined &&
        !['hideUntilNext', 'dimInCalendar', 'alwaysShow'].includes(rawSettings.visibilityModeAfterPaid)) ||
      (rawSettings.showBackgroundSectionExpanded !== undefined &&
        typeof rawSettings.showBackgroundSectionExpanded !== 'boolean') ||
      (rawSettings.statisticsBasis !== undefined &&
        !['coveragePeriod', 'dueDate'].includes(rawSettings.statisticsBasis)) ||
      (rawSettings.paymentSummaryEnabled !== undefined && typeof rawSettings.paymentSummaryEnabled !== 'boolean') ||
      (rawSettings.shoppingActive !== undefined && typeof rawSettings.shoppingActive !== 'boolean')
    ) {
      return rejectImport('A mentés legalább egy ismeretlen beállításértéket tartalmaz.');
    }
    if (isCompleteBackupVersion && (
      rawSettings.visibilityModeAfterPaid === undefined ||
      rawSettings.showBackgroundSectionExpanded === undefined ||
      rawSettings.statisticsBasis === undefined ||
      rawSettings.shoppingActive === undefined
    )) {
      return rejectImport(`A ${rawVersion}-os verziójú mentés beállításai hiányosak.`);
    }
  }

  const settings = normalizeImportedSettings({
    ...fallbackSettings,
    ...(!Array.isArray(parsedPayload) && parsedPayload.settings !== undefined
      ? parsedPayload.settings
      : {}),
  });

  let importedExpenses: Expense[] | undefined;
  if (!Array.isArray(parsedPayload) && parsedPayload.expenses !== undefined) {
    if (!Array.isArray(parsedPayload.expenses)) {
      return rejectImport('A mentés költéslistájának formátuma érvénytelen.');
    }
    const candidates = parsedPayload.expenses.map((item: unknown) => normalizeImportedExpense(item));
    if (candidates.some((item: Expense | null) => item === null)) {
      return rejectImport('A mentés legalább egy sérült költést tartalmaz; semmit sem importáltunk.');
    }
    importedExpenses = candidates as Expense[];
    if (hasDuplicateIds(importedExpenses)) {
      return rejectImport('A mentésben ismétlődő költésazonosító található; semmit sem importáltunk.');
    }
    if (hasDuplicateShoppingPurchaseGroupLinks(importedExpenses)) {
      return rejectImport('A mentés ugyanahhoz a bevásárláshoz több költést kapcsol; semmit sem importáltunk.');
    }
  }

  let importedShoppingList: ShoppingItem[] | undefined;
  if (!Array.isArray(parsedPayload) && parsedPayload.shoppingList !== undefined) {
    if (!Array.isArray(parsedPayload.shoppingList)) {
      return rejectImport('A mentés bevásárlólistájának formátuma érvénytelen.');
    }
    const candidates = parsedPayload.shoppingList.map((item: unknown) => normalizeShoppingItem(item));
    if (candidates.some((item: ShoppingItem | null) => item === null)) {
      return rejectImport('A mentés legalább egy sérült listaelemet tartalmaz; semmit sem importáltunk.');
    }
    importedShoppingList = candidates as ShoppingItem[];
    if (hasDuplicateIds(importedShoppingList)) {
      return rejectImport('A mentésben ismétlődő listaelem-azonosító található; semmit sem importáltunk.');
    }
    if (hasConflictingShoppingPurchaseGroupDates(importedShoppingList)) {
      return rejectImport('A mentés egyik bevásárlási gyűjtője több dátumot tartalmaz; semmit sem importáltunk.');
    }
  }

  const effectiveExpenses = importedExpenses ?? expenses;
  const effectiveShoppingList = importedShoppingList ?? shoppingItems;
  const effectiveGroups = buildShoppingPurchaseGroups(effectiveShoppingList);
  const effectiveGroupsById = new Map(effectiveGroups.map((group) => [group.id, group] as const));
  const hasMismatchedLinkedDate = effectiveExpenses.some((expense) => {
    if (!expense.shoppingPurchaseGroupId) return false;
    const linkedGroup = effectiveGroupsById.get(expense.shoppingPurchaseGroupId);
    return linkedGroup ? linkedGroup.purchasedOn !== expense.purchasedAt : rawVersion === 10;
  });
  if (hasMismatchedLinkedDate) {
    return rejectImport('A mentésben egy kapcsolt nyugta és bevásárlási gyűjtő dátuma eltér; semmit sem importáltunk.');
  }

  const sourceHome = rawVersion === 10 ? parsedPayload.home : isCompleteBackupVersion ? emptyHome() : current.home;
  const home = validateHome(sourceHome, effectiveShoppingList, effectiveExpenses);
  return {
    home,
    tasks: normalized,
    settings,
    expenses: importedExpenses,
    shoppingList: importedShoppingList,
  };

}

function App() {
  const { width: viewportWidth } = useWindowDimensions();
  const calendarColumnWidth = Math.max(280, Math.min(400, viewportWidth - 52));
  const [tasks, setTasks] = useState<Task[]>([]);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const [ledger, setLedger] = useState<Ledger>(() => ({expenses: [], shopping: [], home: emptyHome()}));
  const {expenses, shopping: shoppingItems, home} = ledger;
  const ledgerRef = useRef(ledger);
  const shoppingItemsRef = useRef(shoppingItems);
  const replaceLedger = useCallback((next: Ledger) => {
    ledgerRef.current = next;
    shoppingItemsRef.current = next.shopping;
    setLedger(next);
  }, []);
  const setExpenses = useCallback((update: (items: Expense[]) => Expense[]) => {
    const current = ledgerRef.current;
    replaceLedger({...current, expenses: update(current.expenses)});
  }, [replaceLedger]);
  const applyStock = useCallback((change: (data: StockData) => StockData, dates?: AssetDates) => {
    replaceLedger(changeStock(ledgerRef.current, change, dates));
    return true;
  }, [replaceLedger]);
  const applyShopping = useCallback((change: (data: StockData) => StockData) => {
    try {
      return applyStock(change);
    } catch (error) {
      showMessage('Sikertelen művelet', error instanceof Error ? error.message : 'Ellenőrizd a készletet.');
      return false;
    }
  }, [applyStock]);
  const applyDeadline = useCallback((change: (book: DeadlineBook) => DeadlineBook) => {
    replaceLedger(changeDeadline(ledgerRef.current, change));
    return true;
  }, [replaceLedger]);
  const [shoppingActive, setShoppingActive] = useState(true);
  const shoppingActiveRef = useRef(shoppingActive);
  shoppingActiveRef.current = shoppingActive;
  const [shoppingNotificationAvailability, setShoppingNotificationAvailability] =
    useState<ShoppingNotificationAvailability>('unknown');
  const [paymentSummaryEnabled, setPaymentSummaryEnabled] = useState(true);
  const [paymentSummaryAvailability, setPaymentSummaryAvailability] =
    useState<ShoppingNotificationAvailability>('unknown');
  const [paymentSummaryRefresh, setPaymentSummaryRefresh] = useState(0);
  const [shoppingTitle, setShoppingTitle] = useState('');
  const [shoppingQuantity, setShoppingQuantity] = useState('');
  const [shoppingNote, setShoppingNote] = useState('');
  const [shoppingAmount, setShoppingAmount] = useState('');
  const [shoppingCategory, setShoppingCategory] = useState<ShoppingCategory>('élelmiszer');
  const [shoppingPurchaseDate, setShoppingPurchaseDate] = useState(() => {
    const currentDate = getBudapestToday();
    return toLocalDateKey(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
  });
  const previousShoppingTodayKeyRef = useRef(shoppingPurchaseDate);
  const [editingShoppingItemId, setEditingShoppingItemId] = useState<string | null>(null);
  const [shoppingSelectionMode, setShoppingSelectionMode] = useState(false);
  const [selectedShoppingIds, setSelectedShoppingIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [storageLoadErrors, setStorageLoadErrors] = useState<string[]>([]);
  const [storageWriteErrors, setStorageWriteErrors] = useState<string[]>([]);
  const [lastExportAt, setLastExportAt] = useState<string | null>(null);
  const [automaticBackupAvailable, setAutomaticBackupAvailable] = useState(false);
  const [lastAutomaticBackupAt, setLastAutomaticBackupAt] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [startDate, setStartDate] = useState('');
  const [note, setNote] = useState('');
  const [recurrence, setRecurrence] = useState<Task['recurrence']>(undefined);
  const [paymentType, setPaymentType] = useState<Task['paymentType']>(undefined);
  const [reappearanceMode, setReappearanceMode] = useState<ReappearanceMode>('periodStart');
  const [reappearanceDaysBefore, setReappearanceDaysBefore] = useState('7');
  const [annualVisibleFromMonth, setAnnualVisibleFromMonth] = useState(0);
  const [endDate, setEndDate] = useState('');
  const [selectedItemType, setSelectedItemType] = useState<'payment' | 'reminder'>('payment');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [showPasteImportModal, setShowPasteImportModal] = useState(false);
  const [hasCoverage, setHasCoverage] = useState(false);
  const [coverageStartDate, setCoverageStartDate] = useState('');
  const [coverageEndDate, setCoverageEndDate] = useState('');
  const [allocationMode, setAllocationMode] = useState<Task['allocationMode']>('dueDateOnly');
  const scrollViewTeendokRef = useRef<ScrollView>(null);
  const scrollViewCalendarRef = useRef<ScrollView>(null);
  const pendingNotificationNavigationRef = useRef<'Lista' | 'Teendők' | 'Otthon' | null>(null);
  const taskNotificationMigrationStartedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSnapshot, setLastSnapshot] = useState<Task[] | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [showAmountModal, setShowAmountModal] = useState(false);
  const [amountInput, setAmountInput] = useState('');
  const [markAsPaidOnCreate, setMarkAsPaidOnCreate] = useState(false);
  const [pasteImportText, setPasteImportText] = useState('');
  const [pasteImportError, setPasteImportError] = useState<string | null>(null);
  const [pendingPayment, setPendingPayment] = useState<{ id: string; year: number; month: number; occurrenceKey?: string } | null>(null);
  const [newPeriodStartDate, setNewPeriodStartDate] = useState('');
  const [newPeriodEndDate, setNewPeriodEndDate] = useState('');
  const [newPeriodAmount, setNewPeriodAmount] = useState('');
  const amountInputRef = useRef<TextInput>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [today, setToday] = useState(getBudapestToday());
  const [visibleCalendarIndex, setVisibleCalendarIndex] = useState(() => getBudapestToday().getMonth());
  const [activeTab, setActiveTab] = useState('Teendők');
  const [homeTarget, setHomeTarget] = useState<{route: HomeRoute; revision: number}>({route:{page:'dashboard'},revision:0});
  const homeToday = toLocalDateKey(today.getFullYear(),today.getMonth(),today.getDate());
  const homeNotifications = useHomeNotifications(home, !loading && storageLoadErrors.length===0, homeToday);
  const openHome = useCallback((route: HomeRoute = {page:'dashboard'}) => {
    setHomeTarget(prev => ({route, revision: prev.revision+1}));
    if (navigationRef.isReady()) navigationRef.navigate('Otthon' as never);
    else pendingNotificationNavigationRef.current = 'Otthon';
  }, []);
  const editingRow = editingShoppingItemId ? shoppingItems.find(i=>i.id===editingShoppingItemId) : undefined;
  const calendarDeadlines = useMemo(() => home.documents.deadlines.filter(d=>!d.archived)
    .sort((a,b)=>a.due.localeCompare(b.due)), [home.documents.deadlines]);
  const [visibilityModeAfterPaid, setVisibilityModeAfterPaid] = useState<VisibilityModeAfterPaid>('dimInCalendar');
  const [showBackgroundSectionExpanded, setShowBackgroundSectionExpanded] = useState(false);
  const [statisticsBasis, setStatisticsBasis] = useState<StatisticsBasis>('dueDate');
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showReceiptScanner, setShowReceiptScanner] = useState(false);
  const [showReceiptTextModal, setShowReceiptTextModal] = useState(false);
  const [receiptTextInput, setReceiptTextInput] = useState('');
  const [receiptTextError, setReceiptTextError] = useState<string | null>(null);
  const [expenseMerchant, setExpenseMerchant] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState('');
  const [expenseCategory, setExpenseCategory] = useState<Expense['category']>('élelmiszer');
  const [expenseNote, setExpenseNote] = useState('');
  const [expenseSource, setExpenseSource] = useState<Expense['source']>('manual');
  const [receiptCode, setReceiptCode] = useState<string | undefined>();
  const [expenseShoppingPurchaseGroupId, setExpenseShoppingPurchaseGroupId] = useState<string | undefined>();
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState<Expense['category'] | 'mind'>('mind');
  const expenseSaveInProgressRef = useRef(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
    confirmLabel?: string;
    tone?: 'danger' | 'positive';
  } | null>(null);
  const storageLoadSucceededRef = useRef({
    tasks: false,
    expenses: false,
    settings: false,
    shopping: false,
  });

  const [fontsLoaded] = useFonts({
    SpaceGrotesk_400Regular,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_600SemiBold,
  });

  const reportStorageWriteError = useCallback((area: string, err: unknown) => {
    console.warn(`${area} mentési hiba`, err);
    setStorageWriteErrors((current) => current.includes(area) ? current : [...current, area]);
  }, []);

  const markStorageWriteSucceeded = useCallback((area: string) => {
    setStorageWriteErrors((current) => current.includes(area)
      ? current.filter((item) => item !== area)
      : current);
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const stored = await appStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) throw new Error('A tárolt tétellista formátuma érvénytelen.');
        const candidates = parsed.map((item) => normalizeImportedTask(item));
        if (candidates.some((item) => item === null)) throw new Error('A tárolt tétellista sérült elemet tartalmaz.');
        const normalized = candidates as Task[];
        if (hasDuplicateIds(normalized)) throw new Error('A tárolt tétellista ismétlődő azonosítót tartalmaz.');
        setTasks(normalized);
      } else {
        setTasks(normalizeTasks(getSampleTasks()));
      }
      storageLoadSucceededRef.current.tasks = true;
      setStorageLoadErrors((current) => current.filter((key) => key !== 'tasks'));
    } catch (err) {
      console.warn('Hiba a betöltéskor', err);
      setTasks(normalizeTasks(getSampleTasks()));
      setStorageLoadErrors((current) => Array.from(new Set([...current, 'tasks'])));
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const [stored, storedLastExportAt] = await Promise.all([
        appStorage.getItem(SETTINGS_STORAGE_KEY),
        AsyncStorage.getItem(LAST_EXPORT_AT_STORAGE_KEY),
      ]);
      if (storedLastExportAt && Number.isFinite(Date.parse(storedLastExportAt))) {
        setLastExportAt(storedLastExportAt);
      }
      if (stored) {
        const parsed: AppSettings = JSON.parse(stored);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('A tárolt beállítások formátuma érvénytelen.');
        }
        if (
          parsed.visibilityModeAfterPaid !== undefined &&
          !['hideUntilNext', 'dimInCalendar', 'alwaysShow'].includes(parsed.visibilityModeAfterPaid)
        ) {
          throw new Error('A tárolt megjelenítési mód érvénytelen.');
        }
        if (
          parsed.statisticsBasis !== undefined &&
          !['coveragePeriod', 'dueDate'].includes(parsed.statisticsBasis)
        ) {
          throw new Error('A tárolt statisztikai beállítás érvénytelen.');
        }
        if (
          parsed.showBackgroundSectionExpanded !== undefined &&
          typeof parsed.showBackgroundSectionExpanded !== 'boolean'
        ) {
          throw new Error('A tárolt háttérszakasz-beállítás érvénytelen.');
        }
        if (parsed.visibilityModeAfterPaid) {
          setVisibilityModeAfterPaid(parsed.visibilityModeAfterPaid);
        }
        if (parsed.paymentSummaryEnabled !== undefined && typeof parsed.paymentSummaryEnabled !== 'boolean') {
          throw new Error('A fizetési értesítés beállítása érvénytelen.');
        }
        setPaymentSummaryEnabled(parsed.paymentSummaryEnabled ?? true);
        // Az előzmények minden appindításkor összecsukva indulnak. A korábbi
        // mentésekben eltárolt nyitott állapot nem teheti vissza a rendezett
        // kártyákat a Teendők fő nézetébe.
        setShowBackgroundSectionExpanded(false);
        if (parsed.statisticsBasis === 'coveragePeriod' || parsed.statisticsBasis === 'dueDate') {
          setStatisticsBasis(parsed.statisticsBasis);
        } else {
          setStatisticsBasis('dueDate');
        }
      }
      storageLoadSucceededRef.current.settings = true;
      setStorageLoadErrors((current) => current.filter((key) => key !== 'settings'));
    } catch (err) {
      console.warn('Hiba a beállítások betöltéskor', err);
      setStorageLoadErrors((current) => Array.from(new Set([...current, 'settings'])));
    }
  }, []);

  const loadLedger = useCallback(async () => {
    try {
      ledgerStorage.reset();
      const {rawExpenses,rawShopping,active,home:rawHome} = await readLedgerStorage(appStorage);
      const expenses = JSON.parse(rawExpenses ?? '[]').map(normalizeImportedExpense);
      const shopping = JSON.parse(rawShopping ?? '[]').map(normalizeShoppingItem);
      if (expenses.includes(null) || shopping.includes(null) || hasDuplicateIds(expenses) ||
          hasDuplicateIds(shopping) || hasDuplicateShoppingPurchaseGroupLinks(expenses) ||
          hasConflictingShoppingPurchaseGroupDates(shopping)) throw new Error('Sérült vagy ismétlődő vásárlás.');
      const home = validateHome(rawHome ?? emptyHome(), shopping, expenses);
      replaceLedger({expenses, shopping, home});
      if (active !== null) setShoppingActive(active === 'true');
      storageLoadSucceededRef.current.shopping = true;
      storageLoadSucceededRef.current.expenses = true;
      setStorageLoadErrors(current => current.filter(k => k !== 'shopping' && k !== 'expenses'));
    } catch (err) {
      console.warn('Költések, bevásárlólista és Otthon betöltési hibája', err);
      setStorageLoadErrors(current => Array.from(new Set([...current, 'expenses', 'shopping'])));
    }
  }, [replaceLedger]);

  const refreshShoppingNotificationAvailability = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setShoppingNotificationAvailability('unsupported');
      return;
    }
    try {
      const permission = await Notifications.getPermissionsAsync();
      if (!permission.granted) {
        setShoppingNotificationAvailability('permissionDenied');
        return;
      }
      const channel = await Notifications.getNotificationChannelAsync('shopping-list');
      setShoppingNotificationAvailability(
        channel?.importance === Notifications.AndroidImportance.NONE ? 'channelDisabled' : 'ready'
      );
    } catch (err) {
      console.warn('Értesítési állapot ellenőrzési hiba', err);
      setShoppingNotificationAvailability('unknown');
    }
  }, []);

  const requestShoppingNotificationAccess = useCallback(async () => {
    if (Platform.OS !== 'android') return false;
    let granted = false;
    try {
      let permission = await Notifications.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await Notifications.requestPermissionsAsync();
      }
      granted = permission.granted;
      if (granted) {
        await queueShoppingNotificationSync(shoppingItemsRef.current, shoppingActiveRef.current);
      }
    } catch (err) {
      console.warn('Értesítési engedélykérés hiba', err);
    } finally {
      await refreshShoppingNotificationAvailability();
    }
    return granted;
  }, [refreshShoppingNotificationAvailability]);

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setStorageLoadErrors([]);
    storageLoadSucceededRef.current = {
      tasks: false,
      expenses: false,
      settings: false,
      shopping: false,
    };
    try {
      await queueAppStorageWrite(recoverPendingImportTransaction);
    } catch (err) {
      console.warn('Félbemaradt import helyreállítási hibája', err);
      setStorageLoadErrors(['tasks', 'expenses', 'settings', 'shopping']);
      setLoading(false);
      return;
    }
    await Promise.all([loadTasks(), loadSettings(), loadLedger()]);
    setLoading(false);
  }, [loadTasks, loadSettings, loadLedger]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    if (!loading && storageLoadSucceededRef.current.tasks) {
      void queueAppStorageWrite(() => appStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)))
        .then(() => markStorageWriteSucceeded('tételek'))
        .catch((err) => reportStorageWriteError('tételek', err));
    }
  }, [tasks, loading, markStorageWriteSucceeded, reportStorageWriteError]);

  useEffect(() => {
    if (
      Platform.OS !== 'android' ||
      loading ||
      !storageLoadSucceededRef.current.tasks ||
      taskNotificationMigrationStartedRef.current
    ) return;

    taskNotificationMigrationStartedRef.current = true;
    void (async () => {
      try {
        const schemaVersion = await appStorage.getItem(TASK_NOTIFICATION_SCHEMA_STORAGE_KEY);
        if (schemaVersion === TASK_NOTIFICATION_SCHEMA_VERSION) return;

        // Frissítéskor nem kérünk kéretlenül engedélyt. Ha az már adott,
        // egyszer újraépítjük az ütemezést az aktuális éves szabályokkal.
        const permission = await Notifications.getPermissionsAsync();
        if (!permission.granted) return;

        const notificationIdsByTask = new Map<string, string[]>();
        await Promise.all(tasks.map((task) =>
          replaceTaskNotifications(task, task.notificationIds ?? [], (notificationIds) => {
            notificationIdsByTask.set(task.id, notificationIds);
          })
        ));

        setTasks((current) => {
          const reconciled = current.map((task) => {
            const notificationIds = notificationIdsByTask.get(task.id);
            return notificationIds ? { ...task, notificationIds } : task;
          });
          tasksRef.current = reconciled;
          return reconciled;
        });

        await queueAppStorageWrite(() => appStorage.multiSet([
          [STORAGE_KEY, JSON.stringify(tasksRef.current)],
          [TASK_NOTIFICATION_SCHEMA_STORAGE_KEY, TASK_NOTIFICATION_SCHEMA_VERSION],
        ]));
      } catch (err) {
        console.warn('Tételértesítések frissítés utáni helyreállítási hibája', err);
      }
    })();
  }, [loading, tasks]);

  useEffect(() => {
    if (
      loading ||
      !storageLoadSucceededRef.current.expenses ||
      !storageLoadSucceededRef.current.shopping
    ) return;
    void queueAppStorageWrite(() => ledgerStorage.write(ledger, shoppingActive))
      .then(() => markStorageWriteSucceeded('költések, bevásárlólista és Otthon'))
      .catch((err) => reportStorageWriteError('költések, bevásárlólista és Otthon', err));
  }, [ledger, shoppingActive, loading, markStorageWriteSucceeded, reportStorageWriteError]);

  useEffect(() => {
    if (loading || !storageLoadSucceededRef.current.shopping) return;
    void queueShoppingNotificationSync(shoppingItems, shoppingActive)
      .catch(() => undefined);
  }, [shoppingItems, shoppingActive, loading]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const openNotificationTarget = (target: 'Lista' | 'Teendők') => {
      if (navigationRef.isReady()) {
        pendingNotificationNavigationRef.current = null;
        navigationRef.navigate(target as never);
      } else {
        pendingNotificationNavigationRef.current = target;
      }
    };
    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification.request.content.data;
      const homeRoute = homeNotificationTarget(data);
      if (homeRoute) {
        openHome(homeRoute);
        Notifications.clearLastNotificationResponse();
        return;
      }
      const target = data?.targetTab === 'Lista' ? 'Lista'
        : data?.targetTab === 'Teendők' || typeof data?.taskId === 'string' ? 'Teendők' : null;
      if (!target) return;
      openNotificationTarget(target);
      Notifications.clearLastNotificationResponse();
    };
    const initialResponse = Notifications.getLastNotificationResponse();
    handleResponse(initialResponse);
    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    return () => subscription.remove();
  }, [openHome]);

  useEffect(() => {
    if (!loading && storageLoadSucceededRef.current.settings) {
      const settings: AppSettings = {
        visibilityModeAfterPaid,
        showBackgroundSectionExpanded: false,
        statisticsBasis,
        shoppingActive,
        paymentSummaryEnabled,
      };
      void queueAppStorageWrite(() => appStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings)))
        .then(() => markStorageWriteSucceeded('beállítások'))
        .catch((err) => reportStorageWriteError('beállítások', err));
    }
  }, [
    visibilityModeAfterPaid,
    statisticsBasis,
    shoppingActive,
    loading,
    paymentSummaryEnabled,
    markStorageWriteSucceeded,
    reportStorageWriteError,
  ]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const uris = getAutomaticBackupUris();
    if (!uris) return;

    void (async () => {
      for (const uri of [uris.current, uris.previous]) {
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists) continue;
        setAutomaticBackupAvailable(true);
        if (typeof info.modificationTime === 'number') {
          setLastAutomaticBackupAt(new Date(info.modificationTime * 1000).toISOString());
        }
        break;
      }
    })().catch((err) => reportStorageWriteError('automatikus eszközmentés', err));
  }, [reportStorageWriteError]);

  useEffect(() => {
    if (
      Platform.OS === 'web' ||
      loading ||
      storageLoadErrors.length > 0 ||
      !storageLoadSucceededRef.current.tasks ||
      !storageLoadSucceededRef.current.expenses ||
      !storageLoadSucceededRef.current.settings ||
      !storageLoadSucceededRef.current.shopping
    ) return;

    const timeout = setTimeout(() => {
      const payload = createBackupPayload(tasks, expenses, shoppingItems, {
        visibilityModeAfterPaid,
        showBackgroundSectionExpanded: false,
        statisticsBasis,
        shoppingActive,
        paymentSummaryEnabled,
      }, home);
      automaticBackupQueue = automaticBackupQueue.catch(() => null).then(() => writeAutomaticDeviceBackup(payload));
      void automaticBackupQueue
        .then((uri) => {
          if (!uri) return;
          setAutomaticBackupAvailable(true);
          setLastAutomaticBackupAt(payload.exportedAt);
          markStorageWriteSucceeded('automatikus eszközmentés');
        })
        .catch((err) => reportStorageWriteError('automatikus eszközmentés', err));
    }, 1500);

    return () => clearTimeout(timeout);
  }, [
    expenses,
    home,
    loading,
    markStorageWriteSucceeded,
    reportStorageWriteError,
    shoppingActive,
    shoppingItems,
    statisticsBasis,
    storageLoadErrors.length,
    tasks,
    visibilityModeAfterPaid,
    paymentSummaryEnabled,
  ]);

  useEffect(() => {
    if (!__DEV__) return;
    const report = [
      ...runCoverageAllocationSelfTests(),
      ...runMonthlyBillSummarySelfTests(),
      ...runPaymentRecurrenceSelfTests(),
      ...runShoppingPurchaseSelfTests(),
      ...runReceiptParserSelfTests(),
    ];
    const failed = report.filter((item) => !item.pass);
    if (failed.length > 0) {
      console.warn('[CoverageTests] FAILED', JSON.stringify(failed));
    }
  }, []);

  useEffect(() => {
    void refreshShoppingNotificationAvailability();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshShoppingNotificationAvailability();
    });
    return () => subscription.remove();
  }, [refreshShoppingNotificationAvailability]);

  const toggleShoppingNotifications = useCallback(() => {
    if (shoppingActive) {
      shoppingActiveRef.current = false;
      setShoppingActive(false);
      return;
    }
    shoppingActiveRef.current = true;
    setShoppingActive(true);
    void requestShoppingNotificationAccess();
  }, [requestShoppingNotificationAccess, shoppingActive]);

  const addShoppingItem = useCallback(() => {
    const normalizedTitle = shoppingTitle.trim().slice(0, 160);
    if (!normalizedTitle) return;
    const editingItem = editingShoppingItemId
      ? shoppingItems.find((item) => item.id === editingShoppingItemId)
      : undefined;
    const normalizedAmountText = shoppingAmount.trim().replace(/\s/g, '').replace(',', '.');
    const parsedAmount = normalizedAmountText ? Number(normalizedAmountText) : undefined;
    if (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
      Alert.alert('Érvénytelen összeg', 'Az ár legyen nullánál nagyobb szám, vagy hagyd üresen.');
      return;
    }
    const amount = parsedAmount !== undefined ? Math.round(parsedAmount) : undefined;
    if (amount !== undefined && amount < 1) {
      Alert.alert('Érvénytelen összeg', 'Az ár legalább 1 Ft legyen, vagy hagyd üresen.');
      return;
    }
    const editedPurchaseDate = shoppingPurchaseDate.trim();
    if (editingItem?.completed && !isValidDateKey(editedPurchaseDate)) {
      Alert.alert('Érvénytelen vásárlási dátum', 'A dátum formátuma ÉÉÉÉ-HH-NN legyen.');
      return;
    }

    if (editingShoppingItemId) {
      if (!editingItem) return showMessage('A tétel megváltozott', 'Nyisd meg újra a bevásárlólistát.');
      if (!applyShopping(data => {
        if (editingItem.procurementId && !editingItem.completed) {
          const quantity = parseQuantity(shoppingQuantity, editingItem.stockUnit!);
          if (quantity !== editingItem.stockQuantity) data = resizeShopping(data, editingShoppingItemId, quantity);
        }
        const shopping = data.shopping.map(item => {
          if (item.id === editingShoppingItemId) return {
            ...item, title: normalizedTitle, category: shoppingCategory, amount,
            note: shoppingNote.trim().slice(0, 240) || undefined,
            quantity: item.procurementId ? item.quantity : shoppingQuantity.trim().slice(0, 60) || undefined,
            purchasedOn: item.completed ? editedPurchaseDate : undefined,
          };
          return editingItem.completed && editingItem.purchaseGroupId && editingItem.purchaseGroupId === item.purchaseGroupId && item.completed
            ? {...item, purchasedOn: editedPurchaseDate} : item;
        });
        return syncShoppingDetails({...data, shopping});
      })) return;
      setEditingShoppingItemId(null);
    } else {
      const item: ShoppingItem = {
        id: createId(), title: normalizedTitle,
        quantity: shoppingQuantity.trim().slice(0, 60) || undefined,
        note: shoppingNote.trim().slice(0, 240) || undefined,
        category: shoppingCategory, amount, completed: false, createdAt: new Date().toISOString(),
      };
      if (!applyShopping(data => ({...data, shopping: [item, ...data.shopping]}))) return;
      if (shoppingActive) void requestShoppingNotificationAccess();
    }
    setShoppingTitle('');
    setShoppingQuantity('');
    setShoppingNote('');
    setShoppingAmount('');
    setShoppingCategory('élelmiszer');
    const currentDate = getBudapestToday();
    setShoppingPurchaseDate(toLocalDateKey(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      currentDate.getDate()
    ));
  }, [applyShopping, editingShoppingItemId, requestShoppingNotificationAccess, shoppingActive, shoppingAmount, shoppingCategory, shoppingItems, shoppingNote, shoppingPurchaseDate, shoppingQuantity, shoppingTitle]);

  const editShoppingItem = useCallback((item: ShoppingItem) => {
    setEditingShoppingItemId(item.id);
    setShoppingTitle(item.title);
    setShoppingQuantity(item.stockQuantity !== undefined ? String(item.stockQuantity).replace('.', ',') : item.quantity ?? '');
    setShoppingNote(item.note ?? '');
    setShoppingAmount(item.amount !== undefined ? String(item.amount) : '');
    setShoppingCategory(item.category);
    if (item.completed && item.purchasedOn) setShoppingPurchaseDate(item.purchasedOn);
  }, []);

  const cancelShoppingItemEdit = useCallback(() => {
    setEditingShoppingItemId(null);
    setShoppingTitle('');
    setShoppingQuantity('');
    setShoppingNote('');
    setShoppingAmount('');
    setShoppingCategory('élelmiszer');
    const currentDate = getBudapestToday();
    setShoppingPurchaseDate(toLocalDateKey(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      currentDate.getDate()
    ));
  }, []);

  const completeShoppingItems = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const purchasedOn = shoppingPurchaseDate.trim();
    if (!isValidDateKey(purchasedOn)) {
      Alert.alert('Érvénytelen vásárlási dátum', 'A dátum formátuma ÉÉÉÉ-HH-NN legyen.');
      return;
    }
    if (editingShoppingItemId && ids.includes(editingShoppingItemId)) {
      cancelShoppingItemEdit();
    }
    if (!applyShopping(data => completeShopping(data, ids, purchasedOn))) return;
    setSelectedShoppingIds(new Set());
    setShoppingSelectionMode(false);
    setShoppingPurchaseDate(dayKey());
  }, [applyShopping, cancelShoppingItemEdit, editingShoppingItemId, shoppingPurchaseDate]);

  const toggleShoppingItem = useCallback((id: string) => {
    const target = shoppingItems.find(item => item.id === id);
    if (!target || target !== ledgerRef.current.shopping.find(item => item.id === id)) return;
    if (!target.completed) {
      completeShoppingItems([id]);
      return;
    }
    if (applyShopping(data => undoShopping(data, id)) && editingShoppingItemId === id) cancelShoppingItemEdit();
  }, [applyShopping, cancelShoppingItemEdit, completeShoppingItems, editingShoppingItemId, shoppingItems]);

  const toggleShoppingSelection = useCallback((id: string) => {
    setSelectedShoppingIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const cancelShoppingSelection = useCallback(() => {
    setSelectedShoppingIds(new Set());
    setShoppingSelectionMode(false);
  }, []);

  const deleteShoppingItem = useCallback((id: string) => {
    if (editingShoppingItemId === id) cancelShoppingItemEdit();
    const deletedItem = shoppingItems.find((item) => item.id === id);
    const isLastOpenItem = deletedItem?.completed === false &&
      shoppingItems.filter((item) => !item.completed).length === 1;
    if (isLastOpenItem) setShoppingSelectionMode(false);
    if (!applyShopping(data => deleteShopping(data, id))) return;
    setSelectedShoppingIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, [applyShopping, cancelShoppingItemEdit, editingShoppingItemId, shoppingItems]);

  const clearCompletedShoppingItems = useCallback(() => {
    const editingItem = editingShoppingItemId
      ? shoppingItems.find((item) => item.id === editingShoppingItemId)
      : undefined;
    if (editingItem?.completed) cancelShoppingItemEdit();
    if (!applyShopping(clearCompleted)) return;
    setSelectedShoppingIds(new Set());
    setShoppingSelectionMode(false);
  }, [applyShopping, cancelShoppingItemEdit, editingShoppingItemId, shoppingItems]);

  const editingTask = useMemo(
    () => editingTaskId ? tasks.find((task) => task.id === editingTaskId) ?? null : null,
    [editingTaskId, tasks]
  );

  const taskEditScheduleLocked = useMemo(
    () => Boolean(
      editingTask &&
      (hasTaskOccurrenceHistory(editingTask) || tasks.some((task) => task.parentTaskId === editingTask.id))
    ),
    [editingTask, tasks]
  );

  const resetTaskForm = useCallback(() => {
    setTitle('');
    setAmount('');
    setStartDate('');
    setEndDate('');
    setNote('');
    setRecurrence(undefined);
    setPaymentType(undefined);
    setReappearanceMode('periodStart');
    setReappearanceDaysBefore('7');
    setAnnualVisibleFromMonth(0);
    setHasCoverage(false);
    setCoverageStartDate('');
    setCoverageEndDate('');
    setAllocationMode('dueDateOnly');
    setMarkAsPaidOnCreate(false);
    setSelectedItemType('payment');
    setEditingTaskId(null);
    setError(null);
  }, []);

  const openNewTaskModal = useCallback((prefillDate?: string) => {
    resetTaskForm();
    if (prefillDate) setStartDate(prefillDate);
    setShowAddModal(true);
  }, [resetTaskForm]);

  const openTaskEditor = useCallback((task: Task) => {
    const rootId = task.parentTaskId ?? task.id;
    const sourceTask = normalizeTask(tasks.find((candidate) => candidate.id === rootId) ?? task);
    setTitle(sourceTask.title);
    setAmount(sourceTask.amount === undefined ? '' : String(sourceTask.amount));
    setStartDate(formatTaskDateInput(sourceTask));
    setEndDate(formatTaskEndDateInput(sourceTask));
    setNote(sourceTask.note ?? '');
    setRecurrence(sourceTask.recurrence);
    setPaymentType(sourceTask.paymentType);
    setReappearanceMode(sourceTask.reappearanceMode ?? 'periodStart');
    setReappearanceDaysBefore(String(
      sourceTask.predictiveWindowDays ?? defaultPredictiveWindowDays(sourceTask.recurrence)
    ));
    setAnnualVisibleFromMonth(
      sourceTask.recurrence === 'éves' ? getAnnualVisibleFromMonth(sourceTask) : 0
    );
    setHasCoverage(sourceTask.coverageType === 'period');
    setCoverageStartDate(sourceTask.coverageStartDate ?? '');
    setCoverageEndDate(sourceTask.coverageEndDate ?? '');
    setAllocationMode(sourceTask.allocationMode ?? 'dueDateOnly');
    setSelectedItemType(sourceTask.itemType ?? 'payment');
    setMarkAsPaidOnCreate(false);
    setEditingTaskId(sourceTask.id);
    setError(null);
    setShowDetailsModal(false);
    setSelectedTask(null);
    setNewPeriodStartDate('');
    setNewPeriodEndDate('');
    setNewPeriodAmount('');
    setShowAddModal(true);
  }, [tasks]);

  const addTask = useCallback(() => {
    if (!title.trim()) {
      setError('Adj meg egy megnevezést.');
      return;
    }

    const sourceTask = editingTaskId
      ? tasks.find((task) => task.id === editingTaskId)
      : undefined;
    if (editingTaskId && !sourceTask) {
      setError('A szerkesztett tétel már nem található. Zárd be az ablakot, majd próbáld újra.');
      return;
    }
    const scheduleLocked = Boolean(
      sourceTask &&
      (hasTaskOccurrenceHistory(sourceTask) || tasks.some((task) => task.parentTaskId === sourceTask.id))
    );
    const effectiveItemType = scheduleLocked
      ? (sourceTask?.itemType ?? 'payment')
      : selectedItemType;

    const amountText = amount.trim();
    const totalAmount = amountText ? Number(amountText) : undefined;
    if (totalAmount !== undefined && (!Number.isFinite(totalAmount) || totalAmount < 0)) {
      setError('Az összeg csak nulla vagy pozitív szám lehet.');
      return;
    }

    const todayDate = getBudapestToday();
    const parsedDate = scheduleLocked && sourceTask
      ? { dueYear: sourceTask.dueYear, dueMonth: sourceTask.dueMonth, dueDay: sourceTask.dueDay }
      : startDate.trim()
        ? parseMonthDay(startDate)
        : { dueMonth: todayDate.getMonth(), dueDay: undefined };
    if (!parsedDate) {
      setError('Adj meg egy érvényes kezdő dátumot (ÉÉÉÉ-HH-NN), vagy hagyd üresen.');
      return;
    }

    let parsedEndDate = null as ReturnType<typeof parseMonthDay> | null;
    if (scheduleLocked && sourceTask?.endDueMonth !== undefined) {
      parsedEndDate = {
        dueYear: sourceTask.endDueYear,
        dueMonth: sourceTask.endDueMonth,
        dueDay: sourceTask.endDueDay,
      };
    } else if (!scheduleLocked && endDate.trim()) {
      parsedEndDate = parseMonthDay(endDate);
      if (!parsedEndDate) {
        setError('Adj meg egy érvényes befejező dátumot (ÉÉÉÉ-HH-NN), vagy hagyd üresen.');
        return;
      }
    }

    const startUnchanged = Boolean(sourceTask && startDate === formatTaskDateInput(sourceTask));
    const endUnchanged = Boolean(sourceTask && endDate === formatTaskEndDateInput(sourceTask));
    const dueMonth = scheduleLocked && sourceTask ? sourceTask.dueMonth : parsedDate.dueMonth;
    const dueDay = scheduleLocked && sourceTask ? sourceTask.dueDay : parsedDate.dueDay;
    const dueYear = sourceTask && (scheduleLocked || startUnchanged)
      ? sourceTask.dueYear
      : (parsedDate.dueYear ?? todayDate.getFullYear());
    const endDueMonth = scheduleLocked && sourceTask ? sourceTask.endDueMonth : parsedEndDate?.dueMonth;
    const endDueDay = scheduleLocked && sourceTask ? sourceTask.endDueDay : parsedEndDate?.dueDay;
    const endDueYear = sourceTask && (scheduleLocked || (endUnchanged && startUnchanged))
      ? sourceTask.endDueYear
      : (parsedEndDate ? (parsedEndDate.dueYear ?? dueYear ?? todayDate.getFullYear()) : undefined);

    if (endDueMonth !== undefined) {
      const resolvedStartYear = dueYear ?? todayDate.getFullYear();
      const resolvedEndYear = endDueYear ?? resolvedStartYear;
      const resolvedEndDay = endDueDay ?? new Date(resolvedEndYear, endDueMonth + 1, 0).getDate();
      const resolvedStartDate = new Date(resolvedStartYear, dueMonth, dueDay ?? 1);
      const resolvedEndDate = new Date(resolvedEndYear, endDueMonth, resolvedEndDay);
      if (resolvedEndDate < resolvedStartDate) {
        setError('A befejező dátum nem lehet korábbi, mint a kezdő dátum.');
        return;
      }
    }

    if (
      scheduleLocked &&
      paymentType === 'rezsi' &&
      paymentType !== sourceTask?.paymentType &&
      sourceTask?.recurrence !== 'havi'
    ) {
      setError('Rendezési előzménnyel a „rezsi” típus csak havi ismétlődésnél választható.');
      return;
    }

    const requestedRecurrence = paymentType === 'rezsi' ? 'havi' : recurrence;
    const finalRecurrence = scheduleLocked ? sourceTask?.recurrence : requestedRecurrence;
    const reappearanceDaysText = reappearanceDaysBefore.trim();
    const parsedReappearanceDays = Number(reappearanceDaysText);
    if (
      finalRecurrence &&
      reappearanceMode === 'daysBeforeDue' &&
      (!reappearanceDaysText || !Number.isInteger(parsedReappearanceDays) || parsedReappearanceDays < 0 || parsedReappearanceDays > 3650)
    ) {
      setError('Az újramegjelenés napjainak száma 0 és 3650 közötti egész szám legyen.');
      return;
    }
    if (
      finalRecurrence === 'éves' &&
      reappearanceMode === 'periodStart' &&
      annualVisibleFromMonth > dueMonth
    ) {
      setError('Az éves tétel kezdő megjelenési hónapja nem lehet későbbi az esedékesség hónapjánál.');
      return;
    }

    let parsedCoverageStart = null as ReturnType<typeof parseMonthDay> | null;
    let parsedCoverageEnd = null as ReturnType<typeof parseMonthDay> | null;
    if (!scheduleLocked && hasCoverage && effectiveItemType === 'payment') {
      if (!coverageStartDate.trim() || !coverageEndDate.trim()) {
        setError('Időszak lefedésénél mindkét dátum megadása kötelező.');
        return;
      }
      parsedCoverageStart = parseMonthDay(coverageStartDate);
      parsedCoverageEnd = parseMonthDay(coverageEndDate);
      if (!parsedCoverageStart || !parsedCoverageEnd) {
        setError('Érvénytelen lefedett időszak dátumok.');
        return;
      }
      const coverageStartYear = parsedCoverageStart.dueYear ?? todayDate.getFullYear();
      const coverageEndYear = parsedCoverageEnd.dueYear ?? coverageStartYear;
      const coverageStart = new Date(
        coverageStartYear,
        parsedCoverageStart.dueMonth,
        parsedCoverageStart.dueDay ?? 1
      );
      const coverageEnd = new Date(
        coverageEndYear,
        parsedCoverageEnd.dueMonth,
        parsedCoverageEnd.dueDay ?? 1
      );
      if (coverageEnd < coverageStart) {
        setError('A lefedett időszak vége nem lehet korábbi, mint az eleje.');
        return;
      }
    }

    const hasInterval = endDueMonth !== undefined;
    const resolvedStartYear = dueYear ?? todayDate.getFullYear();
    const resolvedEndYear = endDueYear ?? resolvedStartYear;
    const monthsDiff = hasInterval
      ? (resolvedEndYear - resolvedStartYear) * 12 + (endDueMonth - dueMonth) + 1
      : 1;
    const calculatedMonthlyAmount =
      effectiveItemType === 'payment' &&
      paymentType === 'rezsi' &&
      hasInterval &&
      totalAmount !== undefined &&
      monthsDiff > 0
        ? Math.round(totalAmount / monthsDiff)
        : undefined;
    const monthlyAmount = scheduleLocked && sourceTask
      ? totalAmount === sourceTask.amount
        ? sourceTask.monthlyAmount
        : sourceTask.monthlyAmount !== undefined && totalAmount !== undefined
          ? (hasInterval ? Math.round(totalAmount / monthsDiff) : totalAmount)
          : calculatedMonthlyAmount
      : calculatedMonthlyAmount;
    const billingPeriodLabel = hasInterval
      ? `Elszámolási időszak: ${formatDateLabel({ dueYear, dueMonth, dueDay })} – ${formatDateLabel({ dueYear: endDueYear, dueMonth: endDueMonth, dueDay: endDueDay })}`
      : undefined;

    const occurrenceYear = dueYear ?? todayDate.getFullYear();
    const occurrenceDay = Math.max(
      1,
      Math.min(dueDay ?? 1, new Date(occurrenceYear, dueMonth + 1, 0).getDate())
    );
    const occurrenceKey = toLocalDateKey(occurrenceYear, dueMonth, occurrenceDay);
    const monthKey = toMonthKey(occurrenceYear, dueMonth);
    const initialIsPaid = !sourceTask && effectiveItemType === 'payment' && markAsPaidOnCreate;

    const editableFields: Omit<Task, 'id' | 'paid'> = {
      title: title.trim(),
      itemType: effectiveItemType,
      amount: effectiveItemType === 'reminder' ? undefined : totalAmount,
      dueMonth,
      dueDay,
      dueYear,
      endDueMonth,
      endDueDay,
      endDueYear,
      monthlyAmount,
      note: note.trim() || undefined,
      recurrence: finalRecurrence,
      paymentType: effectiveItemType === 'reminder' ? undefined : paymentType,
      autoRenew: sourceTask?.autoRenew ?? false,
      reappearanceMode: finalRecurrence ? reappearanceMode : undefined,
      predictiveWindowDays:
        finalRecurrence && reappearanceMode === 'daysBeforeDue'
          ? parsedReappearanceDays
          : !finalRecurrence && !sourceTask?.recurrence
            ? sourceTask?.predictiveWindowDays
            : undefined,
      annualVisibleFromMonth:
        finalRecurrence === 'éves' ? annualVisibleFromMonth : undefined,
      billingPeriodLabel,
      coverageType: scheduleLocked && sourceTask
        ? sourceTask.coverageType
        : (hasCoverage && effectiveItemType === 'payment' && parsedCoverageStart && parsedCoverageEnd ? 'period' : 'none'),
      coverageStartDate: scheduleLocked && sourceTask
        ? sourceTask.coverageStartDate
        : (hasCoverage && parsedCoverageStart
          ? `${parsedCoverageStart.dueYear ?? todayDate.getFullYear()}-${String(parsedCoverageStart.dueMonth + 1).padStart(2, '0')}-${String(parsedCoverageStart.dueDay ?? 1).padStart(2, '0')}`
          : undefined),
      coverageEndDate: scheduleLocked && sourceTask
        ? sourceTask.coverageEndDate
        : (hasCoverage && parsedCoverageEnd
          ? `${parsedCoverageEnd.dueYear ?? todayDate.getFullYear()}-${String(parsedCoverageEnd.dueMonth + 1).padStart(2, '0')}-${String(parsedCoverageEnd.dueDay ?? 1).padStart(2, '0')}`
          : undefined),
      allocationMode: scheduleLocked && sourceTask
        ? sourceTask.allocationMode
        : (hasCoverage && effectiveItemType === 'payment' ? allocationMode : 'dueDateOnly'),
    };

    setError(null);
    setLastSnapshot(tasks);

    if (sourceTask) {
      const sourceWithMaterializedHistory = materializeMissingPaidAmounts(sourceTask);
      const updatedTask = normalizeTask({
        ...sourceWithMaterializedHistory,
        ...editableFields,
        id: sourceTask.id,
        parentTaskId: sourceTask.parentTaskId,
        paid: sourceTask.paid,
        paidByMonth: sourceTask.paidByMonth,
        paidByOccurrence: sourceTask.paidByOccurrence,
        paidAmounts: sourceWithMaterializedHistory.paidAmounts,
        paidAtByOccurrence: sourceTask.paidAtByOccurrence,
        deletedOccurrences: sourceTask.deletedOccurrences,
        notificationIds: sourceTask.notificationIds,
      });
      setTasks((current) => current.map((task) => {
        if (task.id === updatedTask.id) return updatedTask;
        if (task.parentTaskId !== updatedTask.id) return task;
        return {
          ...task,
          title: updatedTask.title,
          itemType: updatedTask.itemType,
          note: updatedTask.note,
          paymentType: updatedTask.paymentType,
          autoRenew: updatedTask.autoRenew,
        };
      }));
      void replaceTaskNotifications(
        updatedTask,
        sourceTask.notificationIds ?? [],
        (notificationIds) => {
          setTasks((current) => current.map((task) =>
            task.id === updatedTask.id ? { ...task, notificationIds } : task
          ));
        }
      );
    } else {
      const newTask = normalizeTask({
        ...editableFields,
        id: createId(),
        paid: initialIsPaid && !finalRecurrence,
        paidByMonth:
          initialIsPaid && finalRecurrence !== 'napi' && finalRecurrence !== 'heti'
            ? { [monthKey]: true }
            : {},
        paidByOccurrence: initialIsPaid ? { [occurrenceKey]: true } : {},
        paidAmounts:
          initialIsPaid && totalAmount !== undefined
            ? { [occurrenceKey]: Math.round(totalAmount) }
            : {},
        paidAtByOccurrence: initialIsPaid ? { [occurrenceKey]: new Date().toISOString() } : {},
        deletedOccurrences: {},
      });
      setTasks((current) => [newTask, ...current]);
      void replaceTaskNotifications(newTask, [], (notificationIds) => {
        setTasks((current) => current.map((task) =>
          task.id === newTask.id ? { ...task, notificationIds } : task
        ));
      });
    }

    setShowAddModal(false);
    resetTaskForm();
  }, [
    allocationMode,
    amount,
    annualVisibleFromMonth,
    coverageEndDate,
    coverageStartDate,
    editingTaskId,
    endDate,
    hasCoverage,
    markAsPaidOnCreate,
    note,
    paymentType,
    reappearanceDaysBefore,
    reappearanceMode,
    recurrence,
    resetTaskForm,
    selectedItemType,
    startDate,
    tasks,
    title,
  ]);

  const togglePaidForMonth = useCallback(
    (
      id: string,
      year: number,
      month: number,
      paidAmount?: number,
      occurrenceKeyOverride?: string,
      desiredPaidState?: boolean
    ) => {
      const sourceTask = tasks.find((task) => task.id === id);
      if (!sourceTask) return;
      const target = resolveTaskSettlementTarget(sourceTask, year, month, occurrenceKeyOverride);
      const currentPaidState = isOccurrencePaid(
        target.normalizedTask,
        target.occurrenceKey,
        target.targetYear,
        target.targetMonth
      );
      if (desiredPaidState !== undefined) {
        if (currentPaidState === desiredPaidState) return;
      }
      const updatedTask = toggleTaskPaidOccurrence(
        sourceTask,
        year,
        month,
        paidAmount,
        occurrenceKeyOverride
      );

      setLastSnapshot(tasks);
      setTasks((current) =>
        current.map((task) => task.id === id ? updatedTask : task)
      );
      if (!currentPaidState) setShowBackgroundSectionExpanded(false);
      void replaceTaskNotifications(
        updatedTask,
        sourceTask.notificationIds ?? [],
        (notificationIds) => {
          setTasks((current) => current.map((task) =>
            task.id === updatedTask.id ? { ...task, notificationIds } : task
          ));
        }
      );
    },
    [tasks]
  );

  const removeTask = useCallback(
    (id: string) => {
      setLastSnapshot(tasks);
      const removedTasks = tasks.filter((task) => task.id === id || task.parentTaskId === id);
      removedTasks.forEach((task) => {
        invalidateTaskNotificationSync(task.id);
        void cancelTaskNotifications(task.notificationIds ?? [], task.id);
      });
      setTasks((prev) => prev.filter((t) => t.id !== id && t.parentTaskId !== id));
      if (editingTaskId === id || tasks.some((task) => task.id === editingTaskId && task.parentTaskId === id)) {
        setShowAddModal(false);
        resetTaskForm();
      }
      if (selectedTask?.id === id || selectedTask?.parentTaskId === id) {
        setShowDetailsModal(false);
        setSelectedTask(null);
        setNewPeriodStartDate('');
        setNewPeriodEndDate('');
        setNewPeriodAmount('');
      }
      if (pendingPayment && removedTasks.some((task) => task.id === pendingPayment.id)) {
        setShowAmountModal(false);
        setAmountInput('');
        setPendingPayment(null);
      }
    },
    [editingTaskId, pendingPayment, resetTaskForm, selectedTask, tasks]
  );

  const removeTaskOccurrence = useCallback(
    (id: string, occurrenceKey: string) => {
      const sourceTask = tasks.find((task) => task.id === id);
      if (!sourceTask) return;
      const normalizedTask = normalizeTask(sourceTask);
      const deletedOccurrences = { ...(normalizedTask.deletedOccurrences || {}) };
      const paidByOccurrence = { ...(normalizedTask.paidByOccurrence || {}) };
      const paidByMonth = { ...(normalizedTask.paidByMonth || {}) };
      const paidAmounts = { ...(normalizedTask.paidAmounts || {}) };
      const paidAtByOccurrence = { ...(normalizedTask.paidAtByOccurrence || {}) };
      const [yearStr, monthStr] = occurrenceKey.split('-');
      const monthKey = `${yearStr}-${monthStr}`;

      deletedOccurrences[occurrenceKey] = true;
      delete paidByOccurrence[occurrenceKey];
      delete paidByMonth[occurrenceKey];
      delete paidByMonth[monthKey];
      delete paidAmounts[occurrenceKey];
      delete paidAmounts[monthKey];
      delete paidAtByOccurrence[occurrenceKey];
      delete paidAtByOccurrence[monthKey];

      const updatedTask = normalizeTask({
        ...normalizedTask,
        deletedOccurrences,
        paidByOccurrence,
        paidByMonth,
        paidAmounts,
        paidAtByOccurrence,
      });
      setLastSnapshot(tasks);
      setTasks((current) => current.map((task) =>
        task.id === id ? updatedTask : task
      ));
      void replaceTaskNotifications(
        updatedTask,
        sourceTask.notificationIds ?? [],
        (notificationIds) => {
          setTasks((current) => current.map((task) =>
            task.id === updatedTask.id ? { ...task, notificationIds } : task
          ));
        }
      );
    },
    [tasks]
  );

  const openAddModalForDate = useCallback((year: number, month: number, day?: number) => {
    const resolvedDay = Math.max(1, Math.min(day ?? 1, new Date(year, month + 1, 0).getDate()));
    openNewTaskModal(toLocalDateKey(year, month, resolvedDay));
  }, [openNewTaskModal]);

  const handleCalendarDelete = useCallback(
    (task: Task, year: number, month: number, occurrenceKey?: string) => {
      const targetId = task.parentTaskId || task.id;
      const sourceTask = tasks.find((t) => t.id === targetId) || task;
      const targetOccurrenceKey = occurrenceKey || getTaskOccurrenceKey(sourceTask, year, month);
      const recurring = Boolean(sourceTask.recurrence);

      if (!recurring) {
        removeTask(targetId);
        return;
      }

      Alert.alert(
        'Törlés típusa',
        'Ismétlődő tételnél válaszd ki, hogy csak ezt az előfordulást vagy a teljes sorozatot törlöd.',
        [
          { text: 'Mégse', style: 'cancel' },
          {
            text: 'Csak ez az előfordulás',
            onPress: () => {
              removeTaskOccurrence(targetId, targetOccurrenceKey);
            },
          },
          {
            text: 'Teljes sorozat',
            style: 'destructive',
            onPress: () => {
              removeTask(targetId);
            },
          },
        ]
      );
    },
    [removeTask, removeTaskOccurrence, tasks]
  );

  const handleDeleteOccurrenceDirect = useCallback(
    (task: Task, year: number, month: number, occurrenceKey?: string) => {
      const targetId = task.parentTaskId || task.id;
      const sourceTask = tasks.find((t) => t.id === targetId) || task;
      const targetOccurrenceKey = occurrenceKey || getTaskOccurrenceKey(sourceTask, year, month);
      if (!sourceTask.recurrence) {
        removeTask(targetId);
        return;
      }
      removeTaskOccurrence(targetId, targetOccurrenceKey);
    },
    [removeTask, removeTaskOccurrence, tasks]
  );

  const handleDeleteSeriesDirect = useCallback(
    (task: Task) => {
      const targetId = task.parentTaskId || task.id;
      removeTask(targetId);
    },
    [removeTask]
  );

  const undoLast = useCallback(() => {
    if (!lastSnapshot) return;

    const restoredTasks = normalizeTasks(lastSnapshot);
    const currentById = new Map(tasks.map((task) => [task.id, task] as const));
    const restoredIds = new Set(restoredTasks.map((task) => task.id));

    tasks.forEach((task) => {
      if (restoredIds.has(task.id)) return;
      invalidateTaskNotificationSync(task.id);
      void cancelTaskNotifications(task.notificationIds ?? [], task.id);
    });

    const restoredWithCurrentNotificationIds = restoredTasks.map((task) => ({
      ...task,
      notificationIds: currentById.get(task.id)?.notificationIds ?? [],
    }));
    setTasks(restoredWithCurrentNotificationIds);
    setLastSnapshot(null);

    restoredWithCurrentNotificationIds.forEach((task) => {
      void replaceTaskNotifications(
        task,
        task.notificationIds ?? [],
        (notificationIds) => {
          setTasks((current) => current.map((candidate) =>
            candidate.id === task.id ? { ...candidate, notificationIds } : candidate
          ));
        }
      );
    });
  }, [lastSnapshot, tasks]);

  const formatDateInput = (text: string): string => {
    // Csak számjegyek maradnak
    const digits = text.replace(/\D/g, '');

    if (digits.length === 0) return '';
    if (digits.length <= 4) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  };

  const taskById = useMemo(() => {
    const indexed = new Map<string, Task>();
    tasks.forEach((task) => indexed.set(task.id, task));
    return indexed;
  }, [tasks]);

  const validTaskIds = useMemo(() => new Set(taskById.keys()), [taskById]);

  const taskChildrenByParentId = useMemo(() => {
    const indexed = new Map<string, Task[]>();
    tasks.forEach((task) => {
      if (!task.parentTaskId) return;
      const children = indexed.get(task.parentTaskId);
      if (children) children.push(task);
      else indexed.set(task.parentTaskId, [task]);
    });
    return indexed;
  }, [tasks]);

  const teendokEntries = useMemo(() => {
    taskStatusSnapshot = tasks;
    const activityOrder: Record<ActivityStatus, number> = {
      late: 0,
      active: 1,
      upcoming: 2,
      background: 3,
      settled: 4,
    };

    const entries = [...tasks]
      .filter((task) => !task.parentTaskId)
      .map((task) => {
        const activitySnapshot = getTaskActivitySnapshot(task, today);
        if (!activitySnapshot) return null;
        const { activityStatus, occurrenceDate } = activitySnapshot;
        const coveringChildren = getCoveringPeriodChildren(
          taskChildrenByParentId.get(task.id) ?? [],
          task,
          occurrenceDate.getFullYear(),
          occurrenceDate.getMonth()
        );
        const settlementTask = coveringChildren.length === 1 ? coveringChildren[0] : task;
        const occurrenceKey = settlementTask.id === task.id
          ? toLocalDateKey(
              occurrenceDate.getFullYear(),
              occurrenceDate.getMonth(),
              occurrenceDate.getDate()
            )
          : getTaskOccurrenceKey(
              settlementTask,
              occurrenceDate.getFullYear(),
              occurrenceDate.getMonth()
            );
        const settlementIsPaid = isOccurrencePaid(
          settlementTask,
          occurrenceKey,
          occurrenceDate.getFullYear(),
          occurrenceDate.getMonth()
        );
        const resolvedActivityStatus =
          settlementTask.id !== task.id && settlementIsPaid ? 'settled' : activityStatus;
        return {
          task,
          settlementTask,
          settlementConflict: coveringChildren.length > 1,
          settlementIsPaid,
          activityStatus: resolvedActivityStatus,
          occurrenceDate,
          lastSettlementLabel: getLastSettlementLabel(settlementTask),
          occurrenceKey,
        };
      })
      .filter((entry): entry is {
        task: Task;
        settlementTask: Task;
        settlementConflict: boolean;
        settlementIsPaid: boolean;
        activityStatus: ActivityStatus;
        occurrenceDate: Date;
        lastSettlementLabel: string | null;
        occurrenceKey: string;
      } => entry !== null)
      .sort((a, b) => {
        const aOrder = activityOrder[a.activityStatus] ?? 99;
        const bOrder = activityOrder[b.activityStatus] ?? 99;

        if (aOrder !== bOrder) return aOrder - bOrder;

        const aTime = a.occurrenceDate.getTime();
        const bTime = b.occurrenceDate.getTime();
        if (aTime !== bTime) return aTime - bTime;

        return a.task.title.localeCompare(b.task.title, 'hu');
      });

    return entries;
  }, [taskChildrenByParentId, tasks, today]);

  const activeTeendokEntries = useMemo(
    () => teendokEntries.filter((entry) => isTaskVisibleInActiveList(entry.activityStatus)),
    [teendokEntries]
  );

  const paymentSummary = useMemo(
    () => buildPaymentSummary(activeTeendokEntries, formatAmount),
    [activeTeendokEntries]
  );

  useEffect(() => {
    if (Platform.OS !== 'android' || loading ||
        !storageLoadSucceededRef.current.tasks || !storageLoadSucceededRef.current.settings) return;
    let cancelled = false;
    void queuePaymentSummarySync(paymentSummary, paymentSummaryEnabled)
      .then((availability) => {
        if (!cancelled && availability) setPaymentSummaryAvailability(availability);
      })
      .catch((err) => {
        console.warn('Fizetési összefoglaló értesítési hiba', err);
        if (!cancelled) setPaymentSummaryAvailability('unknown');
      });
    return () => { cancelled = true; };
  }, [paymentSummary, paymentSummaryEnabled, paymentSummaryRefresh, shoppingNotificationAvailability, loading]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const refresh = () => {
      setToday(getBudapestToday());
      setPaymentSummaryRefresh((current) => current + 1);
    };
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const received = Notifications.addNotificationReceivedListener((notification) => {
      if (notification.request.content.data?.taskId) refresh();
    });
    return () => { appState.remove(); received.remove(); };
  }, []);

  const requestPaymentSummaryAccess = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    try {
      await ensurePaymentSummaryChannel();
      const permission = await Notifications.getPermissionsAsync();
      if (!permission.granted) {
        if (permission.canAskAgain) await Notifications.requestPermissionsAsync();
        else await Linking.openSettings();
      } else {
        const channel = await Notifications.getNotificationChannelAsync(PAYMENT_SUMMARY_CHANNEL);
        if (channel?.importance === Notifications.AndroidImportance.NONE) await Linking.openSettings();
      }
    } catch (err) {
      console.warn('Fizetési értesítési engedélykérés hiba', err);
    } finally {
      setPaymentSummaryRefresh((current) => current + 1);
    }
  }, []);

  const backgroundTeendokEntries = useMemo(
    () => teendokEntries.filter((entry) => ['background', 'settled'].includes(entry.activityStatus)),
    [teendokEntries]
  );

  useEffect(() => {
    const id = setInterval(() => {
      const nextToday = getBudapestToday();
      setToday((current) =>
        current.getFullYear() === nextToday.getFullYear() &&
        current.getMonth() === nextToday.getMonth() &&
        current.getDate() === nextToday.getDate()
          ? current
          : nextToday
      );
    }, 60 * 1000); // frissítés percenként, hogy a napváltás is észrevehető legyen
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const todayKey = toLocalDateKey(today.getFullYear(), today.getMonth(), today.getDate());
    setShoppingPurchaseDate((current) =>
      current === previousShoppingTodayKeyRef.current ? todayKey : current
    );
    previousShoppingTodayKeyRef.current = todayKey;
  }, [today]);

  const closeAddModal = useCallback(() => {
    setShowAddModal(false);
    resetTaskForm();
  }, [resetTaskForm]);

  const closePasteImportModal = useCallback(() => {
    setShowPasteImportModal(false);
    setPasteImportText('');
    setPasteImportError(null);
  }, []);

  const resetExpenseForm = useCallback(() => {
    setExpenseMerchant('');
    setExpenseAmount('');
    setExpenseDate('');
    setExpenseCategory('élelmiszer');
    setExpenseNote('');
    setExpenseSource('manual');
    setReceiptCode(undefined);
    setExpenseShoppingPurchaseGroupId(undefined);
    setExpenseError(null);
    setEditingExpenseId(null);
  }, []);

  const editExpense = useCallback((expense: Expense) => {
    if (expense.renewalId) {
      const doc = home.documents.deadlines.find(d=>d.history.some(h=>h.id===expense.renewalId));
      if (doc) openHome({page:'deadlines',focusId:doc.id});
      return;
    }
    setEditingExpenseId(expense.id);
    setExpenseMerchant(expense.merchant);
    setExpenseAmount(String(expense.amount));
    setExpenseDate(expense.purchasedAt);
    setExpenseCategory(expense.category);
    setExpenseNote(expense.note ?? '');
    setExpenseSource(expense.source);
    setReceiptCode(expense.receiptCode);
    const linkedGroupStillExists = expense.shoppingPurchaseGroupId
      ? buildShoppingPurchaseGroups(shoppingItems).some((group) => group.id === expense.shoppingPurchaseGroupId)
      : false;
    setExpenseShoppingPurchaseGroupId(linkedGroupStillExists ? expense.shoppingPurchaseGroupId : undefined);
    setExpenseError(null);
    setShowExpenseModal(true);
  }, [home.documents, openHome, shoppingItems]);

  const saveExpense = useCallback(() => {
    if (expenseSaveInProgressRef.current) return;
    const parsedAmount = Number(expenseAmount.replace(/\s/g, '').replace(',', '.'));
    const roundedAmount = Math.round(parsedAmount);
    const parsedDate = expenseDate.trim() || toLocalDateKey(today.getFullYear(), today.getMonth(), today.getDate());
    if (!expenseMerchant.trim()) {
      setExpenseError('Add meg az üzlet vagy szolgáltató nevét.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || roundedAmount < 1) {
      setExpenseError('Adj meg legalább 1 Ft-os, érvényes összeget.');
      return;
    }
    if (!parseIsoDateStrict(parsedDate)) {
      setExpenseError('A dátum formátuma ÉÉÉÉ-HH-NN legyen.');
      return;
    }
    if (expenseShoppingPurchaseGroupId) {
      const linkedGroup = buildShoppingPurchaseGroups(shoppingItems)
        .find((group) => group.id === expenseShoppingPurchaseGroupId);
      if (!linkedGroup) {
        setExpenseError('A kiválasztott bevásárlási gyűjtő már nem található. Válassz másikat vagy kapcsold le.');
        return;
      }
      if (linkedGroup.purchasedOn !== parsedDate) {
        setExpenseError(`A kapcsolt vásárlás dátuma ${linkedGroup.purchasedOn}; a két dátumnak egyeznie kell.`);
        return;
      }
      const alreadyLinked = expenses.some((item) =>
        item.id !== editingExpenseId &&
        item.shoppingPurchaseGroupId === expenseShoppingPurchaseGroupId
      );
      if (alreadyLinked) {
        setExpenseError('Ehhez a bevásárlási gyűjtőhöz már tartozik rögzített költés.');
        return;
      }
    }
    const savedExpense: Expense = {
      id: editingExpenseId ?? createId(),
      merchant: expenseMerchant.trim(),
      amount: roundedAmount,
      purchasedAt: parsedDate,
      category: expenseCategory,
      note: expenseNote.trim() || undefined,
      source: expenseSource,
      receiptCode,
      shoppingPurchaseGroupId: expenseShoppingPurchaseGroupId,
    };
    expenseSaveInProgressRef.current = true;
    setExpenses((current) => {
      const duplicateLink = savedExpense.shoppingPurchaseGroupId && current.some((item) =>
        item.id !== editingExpenseId &&
        item.shoppingPurchaseGroupId === savedExpense.shoppingPurchaseGroupId
      );
      if (duplicateLink) return current;
      return editingExpenseId
        ? current.map((item) => item.id === editingExpenseId ? savedExpense : item)
        : [savedExpense, ...current];
    });
    setShowExpenseModal(false);
    resetExpenseForm();
    setTimeout(() => {
      expenseSaveInProgressRef.current = false;
    }, 500);
  }, [editingExpenseId, expenseAmount, expenseCategory, expenseDate, expenseMerchant, expenseNote, expenseShoppingPurchaseGroupId, expenseSource, expenses, receiptCode, resetExpenseForm, shoppingItems, today]);

  const openReceiptScanner = useCallback(async () => {
    if (!cameraPermission?.granted) {
      const result = await requestCameraPermission();
      if (!result.granted) {
        Alert.alert('Kameraengedély szükséges', 'A blokk QR-kódjának beolvasásához engedélyezd a kamera használatát.');
        return;
      }
    }
    setShowReceiptScanner(true);
  }, [cameraPermission?.granted, requestCameraPermission]);

  const handleReceiptCode = useCallback(({ data }: { data: string }) => {
    const parsed = parseReceiptCode(data);
    const currentDate = getBudapestToday();
    const inferredDate = parsed.date ?? toLocalDateKey(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      currentDate.getDate()
    );
    const matchingGroupId = findMatchingShoppingPurchaseGroupId(
      shoppingItems,
      expenses,
      parsed.amount,
      inferredDate
    );
    resetExpenseForm();
    setReceiptCode(data);
    setExpenseSource('qr');
    if (parsed.amount !== undefined) setExpenseAmount(String(parsed.amount));
    if (parsed.merchant) setExpenseMerchant(parsed.merchant);
    if (parsed.date) setExpenseDate(parsed.date);
    if (matchingGroupId) {
      setExpenseShoppingPurchaseGroupId(matchingGroupId);
      setExpenseDate(inferredDate);
    }
    setShowReceiptScanner(false);
    setShowExpenseModal(true);
    if (parsed.amount === undefined) {
      setExpenseError('A kódot beolvastam, de az összeg nem volt biztonságosan felismerhető. Ellenőrizd a blokk végösszegét.');
    }
  }, [expenses, resetExpenseForm, shoppingItems]);

  const handleReceiptText = useCallback(() => {
    const parsed = parseReceiptText(receiptTextInput);
    if (parsed.amount === undefined) {
      setReceiptTextError('Nem találtam biztos végösszeget. Keresd meg az ÖSSZESEN sort, vagy írd be kézzel a költésnél.');
      return;
    }
    const currentDate = getBudapestToday();
    const inferredDate = parsed.date ?? toLocalDateKey(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      currentDate.getDate()
    );
    const matchingGroupId = findMatchingShoppingPurchaseGroupId(
      shoppingItems,
      expenses,
      parsed.amount,
      inferredDate
    );
    resetExpenseForm();
    setExpenseSource('ocr');
    setExpenseAmount(String(parsed.amount));
    setExpenseMerchant(parsed.merchant ?? 'Nyugtás vásárlás');
    if (parsed.date) setExpenseDate(parsed.date);
    if (matchingGroupId) {
      setExpenseShoppingPurchaseGroupId(matchingGroupId);
      setExpenseDate(inferredDate);
    }
    setExpenseNote('Nyugtaszövegből előkészítve');
    setReceiptTextInput('');
    setReceiptTextError(null);
    setShowReceiptTextModal(false);
    setShowExpenseModal(true);
  }, [expenses, receiptTextInput, resetExpenseForm, shoppingItems]);

  const currentMonthExpenseTotal = useMemo(() => {
    const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    return expenses
      .filter((expense) => expense.purchasedAt.startsWith(monthKey))
      .reduce((sum, expense) => sum + expense.amount, 0);
  }, [expenses, today]);

  const shoppingPurchaseGroups = useMemo(
    () => buildShoppingPurchaseGroups(shoppingItems),
    [shoppingItems]
  );

  const linkedExpenseByShoppingPurchaseGroupId = useMemo(() => {
    const linked = new Map<string, Expense>();
    expenses.forEach((expense) => {
      if (expense.shoppingPurchaseGroupId) linked.set(expense.shoppingPurchaseGroupId, expense);
    });
    return linked;
  }, [expenses]);

  const shoppingPurchaseGroupsByMonth = useMemo(() => {
    const indexed = new Map<string, ShoppingPurchaseGroup[]>();
    shoppingPurchaseGroups.forEach((group) => {
      const linkedExpense = linkedExpenseByShoppingPurchaseGroupId.get(group.id);
      const monthKey = (linkedExpense?.purchasedAt ?? group.purchasedOn).slice(0, 7);
      const groups = indexed.get(monthKey);
      if (groups) groups.push(group);
      else indexed.set(monthKey, [group]);
    });
    return indexed;
  }, [linkedExpenseByShoppingPurchaseGroupId, shoppingPurchaseGroups]);

  const expensesByMonth = useMemo(() => {
    const indexed = new Map<string, Expense[]>();
    expenses.forEach((expense) => {
      const monthKey = expense.purchasedAt.slice(0, 7);
      const monthExpenses = indexed.get(monthKey);
      if (monthExpenses) monthExpenses.push(expense);
      else indexed.set(monthKey, [expense]);
    });
    return indexed;
  }, [expenses]);

  const linkableShoppingPurchaseGroups = useMemo(() => {
    const candidates = shoppingPurchaseGroups.filter((group) => {
      const linkedExpense = linkedExpenseByShoppingPurchaseGroupId.get(group.id);
      return linkedExpense === undefined || linkedExpense.id === editingExpenseId;
    });
    const sameDate = isValidDateKey(expenseDate)
      ? candidates.filter((group) => group.purchasedOn === expenseDate)
      : [];
    const recent = candidates.slice(0, 12);
    const visibleGroupIds = new Set<string>();
    const visible = [...sameDate, ...recent].filter((group) => {
      if (visibleGroupIds.has(group.id)) return false;
      visibleGroupIds.add(group.id);
      return true;
    });
    const selected = expenseShoppingPurchaseGroupId
      ? candidates.find((group) => group.id === expenseShoppingPurchaseGroupId)
      : undefined;
    return selected && !visible.some((group) => group.id === selected.id)
      ? [...visible, selected]
      : visible;
  }, [editingExpenseId, expenseDate, expenseShoppingPurchaseGroupId, linkedExpenseByShoppingPurchaseGroupId, shoppingPurchaseGroups]);

  const currentMonthShoppingTotal = useMemo(() => {
    const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    return shoppingPurchaseGroups
      .filter((group) =>
        group.purchasedOn.startsWith(monthKey) &&
        !linkedExpenseByShoppingPurchaseGroupId.has(group.id)
      )
      .reduce((sum, group) => sum + (group.totalAmount ?? 0), 0);
  }, [linkedExpenseByShoppingPurchaseGroupId, shoppingPurchaseGroups, today]);

  const filteredExpenses = useMemo(() => {
    const query = expenseSearch.trim().toLocaleLowerCase('hu');
    return expenses.filter((expense) => {
      const matchesCategory = expenseCategoryFilter === 'mind' || expense.category === expenseCategoryFilter;
      const haystack = `${expense.merchant} ${expense.note ?? ''}`.toLocaleLowerCase('hu');
      return matchesCategory && (!query || haystack.includes(query));
    });
  }, [expenseCategoryFilter, expenseSearch, expenses]);

  const currentMonthBillSummary = useMemo(() => {
    return calculateMonthlyBillSummary(tasks, today.getFullYear(), today.getMonth());
  }, [tasks, today]);

  const openShoppingItems = useMemo(() => shoppingItems.filter((item) => !item.completed), [shoppingItems]);
  const completedShoppingItems = useMemo(() => shoppingItems.filter((item) => item.completed), [shoppingItems]);

  const taskDashboard = useMemo(() => {
    const late = activeTeendokEntries.filter((entry) => entry.activityStatus === 'late');
    const upcoming = activeTeendokEntries.filter((entry) => entry.activityStatus !== 'late');
    const amountOf = (entries: typeof activeTeendokEntries) =>
      entries.reduce((sum, entry) => sum + (entry.task.monthlyAmount ?? entry.task.amount ?? 0), 0);
    return {
      lateCount: late.length,
      lateAmount: amountOf(late),
      upcomingCount: upcoming.length,
      upcomingAmount: amountOf(upcoming),
    };
  }, [activeTeendokEntries]);

  const parsedLastExportAt = lastExportAt ? Date.parse(lastExportAt) : Number.NaN;
  const externalBackupReminderDue = Platform.OS !== 'web' && (
    !Number.isFinite(parsedLastExportAt) || Date.now() - parsedLastExportAt >= 90 * 24 * 60 * 60 * 1000
  );

  const parsedPendingPaymentAmount = amountInput.trim() ? Number(amountInput) : undefined;
  const pendingPaymentAmountInvalid = parsedPendingPaymentAmount !== undefined && (
    !Number.isFinite(parsedPendingPaymentAmount) || parsedPendingPaymentAmount < 0
  );

  const requestDeleteConfirmation = useCallback((
    title: string,
    message: string,
    onConfirm: () => void,
    options?: { confirmLabel?: string; tone?: 'danger' | 'positive' }
  ) => {
    setDeleteConfirmation({ title, message, onConfirm, ...options });
  }, []);

  const handleTeendokSettlementPress = useCallback((
    task: Task,
    settlementTask: Task,
    settlementConflict: boolean,
    year: number,
    month: number,
    occurrenceKey: string,
    isPaid: boolean
  ) => {
    if (settlementConflict) {
      requestDeleteConfirmation(
        'Átfedő elszámolási időszakok',
        'Ezt a hónapot több rögzített időszak is lefedi, ezért az app nem módosítja találomra. A Részletek nézetben ellenőrizd az időszakokat.',
        () => {
          const normalizedTask = normalizeTask(task);
          setSelectedTask(normalizedTask);
          setShowDetailsModal(true);
        },
        { confirmLabel: 'Részletek', tone: 'positive' }
      );
      return;
    }

    const occurrenceKeyOverride =
      settlementTask.recurrence === 'napi' || settlementTask.recurrence === 'heti'
        ? occurrenceKey
        : undefined;
    const targetMonth = settlementTask.recurrence === 'éves'
      ? settlementTask.dueMonth
      : month;

    if (isPaid) {
      requestDeleteConfirmation(
        settlementTask.itemType === 'reminder' ? 'Teljesítés visszavonása' : 'Rendezés visszavonása',
        settlementTask.itemType === 'reminder'
          ? 'Biztosan újra teljesítetlenre állítod ezt az alkalmat?'
          : 'Biztosan újra rendezetlenre állítod ezt az alkalmat? A hozzá rögzített tényleges összeg és rendezési időpont is törlődik.',
        () => togglePaidForMonth(
          settlementTask.id,
          year,
          targetMonth,
          undefined,
          occurrenceKeyOverride,
          false
        ),
        { confirmLabel: 'Visszavonás' }
      );
      return;
    }

    if (settlementTask.itemType === 'reminder' || settlementTask.paymentType === 'nincs összeg') {
      togglePaidForMonth(
        settlementTask.id,
        year,
        targetMonth,
        undefined,
        occurrenceKeyOverride
      );
      return;
    }

    setAmountInput('');
    setPendingPayment({
      id: settlementTask.id,
      year,
      month: targetMonth,
      occurrenceKey: occurrenceKeyOverride,
    });
    setShowAmountModal(true);
  }, [requestDeleteConfirmation, togglePaidForMonth]);

  const applyImportedBackup = useCallback(async ({ tasks: importedTasks, settings, expenses: importedExpenses, shoppingList, home: importedHome }: ParsedBackupPayload) => {
    const localTasks = normalizeTasks(importedTasks).map((task) => ({ ...task, notificationIds: [] }));
    const nextShoppingList = shoppingList ?? shoppingItems;
    const importedGroupIds = new Set(buildShoppingPurchaseGroups(nextShoppingList).map((group) => group.id));
    const nextExpenses = (importedExpenses ?? expenses).map((expense) =>
      expense.shoppingPurchaseGroupId && !importedGroupIds.has(expense.shoppingPurchaseGroupId)
        ? { ...expense, shoppingPurchaseGroupId: undefined }
        : expense
    );
    const nextShoppingActive = settings.shoppingActive ?? shoppingActive;
    const persistedSettings: AppSettings = {
      ...settings,
      shoppingActive: nextShoppingActive,
    };

    setLoading(true);
    try {
      const nextLedger = {home: importedHome, expenses: nextExpenses, shopping: nextShoppingList};
      await queueAppStorageWrite(() => ledgerStorage.write(nextLedger, nextShoppingActive, [
        [STORAGE_KEY, JSON.stringify(localTasks)],
        [SETTINGS_STORAGE_KEY, JSON.stringify(persistedSettings)],
      ]));

      storageLoadSucceededRef.current = {
        tasks: true,
        expenses: true,
        settings: true,
        shopping: true,
      };
      setStorageLoadErrors([]);
      setLastSnapshot(null);
      tasksRef.current = localTasks;
      setTasks(localTasks);
      setVisibilityModeAfterPaid(settings.visibilityModeAfterPaid);
      setShowBackgroundSectionExpanded(false);
      setStatisticsBasis(settings.statisticsBasis === 'coveragePeriod' ? 'coveragePeriod' : 'dueDate');
      setShoppingActive(nextShoppingActive);
      setPaymentSummaryEnabled(settings.paymentSummaryEnabled ?? true);
      replaceLedger(nextLedger);
      setShoppingSelectionMode(false);
      setSelectedShoppingIds(new Set());
      setEditingShoppingItemId(null);
      setShoppingTitle('');
      setShoppingQuantity('');
      setShoppingNote('');
      setShoppingAmount('');
      setShoppingCategory('élelmiszer');
      setShowAddModal(false);
      resetTaskForm();
      setShowDetailsModal(false);
      setSelectedTask(null);
      setNewPeriodStartDate('');
      setNewPeriodEndDate('');
      setNewPeriodAmount('');
      setShowAmountModal(false);
      setAmountInput('');
      setPendingPayment(null);
      setDeleteConfirmation(null);
      setShowExpenseModal(false);
      resetExpenseForm();
      const importedAt = getBudapestToday();
      setShoppingPurchaseDate(toLocalDateKey(
        importedAt.getFullYear(),
        importedAt.getMonth(),
        importedAt.getDate()
      ));
      setExpandedGroups((current) => new Set(
        Array.from(current).filter((key) => !key.startsWith('shopping:'))
      ));
      try {
        await Promise.all(tasks.map((task) => {
          invalidateTaskNotificationSync(task.id);
          return cancelTaskNotifications(task.notificationIds ?? [], task.id);
        }));
        const scheduled = await Promise.all(localTasks.map(async (task) => ({
          taskId: task.id,
          notificationIds: await scheduleTaskNotifications(task),
        })));
        const notificationIdsByTask = new Map(
          scheduled.map((item) => [item.taskId, item.notificationIds] as const)
        );
        const scheduledTasks = localTasks.map((task) => ({
          ...task,
          notificationIds: notificationIdsByTask.get(task.id) ?? [],
        }));
        // Az adatcsere már megtörtént; az értesítések hibája nem adatvesztés.
        await queueAppStorageWrite(() => appStorage.setItem(STORAGE_KEY, JSON.stringify(scheduledTasks)));
        tasksRef.current = scheduledTasks;
        setTasks(scheduledTasks);
      } catch (error) {
        console.warn('Az import utáni értesítésfrissítés nem teljes.', error);
        showMessage('Az adatok visszaálltak', 'A fizetési értesítések egy részét ellenőrizni kell.');
      }
    } finally { setLoading(false); }
  }, [expenses, replaceLedger, resetExpenseForm, resetTaskForm, shoppingActive, shoppingItems, tasks]);

  const importBackupPayload = useCallback(async (
    payload: unknown,
    options?: { requireConfirmation?: boolean; onImported?: () => void; showErrorAlerts?: boolean }
  ): Promise<boolean> => {
    let backup: ParsedBackupPayload;
    try {
      backup = parseBackup(payload, {
        visibilityModeAfterPaid, showBackgroundSectionExpanded: false, statisticsBasis, shoppingActive, paymentSummaryEnabled,
      }, ledgerRef.current);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Érvénytelen mentés.';
      if (options?.showErrorAlerts === false) setPasteImportError(message);
      else showMessage('Nem történt import', message);
      return false;
    }
    const run = async () => {
      try {
        await applyImportedBackup(backup);
        options?.onImported?.();
        showMessage('Siker', 'A biztonsági mentés visszaállt.');
        return true;
      } catch (err) {
        console.warn('Import alkalmazási hiba', err);
        showMessage('Hiba', 'Az import nem sikerült. Ellenőrizd az elérhető tárhelyet.');
        return false;
      }
    };
    if (!options?.requireConfirmation) return run();
    const version = (payload as {version?: number}).version ?? 1;
    const warning = [
      'A jelenlegi adatok felülírása',
      '• Tételek: ' + backup.tasks.length,
      '• Költések: ' + (backup.expenses?.length ?? 'változatlan'),
      '• Listaelemek: ' + (backup.shoppingList?.length ?? 'változatlan'),
      version === 10
        ? 'Az Otthon adatait is lecseréli (' + backup.home.documents.deadlines.length + ' határidő, ' + backup.home.stock.items.length + ' leltári tétel).'
        : version >= 5
          ? 'Ez régi mentés! Az összes jelenlegi Otthon-adat, határidő, leltár, beszerzés és előzmény törlődik. Előbb készíts saját exportot!'
          : 'Részleges régi mentés. Az Otthon adatai megmaradnak.',
    ].join('\n');
    if (Platform.OS === 'web') {
      if (window.confirm(warning)) return run();
      return true;
    }
    Alert.alert('Import megerősítése', warning, [
      {text:'Mégse', style:'cancel'}, {text:'Import', style:'destructive', onPress: () => void run()},
    ]);
    return true;
  }, [applyImportedBackup, shoppingActive, statisticsBasis, paymentSummaryEnabled, visibilityModeAfterPaid]);

  const restoreAutomaticDeviceBackup = useCallback(async () => {
    try {
      await automaticBackupQueue.catch(() => null);
      const payload = await readAutomaticDeviceBackup(ledgerRef.current);
      if (!payload) {
        Alert.alert('Nincs helyi mentés', 'Ezen az eszközön még nem található használható automatikus FizRutin-mentés.');
        return;
      }
      await importBackupPayload(payload, { requireConfirmation: true });
    } catch (err) {
      console.warn('Automatikus mentés visszaállítási hiba', err);
      Alert.alert('Hiba', 'Az automatikus eszközmentés nem állítható vissza.');
    }
  }, [importBackupPayload]);

  const exportAppData = useCallback(async () => {
    try {
      await appStorageWriteQueue.catch(() => undefined);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const fileName = `fizrutin-export-${stamp}.json`;
      const payload = createBackupPayload(tasks, expenses, shoppingItems, {
        visibilityModeAfterPaid,
        showBackgroundSectionExpanded: false,
        statisticsBasis,
        shoppingActive,
        paymentSummaryEnabled,
      }, home);
      const serializedPayload = JSON.stringify(payload);

      if (serializedPayload.length > MAX_IMPORT_TEXT_LENGTH) {
        showMessage(
          'A mentés túl nagy',
          'A mentés meghaladja a 20 millió karakteres korlátot. Ne töröld az app adatait, jelezd a fejlesztőnek.'
        );
        return;
      }

      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([serializedPayload], {type:'application/json'}));
        const link = document.createElement('a');
        link.download = fileName;
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        await queueAppStorageWrite(() => AsyncStorage.setItem(LAST_EXPORT_AT_STORAGE_KEY, payload.exportedAt));
        setLastExportAt(payload.exportedAt);
        return;
      }
      const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
      if (!baseDir) throw new Error('Nem érhető el export könyvtár ezen az eszközön.');
      const fileUri = baseDir + fileName;
      await FileSystem.writeAsStringAsync(fileUri, serializedPayload, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      await queueAppStorageWrite(() => AsyncStorage.setItem(LAST_EXPORT_AT_STORAGE_KEY, payload.exportedAt));
      setLastExportAt(payload.exportedAt);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/json',
          dialogTitle: 'FizRutin export megosztása',
        });
      } else {
        Alert.alert('Siker', `Export kész: ${fileUri}`);
      }
    } catch (err) {
      console.warn('Export hiba', err);
      showMessage('Hiba', 'Nem sikerült az exportálás.');
    }
  }, [tasks, home, expenses, shoppingItems, visibilityModeAfterPaid, statisticsBasis, shoppingActive, paymentSummaryEnabled]);

  const importAppData = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/json', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (result.canceled) return;
      const asset = result.assets?.[0];
      if (!asset?.uri) {
        showMessage('Hiba', 'A kiválasztott fájl nem olvasható.');
        return;
      }
      // Az előszűrés bájtokban, a tényleges határ az exporttal azonos karakterszámban értendő.
      if (typeof asset.size === 'number' && asset.size > MAX_IMPORT_TEXT_LENGTH * 3) {
        showMessage('Hiba', 'A kiválasztott mentés túl nagy (legfeljebb 20 millió karakter lehet).');
        return;
      }

      const raw = Platform.OS === 'web' && asset.file ? await asset.file.text() : await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (raw.length > MAX_IMPORT_TEXT_LENGTH) {
        showMessage('Hiba', 'A kiválasztott mentés túl nagy (legfeljebb 20 millió karakter lehet).');
        return;
      }
      const parsed = JSON.parse(raw);
      await importBackupPayload(parsed, { requireConfirmation: true });
    } catch (err) {
      console.warn('Import hiba', err);
      showMessage('Hiba', 'Nem sikerült az importálás. Ellenőrizd a JSON fájlt.');
    }
  }, [importBackupPayload]);

  const importAppDataFromPaste = useCallback(async () => {
    try {
      setPasteImportError(null);
      const raw = pasteImportText.trim();
      if (!raw) {
        setPasteImportError('Illessz be egy exportált JSON szöveget.');
        return;
      }
      if (raw.length > MAX_IMPORT_TEXT_LENGTH) {
        setPasteImportError('A beillesztett mentés túl nagy (legfeljebb 20 millió karakter lehet).');
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        setPasteImportError('Érvénytelen JSON formátum.');
        return;
      }

      const imported = await importBackupPayload(parsed, {
        requireConfirmation: true,
        onImported: closePasteImportModal,
        showErrorAlerts: false,
      });

      if (!imported) {
        setPasteImportError((current) => current ?? 'Az importált adat nem tartalmaz érvényes tétellistát.');
      }
    } catch (err) {
      console.warn('JSON import hiba', err);
      setPasteImportError('Nem sikerült az importálás.');
    }
  }, [closePasteImportModal, importBackupPayload, pasteImportText]);

  const openTaskDetails = useCallback((task: Task) => {
    const normalizedTask = normalizeTask(task);
    setSelectedTask(normalizedTask);
    setShowDetailsModal(true);
  }, []);

  const closeDetailsModal = useCallback(() => {
    setShowDetailsModal(false);
    setSelectedTask(null);
    setNewPeriodStartDate('');
    setNewPeriodEndDate('');
    setNewPeriodAmount('');
  }, []);

  const addNewPeriod = useCallback(() => {
    if (!selectedTask) return;
    const rootTaskId = selectedTask.parentTaskId ?? selectedTask.id;
    const periodSource = normalizeTask(tasks.find((task) => task.id === rootTaskId) ?? selectedTask);
    if (periodSource.itemType === 'reminder' || periodSource.recurrence !== 'havi') {
      Alert.alert('Nem támogatott időszak', 'Elszámolási időszak csak havi fizetési tételhez adható.');
      return;
    }
    if (!newPeriodStartDate.trim()) {
      Alert.alert('Hiba', 'Adj meg egy kezdő dátumot!');
      return;
    }
    const parsedStartDate = parseMonthDay(newPeriodStartDate);
    if (!parsedStartDate) {
      Alert.alert('Hiba', 'Érvénytelen kezdő dátum formátum. Használd az ÉÉÉÉ-HH-NN formátumot!');
      return;
    }

    // Ha van végdátum, ellenőrizze azt is, ha nincs, használja a kezdő dátumot
    let parsedEndDate = parsedStartDate;
    if (newPeriodEndDate.trim()) {
      const parsed = parseMonthDay(newPeriodEndDate);
      if (!parsed) {
        Alert.alert('Hiba', 'Érvénytelen végdátum formátum. Használd az ÉÉÉÉ-HH-NN formátumot!');
        return;
      }
      parsedEndDate = parsed;
    }

    // Számoljuk ki az intervallum hosszát hónapokban
    const startYear = parsedStartDate.dueYear || today.getFullYear();
    const endYear = parsedEndDate.dueYear || startYear;
    const startMonth = parsedStartDate.dueMonth;
    const endMonth = parsedEndDate.dueMonth;
    const resolvedStartDay = parsedStartDate.dueDay ?? 1;
    const resolvedEndDay = parsedEndDate.dueDay ?? new Date(endYear, endMonth + 1, 0).getDate();
    if (new Date(endYear, endMonth, resolvedEndDay) < new Date(startYear, startMonth, resolvedStartDay)) {
      Alert.alert('Hiba', 'A záró dátum nem lehet korábbi, mint a kezdő dátum.');
      return;
    }

    const monthsDiff = (endYear - startYear) * 12 + (endMonth - startMonth) + 1; // +1 hogy az első és utolsó hónapot is számoljuk

    // Az összeg elosztása
    const totalAmount = newPeriodAmount ? Number(newPeriodAmount) : periodSource.amount || 0;
    if (!Number.isFinite(totalAmount) || totalAmount < 0) {
      Alert.alert('Hiba', 'Az összeg csak nulla vagy pozitív szám lehet.');
      return;
    }
    const monthlyAmount = Math.round(totalAmount / monthsDiff);

    // Automatikusan fizetettnek jelöljük minden érintett hónapot a havi résszel
    const paidByMonth: Record<string, boolean> = {};
    const paidByOccurrence: Record<string, boolean> = {};
    const paidAmounts: Record<string, number> = {};
    const paidAtByOccurrence: Record<string, string> = {};
    const paidAt = new Date().toISOString();

    for (let y = startYear; y <= endYear; y++) {
      const firstMonth = (y === startYear) ? startMonth : 0;
      const lastMonth = (y === endYear) ? endMonth : 11;
      for (let m = firstMonth; m <= lastMonth; m++) {
        const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
        const day = Math.max(1, Math.min(parsedStartDate.dueDay ?? 1, new Date(y, m + 1, 0).getDate()));
        const occurrenceKey = toLocalDateKey(y, m, day);
        paidByMonth[monthKey] = true;
        paidByOccurrence[occurrenceKey] = true;
        paidAmounts[occurrenceKey] = monthlyAmount;
        paidAtByOccurrence[occurrenceKey] = paidAt;
      }
    }

    setLastSnapshot(tasks);
    const newTask = normalizeTask({
      id: createId(),
      title: periodSource.title,
      itemType: 'payment',
      amount: totalAmount,
      monthlyAmount: monthlyAmount,
      dueMonth: parsedStartDate.dueMonth,
      dueDay: parsedStartDate.dueDay,
      dueYear: parsedStartDate.dueYear,
      endDueMonth: parsedEndDate.dueMonth,
      endDueDay: parsedEndDate.dueDay,
      endDueYear: parsedEndDate.dueYear,
      parentTaskId: periodSource.id,
      paid: false,
      note: periodSource.note,
      recurrence: undefined, // Az interval gyerek NEM ismétlődik, csak a megadott időszakban jelenik meg
      paymentType: periodSource.paymentType,
      autoRenew: periodSource.autoRenew,
      paidByMonth: paidByMonth, // Az intervallum minden hónapja automatikusan fizetve
      paidByOccurrence,
      paidAmounts: paidAmounts, // Minden hónap a havi részösszeggel
      paidAtByOccurrence,
      deletedOccurrences: {},
      billingPeriodLabel: `Elszámolási időszak: ${formatDateLabel(parsedStartDate)} – ${formatDateLabel(parsedEndDate)}`,
    });
    setTasks((prev) => [newTask, ...prev]);
    setNewPeriodStartDate('');
    setNewPeriodEndDate('');
    setNewPeriodAmount('');
  }, [selectedTask, newPeriodStartDate, newPeriodEndDate, newPeriodAmount, tasks]);

  const relatedTasks = useMemo(() => {
    if (!selectedTask) return [];
    // Ha az alapfeladatot nyitottuk meg, mutasd az összes periódust
    if (!selectedTask.parentTaskId) {
      return tasks.filter((t) => t.id === selectedTask.id || t.parentTaskId === selectedTask.id);
    }
    // Ha egy periódust nyitottunk meg, mutasd az alapfeladatot és az összes periódust
    return tasks.filter((t) => t.id === selectedTask.parentTaskId || t.parentTaskId === selectedTask.parentTaskId || t.id === selectedTask.id);
  }, [selectedTask, tasks]);

  const calendarMonths = useMemo(() => {
    const currentYear = today.getFullYear();
    // Mindig az aktuális év januárjától a következő év decemberéig mutatjuk a naptárat.
    // Példa: 2026.02.27 esetén 2026.01 - 2027.12.
    const start = new Date(currentYear, 0, 1);
    const end = new Date(currentYear + 1, 11, 1);
    const list: { year: number; month: number; label: string }[] = [];

    for (let dt = new Date(start); dt <= end; dt = new Date(dt.getFullYear(), dt.getMonth() + 1, 1)) {
      list.push({
        year: dt.getFullYear(),
        month: dt.getMonth(),
        label: `${dt.getFullYear()}. ${months[dt.getMonth()]}`,
      });
    }

    return list;
  }, [today]);

  const renderScreenHeader = (
    iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'],
    title: string,
    subtitle: string,
    showSettingsAction = true
  ) => (
    <View style={styles.screenHeader}>
      <LinearGradient
        colors={['rgba(94, 234, 212, 0.22)', 'rgba(125, 211, 252, 0.10)']}
        style={styles.screenHeaderIcon}
      >
        <MaterialCommunityIcons name={iconName} size={24} color={colors.accent} />
      </LinearGradient>
      <View style={styles.screenHeaderCopy}>
        <Text style={styles.screenEyebrow}>FizRutin</Text>
        <Text style={styles.screenTitle}>{title}</Text>
        <Text style={styles.screenSubtitle}>{subtitle}</Text>
      </View>
      {showSettingsAction ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Beállítások megnyitása"
          style={styles.screenSettingsButton}
          onPress={() => {
            if (navigationRef.isReady()) navigationRef.navigate('Beállítások' as never);
          }}
        >
          <MaterialCommunityIcons name="cog-outline" size={21} color={colors.subtle} />
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Vissza az előző oldalra"
          style={styles.screenSettingsButton}
          onPress={() => {
            if (!navigationRef.isReady()) return;
            if (navigationRef.canGoBack()) {
              navigationRef.goBack();
            } else {
              navigationRef.navigate('Teendők' as never);
            }
          }}
        >
          <MaterialCommunityIcons name="close" size={21} color={colors.subtle} />
        </TouchableOpacity>
      )}
    </View>
  );

  const renderTeendokCard = (
    entry: (typeof teendokEntries)[number],
    isBackgroundCard = false
  ) => {
    const task = entry.task;
    const settlementTask = entry.settlementTask;
    const displayYear = entry.occurrenceDate.getFullYear();
    const displayMonth = entry.occurrenceDate.getMonth();
    const displayDay = entry.occurrenceDate.getDate();
    const displayOccurrenceKey = entry.occurrenceKey;
    const isReminderCompleted = settlementTask.itemType === 'reminder' && entry.settlementIsPaid;
    const isDisplayOccurrencePaid = entry.settlementIsPaid;
    const statusTone = activityStatusTone(entry.activityStatus);
    const toneStyle = statusTone === 'danger'
      ? styles.cardDanger
      : statusTone === 'success'
        ? styles.cardSuccess
        : null;
    const paidAmount = getOccurrencePaidAmount(
      settlementTask,
      displayOccurrenceKey,
      displayYear,
      displayMonth
    );
    const visibleNote = task.note?.trim();
    const primaryActionLabel = task.itemType === 'reminder'
      ? (isReminderCompleted ? 'Teljesítés visszavonása' : 'Teljesítve')
      : isDisplayOccurrencePaid
        ? 'Rendezés visszavonása'
        : task.recurrence === 'éves'
          ? `${displayYear}. év rendezése`
          : 'Rendezés';

    return (
      <View
        key={task.id}
        style={[
          styles.card,
          styles.taskCard,
          isBackgroundCard && styles.taskCardBackground,
          isDisplayOccurrencePaid ? styles.cardPaid : toneStyle,
        ]}
      >
        <View style={styles.taskCardTitleRow}>
          <View style={[styles.checkbox, isDisplayOccurrencePaid && styles.checkboxOn]}>
            {isDisplayOccurrencePaid ? <View style={styles.checkboxDot} /> : null}
          </View>
          <Text style={styles.taskCardTitle}>{task.title}</Text>
        </View>

        <View style={styles.taskCardMetaWrap}>
          <View style={[styles.pill, styles.taskCardStatusPill, pillTone(statusTone)]}>
            <Text style={styles.pillText}>{activityStatusLabel(entry.activityStatus)}</Text>
          </View>
          <View style={styles.taskMetaChip}>
            <MaterialCommunityIcons name="calendar-blank-outline" size={14} color={colors.accent2} />
            <Text style={styles.taskMetaText}>
              {displayYear}. {months[displayMonth]} {displayDay}.
            </Text>
          </View>
          <View style={styles.taskMetaChip}>
            <MaterialCommunityIcons
              name={task.itemType === 'reminder' ? 'bell-outline' : 'cash-multiple'}
              size={14}
              color={colors.accent2}
            />
            <Text style={styles.taskMetaText}>
              {task.itemType === 'reminder'
                ? 'Emlékeztető'
                : formatAmount(task.monthlyAmount ?? task.amount)}
            </Text>
          </View>
          {task.paymentType ? (
            <View style={styles.taskMetaChip}>
              <MaterialCommunityIcons name="tag-outline" size={14} color={colors.subtle} />
              <Text style={styles.taskMetaText}>{task.paymentType}</Text>
            </View>
          ) : null}
          {task.recurrence ? (
            <View style={styles.taskMetaChip}>
              <MaterialCommunityIcons name="repeat" size={14} color={colors.subtle} />
              <Text style={styles.taskMetaText}>{task.recurrence}</Text>
            </View>
          ) : null}
          {paidAmount !== undefined && task.itemType === 'payment' ? (
            <View style={[styles.taskMetaChip, styles.taskMetaChipPaid]}>
              <MaterialCommunityIcons name="check-decagram-outline" size={14} color={colors.accent} />
              <Text style={[styles.taskMetaText, styles.taskMetaTextPaid]}>
                Fizetve: {formatAmount(paidAmount)}
              </Text>
            </View>
          ) : null}
        </View>

        {visibleNote ? (
          <View style={styles.taskNoteBox}>
            <MaterialCommunityIcons name="note-text-outline" size={19} color={colors.accent2} />
            <View style={styles.taskNoteContent}>
              <Text style={styles.taskNoteLabel}>Megjegyzés</Text>
              <Text style={styles.taskNoteText}>{visibleNote}</Text>
            </View>
          </View>
        ) : null}

        {task.coverageType === 'period' && task.coverageStartDate && task.coverageEndDate ? (
          <View style={styles.taskInfoRow}>
            <MaterialCommunityIcons name="calendar-range" size={16} color={colors.subtle} />
            <Text style={styles.taskInfoText}>
              Lefedett időszak: {task.coverageStartDate} – {task.coverageEndDate}
            </Text>
          </View>
        ) : null}

        {task.recurrence ? (
          <View style={styles.taskInfoRow}>
            <MaterialCommunityIcons name="calendar-refresh-outline" size={16} color={colors.subtle} />
            <Text style={styles.taskInfoText}>Újra aktuális: {formatTaskReappearance(task)}</Text>
          </View>
        ) : null}

        {entry.lastSettlementLabel ? (
          <View style={[styles.taskInfoRow, styles.taskSuccessRow]}>
            <MaterialCommunityIcons name="check-circle-outline" size={16} color={colors.accent} />
            <Text style={styles.taskSuccessText}>{entry.lastSettlementLabel}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`${primaryActionLabel}: ${task.title}`}
          style={[
            styles.taskPrimaryAction,
            isDisplayOccurrencePaid && styles.taskPrimaryActionUndo,
          ]}
          onPress={() => handleTeendokSettlementPress(
            task,
            settlementTask,
            entry.settlementConflict,
            displayYear,
            displayMonth,
            displayOccurrenceKey,
            isDisplayOccurrencePaid
          )}
        >
          <MaterialCommunityIcons
            name={isDisplayOccurrencePaid
              ? 'undo-variant'
              : task.itemType === 'reminder'
                ? 'check-bold'
                : 'credit-card-check-outline'}
            size={18}
            color={isDisplayOccurrencePaid ? colors.accent2 : '#05201c'}
          />
          <Text style={[
            styles.taskPrimaryActionText,
            isDisplayOccurrencePaid && styles.taskPrimaryActionUndoText,
          ]}>
            {primaryActionLabel}
          </Text>
        </TouchableOpacity>

        <View style={styles.taskSecondaryActions}>
          <TouchableOpacity
            style={styles.taskSecondaryAction}
            onPress={() => openTaskEditor(task)}
            accessibilityRole="button"
            accessibilityLabel={`Szerkesztés: ${task.title}`}
          >
            <MaterialCommunityIcons name="pencil-outline" size={17} color={colors.accent2} />
            <Text style={styles.taskSecondaryActionText}>Szerkesztés</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.taskSecondaryAction}
            onPress={() => openTaskDetails(task)}
            accessibilityRole="button"
            accessibilityLabel={`Részletek: ${task.title}`}
          >
            <MaterialCommunityIcons name="information-outline" size={17} color={colors.subtle} />
            <Text style={styles.taskSecondaryActionText}>Részletek</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.taskSecondaryAction, styles.taskDeleteAction]}
            accessibilityRole="button"
            accessibilityLabel={`Törlés: ${task.title}`}
            onPress={(event) => {
              event.stopPropagation();
              requestDeleteConfirmation(
                'Törlés megerősítése',
                `Biztosan szeretnéd törölni a "${task.title}" tételt?`,
                () => removeTask(task.id)
              );
            }}
          >
            <MaterialCommunityIcons name="trash-can-outline" size={17} color={colors.danger} />
            <Text style={[styles.taskSecondaryActionText, styles.taskDeleteActionText]}>Törlés</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderShoppingItemCard = (item: ShoppingItem, completed = false) => {
    const isSelected = shoppingSelectionMode && selectedShoppingIds.has(item.id);
    const isChecked = completed || isSelected;
    const hideActionsForSelection = shoppingSelectionMode && !completed;

    return (
      <View
        key={item.id}
        style={[
          styles.shoppingItemCard,
          completed && styles.shoppingItemCompleted,
          isSelected && styles.shoppingItemSelected,
        ]}
      >
        <TouchableOpacity
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isChecked }}
          style={styles.shoppingItemMain}
          onPress={() => shoppingSelectionMode && !completed
            ? toggleShoppingSelection(item.id)
            : toggleShoppingItem(item.id)}
        >
          <View style={styles.shoppingItemTitleRow}>
            <View style={[styles.checkbox, isChecked && styles.checkboxOn]}>
              {isChecked ? <View style={styles.checkboxDot} /> : null}
            </View>
            <Text style={[styles.shoppingItemTitle, completed && styles.shoppingCompletedText]}>
              {item.title}
            </Text>
            {item.amount !== undefined ? (
              <Text style={styles.shoppingItemPrice}>{formatAmount(item.amount)}</Text>
            ) : null}
          </View>

          <View style={styles.shoppingItemMetaWrap}>
            {item.procurementId ? (
              <TouchableOpacity style={styles.shoppingMetaChip} accessibilityRole="button"
                onPress={()=>openHome({page:'requests',focusId:item.procurementId})}>
                <MaterialCommunityIcons name="cart-outline" size={14} color={colors.accent}/>
                <Text style={styles.shoppingMetaText}>Beszerzés ›</Text>
              </TouchableOpacity>
            ) : null}
            {item.quantity ? (
              <View style={styles.shoppingMetaChip}>
                <MaterialCommunityIcons name="package-variant-closed" size={14} color={colors.subtle} />
                <Text style={styles.shoppingMetaText}>{item.quantity}</Text>
              </View>
            ) : null}
            <View style={styles.shoppingMetaChip}>
              <MaterialCommunityIcons name="tag-outline" size={14} color={colors.subtle} />
              <Text style={styles.shoppingMetaText}>{item.category}</Text>
            </View>
            {completed && item.purchasedOn ? (
              <View style={styles.shoppingMetaChip}>
                <MaterialCommunityIcons name="calendar-check-outline" size={14} color={colors.accent} />
                <Text style={styles.shoppingMetaText}>{item.purchasedOn}</Text>
              </View>
            ) : null}
          </View>

          {item.note?.trim() ? (
            <View style={styles.shoppingNoteBox}>
              <MaterialCommunityIcons name="message-text-outline" size={16} color={colors.accent2} />
              <Text style={styles.shoppingNoteText}>{item.note.trim()}</Text>
            </View>
          ) : null}

          {completed ? (
            <View style={styles.shoppingUndoHint}>
              <MaterialCommunityIcons name="undo-variant" size={15} color={colors.accent2} />
              <Text style={styles.shoppingUndoHintText}>{item.procurementId ? 'Érintsd meg az átvétel visszavonásához' : 'Érintsd meg a visszaállításhoz'}</Text>
            </View>
          ) : null}
        </TouchableOpacity>

        {!hideActionsForSelection ? (
          <View style={styles.shoppingCardActions}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`${item.title} szerkesztése`}
              style={styles.shoppingCardAction}
              onPress={() => editShoppingItem(item)}
            >
              <MaterialCommunityIcons name="pencil-outline" size={18} color={colors.accent2} />
              <Text style={styles.shoppingCardActionText}>Szerkesztés</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`${item.title} törlése`}
              style={[styles.shoppingCardAction, styles.shoppingCardDeleteAction]}
              onPress={() => requestDeleteConfirmation(
                completed ? 'Teljesített tétel törlése' : 'Listaelem törlése',
                completed
                  ? `Biztosan törlöd ezt: „${item.title}”? A listás ár kikerül, a fizikai készlet és a kapcsolt nyugta megmarad.`
                  : `Biztosan törlöd ezt: „${item.title}”?`,
                () => deleteShoppingItem(item.id)
              )}
            >
              <MaterialCommunityIcons name="trash-can-outline" size={18} color={colors.danger} />
              <Text style={[styles.shoppingCardActionText, styles.shoppingCardDeleteText]}>Törlés</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  };

  const renderExpenseCard = (expense: Expense) => {
    const visibleNote = expense.note?.trim();

    return (
      <View key={expense.id} style={[styles.card, styles.expenseCard]}>
        <View style={styles.expenseCardHeader}>
          <View style={styles.expenseCardTitleWrap}>
            <MaterialCommunityIcons name="storefront-outline" size={18} color={colors.accent2} />
            <Text style={styles.expenseCardTitle}>{expense.merchant}</Text>
          </View>
          <Text style={styles.expenseCardAmount}>{formatAmount(expense.amount)}</Text>
        </View>

        <View style={styles.taskCardMetaWrap}>
          <View style={styles.taskMetaChip}>
            <MaterialCommunityIcons name="calendar-blank-outline" size={14} color={colors.subtle} />
            <Text style={styles.taskMetaText}>{expense.purchasedAt}</Text>
          </View>
          <View style={styles.taskMetaChip}>
            <MaterialCommunityIcons name="tag-outline" size={14} color={colors.subtle} />
            <Text style={styles.taskMetaText}>{expense.category}</Text>
          </View>
          <View style={styles.taskMetaChip}>
            <MaterialCommunityIcons name="receipt-text-outline" size={14} color={colors.subtle} />
            <Text style={styles.taskMetaText}>{formatExpenseSource(expense.source)}</Text>
          </View>
          {expense.shoppingPurchaseGroupId ? (
            <View style={[styles.taskMetaChip, styles.taskMetaChipPaid]}>
              <MaterialCommunityIcons name="link-variant" size={14} color={colors.accent} />
              <Text style={[styles.taskMetaText, styles.taskMetaTextPaid]}>Bevásárláshoz kapcsolva</Text>
            </View>
          ) : null}
        </View>

        {visibleNote ? (
          <View style={styles.taskNoteBox}>
            <MaterialCommunityIcons name="note-text-outline" size={19} color={colors.accent2} />
            <View style={styles.taskNoteContent}>
              <Text style={styles.taskNoteLabel}>Megjegyzés</Text>
              <Text style={styles.taskNoteText}>{visibleNote}</Text>
            </View>
          </View>
        ) : null}

        <View style={styles.taskSecondaryActions}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${expense.merchant} költés szerkesztése`}
            style={styles.taskSecondaryAction}
            onPress={() => editExpense(expense)}
          >
            <MaterialCommunityIcons name="pencil-outline" size={17} color={colors.accent2} />
            <Text style={styles.taskSecondaryActionText}>{expense.renewalId ? 'Megújítás javítása' : 'Szerkesztés'}</Text>
          </TouchableOpacity>
          {!expense.renewalId && <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${expense.merchant} költés törlése`}
            style={[styles.taskSecondaryAction, styles.taskDeleteAction]}
            onPress={() => requestDeleteConfirmation(
              'Költés törlése',
              'Biztosan törlöd ezt a költést?',
              () => setExpenses((items) => items.filter((item) => item.id !== expense.id))
            )}
          >
            <MaterialCommunityIcons name="trash-can-outline" size={17} color={colors.danger} />
            <Text style={[styles.taskSecondaryActionText, styles.taskDeleteActionText]}>Törlés</Text>
          </TouchableOpacity>}
        </View>
      </View>
    );
  };

  if (!fontsLoaded || loading) {
    return (
      <SafeAreaView style={styles.loaderContainer}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loaderText}>Töltés...</Text>
      </SafeAreaView>
    );
  }

  if (storageLoadErrors.length > 0) {
    const failedLabels = storageLoadErrors.map((key) => ({
      tasks: 'tételek',
      expenses: 'költések',
      settings: 'beállítások',
      shopping: 'bevásárlólista és Otthon',
    }[key] ?? key));
    return (
      <SafeAreaView style={styles.loaderContainer}>
        <View style={styles.storageErrorCard}>
          <MaterialCommunityIcons name="database-alert-outline" size={42} color={colors.warning} />
          <Text style={styles.storageErrorTitle}>Az adatok nem tölthetők be biztonságosan</Text>
          <Text style={styles.storageErrorText}>
            Érintett részek: {failedLabels.join(', ')}. Az app nem írta felül a korábbi mentést, és a
            szerkesztést is letiltotta, hogy semmi ne vesszen el.
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.chip, styles.chipPrimary, styles.storageRetryButton]}
            onPress={() => void loadAllData()}
          >
            <MaterialCommunityIcons name="refresh" size={19} color="#05201c" />
            <Text style={styles.chipTextStrong}>Betöltés újrapróbálása</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.chip, styles.storageRetryButton]}
            onPress={importAppData}
          >
            <MaterialCommunityIcons name="backup-restore" size={19} color={colors.subtle} />
            <Text style={styles.chipText}>Helyreállítás mentésből</Text>
          </TouchableOpacity>
          {automaticBackupAvailable ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.chip, styles.storageRetryButton]}
              onPress={restoreAutomaticDeviceBackup}
            >
              <MaterialCommunityIcons name="history" size={19} color={colors.subtle} />
              <Text style={styles.chipText}>Automatikus eszközmentés visszaállítása</Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.storageErrorHint}>
            Ha a hiba ismétlődik, ne töröld az app adatait; próbálj visszaállítani egy korábbi FizRutin-exportot.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={navTheme}
      onReady={() => {
        if (pendingNotificationNavigationRef.current) {
          const target = pendingNotificationNavigationRef.current;
          pendingNotificationNavigationRef.current = null;
          navigationRef.navigate(target as never);
        }
      }}
    >
      <StatusBar style="light" />
      <LinearGradient
        colors={['#07111f', '#0a1627', '#081321']}
        style={styles.background}
      />
      {storageWriteErrors.length > 0 ? (
        <TouchableOpacity
          accessibilityRole="alert"
          accessibilityLabel="Mentési hiba. Beállítások megnyitása"
          style={styles.storageWriteBanner}
          onPress={() => {
            if (navigationRef.isReady()) navigationRef.navigate('Beállítások' as never);
          }}
        >
          <MaterialCommunityIcons name="database-alert-outline" size={20} color={colors.warning} />
          <View style={styles.storageWriteBannerCopy}>
            <Text style={styles.storageWriteBannerTitle}>Az utolsó módosítás mentése nem sikerült</Text>
            <Text style={styles.storageWriteBannerText}>
              Érintett: {storageWriteErrors.join(', ')}. Nyisd meg a Beállításokat és készíts biztonsági mentést.
            </Text>
          </View>
        </TouchableOpacity>
      ) : null}
      <Tab.Navigator
        detachInactiveScreens
        screenListeners={({ route }) => ({
          focus: () => setActiveTab(route.name),
        })}
        screenOptions={({ route }) => ({
          headerShown: false,
          unmountOnBlur: true,
          tabBarHideOnKeyboard: true,
          sceneStyle: styles.scene,
          tabBarStyle: styles.tabBar,
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.muted,
          tabBarLabelStyle: styles.tabLabel,
          tabBarIcon: ({ color, size }) => {
            const iconName =
              route.name === 'Teendők'
                ? 'check-circle-outline'
                : route.name === 'Naptár'
                  ? 'calendar-month-outline'
                  : route.name === 'Lista'
                    ? 'cart-outline'
                  : route.name === 'Költések'
                    ? 'receipt-text-outline'
                    : route.name === 'Statisztika'
                      ? 'chart-box-outline'
                      : 'cog-outline';

            return <MaterialCommunityIcons name={iconName} size={size} color={color} />;
          },
          tabBarButton: ['Beállítások','Otthon'].includes(route.name) ? () => null : undefined,
          tabBarItemStyle: ['Beállítások','Otthon'].includes(route.name) ? styles.hiddenTabItem : undefined,
        })}
      >
        <Tab.Screen name="Teendők">
          {() => {
            useFocusEffect(
              useCallback(() => {
                scrollViewTeendokRef.current?.scrollTo({ y: 0, animated: true });
              }, [])
            );
            if (activeTab !== 'Teendők') return null;
            return (
            <SafeAreaView style={styles.container}>
              <ScrollView contentContainerStyle={styles.scroll} ref={scrollViewTeendokRef}>
                {renderScreenHeader(
                  'check-circle-outline',
                  'Teendők',
                  'Fizetések és emlékeztetők egy áttekinthető helyen'
                )}
                <HomeShortcut home={home} today={homeToday} open={()=>openHome()}/>
                {externalBackupReminderDue ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Külső biztonsági mentés készítése"
                    style={styles.backupReminderCard}
                    onPress={exportAppData}
                  >
                    <View style={styles.backupReminderIcon}>
                      <MaterialCommunityIcons name="shield-sync-outline" size={21} color={colors.warning} />
                    </View>
                    <View style={styles.backupReminderCopy}>
                      <Text style={styles.backupReminderTitle}>Ideje külső mentést készíteni</Text>
                      <Text style={styles.backupReminderText}>
                        Ments egy JSON-fájlt a telefonon kívülre is. Érintsd meg a gyors exporthoz.
                      </Text>
                    </View>
                    <MaterialCommunityIcons name="chevron-right" size={22} color={colors.subtle} />
                  </TouchableOpacity>
                ) : null}
                <View style={styles.dashboardRow}>
                  <View style={[styles.dashboardCard, taskDashboard.lateCount > 0 && styles.dashboardCardDanger]}>
                    <View style={styles.dashboardCardHeader}>
                      <MaterialCommunityIcons name="alert-circle-outline" size={18} color={colors.danger} />
                      <Text style={styles.dashboardCardLabel}>Lejárt</Text>
                    </View>
                    <Text style={styles.dashboardAmount}>{taskDashboard.lateCount}</Text>
                    <Text style={styles.dashboardCardMeta}>{formatAmount(taskDashboard.lateAmount)}</Text>
                  </View>
                  <View style={styles.dashboardCard}>
                    <View style={styles.dashboardCardHeader}>
                      <MaterialCommunityIcons name="clock-outline" size={18} color={colors.accent2} />
                      <Text style={styles.dashboardCardLabel}>Közelgő</Text>
                    </View>
                    <Text style={styles.dashboardAmount}>{taskDashboard.upcomingCount}</Text>
                    <Text style={styles.dashboardCardMeta}>{formatAmount(taskDashboard.upcomingAmount)}</Text>
                  </View>
                </View>
                <TouchableOpacity style={styles.primaryPageAction} onPress={() => openNewTaskModal()}>
                  <MaterialCommunityIcons name="plus" size={20} color="#05201c" />
                  <Text style={styles.chipTextStrong}>Új tétel hozzáadása</Text>
                </TouchableOpacity>

                {lastSnapshot ? (
                  <View style={styles.undoBanner}>
                    <View style={styles.undoBannerCopy}>
                      <MaterialCommunityIcons name="check-circle-outline" size={19} color={colors.success} />
                      <Text style={styles.undoBannerText}>A legutóbbi tételmódosítás visszavonható.</Text>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      style={styles.undoBannerButton}
                      onPress={undoLast}
                    >
                      <MaterialCommunityIcons name="undo-variant" size={17} color={colors.accent2} />
                      <Text style={styles.undoBannerButtonText}>Visszavonás</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                <View style={styles.sectionTitleRow}>
                  <Text style={styles.sectionTitle}>Aktív teendők</Text>
                  <View style={styles.sectionCountBadge}>
                    <Text style={styles.sectionCountText}>{activeTeendokEntries.length}</Text>
                  </View>
                </View>
                {activeTeendokEntries.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.cardTitle}>Nincs aktuális fizetési vagy emlékeztető teendőd.</Text>
                    <Text style={styles.cardMeta}>A következő esedékesség előtt itt fognak újra megjelenni.</Text>
                  </View>
                ) : (
                  activeTeendokEntries.map((entry) => renderTeendokCard(entry))
                )}

                {backgroundTeendokEntries.length > 0 ? (
                  <>
                    <TouchableOpacity
                      style={styles.backgroundHeader}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: showBackgroundSectionExpanded }}
                      onPress={() => setShowBackgroundSectionExpanded((prev) => !prev)}
                    >
                      <Text style={styles.sectionDividerTitle}>
                        {`Rendezett / még nem aktuális (${backgroundTeendokEntries.length})`}
                      </Text>
                      <Text style={styles.backgroundHeaderIcon}>
                        {showBackgroundSectionExpanded ? '▲' : '▼'}
                      </Text>
                    </TouchableOpacity>

                    {showBackgroundSectionExpanded
                      ? backgroundTeendokEntries.map((entry) => renderTeendokCard(entry, true))
                      : null}
                  </>
                ) : null}
              </ScrollView>
            </SafeAreaView>
            );
          }}
        </Tab.Screen>
        <Tab.Screen name="Naptár">
          {() => {
            const updateVisibleCalendarIndex = (offsetX: number) => {
              const nextIndex = Math.max(
                0,
                Math.min(
                  calendarMonths.length - 1,
                  Math.round(offsetX / (calendarColumnWidth + 16))
                )
              );
              setVisibleCalendarIndex((current) => current === nextIndex ? current : nextIndex);
            };
            useFocusEffect(
              useCallback(() => {
                // Az aktuális hónapra görgetünk
                setTimeout(() => {
                  const currentMonthIdx = calendarMonths.findIndex(
                    (m) => m.year === today.getFullYear() && m.month === today.getMonth()
                  );
                  if (currentMonthIdx >= 0 && scrollViewCalendarRef.current) {
                    setVisibleCalendarIndex(currentMonthIdx);
                    // A telefon szélességéhez igazított hónapkártya + 16 px rés.
                    scrollViewCalendarRef.current.scrollTo({
                      x: currentMonthIdx * (calendarColumnWidth + 16),
                      animated: true,
                    });
                  }
                }, 100);
              }, [calendarColumnWidth, calendarMonths, today])
            );
            if (activeTab !== 'Naptár') return null;
            return (
              <SafeAreaView style={styles.container}>
                <View style={styles.calendarHeader}>
                  {renderScreenHeader(
                    'calendar-month-outline',
                    'Naptár',
                    'Havi kötelezettségek, vásárlások és költések'
                  )}
                </View>
                <ScrollView
                  horizontal
                  contentContainerStyle={styles.calendarScroll}
                  scrollEventThrottle={16}
                  decelerationRate="fast"
                  snapToInterval={calendarColumnWidth + 16}
                  snapToAlignment="start"
                  disableIntervalMomentum
                  showsHorizontalScrollIndicator={false}
                  removeClippedSubviews={Platform.OS === 'android'}
                  onMomentumScrollEnd={(event) => updateVisibleCalendarIndex(event.nativeEvent.contentOffset.x)}
                  onScrollEndDrag={(event) => updateVisibleCalendarIndex(event.nativeEvent.contentOffset.x)}
                  ref={scrollViewCalendarRef}
                >
                  {calendarMonths.map((m, calendarIndex) => {
                    if (Math.abs(calendarIndex - visibleCalendarIndex) > 2) {
                      return (
                        <View
                          key={`${m.year}-${m.month}`}
                          style={[
                            styles.monthColumn,
                            styles.monthColumnPlaceholder,
                            { width: calendarColumnWidth },
                          ]}
                        >
                          <MaterialCommunityIcons name="calendar-blank-outline" size={24} color={colors.muted} />
                          <Text style={styles.monthPlaceholderTitle}>{m.label}</Text>
                        </View>
                      );
                    }
                    const currentIdx = today.getFullYear() * 12 + today.getMonth();
                    const horizonIdx = (today.getFullYear() + 1) * 12 + 11; // következő év vége
                    const monthIdx = m.year * 12 + m.month;

                    const monthKey = toMonthKey(m.year, m.month);
                    const monthShoppingPurchaseGroups = shoppingPurchaseGroupsByMonth.get(monthKey) ?? [];
                    const monthShoppingPurchaseGroupIds = new Set(
                      monthShoppingPurchaseGroups.map((group) => group.id)
                    );
                    const monthShoppingAmount = monthShoppingPurchaseGroups.reduce(
                      (sum, group) => linkedExpenseByShoppingPurchaseGroupId.has(group.id)
                        ? sum
                        : sum + (group.totalAmount ?? 0),
                      0
                    );
                    const monthDeadlines = calendarDeadlines.filter(d=>d.due.slice(0,7)===monthKey);
                    const monthExpenses = expensesByMonth.get(monthKey) ?? [];
                    const monthRecordedExpenseAmount = monthExpenses
                      .reduce((sum, expense) => sum + expense.amount, 0);
                    const monthStandaloneExpenses = monthExpenses.filter((expense) =>
                      !expense.shoppingPurchaseGroupId ||
                      !monthShoppingPurchaseGroupIds.has(expense.shoppingPurchaseGroupId)
                    );

                    // Közvetlenül az adott hónapra ugrunk, így régi napi/heti tételeknél
                    // sem kell a kezdődátumtól több ezer napot végiglépkedni.
                    const recurringTaskOccurrences: Task[] = [];
                    tasks.forEach((t) => {
                      if (
                        (t.recurrence !== 'napi' && t.recurrence !== 'heti') ||
                        !t.dueDay ||
                        t.dueYear === undefined
                      ) return;

                      getTaskOccurrenceDatesInMonth(t, m.year, m.month).forEach((occurrenceDate) => {
                        const occurrenceDay = occurrenceDate.getDate();
                        const occurrenceKey = toLocalDateKey(m.year, m.month, occurrenceDay);
                        if (isOccurrenceDeleted(t, occurrenceKey)) return;
                        recurringTaskOccurrences.push({
                          ...t,
                          dueDay: occurrenceDay,
                          paid: isOccurrencePaid(t, occurrenceKey, m.year, m.month),
                          id: `${t.id}-${occurrenceKey}`,
                          parentTaskId: t.id,
                        });
                      });
                    });

                    const items = tasks
                      .filter((t) => {
                        // Árva gyerekeket rejtsük el, ha a szülő már nincs
                        if (t.parentTaskId && !validTaskIds.has(t.parentTaskId)) return false;
                        const taskYear = getTaskYear(t, today);
                        const taskMonthIdx = m.year * 12 + m.month;
                        const startIdx = (t.dueYear ?? taskYear) * 12 + t.dueMonth;

                        // Napi és heti ismétlődés: külön kezeljük
                        if (t.recurrence === 'napi' || t.recurrence === 'heti') return false;

                        // Ha van intervallum gyerek, ami lefedi ezt a hónapot, rejtsük el az alaptételt
                        if (!t.parentTaskId && t.recurrence === 'havi') {
                          const hasCoveringChild = getCoveringPeriodChildren(
                            taskChildrenByParentId.get(t.id) ?? [],
                            t,
                            m.year,
                            m.month
                          ).length > 0;
                          if (hasCoveringChild) return false;
                        }
                        // Havi előfizetés: a kezdő dátumtól minden hónapban jelenjen meg
                        if (t.recurrence === 'havi') {
                          const endIdx =
                            t.endDueMonth !== undefined
                              ? (t.endDueYear ?? (t.dueYear ?? taskYear)) * 12 + t.endDueMonth
                              : horizonIdx;
                          return taskMonthIdx >= startIdx && taskMonthIdx <= endIdx;
                        }

                        // Éves tétel: az újramegjelenési szabály kezdetétől,
                        // rendezés nélkül pedig az esedékesség után is látható.
                        if (t.recurrence === 'éves') {
                          return getAnnualCalendarOccurrenceYear(t, m.year, m.month, today) !== null;
                        }

                        // Negyedéves és féléves: ha elmaradás van, jelenjenek meg folyamatosan a következő ciklusig.
                        if (t.recurrence && ['negyedéves', 'féléves'].includes(t.recurrence)) {
                          const increment = t.recurrence === 'negyedéves' ? 3 : 6;

                          // Ellenőrizzük minden esedékességet a kezdőtől a horizontig
                          for (let idx = startIdx; idx <= horizonIdx; idx += increment) {
                            const dueY = Math.floor(idx / 12);
                            const dueM = idx % 12;
                            const key = getTaskOccurrenceKey(t, dueY, dueM);
                            const isPaid = isOccurrencePaid(t, key, dueY, dueM);

                            // Megvizsgáljuk, hogy a jelenlegi hónap (taskMonthIdx) ebbe az esedékességi periódusba tartozik-e
                            const nextDueIdx = idx + increment;
                            const showUntilIdx = nextDueIdx;

                            if (taskMonthIdx >= idx && taskMonthIdx < showUntilIdx) {
                              // Ez a hónap ebbe az esedékességbe tartozik
                              if (isPaid) {
                                // Ha kifizetve, csak az esedékesség hónapjában jelenjen meg
                                return taskMonthIdx === idx;
                              } else {
                                // Ha nincs kifizetve, megjelenhet
                                return true;
                              }
                            }
                          }
                          return false;
                        }

                        if (t.dueMonth === m.month && taskYear === m.year) return true;
                        if (t.endDueMonth !== undefined) {
                          const startYear = t.dueYear || taskYear;
                          const endYear = t.endDueYear || startYear;
                          const isInRange =
                            (startYear < m.year || (startYear === m.year && t.dueMonth <= m.month)) &&
                            (endYear > m.year || (endYear === m.year && t.endDueMonth >= m.month));
                          return isInRange;
                        }
                        return false;
                      })
                      // Minden releváns hónap megjelenhet a horizontig
                      .filter((t) => {
                        const occurrenceYear = t.recurrence === 'éves'
                          ? (getAnnualCalendarOccurrenceYear(t, m.year, m.month, today) ?? m.year)
                          : m.year;
                        return !isOccurrenceDeleted(
                          t,
                          getTaskOccurrenceKey(t, occurrenceYear, t.recurrence === 'éves' ? t.dueMonth : m.month)
                        );
                      })
                      .map((t) => {
                        const occurrenceYear = t.recurrence === 'éves'
                          ? (getAnnualCalendarOccurrenceYear(t, m.year, m.month, today) ?? m.year)
                          : m.year;
                        const occurrenceMonth = t.recurrence === 'éves' ? t.dueMonth : m.month;
                        const occurrenceKey = getTaskOccurrenceKey(t, occurrenceYear, occurrenceMonth);
                        return ({
                          ...t,
                          paid: isOccurrencePaid(t, occurrenceKey, occurrenceYear, occurrenceMonth),
                        } as Task);
                      })
                      .concat(recurringTaskOccurrences);
                    const completedCount = items.filter((t) => t.paid).length;

                    // Map-pel lineáris marad a csoportosítás sok napi/heti előfordulásnál is.
                    type CalendarTaskGroup = {
                      groupId: string;
                      title: string;
                      totalAmount: number;
                      paid: boolean;
                      dueDay?: number;
                      id: string;
                      allTasks: Task[];
                      isMultiple: boolean;
                    };
                    const groupedItemsById = new Map<string, CalendarTaskGroup>();
                    items.forEach((task) => {
                      const isGeneratedOccurrence = Boolean(
                        task.parentTaskId && task.id.startsWith(`${task.parentTaskId}-`)
                      );
                      const groupId = task.parentTaskId || task.id;
                      const taskAmount = isGeneratedOccurrence
                        ? task.amount || 0
                        : task.monthlyAmount || task.amount || 0;
                      const existingGroup = groupedItemsById.get(groupId);

                      if (!existingGroup) {
                        groupedItemsById.set(groupId, {
                          groupId,
                          title: task.title,
                          totalAmount: taskAmount,
                          paid: task.paid,
                          dueDay: task.dueDay,
                          id: task.id,
                          allTasks: [task],
                          isMultiple: false,
                        });
                        return;
                      }

                      existingGroup.totalAmount += taskAmount;
                      existingGroup.allTasks.push(task);
                      existingGroup.paid = existingGroup.paid && task.paid;
                      existingGroup.isMultiple = true;
                      if (task.dueDay && (!existingGroup.dueDay || task.dueDay < existingGroup.dueDay)) {
                        existingGroup.dueDay = task.dueDay;
                      }
                    });
                    const groupedItems = Array.from(groupedItemsById.values());

                    // Az előrengetést kivesszük: mindig az occurrence-alapú fizetettség alapján mutatjuk az állapotot
                    const displayedGroupedItems = groupedItems;

                    return (
                      <View
                        key={`${m.year}-${m.month}`}
                        style={[styles.monthColumn, { width: calendarColumnWidth }]}
                      >
                        <View style={styles.monthHeader}>
                          <Text style={styles.monthTitleNew}>{m.label}</Text>
                          <View style={styles.monthHeaderRight}>
                            <View style={styles.completedBadge}>
                              <Text style={styles.completedCheck}>✓</Text>
                              <Text style={styles.completedText}>{completedCount}</Text>
                            </View>
                          </View>
                        </View>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.dayPickerRow}
                        >
                          {Array.from({ length: new Date(m.year, m.month + 1, 0).getDate() }, (_, i) => i + 1).map((day) => (
                            <TouchableOpacity
                              key={`${m.year}-${m.month}-${day}`}
                              style={styles.dayChip}
                              onPress={() => openAddModalForDate(m.year, m.month, day)}
                            >
                              <Text style={styles.dayChipText}>{day}</Text>
                            </TouchableOpacity>
                          ))}
                        </ScrollView>

                        <ScrollView
                          style={styles.monthScrollContent}
                          showsVerticalScrollIndicator={false}
                          nestedScrollEnabled={true}
                        >
                        {monthDeadlines.map(d=><DeadlineRow key={d.id} d={d} today={homeToday}
                          open={()=>openHome({page:'deadlines', focusId:d.id})}/>)}
                        {monthDeadlines.length === 0 && displayedGroupedItems.length === 0 &&
                        monthShoppingPurchaseGroups.length === 0 &&
                        monthStandaloneExpenses.length === 0 ? (
                          <Text style={styles.emptyText}>Nincs tétel</Text>
                        ) : (
                          displayedGroupedItems
                            .sort((a, b) => {
                              // Először az unpaid-ek jönnek
                              if (a.paid !== b.paid) return a.paid ? 1 : -1;
                              // Majd dátum szerint
                              return (a.dueDay ?? 32) - (b.dueDay ?? 32);
                            })
                            .map((group) => {
                              const isExpanded = expandedGroups.has(group.groupId);
                              const tasksToShow = group.isMultiple && !isExpanded ? [group.allTasks[0]] : group.allTasks;
                              const groupNote = group.allTasks.find((t) => t.note)?.note;
                              const groupPaymentType = group.allTasks.find((t) => t.paymentType)?.paymentType;
                              const groupRecurrence = group.allTasks.find((t) => t.recurrence)?.recurrence;

                              return (
                                <View key={group.id}>
                                  {/* Fő csoport kártya */}
                                  {group.isMultiple && !isExpanded ? (
                                    <TouchableOpacity
                                      style={[
                                        styles.calendarCard,
                                        group.paid ? styles.calendarCardPaid : styles.calendarCardUnpaid,
                                      ]}
                                      onPress={() => {
                                        setExpandedGroups(prev => {
                                          const newSet = new Set(prev);
                                          newSet.add(group.groupId);
                                          return newSet;
                                        });
                                      }}
                                      activeOpacity={0.88}
                                    >
                                      <TouchableOpacity
                                        style={[
                                          styles.calendarCardDay,
                                          group.paid ? styles.calendarCardDayPaid : styles.calendarCardDayUnpaid,
                                        ]}
                                        onPress={() => openAddModalForDate(m.year, m.month, group.dueDay)}
                                      >
                                        {group.paid && <Text style={styles.calendarCheckmark}>✓</Text>}
                                        <Text style={styles.calendarCardDayText}>{group.dueDay ?? '?'}</Text>
                                      </TouchableOpacity>
                                      <View style={styles.calendarCardContent}>
                                        <Text
                                          style={[
                                            styles.calendarCardTitle,
                                            group.paid && styles.calendarCardTitlePaid,
                                          ]}
                                        >
                                          {group.title}
                                        </Text>
                                        <Text style={styles.calendarCardAmount}>
                                          {formatAmount(group.totalAmount)} ({group.allTasks.length}×)
                                        </Text>
                                        {groupPaymentType ? (
                                          <Text style={styles.calendarCardMetaTiny}>Típus: {groupPaymentType}</Text>
                                        ) : null}
                                        {groupRecurrence ? (
                                          <Text style={styles.calendarCardMetaTiny}>Gyakoriság: {groupRecurrence}</Text>
                                        ) : null}
                                        {groupNote ? (
                                          <Text style={styles.calendarCardNote} numberOfLines={1}>
                                            {groupNote}
                                          </Text>
                                        ) : null}
                                      </View>
                                      <Text style={styles.expandIcon}>▼</Text>
                                    </TouchableOpacity>
                                  ) : (
                                    <>
                                      {group.isMultiple && isExpanded && (
                                        <TouchableOpacity
                                          style={styles.collapseButton}
                                          onPress={() => {
                                            setExpandedGroups(prev => {
                                              const newSet = new Set(prev);
                                              newSet.delete(group.groupId);
                                              return newSet;
                                            });
                                          }}
                                        >
                                          <Text style={styles.collapseText}>▲ Összecsuk</Text>
                                        </TouchableOpacity>
                                      )}
                                      {tasksToShow.map((task, idx) => {
                                        const occurrenceYear = task.recurrence === 'éves'
                                          ? (getAnnualCalendarOccurrenceYear(task, m.year, m.month, today) ?? m.year)
                                          : m.year;
                                        const occurrenceMonth = task.recurrence === 'éves' ? task.dueMonth : m.month;
                                        const isAnnualPreview = task.recurrence === 'éves' && (
                                          occurrenceYear !== m.year || occurrenceMonth !== m.month
                                        );
                                        const occurrenceKey = task.id.includes('-') && task.parentTaskId
                                          ? toLocalDateKey(m.year, m.month, task.dueDay ?? 1)
                                          : getTaskOccurrenceKey(task, occurrenceYear, occurrenceMonth);
                                        const originalTaskId = task.parentTaskId || task.id;
                                        const originalTask = taskById.get(originalTaskId);
                                        const isPaid = task.paid;
                                        const activityStatus = getOccurrenceActivityStatus(
                                          originalTask ?? task,
                                          new Date(
                                            occurrenceYear,
                                            occurrenceMonth,
                                            task.dueDay ?? resolveOccurrenceDay(task, occurrenceYear, occurrenceMonth)
                                          ),
                                          today
                                        );
                                        const isSettledOccurrence = isPaid || activityStatus === 'settled';
                                        const calendarPresentation = getCalendarOccurrencePresentation(
                                          isSettledOccurrence,
                                          visibilityModeAfterPaid
                                        );
                                        const shouldHideByVisibilityMode = calendarPresentation === 'hidden';
                                        const shouldDimByVisibilityMode = calendarPresentation === 'dimmed';
                                        const startYear = task.dueYear ?? m.year;
                                        const endYear = task.endDueYear ?? startYear;
                                        const isBillingPeriodBased =
                                          task.endDueMonth !== undefined && task.monthlyAmount !== undefined;
                                        const isSplitAcrossMonths =
                                          task.endDueMonth !== undefined &&
                                          (endYear * 12 + task.endDueMonth) > (startYear * 12 + task.dueMonth);
                                        const intervalLabel =
                                          task.endDueMonth !== undefined
                                            ? (task.billingPeriodLabel ??
                                              `Elszámolási időszak: ${formatDateLabel({
                                                dueYear: task.dueYear,
                                                dueMonth: task.dueMonth,
                                                dueDay: task.dueDay,
                                              })} – ${formatDateLabel({
                                                dueYear: task.endDueYear ?? task.dueYear,
                                                dueMonth: task.endDueMonth,
                                                dueDay: task.endDueDay ?? task.dueDay,
                                              })}`)
                                            : undefined;
                                        const compactMeta = [
                                          task.itemType === 'payment' && task.paymentType
                                            ? task.paymentType
                                            : undefined,
                                          task.recurrence,
                                          isAnnualPreview
                                            ? `esedékes: ${occurrenceYear}. ${months[task.dueMonth]} ${task.dueDay ?? 1}.`
                                            : undefined,
                                          isBillingPeriodBased ? 'időszakos elszámolás' : undefined,
                                        ].filter((value): value is string => Boolean(value)).join(' · ');
                                        const handleCalendarPaidPress = () => {
                                          // Heti ismétlődés kezelése
                                          if (task.id.includes('-') && task.parentTaskId) {
                                            const baseTask = taskById.get(originalTaskId);
                                            const isReminderTask = baseTask?.itemType === 'reminder';

                                            if (isPaid) {
                                              const confirmText = isReminderTask
                                                ? 'Visszavonod a teljesítést?'
                                                : 'Visszaállítod ki nem fizettre?';
                                              Alert.alert('Megerősítés', confirmText, [
                                                { text: 'Nem', style: 'cancel' },
                                                {
                                                  text: 'Igen',
                                                  onPress: () => {
                                                    togglePaidForMonth(originalTaskId, m.year, m.month, undefined, occurrenceKey);
                                                  },
                                                },
                                              ]);
                                            } else {
                                              if (isReminderTask) {
                                                togglePaidForMonth(originalTaskId, m.year, m.month, undefined, occurrenceKey);
                                              } else {
                                                setPendingPayment({ id: originalTaskId, year: m.year, month: m.month, occurrenceKey });
                                                setShowAmountModal(true);
                                              }
                                            }
                                            return;
                                          }

                                          // Normál tétel kezelése
                                          const currentTaskData = taskById.get(task.id);
                                          if (!currentTaskData) return;

                                          const normalizedTaskData = normalizeTask(currentTaskData);
                                          const normalizedOccurrenceMonth = normalizedTaskData.recurrence === 'éves'
                                            ? normalizedTaskData.dueMonth
                                            : m.month;
                                          const currentOccurrenceKey = getTaskOccurrenceKey(
                                            normalizedTaskData,
                                            occurrenceYear,
                                            normalizedOccurrenceMonth
                                          );
                                          const taskIsPaid = isOccurrencePaid(
                                            normalizedTaskData,
                                            currentOccurrenceKey,
                                            occurrenceYear,
                                            normalizedOccurrenceMonth
                                          );

                                          if (normalizedTaskData.itemType === 'reminder') {
                                            togglePaidForMonth(task.id, occurrenceYear, normalizedOccurrenceMonth);
                                            return;
                                          }

                                          if (taskIsPaid) {
                                            if (Platform.OS === 'web') {
                                              togglePaidForMonth(task.id, occurrenceYear, normalizedOccurrenceMonth);
                                              return;
                                            }
                                            Alert.alert(
                                              'Megerősítés',
                                              'Visszaállítod ki nem fizettre?',
                                              [
                                                { text: 'Nem', style: 'cancel' },
                                                {
                                                  text: 'Igen',
                                                  onPress: () => {
                                                    togglePaidForMonth(task.id, occurrenceYear, normalizedOccurrenceMonth);
                                                  },
                                                },
                                              ]
                                            );
                                          } else {
                                            // Havi ismétlődő (rezsi) tételeknél: kérdezzük meg, egy hónapra vagy időszakra fizetnél
                                            if (normalizedTaskData.recurrence === 'havi') {
                                              if (Platform.OS === 'web') {
                                                setPendingPayment({ id: task.id, year: occurrenceYear, month: m.month });
                                                setShowAmountModal(true);
                                                return;
                                              }
                                              Alert.alert(
                                                'Fizetés módja',
                                                'Hogyan szeretnéd befizetni?',
                                                [
                                                  { text: 'Mégse', style: 'cancel' },
                                                  {
                                                    text: 'Egy hónapra',
                                                    onPress: () => {
                                                      setPendingPayment({ id: task.id, year: occurrenceYear, month: m.month });
                                                      setShowAmountModal(true);
                                                    },
                                                  },
                                                  {
                                                    text: 'Időszakra',
                                                    onPress: () => {
                                                      openTaskDetails(normalizedTaskData);
                                                    },
                                                  },
                                                ]
                                              );
                                            } else {
                                              setPendingPayment({
                                                id: task.id,
                                                year: occurrenceYear,
                                                month: normalizedOccurrenceMonth,
                                              });
                                              setShowAmountModal(true);
                                            }
                                          }
                                        };

                                        if (shouldHideByVisibilityMode) return null;

                                        return (
                                          <TouchableOpacity
                                            key={task.id}
                                            style={[
                                              styles.calendarCard,
                                              styles.calendarTaskCard,
                                              isPaid ? styles.calendarCardPaid : styles.calendarCardUnpaid,
                                              shouldDimByVisibilityMode && styles.calendarCardBackground,
                                              group.isMultiple && isExpanded && styles.calendarCardExpanded,
                                            ]}
                                            onPress={handleCalendarPaidPress}
                                            activeOpacity={0.88}
                                          >
                                            <View style={styles.calendarCardMainRow}>
                                              <TouchableOpacity
                                                style={[
                                                  styles.calendarCardDay,
                                                  isPaid ? styles.calendarCardDayPaid : styles.calendarCardDayUnpaid,
                                                ]}
                                                onPress={(event) => {
                                                  event.stopPropagation();
                                                  openAddModalForDate(occurrenceYear, occurrenceMonth, task.dueDay);
                                                }}
                                              >
                                                {isPaid && <Text style={styles.calendarCheckmark}>✓</Text>}
                                                <Text style={styles.calendarCardDayText}>
                                                  {isAnnualPreview
                                                    ? '↗'
                                                    : (task.dueDay ?? '?')}
                                                </Text>
                                              </TouchableOpacity>
                                              <View style={styles.calendarCardContent}>
                                                <View style={styles.calendarCardTitleRow}>
                                                  <Text
                                                    numberOfLines={2}
                                                    ellipsizeMode="tail"
                                                    style={[
                                                      styles.calendarCardTitle,
                                                      styles.calendarTaskCardTitle,
                                                      isPaid && styles.calendarCardTitlePaid,
                                                    ]}
                                                  >
                                                    {task.title}
                                                  </Text>
                                                  <View style={[styles.calendarDot, isPaid && styles.calendarDotPaid]} />
                                                </View>
                                                <Text style={styles.calendarCardAmount} numberOfLines={1}>
                                                  {task.itemType === 'reminder' ? (
                                                    <Text style={{ fontStyle: 'italic', color: colors.accent2 }}>Emlékeztető</Text>
                                                  ) : (
                                                    (() => {
                                                      // Intervallum gyerek: saját paidAmounts-ot használ
                                                      if (task.endDueMonth !== undefined && task.parentTaskId) {
                                                        const paidAmount = task.paidAmounts?.[occurrenceKey];
                                                        if (paidAmount !== undefined) {
                                                          return `${formatAmount(paidAmount)} (fizetve)`;
                                                        }
                                                      } else {
                                                        // Napi/heti occurrence vagy normál task: originalTask paidAmounts-ot használ
                                                        const paidAmount = originalTask?.paidAmounts?.[occurrenceKey];
                                                        if (paidAmount !== undefined) {
                                                          return `${formatAmount(paidAmount)} (fizetve)`;
                                                        }
                                                      }
                                                      const displayAmount = (task.monthlyAmount ?? task.amount ?? 0);
                                                      return formatAmount(displayAmount);
                                                    })()
                                                  )}
                                                </Text>
                                                {task.note ? (
                                                  <Text style={styles.calendarCardNote} numberOfLines={1} ellipsizeMode="tail">
                                                    {task.note}
                                                  </Text>
                                                ) : null}
                                                {compactMeta ? (
                                                  <Text style={styles.calendarCardMetaTiny} numberOfLines={2}>
                                                    {compactMeta}
                                                  </Text>
                                                ) : null}
                                                {intervalLabel ? (
                                                  <Text style={styles.calendarCardMetaTiny} numberOfLines={2}>{intervalLabel}</Text>
                                                ) : null}
                                                {isBillingPeriodBased && isSplitAcrossMonths && task.amount !== undefined ? (
                                                  <Text style={styles.calendarCardMetaTiny}>Teljes: {formatAmount(task.amount)}</Text>
                                                ) : null}
                                                {task.coverageType === 'period' && task.coverageStartDate && task.coverageEndDate ? (
                                                  <Text style={styles.calendarCardMetaTiny} numberOfLines={2}>
                                                    Időszak: {task.coverageStartDate} – {task.coverageEndDate}
                                                  </Text>
                                                ) : null}
                                              </View>
                                            </View>
                                            <View style={styles.calendarCardActions}>
                                              <TouchableOpacity
                                                style={[styles.monthPaidButton, styles.calendarCardActionButton]}
                                                onPress={(event) => {
                                                  event.stopPropagation();
                                                  handleCalendarPaidPress();
                                                }}
                                              >
                                                <Text style={styles.monthPaidText}>
                                                  {task.itemType === 'reminder'
                                                    ? isPaid
                                                      ? 'Visszavonás'
                                                      : 'Teljesítés'
                                                    : isPaid
                                                      ? 'Vissza'
                                                      : 'Fizetés'}
                                                </Text>
                                              </TouchableOpacity>
                                              <TouchableOpacity
                                                style={[styles.monthDeleteButton, styles.calendarCardActionButton]}
                                                onPress={(event) => {
                                                  event.stopPropagation();
                                                  handleDeleteOccurrenceDirect(
                                                    task,
                                                    occurrenceYear,
                                                    occurrenceMonth,
                                                    occurrenceKey
                                                  );
                                                }}
                                              >
                                                <Text style={styles.monthDeleteText}>Törlés</Text>
                                              </TouchableOpacity>
                                              {task.recurrence ? (
                                                <TouchableOpacity
                                                  style={[styles.monthSeriesDeleteButton, styles.calendarCardActionButton]}
                                                  onPress={(event) => {
                                                    event.stopPropagation();
                                                    handleDeleteSeriesDirect(task);
                                                  }}
                                                >
                                                  <Text style={styles.monthSeriesDeleteText}>Sorozat</Text>
                                                </TouchableOpacity>
                                              ) : null}
                                            </View>
                                          </TouchableOpacity>
                                        );
                                      })}
                                    </>
                                  )}
                                </View>
                              );
                            })
                        )}

                        {monthShoppingPurchaseGroups.map((purchaseGroup) => {
                          const expandedKey = `shopping:${purchaseGroup.id}`;
                          const isExpanded = expandedGroups.has(expandedKey);
                          const linkedExpense = linkedExpenseByShoppingPurchaseGroupId.get(purchaseGroup.id);
                          const effectivePurchaseDate = linkedExpense?.purchasedAt ?? purchaseGroup.purchasedOn;
                          const purchaseDay = Number(effectivePurchaseDate.slice(8, 10));
                          const unpricedItemCount = purchaseGroup.items.filter((item) => item.amount === undefined).length;
                          const displayedPurchaseAmount = linkedExpense?.amount ?? purchaseGroup.totalAmount;
                          return (
                            <View key={expandedKey} style={styles.shoppingCalendarGroup}>
                              <TouchableOpacity
                                accessibilityRole="button"
                                accessibilityState={{ expanded: isExpanded }}
                                style={[styles.calendarCard, styles.shoppingCalendarCard]}
                                onPress={() => setExpandedGroups((current) => {
                                  const next = new Set(current);
                                  if (next.has(expandedKey)) next.delete(expandedKey);
                                  else next.add(expandedKey);
                                  return next;
                                })}
                              >
                                <View style={[styles.calendarCardDay, styles.calendarCardDayPaid]}>
                                  <MaterialCommunityIcons name="cart-check" size={18} color={colors.accent} />
                                  <Text style={styles.calendarCardDayText}>{purchaseDay}</Text>
                                </View>
                                <View style={styles.calendarCardContent}>
                                  <Text style={styles.calendarCardTitle}>{linkedExpense?.merchant ?? 'Bevásárlás'}</Text>
                                  <Text style={styles.calendarCardAmount}>
                                    {purchaseGroup.items.length} tétel · {formatAmount(displayedPurchaseAmount)}
                                  </Text>
                                  <Text style={styles.calendarCardMetaTiny}>
                                    {linkedExpense
                                      ? 'Nyugtával összekapcsolva · érintsd meg a részletekhez'
                                      : unpricedItemCount > 0 && purchaseGroup.totalAmount !== undefined
                                        ? `Ismert részösszeg · ${unpricedItemCount} tétel ár nélkül`
                                        : 'Érintsd meg a részletekhez'}
                                  </Text>
                                </View>
                                <Text style={styles.expandIcon}>{isExpanded ? '▲' : '▼'}</Text>
                              </TouchableOpacity>
                              {isExpanded ? (
                                <View style={styles.shoppingCalendarItems}>
                                  {linkedExpense ? (
                                    <View style={styles.shoppingCalendarItemRow}>
                                      <View style={{ flex: 1 }}>
                                        <Text style={styles.cardTitle}>Kapcsolt nyugta</Text>
                                        <Text style={styles.cardMeta}>
                                          {linkedExpense.merchant} · {formatAmount(linkedExpense.amount)} · {formatExpenseSource(linkedExpense.source)}
                                        </Text>
                                      </View>
                                      <View style={styles.inlineActions}>
                                        <TouchableOpacity accessibilityRole="button" onPress={() => editExpense(linkedExpense)}>
                                          <Text style={styles.editText}>Szerkesztés</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                          accessibilityRole="button"
                                          onPress={() => requestDeleteConfirmation(
                                            'Kapcsolt költés törlése',
                                            'A nyugta törlése után a lista megadott árai számítanak újra a statisztikában.',
                                            () => setExpenses((items) => items.filter((item) => item.id !== linkedExpense.id))
                                          )}
                                        >
                                          <Text style={styles.deleteText}>Törlés</Text>
                                        </TouchableOpacity>
                                      </View>
                                    </View>
                                  ) : null}
                                  {purchaseGroup.items.map((item) => (
                                    <View key={item.id} style={styles.shoppingCalendarItemRow}>
                                      <View style={{ flex: 1 }}>
                                        <Text style={styles.cardTitle}>{item.title}</Text>
                                        <Text style={styles.cardMeta}>
                                          {[item.quantity, item.category, item.amount !== undefined ? formatAmount(item.amount) : 'összeg nélkül']
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </Text>
                                      </View>
                                      <View style={styles.inlineActions}>
                                        <TouchableOpacity
                                          accessibilityRole="button"
                                          onPress={() => toggleShoppingItem(item.id)}
                                        >
                                          <Text style={styles.editText}>Visszavonás</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                          accessibilityRole="button"
                                          onPress={() => requestDeleteConfirmation(
                                            'Bevásárolt tétel törlése',
                                            `Biztosan törlöd ezt: „${item.title}”?`,
                                            () => deleteShoppingItem(item.id)
                                          )}
                                        >
                                          <Text style={styles.deleteText}>Törlés</Text>
                                        </TouchableOpacity>
                                      </View>
                                    </View>
                                  ))}
                                </View>
                              ) : null}
                            </View>
                          );
                        })}

                        {monthStandaloneExpenses.map((expense) => (
                          <View key={`expense:${expense.id}`} style={[styles.calendarCard, styles.shoppingCalendarCard]}>
                            <View style={[styles.calendarCardDay, styles.calendarCardDayPaid]}>
                              <MaterialCommunityIcons name="receipt-text-outline" size={18} color={colors.accent2} />
                              <Text style={styles.calendarCardDayText}>{Number(expense.purchasedAt.slice(8, 10))}</Text>
                            </View>
                            <View style={styles.calendarCardContent}>
                              <Text style={styles.calendarCardTitle}>{expense.merchant}</Text>
                              <Text style={styles.calendarCardAmount}>{formatAmount(expense.amount)}</Text>
                              <Text style={styles.calendarCardMetaTiny}>
                                {expense.category} · {formatExpenseSource(expense.source)}
                              </Text>
                            </View>
                            <View style={styles.inlineActions}>
                              <TouchableOpacity accessibilityRole="button" onPress={() => editExpense(expense)}>
                                <Text style={styles.editText}>Szerk.</Text>
                              </TouchableOpacity>
                              {!expense.renewalId && <TouchableOpacity
                                accessibilityRole="button"
                                onPress={() => requestDeleteConfirmation(
                                  'Költés törlése',
                                  `Biztosan törlöd ezt: „${expense.merchant}”?`,
                                  () => setExpenses((items) => items.filter((item) => item.id !== expense.id))
                                )}
                              >
                                <Text style={styles.deleteText}>Törlés</Text>
                              </TouchableOpacity>}
                            </View>
                          </View>
                        ))}

                        <View style={styles.monthlySummary}>
                          <Text style={styles.summaryTitle}>Kiadások</Text>
                          <View style={styles.summaryRow}>
                            <Text style={styles.summaryLabel}>🏠 Rezsi:</Text>
                            <Text style={styles.summaryValue}>
                              {formatAmount(
                                displayedGroupedItems.reduce((sum, group) => {
                                  const type = group.allTasks[0]?.paymentType;
                                  if (type !== 'rezsi') return sum;
                                  const groupSum = group.allTasks.reduce((s, t) => {
                                    const isOccurrence = t.id.includes('-') && t.parentTaskId;
                                    const occurrenceKey = isOccurrence
                                      ? `${m.year}-${String(m.month + 1).padStart(2, '0')}-${String(t.dueDay).padStart(2, '0')}`
                                      : getTaskOccurrenceKey(t, m.year, m.month);
                                    let paidAmount;
                                    if (t.endDueMonth !== undefined && t.parentTaskId) {
                                      // Intervallum gyerek: saját paidAmounts
                                      paidAmount = t.paidAmounts?.[occurrenceKey];
                                    } else {
                                      // Napi/heti vagy normál: originalTask paidAmounts
                                      const originalTaskId = t.parentTaskId || t.id;
                                      const originalTask = taskById.get(originalTaskId);
                                      paidAmount = originalTask?.paidAmounts?.[occurrenceKey];
                                    }
                                    const planned = t.monthlyAmount || t.amount || 0;
                                    if (t.endDueMonth !== undefined) {
                                      const taskStart = t.dueYear || m.year;
                                      const taskEnd = t.endDueYear || taskStart;
                                      const isInRange =
                                        (taskStart < m.year || (taskStart === m.year && t.dueMonth <= m.month)) &&
                                        (taskEnd > m.year || (taskEnd === m.year && t.endDueMonth >= m.month));
                                      if (!isInRange) return s;
                                    }
                                    return s + (paidAmount !== undefined ? paidAmount : planned);
                                  }, 0);
                                  return sum + groupSum;
                                }, 0)
                              )}
                            </Text>
                          </View>
                          <View style={styles.summaryRow}>
                            <Text style={styles.summaryLabel}>📺 Előfizetések:</Text>
                            <Text style={styles.summaryValue}>
                              {formatAmount(
                                displayedGroupedItems.reduce((sum, group) => {
                                  const type = group.allTasks[0]?.paymentType;
                                  if (type !== 'előfizetés') return sum;
                                  const groupSum = group.allTasks.reduce((s, t) => {
                                    const isOccurrence = t.id.includes('-') && t.parentTaskId;
                                    const occurrenceKey = isOccurrence
                                      ? `${m.year}-${String(m.month + 1).padStart(2, '0')}-${String(t.dueDay).padStart(2, '0')}`
                                      : getTaskOccurrenceKey(t, m.year, m.month);
                                    let paidAmount;
                                    if (t.endDueMonth !== undefined && t.parentTaskId) {
                                      // Intervallum gyerek: saját paidAmounts
                                      paidAmount = t.paidAmounts?.[occurrenceKey];
                                    } else {
                                      // Napi/heti vagy normál: originalTask paidAmounts
                                      const originalTaskId = t.parentTaskId || t.id;
                                      const originalTask = taskById.get(originalTaskId);
                                      paidAmount = originalTask?.paidAmounts?.[occurrenceKey];
                                    }
                                    const planned = t.monthlyAmount || t.amount || 0;
                                    if (t.endDueMonth !== undefined) {
                                      const taskStart = t.dueYear || m.year;
                                      const taskEnd = t.endDueYear || taskStart;
                                      const isInRange =
                                        (taskStart < m.year || (taskStart === m.year && t.dueMonth <= m.month)) &&
                                        (taskEnd > m.year || (taskEnd === m.year && t.endDueMonth >= m.month));
                                      if (!isInRange) return s;
                                    }
                                    return s + (paidAmount !== undefined ? paidAmount : planned);
                                  }, 0);
                                  return sum + groupSum;
                                }, 0)
                              )}
                            </Text>
                          </View>
                          <View style={styles.summaryRow}>
                            <Text style={styles.summaryLabel}>📌 Egyéb:</Text>
                            <Text style={styles.summaryValue}>
                              {formatAmount(
                                displayedGroupedItems.reduce((sum, group) => {
                                  const type = group.allTasks[0]?.paymentType;
                                  const isOther = !type || type === 'egyéb' || type === 'nincs összeg';
                                  if (!isOther) return sum;
                                  const groupSum = group.allTasks.reduce((s, t) => {
                                    const isOccurrence = t.id.includes('-') && t.parentTaskId;
                                    const occurrenceKey = isOccurrence
                                      ? `${m.year}-${String(m.month + 1).padStart(2, '0')}-${String(t.dueDay).padStart(2, '0')}`
                                      : getTaskOccurrenceKey(t, m.year, m.month);
                                    let paidAmount;
                                    if (t.endDueMonth !== undefined && t.parentTaskId) {
                                      // Intervallum gyerek: saját paidAmounts
                                      paidAmount = t.paidAmounts?.[occurrenceKey];
                                    } else {
                                      // Napi/heti vagy normál: originalTask paidAmounts
                                      const originalTaskId = t.parentTaskId || t.id;
                                      const originalTask = taskById.get(originalTaskId);
                                      paidAmount = originalTask?.paidAmounts?.[occurrenceKey];
                                    }
                                    const planned = t.monthlyAmount || t.amount || 0;
                                    if (t.endDueMonth !== undefined) {
                                      const taskStart = t.dueYear || m.year;
                                      const taskEnd = t.endDueYear || taskStart;
                                      const isInRange =
                                        (taskStart < m.year || (taskStart === m.year && t.dueMonth <= m.month)) &&
                                        (taskEnd > m.year || (taskEnd === m.year && t.endDueMonth >= m.month));
                                      if (!isInRange) return s;
                                    }
                                    return s + (paidAmount !== undefined ? paidAmount : planned);
                                  }, 0);
                                  return sum + groupSum;
                                }, 0)
                              )}
                            </Text>
                          </View>
                          <View style={styles.summaryRow}>
                            <Text style={styles.summaryLabel}>🛒 Bevásárlólista:</Text>
                            <Text style={styles.summaryValue}>{formatAmount(monthShoppingAmount)}</Text>
                          </View>
                          <View style={styles.summaryRow}>
                            <Text style={styles.summaryLabel}>🧾 Rögzített költések:</Text>
                            <Text style={styles.summaryValue}>{formatAmount(monthRecordedExpenseAmount)}</Text>
                          </View>
                          <View style={[styles.summaryRow, styles.summaryTotal]}>
                            <Text style={styles.summaryTotalLabel}>Összesen:</Text>
                            <Text style={styles.summaryTotalValue}>
                              {formatAmount(
                                displayedGroupedItems.reduce((sum, group) => {
                                  const groupSum = group.allTasks.reduce((s, t) => {
                                    const isOccurrence = t.id.includes('-') && t.parentTaskId;
                                    const occurrenceKey = isOccurrence
                                      ? `${m.year}-${String(m.month + 1).padStart(2, '0')}-${String(t.dueDay).padStart(2, '0')}`
                                      : getTaskOccurrenceKey(t, m.year, m.month);
                                    let paidAmount;
                                    if (t.endDueMonth !== undefined && t.parentTaskId) {
                                      // Intervallum gyerek: saját paidAmounts
                                      paidAmount = t.paidAmounts?.[occurrenceKey];
                                    } else {
                                      // Napi/heti vagy normál: originalTask paidAmounts
                                      const originalTaskId = t.parentTaskId || t.id;
                                      const originalTask = taskById.get(originalTaskId);
                                      paidAmount = originalTask?.paidAmounts?.[occurrenceKey];
                                    }
                                    const planned = t.monthlyAmount || t.amount || 0;
                                    if (t.endDueMonth !== undefined) {
                                      const taskStart = t.dueYear || m.year;
                                      const taskEnd = t.endDueYear || taskStart;
                                      const isInRange =
                                        (taskStart < m.year || (taskStart === m.year && t.dueMonth <= m.month)) &&
                                        (taskEnd > m.year || (taskEnd === m.year && t.endDueMonth >= m.month));
                                      if (!isInRange) return s;
                                    }
                                    return s + (paidAmount !== undefined ? paidAmount : planned);
                                  }, 0);
                                  return sum + groupSum;
                                }, 0) + monthShoppingAmount + monthRecordedExpenseAmount
                              )}
                            </Text>
                          </View>
                        </View>
                        </ScrollView>
                      </View>
                    );
                  })}
                </ScrollView>
              </SafeAreaView>
            );
          }}
        </Tab.Screen>
        <Tab.Screen name="Lista">
          {() => {
            if (activeTab !== 'Lista') return null;
            return (
            <SafeAreaView style={styles.container}>
              <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                {renderScreenHeader(
                  'cart-outline',
                  'Bevásárlólista',
                  openShoppingItems.length > 0
                    ? `${openShoppingItems.length} tétel vár beszerzésre`
                    : 'Minden szükséges dolgot beszereztél'
                )}
                <View style={styles.notificationStatusCard}>
                  <View style={styles.notificationStatusCopy}>
                    <MaterialCommunityIcons
                      name="bell-ring-outline"
                      size={20}
                      color={shoppingActive ? colors.accent : colors.muted}
                    />
                    <View style={styles.notificationStatusTextWrap}>
                      <Text style={styles.notificationStatusTitle}>Állandó Android-értesítés</Text>
                      <Text style={styles.notificationStatusMeta}>
                        Nyitott lista esetén mindig kéznél marad.
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="switch"
                    accessibilityState={{ checked: shoppingActive }}
                    style={[styles.notificationToggle, shoppingActive && styles.notificationToggleActive]}
                    onPress={toggleShoppingNotifications}
                  >
                    <MaterialCommunityIcons
                      name={shoppingActive ? 'bell-ring-outline' : 'bell-off-outline'}
                      size={20}
                      color={shoppingActive ? '#05201c' : colors.subtle}
                    />
                    <Text style={shoppingActive ? styles.notificationToggleTextActive : styles.notificationToggleText}>
                      {shoppingActive ? 'Appban aktív' : 'Szünetel'}
                    </Text>
                  </TouchableOpacity>
                </View>
                {shoppingActive && openShoppingItems.length > 0 &&
                (shoppingNotificationAvailability === 'permissionDenied' || shoppingNotificationAvailability === 'channelDisabled') ? (
                  <View style={styles.notificationWarning}>
                    <MaterialCommunityIcons name="bell-alert-outline" size={18} color={colors.warning} />
                    <Text style={styles.notificationWarningText}>
                      {shoppingNotificationAvailability === 'permissionDenied'
                        ? 'A rendszer értesítési engedélye hiányzik, ezért az állandó lista most nem látható.'
                        : 'A Bevásárlólista értesítési csatorna ki van kapcsolva a rendszerben.'}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.shoppingComposer}>
                  <View style={styles.formCardHeader}>
                    <View style={styles.formCardIcon}>
                      <MaterialCommunityIcons
                        name={editingShoppingItemId ? 'pencil-outline' : 'plus'}
                        size={19}
                        color={colors.accent}
                      />
                    </View>
                    <View style={styles.formCardHeaderCopy}>
                      <Text style={styles.formCardTitle}>
                        {editingShoppingItemId ? 'Listaelem szerkesztése' : 'Új listaelem'}
                      </Text>
                      <Text style={styles.formCardSubtitle}>Az ár és a megjegyzés opcionális.</Text>
                    </View>
                  </View>
                  <Text style={styles.fieldLabel}>Termék vagy teendő neve</Text>
                  <TextInput
                    style={styles.input}
                    value={shoppingTitle}
                    onChangeText={setShoppingTitle}
                    maxLength={160}
                    onSubmitEditing={addShoppingItem}
                    returnKeyType="done"
                    placeholder="Mit kell venni?"
                    placeholderTextColor={colors.muted}
                  />
                  <View style={styles.shoppingInputRow}>
                    <View style={styles.fieldBlock}>
                      <Text style={styles.fieldLabel}>Mennyiség{editingRow?.stockUnit ? ' ('+editingRow.stockUnit+')':''}</Text>
                      {editingRow?.procurementId && editingRow.completed ? (
                        <Text style={styles.cardMeta}>Módosítás előtt vond vissza az átvételt.</Text>
                      ) : null}
                      <TextInput
                        style={styles.input}
                        editable={!(editingRow?.procurementId && editingRow.completed)}
                        keyboardType={editingRow?.procurementId ? 'decimal-pad' : 'default'}
                        value={shoppingQuantity}
                        onChangeText={setShoppingQuantity}
                        maxLength={60}
                        placeholder={editingRow?.stockUnit ? 'Például 2' : 'Például 2 db'}
                        placeholderTextColor={colors.muted}
                      />
                    </View>
                    <View style={styles.fieldBlock}>
                      <Text style={styles.fieldLabel}>Megjegyzés</Text>
                      <TextInput
                        style={styles.input}
                        value={shoppingNote}
                        onChangeText={setShoppingNote}
                        maxLength={240}
                        placeholder="Például laktózmentes"
                        placeholderTextColor={colors.muted}
                      />
                    </View>
                  </View>
                  <Text style={styles.fieldLabel}>Becsült vagy tényleges teljes ár</Text>
                  <TextInput
                    style={styles.input}
                    value={shoppingAmount}
                    onChangeText={setShoppingAmount}
                    keyboardType="numeric"
                    placeholder="Teljes ár / költség Ft-ban (opcionális)"
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={styles.fieldLabel}>Vásárlás dátuma</Text>
                  <Text style={styles.helper}>
                    {shoppingItems.find((item) => item.id === editingShoppingItemId)?.completed
                      ? 'A dátum módosítása az egész közös vásárlási gyűjtőt és a kapcsolt nyugtát együtt frissíti.'
                      : 'Vásárlás dátuma – ezt használja a naptár és a statisztika, amikor megvettnek jelölöd.'}
                  </Text>
                  <View style={styles.formRow}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      value={shoppingPurchaseDate}
                      onChangeText={(value) => setShoppingPurchaseDate(formatDateInput(value))}
                      maxLength={10}
                      keyboardType="numbers-and-punctuation"
                      placeholder="ÉÉÉÉ-HH-NN"
                      placeholderTextColor={colors.muted}
                    />
                    <TouchableOpacity
                      accessibilityRole="button"
                      style={styles.chip}
                      onPress={() => {
                        const currentDate = getBudapestToday();
                        setShoppingPurchaseDate(toLocalDateKey(
                          currentDate.getFullYear(),
                          currentDate.getMonth(),
                          currentDate.getDate()
                        ));
                      }}
                    >
                      <Text style={styles.chipText}>Ma</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.chipRowWrap, { marginTop: 10 }]}>
                    {(['élelmiszer', 'háztartás', 'gyógyszertár', 'egyéb'] as ShoppingCategory[]).map((category) => (
                      <TouchableOpacity
                        key={category}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: shoppingCategory === category }}
                        style={[styles.chipSmall, shoppingCategory === category && styles.chipSmallActive]}
                        onPress={() => setShoppingCategory(category)}
                      >
                        <Text style={shoppingCategory === category ? styles.chipSmallTextActive : styles.chipSmallText}>
                          {category}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity
                    style={[styles.chip, styles.chipPrimary, !shoppingTitle.trim() && styles.buttonDisabled]}
                    disabled={!shoppingTitle.trim()}
                    onPress={addShoppingItem}
                  >
                    <Text style={styles.chipTextStrong}>
                      {editingShoppingItemId ? 'Módosítás mentése' : '+ Hozzáadás'}
                    </Text>
                  </TouchableOpacity>
                  {editingShoppingItemId ? (
                    <TouchableOpacity style={styles.chip} onPress={cancelShoppingItemEdit}>
                      <Text style={styles.chipText}>Szerkesztés mégse</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {openShoppingItems.length > 0 ? (
                  <>
                    <View style={styles.listSectionHeader}>
                      <Text style={styles.sectionDividerTitle}>Beszerzendő</Text>
                      <View style={styles.inlineActions}>
                        <TouchableOpacity
                          accessibilityRole="button"
                          hitSlop={8}
                          style={styles.listHeaderAction}
                          onPress={() => shoppingSelectionMode
                            ? cancelShoppingSelection()
                            : setShoppingSelectionMode(true)}
                        >
                          <Text style={styles.editText}>{shoppingSelectionMode ? 'Mégse' : 'Kijelölés'}</Text>
                        </TouchableOpacity>
                        {!shoppingSelectionMode ? (
                          <TouchableOpacity
                            accessibilityRole="button"
                            hitSlop={8}
                            style={styles.listHeaderAction}
                            onPress={() => requestDeleteConfirmation(
                              'Közös vásárlás rögzítése',
                              `Mind a(z) ${openShoppingItems.length} nyitott tételt egy vásárlási gyűjtőben jelölöd megvettnek?`,
                              () => completeShoppingItems(openShoppingItems.map((item) => item.id)),
                              { confirmLabel: 'Megvettnek jelölés', tone: 'positive' }
                            )}
                          >
                            <Text style={styles.editText}>Mind megvéve</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                    {shoppingSelectionMode ? (
                      <View style={styles.shoppingSelectionBar}>
                        <Text style={styles.cardMeta}>{selectedShoppingIds.size} tétel kijelölve</Text>
                        <TouchableOpacity
                          accessibilityRole="button"
                          style={[
                            styles.chip,
                            styles.chipPrimary,
                            selectedShoppingIds.size === 0 && styles.buttonDisabled,
                          ]}
                          disabled={selectedShoppingIds.size === 0}
                          onPress={() => completeShoppingItems(Array.from(selectedShoppingIds))}
                        >
                          <Text style={styles.chipTextStrong}>Kijelöltek megvéve</Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                    {openShoppingItems.map((item) => renderShoppingItemCard(item))}
                  </>
                ) : (
                  <View style={styles.emptyCard}>
                    <MaterialCommunityIcons name="cart-check" size={32} color={colors.accent} />
                    <Text style={styles.cardTitle}>A lista üres</Text>
                    <Text style={styles.cardMeta}>Az állandó értesítés automatikusan eltűnt.</Text>
                  </View>
                )}

                {completedShoppingItems.length > 0 ? (
                  <>
                    <View style={styles.listSectionHeader}>
                      <Text style={styles.sectionDividerTitle}>Teljesítve ({completedShoppingItems.length})</Text>
                      <TouchableOpacity
                        accessibilityRole="button"
                        hitSlop={8}
                        style={styles.listHeaderAction}
                        onPress={() => requestDeleteConfirmation(
                          'Teljesített tételek törlése',
                          `Biztosan törlöd mind a(z) ${completedShoppingItems.length} teljesített listaelemet? A listás árak kikerülnek, a fizikai készlet és a kapcsolt nyugták megmaradnak.`,
                          clearCompletedShoppingItems
                        )}
                      >
                        <Text style={styles.deleteText}>Törlés</Text>
                      </TouchableOpacity>
                    </View>
                    {completedShoppingItems.map((item) => renderShoppingItemCard(item, true))}
                  </>
                ) : null}
              </ScrollView>
            </SafeAreaView>
            );
          }}
        </Tab.Screen>
        <Tab.Screen name="Költések">
          {() => {
            if (activeTab !== 'Költések') return null;
            return (
            <SafeAreaView style={styles.container}>
              <ScrollView contentContainerStyle={styles.scroll}>
                {renderScreenHeader(
                  'receipt-text-outline',
                  'Költések',
                  'Nyugták, vásárlások és havi pénzügyi összkép'
                )}
                <View style={styles.financeOverview}>
                  <View style={styles.financeMetric}>
                    <Text style={styles.cardMeta}>Vásárlások és költések</Text>
                    <Text style={styles.financeMetricValue}>
                      {formatAmount(currentMonthExpenseTotal + currentMonthShoppingTotal)}
                    </Text>
                    <Text style={styles.helper}>Listáról: {formatAmount(currentMonthShoppingTotal)}</Text>
                  </View>
                  <View style={styles.financeMetric}>
                    <Text style={styles.cardMeta}>Rendezett kötelezettségek</Text>
                    <Text style={styles.financeMetricValue}>{formatAmount(currentMonthBillSummary.paid)}</Text>
                  </View>
                  <View style={styles.financeMetric}>
                    <Text style={styles.cardMeta}>Még fizetendő</Text>
                    <Text style={styles.financeMetricValue}>{formatAmount(currentMonthBillSummary.remaining)}</Text>
                  </View>
                  <View style={styles.financeTotal}>
                    <Text style={styles.cardMeta}>Követett havi összesen</Text>
                    <Text style={styles.dashboardAmount}>
                      {formatAmount(
                        currentMonthExpenseTotal +
                        currentMonthShoppingTotal +
                        currentMonthBillSummary.paid +
                        currentMonthBillSummary.remaining
                      )}
                    </Text>
                    <Text style={styles.helper}>
                      Tervezett kötelezettségek: {formatAmount(currentMonthBillSummary.planned)}. A bevásárlási gyűjtőhöz
                      kapcsolt nyugta felülírja a lista becsült árait, ezért nem számít kétszer.
                    </Text>
                  </View>
                </View>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Új költés kézi rögzítése"
                    style={[styles.chip, styles.chipPrimary]}
                    onPress={() => {
                      resetExpenseForm();
                      setShowExpenseModal(true);
                    }}
                  >
                    <MaterialCommunityIcons name="plus" size={18} color="#05201c" />
                    <Text style={styles.chipTextStrong}>Kézi rögzítés</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Blokk kódjának beolvasása"
                    style={styles.chip}
                    onPress={openReceiptScanner}
                  >
                    <MaterialCommunityIcons name="barcode-scan" size={18} color={colors.subtle} />
                    <Text style={styles.chipText}>Kód beolvasása</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Nyugta felismert szövegének beillesztése"
                    style={styles.chip}
                    onPress={() => {
                      setReceiptTextError(null);
                      setShowReceiptTextModal(true);
                    }}
                  >
                    <MaterialCommunityIcons name="text-recognition" size={18} color={colors.subtle} />
                    <Text style={styles.chipText}>Nyugtaszöveg beillesztése</Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={styles.searchInput}
                  value={expenseSearch}
                  onChangeText={setExpenseSearch}
                  placeholder="Keresés üzlet vagy megjegyzés szerint"
                  placeholderTextColor={colors.muted}
                />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {(['mind', 'élelmiszer', 'háztartás', 'közlekedés', 'egészség', 'szórakozás', 'egyéb'] as const).map((category) => (
                    <TouchableOpacity
                      key={category}
                      style={[styles.chipSmall, expenseCategoryFilter === category && styles.chipSmallActive]}
                      onPress={() => setExpenseCategoryFilter(category)}
                    >
                      <Text style={expenseCategoryFilter === category ? styles.chipSmallTextActive : styles.chipSmallText}>{category}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                {expenses.length > 0 ? (
                  <View style={styles.sectionTitleRow}>
                    <Text style={styles.sectionTitle}>Rögzített költések</Text>
                    <View style={styles.sectionCountBadge}>
                      <Text style={styles.sectionCountText}>{filteredExpenses.length}</Text>
                    </View>
                  </View>
                ) : null}
                {expenses.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.cardTitle}>Még nincs rögzített költésed.</Text>
                    <Text style={styles.cardMeta}>Add hozzá kézzel, kódból vagy a telefon által felismert nyugtaszövegből.</Text>
                  </View>
                ) : filteredExpenses.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.cardTitle}>Nincs találat.</Text>
                    <Text style={styles.cardMeta}>Próbálj más keresést vagy kategóriát.</Text>
                  </View>
                ) : filteredExpenses.map(renderExpenseCard)}
              </ScrollView>
            </SafeAreaView>
            );
          }}
        </Tab.Screen>
        <Tab.Screen name="Statisztika">
          {() => {
            // Év szerinti csoportosítás (fizetett + tervezett)
            const yearlyData = useMemo(() => {
              const currentYear = today.getFullYear();
              let earliestStatisticsYear = currentYear - 2;
              const includeHistoricalYear = (value: unknown) => {
                const year = typeof value === 'number' ? value : Number(value);
                if (!Number.isInteger(year) || year < currentYear - 25 || year > currentYear) return;
                earliestStatisticsYear = Math.min(earliestStatisticsYear, year);
              };

              expenses.forEach((expense) => includeHistoricalYear(expense.purchasedAt.slice(0, 4)));
              shoppingItems.forEach((item) => {
                if (item.purchasedOn) includeHistoricalYear(item.purchasedOn.slice(0, 4));
              });
              tasks.forEach((task) => {
                includeHistoricalYear(task.dueYear);
                [
                  task.paidByMonth,
                  task.paidByOccurrence,
                  task.paidAmounts,
                  task.paidAtByOccurrence,
                ].forEach((record) => {
                  Object.keys(record ?? {}).forEach((key) => includeHistoricalYear(key.slice(0, 4)));
                });
              });

              const statisticsYears = Array.from(
                { length: currentYear - earliestStatisticsYear + 1 },
                (_, index) => earliestStatisticsYear + index
              );
              const years: Record<number, {
                paidTotal: number;
                plannedTotal: number;
                paidMonths: number[];
                plannedMonths: number[];
                paidQuarters: number[];
                plannedQuarters: number[];
                paidHalves: number[];
                plannedHalves: number[];
                recordedExpenseTotal: number;
                shoppingTotal: number;
              }> = {};

              statisticsYears.forEach((year) => {
                years[year] = {
                  paidTotal: 0,
                  plannedTotal: 0,
                  paidMonths: Array(12).fill(0),
                  plannedMonths: Array(12).fill(0),
                  paidQuarters: [0, 0, 0, 0],
                  plannedQuarters: [0, 0, 0, 0],
                  paidHalves: [0, 0],
                  plannedHalves: [0, 0],
                  recordedExpenseTotal: 0,
                  shoppingTotal: 0,
                };
              });

              const addAmounts = (year: number, month: number, paidAmount: number, plannedAmount: number) => {
                if (!(year in years)) return;
                const quarter = Math.floor(month / 3); // month 0-indexed
                const half = month <= 5 ? 0 : 1;
                years[year].paidTotal += paidAmount;
                years[year].plannedTotal += plannedAmount;
                years[year].paidMonths[month] += paidAmount;
                years[year].plannedMonths[month] += plannedAmount;
                years[year].paidQuarters[quarter] += paidAmount;
                years[year].plannedQuarters[quarter] += plannedAmount;
                years[year].paidHalves[half] += paidAmount;
                years[year].plannedHalves[half] += plannedAmount;
              };

              for (const year of statisticsYears) {
                for (let month = 0; month < 12; month++) {
                  // Napi/heti ismétlődések előfordulásai
                  const recurringTaskOccurrences: Task[] = [];
                  tasks.forEach((t) => {
                    // Emlékeztető típusokat kihagyunk a statisztikából
                    if (t.itemType === 'reminder') return;
                    if (
                      (t.recurrence !== 'napi' && t.recurrence !== 'heti') ||
                      !t.dueDay ||
                      t.dueYear === undefined
                    ) return;

                    getTaskOccurrenceDatesInMonth(t, year, month).forEach((occurrenceDate) => {
                      const occurrenceDay = occurrenceDate.getDate();
                      const occurrenceKey = toLocalDateKey(year, month, occurrenceDay);
                      if (isOccurrenceDeleted(t, occurrenceKey)) return;
                      recurringTaskOccurrences.push({
                        ...t,
                        dueDay: occurrenceDay,
                        paid: isOccurrencePaid(t, occurrenceKey, year, month),
                        id: `${t.id}-${occurrenceKey}`,
                        parentTaskId: t.id,
                      });
                    });
                  });

                  const taskMonthIdx = year * 12 + month;
                  const horizonIdx = (currentYear + 1) * 12 + 11; // következő év vége

                  const baseItems = tasks.filter((t) => {
                    if (t.parentTaskId && !validTaskIds.has(t.parentTaskId)) return false;
                    const taskYear = getTaskYear(t, today);
                    const startIdx = (t.dueYear ?? taskYear) * 12 + t.dueMonth;

                    if (t.recurrence === 'napi' || t.recurrence === 'heti') return false;

                    if (t.recurrence === 'havi') {
                      const endIdx =
                        t.endDueMonth !== undefined
                          ? (t.endDueYear ?? (t.dueYear ?? taskYear)) * 12 + t.endDueMonth
                          : horizonIdx;
                      return taskMonthIdx >= startIdx && taskMonthIdx <= endIdx;
                    }

                    if (t.recurrence && ['negyedéves', 'féléves', 'éves'].includes(t.recurrence)) {
                      const increment = t.recurrence === 'negyedéves' ? 3 : t.recurrence === 'féléves' ? 6 : 12;
                      for (let idx = startIdx; idx <= horizonIdx; idx += increment) {
                        const dueY = Math.floor(idx / 12);
                        const dueM = idx % 12;
                        const nextDueIdx = idx + increment;
                        if (taskMonthIdx >= idx && taskMonthIdx < nextDueIdx) {
                          const key = getTaskOccurrenceKey(t, dueY, dueM);
                          const isPaid = isOccurrencePaid(t, key, dueY, dueM);
                          if (isPaid) return taskMonthIdx === idx;
                          return true;
                        }
                      }
                      return false;
                    }

                    if (t.dueMonth === month && taskYear === year) return true;
                    if (t.endDueMonth !== undefined) {
                      const startYear = t.dueYear || taskYear;
                      const endYear = t.endDueYear || startYear;
                      const inRange =
                        (startYear < year || (startYear === year && t.dueMonth <= month)) &&
                        (endYear > year || (endYear === year && t.endDueMonth >= month));
                      return inRange;
                    }
                    return false;
                  });

                  const items = baseItems
                    .filter((t) => !isOccurrenceDeleted(t, getTaskOccurrenceKey(t, year, month)))
                    .map((t) => {
                      const occurrenceKey = getTaskOccurrenceKey(t, year, month);
                      return ({ ...t, paid: isOccurrencePaid(t, occurrenceKey, year, month) } as Task);
                    })
                    .concat(recurringTaskOccurrences);

                  items.forEach((item) => {
                    // Emlékeztető típusokat kihagyjuk a statisztikából
                    if (item.itemType === 'reminder') return;

                    const plannedAmount = item.monthlyAmount || item.amount || 0;
                    const occurrenceKey =
                      item.id.includes('-') && item.parentTaskId
                        ? `${year}-${String(month + 1).padStart(2, '0')}-${String(item.dueDay).padStart(2, '0')}`
                        : getTaskOccurrenceKey(item, year, month);

                    const originalTask = item.parentTaskId
                      ? taskById.get(item.parentTaskId)
                      : undefined;

                    const paidAmount =
                      originalTask?.paidAmounts?.[occurrenceKey]
                      ?? getOccurrencePaidAmount(item, occurrenceKey, year, month)
                      ?? (item.paid ? plannedAmount : 0);

                    const occurrenceDate = new Date(year, month, item.dueDay ?? 1);
                    const sourceTask = originalTask ?? item;
                    const allocation = buildFinancialAllocationForOccurrence(
                      sourceTask,
                      occurrenceDate,
                      plannedAmount,
                      paidAmount,
                      statisticsBasis,
                      occurrenceKey
                    );

                    if (!allocation) return;

                    Object.entries(allocation.planned).forEach(([monthKey, value]) => {
                      const parsed = parseYearMonthKey(monthKey);
                      if (!parsed) return;
                      addAmounts(parsed.year, parsed.month, 0, value);
                    });

                    Object.entries(allocation.paid).forEach(([monthKey, value]) => {
                      const parsed = parseYearMonthKey(monthKey);
                      if (!parsed) return;
                      addAmounts(parsed.year, parsed.month, value, 0);
                    });
                  });
                }
              }

              expenses.forEach((expense) => {
                const purchasedAt = parseIsoDateStrict(expense.purchasedAt);
                if (!purchasedAt || !(purchasedAt.getFullYear() in years)) return;
                addAmounts(purchasedAt.getFullYear(), purchasedAt.getMonth(), expense.amount, 0);
                years[purchasedAt.getFullYear()].recordedExpenseTotal += expense.amount;
              });

              shoppingItems.forEach((item) => {
                if (!item.completed || item.amount === undefined || !item.purchasedOn) return;
                if (item.purchaseGroupId && linkedExpenseByShoppingPurchaseGroupId.has(item.purchaseGroupId)) return;
                const purchasedOn = parseIsoDateStrict(item.purchasedOn);
                if (!purchasedOn || !(purchasedOn.getFullYear() in years)) return;
                addAmounts(purchasedOn.getFullYear(), purchasedOn.getMonth(), item.amount, 0);
                years[purchasedOn.getFullYear()].shoppingTotal += item.amount;
              });

              return Object.entries(years)
                .sort((a, b) => Number(b[0]) - Number(a[0]))
                .map(([year, data]) => ({
                  year: Number(year),
                  paidTotal: data.paidTotal,
                  plannedTotal: data.plannedTotal,
                  paidMonths: data.paidMonths,
                  plannedMonths: data.plannedMonths,
                  paidQuarters: data.paidQuarters,
                  plannedQuarters: data.plannedQuarters,
                  paidHalves: data.paidHalves,
                  plannedHalves: data.plannedHalves,
                  recordedExpenseTotal: data.recordedExpenseTotal,
                  shoppingTotal: data.shoppingTotal,
                }));
            }, [
              tasks,
              expenses,
              linkedExpenseByShoppingPurchaseGroupId,
              shoppingItems,
              statisticsBasis,
              taskById,
              today,
              validTaskIds,
            ]);

            if (activeTab !== 'Statisztika') return null;

            const StatisticsComparisonSection = ({
              title,
              paidData,
              plannedData,
            }: {
              title: string;
              paidData: Array<{ label: string; amount: number }>;
              plannedData: Array<{ label: string; amount: number }>;
            }) => {
              const visibleData = paidData
                .map((paidItem, index) => ({
                  label: paidItem.label,
                  paidAmount: Number.isFinite(paidItem.amount) ? paidItem.amount : 0,
                  plannedAmount: Number.isFinite(plannedData[index]?.amount) ? plannedData[index].amount : 0,
                }))
                .filter((item) => item.paidAmount > 0 || item.plannedAmount > 0);
              if (visibleData.length === 0) return null;
              const maxAmount = Math.max(
                ...visibleData.flatMap((item) => [item.paidAmount, item.plannedAmount]),
                1
              );

              return (
                <View style={styles.statisticsSection}>
                  <View style={styles.statisticsSectionHeader}>
                    <Text style={styles.statisticsTitle}>{title}</Text>
                    <View style={styles.statisticsLegend}>
                      <View style={styles.statisticsLegendItem}>
                        <View style={[styles.statisticsLegendDot, styles.statisticsLegendDotPaid]} />
                        <Text style={styles.statisticsLegendText}>Tény</Text>
                      </View>
                      <View style={styles.statisticsLegendItem}>
                        <View style={[styles.statisticsLegendDot, styles.statisticsLegendDotPlanned]} />
                        <Text style={styles.statisticsLegendText}>Terv</Text>
                      </View>
                    </View>
                  </View>
                  {visibleData.map((item) => (
                    <View key={item.label} style={styles.statisticsItem}>
                      <Text style={styles.statisticsPeriodLabel}>{item.label}</Text>
                      <View style={styles.statisticsSeriesHeader}>
                        <Text style={styles.statisticsSeriesLabel}>Tény</Text>
                        <Text style={styles.statisticsItemAmount}>{formatAmount(item.paidAmount)}</Text>
                      </View>
                      <View style={styles.statisticsBarContainer}>
                        <LinearGradient
                          colors={['#2dd4bf', colors.accent]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={[
                            styles.statisticsBar,
                            { width: `${(item.paidAmount / maxAmount) * 100}%` },
                          ]}
                        />
                      </View>
                      <View style={styles.statisticsSeriesHeader}>
                        <Text style={styles.statisticsSeriesLabel}>Terv</Text>
                        <Text style={[styles.statisticsItemAmount, styles.statisticsPlannedAmount]}>
                          {formatAmount(item.plannedAmount)}
                        </Text>
                      </View>
                      <View style={styles.statisticsBarContainer}>
                        <LinearGradient
                          colors={['#38bdf8', colors.accent2]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={[
                            styles.statisticsBar,
                            { width: `${(item.plannedAmount / maxAmount) * 100}%` },
                          ]}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              );
            };

            return (
              <SafeAreaView style={styles.container}>
                <ScrollView contentContainerStyle={styles.scroll}>
                  {renderScreenHeader(
                    'chart-box-outline',
                    'Statisztika',
                    'Kiadások és kötelezettségek időszakokra bontva'
                  )}
                  <View style={styles.card}>
                    <Text style={styles.label}>Statisztikai nézet</Text>
                    <View style={styles.chipRow}>
                      <TouchableOpacity
                        accessibilityRole="radio"
                        accessibilityState={{ checked: statisticsBasis === 'dueDate' }}
                        style={[styles.chipSmall, statisticsBasis === 'dueDate' && styles.chipSmallActive]}
                        onPress={() => setStatisticsBasis('dueDate')}
                      >
                        <Text style={[styles.chipSmallText, statisticsBasis === 'dueDate' && styles.chipSmallTextActive]}>
                          Fizetés szerint
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        accessibilityRole="radio"
                        accessibilityState={{ checked: statisticsBasis === 'coveragePeriod' }}
                        style={[styles.chipSmall, statisticsBasis === 'coveragePeriod' && styles.chipSmallActive]}
                        onPress={() => setStatisticsBasis('coveragePeriod')}
                      >
                        <Text style={[styles.chipSmallText, statisticsBasis === 'coveragePeriod' && styles.chipSmallTextActive]}>
                          Lefedett időszak szerint
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.cardMeta}>
                      {statisticsBasis === 'dueDate'
                        ? 'A kiadás abban a hónapban jelenik meg, amikor fizetni kell.'
                        : 'Az időszakot lefedő tételek a lefedett hónapokra oszlanak.'}
                    </Text>
                  </View>
                  {yearlyData.every(y => y.paidTotal === 0 && y.plannedTotal === 0) ? (
                    <View style={styles.emptyCard}>
                      <Text style={styles.cardTitle}>Nincs adat</Text>
                      <Text style={styles.cardMeta}>Rögzíts költést vagy rendezz egy teendőt a statisztika megjelenítéséhez.</Text>
                    </View>
                  ) : (
                    <>
                      {yearlyData
                        .filter((yearData) => yearData.paidTotal > 0 || yearData.plannedTotal > 0)
                        .map((yearData) => (
                        <View key={yearData.year} style={styles.yearSection}>
                          <Text style={styles.yearTitle}>{yearData.year}</Text>

                          {/* Éves összesen */}
                          <View style={styles.yearTotalCard}>
                            <Text style={styles.yearTotalLabel}>Tényleges kiadás összesen:</Text>
                            <Text style={styles.yearTotalValue}>{formatAmount(yearData.paidTotal)}</Text>
                            <Text style={styles.cardMeta}>
                              Ebből rögzített költés: {formatAmount(yearData.recordedExpenseTotal)} · bevásárlólista: {formatAmount(yearData.shoppingTotal)}
                            </Text>
                          </View>
                          <View style={[styles.yearTotalCard, styles.yearPlannedCard]}>
                            <Text style={styles.yearTotalLabel}>Tervezett összesen:</Text>
                            <Text style={[styles.yearTotalValue, styles.yearPlannedValue]}>
                              {formatAmount(yearData.plannedTotal)}
                            </Text>
                          </View>

                          <StatisticsComparisonSection
                            title="Havi összehasonlítás"
                            paidData={yearData.paidMonths.map((amount, idx) => ({
                              label: months[idx],
                              amount,
                            }))}
                            plannedData={yearData.plannedMonths.map((amount, idx) => ({
                              label: months[idx],
                              amount,
                            }))}
                          />

                          <StatisticsComparisonSection
                            title="Negyedéves összehasonlítás"
                            paidData={yearData.paidQuarters.map((amount, idx) => ({
                              label: `Q${idx + 1}`,
                              amount,
                            }))}
                            plannedData={yearData.plannedQuarters.map((amount, idx) => ({
                              label: `Q${idx + 1}`,
                              amount,
                            }))}
                          />

                          <StatisticsComparisonSection
                            title="Féléves összehasonlítás"
                            paidData={yearData.paidHalves.map((amount, idx) => ({
                              label: `H${idx + 1}`,
                              amount,
                            }))}
                            plannedData={yearData.plannedHalves.map((amount, idx) => ({
                              label: `H${idx + 1}`,
                              amount,
                            }))}
                          />
                        </View>
                      ))}
                    </>
                  )}
                </ScrollView>
              </SafeAreaView>
            );
          }}
        </Tab.Screen>
        <Tab.Screen name="Otthon">
          {() => activeTab !== 'Otthon' ? null :
            <HomeScreen key={homeTarget.revision} initial={homeTarget.route} ledger={ledger} today={homeToday}
              back={()=>navigationRef.canGoBack()?navigationRef.goBack():navigationRef.navigate('Teendők' as never)}
              openShopping={()=>navigationRef.navigate('Lista' as never)}
              notifications={homeNotifications} applyStock={applyStock} applyDeadline={applyDeadline}
              savePreferences={alerts=>{
                const current = ledgerRef.current;
                replaceLedger({...current, home:{...current.home, alerts}});
              }}
            />}
        </Tab.Screen>
        <Tab.Screen name="Beállítások">
          {() => {
            if (activeTab !== 'Beállítások') return null;
            return (
            <SafeAreaView style={styles.container}>
              <ScrollView contentContainerStyle={styles.scroll}>
                {renderScreenHeader(
                  'cog-outline',
                  'Beállítások',
                  'Megjelenés, értesítések és biztonsági mentés',
                  false
                )}

                <View style={styles.settingsCard}>
                  <View style={styles.settingsCardHeader}>
                    <View style={styles.settingsCardIcon}>
                      <MaterialCommunityIcons name="eye-outline" size={19} color={colors.accent2} />
                    </View>
                    <View style={styles.settingsCardCopy}>
                      <Text style={styles.cardTitle}>Rendezett tételek a naptárban</Text>
                      <Text style={styles.cardMeta}>
                        A Teendők aktív listájából rendezéskor mindig eltűnnek; itt csak a naptári előzmény láthatóságát állítod.
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.visibilityModeRow, { marginTop: 12 }]}>
                    {([
                      ['hideUntilNext', 'Elrejtés a következőig'],
                      ['dimInCalendar', 'Halványítás a naptárban'],
                      ['alwaysShow', 'Mindig látható'],
                    ] as Array<[VisibilityModeAfterPaid, string]>).map(([mode, label]) => (
                      <TouchableOpacity
                        key={mode}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: visibilityModeAfterPaid === mode }}
                        style={[
                          styles.visibilityOption,
                          visibilityModeAfterPaid === mode && styles.visibilityOptionActive,
                        ]}
                        onPress={() => setVisibilityModeAfterPaid(mode)}
                      >
                        <MaterialCommunityIcons
                          name={visibilityModeAfterPaid === mode ? 'radiobox-marked' : 'radiobox-blank'}
                          size={19}
                          color={visibilityModeAfterPaid === mode ? colors.accent : colors.subtle}
                        />
                        <Text style={[
                          styles.visibilityOptionText,
                          visibilityModeAfterPaid === mode && styles.visibilityOptionTextActive,
                        ]}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={styles.settingsCard}>
                  <View style={styles.settingsCardHeader}>
                    <View style={styles.settingsCardIcon}>
                      <MaterialCommunityIcons name="bell-outline" size={19} color={colors.accent2} />
                    </View>
                    <View style={styles.settingsCardCopy}>
                      <Text style={styles.cardTitle}>Értesítések</Text>
                      <Text style={styles.cardMeta}>Fizetések és bevásárlólista jelzése Androidon.</Text>
                    </View>
                  </View>
                  {Platform.OS === 'android' ? (
                    <>
                      <View style={styles.settingsToggleRow}>
                        <View style={styles.settingsToggleCopy}>
                          <Text style={styles.settingsRowTitle}>Rendezetlen fizetések összefoglalója</Text>
                          <Text style={styles.settingsRowMeta}>
                            Halk értesítés a főoldali aktív fizetések számával és összegével. Rendezéskor frissül, üres listánál eltűnik.
                          </Text>
                        </View>
                        <TouchableOpacity
                          accessibilityRole="switch"
                          accessibilityLabel="Rendezetlen fizetések értesítése"
                          accessibilityState={{ checked: paymentSummaryEnabled }}
                          style={[styles.notificationToggle, paymentSummaryEnabled && styles.notificationToggleActive]}
                          onPress={() => {
                            const enabled = !paymentSummaryEnabled;
                            setPaymentSummaryEnabled(enabled);
                            if (enabled) void requestPaymentSummaryAccess();
                          }}
                        >
                          <Text style={paymentSummaryEnabled ? styles.notificationToggleTextActive : styles.notificationToggleText}>
                            {paymentSummaryEnabled ? 'Bekapcsolva' : 'Kikapcsolva'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.helper}>
                        Az értesítés megérintésével a Teendők nyílik meg. Az összefoglaló apphasználatkor és visszatéréskor frissül; bezárt appnál az utolsó állapot látható. Az időzített esedékességi értesítések továbbra is működnek.
                      </Text>
                      {paymentSummaryEnabled && paymentSummaryAvailability !== 'ready' ? (
                        <>
                          <View style={styles.notificationWarning}>
                            <MaterialCommunityIcons name="alert-outline" size={18} color={colors.warning} />
                            <Text style={styles.notificationWarningText}>
                              {paymentSummaryAvailability === 'permissionDenied'
                                ? 'A fizetések jelzéséhez engedélyezd az Android-értesítéseket.'
                                : paymentSummaryAvailability === 'channelDisabled'
                                  ? 'A „Rendezetlen fizetések” csatorna ki van kapcsolva az Android beállításaiban.'
                                  : 'Az értesítések állapota még nem ellenőrizhető. Az engedélyezés gombbal újrapróbálhatod.'}
                            </Text>
                          </View>
                          <TouchableOpacity
                            accessibilityRole="button"
                            style={[styles.chip, styles.notificationSettingsButton]}
                            onPress={() => void requestPaymentSummaryAccess()}
                          >
                            <Text style={styles.chipText}>
                              {paymentSummaryAvailability === 'channelDisabled' ? 'Rendszerbeállítások megnyitása' : 'Értesítések engedélyezése / ellenőrzése'}
                            </Text>
                          </TouchableOpacity>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <Text style={styles.helper}>A fizetések állandó összefoglaló értesítése az Android-alkalmazásban érhető el.</Text>
                  )}
                  <View style={styles.settingsToggleRow}>
                    <View style={styles.settingsToggleCopy}>
                      <Text style={styles.settingsRowTitle}>Bevásárlólista értesítés</Text>
                      <Text style={styles.settingsRowMeta}>Addig látható, amíg van nyitott tétel.</Text>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="switch"
                      accessibilityState={{ checked: shoppingActive }}
                      style={[styles.notificationToggle, shoppingActive && styles.notificationToggleActive]}
                      onPress={toggleShoppingNotifications}
                    >
                      <Text style={shoppingActive ? styles.notificationToggleTextActive : styles.notificationToggleText}>
                        {shoppingActive ? 'Appban bekapcsolva' : 'Kikapcsolva'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.helper}>
                    A rendszer értesítési engedélye és a „Bevásárlólista” csatorna Android beállítása felülírhatja ezt.
                  </Text>
                  {shoppingActive &&
                  (shoppingNotificationAvailability === 'permissionDenied' || shoppingNotificationAvailability === 'channelDisabled') ? (
                    <>
                      <View style={styles.notificationWarning}>
                        <MaterialCommunityIcons name="alert-outline" size={18} color={colors.warning} />
                        <Text style={styles.notificationWarningText}>
                          {shoppingNotificationAvailability === 'permissionDenied'
                            ? 'Az Android értesítési engedélye jelenleg nincs megadva.'
                            : 'A Bevásárlólista értesítési csatorna ki van kapcsolva az Android beállításaiban.'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        accessibilityRole="button"
                        style={[styles.chip, styles.notificationSettingsButton]}
                        onPress={() => void Linking.openSettings().catch((err) =>
                          console.warn('Rendszerbeállítás megnyitási hiba', err)
                        )}
                      >
                        <MaterialCommunityIcons name="cog-outline" size={18} color={colors.subtle} />
                        <Text style={styles.chipText}>Rendszerbeállítások megnyitása</Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                </View>

                <View style={styles.settingsCard}>
                  <View style={styles.settingsCardHeader}>
                    <View style={styles.settingsCardIcon}>
                      <MaterialCommunityIcons name="database-outline" size={19} color={colors.accent2} />
                    </View>
                    <View style={styles.settingsCardCopy}>
                      <Text style={styles.cardTitle}>Adatok és biztonsági mentés</Text>
                      <Text style={styles.cardMeta}>Minden tétel, költés, beállítás és listaelem egy helyen.</Text>
                    </View>
                  </View>
                  <View style={styles.retentionInfoCard}>
                    <MaterialCommunityIcons name="shield-check-outline" size={20} color={colors.accent} />
                    <View style={styles.retentionInfoCopy}>
                      <Text style={styles.retentionInfoTitle}>Többéves helyi adatmegőrzés</Text>
                      <Text style={styles.retentionInfoText}>
                        Az adatok az alkalmazás frissítésekor megmaradnak. Az app eltávolítása, az Android „Adatok törlése” művelete vagy a telefon elvesztése viszont a helyi mentéseket is törölheti, ezért időnként külső JSON-mentés is szükséges.
                      </Text>
                    </View>
                  </View>
                  <View style={styles.backupStatusList}>
                    <View style={styles.backupStatusRow}>
                      <MaterialCommunityIcons
                        name={automaticBackupAvailable ? 'check-circle-outline' : 'clock-outline'}
                        size={17}
                        color={automaticBackupAvailable ? colors.accent : colors.warning}
                      />
                      <Text style={styles.backupStatusText}>
                        {lastAutomaticBackupAt
                          ? `Automatikus eszközmentés: ${new Date(lastAutomaticBackupAt).toLocaleString('hu-HU')}`
                          : 'Automatikus eszközmentés: az első biztonságos mentés előkészítés alatt'}
                      </Text>
                    </View>
                    <View style={styles.backupStatusRow}>
                      <MaterialCommunityIcons
                        name={lastExportAt ? 'cloud-check-outline' : 'cloud-alert-outline'}
                        size={17}
                        color={lastExportAt ? colors.accent2 : colors.warning}
                      />
                      <Text style={styles.backupStatusText}>
                        {lastExportAt
                          ? `Utolsó kézi export: ${new Date(lastExportAt).toLocaleString('hu-HU')}`
                          : 'Külső biztonsági mentés még nem készült'}
                      </Text>
                    </View>
                  </View>
                  {storageWriteErrors.length > 0 ? (
                    <View style={styles.notificationWarning}>
                      <MaterialCommunityIcons name="database-alert-outline" size={18} color={colors.warning} />
                      <Text style={styles.notificationWarningText}>
                        Mentési hiba érinti ezt: {storageWriteErrors.join(', ')}. Készíts kézi biztonsági mentést, mielőtt bezárod az appot.
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.settingsActions}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Biztonsági mentés készítése"
                      style={[styles.chip, styles.chipPrimary, styles.settingsAction]}
                      onPress={exportAppData}
                    >
                      <MaterialCommunityIcons name="backup-restore" size={18} color="#05201c" />
                      <Text style={styles.chipTextStrong}>Biztonsági mentés készítése</Text>
                    </TouchableOpacity>
                    {automaticBackupAvailable ? (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel="Automatikus eszközmentés visszaállítása"
                        style={[styles.chip, styles.settingsAction]}
                        onPress={restoreAutomaticDeviceBackup}
                      >
                        <MaterialCommunityIcons name="history" size={18} color={colors.subtle} />
                        <Text style={styles.chipText}>Automatikus eszközmentés visszaállítása</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Adatok visszaállítása fájlból"
                      style={[styles.chip, styles.settingsAction]}
                      onPress={importAppData}
                    >
                      <MaterialCommunityIcons name="file-restore-outline" size={18} color={colors.subtle} />
                      <Text style={styles.chipText}>Visszaállítás fájlból</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Biztonsági mentés JSON szövegének beillesztése"
                      style={[styles.chip, styles.settingsAction]}
                      onPress={() => setShowPasteImportModal(true)}
                    >
                      <MaterialCommunityIcons name="code-json" size={18} color={colors.subtle} />
                      <Text style={styles.chipText}>JSON beillesztés</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </ScrollView>
            </SafeAreaView>
            );
          }}
        </Tab.Screen>
      </Tab.Navigator>
      <Modal visible={deleteConfirmation !== null} transparent animationType="fade" onRequestClose={() => setDeleteConfirmation(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.confirmationCard}>
            <View style={[
              styles.confirmationIcon,
              deleteConfirmation?.tone === 'positive' && styles.confirmationIconPositive,
            ]}>
              <MaterialCommunityIcons
                name={deleteConfirmation?.tone === 'positive' ? 'cart-check' : 'trash-can-outline'}
                size={24}
                color={deleteConfirmation?.tone === 'positive' ? colors.accent : colors.danger}
              />
            </View>
            <Text style={styles.confirmationTitle}>{deleteConfirmation?.title}</Text>
            <Text style={styles.confirmationMessage}>{deleteConfirmation?.message}</Text>
            <View style={styles.confirmationActions}>
              <TouchableOpacity style={[styles.chip, styles.confirmationAction]} onPress={() => setDeleteConfirmation(null)}>
                <Text style={styles.chipText}>Mégse</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.chip,
                  styles.confirmationAction,
                  deleteConfirmation?.tone === 'positive' ? styles.chipPrimary : styles.confirmationDelete,
                ]}
                onPress={() => {
                  const action = deleteConfirmation?.onConfirm;
                  setDeleteConfirmation(null);
                  action?.();
                }}
              >
                <Text style={deleteConfirmation?.tone === 'positive' ? styles.chipTextStrong : styles.confirmationDeleteText}>
                  {deleteConfirmation?.confirmLabel ?? 'Törlés'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={showReceiptScanner} animationType="slide" onRequestClose={() => setShowReceiptScanner(false)}>
        <View style={styles.scannerContainer}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr', 'ean13', 'ean8', 'code128'] }}
            onBarcodeScanned={showReceiptScanner ? handleReceiptCode : undefined}
          />
          <View style={styles.scannerOverlay}>
            <Text style={styles.scannerTitle}>Irányítsd a kamerát a blokk QR-kódjára</Text>
            <Text style={styles.scannerHint}>A hagyományos vonalkód nem mindig tartalmaz összeget.</Text>
            <TouchableOpacity style={[styles.chip, styles.chipPrimary]} onPress={() => setShowReceiptScanner(false)}>
              <Text style={styles.chipTextStrong}>Mégse</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal
        visible={showReceiptTextModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowReceiptTextModal(false)}
      >
        <View style={styles.modalOverlay}>
          <SafeAreaView style={styles.modalContent}>
            <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Nyugtaszöveg felismerése</Text>
                <TouchableOpacity onPress={() => setShowReceiptTextModal(false)} style={styles.closeButton}>
                  <Text style={styles.closeText}>Bezár</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.helper}>
                Nyisd meg a fotót a Google Fotókban vagy a Lensben, válaszd a „Szöveg másolása” lehetőséget,
                majd illeszd be ide. Az app az ÖSSZESEN sort, az üzletet és a dátumot keresi.
              </Text>
              <TextInput
                style={[styles.input, styles.receiptTextInput]}
                value={receiptTextInput}
                onChangeText={(value) => {
                  setReceiptTextInput(value);
                  setReceiptTextError(null);
                }}
                placeholder="PENNY-MARKET KFT ... ÖSSZESEN: 13 469 Ft ... 2026.07.27."
                placeholderTextColor={colors.muted}
                multiline
                textAlignVertical="top"
              />
              {receiptTextError ? <Text style={styles.errorText}>{receiptTextError}</Text> : null}
              <TouchableOpacity
                accessibilityRole="button"
                style={[styles.chip, styles.chipPrimary, !receiptTextInput.trim() && styles.buttonDisabled]}
                disabled={!receiptTextInput.trim()}
                onPress={handleReceiptText}
              >
                <Text style={styles.chipTextStrong}>Adatok felismerése</Text>
              </TouchableOpacity>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal visible={showExpenseModal} transparent animationType="slide" onRequestClose={() => setShowExpenseModal(false)}>
        <View style={styles.modalOverlay}>
          <SafeAreaView style={styles.modalContent}>
            <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{editingExpenseId ? 'Költés szerkesztése' : 'Költés rögzítése'}</Text>
                <TouchableOpacity onPress={() => setShowExpenseModal(false)} style={styles.closeButton}>
                  <Text style={styles.closeText}>Bezár</Text>
                </TouchableOpacity>
              </View>
              {expenseSource === 'qr' ? <Text style={styles.helper}>Kódból előkészítve – mentés előtt ellenőrizd az adatokat.</Text> : null}
              {expenseSource === 'ocr' ? <Text style={styles.helper}>Nyugtaszövegből előkészítve – mentés előtt ellenőrizd az adatokat.</Text> : null}
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Üzlet vagy szolgáltató</Text>
                <TextInput
                  style={styles.input}
                  value={expenseMerchant}
                  onChangeText={setExpenseMerchant}
                  placeholder="Például PENNY vagy biztosító"
                  placeholderTextColor={colors.muted}
                />
              </View>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Végösszeg</Text>
                <TextInput
                  style={styles.input}
                  value={expenseAmount}
                  onChangeText={setExpenseAmount}
                  placeholder="Összeg forintban"
                  placeholderTextColor={colors.muted}
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Vásárlás dátuma</Text>
                <TextInput
                  style={styles.input}
                  value={expenseDate}
                  onChangeText={(value) => setExpenseDate(formatDateInput(value))}
                  placeholder="ÉÉÉÉ-HH-NN, üresen ma"
                  placeholderTextColor={colors.muted}
                  keyboardType="numeric"
                />
              </View>
              <Text style={styles.label}>Kapcsolt bevásárlás (opcionális)</Text>
              <Text style={styles.helper}>
                Ha ez egy listás vásárlás nyugtája, kapcsold össze vele. Így a nyugta végösszege számít,
                a lista becsült árai pedig nem adódnak hozzá még egyszer.
              </Text>
              <View style={styles.chipRowWrap}>
                <TouchableOpacity
                  accessibilityRole="radio"
                  accessibilityState={{ checked: expenseShoppingPurchaseGroupId === undefined }}
                  style={[styles.chipSmall, expenseShoppingPurchaseGroupId === undefined && styles.chipSmallActive]}
                  onPress={() => {
                    setExpenseShoppingPurchaseGroupId(undefined);
                    setExpenseError(null);
                  }}
                >
                  <Text style={expenseShoppingPurchaseGroupId === undefined ? styles.chipSmallTextActive : styles.chipSmallText}>
                    Nincs összekapcsolás
                  </Text>
                </TouchableOpacity>
                {linkableShoppingPurchaseGroups.map((group) => (
                  <TouchableOpacity
                    key={group.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: expenseShoppingPurchaseGroupId === group.id }}
                    style={[styles.chipSmall, expenseShoppingPurchaseGroupId === group.id && styles.chipSmallActive]}
                    onPress={() => {
                      setExpenseShoppingPurchaseGroupId(group.id);
                      setExpenseDate(group.purchasedOn);
                      setExpenseError(null);
                    }}
                  >
                    <Text style={expenseShoppingPurchaseGroupId === group.id ? styles.chipSmallTextActive : styles.chipSmallText}>
                      {group.purchasedOn} · {group.items.length} tétel · {
                        group.totalAmount !== undefined && group.items.some((item) => item.amount === undefined)
                          ? `ismert részösszeg: ${formatAmount(group.totalAmount)}`
                          : formatAmount(group.totalAmount)
                      }
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.label}>Kategória</Text>
              <View style={styles.chipRow}>
                {(['élelmiszer', 'háztartás', 'közlekedés', 'egészség', 'szórakozás', 'egyéb'] as Expense['category'][]).map((category) => (
                  <TouchableOpacity
                    key={category}
                    style={[styles.chip, expenseCategory === category && styles.chipSelected]}
                    onPress={() => setExpenseCategory(category)}
                  >
                    <Text style={expenseCategory === category ? styles.chipTextStrong : styles.chipText}>{category}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Megjegyzés (opcionális)</Text>
                <TextInput
                  style={[styles.input, styles.noteInput]}
                  value={expenseNote}
                  onChangeText={setExpenseNote}
                  placeholder="Rövid kiegészítés a költéshez"
                  placeholderTextColor={colors.muted}
                  multiline
                />
              </View>
              {expenseError ? <Text style={styles.errorText}>{expenseError}</Text> : null}
              <TouchableOpacity style={[styles.chip, styles.chipPrimary]} onPress={saveExpense}>
                <Text style={styles.chipTextStrong}>{editingExpenseId ? 'Módosítások mentése' : 'Költés mentése'}</Text>
              </TouchableOpacity>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        visible={showAddModal}
        animationType="slide"
        transparent
        onRequestClose={closeAddModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editingTaskId ? 'Tétel szerkesztése' : 'Új tétel'}</Text>
              <TouchableOpacity onPress={closeAddModal} style={styles.closeButton}>
                <Text style={styles.closeText}>Bezár</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
              {editingTaskId && taskEditScheduleLocked ? (
                <Text style={styles.helper}>
                  A dátum, ismétlődés, tételtípus és időszak zárolt, mert ehhez a sorozathoz már tartozik rendezési előzmény vagy elszámolási időszak. A név, megjegyzés és a többi biztonságos beállítás módosítható; az összeg változtatása a teljes sorozat tervösszegét írja át, a már rendezett tényleges összegeket az app külön megőrzi.
                </Text>
              ) : null}
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Megnevezés</Text>
                <TextInput
                  placeholder="Például kötelező biztosítás"
                  placeholderTextColor={colors.muted}
                  value={title}
                  onChangeText={setTitle}
                  style={styles.input}
                />
              </View>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Megjegyzés (opcionális)</Text>
                <TextInput
                  placeholder="Például Opel és Merci"
                  placeholderTextColor={colors.muted}
                  value={note}
                  onChangeText={setNote}
                  style={[styles.input, styles.noteInput]}
                  multiline
                />
              </View>
              <View style={styles.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Tétel típusa</Text>
                  <View style={styles.chipRow}>
                    <TouchableOpacity
                      disabled={taskEditScheduleLocked}
                      style={[
                        styles.chipSmall,
                        selectedItemType === 'payment' && styles.chipSmallActive,
                        taskEditScheduleLocked && styles.buttonDisabled,
                      ]}
                      onPress={() => setSelectedItemType('payment')}
                    >
                      <Text
                        style={[
                          styles.chipSmallText,
                          selectedItemType === 'payment' && styles.chipSmallTextActive,
                        ]}
                      >
                        Kiadás
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={taskEditScheduleLocked}
                      style={[
                        styles.chipSmall,
                        selectedItemType === 'reminder' && styles.chipSmallActive,
                        taskEditScheduleLocked && styles.buttonDisabled,
                      ]}
                      onPress={() => {
                        setSelectedItemType('reminder');
                        setMarkAsPaidOnCreate(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.chipSmallText,
                          selectedItemType === 'reminder' && styles.chipSmallTextActive,
                        ]}
                      >
                        Emlékeztető
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              {selectedItemType === 'payment' && (
                <View style={styles.formRow}>
                  <TextInput
                    placeholder="Összeg (Ft)"
                    placeholderTextColor={colors.muted}
                    keyboardType="numeric"
                    value={amount}
                    onChangeText={setAmount}
                    style={styles.input}
                  />
                </View>
              )}
              {selectedItemType === 'payment' && !editingTaskId && (
                <TouchableOpacity
                  style={styles.checkRow}
                  onPress={() => setMarkAsPaidOnCreate((prev) => !prev)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.checkbox, markAsPaidOnCreate && styles.checkboxOn]}>
                    {markAsPaidOnCreate && <View style={styles.checkboxDot} />}
                  </View>
                  <Text style={styles.checkLabel}>Felvétel fizetettként</Text>
                </TouchableOpacity>
              )}
              {selectedItemType === 'payment' && (
                <TouchableOpacity
                  disabled={taskEditScheduleLocked}
                  style={[styles.checkRow, taskEditScheduleLocked && styles.buttonDisabled]}
                  onPress={() => setHasCoverage(!hasCoverage)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.checkbox, hasCoverage && styles.checkboxOn]}>
                    {hasCoverage && <View style={styles.checkboxDot} />}
                  </View>
                  <Text style={styles.checkLabel}>Ez a befizetés időszakot fed le</Text>
                </TouchableOpacity>
              )}
              {selectedItemType === 'payment' && hasCoverage && (
                <View>
                  <View style={styles.formRow}>
                    <TextInput
                      editable={!taskEditScheduleLocked}
                      placeholder="Időszak kezdete (YYYY-MM-DD)"
                      placeholderTextColor={colors.muted}
                      keyboardType="numbers-and-punctuation"
                      value={coverageStartDate}
                      onChangeText={(text) => setCoverageStartDate(formatDateInput(text))}
                      style={[styles.input, taskEditScheduleLocked && styles.buttonDisabled]}
                      autoCapitalize="none"
                    />
                    <TextInput
                      editable={!taskEditScheduleLocked}
                      placeholder="Időszak vége (YYYY-MM-DD)"
                      placeholderTextColor={colors.muted}
                      keyboardType="numbers-and-punctuation"
                      value={coverageEndDate}
                      onChangeText={(text) => setCoverageEndDate(formatDateInput(text))}
                      style={[styles.input, taskEditScheduleLocked && styles.buttonDisabled]}
                      autoCapitalize="none"
                    />
                  </View>
                  <View style={styles.formRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>Bontási mód</Text>
                      <View style={[styles.chipRow, styles.chipRowWrap]}>
                        {(['dueDateOnly', 'equalMonthlySplit', 'proratedByDays'] as const).map((mode) => (
                          <TouchableOpacity
                            key={mode}
                            disabled={taskEditScheduleLocked}
                            style={[
                              styles.chipSmall,
                              allocationMode === mode && styles.chipSmallActive,
                              taskEditScheduleLocked && styles.buttonDisabled,
                            ]}
                            onPress={() => setAllocationMode(mode)}
                          >
                            <Text style={[styles.chipSmallText, allocationMode === mode && styles.chipSmallTextActive]}>
                              {mode === 'dueDateOnly' && 'Fizetés hónapja'}
                              {mode === 'equalMonthlySplit' && 'Egyenlő bontás'}
                              {mode === 'proratedByDays' && 'Naparányos'}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>
                </View>
              )}
              <View style={styles.formRow}>
                <TextInput
                  editable={!taskEditScheduleLocked}
                  placeholder="Kezdő dátum"
                  placeholderTextColor={colors.muted}
                  keyboardType="numbers-and-punctuation"
                  value={startDate}
                  onChangeText={(text) => setStartDate(formatDateInput(text))}
                  style={[styles.input, taskEditScheduleLocked && styles.buttonDisabled]}
                  autoCapitalize="none"
                />
                <TextInput
                  editable={!taskEditScheduleLocked}
                  placeholder="Befejező dátum (opcionális)"
                  placeholderTextColor={colors.muted}
                  keyboardType="numbers-and-punctuation"
                  value={endDate}
                  onChangeText={(text) => setEndDate(formatDateInput(text))}
                  style={[styles.input, taskEditScheduleLocked && styles.buttonDisabled]}
                  autoCapitalize="none"
                />
              </View>
              <View style={styles.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Ismétlődés</Text>
                  <View style={[styles.chipRow, styles.chipRowWrap]}>
                    {(['napi', 'heti', 'havi', 'negyedéves', 'féléves', 'éves'] as const).map((r) => (
                      <TouchableOpacity
                        key={r}
                        disabled={taskEditScheduleLocked}
                        style={[
                          styles.chipSmall,
                          recurrence === r && styles.chipSmallActive,
                          taskEditScheduleLocked && styles.buttonDisabled,
                        ]}
                        onPress={() => setRecurrence(recurrence === r ? undefined : r)}
                      >
                        <Text style={[styles.chipSmallText, recurrence === r && styles.chipSmallTextActive]}>
                          {r.charAt(0).toUpperCase() + r.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              </View>
              {(paymentType === 'rezsi' ? 'havi' : recurrence) ? (
                <View style={styles.reappearancePanel}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Rendezés után mikor jelenjen meg újra?</Text>
                    <Text style={styles.helper}>
                      Az ismétlődés automatikusan létrehozza a következő alkalmat. Itt azt állítod be, mikortól kerüljön vissza az aktív teendők közé és mikor kapj róla első értesítést.
                    </Text>
                    <View style={[styles.chipRow, styles.chipRowWrap]}>
                      <TouchableOpacity
                        accessibilityRole="radio"
                        accessibilityState={{ checked: reappearanceMode === 'periodStart' }}
                        style={[styles.chipSmall, reappearanceMode === 'periodStart' && styles.chipSmallActive]}
                        onPress={() => setReappearanceMode('periodStart')}
                      >
                        <Text style={[styles.chipSmallText, reappearanceMode === 'periodStart' && styles.chipSmallTextActive]}>
                          Időszak elején
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        accessibilityRole="radio"
                        accessibilityState={{ checked: reappearanceMode === 'daysBeforeDue' }}
                        style={[styles.chipSmall, reappearanceMode === 'daysBeforeDue' && styles.chipSmallActive]}
                        onPress={() => setReappearanceMode('daysBeforeDue')}
                      >
                        <Text style={[styles.chipSmallText, reappearanceMode === 'daysBeforeDue' && styles.chipSmallTextActive]}>
                          Esedékesség előtt
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {reappearanceMode === 'daysBeforeDue' ? (
                      <View style={styles.reappearanceDaysRow}>
                        <TextInput
                          accessibilityLabel="Újramegjelenés napokkal az esedékesség előtt"
                          placeholder="7"
                          placeholderTextColor={colors.muted}
                          keyboardType="number-pad"
                          value={reappearanceDaysBefore}
                          onChangeText={(value) => setReappearanceDaysBefore(value.replace(/\D/g, '').slice(0, 4))}
                          style={[styles.input, styles.reappearanceDaysInput]}
                          maxLength={4}
                        />
                        <Text style={styles.reappearanceDaysLabel}>nappal az esedékesség előtt</Text>
                      </View>
                    ) : null}

                    {reappearanceMode === 'periodStart' &&
                    (paymentType === 'rezsi' ? 'havi' : recurrence) === 'éves' ? (
                      <>
                        <Text style={[styles.label, styles.reappearanceSubLabel]}>Éves tételnél ettől a hónaptól</Text>
                        <View style={[styles.chipRow, styles.chipRowWrap]}>
                          {months.map((monthName, monthIndex) => {
                            const selected = annualVisibleFromMonth === monthIndex;
                            const parsedDueMonth = parseMonthDay(startDate)?.dueMonth;
                            const disabled = parsedDueMonth !== undefined && monthIndex > parsedDueMonth;
                            return (
                              <TouchableOpacity
                                key={monthName}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: selected }}
                                disabled={disabled}
                                style={[styles.chipSmall, selected && styles.chipSmallActive, disabled && styles.buttonDisabled]}
                                onPress={() => setAnnualVisibleFromMonth(monthIndex)}
                              >
                                <Text style={[styles.chipSmallText, selected && styles.chipSmallTextActive]}>
                                  {monthName.slice(0, 3)}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                        <Text style={styles.helper}>
                          Január választásakor a rendezett éves tétel a következő év januárjától jelenik meg újra. Legkésőbb az esedékesség hónapját választhatod.
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.helper}>
                        {reappearanceMode === 'periodStart'
                          ? 'A következő napi alkalom aznap, a heti a hétfőn, a havi és hosszabb ciklus az esedékességi hónap első napján válik aktuálissá.'
                          : 'A 0 érték azt jelenti, hogy csak az esedékesség napján jelenik meg újra.'}
                      </Text>
                    )}
                  </View>
                </View>
              ) : null}
              {selectedItemType === 'payment' ? (
                <View style={styles.formRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Típus</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalChipRow}>
                      {(['rezsi', 'előfizetés', 'egyéb', 'nincs összeg'] as const).map((p) => {
                        const disabled = Boolean(
                          taskEditScheduleLocked && p === 'rezsi' && editingTask?.recurrence !== 'havi'
                        );
                        return (
                          <TouchableOpacity
                            key={p}
                            disabled={disabled}
                            style={[
                              styles.chipSmall,
                              paymentType === p && styles.chipSmallActive,
                              disabled && styles.buttonDisabled,
                            ]}
                            onPress={() => setPaymentType(paymentType === p ? undefined : p)}
                          >
                            <Text style={[styles.chipSmallText, paymentType === p && styles.chipSmallTextActive]}>
                              {p.charAt(0).toUpperCase() + p.slice(1)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                </View>
              ) : null}
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
              <View style={styles.modalActions}>
                <TouchableOpacity style={[styles.chip, styles.chipPrimary, styles.modalPrimary]} onPress={addTask}>
                  <Text style={styles.chipTextStrong}>{editingTaskId ? 'Módosítások mentése' : 'Hozzáadás'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.chip} onPress={closeAddModal}>
                  <Text style={styles.chipText}>Mégse</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={showPasteImportModal}
        animationType="slide"
        transparent
        onRequestClose={closePasteImportModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Import JSON beillesztéssel</Text>
              <TouchableOpacity onPress={closePasteImportModal} style={styles.closeButton}>
                <Text style={styles.closeText}>Bezár</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.helper}>Illeszd be az exportált JSON teljes tartalmát.</Text>
            <TextInput
              placeholder={'{ "version": 10, "settings": ..., "tasks": [...] }'}
              placeholderTextColor={colors.muted}
              value={pasteImportText}
              onChangeText={setPasteImportText}
              maxLength={MAX_IMPORT_TEXT_LENGTH}
              style={[styles.input, styles.pasteImportInput]}
              multiline
              textAlignVertical="top"
              autoCapitalize="none"
              autoCorrect={false}
            />
            {pasteImportError ? <Text style={styles.errorText}>{pasteImportError}</Text> : null}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.chip, styles.chipPrimary, styles.modalPrimary]}
                onPress={importAppDataFromPaste}
              >
                <Text style={styles.chipTextStrong}>Importálás</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.chip} onPress={closePasteImportModal}>
                <Text style={styles.chipText}>Mégse</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={showAmountModal}
        animationType="fade"
        transparent
        onRequestClose={() => {
          setShowAmountModal(false);
          setAmountInput('');
          setPendingPayment(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Összeg megadása</Text>
              <TouchableOpacity
                onPress={() => {
                  setShowAmountModal(false);
                  setAmountInput('');
                  setPendingPayment(null);
                }}
                style={styles.closeButton}
              >
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.helper}>Add meg a kifizetett összeget (opcionális):</Text>
            <TextInput
              ref={amountInputRef}
              placeholder="Kattints ide és írd be az összeget"
              placeholderTextColor="#666666"
              keyboardType="numeric"
              value={amountInput}
              onChangeText={setAmountInput}
              style={[styles.amountInput, amountInput === '' && styles.amountInputPlaceholder]}
              autoFocus
            />
            {pendingPaymentAmountInvalid ? (
              <Text style={styles.errorText}>Az összeg csak nulla vagy pozitív szám lehet.</Text>
            ) : null}
            <TouchableOpacity
              style={styles.amountClearButtonLarge}
              onPress={() => setAmountInput('')}
            >
              <Text style={styles.amountClearText}>Törlés</Text>
            </TouchableOpacity>
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[styles.chip, styles.chipSecondary]}
                onPress={() => {
                  if (pendingPayment) {
                    togglePaidForMonth(
                      pendingPayment.id,
                      pendingPayment.year,
                      pendingPayment.month,
                      undefined,
                      pendingPayment.occurrenceKey
                    );
                  }
                  setShowAmountModal(false);
                  setAmountInput('');
                  setPendingPayment(null);
                }}
              >
                <Text style={styles.chipText}>Összeg nélkül</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={pendingPaymentAmountInvalid}
                style={[styles.chip, styles.chipPrimary, pendingPaymentAmountInvalid && styles.buttonDisabled]}
                onPress={() => {
                  if (pendingPayment && !pendingPaymentAmountInvalid) {
                    togglePaidForMonth(
                      pendingPayment.id,
                      pendingPayment.year,
                      pendingPayment.month,
                      parsedPendingPaymentAmount,
                      pendingPayment.occurrenceKey
                    );
                  }
                  setShowAmountModal(false);
                  setAmountInput('');
                  setPendingPayment(null);
                }}
              >
                <Text style={styles.chipTextStrong}>OK</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={showDetailsModal}
        animationType="slide"
        transparent
        onRequestClose={closeDetailsModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.detailsModalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{selectedTask?.title || ''}</Text>
              <View style={styles.actionsRow}>
                {selectedTask ? (
                  <TouchableOpacity onPress={() => openTaskEditor(selectedTask)} style={styles.detailsButton}>
                    <Text style={styles.detailsButtonText}>Szerkesztés</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity onPress={closeDetailsModal} style={styles.closeButton}>
                  <Text style={styles.closeText}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
            <Text style={styles.detailsSubtitle}>Rögzített időszakok:</Text>
            <ScrollView contentContainerStyle={styles.detailsScroll}>
              {relatedTasks
                .sort((a, b) => {
                  const aYear = getTaskYear(a, today);
                  const bYear = getTaskYear(b, today);
                  if (aYear !== bYear) return bYear - aYear;
                  return b.dueMonth - a.dueMonth;
                })
                .map((task) => {
                  const taskYear = getTaskYear(task, today);
                  const endYear = task.endDueYear || taskYear;
                  const monthName = months[task.dueMonth];
                  const endMonthName = task.endDueMonth !== undefined ? months[task.endDueMonth] : monthName;
                  return (
                    <View key={task.id} style={styles.periodCard}>
                      <View style={styles.periodHeader}>
                        <Text style={styles.periodDate}>
                          {taskYear}. {monthName.toLowerCase()}{task.dueDay ? ` ${task.dueDay}.` : '.'} → {endYear}. {endMonthName.toLowerCase()}{task.endDueDay ? ` ${task.endDueDay}.` : '.'}
                        </Text>
                        <TouchableOpacity
                          style={styles.periodDelete}
                          onPress={() => {
                            Alert.alert(
                              'Törlés megerősítése',
                              'Biztosan szeretnéd törölni ezt az időszakot?',
                              [
                                { text: 'Mégse', onPress: () => {}, style: 'cancel' },
                                {
                                  text: 'Törlés',
                                  onPress: () => {
                                    removeTask(task.id);
                                    if (relatedTasks.length === 1) {
                                      closeDetailsModal();
                                    }
                                  },
                                  style: 'destructive'
                                },
                              ]
                            );
                          }}
                        >
                          <Text style={styles.periodDeleteIcon}>🗑️</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.periodAmount}>{formatAmount(task.amount)}</Text>
                      <Text style={styles.periodMeta}>
                        {task.recurrence === 'éves'
                          ? `Évente · ${formatAnnualVisibility(task)}`
                          : `(${formatAmount(task.amount)}/hó × 1 hó)`}
                      </Text>
                    </View>
                  );
                })}
            </ScrollView>
            {selectedTask?.itemType !== 'reminder' && selectedTask?.recurrence === 'havi' ? (
              <>
                <View style={styles.periodDivider} />
                <Text style={styles.detailsSubtitle}>Új időszak hozzáadása</Text>
                <View style={styles.formRow}>
                  <TextInput
                    placeholder="Kezdő dátum"
                    placeholderTextColor={colors.muted}
                    keyboardType="numbers-and-punctuation"
                    value={newPeriodStartDate}
                    onChangeText={(text) => setNewPeriodStartDate(formatDateInput(text))}
                    style={[styles.input, { flex: 1 }]}
                    autoCapitalize="none"
                  />
                  <TextInput
                    placeholder="Záró dátum"
                    placeholderTextColor={colors.muted}
                    keyboardType="numbers-and-punctuation"
                    value={newPeriodEndDate}
                    onChangeText={(text) => setNewPeriodEndDate(formatDateInput(text))}
                    style={[styles.input, { flex: 1 }]}
                    autoCapitalize="none"
                  />
                </View>
                <View style={styles.formRow}>
                  <TextInput
                    placeholder={`Összeg (opcionális)`}
                    placeholderTextColor={colors.muted}
                    keyboardType="numeric"
                    value={newPeriodAmount}
                    onChangeText={setNewPeriodAmount}
                    style={styles.input}
                  />
                </View>
                <TouchableOpacity
                  style={[styles.chip, styles.chipPrimary]}
                  onPress={addNewPeriod}
                >
                  <Text style={styles.chipTextStrong}>+ Időszak hozzáadása</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </NavigationContainer>
  );
}

function getBudapestToday() {
  const now = new Date();
  try {
    const parts = getBudapestDateFormatter().formatToParts(now);
    const year = Number(parts.find((p) => p.type === 'year')?.value);
    const month = Number(parts.find((p) => p.type === 'month')?.value) - 1;
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    if ([year, month, day].some((n) => Number.isNaN(n))) throw new Error('invalid date parts');
    return new Date(year, month, day);
  } catch {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
}

function toBudapestDateKeyFromInstant(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = getBudapestDateFormatter().formatToParts(date);
    const year = Number(parts.find((part) => part.type === 'year')?.value);
    const month = Number(parts.find((part) => part.type === 'month')?.value);
    const day = Number(parts.find((part) => part.type === 'day')?.value);
    if (![year, month, day].every(Number.isInteger)) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  } catch {
    return toLocalDateKey(date.getFullYear(), date.getMonth(), date.getDate());
  }
}

async function cancelTaskNotifications(notificationIds: string[], taskId?: string) {
  await Promise.all(notificationIds.map((id) =>
    Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)
  ));
  if (taskId) {
    const presented = await Notifications.getPresentedNotificationsAsync().catch(() => []);
    await Promise.all(presented
      .filter((notification) => notification.request.content.data?.taskId === taskId)
      .map((notification) =>
        Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => undefined)
      ));
  }
}

function invalidateTaskNotificationSync(taskId: string) {
  taskNotificationRevisions.set(taskId, (taskNotificationRevisions.get(taskId) ?? 0) + 1);
}

function replaceTaskNotifications(
  task: Task,
  previousNotificationIds: string[],
  applyNotificationIds: (notificationIds: string[]) => void
) {
  const revision = (taskNotificationRevisions.get(task.id) ?? 0) + 1;
  taskNotificationRevisions.set(task.id, revision);

  const queued = taskNotificationSyncQueue
    .catch(() => undefined)
    .then(async () => {
      if (taskNotificationRevisions.get(task.id) !== revision) return;
      await cancelTaskNotifications(previousNotificationIds, task.id);
      if (taskNotificationRevisions.get(task.id) !== revision) return;

      const notificationIds = await scheduleTaskNotifications(task);
      if (taskNotificationRevisions.get(task.id) !== revision) {
        await cancelTaskNotifications(notificationIds, task.id);
        return;
      }
      applyNotificationIds(notificationIds);
    });

  taskNotificationSyncQueue = queued.catch((error) => {
    console.warn('Tételértesítések frissítési hibája', error);
  });
  return queued;
}

async function syncShoppingNotification(items: ShoppingItem[], active: boolean) {
  if (Platform.OS !== 'android') return;
  try {
    const previousId = await AsyncStorage.getItem(SHOPPING_NOTIFICATION_ID_KEY);
    if (previousId) {
      await Notifications.dismissNotificationAsync(previousId).catch(() => undefined);
      await Notifications.cancelScheduledNotificationAsync(previousId).catch(() => undefined);
      await AsyncStorage.removeItem(SHOPPING_NOTIFICATION_ID_KEY);
    }
    const presented = await Notifications.getPresentedNotificationsAsync().catch(() => []);
    await Promise.all(presented
      .filter((notification) => notification.request.content.data?.kind === 'shopping-list')
      .map((notification) => Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => undefined)));

    const openItems = items.filter((item) => !item.completed);
    if (!active || openItems.length === 0) return;

    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;

    await Notifications.setNotificationChannelAsync('shopping-list', {
      name: 'Bevásárlólista',
      description: 'Az aktív bevásárlólista halk, állandó összefoglalója.',
      importance: Notifications.AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
      vibrationPattern: null,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });

    const preview = openItems.slice(0, 3).map((item) =>
      `${item.title}${item.quantity ? ` (${item.quantity})` : ''}`
    ).join(', ');
    const remaining = openItems.length - 3;
    const identifier = await Notifications.scheduleNotificationAsync({
      identifier: 'fizrutin-shopping-list',
      content: {
        title: `Bevásárlólista · ${openItems.length} tétel`,
        body: `${preview}${remaining > 0 ? ` és még ${remaining}` : ''}`,
        data: { targetTab: 'Lista', kind: 'shopping-list' },
        sticky: true,
        autoDismiss: false,
        sound: false,
        priority: Notifications.AndroidNotificationPriority.LOW,
      },
      trigger: { channelId: 'shopping-list' },
    });
    await AsyncStorage.setItem(SHOPPING_NOTIFICATION_ID_KEY, identifier);
  } catch (err) {
    console.warn('Bevásárlólista értesítési hiba', err);
  }
}

async function scheduleTaskNotifications(task: Task): Promise<string[]> {
  // A globális paid csak egyszeri tételeknél jelent végleges lezárást.
  // Ismétlődőknél a következő előfordulásokhoz továbbra is kell ütemezés.
  if (!task.recurrence && task.paid) return [];
  try {
    const permission = await Notifications.getPermissionsAsync();
    const finalPermission = permission.granted ? permission : await Notifications.requestPermissionsAsync();
    if (!finalPermission.granted) return [];
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('payments', {
        name: 'Tételek és emlékeztetők',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    const now = getBudapestToday();
    const year = task.dueYear ?? now.getFullYear();
    const day = resolveOccurrenceDay(task, year, task.dueMonth);
    let occurrence: Date | null = new Date(year, task.dueMonth, day, 9, 0, 0);
    const endDate = task.endDueMonth !== undefined
      ? new Date(
          task.endDueYear ?? year,
          task.endDueMonth,
          task.endDueDay ?? new Date(task.endDueYear ?? year, task.endDueMonth + 1, 0).getDate(),
          23,
          59,
          59
        )
      : null;
    const occurrences: Date[] = [];
    const maximumOccurrences = task.recurrence ? 12 : 1;
    let guard = 0;
    while (occurrence && occurrences.length < maximumOccurrences && guard < 5000) {
      if (endDate && occurrence.getTime() > endDate.getTime()) break;
      const occurrenceKey = toLocalDateKey(occurrence.getFullYear(), occurrence.getMonth(), occurrence.getDate());
      if (
        occurrence.getTime() >= now.getTime() &&
        !isOccurrenceDeleted(task, occurrenceKey) &&
        !isOccurrencePaid(task, occurrenceKey, occurrence.getFullYear(), occurrence.getMonth())
      ) {
        occurrences.push(occurrence);
      }
      occurrence = getNextOccurrenceDate(task, occurrence);
      guard += 1;
      if (!task.recurrence) break;
    }
    const dueNotifications = occurrences.flatMap((dueDate) => {
      const revealDate = getOccurrenceRevealDate(task, dueDate);
      revealDate.setHours(9, 0, 0, 0);
      const notificationDueDate = new Date(dueDate);
      notificationDueDate.setHours(9, 0, 0, 0);
      return [
        { date: notificationDueDate, title: 'Ma esedékes' },
        ...(revealDate.getTime() < notificationDueDate.getTime()
          ? [{ date: revealDate, title: 'Újra aktuális' }]
          : []),
      ];
    });

    const seenNotificationTimes = new Set<number>();
    const notificationDates = dueNotifications
      .filter((item) => item.date.getTime() > Date.now())
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .filter((item) => {
        const timestamp = item.date.getTime();
        if (seenNotificationTimes.has(timestamp)) return false;
        seenNotificationTimes.add(timestamp);
        return true;
      });

    const scheduleResults = await Promise.allSettled(notificationDates.map((item) =>
      Notifications.scheduleNotificationAsync({
        content: {
          title: item.title,
          body: `${task.title}${task.amount ? ` · ${formatAmount(task.amount)}` : ''}`,
          data: { taskId: task.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: item.date,
          channelId: Platform.OS === 'android' ? 'payments' : undefined,
        },
      })
    ));
    const rejectedCount = scheduleResults.filter((result) => result.status === 'rejected').length;
    if (rejectedCount > 0) {
      console.warn(`${rejectedCount} tételértesítést nem sikerült ütemezni.`);
    }
    return scheduleResults.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  } catch (err) {
    console.warn('Értesítés ütemezési hiba', err);
    return [];
  }
}

function parseReceiptCode(data: string): { amount?: number; merchant?: string; date?: string } {
  const result: { amount?: number; merchant?: string; date?: string } = {};
  const assign = (key: string, rawValue: unknown) => {
    const normalizedKey = key.toLowerCase().replace(/[_\s-]/g, '');
    const value = String(rawValue ?? '').trim();
    if (['amount', 'total', 'grossamount', 'grosstotal', 'bruttovegosszeg', 'vegosszeg'].includes(normalizedKey)) {
      const parsed = Number(value.replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
      const rounded = Math.round(parsed);
      if (Number.isFinite(parsed) && rounded >= 1) result.amount = rounded;
    }
    if (['merchant', 'seller', 'storename', 'shop', 'elado', 'uzlet'].includes(normalizedKey) && value) {
      result.merchant = value.slice(0, 120);
    }
    if (['date', 'purchasedate', 'issuedate', 'datum', 'kelte'].includes(normalizedKey)) {
      const candidate = value.slice(0, 10).replace(/[./]/g, '-');
      if (parseIsoDateStrict(candidate)) result.date = candidate;
    }
  };

  try {
    const parsed = JSON.parse(data);
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed as Record<string, unknown>).forEach(([key, value]) => assign(key, value));
      return result;
    }
  } catch {
    // Nem JSON; a további, névvel ellátott formátumokat próbáljuk.
  }

  try {
    const url = new URL(data);
    url.searchParams.forEach((value, key) => assign(key, value));
  } catch {
    data.split(/[;\n|&]/).forEach((part) => {
      const separator = part.includes('=') ? '=' : part.includes(':') ? ':' : null;
      if (!separator) return;
      const [key, ...rest] = part.split(separator);
      assign(key, rest.join(separator));
    });
  }
  return result;
}

function parseReceiptText(data: string): { amount?: number; merchant?: string; date?: string } {
  const lines = data
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const result: { amount?: number; merchant?: string; date?: string } = {};

  const extractAmounts = (line: string) => {
    const matches = Array.from(line.matchAll(/(?:^|[^\d])(\d{1,3}(?:[ .]\d{3})+|\d{1,8})(?:[,.](\d{2}))?\s*(?:Ft|HUF)?/gi));
    return matches
      .map((match) => {
        const integerPart = match[1].replace(/[ .]/g, '');
        const decimalPart = match[2] ? Number(match[2]) / 100 : 0;
        const parsed = Number(integerPart) + decimalPart;
        const rounded = Math.round(parsed);
        return Number.isFinite(parsed) && rounded >= 1 && parsed < 1_000_000_000
          ? rounded
          : undefined;
      })
      .filter((value): value is number => value !== undefined);
  };

  const totalLine = lines.find((line) => /(összesen|fizetendő|végösszeg|\btotal\b)/i.test(line));
  if (totalLine) {
    const values = extractAmounts(totalLine);
    if (values.length > 0) result.amount = values[values.length - 1];
  }

  if (result.amount === undefined) {
    // A „KÉSZPÉNZ” sor gyakran az átadott címletet, nem a végösszeget jelenti,
    // ezért azt nem használjuk automatikus tartalékként.
    const paymentLine = lines.find((line) => /(bankkártya|fizetve|terhelve)/i.test(line));
    if (paymentLine) {
      const values = extractAmounts(paymentLine);
      if (values.length > 0) result.amount = values[values.length - 1];
    }
  }

  const merchantLine = lines.find((line) =>
    /\b(kft|zrt|bt|market|penny|aldi|lidl|tesco|spar|auchan)\b/i.test(line)
  );
  if (merchantLine) result.merchant = merchantLine.slice(0, 120);

  for (const line of lines) {
    const dateMatch = line.match(/\b(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})\.?\b/);
    if (!dateMatch) continue;
    const candidate = `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`;
    if (parseIsoDateStrict(candidate)) {
      result.date = candidate;
      break;
    }
  }

  return result;
}

function formatExpenseSource(source: Expense['source']): string {
  if (source === 'qr') return 'kód';
  if (source === 'ocr') return 'nyugtaszöveg';
  return 'kézi';
}

function runReceiptParserSelfTests(): Array<{ id: string; pass: boolean; details?: string }> {
  const pennyReceipt = parseReceiptText([
    'PENNY-MARKET KFT',
    'NYUGTA',
    'PEPSI MAX 4 770 Ft',
    'ÖSSZESEN: 13 469 Ft',
    'KÉSZPÉNZ: 15 000 Ft',
    'VISSZAJÁRÓ: 1 530 Ft',
    'NYUGTASZÁM 2026.07.27. 20:39',
  ].join('\n'));
  const unsafe = parseReceiptText('NYUGTA\nNincs felismerhető végösszeg');
  return [
    {
      id: 'W_receiptTextPrioritizesPrintedTotal',
      pass:
        pennyReceipt.amount === 13469 &&
        pennyReceipt.merchant === 'PENNY-MARKET KFT' &&
        pennyReceipt.date === '2026-07-27',
      details: JSON.stringify(pennyReceipt),
    },
    {
      id: 'X_receiptTextDoesNotInventAmount',
      pass: unsafe.amount === undefined,
    },
  ];
}

function parseMonthDay(value: string): { dueMonth: number; dueDay?: number; dueYear?: number } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Teljes formátum: ÉÉÉÉ-HH-NN
  let match = trimmed.match(/^(\d{4})[\.\/-](\d{1,2})[\.\/-](\d{1,2})$/);
  if (match) {
    const [, y, m, d] = match;
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    if ([year, month, day].some((n) => Number.isNaN(n))) return null;
    if (month < 1 || month > 12) return null;
    if (day < 1 || day > 31) return null;

    // Ellenőrizzük, hogy a nap érvényes-e az adott hónapban
    const daysInMonth = new Date(year, month, 0).getDate();
    if (day > daysInMonth) return null;

    return { dueYear: year, dueMonth: month - 1, dueDay: day };
  }

  // Év és hónap: ÉÉÉÉ-HH
  match = trimmed.match(/^(\d{4})[\.\/-](\d{1,2})$/);
  if (match) {
    const [, y, m] = match;
    const year = Number(y);
    const month = Number(m);
    if ([year, month].some((n) => Number.isNaN(n))) return null;
    if (month < 1 || month > 12) return null;
    return { dueYear: year, dueMonth: month - 1, dueDay: undefined };
  }

  // Csak év: ÉÉÉÉ
  match = trimmed.match(/^(\d{4})$/);
  if (match) {
    const [, y] = match;
    const year = Number(y);
    if (Number.isNaN(year)) return null;
    return { dueYear: year, dueMonth: 0, dueDay: undefined };
  }

  return null;
}

function getSampleTasks(): Task[] {
  return [
    {
      id: 'demo-1',
      title: 'Áram számla',
      itemType: 'payment',
      amount: 18500,
      dueMonth: 0,
      dueDay: 12,
      paid: false,
      note: 'Csekk vagy app',
    },
    {
      id: 'demo-2',
      title: 'Közös költség',
      itemType: 'payment',
      amount: 22000,
      dueMonth: 0,
      dueDay: 5,
      paid: true,
    },
    {
      id: 'demo-3',
      title: 'Mobil előfizetés',
      itemType: 'payment',
      amount: 5990,
      dueMonth: 1,
      dueDay: 20,
      paid: false,
    },
    // Tesztadatok: reminder típus
    {
      id: 'test-reminder-a',
      title: 'Villanyóra diktálás',
      itemType: 'reminder',
      dueMonth: 4, // május (0-indexed)
      dueDay: 15,
      dueYear: 2026,
      paid: false,
      paidByMonth: {},
      paidByOccurrence: {},
      paidAmounts: {},
      deletedOccurrences: {},
    },
    {
      id: 'test-reminder-b',
      title: 'Bankszámla ellenőrzés',
      itemType: 'reminder',
      dueMonth: 4, // május
      dueDay: 20,
      dueYear: 2026,
      recurrence: 'havi',
      paid: false,
      paidByMonth: {},
      paidByOccurrence: {},
      paidAmounts: {},
      deletedOccurrences: {},
    },
    {
      id: 'test-payment-c',
      title: 'Internet',
      itemType: 'payment',
      amount: 21300,
      dueMonth: 4, // május
      dueDay: 10,
      dueYear: 2026,
      recurrence: 'havi',
      paid: false,
      paidByMonth: {},
      paidByOccurrence: {},
      paidAmounts: {},
      deletedOccurrences: {},
    },
  ];
}

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function hasTaskOccurrenceHistory(task: Task) {
  return Boolean(
    task.paid ||
    Object.values(task.paidByMonth ?? {}).some((value) => value === true) ||
    Object.values(task.paidByOccurrence ?? {}).some((value) => value === true) ||
    Object.keys(task.paidAmounts ?? {}).length > 0 ||
    Object.keys(task.paidAtByOccurrence ?? {}).length > 0 ||
    Object.values(task.deletedOccurrences ?? {}).some((value) => value === true)
  );
}

function materializeMissingPaidAmounts(task: Task) {
  const normalizedTask = normalizeTask(task);
  const fallbackAmount = normalizedTask.monthlyAmount ?? normalizedTask.amount ?? 0;
  const paidAmounts = { ...(normalizedTask.paidAmounts ?? {}) };
  const paidKeys = new Set<string>();

  Object.entries(normalizedTask.paidByOccurrence ?? {}).forEach(([key, paid]) => {
    if (paid && /^\d{4}-\d{2}-\d{2}$/.test(key)) paidKeys.add(key);
  });
  Object.entries(normalizedTask.paidByMonth ?? {}).forEach(([key, paid]) => {
    if (!paid) return;
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      paidKeys.add(key);
      return;
    }
    const match = key.match(/^(\d{4})-(\d{2})$/);
    if (!match) return;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    if (!Number.isInteger(year) || month < 0 || month > 11) return;
    paidKeys.add(getTaskOccurrenceKey(normalizedTask, year, month));
  });

  paidKeys.forEach((occurrenceKey) => {
    const monthKey = occurrenceKey.slice(0, 7);
    if (paidAmounts[occurrenceKey] === undefined && paidAmounts[monthKey] === undefined) {
      paidAmounts[occurrenceKey] = fallbackAmount;
    }
  });

  return { ...normalizedTask, paidAmounts };
}

function formatTaskDateInput(task: Task) {
  const year = task.dueYear ?? getBudapestToday().getFullYear();
  const month = String(task.dueMonth + 1).padStart(2, '0');
  return task.dueDay === undefined
    ? `${year}-${month}`
    : `${year}-${month}-${String(task.dueDay).padStart(2, '0')}`;
}

function formatTaskEndDateInput(task: Task) {
  if (task.endDueMonth === undefined) return '';
  const year = task.endDueYear ?? task.dueYear ?? getBudapestToday().getFullYear();
  const month = String(task.endDueMonth + 1).padStart(2, '0');
  return task.endDueDay === undefined
    ? `${year}-${month}`
    : `${year}-${month}-${String(task.endDueDay).padStart(2, '0')}`;
}

function ensureRecord<T extends Record<string, unknown>>(value: unknown): T {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as T;
  }
  return {} as T;
}

function normalizeValueRecord<T>(value: unknown, isValue: (candidate: unknown) => candidate is T): Record<string, T> | null {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.every(([, candidate]) => isValue(candidate))) return null;
  return Object.fromEntries(entries) as Record<string, T>;
}

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function normalizeTask(task: Task): Task {
  let paidByMonth = { ...ensureRecord<Record<string, boolean>>(task.paidByMonth) };
  let paidByOccurrence = { ...ensureRecord<Record<string, boolean>>(task.paidByOccurrence) };
  let paidAmounts = { ...ensureRecord<Record<string, number>>(task.paidAmounts) };
  let paidAtByOccurrence = { ...ensureRecord<Record<string, string>>(task.paidAtByOccurrence) };
  const normalizedPredictiveWindow = Number.isInteger(task.predictiveWindowDays) &&
    Number(task.predictiveWindowDays) >= 0 && Number(task.predictiveWindowDays) <= 3650
      ? Number(task.predictiveWindowDays)
      : undefined;
  const normalizedReappearanceMode: ReappearanceMode | undefined = task.recurrence
    ? task.reappearanceMode === 'periodStart' || task.reappearanceMode === 'daysBeforeDue'
      ? task.reappearanceMode
      : normalizedPredictiveWindow !== undefined
        ? 'daysBeforeDue'
        : 'periodStart'
    : undefined;

  // Régi mentésekben csak a sorozatszintű paid=true állhatott rendelkezésre.
  // Ezt az egyszeri és az ismétlődő tételeknél is konkrét előfordulássá
  // alakítjuk, hogy a pont és a rendezés gomb ugyanabból az adatból dolgozzon.
  if (task.paid) {
    const hasRecordedOccurrence =
      Object.values(paidByOccurrence).some((value) => value === true) ||
      Object.values(paidByMonth).some((value) => value === true);
    if (!hasRecordedOccurrence) {
      const migrationYear = task.dueYear ?? getBudapestToday().getFullYear();
      const occurrenceKey = getTaskOccurrenceKey(task, migrationYear, task.dueMonth);
      paidByOccurrence = { ...paidByOccurrence, [occurrenceKey]: true };
      if (task.recurrence !== 'napi' && task.recurrence !== 'heti') {
        paidByMonth = { ...paidByMonth, [toMonthKey(migrationYear, task.dueMonth)]: true };
      }
      if (task.amount !== undefined) paidAmounts[occurrenceKey] = task.amount;
    }
  }

  // A korábbi éves modell a rendezést abban a hónapban is tárolhatta,
  // amikor az emlékeztető látszott. Minden ilyen évet az éves esedékességi
  // kulcsra is összefésülünk, az összeg és a rendezési idő megőrzésével.
  if (task.recurrence === 'éves') {
    const paidYears = new Set<number>();
    [...Object.entries(paidByMonth), ...Object.entries(paidByOccurrence)].forEach(([key, value]) => {
      const match = value === true ? key.match(/^(\d{4})-/) : null;
      if (match) paidYears.add(Number(match[1]));
    });

    paidYears.forEach((year) => {
      const yearPrefix = `${year}-`;
      const anchorOccurrenceKey = getTaskOccurrenceKey(task, year, task.dueMonth);
      const anchorMonthKey = toMonthKey(year, task.dueMonth);
      const sourceKeys = [
        ...Object.entries(paidByOccurrence)
          .filter(([key, value]) => value === true && key.startsWith(yearPrefix))
          .map(([key]) => key),
        ...Object.entries(paidByMonth)
          .filter(([key, value]) => value === true && key.startsWith(yearPrefix))
          .map(([key]) => key),
      ];

      paidByOccurrence[anchorOccurrenceKey] = true;
      paidByMonth[anchorMonthKey] = true;

      if (paidAmounts[anchorOccurrenceKey] === undefined) {
        const amountKey = sourceKeys.find((key) => paidAmounts[key] !== undefined)
          ?? Object.keys(paidAmounts).find((key) => key.startsWith(yearPrefix));
        if (amountKey) paidAmounts[anchorOccurrenceKey] = paidAmounts[amountKey];
      }

      if (paidAtByOccurrence[anchorOccurrenceKey] === undefined) {
        const paidAtKey = sourceKeys.find((key) => paidAtByOccurrence[key] !== undefined)
          ?? Object.keys(paidAtByOccurrence).find((key) => key.startsWith(yearPrefix));
        if (paidAtKey) paidAtByOccurrence[anchorOccurrenceKey] = paidAtByOccurrence[paidAtKey];
      }
    });
  }

  return {
    ...task,
    itemType: task.itemType ?? 'payment',
    paid: task.recurrence ? false : task.paid === true,
    paidByMonth,
    paidByOccurrence,
    paidAmounts,
    paidAtByOccurrence,
    deletedOccurrences: ensureRecord<Record<string, boolean>>(task.deletedOccurrences),
    coverageType: task.coverageType ?? 'none',
    allocationMode: task.allocationMode ?? 'dueDateOnly',
    reappearanceMode: normalizedReappearanceMode,
    predictiveWindowDays:
      normalizedReappearanceMode === 'daysBeforeDue'
        ? (normalizedPredictiveWindow ?? defaultPredictiveWindowDays(task.recurrence))
        : task.recurrence
          ? undefined
          : normalizedPredictiveWindow,
    annualVisibleFromMonth:
      task.recurrence === 'éves'
        ? normalizeAnnualVisibleFromMonth(task.annualVisibleFromMonth, task.annualDisplayMonths, task.dueMonth)
        : undefined,
    annualDisplayMonths: undefined,
  };
}

function normalizeTasks(tasks: Task[]): Task[] {
  return tasks.map((task) => normalizeTask(task));
}

function resolveTaskSettlementTarget(
  task: Task,
  year: number,
  month: number,
  occurrenceKeyOverride?: string
) {
  const normalizedTask = normalizeTask(task);
  let targetYear = year;
  let targetMonth = normalizedTask.recurrence === 'éves' ? normalizedTask.dueMonth : month;
  if (normalizedTask.recurrence === 'negyedéves' || normalizedTask.recurrence === 'féléves') {
    const increment = normalizedTask.recurrence === 'negyedéves' ? 3 : 6;
    const startYear = normalizedTask.dueYear ?? year;
    const startIndex = startYear * 12 + normalizedTask.dueMonth;
    const selectedIndex = year * 12 + month;
    const anchorIndex = startIndex + Math.max(0, Math.floor((selectedIndex - startIndex) / increment)) * increment;
    targetYear = Math.floor(anchorIndex / 12);
    targetMonth = ((anchorIndex % 12) + 12) % 12;
  }
  const occurrenceKey = normalizedTask.recurrence === 'éves'
    ? getTaskOccurrenceKey(normalizedTask, targetYear, targetMonth)
    : (occurrenceKeyOverride ?? getTaskOccurrenceKey(normalizedTask, targetYear, targetMonth));
  return {
    normalizedTask,
    targetYear,
    targetMonth,
    occurrenceKey,
    monthKey: toMonthKey(targetYear, targetMonth),
  };
}

function toggleTaskPaidOccurrence(
  task: Task,
  year: number,
  month: number,
  paidAmount?: number,
  occurrenceKeyOverride?: string
): Task {
  const {
    normalizedTask,
    targetYear,
    targetMonth,
    occurrenceKey,
    monthKey,
  } = resolveTaskSettlementTarget(task, year, month, occurrenceKeyOverride);
  const paidByMonth = { ...(normalizedTask.paidByMonth || {}) };
  const paidByOccurrence = { ...(normalizedTask.paidByOccurrence || {}) };
  const paidAmounts = { ...(normalizedTask.paidAmounts || {}) };
  const paidAtByOccurrence = { ...(normalizedTask.paidAtByOccurrence || {}) };

  if (normalizedTask.itemType === 'reminder') {
    const currentReminder = isOccurrencePaid(normalizedTask, occurrenceKey, targetYear, targetMonth);
    if (currentReminder) {
      delete paidByOccurrence[occurrenceKey];
      delete paidAtByOccurrence[occurrenceKey];
    } else {
      paidByOccurrence[occurrenceKey] = true;
      paidAtByOccurrence[occurrenceKey] = new Date().toISOString();
    }
    delete paidByMonth[occurrenceKey];
    delete paidByMonth[monthKey];
    delete paidAmounts[occurrenceKey];
    delete paidAmounts[monthKey];
    return normalizeTask({
      ...normalizedTask,
      paid: false,
      paidByMonth,
      paidByOccurrence,
      paidAmounts,
      paidAtByOccurrence,
    });
  }

  const current = isOccurrencePaid(normalizedTask, occurrenceKey, targetYear, targetMonth);
  if (normalizedTask.recurrence === 'éves') {
    const yearPrefix = `${targetYear}-`;
    [paidByMonth, paidByOccurrence, paidAmounts, paidAtByOccurrence].forEach((record) => {
      Object.keys(record).forEach((key) => {
        if (key.startsWith(yearPrefix)) delete record[key];
      });
    });
  }

  const occurrenceOnly = normalizedTask.recurrence === 'napi' || normalizedTask.recurrence === 'heti';
  if (occurrenceOnly) {
    delete paidByMonth[occurrenceKey];
    delete paidByMonth[monthKey];
  } else {
    paidByMonth[monthKey] = !current;
  }
  paidByOccurrence[occurrenceKey] = !current;
  if (current) delete paidAtByOccurrence[occurrenceKey];
  else paidAtByOccurrence[occurrenceKey] = new Date().toISOString();

  if (!current && paidAmount !== undefined) paidAmounts[occurrenceKey] = paidAmount;
  if (current) delete paidAmounts[occurrenceKey];

  return normalizeTask({
    ...normalizedTask,
    paid: normalizedTask.recurrence ? false : !current,
    paidByMonth,
    paidByOccurrence,
    paidAmounts,
    paidAtByOccurrence,
  });
}

function normalizeImportedTask(raw: any): Task | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const dueMonth = Number(raw.dueMonth);
  if (!title || !Number.isInteger(dueMonth) || dueMonth < 0 || dueMonth > 11) return null;

  const parsedAmount = raw.amount !== undefined ? Number(raw.amount) : undefined;
  const parsedMonthlyAmount = raw.monthlyAmount !== undefined ? Number(raw.monthlyAmount) : undefined;
  const recurrenceValues: NonNullable<Task['recurrence']>[] = ['napi', 'heti', 'havi', 'negyedéves', 'féléves', 'éves'];
  const paymentTypeValues: NonNullable<Task['paymentType']>[] = ['rezsi', 'előfizetés', 'egyéb', 'nincs összeg'];
  const validOptionalInteger = (value: unknown, min: number, max: number) =>
    value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max);
  if (
    (raw.itemType !== undefined && !['payment', 'reminder'].includes(raw.itemType)) ||
    (raw.recurrence !== undefined && !recurrenceValues.includes(raw.recurrence)) ||
    (raw.reappearanceMode !== undefined && !['periodStart', 'daysBeforeDue'].includes(raw.reappearanceMode)) ||
    (raw.paymentType !== undefined && !paymentTypeValues.includes(raw.paymentType)) ||
    (raw.paid !== undefined && typeof raw.paid !== 'boolean') ||
    (raw.autoRenew !== undefined && typeof raw.autoRenew !== 'boolean') ||
    (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) ||
    (parsedMonthlyAmount !== undefined && (!Number.isFinite(parsedMonthlyAmount) || parsedMonthlyAmount < 0)) ||
    !validOptionalInteger(raw.dueDay, 1, 31) ||
    !validOptionalInteger(raw.dueYear, 1900, 9999) ||
    !validOptionalInteger(raw.endDueMonth, 0, 11) ||
    !validOptionalInteger(raw.endDueDay, 1, 31) ||
    !validOptionalInteger(raw.endDueYear, 1900, 9999) ||
    !validOptionalInteger(raw.predictiveWindowDays, 0, 3650) ||
    !validOptionalInteger(raw.annualVisibleFromMonth, 0, 11) ||
    (raw.coverageType !== undefined && !['none', 'period'].includes(raw.coverageType)) ||
    (raw.allocationMode !== undefined && !['dueDateOnly', 'proratedByDays', 'equalMonthlySplit'].includes(raw.allocationMode)) ||
    (raw.coverageStartDate !== undefined && !isValidDateKey(raw.coverageStartDate)) ||
    (raw.coverageEndDate !== undefined && !isValidDateKey(raw.coverageEndDate)) ||
    (raw.annualDisplayMonths !== undefined && (
      !Array.isArray(raw.annualDisplayMonths) ||
      raw.annualDisplayMonths.some((month: unknown) => !Number.isInteger(month) || Number(month) < 0 || Number(month) > 11)
    )) ||
    (raw.notificationIds !== undefined && (
      !Array.isArray(raw.notificationIds) ||
      raw.notificationIds.some((id: unknown) => typeof id !== 'string')
    ))
  ) return null;

  const paidByMonth = normalizeValueRecord(raw.paidByMonth, (value): value is boolean => typeof value === 'boolean');
  const paidByOccurrence = normalizeValueRecord(raw.paidByOccurrence, (value): value is boolean => typeof value === 'boolean');
  const paidAmounts = normalizeValueRecord(raw.paidAmounts, (value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  );
  const paidAtByOccurrence = normalizeValueRecord(raw.paidAtByOccurrence, (value): value is string =>
    typeof value === 'string' && !Number.isNaN(new Date(value).getTime())
  );
  const deletedOccurrences = normalizeValueRecord(raw.deletedOccurrences, (value): value is boolean => typeof value === 'boolean');
  if (!paidByMonth || !paidByOccurrence || !paidAmounts || !paidAtByOccurrence || !deletedOccurrences) return null;

  const task: Task = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createId(),
    title,
    itemType: raw.itemType === 'reminder' ? 'reminder' : 'payment',
    amount: parsedAmount,
    dueMonth,
    dueDay: Number.isInteger(raw.dueDay) ? raw.dueDay : undefined,
    dueYear: Number.isInteger(raw.dueYear) ? raw.dueYear : undefined,
    endDueMonth: Number.isInteger(raw.endDueMonth) ? raw.endDueMonth : undefined,
    endDueDay: Number.isInteger(raw.endDueDay) ? raw.endDueDay : undefined,
    endDueYear: Number.isInteger(raw.endDueYear) ? raw.endDueYear : undefined,
    monthlyAmount: parsedMonthlyAmount,
    parentTaskId: typeof raw.parentTaskId === 'string' ? raw.parentTaskId : undefined,
    paid: raw.paid === true,
    note: typeof raw.note === 'string' ? raw.note : undefined,
    recurrence: raw.recurrence,
    paymentType: raw.paymentType,
    autoRenew: raw.autoRenew === true,
    paidByMonth,
    paidByOccurrence,
    paidAmounts,
    paidAtByOccurrence,
    deletedOccurrences,
    billingPeriodLabel: typeof raw.billingPeriodLabel === 'string' ? raw.billingPeriodLabel : undefined,
    reappearanceMode:
      raw.reappearanceMode === 'periodStart' || raw.reappearanceMode === 'daysBeforeDue'
        ? raw.reappearanceMode
        : undefined,
    predictiveWindowDays: Number.isInteger(raw.predictiveWindowDays) ? raw.predictiveWindowDays : undefined,
    annualVisibleFromMonth:
      raw.recurrence === 'éves'
        ? normalizeAnnualVisibleFromMonth(raw.annualVisibleFromMonth, raw.annualDisplayMonths, dueMonth)
        : undefined,
    // Coverage-period fields
    coverageType: raw.coverageType === 'period' ? 'period' : 'none',
    coverageStartDate: typeof raw.coverageStartDate === 'string' ? raw.coverageStartDate : undefined,
    coverageEndDate: typeof raw.coverageEndDate === 'string' ? raw.coverageEndDate : undefined,
    allocationMode: ['proratedByDays', 'equalMonthlySplit'].includes(raw.allocationMode)
      ? raw.allocationMode
      : 'dueDateOnly',
    notificationIds: Array.isArray(raw.notificationIds) ? raw.notificationIds : [],
  };

  return normalizeTask(task);
}

function normalizeImportedExpense(raw: unknown): Expense | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Partial<Expense>;
  const merchant = typeof value.merchant === 'string' ? value.merchant.trim() : '';
  const amount = Math.round(Number(value.amount));
  const purchasedAt = typeof value.purchasedAt === 'string' ? value.purchasedAt : '';
  if (!merchant || !Number.isFinite(amount) || amount < 1 || !isValidDateKey(purchasedAt)) return null;

  const validCategories: Expense['category'][] = [
    'élelmiszer',
    'háztartás',
    'közlekedés',
    'egészség',
    'szórakozás',
    'egyéb',
  ];
  if (value.category !== undefined && !validCategories.includes(value.category as Expense['category'])) return null;
  if (value.source !== undefined && !['manual', 'qr', 'ocr'].includes(value.source)) return null;
  if (value.note !== undefined && typeof value.note !== 'string') return null;
  if (value.renewalId !== undefined && (typeof value.renewalId !== 'string' || !value.renewalId.trim() || value.shoppingPurchaseGroupId !== undefined)) return null;
  if (value.receiptCode !== undefined && typeof value.receiptCode !== 'string') return null;
  if (
    value.shoppingPurchaseGroupId !== undefined &&
    (typeof value.shoppingPurchaseGroupId !== 'string' || !value.shoppingPurchaseGroupId.trim())
  ) return null;
  return {
    id: typeof value.id === 'string' && value.id.trim() ? value.id.trim() : createId(),
    merchant,
    amount,
    purchasedAt,
    category: validCategories.includes(value.category as Expense['category'])
      ? value.category as Expense['category']
      : 'egyéb',
    note: typeof value.note === 'string' && value.note.trim() ? value.note.trim() : undefined,
    source: value.source === 'qr' || value.source === 'ocr' ? value.source : 'manual',
    receiptCode: typeof value.receiptCode === 'string' ? value.receiptCode : undefined,
    renewalId: value.renewalId,
    shoppingPurchaseGroupId: typeof value.shoppingPurchaseGroupId === 'string'
      ? value.shoppingPurchaseGroupId.trim()
      : undefined,
  };
}

function normalizeShoppingItem(raw: unknown): ShoppingItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Partial<ShoppingItem>;
  if (value.procurementId !== undefined && (typeof value.id !== 'string' || !value.id.trim())) return null;
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  if (!title) return null;
  const categories: ShoppingCategory[] = ['élelmiszer', 'háztartás', 'gyógyszertár', 'egyéb'];
  if (value.category !== undefined && !categories.includes(value.category as ShoppingCategory)) return null;
  if (value.completed !== undefined && typeof value.completed !== 'boolean') return null;
  if (value.quantity !== undefined && typeof value.quantity !== 'string') return null;
  if (value.note !== undefined && typeof value.note !== 'string') return null;
  if (
    value.amount !== undefined &&
    (typeof value.amount !== 'number' || !Number.isFinite(value.amount) || Math.round(value.amount) < 1)
  ) return null;
  if (value.purchasedOn !== undefined && !isValidDateKey(value.purchasedOn)) return null;
  if (
    value.purchaseGroupId !== undefined &&
    (typeof value.purchaseGroupId !== 'string' || !value.purchaseGroupId.trim())
  ) return null;
  if (
    value.createdAt !== undefined &&
    (typeof value.createdAt !== 'string' || Number.isNaN(new Date(value.createdAt).getTime()))
  ) return null;
  if (
    value.completedAt !== undefined &&
    (typeof value.completedAt !== 'string' || Number.isNaN(new Date(value.completedAt).getTime()))
  ) return null;
  const completed = value.completed === true;
  const id = typeof value.id === 'string' && value.id.trim() ? value.id.trim() : createId();
  const completedAt = completed && typeof value.completedAt === 'string' && !Number.isNaN(new Date(value.completedAt).getTime())
    ? value.completedAt
    : undefined;
  const purchasedOn = completed
    ? (typeof value.purchasedOn === 'string' && isValidDateKey(value.purchasedOn)
      ? value.purchasedOn
      : toBudapestDateKeyFromInstant(completedAt ?? value.createdAt) ?? toLocalDateKey(
          getBudapestToday().getFullYear(),
          getBudapestToday().getMonth(),
          getBudapestToday().getDate()
        ))
    : undefined;
  return {
    id,
    title,
    procurementId: value.procurementId,
    stockQuantity: value.stockQuantity,
    stockUnit: value.stockUnit,
    quantity: typeof value.quantity === 'string' && value.quantity.trim() ? value.quantity.trim() : undefined,
    note: typeof value.note === 'string' && value.note.trim() ? value.note.trim() : undefined,
    category: categories.includes(value.category as ShoppingCategory)
      ? value.category as ShoppingCategory
      : 'egyéb',
    amount: typeof value.amount === 'number' && Number.isFinite(value.amount) && value.amount > 0
      ? Math.round(value.amount)
      : undefined,
    completed,
    createdAt: typeof value.createdAt === 'string' && !Number.isNaN(new Date(value.createdAt).getTime())
      ? value.createdAt
      : new Date().toISOString(),
    completedAt,
    purchasedOn,
    purchaseGroupId: completed
      ? (typeof value.purchaseGroupId === 'string' && value.purchaseGroupId.trim()
        ? value.purchaseGroupId.trim()
        : `legacy-${id}`)
      : undefined,
  };
}

function buildShoppingPurchaseGroups(items: ShoppingItem[]): ShoppingPurchaseGroup[] {
  const groups = new Map<string, ShoppingPurchaseGroup>();
  items.forEach((item) => {
    if (!item.completed || !item.purchasedOn) return;
    const groupId = item.purchaseGroupId ?? `legacy-${item.id}`;
    const completedAt = item.completedAt ?? `${item.purchasedOn}T12:00:00.000Z`;
    const existing = groups.get(groupId);
    if (existing) {
      existing.items.push(item);
      if (completedAt > existing.completedAt) existing.completedAt = completedAt;
      return;
    }
    groups.set(groupId, {
      id: groupId,
      purchasedOn: item.purchasedOn,
      completedAt,
      items: [item],
    });
  });

  return Array.from(groups.values())
    .map((group) => {
      const pricedItems = group.items.filter((item) => item.amount !== undefined);
      return {
        ...group,
        items: [...group.items].sort((a, b) => a.title.localeCompare(b.title, 'hu')),
        totalAmount: pricedItems.length > 0
          ? pricedItems.reduce((sum, item) => sum + (item.amount ?? 0), 0)
          : undefined,
      };
    })
    .sort((a, b) => b.purchasedOn.localeCompare(a.purchasedOn) || b.completedAt.localeCompare(a.completedAt));
}

function findMatchingShoppingPurchaseGroupId(
  items: ShoppingItem[],
  expenses: Expense[],
  amount?: number,
  purchasedOn?: string
): string | undefined {
  if (amount === undefined || !purchasedOn) return undefined;
  const linkedGroupIds = new Set(
    expenses.flatMap((expense) => expense.shoppingPurchaseGroupId ? [expense.shoppingPurchaseGroupId] : [])
  );
  const matches = buildShoppingPurchaseGroups(items).filter((group) =>
    group.purchasedOn === purchasedOn &&
    group.totalAmount === amount &&
    !linkedGroupIds.has(group.id)
  );
  return matches.length === 1 ? matches[0].id : undefined;
}

function runShoppingPurchaseSelfTests(): Array<{ id: string; pass: boolean; details?: string }> {
  const first = normalizeShoppingItem({
    id: 'shopping-a',
    title: 'Kenyér',
    category: 'élelmiszer',
    amount: 2000,
    completed: true,
    createdAt: '2026-07-27T18:00:00.000Z',
    completedAt: '2026-07-27T18:05:00.000Z',
    purchasedOn: '2026-07-27',
    purchaseGroupId: 'batch-1',
  });
  const second = normalizeShoppingItem({
    id: 'shopping-b',
    title: 'Mosószer',
    category: 'háztartás',
    amount: 3500,
    completed: true,
    createdAt: '2026-07-27T18:00:00.000Z',
    completedAt: '2026-07-27T18:06:00.000Z',
    purchasedOn: '2026-07-27',
    purchaseGroupId: 'batch-1',
  });
  const withoutAmount = normalizeShoppingItem({
    id: 'shopping-no-amount',
    title: 'Ismeretlen árú tétel',
    category: 'egyéb',
    completed: true,
    createdAt: '2026-07-27T18:00:00.000Z',
    completedAt: '2026-07-27T18:07:00.000Z',
    purchasedOn: '2026-07-27',
    purchaseGroupId: 'batch-2',
  });
  const legacy = normalizeShoppingItem({
    id: 'shopping-legacy',
    title: 'Régi listaelem',
    category: 'egyéb',
    completed: true,
    createdAt: '2026-07-27T20:00:00.000Z',
    completedAt: '2026-07-27T23:30:00.000Z',
  });
  const groups = buildShoppingPurchaseGroups(
    [first, second, withoutAmount].filter((item): item is ShoppingItem => item !== null)
  );
  const pricedGroup = groups.find((group) => group.id === 'batch-1');
  const amountlessGroup = groups.find((group) => group.id === 'batch-2');
  const validPricedItems = [first, second].filter((item): item is ShoppingItem => item !== null);
  const matchingGroupId = findMatchingShoppingPurchaseGroupId(
    validPricedItems,
    [],
    5500,
    '2026-07-27'
  );
  const linkedExpenses: Expense[] = [{
    id: 'expense-a',
    merchant: 'Tesztbolt',
    amount: 5500,
    purchasedAt: '2026-07-27',
    category: 'élelmiszer',
    source: 'ocr',
    shoppingPurchaseGroupId: 'batch-1',
  }];
  const conflictingDateItem = normalizeShoppingItem({
    id: 'shopping-c',
    title: 'Másnapi tétel',
    category: 'egyéb',
    completed: true,
    createdAt: '2026-07-28T08:00:00.000Z',
    completedAt: '2026-07-28T08:05:00.000Z',
    purchasedOn: '2026-07-28',
    purchaseGroupId: 'batch-1',
  });

  return [
    {
      id: 'T_shoppingBatchCollapsesAndSumsItems',
      pass: pricedGroup?.items.length === 2 && pricedGroup.totalAmount === 5500,
      details: JSON.stringify(pricedGroup),
    },
    {
      id: 'U_amountlessShoppingDoesNotCreateZeroCost',
      pass: amountlessGroup?.totalAmount === undefined,
    },
    {
      id: 'V_legacyShoppingUsesBudapestPurchaseDate',
      pass:
        legacy?.purchasedOn === '2026-07-28' &&
        legacy?.purchaseGroupId === 'legacy-shopping-legacy',
      details: JSON.stringify(legacy),
    },
    {
      id: 'Y_receiptMatchesExactlyOneUnlinkedShoppingBatch',
      pass:
        matchingGroupId === 'batch-1' &&
        findMatchingShoppingPurchaseGroupId(validPricedItems, linkedExpenses, 5500, '2026-07-27') === undefined,
    },
    {
      id: 'Z_duplicateReceiptLinksAreRejected',
      pass: hasDuplicateShoppingPurchaseGroupLinks([
        ...linkedExpenses,
        { ...linkedExpenses[0], id: 'expense-b' },
      ]),
    },
    {
      id: 'AA_conflictingShoppingBatchDatesAreRejected',
      pass: hasConflictingShoppingPurchaseGroupDates(
        [...validPricedItems, conflictingDateItem].filter((item): item is ShoppingItem => item !== null)
      ),
    },
    {
      id: 'AB_subForintShoppingAmountIsRejected',
      pass: normalizeShoppingItem({
        id: 'shopping-fraction',
        title: 'Túl kicsi összeg',
        category: 'egyéb',
        amount: 0.4,
        completed: false,
        createdAt: '2026-07-27T18:00:00.000Z',
      }) === null,
    },
  ];
}

function formatAmount(amount?: number) {
  if (amount === undefined) return 'összeg nélkül';
  return `${getHungarianNumberFormatter().format(amount)} Ft`;
}

function normalizeAnnualVisibleFromMonth(
  value: unknown,
  legacyDisplayMonths: unknown,
  fallbackMonth: number
): number {
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 11) return Math.min(parsed, fallbackMonth);

  // A korábbi verzió több konkrét hónapot tárolt. Az első kiválasztott hónap
  // felel meg legjobban az új „ettől a hónaptól rendezésig” jelentésnek.
  if (Array.isArray(legacyDisplayMonths)) {
    const migratedMonths = legacyDisplayMonths
      .map((month) => Number(month))
      .filter((month) => Number.isInteger(month) && month >= 0 && month <= 11)
      .sort((a, b) => a - b);
    if (migratedMonths.length > 0) return Math.min(migratedMonths[0], fallbackMonth);
  }

  return Math.max(0, Math.min(11, fallbackMonth));
}

function getAnnualVisibleFromMonth(task: Task): number {
  return normalizeAnnualVisibleFromMonth(
    task.annualVisibleFromMonth,
    task.annualDisplayMonths,
    task.dueMonth
  );
}

function getAnnualCalendarFirstVisibleMonth(task: Task, occurrenceYear: number): number {
  if (task.reappearanceMode !== 'daysBeforeDue') {
    return Math.min(getAnnualVisibleFromMonth(task), task.dueMonth);
  }

  const dueDate = new Date(
    occurrenceYear,
    task.dueMonth,
    resolveOccurrenceDay(task, occurrenceYear, task.dueMonth)
  );
  const revealDate = getOccurrenceRevealDate(task, dueDate);
  // Ha az előrejelzés már az előző évben elindul, az esedékesség évében
  // januártól maradjon folyamatosan látható a rendezetlen tétel.
  if (revealDate.getFullYear() < occurrenceYear) return 0;
  return Math.min(revealDate.getMonth(), task.dueMonth);
}

function getAnnualCalendarOccurrenceYear(
  task: Task,
  calendarYear: number,
  calendarMonth: number,
  referenceDate: Date
): number | null {
  const calendarMonthIndex = calendarYear * 12 + calendarMonth;
  const firstOccurrenceYear = task.dueYear ?? getTaskYear(task, referenceDate);
  const firstOccurrenceIndex = firstOccurrenceYear * 12 + task.dueMonth;
  const lastOccurrenceIndex = task.endDueMonth !== undefined
    ? (task.endDueYear ?? firstOccurrenceYear) * 12 + task.endDueMonth
    : Number.POSITIVE_INFINITY;

  const occurrenceExists = (occurrenceYear: number) => {
    const occurrenceIndex = occurrenceYear * 12 + task.dueMonth;
    return occurrenceIndex >= firstOccurrenceIndex && occurrenceIndex <= lastOccurrenceIndex;
  };
  const occurrenceState = (occurrenceYear: number) => {
    const key = getTaskOccurrenceKey(task, occurrenceYear, task.dueMonth);
    return {
      key,
      paid: isOccurrencePaid(task, key, occurrenceYear, task.dueMonth),
      deleted: isOccurrenceDeleted(task, key),
    };
  };

  // Elsőként mindig az adott év saját (akár elmaradt) előfordulását tartjuk meg.
  // Így a következő évi előrejelzés nem ír felül egy régebbi rendezetlen alkalmat.
  if (occurrenceExists(calendarYear)) {
    const current = occurrenceState(calendarYear);
    if (!current.deleted) {
      if (current.paid) {
        if (calendarMonth === task.dueMonth) return calendarYear;
      } else {
        const dueDate = new Date(
          calendarYear,
          task.dueMonth,
          resolveOccurrenceDay(task, calendarYear, task.dueMonth)
        );
        const revealDate = getOccurrenceRevealDate(task, dueDate);
        const revealMonthIndex = revealDate.getFullYear() * 12 + revealDate.getMonth();
        if (calendarMonthIndex >= revealMonthIndex) return calendarYear;
      }
    }
  }

  // Januári (vagy hosszabb előrejelzésű) éves tételeknél a következő évi
  // előfordulás már az előző év naptárában aktuálissá válhat.
  const nextOccurrenceYear = calendarYear + 1;
  if (!occurrenceExists(nextOccurrenceYear)) return null;
  const currentExists = occurrenceExists(calendarYear);
  const currentState = currentExists ? occurrenceState(calendarYear) : null;
  if (currentState && !currentState.paid && !currentState.deleted) return null;

  const next = occurrenceState(nextOccurrenceYear);
  if (next.paid || next.deleted) return null;
  const nextDueDate = new Date(
    nextOccurrenceYear,
    task.dueMonth,
    resolveOccurrenceDay(task, nextOccurrenceYear, task.dueMonth)
  );
  const nextRevealDate = getOccurrenceRevealDate(task, nextDueDate);
  const nextRevealMonthIndex = nextRevealDate.getFullYear() * 12 + nextRevealDate.getMonth();
  const nextDueMonthIndex = nextOccurrenceYear * 12 + task.dueMonth;
  return calendarMonthIndex >= nextRevealMonthIndex && calendarMonthIndex < nextDueMonthIndex
    ? nextOccurrenceYear
    : null;
}

function formatAnnualVisibility(task: Task): string {
  if (task.reappearanceMode === 'daysBeforeDue') {
    return `${task.predictiveWindowDays ?? defaultPredictiveWindowDays(task.recurrence)} nappal az esedékesség előtt`;
  }
  return `${monthFromLabels[getAnnualVisibleFromMonth(task)]} rendezésig`;
}

function formatTaskReappearance(task: Task): string {
  if (!task.recurrence) return 'az esedékesség előtt';
  if (task.reappearanceMode === 'daysBeforeDue') {
    const days = task.predictiveWindowDays ?? defaultPredictiveWindowDays(task.recurrence);
    return days === 0 ? 'az esedékesség napján' : `${days} nappal az esedékesség előtt`;
  }
  if (task.recurrence === 'napi') return 'az előfordulás napján';
  if (task.recurrence === 'heti') return 'az esedékesség hetének hétfőjén';
  if (task.recurrence === 'éves') return `${monthFromLabels[getAnnualVisibleFromMonth(task)]}`;
  return 'az esedékességi hónap első napján';
}

function getAnnualPaymentInfo(task: Task, year: number): { paid: boolean; paidAt?: string } {
  const normalizedTask = normalizeTask(task);
  const anchorKey = getTaskOccurrenceKey(normalizedTask, year, normalizedTask.dueMonth);
  const monthKey = toMonthKey(year, normalizedTask.dueMonth);
  const paid = normalizedTask.paidByOccurrence?.[anchorKey] === true ||
    normalizedTask.paidByMonth?.[monthKey] === true;
  return {
    paid,
    paidAt: normalizedTask.paidAtByOccurrence?.[anchorKey],
  };
}

function isAnnualTaskPaidForYear(task: Task, year: number): boolean {
  return getAnnualPaymentInfo(task, year).paid;
}

function formatAnnualPaymentStatus(task: Task, year: number): string | null {
  const info = getAnnualPaymentInfo(task, year);
  if (!info.paid) return null;
  if (!info.paidAt) return `${year}-ban már rendezve`;
  const paidAt = new Date(info.paidAt);
  if (Number.isNaN(paidAt.getTime())) return `${year}-ban már rendezve`;
  return `${year}-ban rendezve · ${paidAt.toLocaleDateString('hu-HU', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })}`;
}

function getLastSettlementLabel(task: Task): string | null {
  const normalizedTask = normalizeTask(task);
  let latestPaidAt: Date | null = null;
  for (const timestamp of Object.values(normalizedTask.paidAtByOccurrence ?? {})) {
    if (typeof timestamp !== 'string') continue;
    const candidate = new Date(timestamp);
    if (Number.isNaN(candidate.getTime())) continue;
    if (!latestPaidAt || candidate > latestPaidAt) latestPaidAt = candidate;
  }

  if (latestPaidAt) {
    const paidAt: Date = latestPaidAt;
    return `Utoljára rendezve: ${paidAt.toLocaleDateString('hu-HU', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })}`;
  }

  // Régi mentéseknél még nem volt külön rendezési időpont. Ilyenkor az
  // utolsó rendezett előfordulást tudjuk biztosan megmutatni.
  let lastPaidOccurrence: string | null = null;
  for (const [key, paid] of Object.entries(normalizedTask.paidByOccurrence ?? {})) {
    if (paid !== true || !/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    if (!lastPaidOccurrence || key > lastPaidOccurrence) lastPaidOccurrence = key;
  }
  if (!lastPaidOccurrence) return normalizedTask.paid ? 'Korábban már rendezve' : null;
  const [year, month, day] = lastPaidOccurrence.split('-').map(Number);
  const occurrence = new Date(year, month - 1, day);
  return `Utolsó rendezett időszak: ${occurrence.toLocaleDateString('hu-HU', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })}`;
}

function formatDateLabel(date: { dueYear?: number; dueMonth: number; dueDay?: number }) {
  const year = date.dueYear ?? getBudapestToday().getFullYear();
  const month = String(date.dueMonth + 1).padStart(2, '0');
  const day = String(date.dueDay ?? 1).padStart(2, '0');
  return `${year}.${month}.${day}`;
}

function toLocalDateKey(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toMonthKey(year: number, month: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function resolveOccurrenceDay(task: Task, year: number, month: number) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const baseDay = task.dueDay ?? 1;
  return Math.max(1, Math.min(baseDay, daysInMonth));
}

function getTaskOccurrenceKey(task: Task, year: number, month: number) {
  return toLocalDateKey(year, month, resolveOccurrenceDay(task, year, month));
}

function getTaskOccurrenceDatesInMonth(task: Task, year: number, month: number): Date[] {
  const startYear = task.dueYear ?? year;
  const startDate = new Date(startYear, task.dueMonth, resolveOccurrenceDay(task, startYear, task.dueMonth));
  const endDate = task.endDueMonth !== undefined
    ? new Date(
        task.endDueYear ?? startYear,
        task.endDueMonth,
        Math.min(
          task.endDueDay ?? new Date(task.endDueYear ?? startYear, task.endDueMonth + 1, 0).getDate(),
          new Date(task.endDueYear ?? startYear, task.endDueMonth + 1, 0).getDate()
        )
      )
    : null;
  const monthStart = new Date(year, month, 1);
  const monthEnd = new Date(year, month + 1, 0);
  if (monthEnd < startDate || (endDate && monthStart > endDate)) return [];

  if (task.recurrence === 'napi' || task.recurrence === 'heti') {
    const incrementDays = task.recurrence === 'napi' ? 1 : 7;
    const first = new Date(startDate);
    if (first < monthStart) {
      const elapsedDays = Math.floor((monthStart.getTime() - first.getTime()) / 86_400_000);
      first.setDate(first.getDate() + Math.ceil(elapsedDays / incrementDays) * incrementDays);
      while (first < monthStart) first.setDate(first.getDate() + incrementDays);
    }
    const occurrences: Date[] = [];
    for (let current = first; current <= monthEnd && (!endDate || current <= endDate); current = new Date(
      current.getFullYear(),
      current.getMonth(),
      current.getDate() + incrementDays
    )) {
      if (current >= monthStart) occurrences.push(current);
    }
    return occurrences;
  }

  const targetIdx = year * 12 + month;
  const startIdx = startYear * 12 + task.dueMonth;
  if (targetIdx < startIdx) return [];
  if (endDate && targetIdx > endDate.getFullYear() * 12 + endDate.getMonth()) return [];

  if (!task.recurrence) {
    if (task.endDueMonth === undefined && targetIdx !== startIdx) return [];
  } else {
    const incrementMonths = task.recurrence === 'havi'
      ? 1
      : task.recurrence === 'negyedéves'
        ? 3
        : task.recurrence === 'féléves'
          ? 6
          : 12;
    if ((targetIdx - startIdx) % incrementMonths !== 0) return [];
  }

  const occurrence = new Date(year, month, resolveOccurrenceDay(task, year, month));
  if (occurrence < startDate || (endDate && occurrence > endDate)) return [];
  return [occurrence];
}

function getCoveringPeriodChildren(tasks: Task[], task: Task, year: number, month: number) {
  if (task.parentTaskId || task.itemType === 'reminder' || task.recurrence !== 'havi') return [];
  const targetIndex = year * 12 + month;
  return tasks.filter((child) => {
    if (child.parentTaskId !== task.id || child.endDueMonth === undefined) return false;
    const childStartYear = child.dueYear ?? task.dueYear ?? year;
    const childEndYear = child.endDueYear ?? childStartYear;
    const startIndex = childStartYear * 12 + child.dueMonth;
    const endIndex = childEndYear * 12 + child.endDueMonth;
    if (targetIndex < startIndex || targetIndex > endIndex) return false;
    return !isOccurrenceDeleted(child, getTaskOccurrenceKey(child, year, month));
  });
}

function calculateMonthlyBillSummary(tasks: Task[], year: number, month: number) {
  const validIds = new Set(tasks.map((task) => task.id));
  const childrenByParentId = new Map<string, Task[]>();
  tasks.forEach((task) => {
    if (!task.parentTaskId) return;
    const children = childrenByParentId.get(task.parentTaskId);
    if (children) children.push(task);
    else childrenByParentId.set(task.parentTaskId, [task]);
  });
  return tasks.reduce((summary, task) => {
    if (task.itemType === 'reminder') return summary;
    if (task.parentTaskId && !validIds.has(task.parentTaskId)) return summary;
    if (!task.parentTaskId && task.recurrence === 'havi') {
      const hasCoveringPeriod = getCoveringPeriodChildren(
        childrenByParentId.get(task.id) ?? [],
        task,
        year,
        month
      ).length > 0;
      if (hasCoveringPeriod) return summary;
    }

    const amount = task.monthlyAmount ?? task.amount ?? 0;
    getTaskOccurrenceDatesInMonth(task, year, month).forEach((occurrence) => {
      const occurrenceKey = toLocalDateKey(year, month, occurrence.getDate());
      if (isOccurrenceDeleted(task, occurrenceKey)) return;
      summary.planned += amount;
      if (isOccurrencePaid(task, occurrenceKey, year, month)) {
        summary.paid += getOccurrencePaidAmount(task, occurrenceKey, year, month) ?? amount;
      } else {
        summary.remaining += amount;
      }
    });
    return summary;
  }, { planned: 0, paid: 0, remaining: 0 });
}

function isOccurrenceDeleted(task: Task, occurrenceKey: string) {
  return task.deletedOccurrences?.[occurrenceKey] === true;
}

function isOccurrencePaid(task: Task, occurrenceKey: string, year: number, month: number) {
  if (isOccurrenceDeleted(task, occurrenceKey)) return false;
  const monthKey = toMonthKey(year, month);
  return (
    task.paidByOccurrence?.[occurrenceKey] ??
    task.paidByMonth?.[occurrenceKey] ??
    task.paidByMonth?.[monthKey] ??
    false
  );
}

function getOccurrencePaidAmount(task: Task, occurrenceKey: string, year: number, month: number) {
  if (isOccurrenceDeleted(task, occurrenceKey)) return undefined;
  const monthKey = toMonthKey(year, month);
  return task.paidAmounts?.[occurrenceKey] ?? task.paidAmounts?.[monthKey];
}

function parseIsoDateStrict(value?: string): Date | null {
  if (!value || typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if ([year, month, day].some((n) => Number.isNaN(n))) return null;
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) return null;
  return new Date(year, month - 1, day);
}

function toYearMonthKey(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function parseYearMonthKey(key: string): { year: number; month: number } | null {
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (Number.isNaN(year) || Number.isNaN(monthNum) || monthNum < 1 || monthNum > 12) {
    return null;
  }
  return { year, month: monthNum - 1 };
}

function createDueDateAllocation(occurrenceDate: Date, amount: number): Record<string, number> {
  const key = toYearMonthKey(occurrenceDate.getFullYear(), occurrenceDate.getMonth());
  return { [key]: Math.round(amount) };
}

function createCoverageAllocation(
  task: Task,
  occurrenceDate: Date,
  amount: number
): Record<string, number> {
  const roundedAmount = Math.round(amount);
  if (task.coverageType !== 'period') {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const start = parseIsoDateStrict(task.coverageStartDate);
  const end = parseIsoDateStrict(task.coverageEndDate);
  if (!start || !end || end < start) {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const mode = task.allocationMode ?? 'dueDateOnly';
  if (mode === 'dueDateOnly') {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const monthSegments: Array<{ year: number; month: number; days: number }> = [];
  let segmentCursor = new Date(start.getFullYear(), start.getMonth(), 1);

  while (
    segmentCursor.getFullYear() < end.getFullYear() ||
    (segmentCursor.getFullYear() === end.getFullYear() &&
      segmentCursor.getMonth() <= end.getMonth())
  ) {
    const segYear = segmentCursor.getFullYear();
    const segMonth = segmentCursor.getMonth();
    const monthStart = new Date(segYear, segMonth, 1);
    const monthEnd = new Date(segYear, segMonth + 1, 0);
    const rangeStart = start > monthStart ? start : monthStart;
    const rangeEnd = end < monthEnd ? end : monthEnd;
    const msPerDay = 24 * 60 * 60 * 1000;
    const days = Math.floor((rangeEnd.getTime() - rangeStart.getTime()) / msPerDay) + 1;

    if (days > 0) {
      monthSegments.push({ year: segYear, month: segMonth, days });
    }

    segmentCursor = new Date(segYear, segMonth + 1, 1);
  }

  if (monthSegments.length === 0) {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const allocations: Record<string, number> = {};
  if (mode === 'equalMonthlySplit') {
    const monthCount = monthSegments.length;
    const base = Math.floor(roundedAmount / monthCount);
    let assigned = 0;
    monthSegments.forEach((segment, index) => {
      const key = toYearMonthKey(segment.year, segment.month);
      const value = index === monthCount - 1 ? roundedAmount - assigned : base;
      allocations[key] = value;
      assigned += value;
    });
    return allocations;
  }

  // proratedByDays: inclusive day-count based split with last-month remainder correction.
  const totalDays = monthSegments.reduce((sum, segment) => sum + segment.days, 0);
  let assigned = 0;
  monthSegments.forEach((segment, index) => {
    const key = toYearMonthKey(segment.year, segment.month);
    if (index === monthSegments.length - 1) {
      allocations[key] = roundedAmount - assigned;
      return;
    }
    const value = Math.round((roundedAmount * segment.days) / totalDays);
    allocations[key] = value;
    assigned += value;
  });

  return allocations;
}

function buildFinancialAllocationForOccurrence(
  task: Task,
  occurrenceDate: Date,
  plannedAmount: number,
  paidAmount: number | undefined,
  statisticsBasis: StatisticsBasis,
  occurrenceKey: string
): { planned: Record<string, number>; paid: Record<string, number> } | null {
  // Reminder nem pénzügyi tétel.
  if (task.itemType === 'reminder') return null;
  // Törölt előfordulás semmilyen nézetben ne számítson.
  if (isOccurrenceDeleted(task, occurrenceKey)) return null;

  const dueDateTask: Task = {
    ...task,
    coverageType: 'none',
    allocationMode: 'dueDateOnly',
  };
  const basisTask = statisticsBasis === 'coveragePeriod' ? task : dueDateTask;

  return {
    planned: createCoverageAllocation(basisTask, occurrenceDate, plannedAmount),
    paid:
      paidAmount !== undefined
        ? createCoverageAllocation(basisTask, occurrenceDate, paidAmount)
        : createCoverageAllocation(basisTask, occurrenceDate, 0),
  };
}

function areAllocationsEqual(actual: Record<string, number>, expected: Record<string, number>): boolean {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (actualKeys.length !== expectedKeys.length) return false;
  for (let i = 0; i < actualKeys.length; i += 1) {
    if (actualKeys[i] !== expectedKeys[i]) return false;
    if ((actual[actualKeys[i]] ?? 0) !== (expected[expectedKeys[i]] ?? 0)) return false;
  }
  return true;
}

function runCoverageAllocationSelfTests(): Array<{ id: string; pass: boolean; details?: string }> {
  const occurrenceDate = new Date(2026, 2, 5);
  const occurrenceKey = '2026-03-05';
  const baseTask: Task = normalizeTask({
    id: 'coverage-test',
    title: 'Átalány villany',
    itemType: 'payment',
    amount: 45000,
    dueMonth: 2,
    dueDay: 5,
    dueYear: 2026,
    paid: false,
    paidByMonth: {},
    paidByOccurrence: {},
    paidAmounts: {},
    deletedOccurrences: {},
    coverageType: 'period',
    coverageStartDate: '2026-01-18',
    coverageEndDate: '2026-03-17',
    allocationMode: 'proratedByDays',
  });

  const tests: Array<{ id: string; pass: boolean; details?: string }> = [];

  const dueDateResult = buildFinancialAllocationForOccurrence(
    baseTask,
    occurrenceDate,
    45000,
    undefined,
    'dueDate',
    occurrenceKey
  );
  tests.push({
    id: 'A_dueDate',
    pass: !!dueDateResult && areAllocationsEqual(dueDateResult.planned, { '2026-03': 45000 }),
    details: JSON.stringify(dueDateResult?.planned ?? null),
  });

  const equalSplitResult = createCoverageAllocation(
    { ...baseTask, allocationMode: 'equalMonthlySplit' },
    occurrenceDate,
    45000
  );
  tests.push({
    id: 'B_equalMonthlySplit',
    pass: areAllocationsEqual(equalSplitResult, {
      '2026-01': 15000,
      '2026-02': 15000,
      '2026-03': 15000,
    }),
    details: JSON.stringify(equalSplitResult),
  });

  const proratedResult = createCoverageAllocation(
    { ...baseTask, allocationMode: 'proratedByDays' },
    occurrenceDate,
    45000
  );
  tests.push({
    id: 'C_proratedByDays',
    pass: areAllocationsEqual(proratedResult, {
      '2026-01': 10678,
      '2026-02': 21356,
      '2026-03': 12966,
    }),
    details: JSON.stringify(proratedResult),
  });

  const paidDifferentResult = buildFinancialAllocationForOccurrence(
    baseTask,
    occurrenceDate,
    45000,
    47200,
    'coveragePeriod',
    occurrenceKey
  );
  tests.push({
    id: 'D_paidDifferentFromPlanned',
    pass:
      !!paidDifferentResult &&
      areAllocationsEqual(paidDifferentResult.planned, {
        '2026-01': 10678,
        '2026-02': 21356,
        '2026-03': 12966,
      }) &&
      areAllocationsEqual(paidDifferentResult.paid, {
        '2026-01': 11200,
        '2026-02': 22400,
        '2026-03': 13600,
      }),
    details: JSON.stringify(paidDifferentResult),
  });

  const deletedTask: Task = {
    ...baseTask,
    deletedOccurrences: { [occurrenceKey]: true },
  };
  const deletedResult = buildFinancialAllocationForOccurrence(
    deletedTask,
    occurrenceDate,
    45000,
    undefined,
    'coveragePeriod',
    occurrenceKey
  );
  tests.push({
    id: 'E_deletedOccurrenceExcluded',
    pass: deletedResult === null,
  });

  const reminderTask: Task = {
    ...baseTask,
    itemType: 'reminder',
    amount: 45000,
  };
  const reminderResult = buildFinancialAllocationForOccurrence(
    reminderTask,
    occurrenceDate,
    45000,
    undefined,
    'coveragePeriod',
    occurrenceKey
  );
  tests.push({
    id: 'F_reminderExcluded',
    pass: reminderResult === null,
  });

  const legacyTask: Task = {
    ...baseTask,
    title: 'Internet',
    coverageType: 'none',
    coverageStartDate: undefined,
    coverageEndDate: undefined,
    allocationMode: 'dueDateOnly',
  };
  const legacyResult = buildFinancialAllocationForOccurrence(
    legacyTask,
    occurrenceDate,
    21300,
    undefined,
    'coveragePeriod',
    occurrenceKey
  );
  tests.push({
    id: 'G_legacyCoverageNoneFallback',
    pass: !!legacyResult && areAllocationsEqual(legacyResult.planned, { '2026-03': 21300 }),
    details: JSON.stringify(legacyResult?.planned ?? null),
  });

  return tests;
}

function runMonthlyBillSummarySelfTests(): Array<{ id: string; pass: boolean; details?: string }> {
  const monthlyTask: Task = normalizeTask({
    id: 'monthly-summary-test',
    title: 'Teszt havi számla',
    itemType: 'payment',
    amount: 10000,
    dueMonth: 0,
    dueDay: 10,
    dueYear: 2026,
    recurrence: 'havi',
    paid: false,
    paidByMonth: {},
    paidByOccurrence: { '2026-08-10': true },
    paidAmounts: { '2026-08-10': 12000 },
    deletedOccurrences: {},
  });
  const paidSummary = calculateMonthlyBillSummary([monthlyTask], 2026, 7);
  const futureSummary = calculateMonthlyBillSummary([{ ...monthlyTask, dueYear: 2027 }], 2026, 7);
  const deletedSummary = calculateMonthlyBillSummary([{
    ...monthlyTask,
    paidByOccurrence: {},
    paidAmounts: {},
    deletedOccurrences: { '2026-08-10': true },
  }], 2026, 7);
  const quarterlySummary = calculateMonthlyBillSummary([{
    ...monthlyTask,
    recurrence: 'negyedéves',
    dueMonth: 1,
    dueYear: 2026,
    paidByOccurrence: {},
    paidAmounts: {},
  }], 2026, 4);
  const periodChild = normalizeTask({
    ...monthlyTask,
    id: 'monthly-summary-period-child',
    parentTaskId: monthlyTask.id,
    recurrence: undefined,
    dueMonth: 7,
    endDueMonth: 7,
    paidByMonth: { '2026-08': true },
    paidByOccurrence: { '2026-08-10': true },
    paidAmounts: { '2026-08-10': 10000 },
  });
  const coveredSummary = calculateMonthlyBillSummary([
    { ...monthlyTask, paidByOccurrence: {}, paidAmounts: {} },
    periodChild,
  ], 2026, 7);
  const partialFinalMonthChild = normalizeTask({
    ...periodChild,
    id: 'partial-final-month-child',
    dueMonth: 0,
    dueDay: 15,
    endDueMonth: 1,
    endDueDay: 10,
    paidByMonth: { '2026-01': true, '2026-02': true },
    paidByOccurrence: { '2026-01-15': true, '2026-02-15': true },
    paidAmounts: { '2026-01-15': 5000, '2026-02-15': 5000 },
  });

  return [
    {
      id: 'H_paidBillRemainsInMonthlyTotal',
      pass: paidSummary.planned === 10000 && paidSummary.paid === 12000 && paidSummary.remaining === 0,
      details: JSON.stringify(paidSummary),
    },
    {
      id: 'I_futureMonthlyBillExcluded',
      pass: futureSummary.planned === 0 && futureSummary.paid === 0 && futureSummary.remaining === 0,
      details: JSON.stringify(futureSummary),
    },
    {
      id: 'J_deletedOccurrenceExcludedFromSummary',
      pass: deletedSummary.planned === 0 && deletedSummary.remaining === 0,
      details: JSON.stringify(deletedSummary),
    },
    {
      id: 'K_quarterlyCadenceRespected',
      pass: quarterlySummary.planned === 10000 && quarterlySummary.remaining === 10000,
      details: JSON.stringify(quarterlySummary),
    },
    {
      id: 'K2_periodChildOwnsCoveredMonthWithoutDoubleCounting',
      pass: coveredSummary.planned === 10000 && coveredSummary.paid === 10000 && coveredSummary.remaining === 0,
      details: JSON.stringify(coveredSummary),
    },
    {
      id: 'K3_partialFinalMonthStillBelongsToPeriodChild',
      pass:
        getCoveringPeriodChildren([monthlyTask, partialFinalMonthChild], monthlyTask, 2026, 1).length === 1 &&
        getCoveringPeriodChildren([
          monthlyTask,
          { ...partialFinalMonthChild, deletedOccurrences: { '2026-02-15': true } },
        ], monthlyTask, 2026, 1).length === 0,
    },
  ];
}

function runPaymentRecurrenceSelfTests(): Array<{ id: string; pass: boolean; details?: string }> {
  const annualTask = normalizeTask({
    id: 'annual-visibility-test',
    title: 'Éves súlyadó teszt',
    itemType: 'payment',
    amount: 50000,
    dueMonth: 2,
    dueDay: 15,
    dueYear: 2026,
    recurrence: 'éves',
    annualVisibleFromMonth: 0,
    paid: false,
    paidByMonth: { '2026-03': true },
    paidByOccurrence: { '2026-03-15': true },
    paidAtByOccurrence: { '2026-03-15': '2026-02-10T10:00:00.000Z' },
    paidAmounts: { '2026-03-15': 50000 },
    deletedOccurrences: {},
  });
  const januaryStatus = getTaskActivityStatus(annualTask, new Date(2027, 0, 10));
  const februaryStatus = getTaskActivityStatus(annualTask, new Date(2027, 1, 10));
  const beforeStartStatus = getTaskActivityStatus(annualTask, new Date(2026, 11, 10));
  const paidNextYearTask = normalizeTask({
    ...annualTask,
    paidByMonth: { ...annualTask.paidByMonth, '2027-03': true },
    paidByOccurrence: { ...annualTask.paidByOccurrence, '2027-03-15': true },
    paidAtByOccurrence: {
      ...annualTask.paidAtByOccurrence,
      '2027-03-15': '2027-01-20T10:00:00.000Z',
    },
  });
  const paidNextYearStatus = getTaskActivityStatus(paidNextYearTask, new Date(2027, 1, 10));

  const legacyRecurringPaid = normalizeTask({
    id: 'legacy-recurring-paid-test',
    title: 'Régi éves tétel',
    itemType: 'payment',
    dueMonth: 2,
    dueDay: 15,
    dueYear: 2026,
    recurrence: 'éves',
    annualDisplayMonths: [0],
    paid: true,
    paidByMonth: {},
    paidByOccurrence: {},
    paidAmounts: {},
    deletedOccurrences: {},
  });

  const occurrenceKey = '2026-03-15';
  const initiallyPaidOneOff = normalizeTask({
    id: 'initial-paid-dot-test',
    title: 'Kezdetben fizetett',
    itemType: 'payment',
    amount: 25000,
    dueMonth: 2,
    dueDay: 15,
    dueYear: 2026,
    paid: true,
    paidByMonth: { '2026-03': true },
    paidByOccurrence: { [occurrenceKey]: true },
    paidAmounts: {},
    deletedOccurrences: {},
  });
  const laterPaidOneOff = normalizeTask({
    ...initiallyPaidOneOff,
    id: 'later-paid-dot-test',
    paid: false,
  });
  const reopenedOneOff = toggleTaskPaidOccurrence(initiallyPaidOneOff, 2026, 2);
  const monthOnlyReminder = normalizeTask({
    id: 'month-only-reminder-test',
    title: 'Régi havi emlékeztető',
    itemType: 'reminder',
    dueMonth: 2,
    dueDay: 15,
    dueYear: 2026,
    recurrence: 'havi',
    paid: false,
    paidByMonth: { '2026-03': true },
    paidByOccurrence: {},
    paidAmounts: {},
    deletedOccurrences: {},
  });
  const reopenedMonthOnlyReminder = toggleTaskPaidOccurrence(monthOnlyReminder, 2026, 2);
  const implicitAmountTask = materializeMissingPaidAmounts({
    ...initiallyPaidOneOff,
    paidAmounts: {},
  });
  const legacyOneOffPaid = normalizeTask({
    ...initiallyPaidOneOff,
    id: 'legacy-one-off-paid-test',
    paid: true,
    paidByMonth: {},
    paidByOccurrence: {},
  });
  const legacyNonAnchorAnnual = normalizeTask({
    ...annualTask,
    id: 'legacy-non-anchor-annual-test',
    paidByMonth: { '2026-02': true },
    paidByOccurrence: { '2026-02-01': true },
    paidAmounts: { '2026-02-01': 47500 },
    paidAtByOccurrence: { '2026-02-01': '2026-02-01T10:00:00.000Z' },
  });
  const quarterlyTask = normalizeTask({
    id: 'quarterly-anchor-test',
    title: 'Negyedéves teszt',
    itemType: 'payment',
    dueMonth: 1,
    dueDay: 10,
    dueYear: 2026,
    recurrence: 'negyedéves',
    paid: false,
    paidByMonth: {},
    paidByOccurrence: {},
    paidAmounts: {},
    deletedOccurrences: {},
  });
  const paidQuarterlyTask = toggleTaskPaidOccurrence(quarterlyTask, 2026, 5);
  const endedAnnualTask = normalizeTask({
    ...annualTask,
    id: 'ended-annual-test',
    endDueMonth: 2,
    endDueDay: 31,
    endDueYear: 2026,
  });
  const monthlyWithOldArrears = normalizeTask({
    id: 'old-arrears-test',
    title: 'Régi elmaradás teszt',
    itemType: 'payment',
    dueMonth: 0,
    dueDay: 10,
    dueYear: 2026,
    recurrence: 'havi',
    paid: false,
    paidByMonth: { '2026-02': true, '2026-03': true },
    paidByOccurrence: { '2026-02-10': true, '2026-03-10': true },
    paidAmounts: {},
    deletedOccurrences: {},
  });
  const oldArrearsReference = getReferenceOccurrenceDateForActivity(
    monthlyWithOldArrears,
    new Date(2026, 2, 20)
  );

  const monthlyPeriodStartTask = normalizeTask({
    id: 'monthly-period-start-test',
    title: 'Havi időszakkezdés teszt',
    itemType: 'payment',
    amount: 10000,
    dueMonth: 0,
    dueDay: 15,
    dueYear: 2026,
    recurrence: 'havi',
    reappearanceMode: 'periodStart',
    paid: false,
    paidByMonth: { '2026-01': true },
    paidByOccurrence: { '2026-01-15': true },
    paidAmounts: { '2026-01-15': 10000 },
    paidAtByOccurrence: { '2026-01-15': '2026-01-12T10:00:00.000Z' },
    deletedOccurrences: {},
  });
  const monthlyBeforePeriodStart = getTaskActivityStatus(monthlyPeriodStartTask, new Date(2026, 0, 31));
  const monthlyAtPeriodStart = getTaskActivityStatus(monthlyPeriodStartTask, new Date(2026, 1, 1));
  const monthlyDaysBeforeTask = normalizeTask({
    ...monthlyPeriodStartTask,
    id: 'monthly-days-before-test',
    reappearanceMode: 'daysBeforeDue',
    predictiveWindowDays: 7,
  });
  const monthlyBeforeLeadWindow = getTaskActivityStatus(monthlyDaysBeforeTask, new Date(2026, 1, 7));
  const monthlyAtLeadWindow = getTaskActivityStatus(monthlyDaysBeforeTask, new Date(2026, 1, 8));
  const quarterlyPeriodStartTask = normalizeTask({
    id: 'quarterly-period-start-test',
    title: 'Negyedéves időszakkezdés teszt',
    itemType: 'payment',
    amount: 30000,
    dueMonth: 1,
    dueDay: 10,
    dueYear: 2026,
    recurrence: 'negyedéves',
    reappearanceMode: 'periodStart',
    paid: false,
    paidByMonth: { '2026-02': true },
    paidByOccurrence: { '2026-02-10': true },
    paidAmounts: { '2026-02-10': 30000 },
    paidAtByOccurrence: { '2026-02-10': '2026-02-05T10:00:00.000Z' },
    deletedOccurrences: {},
  });
  const quarterlyBeforePeriodStart = getTaskActivityStatus(quarterlyPeriodStartTask, new Date(2026, 3, 30));
  const quarterlyAtPeriodStart = getTaskActivityStatus(quarterlyPeriodStartTask, new Date(2026, 4, 1));
  const annualDaysBeforeTask = normalizeTask({
    ...annualTask,
    id: 'annual-days-before-test',
    reappearanceMode: 'daysBeforeDue',
    predictiveWindowDays: 30,
  });
  const annualBeforeLeadWindow = getTaskActivityStatus(annualDaysBeforeTask, new Date(2027, 1, 12));
  const annualAtLeadWindow = getTaskActivityStatus(annualDaysBeforeTask, new Date(2027, 1, 13));
  const annualCalendarFirstVisibleMonth = getAnnualCalendarFirstVisibleMonth(annualDaysBeforeTask, 2027);
  const januaryAnnualDaysBeforeTask = normalizeTask({
    ...annualDaysBeforeTask,
    id: 'annual-cross-year-calendar-test',
    dueMonth: 0,
    dueDay: 15,
    dueYear: 2027,
    paidByMonth: {},
    paidByOccurrence: {},
    paidAmounts: {},
    paidAtByOccurrence: {},
  });
  const crossYearCalendarOccurrence = getAnnualCalendarOccurrenceYear(
    januaryAnnualDaysBeforeTask,
    2026,
    11,
    new Date(2026, 7, 23)
  );
  const reopenedMonthlyPeriod = toggleTaskPaidOccurrence(monthlyPeriodStartTask, 2026, 0);
  const legacyPredictiveTask = normalizeTask({
    ...monthlyPeriodStartTask,
    id: 'legacy-predictive-migration-test',
    reappearanceMode: undefined,
    predictiveWindowDays: 5,
  });

  return [
    {
      id: 'L_annualVisibleFromJanuaryPersistsIntoFebruary',
      pass: januaryStatus === 'upcoming' && februaryStatus === 'upcoming',
      details: JSON.stringify({ januaryStatus, februaryStatus }),
    },
    {
      id: 'M_paidAnnualHiddenUntilNextStartMonth',
      pass: beforeStartStatus === 'background' && paidNextYearStatus === 'background',
      details: JSON.stringify({ beforeStartStatus, paidNextYearStatus }),
    },
    {
      id: 'N_legacyRecurringPaidMigratesToSingleYear',
      pass:
        legacyRecurringPaid.paid === false &&
        isAnnualTaskPaidForYear(legacyRecurringPaid, 2026) &&
        !isAnnualTaskPaidForYear(legacyRecurringPaid, 2027) &&
        getAnnualVisibleFromMonth(legacyRecurringPaid) === 0,
    },
    {
      id: 'O_paidDotUsesOccurrenceForBothCreationPaths',
      pass:
        isOccurrencePaid(initiallyPaidOneOff, occurrenceKey, 2026, 2) &&
        isOccurrencePaid(laterPaidOneOff, occurrenceKey, 2026, 2) &&
        isOccurrencePaid(legacyOneOffPaid, occurrenceKey, 2026, 2),
    },
    {
      id: 'O2_teendokUndoRestoresIncompleteState',
      pass:
        !isOccurrencePaid(reopenedOneOff, occurrenceKey, 2026, 2) &&
        !hasTaskOccurrenceHistory(reopenedOneOff),
    },
    {
      id: 'O3_monthOnlyReminderCanBeUndone',
      pass: !isOccurrencePaid(reopenedMonthOnlyReminder, occurrenceKey, 2026, 2),
    },
    {
      id: 'O4_implicitHistoricalAmountIsMaterializedBeforeEdit',
      pass: implicitAmountTask.paidAmounts?.[occurrenceKey] === initiallyPaidOneOff.amount,
    },
    {
      id: 'P_legacyAnnualNonAnchorPaymentMigrates',
      pass:
        isAnnualTaskPaidForYear(legacyNonAnchorAnnual, 2026) &&
        legacyNonAnchorAnnual.paidAmounts?.[occurrenceKey] === 47500 &&
        legacyNonAnchorAnnual.paidAtByOccurrence?.[occurrenceKey] === '2026-02-01T10:00:00.000Z',
    },
    {
      id: 'Q_quarterlyPaymentUsesCurrentCycleAnchor',
      pass:
        isOccurrencePaid(paidQuarterlyTask, '2026-05-10', 2026, 4) &&
        !isOccurrencePaid(paidQuarterlyTask, '2026-02-10', 2026, 1),
    },
    {
      id: 'R_endedAnnualSeriesDoesNotRestart',
      pass: getNextOccurrenceDate(endedAnnualTask, new Date(2026, 2, 15)) === null,
    },
    {
      id: 'S_oldestUnpaidOccurrenceRemainsVisible',
      pass:
        oldArrearsReference?.getFullYear() === 2026 &&
        oldArrearsReference?.getMonth() === 0 &&
        oldArrearsReference?.getDate() === 10,
    },
    {
      id: 'T_monthlyPeriodStartBoundary',
      pass: monthlyBeforePeriodStart === 'background' && monthlyAtPeriodStart === 'upcoming',
      details: JSON.stringify({ monthlyBeforePeriodStart, monthlyAtPeriodStart }),
    },
    {
      id: 'U_monthlyDaysBeforeBoundary',
      pass: monthlyBeforeLeadWindow === 'background' && monthlyAtLeadWindow === 'upcoming',
      details: JSON.stringify({ monthlyBeforeLeadWindow, monthlyAtLeadWindow }),
    },
    {
      id: 'V_quarterlyPeriodStartBoundary',
      pass: quarterlyBeforePeriodStart === 'background' && quarterlyAtPeriodStart === 'upcoming',
      details: JSON.stringify({ quarterlyBeforePeriodStart, quarterlyAtPeriodStart }),
    },
    {
      id: 'W_annualDaysBeforeIgnoresVisibleMonth',
      pass:
        annualBeforeLeadWindow === 'background' &&
        annualAtLeadWindow === 'upcoming' &&
        annualCalendarFirstVisibleMonth === 1,
      details: JSON.stringify({
        annualBeforeLeadWindow,
        annualAtLeadWindow,
        annualCalendarFirstVisibleMonth,
      }),
    },
    {
      id: 'X_recurringUndoRemovesSettlementDetails',
      pass:
        !isOccurrencePaid(reopenedMonthlyPeriod, '2026-01-15', 2026, 0) &&
        reopenedMonthlyPeriod.paidAmounts?.['2026-01-15'] === undefined &&
        reopenedMonthlyPeriod.paidAtByOccurrence?.['2026-01-15'] === undefined &&
        getTaskActivityStatus(reopenedMonthlyPeriod, new Date(2026, 0, 20)) === 'late',
    },
    {
      id: 'W2_annualLeadWindowCanStartInPreviousCalendarYear',
      pass: crossYearCalendarOccurrence === 2027,
      details: JSON.stringify({ crossYearCalendarOccurrence }),
    },
    {
      id: 'Y_legacyPredictiveWindowMigratesToDaysBeforeDue',
      pass:
        legacyPredictiveTask.reappearanceMode === 'daysBeforeDue' &&
        legacyPredictiveTask.predictiveWindowDays === 5,
    },
    {
      id: 'Z_calendarVisibilityOnlyChangesSettledOccurrences',
      pass:
        getCalendarOccurrencePresentation(false, 'hideUntilNext') === 'normal' &&
        getCalendarOccurrencePresentation(true, 'hideUntilNext') === 'hidden' &&
        getCalendarOccurrencePresentation(true, 'dimInCalendar') === 'dimmed' &&
        getCalendarOccurrencePresentation(true, 'alwaysShow') === 'normal',
    },
    {
      id: 'Z2_onlyCurrentStatusesAppearInActiveList',
      pass:
        isTaskVisibleInActiveList('late') &&
        isTaskVisibleInActiveList('active') &&
        isTaskVisibleInActiveList('upcoming') &&
        !isTaskVisibleInActiveList('background') &&
        !isTaskVisibleInActiveList('settled'),
    },
  ];
}

function getTaskYear(task: Task, refDate: Date): number {
  // Ha az évet kifejezetten megadták, használd azt
  if (task.dueYear) return task.dueYear;

  const currentYear = refDate.getFullYear();
  const currentMonth = refDate.getMonth();
  // Tasks have no stored year; place them in the nearest occurrence within the rolling window.
  return task.dueMonth < currentMonth ? currentYear + 1 : currentYear;
}

function toDateOnly(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function defaultPredictiveWindowDays(recurrence?: Task['recurrence']): number {
  const map: Record<NonNullable<Task['recurrence']>, number> = {
    napi: 1,
    heti: 3,
    havi: 7,
    negyedéves: 14,
    féléves: 21,
    éves: 30,
  };
  if (!recurrence) return 7;
  return map[recurrence] ?? 7;
}

function getOccurrenceRevealDate(task: Task, occurrenceDate: Date): Date {
  const occurrenceDay = toDateOnly(occurrenceDate);

  if (!task.recurrence) {
    const revealDate = new Date(occurrenceDay);
    revealDate.setDate(
      revealDate.getDate() - (task.predictiveWindowDays ?? defaultPredictiveWindowDays())
    );
    return revealDate;
  }

  const mode = task.reappearanceMode ??
    (task.predictiveWindowDays !== undefined ? 'daysBeforeDue' : 'periodStart');
  if (mode === 'daysBeforeDue') {
    const revealDate = new Date(occurrenceDay);
    revealDate.setDate(
      revealDate.getDate() - (task.predictiveWindowDays ?? defaultPredictiveWindowDays(task.recurrence))
    );
    return revealDate;
  }

  if (task.recurrence === 'napi') return occurrenceDay;
  if (task.recurrence === 'heti') {
    const monday = new Date(occurrenceDay);
    const daysSinceMonday = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - daysSinceMonday);
    return monday;
  }
  if (task.recurrence === 'éves') {
    return new Date(occurrenceDay.getFullYear(), getAnnualVisibleFromMonth(task), 1);
  }
  return new Date(occurrenceDay.getFullYear(), occurrenceDay.getMonth(), 1);
}

function getOccurrenceActivityStatus(task: Task, occurrenceDate: Date, today: Date): ActivityStatus | null {
  const occurrenceDay = toDateOnly(occurrenceDate);
  const todayDay = toDateOnly(today);
  const occurrenceKey = toLocalDateKey(occurrenceDay.getFullYear(), occurrenceDay.getMonth(), occurrenceDay.getDate());

  if (isOccurrenceDeleted(task, occurrenceKey)) return null;

  const coveringChildren = getCoveringPeriodChildren(
    taskStatusSnapshot,
    task,
    occurrenceDay.getFullYear(),
    occurrenceDay.getMonth()
  );
  const settlementTask = coveringChildren.length === 1 ? coveringChildren[0] : task;
  const settlementKey = settlementTask.id === task.id
    ? occurrenceKey
    : getTaskOccurrenceKey(settlementTask, occurrenceDay.getFullYear(), occurrenceDay.getMonth());
  const settled = task.recurrence === 'éves'
    ? isAnnualTaskPaidForYear(task, occurrenceDay.getFullYear())
    : coveringChildren.length > 1
      ? false
      : isOccurrencePaid(
          settlementTask,
          settlementKey,
          occurrenceDay.getFullYear(),
          occurrenceDay.getMonth()
        );
  if (settled) return 'settled';

  const diffDays = Math.round((occurrenceDay.getTime() - todayDay.getTime()) / 86_400_000);
  if (diffDays < 0) return 'late';
  if (diffDays === 0) return 'active';

  if (todayDay.getTime() >= getOccurrenceRevealDate(task, occurrenceDay).getTime()) return 'upcoming';

  return 'background';
}

function getNextOccurrenceDate(task: Task, occurrenceDate: Date): Date | null {
  if (!task.recurrence) return null;

  let next: Date;
  if (task.recurrence === 'napi') {
    next = new Date(occurrenceDate);
    next.setDate(next.getDate() + 1);
  } else if (task.recurrence === 'heti') {
    next = new Date(occurrenceDate);
    next.setDate(next.getDate() + 7);
  } else {
    const monthIncrement = task.recurrence === 'havi' ? 1 : task.recurrence === 'negyedéves' ? 3 : task.recurrence === 'féléves' ? 6 : 12;
    const nextYear = occurrenceDate.getFullYear();
    const nextMonthBase = occurrenceDate.getMonth() + monthIncrement;
    const normalizedYear = nextYear + Math.floor(nextMonthBase / 12);
    const normalizedMonth = ((nextMonthBase % 12) + 12) % 12;
    const nextDay = resolveOccurrenceDay(task, normalizedYear, normalizedMonth);
    next = new Date(normalizedYear, normalizedMonth, nextDay);
  }

  if (task.endDueMonth !== undefined) {
    const endYear = task.endDueYear ?? task.dueYear ?? occurrenceDate.getFullYear();
    const daysInEndMonth = new Date(endYear, task.endDueMonth + 1, 0).getDate();
    const endDay = Math.max(1, Math.min(task.endDueDay ?? daysInEndMonth, daysInEndMonth));
    if (next.getTime() > new Date(endYear, task.endDueMonth, endDay, 23, 59, 59).getTime()) return null;
  }

  return next;
}

function getReferenceOccurrenceDateForActivity(task: Task, today: Date): Date | null {
  const todayDay = toDateOnly(today);
  const startYear = task.dueYear ?? todayDay.getFullYear();
  const startMonth = task.dueMonth;
  const startDay = resolveOccurrenceDay(task, startYear, startMonth);
  const startDate = new Date(startYear, startMonth, startDay);

  if (!task.recurrence) {
    const startKey = toLocalDateKey(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    return isOccurrenceDeleted(task, startKey) ? null : startDate;
  }

  let current = new Date(startDate);
  let prev: Date | null = null;
  let guard = 0;

  while (current.getTime() <= todayDay.getTime() && guard < 5000) {
    const currentStatus = getOccurrenceActivityStatus(task, current, todayDay);
    // A legrégebbi rendezetlen előfordulás nem tűnhet el attól, hogy egy
    // későbbi hónapot már rendeztek.
    if (currentStatus === 'late' || currentStatus === 'active' || currentStatus === 'upcoming') {
      return current;
    }
    prev = new Date(current);
    const next = getNextOccurrenceDate(task, current);
    if (!next) break;
    current = next;
    guard += 1;
  }

  if (!prev) {
    let probe: Date | null = current;
    let probeGuard = 0;
    while (probe && probeGuard < 5000) {
      const probeStatus = getOccurrenceActivityStatus(task, probe, todayDay);
      if (probeStatus !== null) return probe;
      probe = getNextOccurrenceDate(task, probe);
      probeGuard += 1;
    }
    return null;
  }

  const prevStatus = getOccurrenceActivityStatus(task, prev, todayDay);
  if (prevStatus === 'late' || prevStatus === 'active' || prevStatus === 'upcoming') {
    return prev;
  }

  let probe: Date | null = current;
  let probeGuard = 0;
  while (probe && probeGuard < 5000) {
    const probeStatus = getOccurrenceActivityStatus(task, probe, todayDay);
    if (probeStatus !== null) {
      // A következő ciklus távoli, háttérállapotánál még a legutóbbi rendezett
      // előfordulást mutatjuk. Amint a következő ciklus aktuálissá válik,
      // automatikusan arra vált a kártya és a pont ismét üres lesz.
      if (prevStatus === 'settled' && probeStatus === 'background') return prev;
      return probe;
    }
    probe = getNextOccurrenceDate(task, probe);
    probeGuard += 1;
  }

  return prevStatus === 'settled' ? prev : null;
}

function getTaskActivitySnapshot(task: Task, today: Date): {
  activityStatus: ActivityStatus;
  occurrenceDate: Date;
} | null {
  const todayDay = toDateOnly(today);
  const referenceDate = getReferenceOccurrenceDateForActivity(task, todayDay);
  if (!referenceDate) return null;
  const status = getOccurrenceActivityStatus(task, referenceDate, todayDay);
  if (status === null) return null;

  // Ha már rendezett egy előfordulás, de a következő ciklus még nem esedékes,
  // akkor háttérbe tesszük a taskot.
  if (status === 'settled' && task.recurrence) {
    let next = getNextOccurrenceDate(task, referenceDate);
    let nextStatus: ActivityStatus | null = next ? getOccurrenceActivityStatus(task, next, todayDay) : null;

    while (next && nextStatus === null) {
      next = getNextOccurrenceDate(task, next);
      nextStatus = next ? getOccurrenceActivityStatus(task, next, todayDay) : null;
    }

    if (!next || nextStatus === null) {
      return { activityStatus: 'settled', occurrenceDate: referenceDate };
    }
    if (nextStatus === 'upcoming' || nextStatus === 'active' || nextStatus === 'late') {
      return { activityStatus: nextStatus, occurrenceDate: next };
    }
    return { activityStatus: 'background', occurrenceDate: referenceDate };
  }

  return { activityStatus: status, occurrenceDate: referenceDate };
}

function getTaskActivityStatus(task: Task, today: Date): ActivityStatus | null {
  return getTaskActivitySnapshot(task, today)?.activityStatus ?? null;
}

function isTaskVisibleInActiveList(status: ActivityStatus): boolean {
  return status === 'late' || status === 'active' || status === 'upcoming';
}

function getCalendarOccurrencePresentation(
  isSettledOccurrence: boolean,
  mode: VisibilityModeAfterPaid
): 'hidden' | 'dimmed' | 'normal' {
  if (!isSettledOccurrence) return 'normal';
  if (mode === 'hideUntilNext') return 'hidden';
  if (mode === 'dimInCalendar') return 'dimmed';
  return 'normal';
}

function activityStatusLabel(status: ActivityStatus): string {
  const map: Record<ActivityStatus, string> = {
    late: 'Lejárt',
    active: 'Aktív',
    upcoming: 'Közelgő',
    settled: 'Rendezett',
    background: 'Háttérben',
  };
  return map[status];
}

function activityStatusTone(status: ActivityStatus): DueStatus['tone'] {
  const map: Record<ActivityStatus, DueStatus['tone']> = {
    late: 'danger',
    active: 'accent',
    upcoming: 'warning',
    background: 'muted',
    settled: 'success',
  };
  return map[status];
}

function getDueStatus(task: Task, refDate: Date): DueStatus {
  // Emlékeztető típusok speciális kezelése
  if (task.itemType === 'reminder') {
    const occurrenceKey = getTaskOccurrenceKey(task, refDate.getFullYear(), refDate.getMonth());
    const completed = task.paidByOccurrence?.[occurrenceKey] === true;
    return completed ? { label: 'Teljesített', tone: 'success' } : { label: 'Függőben', tone: 'default' };
  }

  if (task.paid) return { label: 'Fizetve', tone: 'success' };

  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());

  // Havi tételek: esedékesség az aktuális hónapban, és prior hónapok elmaradása késés
  if (task.recurrence === 'havi') {
    const dueDate = new Date(refDate.getFullYear(), refDate.getMonth(), task.dueDay ?? 15);
    const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);

    const startYear = task.dueYear ?? refDate.getFullYear();
    const startMonth = task.dueMonth;
    const currentIdx = refDate.getFullYear() * 12 + refDate.getMonth();
    const startIdx = startYear * 12 + startMonth;
    if (currentIdx >= startIdx) {
      // ha bármely korábbi hónap nincs fizetve (se az alaptétel, se intervallum gyerek), az késés
      if (currentIdx > startIdx) {
        for (let idx = startIdx; idx < currentIdx; idx++) {
          const y = Math.floor(idx / 12);
          const m = idx % 12;
          const key = getTaskOccurrenceKey(task, y, m);
          const basePaid = isOccurrencePaid(task, key, y, m);
          // Nézzük, van-e intervallum gyerek ami lefedi ezt a hónapot
          const hasIntervalChild = getCoveringPeriodChildren(taskStatusSnapshot, task, y, m).some((child) =>
            isOccurrencePaid(child, getTaskOccurrenceKey(child, y, m), y, m)
          );
          if (!basePaid && !hasIntervalChild) {
            return { label: 'Késés', tone: 'danger' };
          }
        }
      }

      // aktuális hónap kifizetve vagy határidő előtt: rendben
      const currentKey = getTaskOccurrenceKey(task, refDate.getFullYear(), refDate.getMonth());
      if (isOccurrencePaid(task, currentKey, refDate.getFullYear(), refDate.getMonth())) return { label: 'Rendben', tone: 'success' };
      // Nézzük, van-e intervallum gyerek ami lefedi az aktuális hónapot
      const hasCurrentIntervalChild = getCoveringPeriodChildren(
        taskStatusSnapshot,
        task,
        refDate.getFullYear(),
        refDate.getMonth()
      ).some((child) => isOccurrencePaid(
        child,
        getTaskOccurrenceKey(child, refDate.getFullYear(), refDate.getMonth()),
        refDate.getFullYear(),
        refDate.getMonth()
      ));
      if (hasCurrentIntervalChild) return { label: 'Rendben', tone: 'success' };
      if (diffDays >= 0) return { label: 'Rendben', tone: 'success' }; // határidőig zöld
      return { label: 'Késés', tone: 'danger' }; // határidő után piros
    }

    // ha még a kezdő dátum előtt vagyunk
    return { label: 'Esedékes', tone: 'muted' };
  }

  // Negyedéves/féléves/éves: a legutóbbi esedékesség státuszát nézzük
  if (task.recurrence && ['negyedéves', 'féléves', 'éves'].includes(task.recurrence)) {
    const increment = task.recurrence === 'negyedéves' ? 3 : task.recurrence === 'féléves' ? 6 : 12;
    const startYear = task.dueYear ?? refDate.getFullYear();
    const startIdx = startYear * 12 + task.dueMonth;
    const currentIdx = refDate.getFullYear() * 12 + refDate.getMonth();

    // Még a start előtt vagyunk
    if (currentIdx < startIdx) {
      const dueDate = new Date(startYear, task.dueMonth, task.dueDay ?? 15);
      const diff = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);
      if (diff <= 7) return { label: 'Hamarosan', tone: 'warning' };
      return { label: 'Esedékes', tone: 'muted' };
    }

    const steps = Math.floor((currentIdx - startIdx) / increment);
    const latestDueIdx = startIdx + steps * increment; // utolsó esedékesség eddig
    const dueY = Math.floor(latestDueIdx / 12);
    const dueM = latestDueIdx % 12;
    const key = getTaskOccurrenceKey(task, dueY, dueM);
    const paid = isOccurrencePaid(task, key, dueY, dueM);

    const dueDate = new Date(dueY, dueM, task.dueDay ?? 15);
    const diff = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);

    if (!paid) {
      if (diff < 0) return { label: 'Késés', tone: 'danger' };
      if (diff <= 7) return { label: 'Hamarosan', tone: 'warning' };
      return { label: 'Esedékes', tone: 'muted' };
    }

    // Fizetve a legutóbbi esedékességig: rendben
    return { label: 'Rendben', tone: 'success' };
  }

  // Nem ismétlődő / egyéb tételek
  const dueYear = getTaskYear(task, refDate);
  const dueDate = new Date(dueYear, task.dueMonth, task.dueDay ?? 15);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);

  const key = getTaskOccurrenceKey(task, dueYear, task.dueMonth);
  if (isOccurrencePaid(task, key, dueYear, task.dueMonth)) return { label: 'Rendben', tone: 'success' };

  if (diffDays < 0) return { label: 'Késés', tone: 'danger' };
  if (diffDays <= 7) return { label: 'Hamarosan', tone: 'warning' };
  return { label: 'Esedékes', tone: 'muted' };
}

function pillTone(tone: DueStatus['tone']) {
  const map: Record<DueStatus['tone'], { backgroundColor: string; borderColor: string; color: string }> = {
    danger: { backgroundColor: 'rgba(239,68,68,0.15)', borderColor: '#ef4444', color: '#fecdd3' },
    warning: { backgroundColor: 'rgba(245,158,11,0.15)', borderColor: '#f59e0b', color: '#fef3c7' },
    muted: { backgroundColor: 'rgba(148,163,184,0.15)', borderColor: '#94a3b8', color: '#e2e8f0' },
    accent: { backgroundColor: 'rgba(94,234,212,0.14)', borderColor: colors.accent, color: '#ccfbf1' },
    success: { backgroundColor: 'rgba(52,211,153,0.15)', borderColor: '#34d399', color: '#d1fae5' },
    default: { backgroundColor: 'rgba(148,163,184,0.15)', borderColor: '#94a3b8', color: '#e2e8f0' },
  };
  return map[tone];
}

const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: 'transparent',
  },
};

const styles = StyleSheet.create({
  background: {
    position: 'absolute',
    inset: 0,
  },
  storageWriteBanner: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    zIndex: 100,
    elevation: 20,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 13,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.48)',
    backgroundColor: 'rgba(38, 29, 12, 0.98)',
  },
  storageWriteBannerCopy: {
    flex: 1,
    minWidth: 0,
  },
  storageWriteBannerTitle: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  storageWriteBannerText: {
    color: colors.text,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  container: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  sceneContainer: {
    overflow: 'hidden',
  },
  scene: {
    flex: 1,
    overflow: 'hidden',
  },
  scroll: {
    paddingBottom: 72,
    gap: 14,
  },
  screenHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    marginBottom: 4,
  },
  screenHeaderIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  screenSettingsButton: {
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(15, 29, 46, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenEyebrow: {
    color: colors.accent,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 1.25,
    textTransform: 'uppercase',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  screenTitle: {
    color: colors.text,
    fontSize: 27,
    lineHeight: 32,
    letterSpacing: -0.65,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  screenSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 1,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  heading: {
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.7,
    color: colors.text,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  subheading: {
    fontSize: 14,
    color: colors.muted,
    fontFamily: 'SpaceGrotesk_400Regular',
    marginTop: 2,
  },
  helper: {
    fontSize: 13,
    color: colors.muted,
    fontFamily: 'SpaceGrotesk_400Regular',
    marginTop: 6,
  },
  input: {
    flex: 1,
    minHeight: 50,
    backgroundColor: 'rgba(7, 17, 31, 0.72)',
    color: colors.text,
    paddingHorizontal: 15,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 16,
    marginTop: 8,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  pasteImportInput: {
    minHeight: 220,
    maxHeight: 360,
  },
  amountInput: {
    backgroundColor: 'rgba(7, 17, 31, 0.72)',
    color: colors.text,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.38)',
    fontSize: 26,
    marginTop: 8,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    textAlign: 'center',
  },
  amountInputPlaceholder: {
    fontSize: 16,
  },
  amountClearButtonLarge: {
    backgroundColor: 'rgba(251, 113, 133, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.28)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 8,
    alignItems: 'center',
  },
  amountClearText: {
    color: '#fecdd3',
    fontWeight: '600',
    fontSize: 12,
  },
  formRow: {
    flexDirection: 'row',
    gap: 12,
  },
  reappearancePanel: {
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.22)',
    backgroundColor: 'rgba(125, 211, 252, 0.055)',
    borderRadius: 15,
    paddingHorizontal: 13,
    paddingBottom: 12,
  },
  reappearanceDaysRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  reappearanceDaysInput: {
    flex: 0,
    width: 76,
    minWidth: 76,
    textAlign: 'center',
  },
  reappearanceDaysLabel: {
    flex: 1,
    color: colors.subtle,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  reappearanceSubLabel: {
    marginTop: 13,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
  },
  chip: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipPrimary: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipSecondary: {
    backgroundColor: colors.surfaceStrong,
    borderColor: colors.border,
  },
  chipText: {
    color: colors.text,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  chipTextStrong: {
    color: '#05201c',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  label: {
    fontSize: 13,
    color: colors.subtle,
    fontFamily: 'SpaceGrotesk_500Medium',
    marginTop: 10,
    marginBottom: 4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  horizontalChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    paddingRight: 8,
  },
  chipRowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chipSmall: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginRight: 8,
    marginBottom: 8,
  },
  chipSmallActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipSmallText: {
    color: colors.text,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  chipSmallTextActive: {
    color: '#0f172a',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  chipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  dashboardCard: {
    flexGrow: 1,
    flexBasis: 135,
    minWidth: 130,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 17,
  },
  backupReminderCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 13,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.34)',
    backgroundColor: 'rgba(251, 191, 36, 0.08)',
  },
  backupReminderIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
  },
  backupReminderCopy: {
    flex: 1,
    gap: 2,
  },
  backupReminderTitle: {
    color: colors.text,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  backupReminderText: {
    color: colors.subtle,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  undoBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.25)',
    backgroundColor: 'rgba(74, 222, 128, 0.065)',
  },
  undoBannerCopy: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 170,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  undoBannerText: {
    flex: 1,
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  undoBannerButton: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.35)',
    backgroundColor: 'rgba(125, 211, 252, 0.09)',
  },
  undoBannerButtonText: {
    color: colors.accent2,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  dashboardRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
  },
  dashboardCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dashboardCardLabel: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  dashboardCardMeta: {
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  primaryPageAction: {
    width: '100%',
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 8,
  },
  sectionTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 16,
    lineHeight: 21,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  sectionCountBadge: {
    minWidth: 28,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.22)',
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
  },
  sectionCountText: {
    color: colors.accent,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  dashboardCardDanger: {
    borderColor: 'rgba(239,68,68,0.65)',
    backgroundColor: 'rgba(239,68,68,0.10)',
  },
  financeOverview: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    padding: 17,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  financeMetric: {
    flexGrow: 1,
    minWidth: 135,
  },
  financeMetricValue: {
    color: colors.text,
    fontSize: 18,
    marginTop: 3,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  financeTotal: {
    width: '100%',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
  },
  shoppingHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  notificationStatusCard: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.18)',
    backgroundColor: 'rgba(15, 29, 46, 0.72)',
  },
  notificationStatusCopy: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 190,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  notificationStatusTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  notificationStatusTitle: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 17,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  notificationStatusMeta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  shoppingComposer: {
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  formCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 3,
  },
  formCardIcon: {
    width: 38,
    height: 38,
    flexShrink: 0,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.22)',
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  formCardHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  formCardTitle: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 21,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  formCardSubtitle: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 1,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  fieldBlock: {
    width: '100%',
  },
  fieldLabel: {
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingInputRow: {
    gap: 0,
  },
  notificationToggle: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  notificationToggleActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  notificationToggleText: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  notificationToggleTextActive: {
    color: '#05201c',
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  notificationWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.25)',
    backgroundColor: 'rgba(251, 191, 36, 0.08)',
  },
  notificationWarningText: {
    flex: 1,
    color: colors.warning,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  notificationSettingsButton: {
    alignSelf: 'flex-start',
    marginTop: 12,
  },
  listSectionHeader: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  listHeaderAction: {
    minHeight: 44,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shoppingItemCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: 11,
  },
  shoppingItemMain: {
    width: '100%',
    gap: 9,
  },
  shoppingItemTitleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  shoppingItemTitle: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 16,
    lineHeight: 21,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingItemPrice: {
    flexShrink: 0,
    color: colors.accent,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingItemMetaWrap: {
    paddingLeft: 32,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  shoppingMetaChip: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.15)',
    backgroundColor: 'rgba(7, 17, 31, 0.38)',
  },
  shoppingMetaText: {
    color: colors.subtle,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  shoppingNoteBox: {
    marginLeft: 32,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.20)',
    backgroundColor: 'rgba(125, 211, 252, 0.06)',
  },
  shoppingNoteText: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  shoppingUndoHint: {
    marginLeft: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shoppingUndoHintText: {
    color: colors.accent2,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingCardActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
  },
  shoppingCardAction: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(29, 48, 69, 0.68)',
  },
  shoppingCardActionText: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingCardDeleteAction: {
    borderColor: 'rgba(251, 113, 133, 0.28)',
    backgroundColor: 'rgba(251, 113, 133, 0.06)',
  },
  shoppingCardDeleteText: {
    color: colors.danger,
  },
  shoppingItemSelected: {
    borderColor: 'rgba(94, 234, 212, 0.55)',
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
  },
  shoppingEditButton: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shoppingDeleteButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shoppingAmountText: {
    color: colors.accent,
    marginTop: 3,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  shoppingSelectionBar: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(98, 224, 208, 0.28)',
    backgroundColor: 'rgba(98, 224, 208, 0.07)',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  shoppingItemCompleted: {
    backgroundColor: 'rgba(15, 29, 46, 0.62)',
    borderColor: 'rgba(148, 163, 184, 0.14)',
  },
  shoppingCompletedText: {
    textDecorationLine: 'line-through',
  },
  settingsCard: {
    padding: 17,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: 12,
  },
  settingsCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  settingsCardIcon: {
    width: 40,
    height: 40,
    flexShrink: 0,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.20)',
    backgroundColor: 'rgba(125, 211, 252, 0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsCardCopy: {
    flex: 1,
    minWidth: 0,
  },
  settingsToggleRow: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  settingsToggleCopy: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 160,
  },
  settingsRowTitle: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  settingsRowMeta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  settingsActions: {
    width: '100%',
    gap: 9,
  },
  settingsAction: {
    width: '100%',
  },
  retentionInfoCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.22)',
    backgroundColor: 'rgba(94, 234, 212, 0.06)',
  },
  retentionInfoCopy: {
    flex: 1,
    minWidth: 0,
  },
  retentionInfoTitle: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  retentionInfoText: {
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 3,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  backupStatusList: {
    width: '100%',
    gap: 8,
  },
  backupStatusRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  backupStatusText: {
    flex: 1,
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  dashboardAmount: {
    color: colors.text,
    fontSize: 28,
    marginTop: 4,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  amount: {
    color: colors.accent,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  expenseCard: {
    width: '100%',
    padding: 15,
    gap: 11,
    borderRadius: 18,
    backgroundColor: 'rgba(15, 29, 46, 0.88)',
  },
  expenseCardHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: 10,
  },
  expenseCardTitleWrap: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 160,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  expenseCardTitle: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 16,
    lineHeight: 21,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  expenseCardAmount: {
    flexShrink: 0,
    color: colors.accent,
    fontSize: 16,
    lineHeight: 21,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  noteInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  receiptTextInput: {
    minHeight: 220,
    textAlignVertical: 'top',
  },
  searchInput: {
    minHeight: 48,
    backgroundColor: 'rgba(7, 17, 31, 0.72)',
    color: colors.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterRow: {
    paddingVertical: 2,
  },
  inlineActions: {
    flexDirection: 'row',
    gap: 18,
    marginTop: 10,
  },
  editText: {
    color: colors.accent2,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  scannerContainer: {
    flex: 1,
    backgroundColor: '#000',
  },
  scannerOverlay: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 44,
    padding: 18,
    borderRadius: 22,
    backgroundColor: 'rgba(7, 17, 31, 0.94)',
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  scannerTitle: {
    color: colors.text,
    fontSize: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  scannerHint: {
    color: colors.subtle,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 13, 0.72)',
    justifyContent: 'center',
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#0d1b2c',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    maxHeight: '90%',
  },
  confirmationCard: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    backgroundColor: '#0d1b2c',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
  },
  confirmationIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(251, 113, 133, 0.10)',
    marginBottom: 16,
  },
  confirmationIconPositive: {
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
  },
  confirmationTitle: {
    color: colors.text,
    fontSize: 20,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  confirmationMessage: {
    color: colors.subtle,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 7,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  confirmationActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  confirmationAction: {
    flex: 1,
    alignItems: 'center',
  },
  confirmationDelete: {
    backgroundColor: 'rgba(251, 113, 133, 0.14)',
    borderColor: 'rgba(251, 113, 133, 0.35)',
  },
  confirmationDeleteText: {
    color: '#fecdd3',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: {
    color: colors.text,
    fontSize: 20,
    letterSpacing: -0.3,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  closeButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  closeText: {
    color: colors.text,
    fontFamily: 'SpaceGrotesk_500Medium',
    fontSize: 12,
  },
  modalScroll: {
    gap: 8,
    paddingBottom: 8,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    flexWrap: 'wrap',
  },
  modalPrimary: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardActions: {
    alignItems: 'flex-end',
    gap: 6,
  },
  deleteButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: 'rgba(239,68,68,0.08)',
  },
  detailsButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceStrong,
  },
  detailsButtonText: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  reminderToggleButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(125,211,252,0.6)',
    backgroundColor: 'rgba(125,211,252,0.12)',
  },
  monthDeleteButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  monthSeriesDeleteButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.45)',
    backgroundColor: 'rgba(239,68,68,0.12)',
  },
  monthPaidButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(125,211,252,0.5)',
    backgroundColor: 'rgba(125,211,252,0.12)',
  },
  deleteText: {
    color: colors.danger,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  reminderToggleText: {
    color: colors.accent2,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthDeleteText: {
    color: colors.danger,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthSeriesDeleteText: {
    color: '#fecaca',
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthPaidText: {
    color: colors.accent2,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },
  checkLabel: {
    color: colors.text,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  taskCard: {
    gap: 12,
    padding: 16,
    overflow: 'hidden',
  },
  taskCardBackground: {
    backgroundColor: 'rgba(15, 29, 46, 0.68)',
    borderColor: 'rgba(148, 163, 184, 0.18)',
  },
  taskCardTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    minWidth: 0,
  },
  taskCardTitle: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: -0.25,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  taskCardMetaWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
  },
  taskCardStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  taskMetaChip: {
    maxWidth: '100%',
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.16)',
    backgroundColor: 'rgba(7, 17, 31, 0.42)',
  },
  taskMetaChipPaid: {
    borderColor: 'rgba(94, 234, 212, 0.28)',
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
  },
  taskMetaText: {
    flexShrink: 1,
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  taskMetaTextPaid: {
    color: colors.accent,
  },
  taskNoteBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.22)',
    backgroundColor: 'rgba(125, 211, 252, 0.07)',
  },
  taskNoteContent: {
    flex: 1,
    minWidth: 0,
  },
  taskNoteLabel: {
    color: colors.accent2,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.45,
    textTransform: 'uppercase',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  taskNoteText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 3,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  taskInfoRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  taskInfoText: {
    flex: 1,
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  taskSuccessRow: {
    paddingTop: 1,
  },
  taskSuccessText: {
    flex: 1,
    color: colors.accent,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  taskPrimaryAction: {
    width: '100%',
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.72)',
    backgroundColor: colors.accent,
  },
  taskPrimaryActionUndo: {
    borderColor: 'rgba(125, 211, 252, 0.42)',
    backgroundColor: 'rgba(125, 211, 252, 0.10)',
  },
  taskPrimaryActionText: {
    flexShrink: 1,
    textAlign: 'center',
    color: '#05201c',
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  taskPrimaryActionUndoText: {
    color: colors.accent2,
  },
  taskSecondaryActions: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  taskSecondaryAction: {
    flexGrow: 1,
    flexBasis: 88,
    minWidth: 88,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(29, 48, 69, 0.72)',
  },
  taskSecondaryActionText: {
    flexShrink: 1,
    color: colors.subtle,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  taskDeleteAction: {
    borderColor: 'rgba(251, 113, 133, 0.32)',
    backgroundColor: 'rgba(251, 113, 133, 0.07)',
  },
  taskDeleteActionText: {
    color: colors.danger,
  },
  cardPaid: {
    borderColor: 'rgba(94,234,212,0.35)',
    backgroundColor: 'rgba(94,234,212,0.07)',
  },
  cardSuccess: {
    borderColor: 'rgba(52,211,153,0.6)',
    backgroundColor: 'rgba(52,211,153,0.08)',
  },
  cardDanger: {
    borderColor: 'rgba(239,68,68,0.7)',
    backgroundColor: 'rgba(239,68,68,0.08)',
  },
  cardBackground: {
    opacity: 0.62,
  },
  visibilityModeRow: {
    width: '100%',
    marginTop: 8,
    marginBottom: 4,
    gap: 8,
  },
  visibilityOption: {
    width: '100%',
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(7, 17, 31, 0.38)',
  },
  visibilityOptionActive: {
    borderColor: 'rgba(94, 234, 212, 0.46)',
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
  },
  visibilityOptionText: {
    flex: 1,
    color: colors.subtle,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  visibilityOptionTextActive: {
    color: colors.text,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  backgroundHeader: {
    marginTop: 12,
    marginBottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backgroundHeaderIcon: {
    color: colors.muted,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  sectionDividerTitle: {
    marginTop: 0,
    marginBottom: 0,
    color: colors.muted,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  cardMeta: {
    color: colors.subtle,
    fontSize: 13,
    marginTop: 2,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  successText: {
    color: colors.accent,
    fontSize: 13,
    marginTop: 5,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  cardNote: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(94,234,212,0.14)',
  },
  checkboxDot: {
    width: 10,
    height: 10,
    borderRadius: 6,
    backgroundColor: colors.accent,
  },
  paidTag: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  paidTagOn: {
    color: colors.accent,
  },
  tabBar: {
    minHeight: 68,
    paddingTop: 7,
    paddingBottom: 8,
    backgroundColor: 'rgba(7, 17, 31, 0.98)',
    borderTopColor: 'rgba(148, 163, 184, 0.12)',
    borderTopWidth: 1,
  },
  hiddenTabItem: {
    display: 'none',
  },
  tabLabel: {
    fontFamily: 'SpaceGrotesk_600SemiBold',
    fontSize: 10,
    marginTop: 2,
  },
  calendarHeader: {
    marginBottom: 16,
  },
  calendarScroll: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 16,
  },
  monthColumn: {
    minWidth: 280,
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
    maxHeight: 600,
  },
  monthColumnPlaceholder: {
    minHeight: 160,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(15, 29, 46, 0.58)',
  },
  monthPlaceholderTitle: {
    color: colors.subtle,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthScrollContent: {
    flex: 1,
  },
  monthHeader: {
    flexDirection: 'column',
    gap: 10,
    marginBottom: 4,
  },
  monthTitleNew: {
    color: '#f8fafc',
    fontSize: 20,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dayPickerRow: {
    marginBottom: 10,
  },
  dayChip: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  dayChipText: {
    color: colors.subtle,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  completedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  completedCheck: {
    color: colors.success,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  completedText: {
    color: colors.success,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  filterButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: 'rgba(148,163,184,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.3)',
  },
  filterButtonText: {
    color: colors.subtle,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  calendarCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(14, 29, 46, 0.86)',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
    marginBottom: 8,
  },
  calendarTaskCard: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 9,
  },
  calendarCardMainRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  calendarCardTitleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  calendarCardActions: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 7,
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.12)',
  },
  calendarCardActionButton: {
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  shoppingCalendarGroup: {
    marginTop: 4,
    marginBottom: 8,
  },
  shoppingCalendarCard: {
    borderColor: 'rgba(98, 224, 208, 0.36)',
    backgroundColor: 'rgba(98, 224, 208, 0.07)',
    marginBottom: 0,
  },
  shoppingCalendarItems: {
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: 'rgba(98, 224, 208, 0.24)',
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    padding: 10,
    gap: 8,
  },
  shoppingCalendarItemRow: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.035)',
    gap: 8,
  },
  calendarCardUnpaid: {
    borderColor: 'rgba(251, 113, 133, 0.42)',
    backgroundColor: 'rgba(251, 113, 133, 0.07)',
  },
  calendarCardPaid: {
    borderColor: 'rgba(74, 222, 128, 0.35)',
    backgroundColor: 'rgba(74, 222, 128, 0.06)',
  },
  calendarCardBackground: {
    opacity: 0.56,
  },
  calendarCardDay: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  calendarCardDayUnpaid: {
    borderColor: colors.danger,
  },
  calendarCardDayPaid: {
    borderColor: colors.success,
  },
  calendarCheckmark: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.success,
    color: '#0f172a',
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    textAlign: 'center',
    lineHeight: 18,
  },
  calendarCardDayText: {
    color: colors.text,
    fontSize: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  calendarCardContent: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  calendarCardTitle: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  calendarTaskCardTitle: {
    flex: 1,
    minWidth: 0,
  },
  calendarCardTitlePaid: {
    textDecorationLine: 'line-through',
    color: colors.subtle,
  },
  calendarCardAmount: {
    color: colors.subtle,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  calendarCardNote: {
    color: colors.muted,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  calendarCardMetaTiny: {
    color: colors.muted,
    fontSize: 10,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  calendarDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(148,163,184,0.4)',
    marginTop: 4,
    flexShrink: 0,
  },
  calendarDotPaid: {
    backgroundColor: colors.success,
  },
  monthlySummary: {
    backgroundColor: 'rgba(30, 41, 59, 0.4)',
    borderRadius: 12,
    padding: 12,
    marginTop: 4,
    gap: 6,
  },
  summaryTitle: {
    color: colors.text,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    marginBottom: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    color: colors.subtle,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  summaryValue: {
    color: colors.text,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  summaryTotal: {
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  summaryTotalLabel: {
    color: colors.text,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  summaryTotalValue: {
    color: colors.success,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    marginBottom: 6,
  },
  emptyText: {
    color: colors.muted,
    fontFamily: 'SpaceGrotesk_400Regular',
    fontSize: 13,
  },
  monthCard: {
    marginTop: 8,
    backgroundColor: colors.surfaceStrong,
    borderRadius: 10,
    padding: 7,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  monthCardHeader: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 6,
  },
  monthCardTitle: {
    color: colors.text,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  monthCardMeta: {
    color: colors.subtle,
    fontSize: 12,
    marginTop: 1,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  monthCardNote: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  monthCardActions: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  monthPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pillText: {
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    color: colors.text,
  },
  monthPillText: {
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    color: colors.text,
  },
  errorText: {
    color: colors.danger,
    fontFamily: 'SpaceGrotesk_500Medium',
    marginTop: 6,
  },
  emptyCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: 4,
  },
  statisticsSection: {
    marginBottom: 14,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.12)',
    backgroundColor: 'rgba(7, 17, 31, 0.34)',
    gap: 12,
  },
  yearSection: {
    marginBottom: 32,
    backgroundColor: 'rgba(30, 41, 59, 0.4)',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  yearTitle: {
    color: colors.accent,
    fontSize: 24,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    marginBottom: 12,
  },
  yearTotalCard: {
    backgroundColor: 'rgba(94, 234, 212, 0.08)',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.30)',
    gap: 5,
  },
  yearPlannedCard: {
    backgroundColor: 'rgba(125, 211, 252, 0.12)',
    borderColor: colors.accent2,
  },
  yearTotalLabel: {
    color: colors.subtle,
    fontSize: 13,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  yearTotalValue: {
    color: colors.accent,
    fontSize: 25,
    lineHeight: 30,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  yearPlannedValue: {
    color: colors.accent2,
  },
  statisticsSectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statisticsTitle: {
    color: colors.text,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    marginBottom: 4,
  },
  statisticsItem: {
    gap: 6,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.10)',
  },
  statisticsLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statisticsLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statisticsLegendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statisticsLegendDotPaid: {
    backgroundColor: colors.accent,
  },
  statisticsLegendDotPlanned: {
    backgroundColor: colors.accent2,
  },
  statisticsLegendText: {
    color: colors.muted,
    fontSize: 11,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  statisticsPeriodLabel: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  statisticsSeriesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statisticsSeriesLabel: {
    color: colors.muted,
    fontSize: 10,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  statisticsLabel: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statisticsItemLabel: {
    flex: 1,
    minWidth: 0,
    color: colors.subtle,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  statisticsItemAmount: {
    flexShrink: 0,
    marginLeft: 12,
    color: colors.accent,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  statisticsPlannedAmount: {
    color: colors.accent2,
  },
  statisticsBarContainer: {
    height: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  statisticsBar: {
    height: '100%',
    borderRadius: 8,
  },
  loaderContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    gap: 8,
  },
  loaderText: {
    color: colors.text,
    fontFamily: 'SpaceGrotesk_500Medium',
  },
  storageErrorCard: {
    width: '88%',
    maxWidth: 460,
    padding: 24,
    alignItems: 'center',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.28)',
    backgroundColor: colors.surface,
    gap: 12,
  },
  storageErrorTitle: {
    color: colors.text,
    fontSize: 20,
    lineHeight: 26,
    textAlign: 'center',
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  storageErrorText: {
    color: colors.subtle,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  storageRetryButton: {
    marginTop: 6,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  storageErrorHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  detailsModalContent: {
    backgroundColor: '#0d1b2c',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    maxHeight: '85%',
    minHeight: 400,
  },
  detailsSubtitle: {
    color: colors.subtle,
    fontSize: 14,
    fontFamily: 'SpaceGrotesk_500Medium',
    marginTop: 12,
    marginBottom: 8,
  },
  detailsScroll: {
    gap: 12,
    paddingBottom: 8,
  },
  periodDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginVertical: 12,
  },
  periodCard: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  periodHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  periodDate: {
    color: colors.text,
    fontSize: 15,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    flex: 1,
  },
  periodDelete: {
    padding: 6,
  },
  periodDeleteIcon: {
    fontSize: 18,
  },
  periodAmount: {
    color: colors.success,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  periodMeta: {
    color: colors.muted,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_400Regular',
  },
  expandIcon: {
    color: colors.accent,
    fontSize: 16,
    fontFamily: 'SpaceGrotesk_600SemiBold',
    marginLeft: 'auto',
  },
  collapseButton: {
    backgroundColor: 'rgba(247, 181, 0, 0.15)',
    borderRadius: 8,
    padding: 8,
    marginBottom: 8,
    alignItems: 'center',
  },
  collapseText: {
    color: colors.accent,
    fontSize: 12,
    fontFamily: 'SpaceGrotesk_600SemiBold',
  },
  calendarCardExpanded: {
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
  },
});

export default function RootApp() {
  return (
    <SafeAreaProvider>
      <App />
    </SafeAreaProvider>
  );
}
