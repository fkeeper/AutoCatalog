interface NativePort {
  postMessage(value: unknown): void;
  disconnect(): void;
  onMessage: { addListener(callback: (value: unknown) => void): void };
  onDisconnect: { addListener(callback: () => void): void };
}
declare const chrome: {
  runtime: {
    getURL(path: string): string;
    sendMessage(value: unknown): Promise<unknown>;
    lastError?: { message: string };
    connectNative(name: string): NativePort;
    onMessage: {
      addListener(
        fn: (
          value: unknown,
          sender: { url?: string; frameId?: number; tab?: { id?: number } },
          reply: (value: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
  };
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(values: Record<string, unknown>): Promise<void>;
    };
  };
  commands: {
    onCommand: { addListener(fn: (command: string, tab: { id?: number }) => void): void };
  };
  tabs: {
    query(query: { active: true; currentWindow: true }): Promise<{ id?: number }[]>;
    sendMessage(id: number, message: unknown): Promise<unknown>;
  };
};
