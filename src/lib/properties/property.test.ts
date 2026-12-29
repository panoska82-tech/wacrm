import { describe, expect, it } from 'vitest';
import {
  parseAmount,
  propertySearchFilter,
  toFormValues,
  toPayload,
} from './property';

describe('parseAmount', () => {
  it.each([
    ['450000', 450000],
    ['450.000 €', 450000],
    ['€450,000', 450000],
    ['4.013', 4013],
    ['130.76', 130.76],
    ['130,76', 130.76],
    ['4,146.63', 4146.63],
    ['4.146,63', 4146.63],
    ['1.250.000', 1250000],
    ['0', 0],
  ])('reads %s', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });

  it.each(['', 'abc', '-5', '1.2.3', '12,34,56', '1e9', '100+'])('rejects %j', (raw) => {
    expect(parseAmount(raw)).toBeNull();
  });
});

describe('propertySearchFilter', () => {
  it('searches title, area and reference', () => {
    expect(propertySearchFilter('Βέργα')).toBe(
      'title.ilike.*Βέργα*,area.ilike.*Βέργα*,reference_code.ilike.*Βέργα*',
    );
  });

  it('cannot break out of the or() filter', () => {
    expect(propertySearchFilter('a,id.neq.(1)*')).toBe(
      'title.ilike.*aid.neq.1*,area.ilike.*aid.neq.1*,reference_code.ilike.*aid.neq.1*',
    );
    expect(propertySearchFilter('(),*')).toBeNull();
  });
});

describe('toPayload', () => {
  const blank = toFormValues(null, 'EUR');

  it('stores blanks as null, so an empty price means on request', () => {
    const result = toPayload({ ...blank, title: '  Maisonette 103/203 ' });
    expect(result).toMatchObject({
      payload: {
        title: 'Maisonette 103/203',
        price: null,
        size_sqm: null,
        condition: null,
        area: null,
        currency: 'EUR',
        status: 'available',
      },
    });
  });

  it('names the first invalid field', () => {
    expect(toPayload(blank)).toEqual({ invalid: 'title' });
    expect(toPayload({ ...blank, title: 'x', price: 'call me' })).toEqual({ invalid: 'price' });
    expect(toPayload({ ...blank, title: 'x', size_sqm: '0' })).toEqual({ invalid: 'size_sqm' });
    expect(toPayload({ ...blank, title: 'x', bedrooms: '2.5' })).toEqual({ invalid: 'bedrooms' });
    expect(toPayload({ ...blank, title: 'x', year_built: '82' })).toEqual({ invalid: 'year_built' });
  });
});
