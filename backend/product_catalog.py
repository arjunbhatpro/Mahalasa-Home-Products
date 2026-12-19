"""Normalize admin product settings while retaining the legacy pack-price catalog."""
from decimal import Decimal
from fastapi import HTTPException
from courier import normalized_unit, number, money

DEFAULT_WEIGHTS = [0.25, 0.5, 1]
DEFAULT_PIECES = [25, 50, 75, 100]
UNITS = {'kg', 'nos', 'litre', 'combo'}


def quantity_options(values, label, *, integer=False, block=None):
    if not isinstance(values, list) or not values or len(values) > 30:
        raise HTTPException(400, f'Provide 1 to 30 {label} options.')
    parsed = [number(v, label) for v in values]
    if len(set(parsed)) != len(parsed) or any(v <= 0 or v > 1000000 for v in parsed):
        raise HTTPException(400, f'{label.capitalize()} options must be unique positive quantities.')
    if integer and any(v != v.to_integral_value() for v in parsed):
        raise HTTPException(400, f'{label.capitalize()} options must be whole numbers.')
    if block and any(v % block != 0 for v in parsed):
        raise HTTPException(400, f'{label.capitalize()} options must be multiples of {block}.')
    return [int(v) if integer else float(v) for v in sorted(parsed)]


def is_legacy_pack(product):
    return normalized_unit(product) == 'pieces' and str(product.get('unit') or '').strip().lower() != 'nos'


def prepare_product_update(values, existing=None):
    """Return only database columns; calculate pack totals server-side for per-nos products."""
    data = dict(values)
    piece_quantities = data.pop('piece_quantities', None)
    old = existing or {}
    selected = data.get('unit')
    if selected is None and existing is not None:
        # Old clients may edit unrelated fields without specifying a unit.
        # Do not turn a legacy pack price into a per-piece price.
        effective = str(old.get('unit') or 'kg').strip().lower()
        if is_legacy_pack(old):
            if piece_quantities is not None or ('price' in data and number(data['price'], 'price') != number(old['price'], 'price')):
                raise HTTPException(400, 'Select Numbers (nos) to change legacy pack pricing.')
            data.pop('weight_options', None)
            data.pop('combo_options', None)
            if 'stock' in data and number(data['stock'], 'stock') % 1:
                raise HTTPException(400, 'Piece stock must be a whole number.')
            return data
        if effective in UNITS:
            selected = effective
        else:
            selected = normalized_unit(old)
            if selected == 'pieces':
                selected = 'nos'
    selected = selected or 'kg'
    if selected not in UNITS:
        raise HTTPException(400, 'Select kilograms, numbers, litres or combo packs.')
    previous = normalized_unit(old)
    current = 'pieces' if selected == 'nos' else selected
    same = existing is not None and previous == current
    if 'stock' in data or not same:
        stock = number(data.get('stock', old.get('stock', 0)), 'stock')
        if stock < 0 or (current in ('pieces', 'combo') and stock % 1):
            raise HTTPException(400, 'Stock must be non-negative and a whole number for pieces or combos.')
    if existing is not None and not same and ('price' not in data or 'stock' not in data):
        raise HTTPException(400, 'Enter a new rate and stock when changing the product unit.')
    if is_legacy_pack(old) and selected == 'nos' and 'price' not in data:
        raise HTTPException(400, 'Enter a rate per piece to convert this legacy pack.')
    rate = number(data.get('price', old.get('price', 0)), 'rate')
    if rate < 0:
        raise HTTPException(400, 'Rate must be non-negative.')
    data['unit'] = selected
    if selected == 'nos':
        if rate != money(rate):
            raise HTTPException(400, 'Enter the rate per piece with at most two decimal places.')
        previous_options = [o['pieces'] for o in old.get('piece_options') or []] if same and not is_legacy_pack(old) else None
        quantities = quantity_options(piece_quantities if piece_quantities is not None else previous_options or DEFAULT_PIECES,
                                      'piece', integer=True, block=25)
        data['piece_options'] = [{'pieces': q, 'price': float(money(rate * Decimal(q)))} for q in quantities]
        data['weight_options'] = None
        data['combo_options'] = None
    elif selected in ('kg', 'litre'):
        defaults = DEFAULT_WEIGHTS if selected == 'kg' else [1]
        options = data.get('weight_options')
        data['weight_options'] = quantity_options(options if options is not None else (old.get('weight_options') if same else None) or defaults, selected)
        data['piece_options'] = None
        data['combo_options'] = None
    else:
        options = data.get('combo_options')
        data['combo_options'] = quantity_options(options if options is not None else (old.get('combo_options') if same else None) or [1], 'combo', integer=True)
        data['piece_options'] = None
        data['weight_options'] = None
    return data
