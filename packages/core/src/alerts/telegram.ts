import { ok, err, type Result } from '../types/domain.js';

/** True only when both Telegram env vars are present. */
export function telegramEnabled(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN) && Boolean(process.env.TELEGRAM_CHAT_ID);
}

/**
 * Sends an HTML-formatted message to the configured Telegram chat. Never
 * throws: disabled config, a non-2xx response, and network failures all
 * surface as `err(...)` so callers (the alerter job) can count failures
 * without losing the alert row that was already persisted.
 */
export async function sendTelegram(text: string): Promise<Result<{ ok: true }>> {
  if (!telegramEnabled()) return err('telegram disabled');

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  try {
    const res = await globalThis.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) return err(`telegram HTTP ${res.status}`);
    return ok({ ok: true }, new Date());
  } catch (e) {
    return err(`telegram send failed: ${(e as Error).message}`);
  }
}
