import React from 'react';
import SportsProfileScreen from '../../app/sports-profile';
import TechnicalProfileScreen from '../../app/technical-profile';
import { saveSession, clearSession, getAccessToken } from '../../src/lib/auth-storage';
import { resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user, sportsProfile, technicalProfile } from '../support/fixtures';
import { route, navigation } from '../support/router';
import { respond, fetchMock, deferred, pendingResponse } from '../support/network';
const own = '/api/groups/group-1/members/me/sports-profile';
const other = '/api/groups/group-1/members/member-2/sports-profile';
beforeEach(async () => {
  resetGlobalLoadingForTests();
  await saveSession('access', user);
  route.params = { groupId: 'group-1', groupName: 'Time da Vila' };
});
async function select(field: string, value: string) {
  await userEvent.press(screen.getByRole('button', { name: field }));
  await userEvent.press(screen.getByRole('button', { name: value }));
}
async function toggle(label: string, value = true) {
  await fireEvent(screen.getByLabelText(label), 'valueChange', value);
}
test('perfil próprio carrega preferências e salva posições e pé dominante', async () => {
  respond(own, sportsProfile(), 200, 'GET');
  respond(own, sportsProfile({ dominantFoot: 'LEFT' }), 200, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await screen.findByText('MEU PERFIL ESPORTIVO');
  await userEvent.press(screen.getByRole('button', { name: 'Esquerdo' }));
  await toggle('Posso jogar no gol quando necessário');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar perfil esportivo' }));
  expect(
    await screen.findByText('Seu perfil esportivo foi atualizado neste grupo.'),
  ).toBeOnTheScreen();
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    primaryPosition: 'MIDFIELDER',
    canPlayGoalkeeper: true,
    dominantFoot: 'LEFT',
  });
});
test('perfil incompleto exige principal, segunda posição habilitada e pé dominante', async () => {
  respond(
    own,
    sportsProfile({ primaryPosition: null, positions: [], dominantFoot: null, complete: false }),
    200,
    'GET',
  );
  await renderApp(<SportsProfileScreen />);
  const save = await screen.findByRole('button', { name: 'Salvar perfil esportivo' });
  await userEvent.press(save);
  expect(screen.getByText('Escolha sua posição principal.')).toBeOnTheScreen();
  await select('Posição principal', 'Meio-campo');
  await toggle('Deseja adicionar uma segunda posição?');
  await userEvent.press(save);
  expect(screen.getByText('Escolha sua segunda posição.')).toBeOnTheScreen();
  await select('Segunda posição', 'Zagueiro');
  await userEvent.press(save);
  expect(screen.getByText('Escolha seu pé dominante.')).toBeOnTheScreen();
  expect(fetchMock).toHaveBeenCalledTimes(1);
}, 20000);
test('segunda posição não repete a principal e pode ser removida', async () => {
  respond(
    own,
    sportsProfile({ secondaryPosition: 'DEFENDER', positions: ['MIDFIELDER', 'DEFENDER'] }),
    200,
    'GET',
  );
  respond(own, sportsProfile(), 200, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Segunda posição' }));
  expect(screen.getByRole('button', { name: 'Meio-campo' })).toBeDisabled();
  await userEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
  await toggle('Deseja adicionar uma segunda posição?', false);
  await userEvent.press(screen.getByRole('button', { name: 'Salvar perfil esportivo' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).not.toHaveProperty(
    'secondaryPosition',
  );
});
test('goleiro como posição remove disponibilidade voluntária e normaliza payload', async () => {
  respond(own, sportsProfile({ canPlayGoalkeeper: true }), 200, 'GET');
  respond(own, sportsProfile(), 200, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await screen.findByText('MEU PERFIL ESPORTIVO');
  await select('Posição principal', 'Goleiro');
  expect(screen.queryByLabelText('Posso jogar no gol quando necessário')).toBeNull();
  await userEvent.press(screen.getByRole('button', { name: 'Salvar perfil esportivo' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    primaryPosition: 'GOALKEEPER',
    canPlayGoalkeeper: false,
  });
});
test.each([true, false])('perfil obrigatório preserva destino da partida: %s', async (hasMatch) => {
  route.params = {
    ...route.params,
    required: 'true',
    ...(hasMatch ? { matchId: 'match-1', sharePrompt: '1' } : {}),
  };
  respond(own, sportsProfile(), 200, 'GET');
  respond(own, sportsProfile(), 200, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Salvar perfil esportivo' }));
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith(
      hasMatch
        ? { pathname: '/match', params: { matchId: 'match-1', sharePrompt: '1' } }
        : { pathname: '/group', params: { groupId: 'group-1' } },
    ),
  );
});
test('perfil de membro usa contrato administrativo e abre sua avaliação', async () => {
  route.params.membershipId = 'member-2';
  respond(other, sportsProfile({ displayName: 'Bruno' }), 200, 'GET');
  respond(other, sportsProfile(), 200, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await userEvent.press(
    await screen.findByRole('button', { name: 'Avaliar habilidades e ver overalls' }),
  );
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/technical-profile',
    params: { groupId: 'group-1', memberName: 'Bruno', membershipId: 'member-2' },
  });
  await userEvent.press(screen.getByRole('button', { name: 'Salvar perfil esportivo' }));
  expect(await screen.findByText('Perfil e avaliação técnica atualizados.')).toBeOnTheScreen();
});
test('legado de posições preenche principal e secundária sem campos novos', async () => {
  respond(
    own,
    sportsProfile({
      primaryPosition: null,
      secondaryPosition: null,
      positions: ['DEFENDER', 'MIDFIELDER'],
    }),
    200,
    'GET',
  );
  await renderApp(<SportsProfileScreen />);
  expect(await screen.findByText('Zagueiro')).toBeOnTheScreen();
  expect(screen.getByText('Meio-campo')).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Ver meus níveis' }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/technical-profile',
    params: { groupId: 'group-1', memberName: 'Ana Silva' },
  });
});
test('envio de perfil bloqueia nova submissão até a resposta', async () => {
  respond(own, sportsProfile(), 200, 'GET');
  const response = deferred<unknown>();
  pendingResponse(own, response.promise, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Salvar perfil esportivo' }));
  expect(screen.getByRole('button', { name: 'Salvando...' })).toBeDisabled();
  await userEvent.press(screen.getByRole('button', { name: 'Salvando...' }));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(() => response.resolve(sportsProfile()));
  expect(
    await screen.findByText('Seu perfil esportivo foi atualizado neste grupo.'),
  ).toBeOnTheScreen();
});
test.each(['load', 'save'] as const)('401 ao %s perfil remove a sessão', async (stage) => {
  respond(own, stage === 'load' ? {} : sportsProfile(), stage === 'load' ? 401 : 200, 'GET');
  if (stage === 'save') respond(own, {}, 401, 'PUT');
  await renderApp(<SportsProfileScreen />);
  if (stage === 'save')
    await userEvent.press(await screen.findByRole('button', { name: 'Salvar perfil esportivo' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await getAccessToken()).toBeNull();
});
test('falha de salvamento mantém o formulário para corrigir e reenviar', async () => {
  respond(own, sportsProfile(), 200, 'GET');
  respond(own, { message: 'Perfil não atualizado.' }, 503, 'PUT');
  await renderApp(<SportsProfileScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Salvar perfil esportivo' }));
  expect(await screen.findByText('Perfil não atualizado.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salvar perfil esportivo' })).toBeEnabled();
});
test('perfil obrigatório permite retornar aos grupos sem salvar', async () => {
  route.params.required = 'true';
  respond(own, sportsProfile(), 200, 'GET');
  await renderApp(<SportsProfileScreen />);
  await screen.findByText('MEU PERFIL ESPORTIVO');
  await userEvent.press(screen.getByRole('button', { name: 'Voltar' }));
  expect(navigation.replace).toHaveBeenCalledWith('/groups');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
const technical = '/api/groups/group-1/members/me/technical-profile';
const editTechnical = '/api/groups/group-1/members/member-2/technical-profile';
test('membro consulta avaliação técnica sem controles de edição', async () => {
  respond(technical, technicalProfile(), 200, 'GET');
  await renderApp(<TechnicalProfileScreen />);
  expect(await screen.findByText('MINHA AVALIAÇÃO TÉCNICA')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Salvar avaliação' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Aumentar Passe/ })).toBeNull();
  expect(screen.getByText('30/50')).toBeOnTheScreen();
});
test('avaliação vazia mostra falta de dados e ausência de notas', async () => {
  respond(
    technical,
    technicalProfile({
      ratings: {},
      generalOverall: { ...technicalProfile().generalOverall, overall: null },
      positionOveralls: [],
    }),
    200,
    'GET',
  );
  await renderApp(<TechnicalProfileScreen />);
  expect(await screen.findByText('Sem dados')).toBeOnTheScreen();
  expect(
    screen.getByText('Suas habilidades ainda não foram avaliadas neste grupo.'),
  ).toBeOnTheScreen();
});
test('administrador edita e limpa notas sem preencher habilidades não avaliadas', async () => {
  route.params.membershipId = 'member-2';
  respond(editTechnical, technicalProfile(), 200, 'GET');
  respond(editTechnical, technicalProfile({ ratings: {} }), 200, 'PUT');
  await renderApp(<TechnicalProfileScreen />);
  await screen.findByRole('button', { name: 'Salvar avaliação' });
  await userEvent.press(screen.getByRole('button', { name: 'Marcar Passe como não avaliado' }));
  await userEvent.press(screen.getByRole('button', { name: 'Salvar avaliação' }));
  expect(
    await screen.findByText(
      'Avaliação técnica atualizada. Habilidades não avaliadas continuaram sem nota.',
    ),
  ).toBeOnTheScreen();
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ ratings: {} });
});
test('falha ao salvar avaliação técnica preserva notas para nova tentativa', async () => {
  route.params.membershipId = 'member-2';
  respond(editTechnical, technicalProfile(), 200, 'GET');
  respond(editTechnical, { message: 'Avaliação não salva.' }, 503, 'PUT');
  await renderApp(<TechnicalProfileScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Salvar avaliação' }));
  expect(await screen.findByText('Avaliação não salva.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salvar avaliação' })).toBeEnabled();
});
test('401 na consulta técnica retorna ao login', async () => {
  respond(technical, {}, 401, 'GET');
  await renderApp(<TechnicalProfileScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await getAccessToken()).toBeNull();
});
test.each(['sports', 'technical'] as const)('sem sessão: %s não consulta API', async (kind) => {
  await clearSession();
  await renderApp(kind === 'sports' ? <SportsProfileScreen /> : <TechnicalProfileScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
