import rspack from '@rspack/core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import pjson from './package.json' with { type: 'json' };

const directory = path.dirname(fileURLToPath(import.meta.url));

const swcLoader = (tsx) => ({
  loader: 'builtin:swc-loader',
  options: {
    jsc: {
      parser: tsx
        ? { syntax: 'typescript', tsx: true }
        : { syntax: 'typescript' },
      ...(tsx
        ? {
            transform: {
              react: {
                runtime: 'automatic',
                throwIfNamespace: true,
                useBuiltins: true,
              },
            },
          }
        : undefined),
      target: 'es2020',
    },
  },
});

const service = {
  name: 'service',
  mode: 'production',
  target: 'node20',
  entry: './src/desktop/cli.ts',
  output: {
    path: path.resolve(directory, 'dist-desktop'),
    filename: 'lookup-service.cjs',
    library: { type: 'commonjs2' },
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        type: 'javascript/auto',
        use: {
          loader: 'builtin:swc-loader',
          options: {
            jsc: { parser: { syntax: 'typescript' }, target: 'es2020' },
          },
        },
      },
    ],
  },
  resolve: { extensions: ['.ts', '.js'] },
};

// The popup page shown by desktop/10ten-lookup.py. It renders the extension's
// own popup so the browser extension and the desktop lookup look the same.
const popup = {
  name: 'popup',
  mode: 'production',
  target: 'web',
  entry: { popup: './src/desktop/popup/main.ts' },
  output: {
    path: path.resolve(directory, 'dist-desktop', 'popup'),
    filename: '[name].js',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        resourceQuery: '?inline',
        type: 'asset/source',
        use: ['postcss-loader'],
      },
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        type: 'javascript/auto',
        use: swcLoader(false),
      },
      {
        test: /\.tsx$/,
        exclude: /node_modules/,
        type: 'javascript/auto',
        use: swcLoader(true),
      },
    ],
  },
  resolve: {
    alias: {
      react: 'preact/compat',
      'react-dom/test-utils': 'preact/test-utils',
      'react-dom': 'preact/compat',
      'webextension-polyfill': path.resolve(
        directory,
        'src/desktop/popup/browser-shim.ts'
      ),
    },
    extensions: ['.ts', '.tsx', '.js'],
  },
  plugins: [
    new rspack.DefinePlugin({
      __SUPPORTS_SVG_ICONS__: false,
      __SUPPORTS_TAB_CONTEXT_TYPE__: false,
      __VERSION__: `'${pjson.version}'`,
    }),
    new rspack.HtmlRspackPlugin({
      template: './src/desktop/popup/index.html',
      filename: 'index.html',
      scriptLoading: 'blocking',
    }),
    new rspack.CopyRspackPlugin({ patterns: ['fonts/*.woff2'] }),
  ],
  performance: { hints: false },
};

export default [service, popup];
