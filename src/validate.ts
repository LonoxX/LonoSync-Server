
export const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

export const isShareId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{10,44}$/.test(v);

export const isNewShareId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v);

export const isSafeId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[/\\\s]/.test(v);
