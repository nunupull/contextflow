import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

const require = createRequire(import.meta.url);
const pkg = require('./package.json') as { version: string };
const srcDir = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  alias: {
    '@': srcDir,
  },
  hooks: {
    'config:resolved'(wxt) {
      // WXT 0.21 appends built-in "@": root after user alias; override so "@/*" resolves to "./src/*"
      wxt.config.alias['@'] = srcDir;
      wxt.config.alias['~'] = srcDir;
    },
  },
  manifest: {
    name: 'ContextFlow AI 网页精翻',
    short_name: 'AI 网页精翻',
    description: '100% BYOK 解锁 AI 专家智能路由与全文上下文 AI 精翻的沉浸式双语网页翻译扩展',
    version: pkg.version,
    permissions: [
      'storage',
      'tabs',
      'activeTab',
      'scripting',
      'contextMenus',
      'unlimitedStorage',
    ],
    host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'ContextFlow AI 网页精翻',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    commands: {
      'toggle-translate': {
        suggested_key: {
          default: 'Alt+A',
        },
        description: '翻译或还原当前网页 (AI 精翻)',
      },
    },
  },
  vite: () => ({
    resolve: {
      alias: {
        '@': srcDir,
      },
    },
    build: {
      target: 'es2022',
    },
  }),
});
