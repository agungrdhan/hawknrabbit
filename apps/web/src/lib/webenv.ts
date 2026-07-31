export function appPassword(): string {
  const v = process.env.APP_PASSWORD;
  if (!v) throw new Error('Missing APP_PASSWORD');
  return v;
}
export function sessionSecret(): string {
  const v = process.env.SESSION_SECRET;
  if (!v) throw new Error('Missing SESSION_SECRET');
  return v;
}
