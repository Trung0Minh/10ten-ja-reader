// Stand-in for `webextension-polyfill` in the desktop popup page. It provides
// the little of the `browser` API the popup components use, with English
// strings taken from the extension's own locale file.
import enMessages from '../../../_locales/en/messages.json';

import { localizeMessage, parseLocale } from '../../common/i18n.polyfill';

const messages = parseLocale(enMessages);

const browser = {
  runtime: {
    getURL: (path: string) => path,
    sendMessage: () => Promise.resolve(),
    onMessage: { addListener: () => undefined },
  },
  i18n: {
    getMessage: (id: string, substitutions?: string | Array<string>) =>
      localizeMessage(id, messages, substitutions),
  },
};

export default browser;
