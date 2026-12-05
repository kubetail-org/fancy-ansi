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

import { Fragment } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { FancyAnsi } from '@/main';
import type { AnsiRun, FancyAnsiOptions } from '@/main';

export type AnsiHtmlProps = {
  className?: string;
  hyperlinks?: FancyAnsiOptions['hyperlinks'];
  text?: string;
  style?: CSSProperties;
};

// React sets `style` through the CSSOM, which wants camelCase names
function toCSSProperties(style: Record<string, string>): CSSProperties {
  const props: Record<string, string> = {};
  for (const [name, value] of Object.entries(style)) {
    props[name.replaceAll(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  return props;
}

function renderRun({ text, style }: AnsiRun, key: number): ReactNode {
  if (!style) return text;
  // Styles mix shorthands and longhands (text-decoration and its color), which
  // React can't update one property at a time. Keying on the style makes a
  // changed style mount a new span.
  return (
    <span key={`${key}:${Object.values(style).join(';')}`} style={toCSSProperties(style)}>
      {text}
    </span>
  );
}

export const AnsiHtml = ({ className, hyperlinks, style, text = '' }: AnsiHtmlProps) => {
  const { target, className: linkClassName } = hyperlinks && hyperlinks !== true ? hyperlinks : {};

  // constructing FancyAnsi is cheap, so a fresh one per render tracks `hyperlinks`
  const runs = new FancyAnsi({ hyperlinks }).toRuns(text);

  // Like toHtml(), styled runs nest inside links. A link holds the run that
  // starts it and the linked runs after it.
  type Group = { key: number; href?: string; nodes: ReactNode[] };
  const groups: Group[] = [];
  let group: Group | undefined;
  runs.forEach((run, i) => {
    const node = renderRun(run, i);
    if (group && !run.linkStart && group.href === run.href) {
      group.nodes.push(node);
    } else {
      group = { key: i, href: run.href, nodes: [node] };
      groups.push(group);
    }
  });

  return (
    <span className={className} style={style}>
      {groups.map(({ key, href, nodes }) =>
        href ? (
          <a
            key={key}
            href={href}
            rel="noopener noreferrer nofollow"
            target={target || undefined}
            className={linkClassName || undefined}
          >
            {nodes}
          </a>
        ) : (
          <Fragment key={key}>{nodes}</Fragment>
        ),
      )}
    </span>
  );
};
