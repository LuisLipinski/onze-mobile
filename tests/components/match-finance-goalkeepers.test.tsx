import { emitAppState } from '../support/screen-boundaries';
import { uploadResponse, uploadFailure, uploads } from '../support/uploads';
import React from 'react';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import MatchScreen from '../../app/match';
import { saveSession } from '../../src/lib/auth-storage';
import type {
  FootballMatch,
  PaymentSettlementStatus,
  PaymentStatus,
  CreditAllocationStatus,
} from '../../src/lib/api';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user, match, attendance, sportsProfile, member } from '../support/fixtures';
import { respond, fetchMock } from '../support/network';
import { route, navigation } from '../support/router';

const base = '/api/matches/match-1';
function notification(matchId: string): Notifications.Notification {
  return {
    date: 0,
    request: {
      identifier: 'notice-1',
      trigger: null,
      content: { title: null, subtitle: null, body: null, sound: null, categoryIdentifier: null, data: { matchId } },
    },
  };
}
beforeEach(async () => {
  await saveSession('access', user);
  route.params = { matchId: 'match-1' };
});
function load(data = match()) {
  respond(base, data, 200, 'GET');
  respond('/api/groups/group-1/members/me/sports-profile', sportsProfile(), 200, 'GET');
}
function paid(overrides: Partial<FootballMatch> = {}) {
  return match({
    paymentRequired: true,
    paymentAmount: 25,
    pixKey: 'pix@onze.test',
    paymentOpen: true,
    myAttendance: 'GOING',
    myPaymentStatus: 'PAID',
    canManagePayments: true,
    ...overrides,
  });
}
async function open(data = match()) {
  load(data);
  const ui = await renderApp(<MatchScreen />);
  await screen.findByRole('button', { name: 'Compartilhar jogo' });
  return ui;
}
const closedPayments: {
  settlement: PaymentSettlementStatus | null;
  payment: PaymentStatus;
  available: boolean;
  message: RegExp;
}[] = [
  {
    settlement: 'REVIEW_REQUIRED',
    payment: 'REPORTED',
    available: false,
    message: /O acerto aguarda a conferência do PIX/,
  },
  {
    settlement: 'REVIEW_REQUIRED',
    payment: 'REPORTED',
    available: true,
    message: /Sua vaga já foi preenchida e o administrador pode concluir/,
  },
  {
    settlement: 'PENDING',
    payment: 'PAID',
    available: false,
    message: /Seu pagamento permanece protegido e o acerto ficará bloqueado/,
  },
  {
    settlement: 'PENDING',
    payment: 'PAID',
    available: true,
    message: /Sua vaga foi preenchida. O administrador já pode registrar/,
  },
  {
    settlement: 'NOT_RECEIVED',
    payment: 'CANCELLED',
    available: true,
    message: /nenhum pagamento foi localizado/,
  },
  {
    settlement: 'REFUNDED',
    payment: 'PAID',
    available: true,
    message: /O administrador registrou que o pagamento foi reembolsado/,
  },
  {
    settlement: 'CREDITED',
    payment: 'PAID',
    available: true,
    message: /O valor ficou registrado como crédito/,
  },
  {
    settlement: 'RETAINED',
    payment: 'PAID',
    available: true,
    message: /O administrador registrou que o pagamento será mantido/,
  },
  {
    settlement: null,
    payment: 'CANCELLED',
    available: false,
    message: /Sua vaga foi liberada e a cobrança pendente foi cancelada/,
  },
  {
    settlement: null,
    payment: 'PAID',
    available: false,
    message: /O histórico deste pagamento continua registrado/,
  },
];
test.each(closedPayments)(
  'saída mostra resultado financeiro $settlement/$payment, reposição $available',
  async ({ settlement, payment, available, message }) => {
    await open(
      paid({
        myAttendance: 'NOT_GOING',
        canJoin: false,
        myPaymentStatus: payment,
        myPaymentSettlementStatus: settlement,
        attendances: [
          attendance({
            currentUser: true,
            status: 'NOT_GOING',
            paymentStatus: payment,
            paymentSettlementStatus: settlement,
            settlementAvailable: available,
            replacementRequiredAt: '2026-11-03T18:00:00Z',
            replacementFilledAt: available ? '2026-11-04T09:00:00Z' : null,
            replacementDisplayName: available ? 'Bruno' : null,
          }),
        ],
      }),
    );
    expect(screen.getByText(message)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Vou jogar/ })).toBeDisabled();
    if (settlement === 'PENDING' || settlement === 'REVIEW_REQUIRED')
      expect(
        screen.getByText(available ? 'ACERTO LIBERADO' : 'AGUARDANDO REPOSIÇÃO'),
      ).toBeOnTheScreen();
  },
);
const creditWithdrawals: {
  status: PaymentStatus | null;
  credit: CreditAllocationStatus | null;
  remaining: number | null;
  message: RegExp;
}[] = [
  {
    status: 'REPORTED',
    credit: 'APPLIED',
    remaining: 10,
    message: /crédito e o PIX informado continuarão protegidos/,
  },
  {
    status: 'PAID',
    credit: 'APPLIED',
    remaining: 10,
    message: /crédito e o valor complementar ficarão bloqueados/,
  },
  { status: 'PAID', credit: 'APPLIED', remaining: 0, message: /crédito usado ficará bloqueado/ },
  {
    status: 'PENDING',
    credit: 'RESERVED',
    remaining: 25,
    message: /A reserva será removida e o crédito continuará disponível/,
  },
  {
    status: 'PENDING',
    credit: 'APPLIED',
    remaining: 10,
    message: /crédito ainda pendente voltará ao saldo/,
  },
  {
    status: 'PENDING',
    credit: null,
    remaining: null,
    message: /cobrança que ainda estava pendente será cancelada/,
  },
  {
    status: 'REPORTED',
    credit: null,
    remaining: null,
    message: /pagamento informado ficará bloqueado/,
  },
];
test.each(creditWithdrawals)(
  'desistência informa proteção do saldo $status/$credit/$remaining e permite cancelar',
  async ({ status, credit, remaining, message }) => {
    await open(
      paid({
        myPaymentStatus: status,
        myCreditAllocationStatus: credit,
        myRemainingPaymentAmount: remaining,
        canWithdraw: true,
        signupOpen: false,
        attendances: [attendance({ currentUser: true, paymentStatus: status })],
      }),
    );
    await userEvent.press(screen.getByRole('button', { name: 'Não vou' }));
    expect(screen.getByText(message)).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByText('Confirmar que não vai?')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);
test.each(['secondary', 'volunteer'] as const)(
  'administrador escolhe goleiro elegível pelo critério %s',
  async (kind) => {
    const candidate = attendance({
      displayName: 'Bruno',
      secondaryPosition: kind === 'secondary' ? 'GOALKEEPER' : null,
      canPlayGoalkeeper: kind === 'volunteer',
    });
    load(
      match({
        canManagePlayers: true,
        missingGoalkeepers: 1,
        secondaryGoalkeeperDecisionRequired: kind === 'secondary',
        goalkeeperPays: kind === 'secondary',
        attendances: [
          candidate,
          attendance({
            userId: 'out',
            displayName: 'Fora da lista',
            status: 'NOT_GOING',
            secondaryPosition: 'GOALKEEPER',
            canPlayGoalkeeper: true,
          }),
        ],
      }),
    );
    respond(
      `${base}/goalkeepers/user-1`,
      match({ attendances: [{ ...candidate, isGoalkeeper: true }] }),
      200,
      'PUT',
    );
    await renderApp(<MatchScreen />);
    await userEvent.press(
      await screen.findByRole('button', {
        name: kind === 'secondary' ? 'Escolher entre os candidatos' : 'Escolher jogador',
      }),
    );
    expect(screen.queryByRole('button', { name: /Fora da lista/ })).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: /Bruno/ }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await userEvent.press(screen.getByRole('button', { name: 'Definir goleiro' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ isGoalkeeper: true });
  },
);
test.each([true, false])(
  'remover papel de goleiro explica cobrança e persiste isGoalkeeper=false (isento %s)',
  async (exempt) => {
    load(
      match({
        canManagePlayers: true,
        attendances: [
          attendance({ isGoalkeeper: true, paymentExempt: exempt, primaryPosition: 'DEFENDER' }),
        ],
      }),
    );
    respond(`${base}/goalkeepers/user-1`, match(), 200, 'PUT');
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Remover' }));
    expect(
      screen.getByText(
        exempt ? /voltará a ter a cobrança normal/ : /situação de pagamento não será alterada/,
      ),
    ).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: 'Remover papel' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ isGoalkeeper: false });
  },
);
test('goleiro principal não pode perder seu papel e falha administrativa fica visível', async () => {
  load(
    match({
      canManagePlayers: true,
      attendances: [
        attendance({ isGoalkeeper: true, primaryPosition: 'GOALKEEPER' }),
        attendance({
          userId: 'user-2',
          displayName: 'Bruno',
          isGoalkeeper: true,
          primaryPosition: 'DEFENDER',
        }),
      ],
    }),
  );
  respond(
    `${base}/goalkeepers/user-2`,
    { message: 'Pagamento já informado impede a mudança.' },
    409,
    'PUT',
  );
  await renderApp(<MatchScreen />);
  await screen.findByRole('button', { name: 'Remover' });
  expect(screen.getAllByRole('button', { name: 'Remover' })).toHaveLength(1);
  await userEvent.press(screen.getByRole('button', { name: 'Remover' }));
  await userEvent.press(screen.getByRole('button', { name: 'Remover papel' }));
  expect(await screen.findByText('Pagamento já informado impede a mudança.')).toBeOnTheScreen();
  expect(screen.queryByText('Remover papel de goleiro?')).toBeNull();
});
test.each(['guest', 'rental'] as const)(
  'remoção de %s usa o recurso correto e atualiza lista',
  async (kind) => {
    const entry = { id: 'extra-1', displayName: 'Carlos', createdAt: '2026-11-03T18:00:00Z' };
    load(
      match({
        canManagePlayers: true,
        guests:
          kind === 'guest'
            ? [
                {
                  ...entry,
                  primaryPosition: 'GOALKEEPER',
                  secondaryPosition: null,
                  evaluated: false,
                },
              ]
            : [],
        rentalGoalkeepers: kind === 'rental' ? [entry] : [],
      }),
    );
    respond(
      `${base}/${kind === 'guest' ? 'guests' : 'rental-goalkeepers'}/extra-1`,
      match(),
      200,
      'DELETE',
    );
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Remover' }));
    if (kind === 'rental') {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await userEvent.press(screen.getByRole('button', { name: 'Remover goleiro' }));
    }
    await waitFor(() => expect(screen.queryByText(/Carlos —/)).toBeNull());
    expect(fetchMock.mock.calls[2][1]?.method).toBe('DELETE');
  },
);
test.each(['guest', 'rental'] as const)(
  'falha ao remover %s preserva jogador e informa erro',
  async (kind) => {
    const entry = { id: 'extra-1', displayName: 'Carlos', createdAt: '2026-11-03T18:00:00Z' };
    load(
      match({
        canManagePlayers: true,
        guests:
          kind === 'guest'
            ? [{ ...entry, primaryPosition: 'ATTACKER', secondaryPosition: null, evaluated: false }]
            : [],
        rentalGoalkeepers: kind === 'rental' ? [entry] : [],
      }),
    );
    respond(
      `${base}/${kind === 'guest' ? 'guests' : 'rental-goalkeepers'}/extra-1`,
      { message: 'Lista bloqueada.' },
      409,
      'DELETE',
    );
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Remover' }));
    if (kind === 'rental')
      await userEvent.press(screen.getByRole('button', { name: 'Remover goleiro' }));
    expect(await screen.findByText('Lista bloqueada.')).toBeOnTheScreen();
    expect(screen.getByText(/Carlos —/)).toBeOnTheScreen();
  },
);
test.each(['NOT_RECEIVED', 'RETAINED'] as const)(
  'conferência de saída envia resolução %s com bloqueio de vaga',
  async (resolution) => {
    load(
      paid({
        attendances: [
          attendance({
            status: 'NOT_GOING',
            paymentStatus: 'REPORTED',
            paymentSettlementStatus: 'REVIEW_REQUIRED',
            settlementAvailable: resolution === 'RETAINED',
          }),
        ],
      }),
    );
    respond(`${base}/payments/user-1/settlement`, match(), 200, 'PUT');
    await renderApp(<MatchScreen />);
    await userEvent.press(
      await screen.findByRole('button', {
        name: resolution === 'NOT_RECEIVED' ? 'Conferir pagamento' : 'Resolver acerto',
      }),
    );
    if (resolution === 'NOT_RECEIVED')
      expect(
        screen.getByRole('button', { name: 'Registrar crédito para próximo jogo' }),
      ).toBeDisabled();
    await userEvent.press(
      screen.getByRole('button', {
        name: resolution === 'NOT_RECEIVED' ? 'Pagamento não localizado' : 'Manter pagamento',
      }),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ resolution });
  },
);
test('crédito em lote permite desmarcar todos e selecionar somente um jogador', async () => {
  load(
    paid({
      status: 'CANCELLED',
      attendances: [
        attendance({ paymentStatus: 'PAID', paymentSettlementStatus: 'PENDING' }),
        attendance({
          userId: 'user-2',
          displayName: 'Bruno',
          paymentStatus: 'REPORTED',
          paymentSettlementStatus: 'REVIEW_REQUIRED',
        }),
      ],
    }),
  );
  respond(`${base}/payment-settlements`, match({ status: 'CANCELLED' }), 200, 'PUT');
  await renderApp(<MatchScreen />);
  await userEvent.press(await screen.findByRole('button', { name: /Selecionar todos/ }));
  expect(screen.queryByRole('button', { name: 'Manter como crédito' })).toBeNull();
  await userEvent.press(screen.getByRole('button', { name: /Selecionar todos/ }));
  await userEvent.press(screen.getAllByRole('button', { name: '✓' })[1]);
  expect(screen.getByText('1 jogador selecionado')).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Manter como crédito' }));
  await userEvent.press(screen.getAllByRole('button', { name: 'Manter como crédito' }).at(-1)!);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
    playerUserIds: ['user-1'],
    resolution: 'CREDITED',
  });
});
test('retorno ao app e push da própria partida atualizam dados; eventos de outra partida são ignorados', async () => {
  const ui = await open();
  const listener = jest.mocked(Notifications.addNotificationReceivedListener).mock.calls[0][0];
  await act(() => {
    listener(notification('other'));
    emitAppState('active');
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  load(match({ venue: 'Atualizado no retorno' }));
  await act(() => emitAppState('background'));
  await act(() => emitAppState('active'));
  await screen.findByText('📍 Atualizado no retorno');
  load(match({ venue: 'Atualizado por push' }));
  await act(() => listener(notification('match-1')));
  await screen.findByText('📍 Atualizado por push');
  await ui.unmount();
  expect(
    jest.mocked(Notifications.addNotificationReceivedListener).mock.results[0].value.remove,
  ).toHaveBeenCalledTimes(1);
});
test('carregamento com erro permite nova tentativa e retorno sem histórico vai para Home', async () => {
  respond(base, { message: 'Jogo indisponível.' }, 503, 'GET');
  load();
  navigation.canGoBack.mockReturnValue(false);
  await renderApp(<MatchScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Tentar novamente' }));
  await screen.findByRole('button', { name: 'Compartilhar jogo' });
  await userEvent.press(screen.getByRole('button', { name: 'Voltar' }));
  expect(navigation.replace).toHaveBeenCalledWith('/home');
});
test.each([
  {
    action: 'reportar',
    button: 'Já paguei',
    path: '/payment/reported',
    method: 'PUT',
    payment: 'PENDING',
    confirmation: null,
  },
  {
    action: 'cobrar',
    button: 'Cobrar jogador',
    path: '/payments/user-1/reminder',
    method: 'POST',
    payment: 'PENDING',
    confirmation: null,
  },
  {
    action: 'confirmar',
    button: 'Confirmar recebimento',
    path: '/payments/user-1/confirm',
    method: 'PUT',
    payment: 'REPORTED',
    confirmation: null,
  },
  {
    action: 'recusar',
    button: 'Não foi pago',
    path: '/payments/user-1/reject',
    method: 'PUT',
    payment: 'REPORTED',
    confirmation: 'Marcar como pendente',
  },
  {
    action: 'acertar',
    button: 'Resolver acerto',
    path: '/payments/user-1/settlement',
    method: 'PUT',
    payment: 'PAID',
    confirmation: 'Manter pagamento',
  },
  {
    action: 'lote',
    button: 'Reembolsar selecionados',
    path: '/payment-settlements',
    method: 'PUT',
    payment: 'PAID',
    confirmation: 'Confirmar reembolso',
  },
  {
    action: 'cancelar',
    button: 'Cancelar jogo',
    path: '',
    method: 'DELETE',
    payment: 'PAID',
    confirmation: 'Cancelar jogo',
  },
] as const)(
  'erro ao $action não informa sucesso nem remove o histórico',
  async ({ action, button, path, method, payment, confirmation }) => {
    const settling = action === 'acertar' || action === 'lote';
    load(
      paid({
        status: action === 'lote' ? 'CANCELLED' : 'SCHEDULED',
        canCancel: action === 'cancelar',
        canReportPayment: true,
        myPaymentStatus: payment,
        attendances: [
          attendance({
            currentUser: true,
            paymentStatus: payment,
            status: action === 'acertar' ? 'NOT_GOING' : 'GOING',
            paymentSettlementStatus: settling ? 'PENDING' : null,
            settlementAvailable: true,
          }),
        ],
      }),
    );
    respond(
      `${base}${path}`,
      { message: 'Operação indisponível. Nenhum valor alterado.' },
      503,
      method,
    );
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: button }));
    if (confirmation)
      await userEvent.press(screen.getAllByRole('button', { name: confirmation }).at(-1)!);
    expect(
      await screen.findByText('Operação indisponível. Nenhum valor alterado.'),
    ).toBeOnTheScreen();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  },
);
test('aluguel exige nome e mantém entrada para tentar novamente se servidor recusar', async () => {
  load(match({ canManagePlayers: true, missingGoalkeepers: 1 }));
  respond(`${base}/rental-goalkeepers`, { message: 'Sem vagas para outro goleiro.' }, 409);
  await renderApp(<MatchScreen />);
  await userEvent.press(
    await screen.findByRole('button', { name: 'Adicionar goleiro de aluguel' }),
  );
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar' }));
  expect(screen.getByRole('button', { name: 'Adicionar' })).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: Carlos'), 'Carlos');
  await userEvent.press(screen.getByRole('button', { name: 'Adicionar' }));
  expect(await screen.findByText('Sem vagas para outro goleiro.')).toBeOnTheScreen();
  expect(screen.getByPlaceholderText('Ex.: Carlos')).toHaveDisplayValue('Carlos');
  await userEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
  expect(screen.queryByPlaceholderText('Ex.: Carlos')).toBeNull();
});
test.each(['load', 'save'] as const)(
  'erro de reposição em %s preserva a vaga em aberto',
  async (stage) => {
    load(
      match({
        canManagePlayers: true,
        attendances: [
          attendance({ status: 'NOT_GOING', replacementRequiredAt: '2026-11-03T18:00:00Z' }),
        ],
      }),
    );
    respond(
      '/api/groups/group-1/members',
      stage === 'load'
        ? { message: 'Membros indisponíveis.' }
        : [member({ userId: 'user-2', displayName: 'Bruno' })],
      stage === 'load' ? 503 : 200,
      'GET',
    );
    if (stage === 'save')
      respond(
        `${base}/replacements/user-1`,
        { message: 'Vaga preenchida por outro administrador.' },
        409,
        'PUT',
      );
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Adicionar reposição' }));
    if (stage === 'save') {
      await userEvent.press(await screen.findByRole('button', { name: /Bruno/ }));
      await userEvent.press(screen.getByRole('button', { name: 'Adicionar à lista' }));
    }
    expect(
      await screen.findByText(
        stage === 'load' ? 'Membros indisponíveis.' : 'Vaga preenchida por outro administrador.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('Vagas aguardando reposição')).toBeOnTheScreen();
  },
);
test('início com nome vazio não chama servidor e falha ao carregar identidades permite fechar', async () => {
  load(match({ canManageLive: true }));
  respond(
    `${base}/teams/images`,
    [
      { teamNumber: 1, name: 'Preto', imageUrl: null },
      { teamNumber: 2, name: 'Branco', imageUrl: null },
    ],
    200,
    'GET',
  );
  respond(`${base}/teams/images`, { message: 'Times indisponíveis.' }, 503, 'GET');
  await renderApp(<MatchScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Iniciar jogo' }));
  await fireEvent.changeText(await screen.findByLabelText('Nome do time 1'), ' ');
  await userEvent.press(screen.getAllByRole('button', { name: 'Iniciar jogo' }).at(-1)!);
  expect(screen.getAllByRole('button', { name: 'Iniciar jogo' }).at(-1)).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await userEvent.press(screen.getByRole('button', { name: 'Agora não' }));
  await userEvent.press(screen.getByRole('button', { name: 'Iniciar jogo' }));
  expect(await screen.findByText('Times indisponíveis.')).toBeOnTheScreen();
});
test.each([true, false])(
  'imagem de time antes de iniciar aceita confirmação e mantém modal após erro (%s)',
  async (success) => {
    load(match({ canManageLive: true }));
    respond(
      `${base}/teams/images`,
      [
        { teamNumber: 1, name: 'Preto', imageUrl: null },
        { teamNumber: 2, name: 'Branco', imageUrl: null },
      ],
      200,
      'GET',
    );
    jest
      .mocked(ImagePicker.launchImageLibraryAsync)
      .mockResolvedValue({
        canceled: false,
        assets: [{ uri: 'file:///crest.png', width: 100, height: 100, mimeType: 'image/png' }],
      });
    if (success)
      uploadResponse(`${base}/teams/1/image`, {
        teamNumber: 1,
        name: 'Preto',
        imageUrl: 'https://onze.test/crest.png',
      });
    else uploadFailure(`${base}/teams/1/image`, 'network');
    await renderApp(<MatchScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Iniciar jogo' }));
    await userEvent.press(await screen.findByLabelText('Trocar imagem de Preto'));
    await waitFor(() => expect(uploads).toHaveLength(1));
    if (!success) expect(await screen.findByText(/conectar|conexão/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Nome do time 2'), 'Novo nome');
    expect(screen.getByLabelText('Nome do time 2')).toHaveDisplayValue('Novo nome');
    await userEvent.press(screen.getByRole('button', { name: 'Agora não' }));
    expect(screen.queryByLabelText('Nome do time 2')).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  },
);
