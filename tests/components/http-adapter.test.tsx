import { uploadResponse, uploadFailure, rawUploadResponse, uploads } from '../support/uploads';
import {
  getCurrentUser,
  uploadGroupPhoto,
  uploadMatchTeamImage,
  ApiRequestError,
} from '../../src/lib/api';
import { getMatchTeamReserves } from '../../src/lib/team-lineup-api';
import { getMinimumPlayerDecisionStatus } from '../../src/lib/match-minimum-player-decision';
import { updateMatchPlayerConfiguration } from '../../src/lib/match-player-configuration-api';
import { getDevTestStatus, applyDevTestScenario } from '../../src/lib/dev-test-data';
import { getGlobalLoadingSnapshot, resetGlobalLoadingForTests } from '../../src/lib/global-loading';
import { CONNECTION_ERROR_MESSAGE } from '../../src/lib/errors';
import { group } from '../support/fixtures';
import { fetchMock, respond, malformedResponse, networkFailure } from '../support/network';
beforeEach(() => {
  resetGlobalLoadingForTests();
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
});
const clients = [
  {
    name: 'API principal',
    path: '/api/auth/me',
    method: 'GET',
    call: () => getCurrentUser('access'),
    fallback: 'Não foi possível concluir a operação.',
  },
  {
    name: 'Reservas',
    path: '/api/matches/match-1/teams/reserves',
    method: 'GET',
    call: () => getMatchTeamReserves('access', 'match-1'),
    fallback: 'Não foi possível concluir a operação.',
  },
  {
    name: 'Mínimo',
    path: '/api/matches/match-1/minimum-player-decision',
    method: 'GET',
    call: () => getMinimumPlayerDecisionStatus('access', 'match-1'),
    fallback: 'Não foi possível atualizar a decisão sobre o mínimo de jogadores.',
  },
  {
    name: 'Configuração',
    path: '/api/matches/match-1/player-configuration',
    method: 'PUT',
    call: () => updateMatchPlayerConfiguration('access', 'match-1', 'FUT7', 6, 14),
    fallback: 'Não foi possível salvar a configuração de jogadores.',
  },
  {
    name: 'Desenvolvimento',
    path: '/api/dev/test-data/matches/match-1',
    method: 'GET',
    call: () => getDevTestStatus('access', 'match-1'),
    fallback: 'Não foi possível concluir a operação de teste.',
  },
];
test.each(clients)(
  '$name preserva erro de negócio e autenticação da requisição',
  async ({ path, method, call }) => {
    respond(path, { message: 'Operação rejeitada.', code: 'RULE_CONFLICT' }, 409, method);
    await expect(call()).rejects.toThrow('Operação rejeitada.');
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer access' });
    expect(getGlobalLoadingSnapshot().visible).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  },
);
test.each(clients)(
  '$name trata resposta de erro sem JSON',
  async ({ path, method, call, fallback }) => {
    malformedResponse(path, 503, method);
    await expect(call()).rejects.toThrow(fallback);
    expect(getGlobalLoadingSnapshot().visible).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  },
);
test.each(clients)('$name aborta operação no prazo e limpa o loading', async ({ call, path }) => {
  fetchMock.mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  );
  const assertion = expect(call()).rejects.toThrow(/demorou/);
  expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe(path);
  await jest.advanceTimersByTimeAsync(60000);
  await assertion;
  expect(getGlobalLoadingSnapshot().visible).toBe(false);
  expect(jest.getTimerCount()).toBe(0);
});
test('API converte falha de rede em mensagem orientada ao usuário', async () => {
  networkFailure('/api/auth/me', new TypeError('Failed to fetch'), 'GET');
  await expect(getCurrentUser('access')).rejects.toThrow(CONNECTION_ERROR_MESSAGE);
  expect(getGlobalLoadingSnapshot().visible).toBe(false);
});
test('sucesso com JSON inválido não é aceito como conta válida', async () => {
  malformedResponse('/api/auth/me', 200, 'GET');
  await expect(getCurrentUser('access')).rejects.toThrow('Invalid JSON');
  expect(getGlobalLoadingSnapshot().visible).toBe(false);
});
test('contrato de erro mantém status e código da API para a tela decidir', async () => {
  respond('/api/auth/me', { message: 'Bloqueado.', code: 'ACCOUNT_DISABLED' }, 403, 'GET');
  try {
    await getCurrentUser('access');
    throw new Error('Expected API rejection');
  } catch (error) {
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 403, code: 'ACCOUNT_DISABLED' });
  }
});
test('ferramenta ausente usa orientação específica e cenário envia apenas código', async () => {
  respond('/api/dev/test-data/matches/match-1', {}, 404, 'GET');
  await expect(getDevTestStatus('access', 'match-1')).rejects.toThrow(
    'Ferramentas de teste não estão habilitadas neste ambiente.',
  );
  respond(
    '/api/dev/test-data/matches/match-1/scenario',
    { scenario: 'BALANCED', updatedPlayers: 14 },
    200,
    'PUT',
  );
  await applyDevTestScenario('access', 'match-1', 'BALANCED');
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ scenario: 'BALANCED' });
});
const uploaders = [
  {
    name: 'Grupo',
    path: '/api/groups/group-1/photo',
    call: (photo: { uri: string; fileName?: string | null; mimeType?: string | null }) =>
      uploadGroupPhoto('access', 'group-1', photo),
    payload: group({ photoUrl: 'https://onze.test/photo.jpg' }),
    prefix: 'group-photo',
  },
  {
    name: 'Time',
    path: '/api/matches/match-1/teams/2/image',
    call: (photo: { uri: string; fileName?: string | null; mimeType?: string | null }) =>
      uploadMatchTeamImage('access', 'match-1', 2, photo),
    payload: { teamNumber: 2, name: 'Branco', imageUrl: 'https://onze.test/photo.jpg' },
    prefix: 'team-2',
  },
];
test.each(uploaders)(
  '$name envia arquivo nativo autenticado e aceita confirmação',
  async ({ call, path, payload }) => {
    uploadResponse(path, payload);
    expect(
      await call({ uri: 'file:///photo.png', fileName: ' escudo.png ', mimeType: 'image/png' }),
    ).toEqual(payload);
    expect(uploads[0]).toMatchObject({
      method: 'POST',
      timeout: 60000,
      headers: { Authorization: 'Bearer access', Accept: 'application/json' },
    });
    expect(uploads[0].body?.parts[0][1]).toEqual({
      uri: 'file:///photo.png',
      name: 'escudo.png',
      type: 'image/png',
    });
    expect(getGlobalLoadingSnapshot().visible).toBe(false);
  },
);
test.each(uploaders)(
  '$name normaliza nome e formato de imagem sem metadados',
  async ({ call, path, payload }) => {
    uploadResponse(path, payload);
    await call({ uri: 'file:///photo', fileName: ' ', mimeType: 'application/octet-stream' });
    expect(uploads[0].body?.parts[0][1]).toMatchObject({
      type: 'image/jpeg',
      name: expect.stringMatching(/\.jpg$/),
    });
  },
);
test.each(uploaders)(
  '$name preserva formato WebP quando disponível',
  async ({ call, path, payload }) => {
    uploadResponse(path, payload);
    await call({ uri: 'file:///photo', mimeType: 'image/webp' });
    expect(uploads[0].body?.parts[0][1]).toMatchObject({
      type: 'image/webp',
      name: expect.stringMatching(/\.webp$/),
    });
  },
);
test.each(uploaders)('$name rejeita erro HTTP com mensagem do servidor', async ({ call, path }) => {
  uploadResponse(path, { message: 'Imagem muito grande.', code: 'IMAGE_TOO_LARGE' }, 413);
  await expect(call({ uri: 'file:///photo.jpg' })).rejects.toMatchObject({
    message: 'Imagem muito grande.',
    status: 413,
    code: 'IMAGE_TOO_LARGE',
  });
  expect(getGlobalLoadingSnapshot().visible).toBe(false);
});
test.each(uploaders)(
  '$name não aceita confirmação vazia ou HTML de infraestrutura',
  async ({ call, path }) => {
    rawUploadResponse(path, '<html>offline</html>', 200);
    await expect(call({ uri: 'file:///photo.jpg' })).rejects.toThrow(/confirmou/);
    rawUploadResponse(path, '<html>offline</html>', 503);
    await expect(call({ uri: 'file:///photo.jpg' })).rejects.toMatchObject({ status: 503 });
  },
);
test.each(uploaders)(
  '$name libera loading após falha de conexão e timeout',
  async ({ call, path }) => {
    uploadFailure(path, 'network');
    await expect(call({ uri: 'file:///photo.jpg' })).rejects.toThrow(/conectar|conexão/);
    expect(getGlobalLoadingSnapshot().visible).toBe(false);
    uploadFailure(path, 'timeout');
    await expect(call({ uri: 'file:///photo.jpg' })).rejects.toThrow(/demorou/);
    expect(getGlobalLoadingSnapshot().visible).toBe(false);
  },
);
