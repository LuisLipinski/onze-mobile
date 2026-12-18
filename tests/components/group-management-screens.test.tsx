import '../support/screen-boundaries';
import React from 'react';
import GroupAdminsScreen from '../../app/group-admins';
import GroupScreen from '../../app/group';
import { saveSession, clearSession, getAccessToken } from '../../src/lib/auth-storage';
import { renderApp, screen, userEvent, waitFor } from '../support/render';
import { user, group, member, sportsProfile, match } from '../support/fixtures';
import type { GroupAdminPermission, GroupRole } from '../../src/lib/api';
import { respond, fetchMock } from '../support/network';
import { route, navigation } from '../support/router';
const membersPath = '/api/groups/group-1/members';
beforeEach(async () => {
  await saveSession('access', user);
  route.params = { groupId: 'group-1', groupName: 'Time da Vila' };
});
const target = (role: GroupRole = 'MEMBER') =>
  member({ membershipId: 'member-2', userId: 'user-2', displayName: 'Bruno', role });
function loadMembers(
  role: GroupRole = 'PRIMARY_ADMIN',
  targets = [target()],
  permissions: GroupAdminPermission[] = [],
) {
  respond(membersPath, [member({ currentUser: true, role, permissions }), ...targets], 200, 'GET');
}
test('membro comum não recebe ações de administração', async () => {
  loadMembers('MEMBER', [target('ADMIN')]);
  await renderApp(<GroupAdminsScreen />);
  await screen.findByText('Bruno');
  for (const name of [
    'Promover',
    'Remover',
    'Editar permissões',
    'Tornar principal',
    'Rebaixar',
    'Editar perfil esportivo',
  ])
    expect(screen.queryByRole('button', { name })).toBeNull();
});
test('administrador sem funções não herda permissões e informa estado', async () => {
  loadMembers('ADMIN', [target('ADMIN')]);
  await renderApp(<GroupAdminsScreen />);
  await screen.findByText('Bruno');
  expect(screen.getAllByText('Nenhuma função liberada').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Editar permissões' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tornar principal' })).toBeNull();
});
test.each<[GroupAdminPermission, string, string]>([
  ['PROMOTE_MEMBERS', 'Promover', 'Remover'],
  ['REMOVE_MEMBERS', 'Remover', 'Promover'],
  ['EDIT_PLAYER_PROFILES', 'Editar perfil esportivo', 'Promover'],
])('permissão %s libera somente sua ação', async (permission, allowed, denied) => {
  loadMembers('ADMIN', [target()], [permission]);
  await renderApp(<GroupAdminsScreen />);
  await screen.findByText('Bruno');
  expect(screen.getAllByRole('button', { name: allowed }).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: denied })).toBeNull();
});
test.each(['promote', 'demote', 'remove', 'transfer'] as const)(
  'principal confirma ação %s com identificador correto',
  async (action) => {
    const selected = target(action === 'promote' || action === 'remove' ? 'MEMBER' : 'ADMIN');
    loadMembers('PRIMARY_ADMIN', [selected]);
    const endpoint =
      action === 'transfer'
        ? '/api/groups/group-1/primary-admin'
        : action === 'remove'
          ? `${membersPath}/member-2`
          : `${membersPath}/member-2/${action}`;
    respond(
      endpoint,
      action === 'remove' ? undefined : selected,
      action === 'remove' ? 204 : 200,
      action === 'remove' ? 'DELETE' : 'PUT',
    );
    if (action !== 'transfer')
      respond(membersPath, [member({ currentUser: true, role: 'PRIMARY_ADMIN' })], 200, 'GET');
    await renderApp(<GroupAdminsScreen />);
    await screen.findByText('Bruno');
    const label =
      action === 'promote'
        ? 'Promover'
        : action === 'demote'
          ? 'Rebaixar'
          : action === 'remove'
            ? 'Remover'
            : 'Tornar principal';
    await userEvent.press(screen.getByRole('button', { name: label }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await userEvent.press(
      screen
        .getAllByRole('button', { name: action === 'transfer' ? 'Transferir cargo' : label })
        .at(-1)!,
    );
    if (action === 'transfer') {
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenCalledWith({
          pathname: '/group',
          params: { groupId: 'group-1' },
        }),
      );
      expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
        replacementMemberId: 'member-2',
      });
    } else await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  },
);
test('principal abre delegação e perfil com a identificação do membro', async () => {
  loadMembers('PRIMARY_ADMIN', [target('ADMIN')]);
  await renderApp(<GroupAdminsScreen />);
  await screen.findByText('Bruno');
  await userEvent.press(screen.getByRole('button', { name: 'Editar permissões' }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/group-admin-permissions',
    params: {
      groupId: 'group-1',
      groupName: 'Time da Vila',
      membershipId: 'member-2',
      memberName: 'Bruno',
    },
  });
  await userEvent.press(screen.getAllByRole('button', { name: 'Editar perfil esportivo' }).at(-1)!);
  expect(navigation.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: '/sports-profile',
      params: expect.objectContaining({ membershipId: 'member-2' }),
    }),
  );
});
test('falha ao promover exibe erro e conserva membro', async () => {
  loadMembers();
  respond(`${membersPath}/member-2/promote`, { message: 'Não autorizado agora.' }, 403, 'PUT');
  await renderApp(<GroupAdminsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Promover' }));
  await userEvent.press(screen.getAllByRole('button', { name: 'Promover' }).at(-1)!);
  expect(await screen.findByText('Não autorizado agora.')).toBeOnTheScreen();
  expect(screen.getByText('Bruno')).toBeOnTheScreen();
});
test.each([401, 403])(
  'membros rejeita acesso %s e retorna ao destino apropriado',
  async (status) => {
    respond(membersPath, {}, status, 'GET');
    await renderApp(<GroupAdminsScreen />);
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        status === 401 ? '/' : { pathname: '/group', params: { groupId: 'group-1' } },
      ),
    );
    if (status === 401) expect(await getAccessToken()).toBeNull();
  },
);
function loadGroup(
  role: GroupRole = 'MEMBER',
  permissions: GroupAdminPermission[] = [],
  matches = [match()],
) {
  respond(
    '/api/groups',
    [
      group({
        role,
        permissions,
        venue: 'Arena Teste',
        defaultPaymentAmount: 25,
        defaultPixKey: 'pix@onze.test',
      }),
    ],
    200,
    'GET',
  );
  respond('/api/groups/group-1/members/me/sports-profile', sportsProfile(), 200, 'GET');
  respond('/api/groups/group-1/matches', matches, 200, 'GET');
}
async function openMenu() {
  await userEvent.press(await screen.findByRole('button', { name: '☰' }));
}
test('menu de membro permite perfil, estatísticas e crédito próprio', async () => {
  loadGroup();
  await renderApp(<GroupScreen />);
  await openMenu();
  for (const name of ['Meu perfil esportivo', 'Estatísticas', 'Meu crédito', 'Sair do grupo'])
    expect(screen.getByRole('button', { name })).toBeOnTheScreen();
  for (const name of [
    'Convidar novos membros',
    'Marcar jogo',
    'Configurações do grupo',
    'Ver membros',
  ])
    expect(screen.queryByRole('button', { name })).toBeNull();
  await userEvent.press(screen.getByRole('button', { name: 'Meu crédito' }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/group-credits',
    params: { groupId: 'group-1', groupName: 'Time da Vila', canManage: 'false' },
  });
});
test('admin sem funções mantém acesso de consulta sem edição implícita', async () => {
  loadGroup('ADMIN');
  await renderApp(<GroupScreen />);
  await openMenu();
  expect(screen.getByText('Administrador sem funções liberadas')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Marcar jogo' })).toBeNull();
  await userEvent.press(screen.getByRole('button', { name: 'Ver membros' }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/group-admins',
    params: { groupId: 'group-1', groupName: 'Time da Vila' },
  });
});
test.each<[GroupAdminPermission, string, string]>([
  ['ADD_MEMBERS', 'Convidar novos membros', '/group-invite'],
  ['EDIT_GROUP', 'Configurações do grupo', '/group-settings'],
  ['SCHEDULE_GAMES', 'Marcar jogo', '/create-match'],
  ['MANAGE_PAYMENTS', 'Créditos dos jogadores', '/group-credits'],
])('menu respeita delegação %s', async (permission, label, path) => {
  loadGroup('ADMIN', [permission]);
  await renderApp(<GroupScreen />);
  await openMenu();
  await userEvent.press(screen.getByRole('button', { name: label }));
  expect(navigation.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: path,
      params: expect.objectContaining({ groupId: 'group-1' }),
    }),
  );
  if (permission === 'SCHEDULE_GAMES')
    expect(navigation.push).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          venue: 'Arena Teste',
          paymentAmount: '25',
          pixKey: 'pix@onze.test',
        }),
      }),
    );
});
test.each(['Meu perfil esportivo', 'Estatísticas'] as const)(
  'menu abre %s com o grupo correto',
  async (label) => {
    loadGroup();
    await renderApp(<GroupScreen />);
    await openMenu();
    await userEvent.press(screen.getByRole('button', { name: label }));
    expect(navigation.push).toHaveBeenCalledWith({
      pathname: label === 'Estatísticas' ? '/group-statistics' : '/sports-profile',
      params: { groupId: 'group-1', groupName: 'Time da Vila' },
    });
  },
);
test('perfil obrigatório impede consulta às partidas do grupo', async () => {
  respond('/api/groups', [group()], 200, 'GET');
  respond(
    '/api/groups/group-1/members/me/sports-profile',
    sportsProfile({ complete: false }),
    200,
    'GET',
  );
  await renderApp(<GroupScreen />);
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/sports-profile',
      params: { groupId: 'group-1', groupName: 'Time da Vila', required: 'true' },
    }),
  );
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
test.each(['MEMBER', 'PRIMARY_ADMIN'] as const)(
  'saída de %s exige fluxo apropriado',
  async (role) => {
    loadGroup(role);
    if (role === 'MEMBER') respond(`${membersPath}/me`, undefined, 204, 'DELETE');
    await renderApp(<GroupScreen />);
    await openMenu();
    await userEvent.press(screen.getByRole('button', { name: 'Sair do grupo' }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await userEvent.press(
      screen.getByRole('button', { name: role === 'MEMBER' ? 'Sair do grupo' : 'Ver membros' }),
    );
    if (role === 'MEMBER') {
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/groups'));
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } else {
      expect(navigation.push).toHaveBeenCalledWith({
        pathname: '/group-admins',
        params: { groupId: 'group-1', groupName: 'Time da Vila' },
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    }
  },
);
test('grupo ausente não carrega perfil ou jogos e permite tentar novamente', async () => {
  respond('/api/groups', [], 200, 'GET');
  loadGroup();
  await renderApp(<GroupScreen />);
  expect(await screen.findByText('Este grupo não foi encontrado na sua conta.')).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Tentar novamente' }));
  await screen.findByRole('button', { name: '☰' });
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
test('falha ao sair preserva grupo e mostra o erro', async () => {
  loadGroup();
  respond(`${membersPath}/me`, { message: 'Não foi possível sair agora.' }, 503, 'DELETE');
  await renderApp(<GroupScreen />);
  await openMenu();
  await userEvent.press(screen.getByRole('button', { name: 'Sair do grupo' }));
  await userEvent.press(screen.getByRole('button', { name: 'Sair do grupo' }));
  expect(await screen.findByText('Não foi possível sair agora.')).toBeOnTheScreen();
  expect(navigation.replace).not.toHaveBeenCalled();
});
test.each(['admins', 'group'] as const)('sem sessão em %s não consulta dados', async (name) => {
  await clearSession();
  await renderApp(name === 'group' ? <GroupScreen /> : <GroupAdminsScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
