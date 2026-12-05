// Copyright 2024 Andres Morey
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import escape from 'escape-html';

import { FancyAnsi, hasAnsi, stripAnsi } from './main';
import type { AnsiRun } from './main';

// Everything `toHtml()` may emit: escaped text, spans with a fixed style alphabet and http(s) links
const safeHtmlRegex =
  /^(?:[^<>"'&]|&(?:lt|gt|quot|#39|amp);|<\/span>|<span style="[\w #%(),.:;-]*">|<\/a>|<a href="https?:[^<>"']*" rel="noopener noreferrer nofollow"(?: target="[^<>"']*")?(?: class="[^<>"']*")?>)*$/;

// Park-Miller PRNG, so fuzz failures are reproducible
function prng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

// Random input built from the pieces that tend to break converters: html
// payloads, SGR codes, extended colors, links and stray escapes
function randomInputs(seed: number, count: number): string[] {
  const random = prng(seed);
  const pick = (items: string[]) => items[Math.floor(random() * items.length)];
  const repeat = (fn: () => string, max: number) =>
    Array.from({ length: Math.floor(random() * max) }, fn);

  const payloads = [
    'x',
    ' ',
    '<script>',
    '<',
    '>',
    '"',
    "'",
    '&',
    '=',
    'onclick=',
    'javascript:',
    '</span>',
    '<span style="',
    '\x01',
    '\u00e9',
  ];
  const params = [
    '',
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
    '9',
    '24',
    '31',
    '38',
    '48',
    '58',
    '99',
    '255',
    '999',
    '"><script>',
    ' onclick=',
  ];
  const urls = [
    '',
    'https://x/',
    'http://x/?a=1&b=2',
    'https://x/"onclick="',
    "https://x/'><script>",
    'javascript:alert(1)',
    'data:text/html,<b>',
    'x',
  ];
  const terminators = ['\x07', '\x1b\\', ''];
  const pieces = [
    () => pick(payloads),
    () => `\x1b[${repeat(() => pick(params), 6).join(';')}${pick(['m', 'm', 'K', ''])}`,
    () =>
      `\x1b[${pick(['38', '48', '58'])};${pick(['2', '5'])};${repeat(() => pick(params), 4).join(';')}m`,
    () =>
      `\x1b]8;;${pick(payloads)}${pick(terminators)}${pick(payloads)}\x1b]8;;${pick(terminators)}`,
    () => `\x1b]8;;${pick(urls)}${pick(terminators)}`,
    () => pick(['\x1b', '\x1b(B', '\x1b]', '\x1b\\', '\x07']),
  ];

  return Array.from({ length: count }, () => repeat(() => pick(pieces)(), 20).join(''));
}

describe('FancyAnsi', () => {
  it('escapes html in input strings', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('<script>alert("hi");</script>');
    expect(output).toEqual('&lt;script&gt;alert(&quot;hi&quot;);&lt;/script&gt;');
  });

  it('leaves 8-bit CSI as text', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('one\x9b1mtwo');
    expect(output).toEqual('one\x9b1mtwo');
  });

  it('ignores dangling resets', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[0m');
    expect(output).toEqual('');
  });

  it('adds closing tag even if reset isnt present', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[1mbold');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">bold</span>',
    );
  });

  it('ignores extra dangling resets', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[1mbold\x1b[0m\x1b[0m');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">bold</span>',
    );
  });

  it('treats missing code as reset', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[1mon\x1b[moff');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">on</span>off',
    );
  });

  it('treats missing codes as reset', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[1mon\x1b[;moff');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">on</span>off',
    );
  });

  it('ignores extra reset at start', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[0m\x1b[1mbold\x1b[0m');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">bold</span>',
    );
  });

  it('combines and removes attributes', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[4;4;9mx\x1b[24my\x1b[29;99mz');
    expect(output).toEqual(
      '<span style="text-decoration:underline line-through;">x</span><span style="text-decoration:line-through;">y</span>z',
    );
  });

  it('supports double underline, superscript and subscript', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[21mx\x1b[0;73my\x1b[74mz');
    expect(output).toEqual(
      '<span style="text-decoration-line:underline;text-decoration-style:double;">x</span>' +
        '<span style="font-size:var(--ansi-superscript-font-size, 80%);vertical-align:super;">y</span>' +
        '<span style="font-size:var(--ansi-subscript-font-size, 80%);vertical-align:sub;">z</span>',
    );
  });

  it('emits no style-less span after a repeated code is reset', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[31m\x1b[31m\x1b[39mx');
    expect(output).toEqual('x');
  });

  it('emits no span for trailing styles', () => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml('x\x1b[31m')).toEqual('x');
  });

  it('turns off bold and dim with code 22', () => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml('\x1b[2mx\x1b[22my')).toEqual(
      '<span style="opacity:var(--ansi-dim-opacity, 0.7);">x</span>y',
    );
    expect(fancyAnsi.toHtml('\x1b[1;2mx\x1b[22my')).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);opacity:var(--ansi-dim-opacity, 0.7);">x</span>y',
    );
  });

  it('emits one span for adjacent SGR sequences', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[1m\x1b[3mx\x1b[23m\x1b[22m');
    expect(output).toEqual(
      '<span style="font-style:italic;font-weight:var(--ansi-bold-font-weight, 600);">x</span>',
    );
  });

  it('supports 256-color standard colors', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[38;5;1mx');
    expect(output).toEqual('<span style="color:var(--ansi-red, #cc0000);">x</span>');
  });

  it('supports 256-color rgb cube', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[48;5;100mx');
    expect(output).toEqual('<span style="background-color:rgb(135,135,0);">x</span>');
  });

  it('supports 256-color grayscale', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[58;5;240mx');
    expect(output).toEqual(
      '<span style="text-decoration-color:var(--ansi-gray-16, rgb(88,88,88));">x</span>',
    );
  });

  it('supports truecolor', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[38;2;1;2;3mx');
    expect(output).toEqual('<span style="color:rgb(1,2,3);">x</span>');
  });

  it.each([
    '\x1b[38mx',
    '\x1b[38;5mx',
    '\x1b[38;5;mx',
    '\x1b[38;5;256mx',
    '\x1b[38;2;1mx',
    '\x1b[38;2;1;2mx',
    '\x1b[38;2;1;;3mx',
    '\x1b[38;2;1;2;256mx',
    '\x1b[38;9;1mx',
  ])('ignores malformed extended colors: %j', (input) => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml(input)).toEqual('x');
  });

  it.each([
    ['\x1b[1;38;2;255;0;0mx', 'color:rgb(255,0,0);font-weight:var(--ansi-bold-font-weight, 600);'],
    ['\x1b[38;5;196;1mx', 'color:rgb(255,0,0);font-weight:var(--ansi-bold-font-weight, 600);'],
    ['\x1b[38;5;1;2mx', 'color:var(--ansi-red, #cc0000);opacity:var(--ansi-dim-opacity, 0.7);'],
    ['\x1b[38;2;1;2;3;4mx', 'color:rgb(1,2,3);text-decoration:underline;'],
    [
      '\x1b[48;5;21;38;2;9;8;7;4mx',
      'background-color:rgb(0,0,255);color:rgb(9,8,7);text-decoration:underline;',
    ],
    ['\x1b[38;5;256;1mx', 'font-weight:var(--ansi-bold-font-weight, 600);'],
    ['\x1b[38;5;;1mx', 'font-weight:var(--ansi-bold-font-weight, 600);'],
    ['\x1b[38;2;1;;3;1mx', 'font-weight:var(--ansi-bold-font-weight, 600);'],
    ['\x1b[1;38;9;4mx', 'font-weight:var(--ansi-bold-font-weight, 600);'],
  ])('supports extended colors beside other codes: %j', (input, style) => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml(input)).toEqual(`<span style="${style}">x</span>`);
  });

  it('treats other codes ending in 8 as separate codes', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('\x1b[28;5;1mx');
    expect(output).toEqual('<span style="font-weight:var(--ansi-bold-font-weight, 600);">x</span>');
  });

  it('keeps text after a CSI with a non-ASCII character', () => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml('a\x1b[\u00e9 rest\nnext')).toEqual('a[\u00e9 rest\nnext');
  });

  it.each([
    ['visible \x1b]8;hidden tail', 'visible ]8;hidden tail'],
    ['visible \x1b[1 2 3 hidden', 'visible [1 2 3 hidden'],
    ['visible \x1b[', 'visible ['],
    ['visible \x1b]8', 'visible ]8'],
    ['visible \x1b', 'visible '],
  ])('keeps the tail of an unterminated sequence: %j', (input, expected) => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml(input)).toEqual(expected);
  });

  it('ignores non-SGR escape sequences', () => {
    const fancyAnsi = new FancyAnsi();
    const output = fancyAnsi.toHtml('a\x1b[2Kb\x1b(Bc');
    expect(output).toEqual('abc');
  });

  it.each([
    ['see \x1b]8;;https://example.com\x1b\\link text\x1b]8;;\x1b\\ after', 'see link text after'],
    ['\x1b]8;id=1;https://example.com\x07l\u00efnk\x1b]8;;\x07', 'l\u00efnk'],
    [
      '\x1b]8;;https://example.com\x07\x1b[1mbold\x1b[0m\x1b]8;;\x07',
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">bold</span>',
    ],
  ])('renders OSC 8 hyperlink text: %j', (input, expected) => {
    const fancyAnsi = new FancyAnsi();
    expect(fancyAnsi.toHtml(input)).toEqual(expected);
  });
});

describe('FancyAnsi with hyperlinks', () => {
  const fancyAnsi = new FancyAnsi({ hyperlinks: true });
  const bold = '<span style="font-weight:var(--ansi-bold-font-weight, 600);">';
  const attrs = 'rel="noopener noreferrer nofollow"';

  it.each([
    [
      'see \x1b]8;;https://example.com\x1b\\link text\x1b]8;;\x1b\\ after',
      `see <a href="https://example.com" ${attrs}>link text</a> after`,
    ],
    [
      '\x1b]8;id=1;http://example.com/a?b=1&c=2\x07link\x1b]8;;\x07',
      `<a href="http://example.com/a?b=1&amp;c=2" ${attrs}>link</a>`,
    ],
  ])('renders http(s) links: %j', (input, expected) => {
    expect(fancyAnsi.toHtml(input)).toEqual(expected);
  });

  it('nests styles changed inside a link', () => {
    const output = fancyAnsi.toHtml('\x1b]8;;https://x/\x07a\x1b[1mb\x1b[0mc\x1b]8;;\x07');
    expect(output).toEqual(`<a href="https://x/" ${attrs}>a${bold}b</span>c</a>`);
  });

  it('nests a link opened inside styled text', () => {
    const output = fancyAnsi.toHtml('\x1b[1ma\x1b]8;;https://x/\x07b\x1b]8;;\x07c');
    expect(output).toEqual(
      `${bold}a</span><a href="https://x/" ${attrs}>${bold}b</span></a>${bold}c</span>`,
    );
  });

  it('closes a link at the end of the input', () => {
    const output = fancyAnsi.toHtml('\x1b]8;;https://x/\x07\x1b[1mb');
    expect(output).toEqual(`<a href="https://x/" ${attrs}>${bold}b</span></a>`);
  });

  it('closes a link when a new link opens', () => {
    const output = fancyAnsi.toHtml('\x1b]8;;https://a/\x07a\x1b]8;;https://b/\x07b');
    expect(output).toEqual(
      `<a href="https://a/" ${attrs}>a</a><a href="https://b/" ${attrs}>b</a>`,
    );
  });

  it('closes a link when an unsafe link opens', () => {
    const output = fancyAnsi.toHtml(
      '\x1b]8;;https://a/\x07a\x1b]8;;javascript:alert(1)\x07b\x1b]8;;\x07c',
    );
    expect(output).toEqual(`<a href="https://a/" ${attrs}>a</a>bc`);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '//example.com',
    '/relative',
    'not-a-url',
    'http://',
  ])('renders non-http(s) urls as plain text: %j', (url) => {
    expect(fancyAnsi.toHtml(`\x1b]8;;${url}\x07link\x1b]8;;\x07`)).toEqual('link');
  });

  it('accepts an upper-case scheme', () => {
    const output = fancyAnsi.toHtml('\x1b]8;;HTTPS://x/\x07link\x1b]8;;\x07');
    expect(output).toEqual(`<a href="HTTPS://x/" ${attrs}>link</a>`);
  });

  it('ignores a dangling link close', () => {
    expect(fancyAnsi.toHtml('a\x1b]8;;\x07b')).toEqual('ab');
  });

  it.each([false, undefined])('renders link text only when hyperlinks is %j', (hyperlinks) => {
    const output = new FancyAnsi({ hyperlinks }).toHtml('\x1b]8;;https://x/\x07link\x1b]8;;\x07');
    expect(output).toEqual('link');
  });

  it('renders link options', () => {
    const withOptions = new FancyAnsi({ hyperlinks: { target: '_blank', className: 'a b' } });
    const output = withOptions.toHtml('\x1b]8;;https://x/\x07a\x1b]8;;https://y/\x07b');
    expect(output).toEqual(
      `<a href="https://x/" ${attrs} target="_blank" class="a b">a</a><a href="https://y/" ${attrs} target="_blank" class="a b">b</a>`,
    );
  });
});

describe('FancyAnsi with untrusted input', () => {
  const fancyAnsi = new FancyAnsi();

  it('escapes all html special characters in text', () => {
    const output = fancyAnsi.toHtml('<img src="x" onerror=\'alert(1)\'>&');
    expect(output).toEqual('&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;&amp;');
  });

  it('escapes text inside styled spans', () => {
    const output = fancyAnsi.toHtml('\x1b[1m<script>alert(1)</script>');
    expect(output).toEqual(
      '<span style="font-weight:var(--ansi-bold-font-weight, 600);">&lt;script&gt;alert(1)&lt;/script&gt;</span>',
    );
  });

  it.each([
    '\x1b[38;2;"><script>alert(1)</script>m',
    '\x1b[38;2;1;2;3"><script>alert(1)</script>m',
    '\x1b[38;5;1 onclick=alert(1)m',
    '\x1b[1;"style="background:url(x)m',
  ])('keeps payloads in SGR parameters out of attributes: %j', (input) => {
    const output = fancyAnsi.toHtml(input);
    expect(output).toMatch(safeHtmlRegex);
    expect(output).not.toMatch(/<span style="[^"]*(?:script|onclick|url)/);
  });

  it.each(['a\x1b[1\x01<b>', 'a\x1b[\u00e9<b>', 'a\x1b]8;;x\x01<b>', 'a\x1b]x;<b>', 'a\x1b<b>'])(
    'escapes text after malformed sequences: %j',
    (input) => {
      expect(fancyAnsi.toHtml(input)).toMatch(safeHtmlRegex);
    },
  );

  it.each([
    '\x1b]8;;javascript:alert(1)\x1b\\link\x1b]8;;\x1b\\',
    '\x1b]8;;javascript:alert(1)\x07<b>link</b>\x1b]8;;\x07',
  ])('does not render OSC 8 urls: %j', (input) => {
    const output = fancyAnsi.toHtml(input);
    expect(output).toMatch(safeHtmlRegex);
    expect(output).not.toContain('javascript');
  });

  it.each([
    'https://x/"onmouseover="alert(1)',
    "https://x/'onmouseover='alert(1)",
    'https://x/?a=1&b=<script>',
    'https://x/"><script>alert(1)</script>',
  ])('escapes quotes and special characters in link urls: %j', (url) => {
    const withLinks = new FancyAnsi({ hyperlinks: true });
    const output = withLinks.toHtml(`\x1b]8;;${url}\x07link\x1b]8;;\x07`);
    expect(output).toMatch(safeHtmlRegex);
    expect(output).toMatch(
      /^<a href="https:\/\/x\/[^"]*" rel="noopener noreferrer nofollow">link<\/a>$/,
    );
  });

  it('only emits escaped text, styled spans and http(s) links for random input', () => {
    const converters = [
      fancyAnsi,
      new FancyAnsi({ hyperlinks: true }),
      new FancyAnsi({ hyperlinks: { target: '_blank"onclick="', className: "'><script>" } }),
    ];
    const failures: string[] = [];
    for (const input of randomInputs(34, 5000)) {
      if (converters.some((c) => !safeHtmlRegex.test(c.toHtml(input)))) failures.push(input);
    }

    expect(failures).toEqual([]);
  });
});

describe('FancyAnsi.toRuns()', () => {
  const fancyAnsi = new FancyAnsi();
  const withLinks = new FancyAnsi({ hyperlinks: true });
  const bold = { 'font-weight': 'var(--ansi-bold-font-weight, 600)' };
  const red = { color: 'var(--ansi-red, #cc0000)' };

  it.each([
    ['', []],
    ['<b>&"', [{ text: '<b>&"' }]],
    ['one\x9b1mtwo', [{ text: 'one\x9b1mtwo' }]],
  ])('returns input without ESC as one unstyled run: %j', (input, expected) => {
    expect(fancyAnsi.toRuns(input)).toEqual(expected);
  });

  it('returns styled runs', () => {
    expect(fancyAnsi.toRuns('a\x1b[1mb\x1b[31mc\x1b[0md')).toEqual([
      { text: 'a' },
      { text: 'b', style: bold },
      { text: 'c', style: { ...bold, ...red } },
      { text: 'd' },
    ]);
  });

  it('starts a new run on every SGR packet in styled text, like toHtml() spans', () => {
    expect(fancyAnsi.toRuns('\x1b[1ma\x1b[1mb')).toEqual([
      { text: 'a', style: bold },
      { text: 'b', style: bold },
    ]);
  });

  it('keeps unstyled text in one run across SGR packets', () => {
    expect(fancyAnsi.toRuns('a\x1b[0mb\x1b[39mc')).toEqual([{ text: 'abc' }]);
  });

  it('skips adjacent SGR packets and trailing styles', () => {
    expect(fancyAnsi.toRuns('\x1b[0m\x1b[1m\x1b[3m\x1b[23mx\x1b[0m\x1b[31m')).toEqual([
      { text: 'x', style: bold },
    ]);
  });

  it('gives each run its own style object', () => {
    const [a, b] = fancyAnsi.toRuns('\x1b[1ma\x1b[1mb');
    expect(a.style).not.toBe(b.style);
  });

  it.each([
    ['a\x1b[1', [{ text: 'a[1' }]],
    ['a\x1b]8;;https://x/', [{ text: 'a]8;;https://x/' }]],
    ['a\x1b[é b', [{ text: 'a[é b' }]],
    ['a\x1b[2Kb\x1b(Bc', [{ text: 'abc' }]],
  ])('handles unterminated and non-SGR sequences like toHtml(): %j', (input, expected) => {
    expect(fancyAnsi.toRuns(input)).toEqual(expected);
  });

  it('ignores links when hyperlinks is off', () => {
    expect(fancyAnsi.toRuns('\x1b]8;;https://x/\x07link\x1b]8;;\x07')).toEqual([{ text: 'link' }]);
  });

  it('returns links', () => {
    expect(withLinks.toRuns('see \x1b]8;;https://x/?a=1&b=2\x07link\x1b]8;;\x07 after')).toEqual([
      { text: 'see ' },
      { text: 'link', href: 'https://x/?a=1&b=2', linkStart: true },
      { text: ' after' },
    ]);
  });

  it('splits runs where a link opens or closes inside styled text', () => {
    expect(withLinks.toRuns('\x1b[1ma\x1b]8;;https://x/\x07b\x1b]8;;\x07c')).toEqual([
      { text: 'a', style: bold },
      { text: 'b', style: bold, href: 'https://x/', linkStart: true },
      { text: 'c', style: bold },
    ]);
  });

  it('splits runs where a new link opens', () => {
    expect(withLinks.toRuns('\x1b]8;;https://a/\x07a\x1b]8;;https://b/\x07b')).toEqual([
      { text: 'a', href: 'https://a/', linkStart: true },
      { text: 'b', href: 'https://b/', linkStart: true },
    ]);
  });

  it('marks the start of each link when adjacent links share a url', () => {
    expect(withLinks.toRuns('\x1b]8;;https://a/\x07a\x1b]8;;\x07\x1b]8;;https://a/\x07b')).toEqual([
      { text: 'a', href: 'https://a/', linkStart: true },
      { text: 'b', href: 'https://a/', linkStart: true },
    ]);
  });

  it('marks only the first run of a link', () => {
    expect(withLinks.toRuns('\x1b]8;;https://x/\x07a\x1b[1mb\x1b]8;;\x07')).toEqual([
      { text: 'a', href: 'https://x/', linkStart: true },
      { text: 'b', style: bold, href: 'https://x/' },
    ]);
  });

  it('closes a link when an unsafe link opens', () => {
    expect(
      withLinks.toRuns('\x1b]8;;https://a/\x07a\x1b]8;;javascript:alert(1)\x07b\x1b]8;;\x07c'),
    ).toEqual([{ text: 'a', href: 'https://a/', linkStart: true }, { text: 'bc' }]);
  });

  it.each(['javascript:alert(1)', 'data:text/html,<b>', '//example.com', 'http://'])(
    'drops non-http(s) urls: %j',
    (url) => {
      expect(withLinks.toRuns(`\x1b]8;;${url}\x07link\x1b]8;;\x07`)).toEqual([{ text: 'link' }]);
    },
  );

  it('ignores a dangling link close', () => {
    expect(withLinks.toRuns('a\x1b]8;;\x07b')).toEqual([{ text: 'ab' }]);
  });

  it('reads random input the same way as toHtml()', () => {
    const entities: Record<string, string> = {
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
      '&amp;': '&',
    };
    const unescape = (html: string) => html.replaceAll(/&[^;]*;/g, (e) => entities[e]);

    // The spans and text toHtml() emits, without links
    const spansHtml = (runs: AnsiRun[]) =>
      runs
        .map(({ text, style }) => {
          const html = escape(text);
          if (!style) return html;
          const css = Object.entries(style)
            .map(([k, v]) => `${k}:${v};`)
            .join('');
          return `<span style="${css}">${html}</span>`;
        })
        .join('');

    // The link each character of text sits in, and whether it is the link's
    // first character, from toHtml() output
    const linksFromHtml = (html: string) => {
      const links: [string | undefined, boolean][] = [];
      let href: string | undefined;
      let start = false;
      for (const [token, url] of html.matchAll(/<a href="([^"]*)"[^>]*>|<[^>]*>|&[^;]*;|[^<&]/g)) {
        if (url !== undefined) {
          href = unescape(url);
          start = true;
        } else if (token === '</a>') {
          href = undefined;
        } else if (!token.startsWith('<')) {
          links.push([href, start && href !== undefined]);
          start = false;
        }
      }
      return links;
    };

    const linksFromRuns = (runs: AnsiRun[]) =>
      runs.flatMap(({ text, href, linkStart }) =>
        Array.from({ length: text.length }, (_, i): [string | undefined, boolean] => [
          href,
          i === 0 && linkStart === true,
        ]),
      );

    const failures: string[] = [];
    for (const input of randomInputs(92, 2000)) {
      for (const converter of [fancyAnsi, withLinks]) {
        const html = converter.toHtml(input);
        const runs = converter.toRuns(input);
        if (
          runs.some((run) => run.text === '') ||
          spansHtml(runs) !== html.replaceAll(/<a [^>]*>|<\/a>/g, '') ||
          JSON.stringify(linksFromRuns(runs)) !== JSON.stringify(linksFromHtml(html))
        ) {
          failures.push(input);
        }
      }
    }

    expect(failures).toEqual([]);
  });
});

describe('hasAnsi', () => {
  it('returns false when there is no ansi markup', () => {
    const result = hasAnsi('xxx');
    expect(result).toEqual(false);
  });

  it('returns true when there is an SGR code', () => {
    const result = hasAnsi('\x1b[0m');
    expect(result).toEqual(true);
  });

  it('returns true when there are other escape codes', () => {
    const result = hasAnsi('\x1b[10;5H');
    expect(result).toEqual(true);
  });

  it('returns true when there is an 8-bit CSI code', () => {
    const result = hasAnsi('\x9b0m');
    expect(result).toEqual(true);
  });
});

describe('stripAnsi', () => {
  it('returns same string when there is no markup', () => {
    const result = stripAnsi('xxx');
    expect(result).toEqual('xxx');
  });

  it('returns empty string when there is only one escape code', () => {
    const result = stripAnsi('\x1b[0m');
    expect(result).toEqual('');
  });

  it('returns empty string when there are only escape codes', () => {
    const result = stripAnsi('\x1b[1m\x1b[0m');
    expect(result).toEqual('');
  });

  it('returns string without escape codes', () => {
    const result = stripAnsi('one\x1b[1mtwo\x1b[0mthree');
    expect(result).toEqual('onetwothree');
  });

  it('strips 8-bit CSI codes', () => {
    const result = stripAnsi('one\x9b1mtwo\x9b0mthree');
    expect(result).toEqual('onetwothree');
  });

  it('handles spaces properly', () => {
    const result = stripAnsi('one  \x1b[1m  two  \x1b[0m  three');
    expect(result).toEqual('one    two    three');
  });
});
