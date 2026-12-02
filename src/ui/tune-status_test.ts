import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {TuneStatus} from './tune-status.tsx';
import type {Tuning} from './use-tuning.ts';

const tuning = {
  radio: 1,
  setRadio: () => {},
  tune: async () => {},
  note: null,
  control: {text: 'You have sim control', caution: false},
  takeover: {about: 'radio', text: 'Another device has sim control. Take it?'},
  takeControl: async () => {},
} as unknown as Tuning;

describe('TuneStatus', () => {
  it('keeps role=status for the tune note alone; the takeover question and control line are polite live regions', () => {
    const html = renderToStaticMarkup(createElement(TuneStatus, {tuning, about: 'radio'}));
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('You have sim control');
    expect(html).toContain('Take it?');
  });

  it('can leave the control line out, so a second bar on the page does not repeat it', () => {
    const html = renderToStaticMarkup(createElement(TuneStatus, {tuning, about: 'altimeter', control: false}));
    expect(html).not.toContain('You have sim control');
    expect(html).not.toContain('Take it?');
  });
});
