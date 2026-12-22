export interface ZenoDesktopBridge {
  isElectron: boolean;
  platform: string;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (max: boolean) => void) => () => void;
  openExternal: (url: string) => Promise<void>;
  openGitHubLogin: () => Promise<{ signedIn: boolean }>;
  fetchWithSession: (
    url: string,
    options?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Promise<{ ok: boolean; status: number; url?: string; json?: unknown; text?: string; error?: string }>;
  popOutPhone: (opts: { id?: string; title: string; url: string; alwaysOnTop?: boolean }) => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    zenoDesktop?: ZenoDesktopBridge;
  }
}

export function getDesktop(): ZenoDesktopBridge | undefined {
  return typeof window !== 'undefined' ? window.zenoDesktop : undefined;
}

