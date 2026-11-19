import { describe, expect, it } from 'vitest';
import { generateLinkTags, hashtags, linkTopicsOfWord, placesIn, topLinkTags } from '../linkTags';
import { searchLinks, type LinkLike } from '../linkList';

describe('link tags', () => {
  it('reads hashtags from a caption', () => {
    expect(hashtags('Best kottu in town #ColomboEats #sri_lanka_food and #fyp #1')).toEqual([
      'colomboeats',
      'srilankafood',
      'fyp',
    ]);
    expect(hashtags('email me a#b')).toEqual([]);
  });

  it('finds places, multi-word ones hyphenated', () => {
    expect(placesIn('Sunrise at Horton Plains, then Nuwara Eliya')).toEqual(['nuwara-eliya', 'horton-plains']);
    expect(placesIn('nothing here')).toEqual([]);
  });

  it('tags a food reel by topic, place and hashtag', () => {
    const tags = generateLinkTags({
      title: 'Hidden kottu spot in Kandy',
      description: 'Cheese kottu that slaps #kandyfood #fyp #viral',
      url: 'https://www.instagram.com/reel/abc/',
    });
    expect(tags.slice(0, 2)).toEqual(['food', 'kandy']);
    expect(tags).toContain('kandyfood');
    expect(tags).not.toContain('fyp');
    expect(tags).not.toContain('viral');
  });

  it('adds the collection kind and a Maps place', () => {
    const tags = generateLinkTags({
      title: 'Nine Arches Bridge',
      url: 'https://www.google.com/maps/place/Nine+Arches+Bridge/@6.87,81.06',
      boardKind: 'trip',
      boardName: 'Ella trip',
    });
    expect(tags).toEqual(expect.arrayContaining(['travel', 'place', 'ella']));
  });

  it('maps a search word to the topic it implies', () => {
    expect(linkTopicsOfWord('restaurants')).toEqual(['food']);
    expect(linkTopicsOfWord('waterfall')).toEqual(['nature']);
  });

  it('counts the most used tags', () => {
    const links = [{ tags: 'food kandy' }, { tags: 'food ella' }, { tags: null }];
    expect(topLinkTags(links, 2)).toEqual(['food', 'ella']);
    expect(topLinkTags(links, 5, 2)).toEqual(['food']);
  });
});

describe('searching links by tag', () => {
  const link = (over: Partial<LinkLike>): LinkLike => ({
    id: 'x',
    boardId: null,
    url: 'https://example.com',
    title: 'Untitled',
    description: null,
    note: null,
    author: null,
    siteName: null,
    platform: 'web',
    done: false,
    pinned: false,
    priceMinor: null,
    tags: null,
    createdAt: new Date(0),
    ...over,
  });

  const links = [
    link({ id: 'kottu', title: 'Cheese kottu spot', tags: 'food kandy' }),
    link({ id: 'falls', title: 'Ravana falls', tags: 'nature ella', boardId: 'b1' }),
    link({ id: 'shoes', title: 'Running shoes', tags: 'fashion' }),
  ];

  it('finds a link by a word that implies its tag', () => {
    expect(searchLinks(links, 'restaurant').map((l) => l.id)).toEqual(['kottu']);
    expect(searchLinks(links, 'waterfall').map((l) => l.id)).toEqual(['falls']);
  });

  it('a #tag matches tags only', () => {
    expect(searchLinks(links, '#kandy').map((l) => l.id)).toEqual(['kottu']);
    expect(searchLinks(links, '#cheese')).toEqual([]);
  });

  it('matches the collection name', () => {
    const found = searchLinks(links, 'weekend', { boardName: (id) => (id === 'b1' ? 'Weekend ideas' : null) });
    expect(found.map((l) => l.id)).toEqual(['falls']);
  });
});
