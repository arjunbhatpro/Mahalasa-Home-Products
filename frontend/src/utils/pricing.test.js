import { itemTotal, quantityUnit, quantityStep, isLegacyPack } from './pricing';

test('charges kilograms by weight', () => {
  expect(itemTotal({ quantity: 0.5, product: { unit: 'kg', price: 320 } })).toBe(160);
});
test('charges a canonical nos product per piece', () => {
  const product = { unit: 'nos', price: 3.25, piece_options: [{ pieces: 25, price: 81.25 }] };
  expect(itemTotal({ quantity: 50, product })).toBe(162.5);
  expect(quantityStep(product)).toBe(25);
  expect(quantityUnit(product)).toBe('nos');
  expect(isLegacyPack(product)).toBe(false);
});
test('keeps legacy pack-specific discounts', () => {
  const product = { unit: '20 Pieces', price: 100, piece_options: [{ pieces: 20, price: 100 }, { pieces: 40, price: 190 }] };
  expect(itemTotal({ quantity: 40, product })).toBe(190);
  expect(quantityUnit(product)).toBe('nos');
  expect(isLegacyPack(product)).toBe(true);
});
