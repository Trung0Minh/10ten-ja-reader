// Entry point of the desktop lookup popup page.
//
// The page is loaded in a WebKitGTK webview by `desktop/10ten-lookup.py`, which
// calls `window.tentenInit()` with the lookup service's response and listens
// for the JSON messages we post back (`resize` and `close`).
import type { MajorDataSeries } from '@birchill/jpdict-idb';

import { getReferencesForLang } from '../../common/refs';
import type { ReferenceAbbreviation } from '../../common/refs';
import { unmountPopupComponents } from '../../content/popup/mount';
import popupStyles from '../../content/popup/popup.css?inline';
import { renderPopup } from '../../content/popup/render-popup';
import type { ShowPopupOptions } from '../../content/popup/show-popup';
import type { QueryResult } from '../../content/query';
import type { LookupPopupData } from '../../mpv/lookup';
import { html } from '../../utils/builder';
import { getThemeClass } from '../../utils/themes';

import extraStyles from './popup-page.css?inline';

type PopupWord = { text: string; popup: LookupPopupData };

type PopupSegment = { text: string; word?: PopupWord };

type InitPayload = {
  // Maximum height the popup window may take, in CSS pixels.
  maxHeight: number;
} & (
  | {
      segments: Array<
        | { type: 'text'; text: string }
        | { type: 'word'; text: string; popup?: LookupPopupData }
      >;
      error?: undefined;
    }
  | { error: string; segments?: undefined }
);

type PageMessage =
  { type: 'resize'; width: number; height: number } | { type: 'close' };

declare global {
  interface Window {
    tentenInit: (payload: InitPayload) => void;
    webkit?: {
      messageHandlers: { tenten: { postMessage: (message: string) => void } };
    };
  }
}

// The references the extension turns off by default (see
// `OFF_BY_DEFAULT_REFERENCES` in src/common/config.ts).
const offByDefaultReferences: ReadonlyArray<ReferenceAbbreviation> = [
  'busy_people',
  'halpern_kkd',
  'kh',
  'kanji_in_context',
  'kodansha_compact',
  'kr',
  'maniette',
  'moro',
  'vi',
  'wk',
];

const noBox = { top: 0, right: 0, bottom: 0, left: 0 };

// The default values of the extension's settings.
const popupOptions = {
  accentDisplay: 'binary',
  bunproDisplay: false,
  closeShortcuts: ['Esc'],
  copyNextKey: '',
  copyState: { kind: 'inactive' },
  dictLang: 'en',
  displayMode: 'hover',
  expandShortcuts: ['Enter'],
  fontFace: 'bundled',
  fontSize: 'normal',
  fxData: undefined,
  getCursorClearanceAndPos: () => ({ cursorClearance: noBox }),
  interactive: true,
  isVerticalText: false,
  kanjiReferences: getReferencesForLang('en').filter(
    (ref) => !offByDefaultReferences.includes(ref)
  ),
  pointerType: 'cursor',
  popupStyle: 'default',
  posDisplay: 'expl',
  // The popup fills the page so there is nothing to position.
  positionMode: 0,
  preferredUnits: 'metric',
  safeArea: noBox,
  showDefinitions: true,
  showKanjiComponents: true,
  showPriority: true,
  showRomaji: false,
  switchDictionaryKeys: [],
  tabDisplay: 'top',
  waniKaniVocabDisplay: 'hide',
} satisfies Partial<ShowPopupOptions>;

const dictionaries: Array<MajorDataSeries> = ['words', 'kanji'];

let host: HTMLElement | undefined;
let segments: Array<PopupSegment> = [];
let words: Array<PopupWord> = [];
let wordIndex = 0;
let dict: MajorDataSeries = 'words';
let isExpanded = false;
let maxHeight = 600;
let resizeObserver: ResizeObserver | undefined;
let lastPostedSize = '';

window.tentenInit = (payload) => {
  maxHeight = payload.maxHeight;
  ensureHost();

  if (payload.error !== undefined) {
    segments = [];
    words = [];
    render(payload.error);
    return;
  }

  if (payload.segments.some((s) => s.type === 'word' && !s.popup)) {
    segments = [];
    words = [];
    render(
      'The lookup service is out of date. Run ' +
        '`systemctl --user restart 10ten-desktop-lookup.service`.'
    );
    return;
  }

  segments = payload.segments.map((segment) =>
    segment.type === 'word' &&
    segment.popup &&
    (segment.popup.words || segment.popup.kanji)
      ? {
          text: segment.text,
          word: { text: segment.text, popup: segment.popup },
        }
      : { text: segment.text }
  );
  words = segments.flatMap((segment) => (segment.word ? [segment.word] : []));
  wordIndex = 0;
  isExpanded = false;
  dict = getAvailableDict(words[0], 'words');
  render(words.length ? undefined : 'No Japanese dictionary entries found.');
};

document.addEventListener('keydown', (event) => {
  switch (event.key) {
    case 'Escape':
      post({ type: 'close' });
      break;

    case 'ArrowLeft':
    case 'ArrowRight':
      if (words.length > 1) {
        selectWord(
          (wordIndex + (event.key === 'ArrowLeft' ? -1 : 1) + words.length) %
            words.length
        );
      }
      break;

    case 'Enter':
      if (words.length && !isExpanded) {
        isExpanded = true;
        render();
      }
      break;

    default:
      return;
  }
  event.preventDefault();
});

function ensureHost(): HTMLElement {
  if (host) {
    return host;
  }

  // The extension keeps its popup in a shadow root so we do the same, with the
  // addition of a few styles for our page.
  host = document.getElementById('popup-host')!;
  const shadowRoot = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `${popupStyles}\n${extraStyles}`;
  shadowRoot.append(style);

  // Fonts need to be declared in the main document (see `renderPopup`).
  document.head.append(
    html('style', { id: 'tenten-font-styles' }, fontFaceStyles)
  );

  resizeObserver = new ResizeObserver(() => postSize());
  return host;
}

function render(error?: string) {
  const shadowRoot = host!.shadowRoot!;
  unmountPopupComponents(host!);
  resizeObserver!.disconnect();
  for (const child of Array.from(shadowRoot.children)) {
    if (child.tagName !== 'STYLE') {
      child.remove();
    }
  }

  const themeClass = getThemeClass(popupOptions.popupStyle);
  let segmentsElem: HTMLElement | undefined;
  if (!error && words.length > 1) {
    segmentsElem = renderSegments(themeClass);
    shadowRoot.append(segmentsElem);
  }

  const popupMaxHeight =
    maxHeight -
    (segmentsElem ? segmentsElem.getBoundingClientRect().height + 6 : 0) -
    // Padding of the .container (for the drop shadow) plus the window border
    6;

  if (error) {
    renderError(error, themeClass);
  } else {
    const word = words[wordIndex];
    dict = getAvailableDict(word, dict);
    const result: QueryResult = {
      words: word.popup.words,
      kanji: word.popup.kanji,
      resultType: 'full',
    };
    renderPopup(result, {
      ...popupOptions,
      container: host,
      dictToShow: dict,
      isExpanded,
      onClosePopup: () => post({ type: 'close' }),
      onExpandPopup: () => {
        isExpanded = true;
        render();
      },
      onSwitchDictionary: switchDictionary,
    });
  }

  // renderPopup resets this so we need to set it afterwards.
  host!.style.setProperty('--tenten-max-height', `${popupMaxHeight}px`);

  const container = shadowRoot.querySelector('.container');
  const windowElem = shadowRoot.querySelector('.window');
  if (windowElem) {
    // Match the area around the popup (i.e. for the drop shadow) to the theme.
    document.body.style.background = getComputedStyle(windowElem)
      .getPropertyValue('--bg-color')
      .trim();
  }

  if (segmentsElem) {
    resizeObserver!.observe(segmentsElem);
  }
  if (container) {
    resizeObserver!.observe(container);
  }

  // Measuring forces layout which, in turn, starts loading any fonts we need.
  // Wait for them so we report the final size.
  container?.getBoundingClientRect();
  void document.fonts.ready.then(postSize);
}

function renderSegments(themeClass: string): HTMLElement {
  const container = html('div', {
    class: `segments font-normal ${themeClass}`,
    lang: 'ja',
  });

  for (const segment of segments) {
    const { word } = segment;
    if (!word) {
      container.append(html('span', { class: 'segment' }, segment.text));
      continue;
    }

    const button = html(
      'button',
      {
        class: 'segment word',
        type: 'button',
        'aria-pressed': words[wordIndex] === word ? 'true' : 'false',
      },
      segment.text
    );
    button.addEventListener('click', () => selectWord(words.indexOf(word)));
    container.append(button);
  }

  return container;
}

function renderError(message: string, themeClass: string) {
  const container = html('div', { class: 'container interactive' });
  const windowElem = html(
    'div',
    { class: `window error ${themeClass} bundled-fonts font-normal` },
    message
  );
  container.append(windowElem);
  host!.shadowRoot!.append(container);
}

function selectWord(index: number) {
  wordIndex = index;
  isExpanded = false;
  render();
}

function switchDictionary(newDict: MajorDataSeries | 'next' | 'prev') {
  const word = words[wordIndex];
  const available = dictionaries.filter((candidate) =>
    isDictAvailable(word, candidate)
  );
  if (newDict === 'next' || newDict === 'prev') {
    const current = Math.max(available.indexOf(dict), 0);
    const delta = newDict === 'next' ? 1 : -1;
    newDict =
      available[(current + delta + available.length) % available.length];
  }

  if (!available.includes(newDict)) {
    return;
  }

  dict = newDict;
  render();
}

function isDictAvailable(word: PopupWord, series: MajorDataSeries): boolean {
  return series === 'words' || series === 'kanji'
    ? !!word.popup[series]
    : false;
}

function getAvailableDict(
  word: PopupWord | undefined,
  preferred: MajorDataSeries
): MajorDataSeries {
  if (!word || isDictAvailable(word, preferred)) {
    return preferred;
  }
  return (
    dictionaries.find((series) => isDictAvailable(word, series)) ?? 'words'
  );
}

function postSize() {
  const container = host?.shadowRoot?.querySelector('.container');
  if (!container) {
    return;
  }

  const { right, bottom } = container.getBoundingClientRect();
  const width = Math.ceil(right);
  const height = Math.ceil(bottom);
  const key = `${width}x${height}`;
  if (key !== lastPostedSize) {
    lastPostedSize = key;
    post({ type: 'resize', width, height });
  }
}

function post(message: PageMessage) {
  window.webkit?.messageHandlers.tenten.postMessage(JSON.stringify(message));
}

// Same as css/popup-fonts.css but using paths relative to this page.
const fontFaceStyles = `
@font-face {
  font-family: '10ten Inter';
  font-weight: 100 900;
  font-display: swap;
  font-style: normal italic;
  font-named-instance: 'Regular';
  src: url('fonts/Inter-4.0.woff2') format(woff2);
}

@font-face {
  font-family: '10ten Noto Sans JP';
  font-weight: 100 900;
  font-display: swap;
  font-style: normal;
  src: url('fonts/NotoSansJP.woff2') format(woff2);
}
`;
