import React from 'react';
import { Platform } from 'react-native';
import {
  DateTimePickerAndroid,
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import EditMatchPlayerConfigScreen from '../../app/edit-match-player-config';
import ExtendMatchSignupScreen from '../../app/extend-match-signup';
import AddMatchGuestScreen from '../../app/add-match-guest';
import { saveSession, clearSession } from '../../src/lib/auth-storage';
import { resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user, match } from '../support/fixtures';
import { respond, fetchMock, pendingResponse, deferred } from '../support/network';
import { route, navigation } from '../support/router';
const base = '/api/matches/match-1';
beforeEach(async () => {
  resetGlobalLoadingForTests();
  await saveSession('access', user);
  route.params = { matchId: 'match-1' };
  jest.replaceProperty(Platform, 'OS', 'android');
});
async function choose(label: string, value: Date) {
  await userEvent.press(screen.getByRole('button', { name: new RegExp(`^${label}:`) }));
  const config = jest.mocked(DateTimePickerAndroid.open).mock.calls.at(-1)![0];
  await act(() => config.onValueChange?.({} as DateTimePickerEvent, value));
}
test('troca de modalidade redefine ideal e limites antes de salvar', async () => {
  respond(base, match({ minimumPlayers: 14 }), 200, 'GET');
  respond(`${base}/player-configuration`, match(), 200, 'PUT');
  await renderApp(<EditMatchPlayerConfigScreen />);
  await screen.findAllByDisplayValue('14');
  await userEvent.press(screen.getByRole('button', { name: 'Futsal' }));
  expect(screen.getAllByDisplayValue('10')).toHaveLength(2);
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configuração' }));
  await waitFor(() => expect(navigation.back).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    modality: 'FUTSAL',
    minimumPlayers: 10,
    maxPlayers: 10,
  });
});
test('máximo acompanha mínimo até ser personalizado', async () => {
  respond(base, match({ minimumPlayers: 14 }), 200, 'GET');
  respond(`${base}/player-configuration`, match(), 200, 'PUT');
  await renderApp(<EditMatchPlayerConfigScreen />);
  await screen.findAllByDisplayValue('14');
  await fireEvent.changeText(screen.getAllByDisplayValue('14')[0], '8');
  expect(screen.getAllByDisplayValue('8')).toHaveLength(2);
  await fireEvent.changeText(screen.getAllByDisplayValue('8')[1], '1000');
  await fireEvent.changeText(screen.getByDisplayValue('8'), '12');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configuração' }));
  await waitFor(() => expect(navigation.back).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    modality: 'FUT7',
    minimumPlayers: 12,
    maxPlayers: 1000,
  });
});
test('mínimo maior que máximo e máximo vazio não são enviados', async () => {
  respond(base, match({ minimumPlayers: 6 }), 200, 'GET');
  await renderApp(<EditMatchPlayerConfigScreen />);
  await screen.findByDisplayValue('6');
  await fireEvent.changeText(screen.getByDisplayValue('6'), '15');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configuração' }));
  expect(
    screen.getByText('A quantidade mínima não pode ultrapassar a quantidade máxima de jogadores.'),
  ).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByDisplayValue('14'), '');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configuração' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('erro ao carregar configuração não libera salvamento', async () => {
  respond(base, { message: 'Jogo indisponível.' }, 503, 'GET');
  await renderApp(<EditMatchPlayerConfigScreen />);
  expect(await screen.findByText('Jogo indisponível.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salvar configuração' })).toBeDisabled();
});
test('falha de atualização mantém valores para nova tentativa', async () => {
  respond(base, match(), 200, 'GET');
  respond(`${base}/player-configuration`, { message: 'Configuração não salva.' }, 403, 'PUT');
  await renderApp(<EditMatchPlayerConfigScreen />);
  await screen.findByDisplayValue('6');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configuração' }));
  expect(await screen.findByText('Configuração não salva.')).toBeOnTheScreen();
  expect(navigation.back).not.toHaveBeenCalled();
});
test.each([true, false])(
  'novo prazo envia apenas datas necessárias, com cobrança %s',
  async (paymentRequired) => {
    respond(base, match({ paymentRequired, paymentDeadline: '2026-11-05T19:00:00Z' }), 200, 'GET');
    respond(`${base}/minimum-player-decision/extend`, {}, 200, 'PUT');
    await renderApp(<ExtendMatchSignupScreen />);
    await screen.findByRole('button', { name: 'Confirmar novo prazo' });
    await choose('Nova data limite de inscrição', new Date(2026, 10, 5));
    await choose('Novo horário limite de inscrição', new Date(2026, 10, 5, 17, 0));
    await userEvent.press(screen.getByRole('button', { name: 'Confirmar novo prazo' }));
    await waitFor(() => expect(navigation.back).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      signupDeadlineDate: '2026-11-05',
      signupDeadlineTime: '17:00:00',
      paymentDeadlineDate: paymentRequired ? '2026-11-05' : null,
      paymentDeadlineTime: paymentRequired ? '19:00:00' : null,
    });
  },
);
test('novo prazo vazio é recusado e prazo de pagamento também deve ser válido', async () => {
  respond(base, match({ paymentRequired: true }), 200, 'GET');
  await renderApp(<ExtendMatchSignupScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Confirmar novo prazo' }));
  expect(screen.getByText('Informe a nova data e hora do prazo de inscrição.')).toBeOnTheScreen();
  await choose('Nova data limite de inscrição', new Date(2026, 10, 5));
  await choose('Novo horário limite de inscrição', new Date(2026, 10, 5, 17));
  await userEvent.press(screen.getByRole('button', { name: 'Confirmar novo prazo' }));
  expect(screen.getByText('Revise também a data e hora limite do pagamento.')).toBeOnTheScreen();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('servidor rejeitando prazo conserva formulário', async () => {
  respond(base, match(), 200, 'GET');
  respond(
    `${base}/minimum-player-decision/extend`,
    { message: 'Prazo inválido para esta ocorrência.' },
    409,
    'PUT',
  );
  await renderApp(<ExtendMatchSignupScreen />);
  await screen.findByRole('button', { name: 'Confirmar novo prazo' });
  await choose('Nova data limite de inscrição', new Date(2026, 10, 5));
  await choose('Novo horário limite de inscrição', new Date(2026, 10, 5, 17));
  await userEvent.press(screen.getByRole('button', { name: 'Confirmar novo prazo' }));
  expect(await screen.findByText('Prazo inválido para esta ocorrência.')).toBeOnTheScreen();
});
test('convidado exige nome e posição e envia apenas o cadastro da partida', async () => {
  respond(`${base}/guests`, match());
  await renderApp(<AddMatchGuestScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  expect(screen.getByText('Informe o nome do convidado.')).toBeOnTheScreen();
  await userEvent.type(screen.getByPlaceholderText('Ex.: João'), ' Bruno ');
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  expect(screen.getByText('Escolha a posição principal do convidado.')).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Posição principal do convidado' }));
  await userEvent.press(screen.getByRole('button', { name: 'Zagueiro' }));
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  await waitFor(() => expect(navigation.back).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
    displayName: 'Bruno',
    primaryPosition: 'DEFENDER',
  });
});
test('convite de goleiro começa com posição correta e preserva erro', async () => {
  route.params.goalkeeper = 'true';
  respond(`${base}/guests`, { message: 'Sem vaga de goleiro.' }, 409);
  await renderApp(<AddMatchGuestScreen />);
  expect(screen.getByText('Convidar goleiro')).toBeOnTheScreen();
  await userEvent.type(screen.getByPlaceholderText('Ex.: João'), 'Bruno');
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  expect(await screen.findByText('Sem vaga de goleiro.')).toBeOnTheScreen();
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
    primaryPosition: 'GOALKEEPER',
  });
});
test('avaliação de convidado requer permissão explícita e envia notas parciais', async () => {
  route.params = { matchId: 'match-1', goalkeeper: 'true', canEvaluate: 'true' };
  respond(
    '/api/technical/configuration',
    {
      positionImportantSkills: { GOALKEEPER: ['PASSING'] },
      futsalImportantSkills: {},
      minimumRating: 1,
      maximumRating: 10,
      pointsPerRatingUnit: 5,
    },
    200,
    'GET',
  );
  respond(`${base}/guests`, match());
  await renderApp(<AddMatchGuestScreen />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await userEvent.type(screen.getByPlaceholderText('Ex.: João'), 'Bruno');
  await fireEvent(screen.getByLabelText('Avaliar jogador convidado'), 'valueChange', true);
  await userEvent.press(screen.getByRole('button', { name: 'Aumentar Passe em meia estrela' }));
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  await waitFor(() => expect(navigation.back).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    ratings: { PASSING: 1 },
  });
});
test('convidado sem avaliação não consulta configuração técnica', async () => {
  route.params.goalkeeper = 'true';
  await renderApp(<AddMatchGuestScreen />);
  expect(screen.queryByLabelText('Avaliar jogador convidado')).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
test('envio de convidado pendente bloqueia duplicação', async () => {
  route.params.goalkeeper = 'true';
  const reply = deferred<unknown>();
  pendingResponse(`${base}/guests`, reply.promise);
  await renderApp(<AddMatchGuestScreen />);
  await userEvent.type(screen.getByPlaceholderText('Ex.: João'), 'Bruno');
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
  expect(screen.getByRole('button', { name: 'Adicionando...' })).toBeDisabled();
  await userEvent.press(screen.getByRole('button', { name: 'Adicionando...' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(() => reply.resolve(match()));
});
test.each(['configuration', 'deadline', 'guest'] as const)(
  'sem sessão em %s não envia dados',
  async (kind) => {
    await clearSession();
    route.params.goalkeeper = 'true';
    await renderApp(
      kind === 'configuration' ? (
        <EditMatchPlayerConfigScreen />
      ) : kind === 'deadline' ? (
        <ExtendMatchSignupScreen />
      ) : (
        <AddMatchGuestScreen />
      ),
    );
    if (kind === 'guest') {
      await userEvent.type(screen.getByPlaceholderText('Ex.: João'), 'Bruno');
      await userEvent.press(screen.getByRole('button', { name: 'Adicionar convidado' }));
    }
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
