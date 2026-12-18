import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import * as service from '../../src/lib/notifications';
import { resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { match, attendance } from '../support/fixtures';
import { respond, fetchMock } from '../support/network';
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { easConfig: null, expoConfig: { name: 'Onze', slug: 'onze', extra: {} } },
}));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidNotificationPriority: { HIGH: 'high' },
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
}));
const handler = jest.mocked(Notifications.setNotificationHandler).mock.calls[0]?.[0];
beforeEach(() => {
  resetGlobalLoadingForTests();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-04T10:00:00Z'));
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.replaceProperty(Constants, 'easConfig', { projectId: 'project-test' });
  jest
    .mocked(Notifications.getPermissionsAsync)
    .mockResolvedValue({
      status: 'granted',
      canAskAgain: true,
      granted: true,
      expires: 'never',
    } as Notifications.NotificationPermissionsStatus);
  jest
    .mocked(Notifications.getExpoPushTokenAsync)
    .mockResolvedValue({ type: 'expo', data: 'push-test' });
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValue([]);
  jest.mocked(Notifications.scheduleNotificationAsync).mockResolvedValue('scheduled');
});
const local = { remoteEnabled: false, permissionGranted: true };
const future = () =>
  match({
    startsAt: '2026-11-08T21:00:00Z',
    timeZone: 'America/Sao_Paulo',
    signupDeadline: '2026-11-07T21:00:00Z',
  });
function scheduled(id: string, data: Record<string, unknown>): Notifications.NotificationRequest {
  return {
    identifier: id,
    trigger: null,
    content: { title: null, subtitle: null, body: null, data, sound: null },
  } as Notifications.NotificationRequest;
}
test('handler mantém banner, lista e som sem criar badge', async () => {
  expect(await handler?.handleNotification({} as Notifications.Notification)).toMatchObject({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  });
});
test('registro Android prepara canal e persiste token somente após API aceitar', async () => {
  respond('/api/devices/push-token', undefined, 204, 'PUT');
  expect(await service.registerNotificationsForSession('access')).toEqual({
    remoteEnabled: true,
    permissionGranted: true,
  });
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
    'matches',
    expect.objectContaining({ name: 'Jogos e placares ao vivo', importance: 4 }),
  );
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-test' });
  expect(await SecureStore.getItemAsync('onze.expoPushToken')).toBe('push-test');
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ token: 'push-test' });
});
test('permissão recusada e web não fazem registro remoto', async () => {
  jest
    .mocked(Notifications.getPermissionsAsync)
    .mockResolvedValue({
      status: 'denied',
      canAskAgain: false,
      granted: false,
      expires: 'never',
    } as Notifications.NotificationPermissionsStatus);
  expect(await service.registerNotificationsForSession('access')).toMatchObject({
    reason: 'permission-denied',
    permissionGranted: false,
  });
  jest.replaceProperty(Platform, 'OS', 'web');
  expect(await service.registerNotificationsForSession('access')).toMatchObject({
    reason: 'unsupported',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
test('projeto ausente mantém lembretes locais disponíveis', async () => {
  jest.replaceProperty(Constants, 'easConfig', null);
  expect(await service.registerNotificationsForSession('access')).toEqual({
    remoteEnabled: false,
    permissionGranted: true,
    reason: 'project-not-configured',
  });
  expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
});
test('projeto configurado no extra e iOS dispensam canal Android', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.replaceProperty(Constants, 'easConfig', null);
  jest.replaceProperty(Constants, 'expoConfig', {
    name: 'Onze',
    slug: 'onze',
    extra: { eas: { projectId: 'extra-project' } },
  });
  respond('/api/devices/push-token', undefined, 204, 'PUT');
  expect(await service.registerNotificationsForSession('access')).toMatchObject({
    remoteEnabled: true,
  });
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'extra-project' });
  expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
});
test('falha de registro preserva fallback sem persistir token rejeitado', async () => {
  respond('/api/devices/push-token', { message: 'indisponível' }, 503, 'PUT');
  expect(await service.registerNotificationsForSession('access')).toMatchObject({
    remoteEnabled: false,
    permissionGranted: true,
    reason: 'registration-failed',
  });
  expect(await SecureStore.getItemAsync('onze.expoPushToken')).toBeNull();
});
test('falha de leitura da permissão é recuperável sem API', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockRejectedValue(new Error('native unavailable'));
  expect(await service.registerNotificationsForSession('access')).toMatchObject({
    reason: 'registration-failed',
    permissionGranted: false,
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
test('logout remove token local mesmo quando revogação falha', async () => {
  await SecureStore.setItemAsync('onze.expoPushToken', 'push-test');
  respond('/api/devices/push-token', {}, 503, 'DELETE');
  await expect(service.unregisterNotificationsForSession('access')).rejects.toThrow();
  expect(await SecureStore.getItemAsync('onze.expoPushToken')).toBeNull();
});
test('logout sem token não chama API', async () => {
  await service.unregisterNotificationsForSession('access');
  expect(fetchMock).not.toHaveBeenCalled();
});
test('exclusão cancela somente notificações do grupo', async () => {
  jest
    .mocked(Notifications.getAllScheduledNotificationsAsync)
    .mockResolvedValue([
      scheduled('own', { groupId: 'group-1' }),
      scheduled('other', { groupId: 'group-2' }),
    ]);
  await service.cancelGroupNotifications('group-1');
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('own');
});
test('sincronização individual não remove lembretes de outro jogo ou de outra origem', async () => {
  jest
    .mocked(Notifications.getAllScheduledNotificationsAsync)
    .mockResolvedValue([
      scheduled('own', { source: 'onze-match-reminder', matchId: 'match-1' }),
      scheduled('other', { source: 'onze-match-reminder', matchId: 'match-2' }),
      scheduled('foreign', { source: 'other', matchId: 'match-1' }),
    ]);
  await service.syncSingleMatchNotifications(future(), {
    remoteEnabled: true,
    permissionGranted: true,
  });
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('own');
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});
test('sincronização geral remove apenas seus lembretes antes de reagendar às 09h locais', async () => {
  jest
    .mocked(Notifications.getAllScheduledNotificationsAsync)
    .mockResolvedValue([
      scheduled('managed', { source: 'onze-match-reminder' }),
      scheduled('foreign', { source: 'other' }),
    ]);
  await service.syncAttendanceOpeningNotifications([future()], local);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('managed');
  const calls = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls;
  expect(calls).toHaveLength(3);
  expect(calls[0][0]).toMatchObject({
    identifier: 'onze-match-1-attendance-2026-11-05',
    content: {
      title: 'Você vai jogar? ⚽',
      data: { groupId: 'group-1', matchId: 'match-1', route: '/match' },
    },
    trigger: { date: new Date('2026-11-05T12:00:00Z'), channelId: 'matches' },
  });
});
test('rodada semanal fechada agenda abertura de presença dentro do prazo', async () => {
  await service.syncSingleMatchNotifications(
    {
      ...future(),
      recurrence: 'WEEKLY',
      attendanceOpen: false,
      attendanceOpensAt: '2026-11-05T12:00:00Z',
    },
    local,
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      identifier: 'onze-match-1-attendance-opened',
      content: expect.objectContaining({ title: 'Presença liberada ⚽' }),
    }),
  );
});
test.each(['PAID', 'REPORTED', 'PENDING'] as const)(
  'lembrete de amanhã respeita situação financeira %s',
  async (payment) => {
    await service.syncSingleMatchNotifications(
      {
        ...future(),
        myAttendance: 'GOING',
        myPaymentStatus: payment,
        paymentRequired: true,
        paymentAmount: 25,
        myRemainingPaymentAmount: 10,
      },
      local,
    );
    const calls = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls;
    expect(calls).toHaveLength(payment === 'PENDING' ? 3 : 1);
    expect(calls.at(-1)![0]).toMatchObject({
      identifier: 'onze-match-1-tomorrow-2026-11-07',
      content: {
        body: expect.stringContaining(
          payment === 'PENDING'
            ? '10,00'
            : payment === 'REPORTED'
              ? 'aguarda validação'
              : 'presença está confirmada',
        ),
      },
    });
  },
);
test('pagamento vencido suspende cobrança e aviso de amanhã pendente', async () => {
  await service.syncSingleMatchNotifications(
    {
      ...future(),
      myAttendance: 'GOING',
      myPaymentStatus: 'PENDING',
      paymentRequired: true,
      paymentAmount: 25,
      paymentDeadline: '2026-11-06T21:00:00Z',
    },
    local,
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  expect(
    jest
      .mocked(Notifications.scheduleNotificationAsync)
      .mock.calls.every(([request]) => request.identifier?.includes('-payment-')),
  ).toBe(true);
});
test('goleiro isento recebe confirmação sem cobrança', async () => {
  await service.syncSingleMatchNotifications(
    {
      ...future(),
      myAttendance: 'GOING',
      myPaymentStatus: 'PAID',
      paymentRequired: true,
      goalkeeperPays: false,
      attendances: [attendance({ currentUser: true, isGoalkeeper: true, paymentExempt: true })],
    },
    local,
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(
    jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0].content.body,
  ).toContain('presença está confirmada');
});
test.each(['CANCELLED', 'FINISHED', 'IN_PROGRESS'] as const)(
  'jogo %s não recebe lembretes futuros',
  async (status) => {
    await service.syncSingleMatchNotifications({ ...future(), status }, local);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  },
);
test.each(['NOT_GOING', 'WAITLISTED'] as const)(
  'jogador %s não recebe cobrança ou pedido de presença',
  async (myAttendance) => {
    await service.syncSingleMatchNotifications({ ...future(), myAttendance }, local);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  },
);
test('limita fallback a 30 dias sem perder o horário local', async () => {
  await service.syncSingleMatchNotifications(
    { ...future(), startsAt: '2027-01-05T21:00:00Z', signupDeadline: '2027-01-05T17:00:00Z' },
    local,
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(30);
});
test('mudança de horário de verão preserva 09h no fuso da partida', async () => {
  jest.setSystemTime(new Date('2026-10-30T10:00:00Z'));
  await service.syncSingleMatchNotifications(
    {
      ...future(),
      timeZone: 'America/New_York',
      startsAt: '2026-11-03T23:00:00Z',
      signupDeadline: '2026-11-03T19:00:00Z',
    },
    local,
  );
  const dates = jest
    .mocked(Notifications.scheduleNotificationAsync)
    .mock.calls.map(([request]) => (request.trigger as Notifications.DateTriggerInput).date);
  expect(dates).toContainEqual(new Date('2026-10-31T13:00:00Z'));
  expect(dates).toContainEqual(new Date('2026-11-01T14:00:00Z'));
});
test('web e falta de permissão não acessam o agendador', async () => {
  await service.syncSingleMatchNotifications(future(), {
    remoteEnabled: false,
    permissionGranted: false,
  });
  jest.replaceProperty(Platform, 'OS', 'web');
  await service.cancelGroupNotifications('group-1');
  await service.syncAttendanceOpeningNotifications([future()], local);
  expect(Notifications.getAllScheduledNotificationsAsync).not.toHaveBeenCalled();
});
