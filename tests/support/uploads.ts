type Reply = {
  path: string;
  status: number;
  body: unknown;
  failure?: 'network' | 'timeout';
  raw?: string;
};
const replies: Reply[] = [];
const unexpected: string[] = [];
const originalXHR = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
const originalFormData = Object.getOwnPropertyDescriptor(globalThis, 'FormData');
export const uploads: NativeUpload[] = [];
export function uploadResponse(path: string, body: unknown, status = 200) {
  replies.push({ path, body, status });
}
export function uploadFailure(path: string, failure: 'network' | 'timeout') {
  replies.push({ path, body: null, status: 0, failure });
}
export function rawUploadResponse(path: string, raw: string, status = 200) {
  replies.push({ path, body: null, status, raw });
}
export class NativeFormData {
  parts: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this.parts.push([name, value]);
  }
}
export class NativeUpload {
  method = '';
  url = '';
  status = 0;
  responseText = '';
  timeout = 0;
  body: NativeFormData | null = null;
  headers: Record<string, string> = {};
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(key: string, value: string) {
    this.headers[key] = value;
  }
  send(body: NativeFormData) {
    this.body = body;
    uploads.push(this);
    const path = new URL(this.url).pathname;
    const index = replies.findIndex((reply) => reply.path === path);
    if (index < 0) {
      unexpected.push(`${this.method} ${path}`);
      throw new Error(`Unstubbed upload: ${path}`);
    }
    const [reply] = replies.splice(index, 1);
    queueMicrotask(() => {
      this.status = reply.status;
      this.responseText = reply.raw ?? JSON.stringify(reply.body);
      if (reply.failure === 'network') this.onerror?.();
      else if (reply.failure === 'timeout') this.ontimeout?.();
      else this.onload?.();
    });
  }
}
beforeEach(() => {
  replies.length = 0;
  unexpected.length = 0;
  uploads.length = 0;
  Object.defineProperty(globalThis, 'XMLHttpRequest', {
    configurable: true,
    writable: true,
    value: NativeUpload,
  });
  Object.defineProperty(globalThis, 'FormData', {
    configurable: true,
    writable: true,
    value: NativeFormData,
  });
});
afterEach(() => {
  if (originalXHR) Object.defineProperty(globalThis, 'XMLHttpRequest', originalXHR);
  else Reflect.deleteProperty(globalThis, 'XMLHttpRequest');
  if (originalFormData) Object.defineProperty(globalThis, 'FormData', originalFormData);
  else Reflect.deleteProperty(globalThis, 'FormData');
  expect(unexpected).toEqual([]);
});
