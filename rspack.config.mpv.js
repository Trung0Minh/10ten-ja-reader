import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

export default {
  mode: 'production',
  target: 'node20',
  entry: './src/mpv/cli.ts',
  output: {
    path: path.resolve(directory, 'dist-mpv'),
    filename: 'lookup.cjs',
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
