declare module 'jsdom' {
  export interface ConstructorOptions {
    url?: string;
    referrer?: string;
    contentType?: string;
  }

  export class JSDOM {
    readonly window: Window & typeof globalThis & { document: Document };
    constructor(html?: string, options?: ConstructorOptions);
  }
}
