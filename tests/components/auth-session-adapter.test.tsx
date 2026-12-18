import * as LocalAuthentication from 'expo-local-authentication';
import * as storage from '../../src/lib/auth-storage';
import {
  enableBiometricLogin,
  disableBiometricLogin,
  updateBiometricSessionAfterPassword,
  signInWithBiometrics,
  signOutSession,
} from '../../src/lib/auth-session';
import { user, authResponse } from '../support/fixtures';
import { respond, fetchMock } from '../support/network';

const previousRefresh = 'r'.repeat(43);
beforeEach(() => {
  jest.spyOn(LocalAuthentication, 'hasHardwareAsync').mockResolvedValue(true);
  jest.spyOn(LocalAuthentication, 'isEnrolledAsync').mockResolvedValue(true);
  jest.spyOn(LocalAuthentication, 'authenticateAsync').mockResolvedValue({ success: true });
});
async function binding() {
  await storage.saveSession('access', user, previousRefresh);
  await storage.enableBiometricLogin();
}
test.each([204, 503])(
  'ativar novo vínculo revoga a renovação anterior sem perder o novo (%s)',
  async (status) => {
    await binding();
    await storage.saveSession('new-access', user, 's'.repeat(43));
    respond('/api/auth/logout', status === 204 ? undefined : { message: 'offline' }, status);
    await enableBiometricLogin();
    expect((await storage.getBiometricCredential())?.refreshToken).toBe('s'.repeat(43));
    expect(await storage.getAccessToken()).toBe('new-access');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      refreshToken: previousRefresh,
    });
  },
);
test('reativar vínculo com a mesma renovação não revoga o próprio acesso', async () => {
  await binding();
  await storage.saveSession('access', user, previousRefresh);
  await enableBiometricLogin();
  expect(fetchMock).not.toHaveBeenCalled();
  expect((await storage.getBiometricCredential())?.refreshToken).toBe(previousRefresh);
});
test.each(['token', 'user'] as const)(
  'ativação legada sem %s orienta entrar novamente',
  async (missing) => {
    await storage.saveSession('legacy', user);
    if (missing === 'token') await storage.clearAccessToken();
    else await storage.clearCurrentUser();
    await expect(enableBiometricLogin()).rejects.toThrow(
      'Entre na sua conta antes de ativar a biometria.',
    );
    expect(await storage.getBiometricCredential()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
test('desativar biometria sem vínculo é seguro e não chama logout remoto', async () => {
  await disableBiometricLogin();
  expect(await storage.getBiometricCredential()).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
test.each([204, 503])(
  'login por senha renova o vínculo e tenta revogar o token anterior (%s)',
  async (status) => {
    await binding();
    respond('/api/auth/logout', status === 204 ? undefined : { message: 'offline' }, status);
    await updateBiometricSessionAfterPassword(authResponse());
    expect((await storage.getBiometricCredential())?.refreshToken).toBe('s'.repeat(43));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      refreshToken: previousRefresh,
    });
  },
);
test.each(['unbound', 'other-account', 'same-token'] as const)(
  'senha não revoga vínculo indevido: %s',
  async (kind) => {
    if (kind !== 'unbound') await binding();
    await updateBiometricSessionAfterPassword(
      authResponse(
        kind === 'other-account'
          ? { user: { ...user, id: 'other', email: 'outra@onze.test' } }
          : kind === 'same-token'
            ? { refreshToken: previousRefresh }
            : {},
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await storage.getBiometricCredential())?.refreshToken ?? null).toBe(
      kind === 'unbound' ? null : previousRefresh,
    );
  },
);
test.each(['same', 'different', 'missing'] as const)(
  'digital expirada limpa apenas sessão da conta vinculada: %s',
  async (current) => {
    await binding();
    if (current === 'different')
      await storage.saveSession(
        'other-access',
        { ...user, id: 'other', email: 'outra@onze.test' },
        't'.repeat(43),
      );
    if (current === 'missing') await storage.clearCurrentUser();
    respond('/api/auth/refresh', { message: 'Renovação expirada.' }, 401);
    await expect(signInWithBiometrics(user.email)).rejects.toMatchObject({
      reason: 'expired',
      requiresPassword: true,
    });
    expect(await storage.getAccessToken()).toBe(current === 'different' ? 'other-access' : null);
    expect(await storage.getBiometricCredential()).toBeNull();
  },
);
test('logout sem refresh limpa acesso local sem requisição de revogação', async () => {
  await storage.saveSession('legacy', user);
  await signOutSession();
  expect(await storage.getAccessToken()).toBeNull();
  expect(await storage.getStoredCurrentUser()).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
