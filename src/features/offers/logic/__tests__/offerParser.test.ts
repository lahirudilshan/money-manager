import { describe, expect, it } from 'vitest';
import { daysLeft, endsLabel, readOffer } from '~/features/offers/logic/offerParser';

const today = new Date(2026, 11, 8); // 8 Dec 2026

describe('readOffer', () => {
  it('reads a card offer at a supermarket', () => {
    const offer = readOffer(
      'Enjoy 20% off at Keells Super with your HNB Credit Card on Saturdays. Valid till 31st Dec 2026. T&C apply. To opt out SMS STOP to 1234',
      today,
    );
    expect(offer).toMatchObject({ merchant: 'Keells Super', discount: '20% off', validUntil: '2026-12-31', bankId: 'hnb' });
    expect(offer!.headline).toMatch(/^Enjoy 20% off at Keells Super/);
    expect(offer!.headline).not.toMatch(/opt out/);
  });

  it('reads a date range with one month', () => {
    expect(readOffer('Up to 30% savings on Daraz from 10th - 15th Dec for Sampath cards!', today)).toMatchObject({
      discount: 'Up to 30% off',
      validFrom: '2026-12-10',
      validUntil: '2026-12-15',
      bankId: 'sampath',
    });
  });

  it('rolls a yearless January date into next year', () => {
    expect(readOffer('Rs. 1,000 off on Pizza Hut orders until 5 Jan. Use code PIZZA1000', today)).toMatchObject({
      discount: 'Rs. 1,000 off',
      validUntil: '2027-01-05',
      code: 'PIZZA1000',
      merchant: 'Pizza Hut',
    });
  });

  it('does not take Cargills Food City for Cargills Bank', () => {
    expect(readOffer('15% off at Cargills Food City this weekend, until 14/12/2026', today)?.bankId).toBeNull();
  });

  it('ignores messages that promise nothing', () => {
    expect(readOffer('Your e-statement for November is ready. Visit our website.', today)).toBeNull();
    expect(readOffer('Happy holidays from all of us at HNB', today)).toBeNull();
  });
});

describe('ends', () => {
  it('counts down', () => {
    expect(daysLeft('2026-12-09', today)).toBe(1);
    expect(endsLabel('2026-12-08', today)).toBe('Ends today');
    expect(endsLabel('2026-12-09', today)).toBe('Ends tomorrow');
    expect(endsLabel('2026-12-12', today)).toBe('4 days left');
    expect(endsLabel('2026-12-01', today)).toBe('Ended');
  });
});
