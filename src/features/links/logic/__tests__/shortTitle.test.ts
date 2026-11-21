import { describe, expect, it } from 'vitest';
import { shortTitle, wordCount } from '../shortTitle';

describe('shortTitle', () => {
  it('keeps a short title as it is', () => {
    expect(shortTitle('Ella rock hike')).toBe('Ella rock hike');
  });
  it('cuts a caption to its first idea, four words at most', () => {
    expect(shortTitle('Best kottu in Colombo!! 🔥 You have to try this place #food #srilanka')).toBe(
      'Best kottu in Colombo',
    );
  });
  it('drops site furniture after a separator', () => {
    expect(shortTitle('Chicken kottu roti recipe | BBC Good Food')).toBe('Chicken kottu roti recipe');
    expect(shortTitle('How to fix a leaking tap - YouTube')).toBe('Fix a leaking tap');
  });
  it('does not end on a dangling small word', () => {
    expect(shortTitle('Places to visit in Kandy this year')).toBe('Places to visit');
  });
  it('strips emoji, hashtags and links', () => {
    expect(shortTitle('🌴🌴 #travel Mirissa beach https://x.co/a')).toBe('Mirissa beach');
  });
  it('drops opening filler', () => {
    expect(shortTitle('POV: you found the cutest cafe in Galle')).toBe('You found cutest cafe');
  });
  it('never returns empty for real input', () => {
    expect(shortTitle('🔥🔥🔥')).not.toBe('');
    expect(shortTitle('')).toBe('');
    expect(wordCount(shortTitle('one two three four five six'))).toBe(4);
  });
  it('tops a too-short first clause up to three words', () => {
    expect(shortTitle('Wow. Sunrise at Little Adams Peak was unreal')).toBe('Sunrise at Little Adams');
    expect(shortTitle('Day 1! Ella to Kandy by train')).toBe('Day 1 Ella');
    expect(shortTitle('Kandy. Hidden waterfall trail, worth it')).toBe('Kandy Hidden waterfall trail');
  });
  it('unwraps platform captions and drops mentions', () => {
    expect(shortTitle('Foodie Lanka on Instagram: "Best hoppers in Pettah 🔥 @friend"')).toBe('Best hoppers in Pettah');
    expect(shortTitle('TikTok · Hidden beach near Mirissa')).toBe('Hidden beach near Mirissa');
  });
  it('turns "how to" into the verb', () => {
    expect(shortTitle('How to make chicken curry')).toBe('Make chicken curry');
  });
});
