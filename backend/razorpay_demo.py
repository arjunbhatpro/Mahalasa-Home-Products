"""Isolated Razorpay sandbox. Never touches shop orders, stock or invoices."""
import asyncio
import hashlib
import hmac
import os
import re
import uuid
from datetime import datetime, timezone

import requests
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from auth import get_admin_user
from database import db, transaction

router = APIRouter(prefix="/admin/razorpay-test", tags=["Admin Razorpay sandbox"])
API_URL = "https://api.razorpay.com/v1"

def now():
    return datetime.now(timezone.utc).isoformat()

async def require_admin(admin: dict = Depends(get_admin_user)):
    if not await db.users.get({"id": admin["id"], "role": "admin"}):
        raise HTTPException(403, "Admin access required")
    return admin

def test_credentials():
    key = os.getenv("RAZORPAY_TEST_KEY_ID", "").strip()
    secret = os.getenv("RAZORPAY_TEST_KEY_SECRET", "").strip()
    if not re.fullmatch(r"rzp_test_[A-Za-z0-9]+", key) or not secret:
        raise HTTPException(503, "Configure Razorpay TEST keys in the backend environment.")
    return key, secret

async def gateway(method, path, payload=None):
    key, secret = test_credentials()
    def call():
        try:
            return requests.request(method, API_URL + path, auth=(key, secret),
                                    json=payload, timeout=(5, 20), allow_redirects=False)
        except requests.RequestException:
            raise HTTPException(502, "Could not contact the Razorpay test API.")
    response = await asyncio.to_thread(call)
    if response.status_code == 401:
        raise HTTPException(503, "Razorpay test credentials were rejected. Check your test keys.")
    if not 200 <= response.status_code < 300:
        raise HTTPException(502, "Razorpay test API did not accept the request.")
    try:
        result = response.json()
        if not isinstance(result, dict):
            raise ValueError()
        return result
    except ValueError:
        raise HTTPException(502, "Unexpected Razorpay test API response.")

class CreateDemo(BaseModel):
    amount_paise: int = Field(ge=100, le=100000, strict=True)

class VerifyDemo(BaseModel):
    demo_id: str = Field(max_length=36)
    razorpay_order_id: str = Field(pattern=r"^order_[A-Za-z0-9]+$", max_length=80)
    razorpay_payment_id: str = Field(pattern=r"^pay_[A-Za-z0-9]+$", max_length=80)
    razorpay_signature: str = Field(pattern=r"^[0-9a-fA-F]{64}$")

def signature_valid(secret, order_id, payment_id, signature):
    expected = hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.lower())

def payment_matches(payment, row, payment_id):
    return (payment.get("id") == payment_id and payment.get("order_id") == row["gateway_order_id"]
            and payment.get("amount") == row["amount_paise"] and payment.get("currency") == "INR")

def state_for(payment):
    if payment.get("amount_refunded") == payment.get("amount") or payment.get("status") == "refunded":
        return "refunded"
    if payment.get("status") == "captured" and payment.get("captured") is True:
        return "captured"
    if payment.get("status") == "failed":
        return "failed"
    return "awaiting_capture"

@router.get("/status")
async def status(admin: dict = Depends(require_admin)):
    try:
        test_credentials()
        configured = True
    except HTTPException:
        configured = False
    return {"configured": configured, "mode": "test"}

@router.get("/orders")
async def history(admin: dict = Depends(require_admin)):
    return await db.razorpay_demo.list({"admin_id": admin["id"]}, limit=50, sort="created_at")

@router.post("/orders")
async def create_demo(data: CreateDemo, admin: dict = Depends(require_admin)):
    key, _ = test_credentials()
    demo_id = str(uuid.uuid4())
    order = await gateway("POST", "/orders", {"amount": data.amount_paise, "currency": "INR",
                                             "receipt": f"demo_{demo_id.replace('-', '')}"})
    order_id = order.get("id")
    if (not isinstance(order_id, str) or not re.fullmatch(r"order_[A-Za-z0-9]+", order_id)
            or order.get("amount") != data.amount_paise or order.get("currency") != "INR"):
        raise HTTPException(502, "Unexpected Razorpay test order response.")
    row = {"id": demo_id, "admin_id": admin["id"], "gateway_order_id": order_id,
           "amount_paise": data.amount_paise, "status": "created", "created_at": now(), "updated_at": now()}
    await db.razorpay_demo.add(row)
    return {"demo_id": demo_id, "key_id": key, "order_id": order_id,
            "amount_paise": data.amount_paise, "currency": "INR"}

async def owned_demo(demo_id, admin, lock=False):
    row = await db.razorpay_demo.get({"id": demo_id, "admin_id": admin["id"]}, lock=lock)
    if not row:
        raise HTTPException(404, "Test order not found.")
    return row

async def persist_payment(row, payment, admin):
    # Confirm the remote payment belongs to this exact server-created order.
    payment_id = payment.get("id")
    if not isinstance(payment_id, str) or not re.fullmatch(r"pay_[A-Za-z0-9]+", payment_id) or not payment_matches(payment, row, payment_id):
        raise HTTPException(400, "Test payment does not match this order.")
    new_status = state_for(payment)
    async with transaction():
        current = await owned_demo(row["id"], admin, lock=True)
        if current.get("gateway_payment_id") not in (None, payment_id):
            raise HTTPException(409, "A different payment is already linked to this test order.")
        if current["status"] in ("refunded", "refund_requested", "refund_check_required") and new_status != "refunded":
            return current
        if current["status"] == "captured" and new_status not in ("captured", "refunded"):
            return current
        await db.razorpay_demo.change({"id": row["id"]}, values={
            "gateway_payment_id": payment_id, "status": new_status, "updated_at": now()
        })
        return await owned_demo(row["id"], admin)

@router.post("/verify")
async def verify_demo(data: VerifyDemo, admin: dict = Depends(require_admin)):
    _, secret = test_credentials()
    row = await owned_demo(data.demo_id, admin)
    if data.razorpay_order_id != row["gateway_order_id"]:
        raise HTTPException(400, "Test order mismatch.")
    if not signature_valid(secret, row["gateway_order_id"], data.razorpay_payment_id, data.razorpay_signature):
        raise HTTPException(400, "Invalid test payment signature.")
    payment = await gateway("GET", f"/payments/{data.razorpay_payment_id}")
    if payment.get("id") != data.razorpay_payment_id:
        raise HTTPException(400, "Test payment mismatch.")
    return await persist_payment(row, payment, admin)

@router.post("/orders/{demo_id}/refresh")
async def refresh_demo(demo_id: str, admin: dict = Depends(require_admin)):
    row = await owned_demo(demo_id, admin)
    payment_id = row.get("gateway_payment_id")
    if payment_id:
        return await persist_payment(row, await gateway("GET", f"/payments/{payment_id}"), admin)
    payments = await gateway("GET", f"/orders/{row['gateway_order_id']}/payments")
    # Recover a captured/authorized payment even if the browser callback was lost.
    for payment in payments.get("items", []):
        pid = payment.get("id")
        if payment_matches(payment, row, pid) and payment.get("status") in ("captured", "authorized", "refunded"):
            return await persist_payment(row, payment, admin)
    return row

@router.post("/orders/{demo_id}/refund")
async def refund_demo(demo_id: str, admin: dict = Depends(require_admin)):
    test_credentials()
    async with transaction():
        row = await owned_demo(demo_id, admin, lock=True)
        if row["status"] != "captured" or not row.get("gateway_payment_id"):
            raise HTTPException(409, "Only a captured test payment can be refunded.")
        # Reserve the refund operation before contacting Razorpay: prevent duplicate requests.
        await db.razorpay_demo.change({"id": demo_id}, values={"status": "refund_check_required", "updated_at": now()})
    payment = await gateway("GET", f"/payments/{row['gateway_payment_id']}")
    if not payment_matches(payment, row, row["gateway_payment_id"]):
        raise HTTPException(409, "Test payment mismatch. Check the Razorpay dashboard.")
    if payment.get("amount_refunded") == row["amount_paise"]:
        refund_status, refund_id = "refunded", row.get("gateway_refund_id")
    elif payment.get("status") != "captured" or payment.get("amount_refunded", 0) != 0:
        raise HTTPException(409, "Check the test payment in the Razorpay dashboard before retrying.")
    else:
        # If the response is lost, leave refund_check_required instead of retrying blindly.
        result = await gateway("POST", f"/payments/{row['gateway_payment_id']}/refund",
                               {"amount": row["amount_paise"], "speed": "normal"})
        refund_id = result.get("id")
        if (not isinstance(refund_id, str) or not re.fullmatch(r"rfnd_[A-Za-z0-9]+", refund_id)
                or result.get("payment_id") != row["gateway_payment_id"] or result.get("amount") != row["amount_paise"]):
            raise HTTPException(502, "Unexpected refund result. Check the Razorpay test dashboard.")
        refund_status = "refunded" if result.get("status") == "processed" else "refund_requested"
    await db.razorpay_demo.change({"id": demo_id}, values={
        "gateway_refund_id": refund_id, "status": refund_status, "updated_at": now()
    })
    return await owned_demo(demo_id, admin)
