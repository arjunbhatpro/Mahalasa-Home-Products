export const itemTotal = (item) => {
  const product = item.product;
  if (!product) return 0;
  const options = product.piece_options;
  if (options?.length) {
    const option = options.find(o => o.pieces === item.quantity) || options[0];
    return option.price / option.pieces * item.quantity;
  }
  return product.price * item.quantity;
};
