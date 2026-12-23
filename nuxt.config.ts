import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let djvuResolvedPath: string;
try {
  djvuResolvedPath = require.resolve('djvujs-dist/library/src/index.js');
} catch {
  djvuResolvedPath = '';
}

export default defineNuxtConfig({
  compatibilityDate: '2026-10-31',
  ssr: false,
  devtools: { enabled: false },
  telemetry: false,
  alias: {
    ...(djvuResolvedPath
      ? {
          'djvujs-dist/library/src/index.js': djvuResolvedPath,
          'djvujs-dist': djvuResolvedPath,
        }
      : {}),
  },
  runtimeConfig: {
    public: {
      googleWebClientId:
        process.env.NUXT_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
        process.env.VITE_GOOGLE_WEB_CLIENT_ID ||
        '',
      // Base URL of the Bookstery backend, without a trailing slash.
      booksteryApiUrl: (process.env.NUXT_PUBLIC_BOOKSTERY_API_URL || '').replace(/\/+$/, ''),
    },
  },
  modules: ['@nuxt/eslint', '@nuxtjs/i18n', '@nuxtjs/tailwindcss', '@pinia/nuxt'],
  app: {
    head: {
      title: 'Bookstery',
      viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
      link: [{ rel: 'icon', type: 'image/png', href: '/logo.png' }],
    },
  },
  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: {
        // The codebase predates Nuxt 4's default; index access is guarded explicitly instead.
        noUncheckedIndexedAccess: false,
      },
    },
  },
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'uk',
    locales: [
      { code: 'uk', language: 'uk-UA', name: 'Українська', file: 'uk.json' },
      { code: 'en', language: 'en-US', name: 'English', file: 'en.json' },
    ],
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'i18n_locale',
      fallbackLocale: 'uk',
    },
  },
  tailwindcss: {
    cssPath: '~/assets/css/tailwind.css',
  },
  vite: {
    resolve: {
      alias: {
        ...(djvuResolvedPath
          ? {
              'djvujs-dist/library/src/index.js': djvuResolvedPath,
              'djvujs-dist': djvuResolvedPath,
            }
          : {}),
      },
    },
    optimizeDeps: {
      include: [
        '@capawesome/capacitor-file-picker',
        '@capacitor/share',
        '@capacitor-community/keep-awake',
        '@capacitor-community/text-to-speech',
        '@capacitor/screen-orientation',
        'ai',
        '@ai-sdk/vue',
        '@ai-sdk/openai',
        '@ai-sdk/google',
        '@ai-sdk/anthropic',
      ],
    },
  },
  postcss: {
    plugins: {
      'tailwindcss/nesting': false,
    },
  },
});
