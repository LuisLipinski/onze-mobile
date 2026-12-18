import '../support/screen-boundaries';
import React from 'react';
import MatchTeamsScreen from '../../app/match-teams';
import MatchScreen from '../../app/match';
import LiveMatchScreen from '../../app/live-match';
import { saveSession } from '../../src/lib/auth-storage';
import { renderApp, screen, userEvent, waitFor } from '../support/render';
import { user, match, teams, live, goal, sportsProfile } from '../support/fixtures';
import { respond, fetchMock } from '../support/network';
import { route, navigation } from '../support/router';

test('forma e inicia dois jogos do mesmo grupo e registra gol no primeiro com a escalação original', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-02T18:21:00Z'));
  await saveSession('access', user);
  let view: Awaited<ReturnType<typeof renderApp>> | undefined;
  const rosters = ['match-1', 'match-2'].map((id, index) =>
    teams({
      matchId: id,
      canManageTeams: true,
      teams: teams().teams.map((team) => ({
        ...team,
        assignments: team.assignments.map((player) => ({ ...player, id: `${id}-${player.id}`, participantId: index === 0 ? player.participantId : `${id}-${player.participantId}` })),
      })),
    }),
  );
  const firstScorer = rosters[0].teams[0].assignments[0];
  expect(rosters[1].teams[0].assignments[0].participantId).not.toBe(firstScorer.participantId);
  expect(rosters[1].teams[0].assignments[0].id).not.toBe(firstScorer.id);

  async function mount(element: React.ReactElement) {
    if (view) await view.rerender(element);
    else view = await renderApp(element);
  }
  async function openLive(index: number, scored = false) {
    const id = rosters[index].matchId;
    route.params = { matchId: id };
    const event = goal({ matchId: id, scorerAssignmentId: firstScorer.id });
    respond(`/api/matches/${id}`, match({ id, groupId: 'group-1', status: 'IN_PROGRESS' }), 200, 'GET');
    respond(`/api/matches/${id}/teams`, rosters[index], 200, 'GET');
    respond(`/api/matches/${id}/live`, live({
      matchId: id, canManage: true, goalEvents: scored ? [event] : [],
      scores: live().scores.map((side) => ({ ...side, score: scored && side.sideNumber === 1 ? 1 : 0 })),
    }), 200, 'GET');
    await mount(<LiveMatchScreen />);
    await screen.findByRole('tab', { name: 'Partida' });
  }
  async function formAndStart(index: number) {
    const roster = rosters[index];
    const id = roster.matchId;
    const path = `/api/matches/${id}`;
    route.params = { matchId: id };
    respond(`${path}/teams`, { ...roster, teams: [] }, 200, 'GET');
    respond(`${path}/teams/reserves`, { matchId: id, reserveAssignmentIds: [] }, 200, 'GET');
    respond(`${path}/teams/generate`, roster);
    respond(`${path}/teams/reserves/auto`, { matchId: id, reserveAssignmentIds: [] });
    await mount(<MatchTeamsScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Formar times automaticamente' }));
    await screen.findByRole('button', { name: 'Gerar novamente' });

    respond(path, match({ id, groupId: 'group-1', canManageLive: true }), 200, 'GET');
    respond('/api/groups/group-1/members/me/sports-profile', sportsProfile(), 200, 'GET');
    respond(`${path}/teams/images`, roster.teams.map(({ teamNumber, name, imageUrl }) => ({ teamNumber, name, imageUrl })), 200, 'GET');
    respond(`${path}/live/start`, match({ id, groupId: 'group-1', status: 'IN_PROGRESS' }), 200, 'PUT');
    await mount(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Iniciar jogo' }));
    await screen.findByLabelText('Nome do time 1');
    await userEvent.press(screen.getAllByRole('button', { name: 'Iniciar jogo' }).at(-1)!);
    await waitFor(() => expect(navigation.push).toHaveBeenLastCalledWith({
      pathname: '/live-match', params: { matchId: id },
    }));
    await openLive(index);
  }

  await formAndStart(0);
  await formAndStart(1);
  // Switch the existing live screen back to game 1, as the Router does when params change.
  await openLive(0);
  respond('/api/matches/match-1/live/goals', {
    event: goal({ scorerAssignmentId: firstScorer.id }),
    liveMatch: live({
      canManage: true, goalEvents: [goal({ scorerAssignmentId: firstScorer.id })],
      scores: live().scores.map((side) => ({ ...side, score: side.sideNumber === 1 ? 1 : 0 })),
    }),
  }, 201);
  await userEvent.press(screen.getByLabelText('Aumentar placar de Preto'));
  await userEvent.press(screen.getByRole('button', { name: /Ana Silva/ }));
  await userEvent.press(screen.getByRole('button', { name: 'Salvar gol' }));
  expect(await screen.findByText('Linha do tempo')).toBeOnTheScreen();
  const goalRequests = fetchMock.mock.calls.filter(([url, init]) =>
    new URL(String(url)).pathname.endsWith('/live/goals') && init?.method === 'POST',
  );
  expect(goalRequests).toHaveLength(1);
  expect(new URL(String(goalRequests[0][0])).pathname).toBe('/api/matches/match-1/live/goals');
  expect(JSON.parse(String(goalRequests[0][1]?.body))).toMatchObject({
    scorerAssignmentId: firstScorer.id, sideNumber: 1,
  });
  await openLive(1);
  expect(screen.queryByText('Linha do tempo')).toBeNull();
  // Returning once more proves the first game's goal survives changing routes.
  await openLive(0, true);
  expect(await screen.findByText('Linha do tempo')).toBeOnTheScreen();
  const actions = fetchMock.mock.calls.filter(([url, init]) =>
    /\/(teams\/generate|live\/start)$/.test(new URL(String(url)).pathname) && init?.method !== 'GET',
  ).map(([url]) => new URL(String(url)).pathname);
  expect(actions).toEqual([
    '/api/matches/match-1/teams/generate', '/api/matches/match-1/live/start',
    '/api/matches/match-2/teams/generate', '/api/matches/match-2/live/start',
  ]);
});


test('jogador ocupado é identificado na formação e a tela permite corrigir a escalação', async () => {
  await saveSession('access', user);
  route.params = { matchId: 'match-2' };
  const path = '/api/matches/match-2/teams';
  const message = 'Ana Silva: já está em outro jogo em andamento. Remova da escalação deste jogo para continuar.';
  respond(path, teams({ matchId: 'match-2', canManageTeams: true, teams: [] }), 200, 'GET');
  respond(`${path}/reserves`, { matchId: 'match-2', reserveAssignmentIds: [] }, 200, 'GET');
  respond(`${path}/generate`, { code: 'PLAYER_ALREADY_IN_LIVE_MATCH', message }, 409);
  await renderApp(<MatchTeamsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Formar times automaticamente' }));
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Formar times automaticamente' })).toBeEnabled();
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/live/start'))).toBe(false);
});

test('início revalida jogadores de escalação pronta e exibe quem está em outro jogo', async () => {
  await saveSession('access', user);
  route.params = { matchId: 'match-2' };
  const path = '/api/matches/match-2';
  const message = 'Ana Silva: já está em outro jogo em andamento. Remova da escalação deste jogo para continuar.';
  respond(path, match({ id: 'match-2', canManageLive: true }), 200, 'GET');
  respond('/api/groups/group-1/members/me/sports-profile', sportsProfile(), 200, 'GET');
  respond(`${path}/teams/images`, teams().teams.map(({ teamNumber, name, imageUrl }) => ({ teamNumber, name, imageUrl })), 200, 'GET');
  respond(`${path}/live/start`, { code: 'PLAYER_ALREADY_IN_LIVE_MATCH', message }, 409, 'PUT');
  await renderApp(<MatchScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Iniciar jogo' }));
  await screen.findByLabelText('Nome do time 1');
  await userEvent.press(screen.getAllByRole('button', { name: 'Iniciar jogo' }).at(-1)!);
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(navigation.push).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/live-match' }));
});
