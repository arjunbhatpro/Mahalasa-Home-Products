"""Direct merchant UPI instructions and human reconciliation, not a gateway."""
import base64
import io
import os
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from auth import get_current_user, get_admin_user
from database import db, transaction

router = APIRouter(tags=["Direct UPI"])
PREFIX = "manual_upi:"

def merchant_upi():
    upi = os.getenv("MERCHANT_UPI_ID", "").strip()
    return upi if re.fullmatch(r"[A-Za-z0-9._-]{1,100}@[A-Za-z0-9._-]{1,40}", upi) else None

def now():
    return datetime.now(timezone.utc).isoformat()

async def pending_order(order_id, user, lock=False):
    order = await db.orders.get({"id": order_id, "user_id": user["id"]}, lock=lock)
    if not order:
        raise HTTPException(404, "Order not found.")
    if order["payment_type"] != "upi" or order["payment_status"] != "pending" or order["order_status"] not in ("pending", "confirmed", "shipped", "delivered"):
        raise HTTPException(409, "This order is not awaiting a direct UPI payment.")
    return order

@router.get("/payments/manual/settings")
async def settings(user: dict = Depends(get_current_user)):
    return {"enabled": merchant_upi() is not None}

@router.get("/payments/manual/{order_id}")
async def instructions(order_id: str, user: dict = Depends(get_current_user)):
    upi = merchant_upi()
    if not upi:
        raise HTTPException(503, "Direct UPI is not configured. Contact the store.")
    order = await pending_order(order_id, user)
    previous = await db.payments.get({"order_id": order_id, "status": "manual_submitted"})
    amount = Decimal(str(order["total_amount"])).quantize(Decimal("0.01"))
    if not amount.is_finite() or amount <= 0:
        raise HTTPException(409, "Invalid order amount.")
    name = os.getenv("MERCHANT_UPI_NAME", "Mahalasa Home Products")
    uri = "upi://pay?" + urlencode({"pa": upi, "pn": name, "am": str(amount), "cu": "INR", "tn": "Mahalasa " + order_id[:8]})
    # Generate locally: no third-party QR endpoint receives the order/payment data.
    import qrcode
    image = qrcode.make(uri)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return {"upi_id": upi, "merchant_name": name, "amount": str(amount), "upi_uri": uri,
            "qr_data": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(),
            "reference": previous["transaction_id"][len(PREFIX):] if previous else None}

class Reference(BaseModel):
    reference: str = Field(min_length=6, max_length=32, pattern=r"^[A-Za-z0-9]+$")

@router.post("/payments/manual/{order_id}/reference")
async def submit_reference(order_id: str, data: Reference, user: dict = Depends(get_current_user)):
    ref = PREFIX + data.reference.upper()
    try:
        async with transaction():
            order = await pending_order(order_id, user, lock=True)
            existing = await db.payments.get({"transaction_id": ref})
            if existing and existing["order_id"] != order_id:
                raise HTTPException(409, "That reference is already submitted for another order.")
            current = await db.payments.get({"order_id": order_id, "status": "manual_submitted"})
            if current:
                await db.payments.change({"id": current["id"]}, values={"transaction_id": ref, "updated_at": now()})
            else:
                await db.payments.add({"id": str(uuid.uuid4()), "order_id": order_id,
                    "transaction_id": ref, "amount": order["total_amount"], "status": "manual_submitted",
                    "created_at": now(), "updated_at": now()})
    except IntegrityError:
        raise HTTPException(409, "That payment reference is already in use.")
    # A customer-supplied reference is never evidence of a successful payment.
    return {"message": "Reference submitted. The admin will check the bank transaction.", "payment_status": "pending"}

@router.get("/admin/manual-upi/references")
async def references(admin: dict = Depends(get_admin_user)):
    rows = await db.payments.list({"status": "manual_submitted"}, limit=1000, sort="updated_at")
    return [{"order_id": row["order_id"], "reference": row["transaction_id"][len(PREFIX):]}
            for row in rows if row["transaction_id"].startswith(PREFIX)]
