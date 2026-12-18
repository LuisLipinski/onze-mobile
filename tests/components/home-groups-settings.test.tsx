import { ScreenEventSource, emitAppState } from '../support/screen-boundaries';
import React from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import HomeScreen from '../../app/home';
import GroupsScreen from '../../app/groups';
import SettingsScreen from '../../app/settings';
import * as storage from '../../src/lib/auth-storage';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user, match, liveSummary, group, authResponse } from '../support/fixtures';
import { navigation } from '../support/router';
import { fetchMock, respond } from '../support/network';
beforeEach(async () => {
  await storage.saveSession('access', user, 'r'.repeat(43));
  jest.spyOn(LocalAuthentication, 'hasHardwareAsync').mockResolvedValue(true);
  jest.spyOn(LocalAuthentication, 'isEnrolledAsync').mockResolvedValue(true);
});
function home(
  upcoming = [match({ id: 'scheduled', venue: 'Arena agendada' })],
  current = [liveSummary()],
) {
  respond('/api/matches/upcoming', upcoming, 200, 'GET');
  respond('/api/matches/live', current, 200, 'GET');
}
test('Home usa usuário salvo, separa partidas e abre os destinos corretos', async () => {
  home();
  await renderApp(<HomeScreen />);
  await screen.findByText('Arena agendada');
  expect(screen.getByText('Olá, Ana Silva')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Arena agendada'));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/match',
    params: { matchId: 'scheduled' },
  });
  await userEvent.press(screen.getByRole('button', { name: /Acompanhar jogo/ }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/live-match',
    params: { matchId: 'match-1' },
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
test('Home recupera e armazena usuário quando o cache está vazio', async () => {
  await storage.clearCurrentUser();
  respond('/api/auth/me', user, 200, 'GET');
  home([], []);
  await renderApp(<HomeScreen />);
  expect(await screen.findByText('Você não tem nenhum próximo jogo agendado.')).toBeOnTheScreen();
  expect(screen.getByText('Nenhum jogo ao vivo agora.')).toBeOnTheScreen();
  expect(await storage.getStoredCurrentUser()).toEqual(user);
});
test('Home não duplica jogo que aparece agendado e ao vivo', async () => {
  home([match()], [liveSummary()]);
  await renderApp(<HomeScreen />);
  expect(await screen.findByText('Você não tem nenhum próximo jogo agendado.')).toBeOnTheScreen();
  expect(screen.getAllByRole('button', { name: /Acompanhar jogo/ })).toHaveLength(1);
});
test('erro da Home preserva conta e permite tentar novamente', async () => {
  respond('/api/matches/upcoming', { message: 'Agenda indisponível.' }, 503, 'GET');
  respond('/api/matches/live', [], 200, 'GET');
  home([], []);
  await renderApp(<HomeScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Você não tem nenhum próximo jogo agendado.')).toBeOnTheScreen();
  expect(await storage.getAccessToken()).toBe('access');
});
test('SSE da Home move partida iniciada para a seção ao vivo', async () => {
  home([match()], []);
  await renderApp(<HomeScreen />);
  await screen.findByText('Arena Teste');
  await act(() =>
    ScreenEventSource.instances[0].emit('message', {
      data: JSON.stringify({
        type: 'MATCH_STARTED',
        matchId: 'match-1',
        groupId: 'group-1',
        version: 2,
        summary: liveSummary({ version: 2 }),
        liveMatch: null,
      }),
    }),
  );
  expect(await screen.findByRole('button', { name: /Acompanhar jogo/ })).toBeOnTheScreen();
  expect(screen.getByText('Você não tem nenhum próximo jogo agendado.')).toBeOnTheScreen();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
test('retorno ao foreground e reconexão só atualizam a lista ao vivo', async () => {
  home([], []);
  const ui = await renderApp(<HomeScreen />);
  await screen.findByText('Nenhum jogo ao vivo agora.');
  const original = ScreenEventSource.instances[0];
  await act(() => emitAppState('background'));
  expect(original.close).toHaveBeenCalledTimes(1);
  respond('/api/matches/live', [liveSummary()], 200, 'GET');
  await act(() => emitAppState('active'));
  await screen.findByRole('button', { name: /Acompanhar jogo/ });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const resumed = ScreenEventSource.instances[1];
  await act(() => resumed.emit('open'));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  respond('/api/matches/live', [], 200, 'GET');
  await act(() => resumed.emit('open'));
  await screen.findByText('Nenhum jogo ao vivo agora.');
  await ui.unmount();
  expect(resumed.close).toHaveBeenCalledTimes(1);
});
test.each(['load', 'stream', 'refresh'] as const)(
  'Home 401 em %s encerra sessão',
  async (stage) => {
    if (stage === 'load') {
      respond('/api/matches/upcoming', {}, 401, 'GET');
      respond('/api/matches/live', [], 200, 'GET');
    } else home([], []);
    await renderApp(<HomeScreen />);
    if (stage !== 'load') {
      await screen.findByText('Nenhum jogo ao vivo agora.');
      if (stage === 'stream')
        await act(() => ScreenEventSource.instances[0].emit('error', { xhrStatus: 401 }));
      else {
        await act(() => emitAppState('background'));
        respond('/api/matches/live', {}, 401, 'GET');
        await act(() => emitAppState('active'));
      }
    }
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
    expect(await storage.getAccessToken()).toBeNull();
  },
);
test('grupos exibe papéis e escolhe grupo, criação e entrada', async () => {
  respond(
    '/api/groups',
    [
      group({ role: 'PRIMARY_ADMIN' }),
      group({ id: 'group-2', name: 'Outro grupo', role: 'ADMIN', city: 'Curitiba' }),
      group({ id: 'group-3', name: 'Terceiro', venue: 'Arena' }),
    ],
    200,
    'GET',
  );
  await renderApp(<GroupsScreen />);
  expect(await screen.findByText('ADMIN PRINCIPAL')).toBeOnTheScreen();
  expect(screen.getByText('ADMIN')).toBeOnTheScreen();
  expect(screen.getByText('MEMBRO')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Outro grupo'));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/group',
    params: { groupId: 'group-2' },
  });
  await userEvent.press(screen.getByRole('button', { name: '+ Criar grupo' }));
  expect(navigation.push).toHaveBeenCalledWith('/create-group');
  await userEvent.press(screen.getByRole('button', { name: 'Entrar em grupo' }));
  expect(navigation.push).toHaveBeenCalledWith('/join-group');
});
test('grupos vazio e erro recuperável têm estados próprios', async () => {
  respond('/api/groups', { message: 'Não carregou.' }, 503, 'GET');
  respond('/api/groups', [], 200, 'GET');
  await renderApp(<GroupsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Você ainda não participa de um grupo')).toBeOnTheScreen();
});
test('401 nos grupos limpa sessão', async () => {
  respond('/api/groups', {}, 401, 'GET');
  await renderApp(<GroupsScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await storage.getAccessToken()).toBeNull();
});
test.each(['home', 'groups'] as const)('sem sessão em %s não consulta API', async (name) => {
  await storage.clearSession();
  await renderApp(name === 'home' ? <HomeScreen /> : <GroupsScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
test('configurações ativa biometria sem encerrar a sessão', async () => {
  await renderApp(<SettingsScreen />);
  await screen.findByText('Olá, Ana Silva.');
  await fireEvent(screen.getByLabelText('Login com biometria'), 'valueChange', true);
  expect(
    await screen.findByText(
      'Login com biometria ativado para ana@onze.test. Você continua conectado.',
    ),
  ).toBeOnTheScreen();
  expect((await storage.getBiometricCredential())?.refreshToken).toBe('r'.repeat(43));
  expect(await storage.getAccessToken()).toBe('access');
});
test('desativar biometria revoga renovação e mantém sessão atual', async () => {
  await storage.enableBiometricLogin();
  respond('/api/auth/logout', undefined, 204);
  await renderApp(<SettingsScreen />);
  await screen.findByText('Olá, Ana Silva.');
  await fireEvent(screen.getByLabelText('Login com biometria'), 'valueChange', false);
  expect(
    await screen.findByText('Login com biometria desativado neste aparelho.'),
  ).toBeOnTheScreen();
  expect(await storage.getBiometricCredential()).toBeNull();
  expect(await storage.getAccessToken()).toBe('access');
});
test('ativação converte sessão antiga e preserva a conta correta', async () => {
  await storage.clearSession();
  await storage.saveSession('legacy', user);
  respond('/api/auth/sessions/legacy', authResponse());
  await renderApp(<SettingsScreen />);
  await screen.findByText('Olá, Ana Silva.');
  await fireEvent(screen.getByLabelText('Login com biometria'), 'valueChange', true);
  await screen.findByText(/Login com biometria ativado para/);
  expect(await storage.getAccessToken()).toBe('new-access');
  expect((await storage.getBiometricCredential())?.refreshToken).toBe('s'.repeat(43));
});
test('conversão de sessão de outra conta não ativa biometria', async () => {
  await storage.clearSession();
  await storage.saveSession('legacy', user);
  respond(
    '/api/auth/sessions/legacy',
    authResponse({ user: { ...user, id: 'other', email: 'outro@onze.test' } }),
  );
  await renderApp(<SettingsScreen />);
  await screen.findByText('Olá, Ana Silva.');
  await fireEvent(screen.getByLabelText('Login com biometria'), 'valueChange', true);
  expect(
    await screen.findByText('Não foi possível ativar a biometria. Tente novamente.'),
  ).toBeOnTheScreen();
  expect(await storage.getBiometricCredential()).toBeNull();
  expect(await storage.getAccessToken()).toBe('legacy');
});
test('dispositivo sem biometria informa indisponibilidade sem chamada de API', async () => {
  jest.mocked(LocalAuthentication.hasHardwareAsync).mockResolvedValue(false);
  await renderApp(<SettingsScreen />);
  expect(
    await screen.findByText('Este aparelho não informou uma biometria disponível no momento.'),
  ).toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
});
test('sair revoga sessão e mantém vínculo biométrico disponível para próximo acesso', async () => {
  await storage.enableBiometricLogin();
  respond('/api/auth/logout', undefined, 204);
  await renderApp(<SettingsScreen />);
  await screen.findByText('Olá, Ana Silva.');
  await userEvent.press(screen.getByRole('button', { name: 'Sair da conta' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await storage.getAccessToken()).toBeNull();
  expect(await storage.getBiometricCredential()).not.toBeNull();
});
test('falha de revogação remota não impede logout local', async () => {
  respond('/api/auth/logout', { message: 'offline' }, 503);
  await renderApp(<SettingsScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Sair da conta' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await storage.getAccessToken()).toBeNull();
});
