import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { ShoppingItem } from '../home/types';
import { shoppingChannel, shoppingId, syncShoppingState } from './shoppingState';

export async function syncShoppingNotification(items: ShoppingItem[], active: boolean): Promise<void> {
  if (Platform.OS !== 'android') return;
  await syncShoppingState({
    async presented() {
      const visible = await Notifications.getPresentedNotificationsAsync();
      return visible.map(({request}) => ({
        identifier: request.identifier, title: request.content.title, body: request.content.body,
        kind: request.content.data?.kind,
      }));
    },
    async canShow() {
      if (!(await Notifications.getPermissionsAsync()).granted) return false;
      const channel = await Notifications.getNotificationChannelAsync(shoppingChannel)
        ?? await Notifications.setNotificationChannelAsync(shoppingChannel, {
          name: 'Bevásárlólista',
          description: 'Az aktív bevásárlólista halk, állandó összefoglalója.',
          importance: Notifications.AndroidImportance.LOW,
          sound: null, enableVibrate: false, vibrationPattern: null,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
      return channel?.importance !== Notifications.AndroidImportance.NONE;
    },
    dismiss: identifier => Notifications.dismissNotificationAsync(identifier),
    async show(summary) {
      await Notifications.scheduleNotificationAsync({
        identifier: shoppingId,
        content: {
          ...summary, data: {targetTab: 'Lista', kind: shoppingChannel},
          sticky: true, autoDismiss: false, sound: false, priority: Notifications.AndroidNotificationPriority.LOW,
        },
        trigger: {channelId: shoppingChannel},
      });
    },
  }, items, active);
}
