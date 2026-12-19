"""Courier policy shared by checkout, order creation, and order edits.

All quantities and prices are taken from server-side product/order details.
No schema change is required; the order already stores its courier charge.
"""
import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from fastapi import HTTPException

KG_RATE = Decimal('60')
LITRE_RATE = Decimal('60')
PIECE_BLOCK = Decimal('25')
PIECE_BLOCK_RATE = Decimal('25')
MIN_WEIGHT_KG = Decimal('1')
MIN_PIECES = Decimal('25')


def number(value, label):
    try:
        result = Decimal(str(value))
        if not result.is_finite():
            raise ValueError
        return result
    except (InvalidOperation, ValueError, TypeError):
        raise HTTPException(400, f'Invalid {label}')


def money(value):
    return value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)


def normalized_unit(product):
    unit = str(product.get('unit') or '').strip().lower()
    # Existing catalog stores actual piece quantities with unit labels such as "50 Pieces".
    if product.get('piece_options') or re.fullmatch(r'(?:\d+\s*)?(?:piece[s]?|pc[s]?|no[s]?\.?|number[s]?)', unit):
        return 'pieces'
    if unit in ('kg', 'kgs', 'kilogram', 'kilograms'):
        return 'kg'
    if unit in ('l', 'litre', 'litres', 'liter', 'liters'):
        return 'litre'
    if unit in ('combo', 'combos') or product.get('combo_options'):
        return 'combo'
    return unit


def priced_item(product, quantity, price=None):
    qty = number(quantity, 'quantity')
    if qty <= 0:
        raise HTTPException(400, 'Quantity must be positive')
    unit = normalized_unit(product)
    if unit in ('pieces', 'combo') and qty != qty.to_integral_value():
        raise HTTPException(400, f"{product['name']}: enter a whole number of {unit}")
    # Canonical nos products store one-piece rates, with quantities in 25-piece blocks.
    per_piece = unit == 'pieces' and str(product.get('unit') or '').strip().lower() == 'nos'
    if per_piece and qty % PIECE_BLOCK != 0:
        raise HTTPException(400, f"{product['name']}: select multiples of 25 pieces")
    # Preserve the existing catalog's fixed piece packs and their tier prices.
    if price is None:
        price = number(product['price'], 'price')
        options = product.get('piece_options') or []
        if options and not per_piece:
            base = options[0]
            pack_size = number(base['pieces'], 'piece pack size')
            if pack_size <= 0 or qty % pack_size != 0:
                raise HTTPException(400, f"{product['name']}: select a valid piece pack (multiples of {pack_size:g})")
            option = next((o for o in options if number(o['pieces'], 'piece pack size') == qty), base)
            price = number(option['price'], 'price') / number(option['pieces'], 'piece pack size')
    else:
        price = number(price, 'price')
    if price < 0:
        raise HTTPException(400, 'Price must not be negative')
    return dict(product_id=product['id'], product_name=product['name'], quantity=float(qty), price=float(price), unit=unit or 'unit')


def order_totals(state, items):
    if not isinstance(state, str) or not state.strip():
        raise HTTPException(400, 'Please select a delivery state')
    if not items:
        raise HTTPException(400, 'Order must contain at least one product')
    subtotal = Decimal('0')
    kg = Decimal('0')
    pieces = Decimal('0')
    other_charge = Decimal('0')
    outside = state.strip().casefold() != 'karnataka'
    for item in items:
        quantity = number(item['quantity'], 'quantity')
        price = number(item['price'], 'price')
        if quantity <= 0 or price < 0:
            raise HTTPException(400, 'Invalid order quantity or price')
        subtotal += quantity * price
        unit = normalized_unit(item)
        if unit == 'kg':
            kg += quantity
        elif unit == 'pieces':
            if quantity != quantity.to_integral_value():
                raise HTTPException(400, 'Piece quantities must be whole numbers')
            pieces += quantity
        elif unit == 'litre':
            if outside:
                other_charge += quantity * LITRE_RATE
        elif outside:
            # Keep the previously used rates for units the new rule does not cover.
            if 'Papad' in item.get('product_name', ''):
                other_charge += Decimal('20' if quantity <= 50 else '30' if quantity <= 100 else '40')
            else:
                other_charge += quantity * Decimal('50')
    subtotal = money(subtotal)
    # Minimums apply to all deliveries, across products of the same type.
    if 0 < kg < MIN_WEIGHT_KG:
        raise HTTPException(400, f'Kilogram products must total at least {MIN_WEIGHT_KG:g} kg. Your cart has {kg:g} kg.')
    if 0 < pieces < MIN_PIECES or pieces % PIECE_BLOCK != 0:
        raise HTTPException(400, f'Piece products must total at least {MIN_PIECES:g} pieces and be a multiple of {PIECE_BLOCK:g}. Your cart has {pieces:g} pieces.')
    if outside:
        piece_charge = pieces / PIECE_BLOCK * PIECE_BLOCK_RATE
        weight_charge = kg * KG_RATE
        courier = money(weight_charge + piece_charge + other_charge)
    else:
        weight_charge = piece_charge = other_charge = Decimal('0')
        courier = Decimal('30') if subtotal < 350 else Decimal('0')
    return {
        'courier_charge': float(courier),
        'subtotal': float(subtotal),
        'total': float(money(subtotal + courier)),
        'minimum_kg': float(MIN_WEIGHT_KG),
        'minimum_pieces': int(MIN_PIECES),
        'total_kg': float(kg),
        'total_pieces': int(pieces),
        'weight_courier': float(money(weight_charge)),
        'piece_courier': float(piece_charge),
        'other_courier': float(money(other_charge)),
    }
