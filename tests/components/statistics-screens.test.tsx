import React from 'react';
import GroupStatisticsScreen from '../../app/group-statistics';
import PlayerStatisticsScreen from '../../app/player-statistics';
import { saveSession, clearSession, getAccessToken } from '../../src/lib/auth-storage';
import { resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { renderApp, screen, userEvent, fireEvent, waitFor } from '../support/render';
import {
  user,
  groupStatistics,
  playerStatistics,
  statisticsPlayer,
  season,
} from '../support/fixtures';
import type { StatisticsRankingMetric } from '../../src/lib/statistics';
import { respond, fetchMock } from '../support/network';
import { route, navigation } from '../support/router';
const base = '/api/groups/group-1/statistics';
beforeEach(async () => {
  resetGlobalLoadingForTests();
  await saveSession('access', user);
  route.params = { groupId: 'group-1', groupName: 'Time da Vila' };
});
test('ranking geral mostra totais e abre histórico próprio e jogo', async () => {
  respond(base, groupStatistics(), 200, 'GET');
  await renderApp(<GroupStatisticsScreen />);
  expect(await screen.findByText('Ranking do grupo')).toBeOnTheScreen();
  expect(screen.getByText('MEU DESEMPENHO')).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Ver histórico' }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/player-statistics',
    params: {
      groupId: 'group-1',
      groupName: 'Time da Vila',
      userId: 'user-1',
      displayName: 'Ana Silva',
      seasonId: '',
    },
  });
  await userEvent.press(screen.getByRole('button', { name: /Arena Teste/ }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/live-match',
    params: { matchId: 'match-1' },
  });
  expect(screen.queryByRole('button', { name: 'Iniciar nova temporada' })).toBeNull();
});
test('primeiro ranking explica ausência de jogos encerrados', async () => {
  respond(base, groupStatistics({ finishedMatches: 0, matchHistory: [] }), 200, 'GET');
  await renderApp(<GroupStatisticsScreen />);
  expect(await screen.findByText('O primeiro ranking começa no apito final')).toBeOnTheScreen();
});
test.each<[StatisticsRankingMetric, string]>([
  ['assists', 'Assistências'],
  ['losses', 'Derrotas'],
  ['penaltiesMissed', 'Pênaltis perdidos'],
  ['foulsSuffered', 'Faltas sofridas'],
])('troca ranking para %s sem consultar API novamente', async (metric, label) => {
  const data = groupStatistics();
  data.rankings[metric] = [
    { rank: 1, userId: 'former', displayName: 'Bruno', currentUser: false, value: 2 },
  ];
  data.players.push(
    statisticsPlayer({
      userId: 'former',
      displayName: 'Bruno',
      currentMember: false,
      currentUser: false,
    }),
  );
  respond(base, data, 200, 'GET');
  await renderApp(<GroupStatisticsScreen />);
  await screen.findByText('Ranking do grupo');
  await fireEvent.press(screen.getAllByText(label).at(-1)!);
  expect(screen.getByText('Bruno')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Bruno'));
  expect(navigation.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: '/player-statistics',
      params: expect.objectContaining({ userId: 'former' }),
    }),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('temporada encerrada consulta seu identificador e mantém histórico preservado', async () => {
  respond(base, groupStatistics(), 200, 'GET');
  respond(base, groupStatistics({ selectedSeasonId: 'season-1' }), 200, 'GET');
  await renderApp(<GroupStatisticsScreen />);
  await userEvent.press(
    await screen.findByRole('button', { name: 'Selecionar ranking geral ou temporada' }),
  );
  await userEvent.press(screen.getByRole('button', { name: 'Temporada 1 · encerrada' }));
  expect(
    await screen.findByText(
      'Temporada encerrada: seus resultados estão preservados e não serão alterados.',
    ),
  ).toBeOnTheScreen();
  expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get('seasonId')).toBe('season-1');
});
test('nova temporada exige permissão, confirmação e versão atual antes de recarregar', async () => {
  respond(base, groupStatistics({ canManageSeasons: true }), 200, 'GET');
  respond(`${base}/seasons`, season({ id: 'season-3', number: 3 }));
  respond(
    base,
    groupStatistics({
      selectedSeasonId: 'season-3',
      seasons: [season({ id: 'season-3', number: 3 })],
    }),
    200,
    'GET',
  );
  await renderApp(<GroupStatisticsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Iniciar nova temporada' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await userEvent.press(screen.getByRole('button', { name: 'Iniciar temporada' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    expectedCurrentSeasonId: 'season-2',
  });
  expect(new URL(String(fetchMock.mock.calls[2][0])).searchParams.get('seasonId')).toBe('season-3');
});
test('conflito de temporada é exibido sem descartar ranking carregado', async () => {
  respond(base, groupStatistics({ canManageSeasons: true }), 200, 'GET');
  respond(`${base}/seasons`, { message: 'Outra temporada já foi iniciada.' }, 409);
  await renderApp(<GroupStatisticsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Iniciar nova temporada' }));
  await userEvent.press(screen.getByRole('button', { name: 'Iniciar temporada' }));
  expect(await screen.findByText('Outra temporada já foi iniciada.')).toBeOnTheScreen();
  expect(screen.getByText('Ranking do grupo')).toBeOnTheScreen();
});
test('falha de consulta oferece nova tentativa', async () => {
  respond(base, { message: 'Estatísticas indisponíveis.' }, 503, 'GET');
  respond(base, groupStatistics(), 200, 'GET');
  await renderApp(<GroupStatisticsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Ranking do grupo')).toBeOnTheScreen();
});
test('histórico individual inclui temporada e abre a partida encerrada', async () => {
  route.params = { ...route.params, userId: user.id, seasonId: 'season-1' };
  respond(
    `${base}/players/user-1`,
    playerStatistics({
      season: season({ id: 'season-1', number: 1, endedAt: '2026-11-01T00:00:00Z' }),
    }),
    200,
    'GET',
  );
  await renderApp(<PlayerStatisticsScreen />);
  expect(await screen.findByText('SEU HISTÓRICO')).toBeOnTheScreen();
  expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('seasonId')).toBe('season-1');
  await userEvent.press(screen.getByRole('button', { name: /Arena Teste/ }));
  expect(navigation.push).toHaveBeenCalledWith({
    pathname: '/live-match',
    params: { matchId: 'match-1' },
  });
});
test('ex-membro mantém histórico e estado vazio quando não há jogos no período', async () => {
  route.params.userId = 'former';
  respond(
    `${base}/players/former`,
    playerStatistics({
      player: statisticsPlayer({
        userId: 'former',
        displayName: 'Bruno',
        currentMember: false,
        currentUser: false,
      }),
      matchHistory: [],
    }),
    200,
    'GET',
  );
  await renderApp(<PlayerStatisticsScreen />);
  expect(await screen.findByText('EX-MEMBRO • HISTÓRICO PRESERVADO')).toBeOnTheScreen();
  expect(screen.getByText('Nenhum jogo encerrado')).toBeOnTheScreen();
});
test('voltar sem pilha conserva grupo e temporada do histórico', async () => {
  navigation.canGoBack.mockReturnValue(false);
  route.params = { ...route.params, userId: user.id, seasonId: 'season-1' };
  respond(`${base}/players/user-1`, playerStatistics(), 200, 'GET');
  await renderApp(<PlayerStatisticsScreen />);
  await screen.findByText('SEU HISTÓRICO');
  await userEvent.press(screen.getByRole('button', { name: 'Voltar' }));
  expect(navigation.replace).toHaveBeenCalledWith({
    pathname: '/group-statistics',
    params: { groupId: 'group-1', groupName: 'Time da Vila', seasonId: 'season-1' },
  });
});
test.each(['group', 'player'] as const)('401 em %s remove sessão e abre login', async (kind) => {
  route.params.userId = user.id;
  respond(kind === 'group' ? base : `${base}/players/user-1`, {}, 401, 'GET');
  await renderApp(kind === 'group' ? <GroupStatisticsScreen /> : <PlayerStatisticsScreen />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(await getAccessToken()).toBeNull();
});
test.each(['group', 'player'] as const)(
  'sem sessão em %s não consulta estatísticas',
  async (kind) => {
    route.params.userId = user.id;
    await clearSession();
    await renderApp(kind === 'group' ? <GroupStatisticsScreen /> : <PlayerStatisticsScreen />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
