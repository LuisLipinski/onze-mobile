import '../support/screen-boundaries';
import { uploadResponse, uploadFailure, uploads } from '../support/uploads';
import React from 'react';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  DateTimePickerAndroid,
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import GroupSettingsScreen from '../../app/group-settings';
import CreateGroupScreen from '../../app/create-group';
import CreateGroupDetailsScreen from '../../app/create-group-details';
import { saveSession, clearSession } from '../../src/lib/auth-storage';
import { renderApp, screen, userEvent, fireEvent, waitFor, act } from '../support/render';
import { user, group } from '../support/fixtures';
import { respond, fetchMock } from '../support/network';
import { route, navigation } from '../support/router';
const base = '/api/groups/group-1';
beforeEach(async () => {
  await saveSession('access', user);
  route.params = { groupId: 'group-1', groupName: 'Time da Vila' };
  jest.replaceProperty(Platform, 'OS', 'android');
});
function editable() {
  respond('/api/groups', [group({ role: 'PRIMARY_ADMIN' })], 200, 'GET');
}
function photo() {
  jest
    .mocked(ImagePicker.launchImageLibraryAsync)
    .mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///photo.jpg',
          width: 100,
          height: 100,
          fileName: 'foto.jpg',
          mimeType: 'image/jpeg',
        },
      ],
    });
}
async function time(label: string) {
  await userEvent.press(screen.getByRole('button', { name: new RegExp(`^${label}:`) }));
  const options = jest.mocked(DateTimePickerAndroid.open).mock.calls.at(-1)![0];
  await act(() =>
    options.onValueChange?.({} as DateTimePickerEvent, new Date(2026, 10, 4, 18, 30)),
  );
}
test('edição de grupo é negada sem permissão', async () => {
  respond('/api/groups', [group({ role: 'ADMIN' })], 200, 'GET');
  await renderApp(<GroupSettingsScreen />);
  expect(
    await screen.findByText(
      'O Administrador Principal não liberou a edição do grupo para sua conta.',
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Salvar configurações' })).toBeNull();
});
test('admin autorizado edita padrões mas não exclui grupo', async () => {
  respond('/api/groups', [group({ role: 'ADMIN', permissions: ['EDIT_GROUP'] })], 200, 'GET');
  respond(`${base}/details`, group(), 200, 'PUT');
  await renderApp(<GroupSettingsScreen />);
  await screen.findByRole('button', { name: 'Salvar configurações' });
  expect(screen.queryByRole('button', { name: 'Excluir grupo' })).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: Curitiba'), ' Curitiba ');
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: 25,00'), '25,00');
  await fireEvent.changeText(
    screen.getByPlaceholderText('Email, telefone, CPF ou chave aleatória'),
    ' pix@onze.test ',
  );
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    city: 'Curitiba',
    defaultPaymentEnabled: true,
    defaultPaymentAmount: 25,
    defaultPixKey: 'pix@onze.test',
    schedules: [],
  });
});
test('horários e par valor/PIX são validados antes de salvar', async () => {
  editable();
  await renderApp(<GroupSettingsScreen />);
  await screen.findByRole('button', { name: 'Salvar configurações' });
  await userEvent.press(screen.getByRole('button', { name: 'Seg' }));
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
  expect(
    screen.getByText('Informe um horário válido para Segunda-feira, no formato HH:MM.'),
  ).toBeOnTheScreen();
  await time('Horário de Segunda-feira');
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: 25,00'), '25');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
  expect(
    screen.getByText('Informe o valor padrão e a chave PIX juntos, ou deixe os dois vazios.'),
  ).toBeOnTheScreen();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('dias existentes podem ser removidos e novo horário é persistido', async () => {
  respond(
    '/api/groups',
    [group({ role: 'PRIMARY_ADMIN', schedules: [{ dayOfWeek: 'MONDAY', startTime: '20:00:00' }] })],
    200,
    'GET',
  );
  respond(`${base}/details`, group(), 200, 'PUT');
  await renderApp(<GroupSettingsScreen />);
  await screen.findByRole('button', { name: 'Salvar configurações' });
  await userEvent.press(screen.getByRole('button', { name: 'Seg' }));
  await userEvent.press(screen.getByRole('button', { name: 'Sáb' }));
  await time('Horário de Sábado');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    schedules: [{ dayOfWeek: 'SATURDAY', startTime: '18:30:00' }],
  });
});
test('exclusão só ocorre após confirmar e cancela lembretes locais', async () => {
  editable();
  respond(base, undefined, 204, 'DELETE');
  await renderApp(<GroupSettingsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Excluir grupo' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await userEvent.press(screen.getAllByRole('button', { name: 'Excluir grupo' }).at(-1)!);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/groups'));
  expect(Notifications.getAllScheduledNotificationsAsync).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[1][1]?.method).toBe('DELETE');
});
test('falha na exclusão mantém confirmação para tentar novamente', async () => {
  editable();
  respond(base, { message: 'Exclusão indisponível.' }, 503, 'DELETE');
  await renderApp(<GroupSettingsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Excluir grupo' }));
  await userEvent.press(screen.getAllByRole('button', { name: 'Excluir grupo' }).at(-1)!);
  expect(await screen.findByText(/Exclusão indisponível./)).toBeOnTheScreen();
  expect(navigation.replace).not.toHaveBeenCalled();
});
test('foto atualizada usa transporte nativo, MIME e autenticação do cliente real', async () => {
  editable();
  photo();
  respond(`${base}/details`, group(), 200, 'PUT');
  uploadResponse(`${base}/photo`, group({ photoUrl: 'https://onze.test/photo.jpg' }));
  await renderApp(<GroupSettingsScreen />);
  await userEvent.press(await screen.findByRole('button', { name: 'Alterar foto do grupo' }));
  await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() => expect(uploads).toHaveLength(1));
  expect(uploads[0].headers).toMatchObject({
    Authorization: 'Bearer access',
    Accept: 'application/json',
  });
  expect(uploads[0].body?.parts).toEqual([
    ['photo', { uri: 'file:///photo.jpg', name: 'foto.jpg', type: 'image/jpeg' }],
  ]);
});
test.each([false, true])(
  'nova tentativa da foto reenvia detalhes somente quando foram alterados: %s',
  async (editAfterFailure) => {
    editable();
    photo();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    respond(`${base}/details`, group({ role: 'PRIMARY_ADMIN', city: 'Curitiba' }), 200, 'PUT');
    uploadFailure(`${base}/photo`, 'network');
    uploadResponse(
      `${base}/photo`,
      group({
        role: 'PRIMARY_ADMIN',
        city: editAfterFailure ? 'Colombo' : 'Curitiba',
        photoUrl: 'https://onze.test/photo.jpg',
      }),
    );
    await renderApp(<GroupSettingsScreen />);
    await userEvent.press(await screen.findByRole('button', { name: 'Alterar foto do grupo' }));
    await fireEvent.changeText(screen.getByPlaceholderText('Ex.: Curitiba'), 'Curitiba');
    await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
    await screen.findByText(
      /As outras configurações foram salvas, mas a foto ainda não foi enviada/,
    );
    if (editAfterFailure) {
      await fireEvent.changeText(screen.getByPlaceholderText('Ex.: Curitiba'), 'Colombo');
      respond(`${base}/details`, group({ role: 'PRIMARY_ADMIN', city: 'Colombo' }), 200, 'PUT');
    }
    await userEvent.press(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(editAfterFailure ? 3 : 2);
    if (editAfterFailure)
      expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({
        city: 'Colombo',
      });
  },
);
test('criação com foto falha uma vez e repete apenas upload sem duplicar o grupo', async () => {
  route.params = {};
  photo();
  respond('/api/groups', group());
  uploadFailure(`${base}/photo`, 'network');
  uploadResponse(`${base}/photo`, group({ photoUrl: 'https://onze.test/photo.jpg' }));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await renderApp(<CreateGroupScreen />);
  await userEvent.type(screen.getByPlaceholderText('Ex.: Pelada de Quinta'), 'Time da Vila');
  await userEvent.press(screen.getByRole('button', { name: 'Escolher foto (opcional)' }));
  await userEvent.press(screen.getByRole('button', { name: 'Continuar' }));
  await userEvent.press(
    await screen.findByRole('button', { name: 'Tentar enviar foto novamente' }),
  );
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/create-group-details',
      params: { groupId: 'group-1', groupName: 'Time da Vila' },
    }),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(uploads).toHaveLength(2);
  expect(warn).toHaveBeenCalledTimes(1);
});
test('foto sem URL confirmada não avança na criação do grupo', async () => {
  route.params = {};
  photo();
  respond('/api/groups', group());
  uploadResponse(`${base}/photo`, group());
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await renderApp(<CreateGroupScreen />);
  await userEvent.type(screen.getByPlaceholderText('Ex.: Pelada de Quinta'), 'Time da Vila');
  await userEvent.press(screen.getByRole('button', { name: 'Escolher foto (opcional)' }));
  await userEvent.press(screen.getByRole('button', { name: 'Continuar' }));
  expect(
    await screen.findByRole('button', { name: 'Tentar enviar foto novamente' }),
  ).toBeOnTheScreen();
  expect(navigation.replace).not.toHaveBeenCalled();
});
test('detalhes iniciais salvam informações opcionais e seguem para convite', async () => {
  respond(`${base}/details`, group(), 200, 'PUT');
  await renderApp(<CreateGroupDetailsScreen />);
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: Curitiba'), 'Curitiba');
  await userEvent.press(screen.getByRole('button', { name: 'Seg' }));
  await time('Horário de Segunda-feira');
  await userEvent.press(screen.getByRole('button', { name: /Salvar e continuar|Continuar/ }));
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith({
      pathname: '/create-group-invite',
      params: { groupId: 'group-1', groupName: 'Time da Vila' },
    }),
  );
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
    city: 'Curitiba',
    schedules: [{ dayOfWeek: 'MONDAY', startTime: '18:30:00' }],
  });
});
test('detalhes opcionais validam horário e cobrança antes de qualquer requisição', async () => {
  await renderApp(<CreateGroupDetailsScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Seg' }));
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  expect(screen.getByText(/Informe um horário válido/)).toBeOnTheScreen();
  await userEvent.press(screen.getByRole('button', { name: 'Seg' }));
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: 25,00'), '0');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  expect(screen.getByText(/valor padrão e a chave PIX juntos/)).toBeOnTheScreen();
  await fireEvent.changeText(
    screen.getByPlaceholderText('Email, telefone, CPF ou chave aleatória'),
    'pix@onze.test',
  );
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  expect(screen.getByText('Informe um valor padrão válido, como 25,00.')).toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
});
test('falha nos detalhes mantém valores e permite salvar a cobrança na nova tentativa', async () => {
  route.params.photoWarning = 'A foto será enviada depois.';
  respond(`${base}/details`, { message: 'Tente novamente.' }, 503, 'PUT');
  respond(`${base}/details`, group(), 200, 'PUT');
  await renderApp(<CreateGroupDetailsScreen />);
  expect(screen.getByText('A foto será enviada depois.')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByPlaceholderText('Ex.: 25,00'), '25');
  await fireEvent.changeText(
    screen.getByPlaceholderText('Email, telefone, CPF ou chave aleatória'),
    ' pix@onze.test ',
  );
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  await screen.findByText('Tente novamente.');
  expect(screen.getByPlaceholderText('Ex.: 25,00')).toHaveDisplayValue('25');
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    defaultPaymentAmount: 25,
    defaultPixKey: 'pix@onze.test',
  });
});
test('pular detalhes exige confirmação e não salva campos incompletos', async () => {
  await renderApp(<CreateGroupDetailsScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Pular' }));
  expect(navigation.replace).not.toHaveBeenCalled();
  await userEvent.press(screen.getByRole('button', { name: 'Continuar' }));
  expect(navigation.replace).toHaveBeenCalledWith({
    pathname: '/create-group-invite',
    params: { groupId: 'group-1', groupName: 'Time da Vila' },
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
test('detalhes sem identificador impedem salvar em grupo desconhecido', async () => {
  route.params = {};
  await renderApp(<CreateGroupDetailsScreen />);
  await userEvent.press(screen.getByRole('button', { name: 'Salvar e continuar' }));
  expect(screen.getByText('Não foi possível identificar o grupo criado.')).toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
});
test.each(['settings', 'details'] as const)('sem sessão em %s não salva grupo', async (kind) => {
  await clearSession();
  await renderApp(kind === 'settings' ? <GroupSettingsScreen /> : <CreateGroupDetailsScreen />);
  if (kind === 'details')
    await userEvent.press(screen.getByRole('button', { name: /Salvar e continuar|Continuar/ }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/'));
  expect(fetchMock).not.toHaveBeenCalled();
});
