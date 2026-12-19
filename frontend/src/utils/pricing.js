// Canonical nos products store the actual price of one piece.
export const isPerPiece = (product) => String(product?.unit || '').trim().toLowerCase() === 'nos';
export const isLegacyPack = (product) => !isPerPiece(product) && (!!product?.piece_options?.length || /^(?:\d+\s*)?(?:pieces?|pcs?|nos?\.?|numbers?)$/i.test(String(product?.unit || '').trim()));
export const quantityUnit = (product) => isPerPiece(product) || isLegacyPack(product) ? 'nos' : product?.unit || 'unit';
export const quantityStep = (product) => isPerPiece(product) ? 25 : product?.weight_options?.[0] || product?.piece_options?.[0]?.pieces || product?.combo_options?.[0] || 1;

export const itemTotal = (item) => {
  const product = item.product;
  if (!product) return 0;
  const options = product.piece_options;
  if (options?.length && !isPerPiece(product)) {
    const option = options.find(o => o.pieces === item.quantity) || options[0];
    return option.price / option.pieces * item.quantity;
  }
  return product.price * item.quantity;
};
