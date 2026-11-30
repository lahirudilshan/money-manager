import { describe, expect, it } from 'vitest';
import { findAddOns, NEED_EXAMPLES, whyLine, worthAskingAi } from '../addOnFinder';
import { readAddOnPicks } from '../addOnAi';

const ids = (need: string) => findAddOns(need).map((m) => m.app.id);
const top = (need: string) => ids(need)[0];

describe('add-on finder', () => {
  it('finds an add-on from everyday words, not its name', () => {
    expect(top('I drive a car to work')).toBe('fuel');
    expect(top('my friend owes me 5000')).toBe('buddyloans');
    expect(top('mum takes pills every morning')).toBe('health');
    expect(top('planning a holiday to Ella')).toBe('trips');
    expect(top('when will the gas cylinder run out')).toBe('trackers');
    expect(top('keep my passport safe')).toBe('documents');
    expect(top('save instagram reels')).toBe('links');
    expect(top('we are trying for a baby')).toBe('cycle');
  });

  it('matches word endings', () => {
    expect(top('driving')).toBe('fuel');
    expect(top('new tyres')).toBe('fuel');
    expect(top('medicines')).toBe('health');
  });

  it('suggests several for a sentence with several needs', () => {
    const found = ids('I drive a bike and lend money to friends');
    expect(found).toContain('fuel');
    expect(found).toContain('buddyloans');
  });

  it('still finds by name or description, as the old search did', () => {
    expect(ids('usage')).toEqual(['trackers']);
    expect(ids('collections')).toContain('links');
    expect(ids('mileage')).toContain('fuel');
  });

  it('finds nothing for empty or unrelated text', () => {
    expect(ids('')).toEqual([]);
    expect(ids('zzzz')).toEqual([]);
  });

  it('every example finds something', () => {
    for (const example of NEED_EXAMPLES) expect(ids(example).length).toBeGreaterThan(0);
  });

  it('says why in the user’s words', () => {
    expect(whyLine(['petrol'])).toBe('You said “petrol”');
    expect(whyLine(['car', 'service'])).toBe('You said “car” and “service”');
  });
});

describe('reading AI add-on picks', () => {
  it('drops ids that are not add-ons, and duplicates', () => {
    const read = readAddOnPicks({
      picks: [
        { id: 'fuel', why: 'Logs fill-ups' },
        { id: 'crypto', why: 'made up' },
        { id: 'fuel', why: 'again' },
      ],
      tip: '',
    });
    expect(read?.picks.map((p) => p.app.id)).toEqual(['fuel']);
    expect(read?.tip).toBeNull();
  });

  it('rejects a malformed answer', () => {
    expect(readAddOnPicks(null)).toBeNull();
    expect(readAddOnPicks({ picks: 'fuel' })).toBeNull();
  });
});

describe('add-on finder forgiveness', () => {
  it('forgives a one-letter typo', () => {
    expect(top('petral prices')).toBe('fuel');
    expect(top('mum needs medicin')).toBe('health');
    expect(top('set a remider')).toBe('reminders');
  });

  it('finds while the last word is still being typed', () => {
    expect(top('my mum takes medi')).toBe('health');
    expect(top('passp')).toBe('documents');
  });

  it('a finished word does not count as the start of another', () => {
    expect(ids('I drive a car')).not.toContain('trackers');
  });

  it('understands a few Singlish words', () => {
    expect(top('amma beheth')).toBe('health');
    expect(top('yaluwa naya')).toBe('buddyloans');
  });
});

describe('when to ask AI on its own', () => {
  it('only for a real sentence the words missed', () => {
    expect(worthAskingAi('I want to save for a new phone', 0)).toBe(true);
    expect(worthAskingAi('I want to save for a new phone', 1)).toBe(false);
    expect(worthAskingAi('zzzz', 0)).toBe(false);
  });
  it('for any non-Latin script, which the words cannot read', () => {
    expect(worthAskingAi('බෙහෙත්', 0)).toBe(true);
  });
});
