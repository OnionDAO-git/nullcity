// ─── Structured Logger ───
//
// Lightweight structured logging for the city controller.
// Outputs JSON lines in production, human-readable in development.

const isDev = process.env.NODE_ENV !== "production";

type LogLevel = "debug" | "info" | "warn" | "error";

function formatMessage(level: LogLevel, component: string, message: string, data?: Record<string, unknown>): string {
  const timestamp = new Date().toISOString();
  if (isDev) {
    const prefix = `[${timestamp}] [${level.toUpperCase().padEnd(5)}] [${component}]`;
    const extra = data ? ` ${JSON.stringify(data)}` : "";
    return `${prefix} ${message}${extra}`;
  }
  return JSON.stringify({ timestamp, level, component, message, ...data });
}

function createLogger(component: string) {
  return {
    debug(message: string, data?: Record<string, unknown>) {
      if (isDev) console.debug(formatMessage("debug", component, message, data));
    },
    info(message: string, data?: Record<string, unknown>) {
      console.log(formatMessage("info", component, message, data));
    },
    warn(message: string, data?: Record<string, unknown>) {
      console.warn(formatMessage("warn", component, message, data));
    },
    error(message: string, data?: Record<string, unknown>) {
      console.error(formatMessage("error", component, message, data));
    },
  };
}

// Main logger instance
export const log = createLogger("city-controller");

// Create scoped loggers for sub-components
export function scopedLog(component: string) {
  return createLogger(component);
}
