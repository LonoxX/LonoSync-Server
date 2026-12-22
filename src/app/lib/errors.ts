import { t, type MessageKey } from '../i18n';

// Only DisplayError carries text meant for people; anything else becomes a generic message.
export class DisplayError extends Error {}

const SERVER_MESSAGES: Record<string, MessageKey> = {
  'username already taken': 'error.server.usernameTaken',
  'invalid or exhausted invite code': 'error.server.invite',
  'registration is disabled on this server': 'error.server.registrationOff',
  'username too short (min 3 chars)': 'error.server.usernameShort',
  'invalid username (letters, digits, . _ - / 3-32 chars)': 'error.server.usernameInvalid',
  'username required': 'error.server.usernameRequired',
  'old-sign-in': 'error.oldSignIn',
  'invalid credentials': 'error.server.credentials',
  'current authKey is wrong': 'error.server.wrongPassword',
  'account changed meanwhile, try again': 'error.server.accountChanged',
  'storage busy': 'error.server.busy',
  'storage limit reached': 'error.server.quota',
  'quota-exceeded': 'error.server.quota',
  'too-many-files': 'error.server.tooManyFiles',
  'user not found': 'error.server.userNotFound',
  'user has no published key': 'error.server.noKey',
  'owner is already a member': 'error.server.ownerMember',
  'member limit reached': 'error.server.memberLimit',
  'folder share limit reached': 'error.server.shareLimit',
  'not invited': 'error.server.notInvited',
  'share not found': 'error.server.shareNotFound',
  'share expired': 'error.server.shareExpired',
  'view limit reached': 'error.server.viewLimit',
  'invalid limits': 'error.server.invalidLimits',
  'device not found': 'error.server.deviceNotFound',
  'cannot demote the last admin': 'error.server.lastAdmin',
  'invite code already exists': 'error.server.inviteExists',
  'no quota grace to extend': 'error.server.noGrace',
  'insufficient share permissions': 'error.server.sharePermission',
  'forbidden': 'error.server.forbidden',
};

export function statusText(status: number): string {
  if (status === 403) return t('error.status.403');
  if (status === 404) return t('error.status.404');
  if (status === 409) return t('error.status.409');
  if (status === 410) return t('error.status.410');
  if (status === 413) return t('error.status.413');
  if (status === 429) return t('error.status.429');
  if (status >= 500) return t('error.status.5xx');
  return t('error.status.other');
}

export function serverText(code: string | undefined, status: number): string {
  return code && Object.hasOwn(SERVER_MESSAGES, code) ? t(SERVER_MESSAGES[code]) : statusText(status);
}

export function errorMessage(e: unknown, fallback = t('error.generic')): string {
  if (e instanceof DisplayError && e.message) return e.message;
  console.error(e);
  return fallback;
}
