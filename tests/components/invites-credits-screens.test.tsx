import React from 'react';
import { Share } from 'react-native';
import JoinGroupScreen from '../../app/join-group';
import JoinByLinkScreen from '../../app/join/[code]';
import GroupInviteScreen from '../../app/group-invite';
import CreateGroupInviteScreen from '../../app/create-group-invite';
import GroupCreditsScreen from '../../app/group-credits';
import { saveSession, clearSession, getAccessToken } from '../../src/lib/auth-storage';
import { resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user } from '../support/fixtures';
import type { PlayerCredit } from '../../src/lib/api';
import { respond, fetchMock, deferred, pendingResponse } from '../support/network';
import { route, navigation } from '../support/router';
beforeEach(async () => {
  resetGlobalLoadingForTests();
  await saveSession('access', user);
  route.params = { groupId: 'group-1', groupName: 'Time da Vila' };
});
const invite = {
  groupId: 'group-1',
  code: 'ABCD1234',
  shareUrl: 'https://onze.test/join/ABCD1234',
  deepLink: 'onze://join/ABCD1234',
};
test.each([true, false])(
  'convite normaliza código e orienta perfil, já membro: %s',
  async (alreadyMember) => {
    route.params = { code: 'abcd1234' };
    respond('/api/groups/join', {
      groupId: 'group-1',
      groupName: 'Time da Vila',
      role: 'MEMBER',
      alreadyMember,
    });
    await renderApp(<JoinGroupScreen />);
    expect(screen.getByPlaceholderText('Ex.: A7K9M2Q4')).toHaveDisplayValue('ABCD1234');
    await userEvent.press(screen.getByRole('button', { name: 'Entrar no grupo' }));
    expect(
      await screen.findByText(
        alreadyMember ? 'Você já faz parte do grupo' : 'Você entrou no grupo!',
      ),
    ).toBeOnTheScreen();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ code: 'ABCD1234' });
    await userEvent.press(screen.getByRole('button', { name: 'Preencher perfil esportivo' }));
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/sports-profile',
      params: { groupId: 'group-1', groupName: 'Time da Vila', required: 'true' },
    });
  },
);
test('convite incompleto é recusado antes de chamar servidor', async () => {
  await renderApp(<JoinGroupScreen />);
  await userEvent.type(screen.getByPlaceholderText('Ex.: A7K9M2Q4'), 'abc');
  await userEvent.press(screen.getByRole('button', { name: 'Entrar no grupo' }));
  expect(screen.getByText('Digite o código de convite com 8 caracteres.')).toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
});
test.each([401, 404])('convite inválido ou sessão expirada: %s', async (status) => {
  route.params.code = 'ABCD1234';
  respond('/api/groups/join', { message: 'Convite não encontrado.' }, status);
  await renderApp(<JoinGroupScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Entrar no grupo' }));
  if (status === 401) {
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith({
        pathname: '/',
        params: { joinCode: 'ABCD1234' },
      }),
    );
    expect(await getAccessToken()).toBeNull();
  } else expect(await screen.findByText('Convite não encontrado.')).toBeOnTheScreen();
});
test('convite sem sessão mantém código no destino do login', async () => {
  await clearSession();
  route.params.code = 'ABCD1234';
  await renderApp(<JoinGroupScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Entrar no grupo' }));
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/',
      params: { joinCode: 'ABCD1234' },
    }),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});
test('envio pendente impede código ser enviado duas vezes', async () => {
  route.params.code = 'ABCD1234';
  const reply = deferred<unknown>();
  pendingResponse('/api/groups/join', reply.promise);
  await renderApp(<JoinGroupScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Entrar no grupo' }));
  expect(screen.getByRole('button', { name: 'Entrando...' })).toBeDisabled();
  await fireEvent(screen.getByPlaceholderText('Ex.: A7K9M2Q4'), 'submitEditing');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(() =>
    reply.resolve({
      groupId: 'group-1',
      groupName: 'Time da Vila',
      role: 'MEMBER',
      alreadyMember: false,
    }),
  );
});
test.each(['abcd1234', ''])(
  'link de convite encaminha código %s para o formulário',
  async (code) => {
    route.params = code ? { code } : {};
    await renderApp(<JoinByLinkScreen />);
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/join-group',
      params: { code: code.toUpperCase() },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
test('etapa final da criação permite convite ou pular com confirmação', async () => {
  const ui = await renderApp(<CreateGroupInviteScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar jogadores' }));
  expect(navigation.replace).toHaveBeenCalledWith({
    pathname: '/group-invite',
    params: { groupId: 'group-1', groupName: 'Time da Vila' },
  });
  await userEvent.press(screen.getByRole('button', { name: 'Pular' }));
  await userEvent.press(screen.getByRole('button', { name: 'Ir para meus grupos' }));
  expect(navigation.replace).toHaveBeenCalledWith('/groups');
  await ui.unmount();
});
test('convite do grupo compartilha link e código recebidos', async () => {
  respond('/api/groups/group-1/invite', invite);
  jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  await renderApp(<GroupInviteScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Compartilhar convite' }));
  expect(Share.share).toHaveBeenCalledWith({
    title: 'Convite para Time da Vila',
    message: expect.stringContaining(invite.shareUrl),
  });
  expect(screen.getByText(invite.code)).toBeOnTheScreen();
});
test('regeneração exige confirmação e troca código somente depois da resposta', async () => {
  respond('/api/groups/group-1/invite', invite);
  respond('/api/groups/group-1/invite/regenerate', {
    ...invite,
    code: 'NEW12345',
    shareUrl: 'https://onze.test/join/NEW12345',
  });
  await renderApp(<GroupInviteScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Gerar novo convite' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await userEvent.press(screen.getAllByRole('button', { name: 'Gerar novo convite' }).at(-1)!);
  expect(await screen.findByText('NEW12345')).toBeOnTheScreen();
  expect(screen.queryByText('ABCD1234')).toBeNull();
  expect(
    screen.getByText('Novo convite gerado. O link e o código anteriores não funcionam mais.'),
  ).toBeOnTheScreen();
});
test('erro de regeneração conserva o convite anterior', async () => {
  respond('/api/groups/group-1/invite', invite);
  respond('/api/groups/group-1/invite/regenerate', { message: 'Não foi possível renovar.' }, 503);
  await renderApp(<GroupInviteScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Gerar novo convite' }));
  await userEvent.press(screen.getAllByRole('button', { name: 'Gerar novo convite' }).at(-1)!);
  expect(await screen.findByText('Não foi possível renovar.')).toBeOnTheScreen();
  expect(screen.getByText(invite.code)).toBeOnTheScreen();
});
test('erro de geração inicial pode ser recuperado', async () => {
  respond('/api/groups/group-1/invite', { message: 'Sem conexão.' }, 503);
  respond('/api/groups/group-1/invite', invite);
  await renderApp(<GroupInviteScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText(invite.code)).toBeOnTheScreen();
});
const credit = (overrides: Partial<PlayerCredit> = {}): PlayerCredit => ({
  userId: user.id,
  displayName: user.displayName,
  availableAmount: 25,
  allocatedAmount: 10,
  allocationStatus: 'RESERVED',
  allocatedMatchId: 'match-1',
  allocatedMatchStartsAt: '2026-11-02T18:00:00Z',
  currentUser: true,
  ...overrides,
});
test.each(['true', 'false'])(
  'créditos mostra consulta apropriada, gestão %s',
  async (canManage) => {
    route.params.canManage = canManage;
    respond('/api/groups/group-1/credits', [credit()], 200, 'GET');
    await renderApp(<GroupCreditsScreen />);
    expect(await screen.findByText('SEU SALDO')).toBeOnTheScreen();
    expect(
      screen.getByText(canManage === 'true' ? 'Créditos dos jogadores' : 'Meu crédito'),
    ).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: 'Ver jogo' }));
    expect(navigation.push).toHaveBeenCalledWith({
      pathname: '/match',
      params: { matchId: 'match-1' },
    });
  },
);
test('crédito aplicado e vazio são exibidos sem vaga reservada fictícia', async () => {
  respond(
    '/api/groups/group-1/credits',
    [
      credit({
        availableAmount: 0,
        allocationStatus: 'APPLIED',
        allocatedMatchId: null,
        currentUser: false,
      }),
    ],
    200,
    'GET',
  );
  await renderApp(<GroupCreditsScreen />);
  await screen.findByText('Ana Silva');
  expect(screen.queryByText('SEU SALDO')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ver jogo' })).toBeNull();
});
test('crédito vazio após falha recuperada mostra estado próprio', async () => {
  respond('/api/groups/group-1/credits', { message: 'Não carregou.' }, 503, 'GET');
  respond('/api/groups/group-1/credits', [], 200, 'GET');
  await renderApp(<GroupCreditsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Nenhum crédito ativo')).toBeOnTheScreen();
});
test.each(['invite', 'credits'] as const)('sem sessão em %s não consulta API', async (name) => {
  await clearSession();
  await renderApp(name === 'invite' ? <GroupInviteScreen /> : <GroupCreditsScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
