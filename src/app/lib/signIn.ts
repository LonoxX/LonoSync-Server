import type { Bytes } from '../../shared/encoding';
import { login, prelogin } from '../api';
import { authKeyFromMaster, deriveLoginMaster } from '../crypto';
import { DisplayError } from './errors';
import { t } from '../i18n';

export async function signIn(username: string, password: string): Promise<{ salt: string; key: Bytes }> {
  const pre = await prelogin(username);
  if (pre.version !== 2) throw new DisplayError(t('error.oldSignIn'));
  if (!pre.salt) throw new DisplayError(t('auth.noSalt'));
  const key = await deriveLoginMaster(password, pre.salt);
  await login(username, await authKeyFromMaster(key));
  return { salt: pre.salt, key };
}
