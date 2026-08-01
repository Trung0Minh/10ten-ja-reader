import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

export default {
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
