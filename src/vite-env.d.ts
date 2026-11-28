/// <reference types="vite/client" />

declare module '*.py?raw' {
  const content: string;
  export default content;
}

interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface Navigator {
  serial?: {
    requestPort(options?: unknown): Promise<SerialPort>;
  };
  usb?: unknown;
}
