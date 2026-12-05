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

import { render } from '@testing-library/react';
import React from 'react';

import { FancyAnsi } from './main';
import { AnsiHtml } from './react';

describe('AnsiHtml', () => {
  it('renders properly', () => {
    const x = '\x1b[1mbold\x1b[0m';
    const { asFragment } = render(<AnsiHtml text={x} />);
    expect(asFragment()).toMatchSnapshot();
  });

  it('passes through className', () => {
    const x = '\x1b[1mbold\x1b[0m';
    const { asFragment } = render(<AnsiHtml className="my-custom-class" text={x} />);
    expect(asFragment()).toMatchSnapshot();
  });

  it('passes through style', () => {
    const x = '\x1b[1mbold\x1b[0m';
    const { asFragment } = render(<AnsiHtml style={{ whiteSpace: 'nowrap' }} text={x} />);
    expect(asFragment()).toMatchSnapshot();
  });

  it('renders hyperlinks when enabled', () => {
    const x = '\x1b]8;;https://example.com\x07link\x1b]8;;\x07';
    const { container } = render(<AnsiHtml hyperlinks text={x} />);
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toEqual('https://example.com');
    expect(link?.textContent).toEqual('link');
  });

  it('treats null hyperlinks as disabled', () => {
    const x = '\x1b]8;;https://example.com\x07link\x1b]8;;\x07';
    // @ts-expect-error JavaScript consumers can pass null
    const { container } = render(<AnsiHtml hyperlinks={null} text={x} />);
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toEqual('link');
  });

  it('passes through hyperlink options', () => {
    const x = '\x1b]8;;https://example.com\x07link\x1b]8;;\x07';
    const { asFragment } = render(
      <AnsiHtml hyperlinks={{ target: '_blank', className: 'link' }} text={x} />,
    );
    expect(asFragment()).toMatchSnapshot();
  });

  it.each([
    '<img src="x" onerror=\'alert(1)\'>',
    '\x1b[1m<script>alert(1)</script>',
    '\x1b[38;2;"><img src=x onerror=alert(1)>m',
    'a\x1b[1\x01<img src=x onerror=alert(1)>',
    '\x1b]8;;javascript:alert(1)\x07<b>link</b>\x1b]8;;\x07',
  ])('renders untrusted input as text and styled spans: %j', (text) => {
    const { container } = render(<AnsiHtml text={text} />);
    container.querySelectorAll('span *').forEach((el) => {
      expect(el.tagName).toEqual('SPAN');
      expect(el.getAttributeNames()).toEqual(['style']);
    });
  });

  it.each([
    '\x1b]8;;javascript:alert(1)\x07<b>link</b>\x1b]8;;\x07',
    '\x1b]8;;https://x/"onmouseover="alert(1)\x07link\x1b]8;;\x07',
    '\x1b]8;;https://x/\x07\x1b[1m<img src=x onerror=alert(1)>\x1b]8;;\x07',
  ])('renders untrusted hyperlinks as safe links: %j', (text) => {
    const { container } = render(
      <AnsiHtml hyperlinks={{ target: '_blank" onclick="alert(1)' }} text={text} />,
    );
    container.querySelectorAll('span a').forEach((el) => {
      expect(el.getAttributeNames()).toEqual(['href', 'rel', 'target']);
      expect(el.getAttribute('href')).toMatch(/^https?:/);
    });
    container.querySelectorAll('span *:not(a)').forEach((el) => {
      expect(el.tagName).toEqual('SPAN');
      expect(el.getAttributeNames()).toEqual(['style']);
    });
  });

  it('replaces a span whose style changes on rerender', () => {
    // Updating the span in place would clear the text-decoration shorthand,
    // which also clears text-decoration-color
    const underlined = '\x1b[4;58;5;1mx';
    const notUnderlined = '\x1b[58;5;1mx';
    const { container, rerender } = render(<AnsiHtml text={underlined} />);
    const before = container.querySelector('span span');
    rerender(<AnsiHtml text={notUnderlined} />);
    const after = container.querySelector('span span');
    expect(after).not.toBe(before);
    expect(after?.getAttribute('style')).toEqual(
      'text-decoration-color: var(--ansi-red, #cc0000);',
    );
  });
});

describe('AnsiHtml matches toHtml()', () => {
  // Compare parsed DOM, so attribute and style serialization differences don't count
  const describeNode = (node: Node): unknown => {
    if (!(node instanceof HTMLElement)) return node.textContent;
    const attrs: Record<string, string> = {};
    for (const name of node.getAttributeNames()) {
      attrs[name] = name === 'style' ? node.style.cssText : node.getAttribute(name)!;
    }
    return { tag: node.tagName, attrs, children: Array.from(node.childNodes, describeNode) };
  };

  it.each([
    'plain text',
    '\x1b[1mbold\x1b[0m plain \x1b[31;42mred on green\x1b[0m',
    '\x1b[38;5;208m256\x1b[48;2;1;2;3m rgb\x1b[0m',
    '\x1b[1;2;3;4;9;53mmany\x1b[21mdouble\x1b[51mframe\x1b[73msup\x1b[0m',
    '\x1b[11malt font\x1b[58;5;1mdeco color\x1b[8mhidden',
    'a \x1b]8;;https://example.com\x07link \x1b[1mbold link\x1b[0m\x1b]8;;\x07 b',
    '\x1b[31m\x1b]8;;https://a.com\x07a\x1b]8;;https://b.com\x07b\x1b]8;;\x07c',
    '\x1b]8;;https://a.com\x07one\x1b]8;;\x07\x1b]8;;https://a.com\x07two\x1b]8;;\x07',
    '\x1b]8;;javascript:alert(1)\x07<b>link</b>\x1b]8;;\x07',
  ])('%j', (text) => {
    const hyperlinks = { target: '_blank', className: 'link' };
    const { container } = render(<AnsiHtml hyperlinks={hyperlinks} text={text} />);
    const expected = document.createElement('span');
    expected.innerHTML = new FancyAnsi({ hyperlinks }).toHtml(text);
    expected.normalize();
    container.normalize();
    expect(describeNode(container.firstChild!)).toEqual(describeNode(expected));
  });
});
