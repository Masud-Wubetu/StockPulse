import { logEvent } from "@/lib/logger";

export interface NotificationPayload {
  title: string;
  body: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  branchId?: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationAdapter {
  send(payload: NotificationPayload): Promise<{ delivered: boolean; channel: string }>;
}

class TelegramAdapter implements NotificationAdapter {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string
  ) {}

  async send(payload: NotificationPayload): Promise<{ delivered: boolean; channel: string }> {
    const text = `[${payload.severity}] ${payload.title}\n${payload.body}`;
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: this.chatId, text }),
      });
      if (!res.ok) {
        logEvent("warn", "Telegram notification failed", { status: res.status });
        return { delivered: false, channel: "telegram" };
      }
      return { delivered: true, channel: "telegram" };
    } catch (err) {
      logEvent("warn", "Telegram notification error", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { delivered: false, channel: "telegram" };
    }
  }
}

class LogOnlyAdapter implements NotificationAdapter {
  async send(payload: NotificationPayload): Promise<{ delivered: boolean; channel: string }> {
    logEvent(payload.severity === "CRITICAL" ? "warn" : "info", `ALERT: ${payload.title}`, {
      body: payload.body,
      branchId: payload.branchId,
      severity: payload.severity,
      ...payload.metadata,
    });
    return { delivered: true, channel: "log" };
  }
}

export function getNotificationAdapter(): NotificationAdapter {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (token && chatId) {
    return new TelegramAdapter(token, chatId);
  }
  return new LogOnlyAdapter();
}
