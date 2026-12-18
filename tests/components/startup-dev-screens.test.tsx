import '../support/screen-boundaries';
import React, { useContext, useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { AccessibilityInfo, Text } from 'react-native';
import RootLayout from '../../app/_layout';
import DevTestDataScreen from '../../app/dev-test-data';
import { StartupReadinessContext } from '../../src/lib/startup-readiness';
import { saveSession, clearSession } from '../../src/lib/auth-storage';
import { render, renderApp, screen, userEvent, fireEvent, act, waitFor } from '../support/render';
import { navigation, route, routeSurface } from '../support/router';
import { user } from '../support/fixtures';
import { fetchMock, respond } from '../support/network';
import { devMode } from '../support/dev-mode';
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(undefined),
  hide: jest.fn(),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('../../src/lib/environment', () => ({
  get DEVELOPMENT_TOOLS_ENABLED() {
    return jest.requireActual('../support/dev-mode').devMode.enabled;
  },
}));
beforeEach(() => {
  devMode.enabled = false;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
async function layout() {
  await fireEvent(screen.getByRole('image', { name: 'Onze' }), 'layout', {
    nativeEvent: { layout: { width: 400, height: 800 } },
  });
}
function ReadyPage() {
  const ready = useContext(StartupReadinessContext);
  useEffect(() => {
    ready?.();
  }, [ready]);
  return <Text>Conteúdo pronto</Text>;
}
test('abertura aguarda conteúdo de login e remove a cortina após readiness', async () => {
  jest.useFakeTimers();
  route.pathname = '/';
  const ui = await render(<RootLayout />);
  await layout();
  expect(SplashScreen.hide).toHaveBeenCalledTimes(1);
  await act(() => {
    jest.advanceTimersByTime(500);
  });
  expect(screen.getByRole('image', { name: 'Onze' })).toBeOnTheScreen();
  routeSurface.element = <ReadyPage />;
  await ui.rerender(<RootLayout />);
  await act(() => {
    jest.advanceTimersByTime(500);
  });
  expect(screen.queryByRole('image', { name: 'Onze' })).toBeNull();
  expect(screen.getByText('Conteúdo pronto')).toBeOnTheScreen();
});
test('rota já pronta encerra abertura e mostra navegação principal', async () => {
  jest.useFakeTimers();
  route.pathname = '/home';
  await render(<RootLayout />);
  await layout();
  await act(() => {
    jest.advanceTimersByTime(500);
  });
  await act(() => {
    jest.advanceTimersByTime(200);
  });
  expect(screen.queryByRole('image', { name: 'Onze' })).toBeNull();
  expect(screen.getByText('Grupos')).toBeOnTheScreen();
  expect(screen.getByText('Configurações')).toBeOnTheScreen();
});
function response(
  data: Record<string, unknown>,
  id = 'notice-1',
): Notifications.NotificationResponse {
  return {
    actionIdentifier: 'default',
    notification: {
      date: 0,
      request: {
        identifier: id,
        trigger: null,
        content: { title: null, subtitle: null, body: null, data, sound: null },
      },
    },
  } as Notifications.NotificationResponse;
}
test.each([
  [{ notificationType: 'GROUP_DELETED', route: '/groups' }, '/groups'],
  [{ matchId: 'match-1', route: '/live-match' }, '/live-match'],
  [{ matchId: 'match-1' }, '/match'],
] as const)('notificação abre destino %s uma vez por identificador', async (data, path) => {
  jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(response(data));
  const ui = await render(<RootLayout />);
  expect(navigation.push).toHaveBeenCalledWith(
    path === '/groups' ? '/groups' : { pathname: path, params: { matchId: 'match-1' } },
  );
  jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(response(data));
  await ui.rerender(<RootLayout />);
  expect(navigation.push).toHaveBeenCalledTimes(1);
});
test('notificação sem destino é ignorada e não bloqueia próxima notificação válida', async () => {
  jest
    .mocked(Notifications.useLastNotificationResponse)
    .mockReturnValue(response({ irrelevant: true }));
  const ui = await render(<RootLayout />);
  expect(navigation.push).not.toHaveBeenCalled();
  jest
    .mocked(Notifications.useLastNotificationResponse)
    .mockReturnValue(response({ matchId: 'match-1' }));
  await ui.rerender(<RootLayout />);
  expect(navigation.push).toHaveBeenCalledTimes(1);
});
const base = '/api/dev/test-data/matches/match-1';
const status = {
  matchId: 'match-1',
  groupId: 'group-1',
  testPlayers: 14,
  testPlayersGoing: 0,
  occupiedSpots: 0,
  maxPlayers: 14,
  scenarios: [],
};
async function enable() {
  devMode.enabled = true;
  route.params = { matchId: 'match-1' };
  await saveSession('access', user);
  respond(base, status, 200, 'GET');
}
test.each([true, false])(
  'ferramentas fora de development redirecionam, com partida %s',
  async (hasMatch) => {
    route.params = hasMatch ? { matchId: 'match-1' } : {};
    await renderApp(<DevTestDataScreen />);
    expect(navigation.replace).toHaveBeenCalledWith(
      hasMatch ? { pathname: '/match', params: { matchId: 'match-1' } } : '/home',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
test.each([14, 0])('geração informa novos jogadores e não oferece reaproveitamento: %s', async (created) => {
  await enable();
  respond(`${base}/generate`, { created, reused: 14 - created, totalTestPlayers: 14 });
  respond(base, status, 200, 'GET');
  await renderApp(<DevTestDataScreen />);
  await userEvent.press(await screen.findByRole('button', { name: /Fut7 · 14/ }));
  expect(
    await screen.findByText(
      created
        ? '14 jogador(es) novo(s) criado(s). Este jogo possui 14 jogadores de teste.'
        : 'Nenhum jogador novo foi criado. Tente gerar novamente.',
    ),
  ).toBeOnTheScreen();
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ count: 14 });
});
test('presença de teste respeita retorno de capacidade e remove somente jogadores de teste', async () => {
  await enable();
  respond(`${base}/attendance`, {
    added: 12,
    alreadyGoing: 0,
    removed: 0,
    skippedCapacity: 2,
    occupiedSpots: 14,
    maxPlayers: 14,
  });
  respond(base, { ...status, testPlayersGoing: 12, occupiedSpots: 14 }, 200, 'GET');
  respond(
    `${base}/attendance`,
    {
      added: 0,
      alreadyGoing: 0,
      removed: 12,
      skippedCapacity: 0,
      occupiedSpots: 2,
      maxPlayers: 14,
    },
    200,
    'DELETE',
  );
  respond(base, status, 200, 'GET');
  await renderApp(<DevTestDataScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Adicionar jogadores ao jogo' }));
  expect(
    await screen.findByText(/2 ficaram de fora porque o jogo atingiu o máximo/),
  ).toBeOnTheScreen();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Remover jogadores/ })).toBeEnabled(),
  );
  await userEvent.press(screen.getByRole('button', { name: /Remover jogadores/ }));
  expect(
    await screen.findByText('12 jogador(es) de teste removido(s) deste jogo.'),
  ).toBeOnTheScreen();
});
test.each([403, 404])(
  'ferramenta indisponível no servidor (%s) volta para partida',
  async (code) => {
    devMode.enabled = true;
    route.params.matchId = 'match-1';
    await saveSession('access', user);
    respond(base, {}, code, 'GET');
    await renderApp(<DevTestDataScreen />);
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith({
        pathname: '/match',
        params: { matchId: 'match-1' },
      }),
    );
  },
);
test('ferramentas sem sessão não consultam nem modificam dados', async () => {
  devMode.enabled = true;
  route.params.matchId = 'match-1';
  await clearSession();
  await renderApp(<DevTestDataScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
test('cenário de desenvolvimento altera somente a massa de teste e atualiza estado', async () => {
  await enable();
  respond(`${base}/scenario`, { scenario: 'BALANCED', updatedPlayers: 14 }, 200, 'PUT');
  respond(base, status, 200, 'GET');
  await renderApp(<DevTestDataScreen />);
  await userEvent.press(await screen.findByRole('button', { name: /Equilibrado/ }));
  expect(await screen.findByText(/aplicado em 14 jogador/)).toBeOnTheScreen();
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ scenario: 'BALANCED' });
});
test('falha em ação de teste preserva ferramentas para corrigir e tentar novamente', async () => {
  await enable();
  respond(`${base}/attendance`, { message: 'Jogo encerrado.' }, 409);
  await renderApp(<DevTestDataScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Adicionar jogadores ao jogo' }));
  expect(await screen.findByText('Jogo encerrado.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Adicionar jogadores ao jogo' })).toBeEnabled();
});
test('presença sem atingir capacidade não exibe aviso de jogadores excluídos', async () => {
  await enable();
  respond(`${base}/attendance`, {
    added: 14,
    alreadyGoing: 0,
    removed: 0,
    skippedCapacity: 0,
    occupiedSpots: 14,
    maxPlayers: 14,
  });
  respond(base, { ...status, testPlayersGoing: 14 }, 200, 'GET');
  await renderApp(<DevTestDataScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Adicionar jogadores ao jogo' }));
  expect(await screen.findByText('14 jogador(es) adicionado(s) ao jogo.')).toBeOnTheScreen();
  expect(screen.queryByText(/ficaram de fora/)).toBeNull();
});
test('development sem identificador não consulta uma partida arbitrária', async () => {
  devMode.enabled = true;
  route.params = {};
  await renderApp(<DevTestDataScreen />);
  expect(await screen.findByText('Não foi possível identificar o jogo.')).toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.press(screen.getByRole('button', { name: 'Voltar' }));
  expect(navigation.back).toHaveBeenCalled();
});
test('erro de carregamento da ferramenta fica visível sem executar ações', async () => {
  devMode.enabled = true;
  route.params.matchId = 'match-1';
  await saveSession('access', user);
  respond(base, { message: 'Massa indisponível.' }, 503, 'GET');
  await renderApp(<DevTestDataScreen />);
  expect(await screen.findByText('Massa indisponível.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Adicionar jogadores ao jogo' })).toBeNull();
});
