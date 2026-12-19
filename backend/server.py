from fastapi import FastAPI, APIRouter, Depends, HTTPException, status, Response
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware

import os
import logging
from pathlib import Path
from datetime import datetime, timezone, timedelta
import uuid
from typing import List, Optional
from pydantic import BaseModel
import io

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

from models import *
from auth import *
from integrations import twilio_service, sendgrid_service
from invoice_generator import generate_invoice_pdf


# MySQL connection
from database import db, initialize, close, transaction
from razorpay_demo import router as razorpay_demo_router
from manual_upi import router as manual_upi_router, merchant_upi
from courier import order_totals, priced_item, normalized_unit
from product_catalog import prepare_product_update
from sqlalchemy import select
from database import cart_items, order_items, orders
from product_images import is_embedded_image, persist_product_images

# Create the main app
app = FastAPI(title="ShopHub E-Commerce API", version="1.0.0")

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# ==================== AUTHENTICATION ROUTES ====================

@api_router.post("/auth/register", response_model=dict)
async def register(user_data: UserCreate):
    """Register a new customer"""
    # Validate that at least email or phone is provided
    if not user_data.email and not user_data.phone:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either email or phone is required"
        )
    
    # Check if user already exists
    query = {}
    if user_data.email:
        query["email"] = user_data.email
    if user_data.phone:
        if query:
            query = {"$or": [{"email": user_data.email}, {"phone": user_data.phone}]}
        else:
            query["phone"] = user_data.phone
    
    existing_user = await db.users.get(query)
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User already exists"
        )
    
    # Create user
    user_dict = {
        "id": str(uuid.uuid4()),
        "email": user_data.email,
        "phone": user_data.phone,
        "name": user_data.name,
        "role": "customer",
        "password": get_password_hash(user_data.password),
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.users.add(user_dict)
    
    # Create access token
    access_token = create_access_token(
        data={"sub": user_dict["id"], "role": user_dict["role"]}
    )
    
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user_dict["id"],
            "name": user_dict["name"],
            "email": user_dict["email"],
            "phone": user_dict["phone"],
            "role": user_dict["role"]
        }
    }

@api_router.post("/auth/login", response_model=dict)
async def login(credentials: UserLogin):
    """Login with email or phone"""
    # Find user by email or phone
    query = {"$or": [
        {"email": credentials.identifier},
        {"phone": credentials.identifier}
    ]}
    
    user = await db.users.get(query)
    if not user or not verify_password(credentials.password, user["password"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect credentials"
        )
    
    # Create access token
    access_token = create_access_token(
        data={"sub": user["id"], "role": user["role"]}
    )
    
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user.get("email"),
            "phone": user.get("phone"),
            "role": user["role"]
        }
    }

@api_router.post("/auth/admin-login", response_model=dict)
async def admin_login(credentials: UserLogin):
    """Fixed admin login"""
    admin_email = os.getenv("ADMIN_EMAIL")
    admin_password = os.getenv("ADMIN_PASSWORD")
    
    if not admin_email or not admin_password:
        raise HTTPException(503, "Admin credentials are not configured")
    if credentials.identifier != admin_email or credentials.password != admin_password:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid admin credentials"
        )
    
    # Check if admin user exists in DB, if not create
    admin = await db.users.get({"email": admin_email, "role": "admin"})
    if not admin:
        if await db.users.get({"email": admin_email}):
            raise HTTPException(409, "Admin email already belongs to another account")
        admin = {
            "id": str(uuid.uuid4()),
            "email": admin_email,
            "name": "Admin",
            "role": "admin",
            "password": get_password_hash(admin_password),
            "created_at": datetime.now(timezone.utc).isoformat()
        }
        await db.users.add(admin)
    
    # Create access token
    access_token = create_access_token(
        data={"sub": admin["id"], "role": "admin"}
    )
    
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": admin["id"],
            "name": admin["name"],
            "email": admin["email"],
            "role": "admin"
        }
    }

@api_router.post("/auth/forgot-password")
async def forgot_password(request: ForgotPasswordRequest):
    """Request password reset OTP"""
    identifier = request.identifier
    
    # Check if it's email or phone
    is_email = "@" in identifier
    
    query = {"email": identifier} if is_email else {"phone": identifier}
    user = await db.users.get(query)
    
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )
    
    # Send OTP
    if is_email:
        await sendgrid_service.send_reset_email(identifier, "reset_token")
    else:
        await twilio_service.send_otp(identifier)
    
    return {"message": "OTP sent successfully", "type": "email" if is_email else "phone"}

@api_router.post("/auth/reset-password")
async def reset_password(request: ResetPasswordRequest):
    """Reset password with OTP"""
    identifier = request.identifier
    is_email = "@" in identifier
    
    # Verify OTP
    if is_email:
        verified = await sendgrid_service.verify_otp(identifier, request.otp)
    else:
        verified = await twilio_service.verify_otp(identifier, request.otp)
    
    if not verified:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired OTP"
        )
    
    # Update password
    query = {"email": identifier} if is_email else {"phone": identifier}
    result = await db.users.change(
        query,
        values={"password": get_password_hash(request.new_password)}
    )
    
    if result.matched_count == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )
    
    return {"message": "Password reset successful"}

@api_router.get("/auth/me", response_model=UserResponse)
async def get_current_user_info(current_user: dict = Depends(get_current_user)):
    """Get current user information"""
    user = await db.users.get({"id": current_user["id"]}, {"password": 0})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user

# ==================== PRODUCT ROUTES ====================

@api_router.get("/products", response_model=List[ProductResponse])
async def get_products(skip: int = 0, limit: int = 100):
    """Get all products"""
    products = await db.products.list({}, offset=skip, limit=limit)
    return products

@api_router.get("/products/{product_id}", response_model=ProductResponse)
async def get_product(product_id: str):
    """Get single product"""
    product = await db.products.get({"id": product_id})
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product

@api_router.post("/products", response_model=ProductResponse)
async def create_product(product: ProductCreate, admin: dict = Depends(get_admin_user)):
    """Create new product (admin only)"""
    product_dict = prepare_product_update(product.model_dump())
    product_dict["images"] = await persist_product_images(product_dict.get("images", []))
    product_dict["id"] = str(uuid.uuid4())
    product_dict["created_at"] = datetime.now(timezone.utc).isoformat()
    product_dict["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    await db.products.add(product_dict)
    return product_dict

@api_router.put("/products/{product_id}", response_model=ProductResponse)
async def update_product(product_id: str, product_update: ProductUpdate, admin: dict = Depends(get_admin_user)):
    """Update product (admin only)"""
    partial = product_update.model_dump(exclude_none=True, exclude_unset=True)
    initial = await db.products.get({"id": product_id})
    if not initial:
        raise HTTPException(404, "Product not found")
    prepare_product_update(partial, initial)
    if "images" in partial:
        partial["images"] = await persist_product_images(partial["images"])
    async with transaction() as conn:
        current = await db.products.get({"id": product_id}, lock=True)
        if not current:
            raise HTTPException(404, "Product not found")
        update_data = prepare_product_update(partial, current)
        new_unit = normalized_unit({**current, **update_data})
        if normalized_unit(current) != new_unit:
            # Prevent reinterpreting an existing kg order/cart as a piece order or vice versa.
            active_order = await conn.execute(select(order_items.c.id).join(orders, orders.c.id == order_items.c.order_id).where(
                order_items.c.product_id == product_id,
                orders.c.order_status.in_(["pending", "confirmed", "payment_verified", "shipped"])
            ).limit(1))
            active_cart = await conn.execute(select(cart_items.c.id).where(cart_items.c.product_id == product_id).limit(1))
            if active_order.first() or active_cart.first():
                raise HTTPException(409, "This product is in a cart or active order. Create a new product with the new unit, or wait until those carts and orders are cleared.")
        update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
        await db.products.change({"id": product_id}, values=update_data)
        return await db.products.get({"id": product_id})

@api_router.post("/admin/products/{product_id}/migrate-images")
async def migrate_product_images(product_id: str, admin: dict = Depends(get_admin_user)):
    """Move embedded legacy images to Cloudinary without changing other product fields."""
    product = await db.products.get({"id": product_id})
    if not product:
        raise HTTPException(404, "Product not found")
    original = product.get("images") or []
    count = sum(is_embedded_image(value) for value in original)
    if not count:
        return {"migrated": 0}
    updated = await persist_product_images(original)
    # Upload outside the DB transaction, then lock and compare before changing only the URLs.
    # This prevents a migration from overwriting a concurrently edited product image.
    async with transaction():
        latest = await db.products.get({"id": product_id}, lock=True)
        if not latest:
            raise HTTPException(404, "Product not found")
        if (latest.get("images") or []) != original:
            raise HTTPException(409, "Product images changed while migrating. Refresh and retry.")
        await db.products.change({"id": product_id}, values={"images": updated, "updated_at": datetime.now(timezone.utc).isoformat()})
    return {"migrated": count}

@api_router.delete("/products/{product_id}")
async def delete_product(product_id: str, admin: dict = Depends(get_admin_user)):
    """Delete product (admin only)"""
    result = await db.products.remove({"id": product_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Product not found")
    return {"message": "Product deleted successfully"}

# ==================== CART ROUTES ====================

@api_router.get("/cart")
async def get_cart(current_user: dict = Depends(get_current_user)):
    """Get user's cart"""
    cart = await db.carts.get({"user_id": current_user["id"]})
    if not cart:
        return {"user_id": current_user["id"], "items": [], "updated_at": datetime.now(timezone.utc).isoformat()}
    
    # Populate product details
    items_with_details = []
    for item in cart.get("items", []):
        product = await db.products.get({"id": item["product_id"]})
        if product:
            items_with_details.append({
                "product_id": item["product_id"],
                "quantity": item["quantity"],
                "product": product
            })
    
    cart["items"] = items_with_details
    return cart

@api_router.post("/cart")
async def update_cart(cart_update: CartUpdate, current_user: dict = Depends(get_current_user)):
    """Update user's cart"""
    cart_dict = {
        "user_id": current_user["id"],
        "items": [item.model_dump() for item in cart_update.items],
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.carts.change(
        {"user_id": current_user["id"]},
        values=cart_dict,
        upsert=True
    )
    
    return {"message": "Cart updated successfully"}

@api_router.delete("/cart")
async def clear_cart(current_user: dict = Depends(get_current_user)):
    """Clear user's cart"""
    await db.carts.remove({"user_id": current_user["id"]})
    return {"message": "Cart cleared successfully"}

class CourierQuote(BaseModel):
    state: str
    items: List[CartItem]

@api_router.post("/orders/calculate-courier")
async def calculate_courier(request: CourierQuote, current_user: dict = Depends(get_current_user)):
    """Quote the current catalog prices and shipping; never trust client prices/units."""
    if not request.items or len({i.product_id for i in request.items}) != len(request.items):
        raise HTTPException(400, "Order must contain distinct products")
    details = []
    for item in request.items:
        product = await db.products.get({"id": item.product_id})
        if not product or not product.get("available", True) or product.get("coming_soon"):
            raise HTTPException(400, "A product is unavailable. Update your cart.")
        if product["stock"] < item.quantity:
            raise HTTPException(400, f"Insufficient stock for {product['name']}")
        details.append(priced_item(product, item.quantity))
    return order_totals(request.state, details)

# ==================== ORDER ROUTES ====================

@api_router.get("/orders", response_model=List[OrderResponse])
async def get_orders(current_user: dict = Depends(get_current_user)):
    """Get user's orders"""
    query = {} if current_user["role"] == "admin" else {"user_id": current_user["id"]}
    orders = await db.orders.list(query, sort="created_at")
    return orders

@api_router.get("/orders/{order_id}", response_model=OrderResponse)
async def get_order(order_id: str, current_user: dict = Depends(get_current_user)):
    """Get single order"""
    query = {"id": order_id}
    if current_user["role"] != "admin":
        query["user_id"] = current_user["id"]
    
    order = await db.orders.get(query)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order

@api_router.post("/orders", response_model=OrderResponse)
async def create_order(order_data: OrderCreate, current_user: dict = Depends(get_current_user)):
    """Create new order"""
    if not order_data.items or len({i.product_id for i in order_data.items}) != len(order_data.items):
        raise HTTPException(400, "Order must contain distinct products")
    if not order_data.shipping_address.strip() or not order_data.phone.strip() or not order_data.state.strip():
        raise HTTPException(400, "Shipping address, phone and state are required")
    if order_data.payment_type.value == "upi" and not merchant_upi():
        raise HTTPException(503, "Direct UPI is not configured. Choose Cash on Delivery.")
    async with transaction():
        # Calculate total and get product details
        items_with_details = []
    
        for item in sorted(order_data.items, key=lambda i: i.product_id):
            product = await db.products.get({"id": item.product_id}, lock=True)
            if not product:
                raise HTTPException(status_code=404, detail=f"Product {item.product_id} not found")
        
            if not product.get("available", True) or product.get("coming_soon"):
                raise HTTPException(400, "Product unavailable")
            if product["stock"] < item.quantity:
                raise HTTPException(status_code=400, detail=f"Insufficient stock for {product['name']}")
        
            items_with_details.append(priced_item(product, item.quantity))

        courier = order_totals(order_data.state, items_with_details)
        total_amount = courier["total"]
        # Determine order status based on payment type
        payment_type = order_data.payment_type.value
    
        if payment_type == "cod":
            # COD orders are immediately confirmed, payment pending until delivery
            order_status = "confirmed"
            payment_status = "pending"
        else:
            # UPI orders remain pending until payment
            order_status = "pending"
            payment_status = "pending"
    
        # Create order
        order_dict = {
            "id": str(uuid.uuid4()),
            "user_id": current_user["id"],
            "items": items_with_details,
            "total_amount": total_amount,
            "shipping_address": order_data.shipping_address,
            "phone": order_data.phone,
            "state": order_data.state,
            "courier_charge": courier["courier_charge"],
            "payment_type": payment_type,
            "order_status": order_status,
            "payment_status": payment_status,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat()
        }
    
        await db.orders.add(order_dict)
    
        # Update product stock
        for item in sorted(order_data.items, key=lambda i: i.product_id):
            await db.products.change(
                {"id": item.product_id},
                increments={"stock": -item.quantity}
            )
    
        # Clear cart after order creation
        await db.carts.remove({"user_id": current_user["id"]})
    
    # For COD, send order confirmation email immediately
    if payment_type == "cod":
        user = await db.users.get({"id": current_user["id"]})
        if user and user.get("email"):
            await sendgrid_service.send_order_confirmation(
                user["email"],
                order_dict["id"],
                order_dict["total_amount"]
            )
    
    return order_dict

async def editable_customer_order(order_id, user):
    order = await db.orders.get({"id": order_id, "user_id": user["id"]}, lock=True)
    if not order:
        raise HTTPException(404, "Order not found")
    if order["payment_type"] != "cod" or order["payment_status"] != "pending" or order["order_status"] not in ("pending", "confirmed"):
        raise HTTPException(409, "Only unpaid COD orders before shipment can be changed. Contact support for other orders.")
    return order

@api_router.post("/orders/{order_id}/cancel")
async def cancel_customer_order(order_id: str, current_user: dict = Depends(get_current_user)):
    async with transaction():
        order = await editable_customer_order(order_id, current_user)
        for item in sorted(order["items"], key=lambda i: i["product_id"]):
            await db.products.change({"id": item["product_id"]}, increments={"stock": item["quantity"]})
        await db.orders.change({"id": order_id}, values={"order_status": "cancelled", "updated_at": datetime.now(timezone.utc).isoformat()})
    return {"message": "Order cancelled"}

@api_router.put("/orders/{order_id}", response_model=OrderResponse)
async def edit_customer_order(order_id: str, data: OrderCreate, current_user: dict = Depends(get_current_user)):
    if not data.items or len({i.product_id for i in data.items}) != len(data.items):
        raise HTTPException(400, "Order must contain distinct products")
    if not data.shipping_address.strip() or not data.phone.strip() or not data.state.strip():
        raise HTTPException(400, "Shipping address, phone and state are required")
    async with transaction():
        order = await editable_customer_order(order_id, current_user)
        old = {i["product_id"]: i["quantity"] for i in order["items"]}
        new = {i.product_id: i.quantity for i in data.items}
        details = []
        for pid in sorted(old.keys() | new.keys()):
            product = await db.products.get({"id": pid}, lock=True)
            qty = new.get(pid, 0)
            if not product:
                raise HTTPException(409, "A product is no longer available")
            delta = qty - old.get(pid, 0)
            if qty:
                if not product.get("available", True) or product.get("coming_soon") or product["stock"] < delta:
                    raise HTTPException(400, f"Insufficient stock or unavailable: {product['name']}")
                details.append(priced_item(product, qty))
            if delta:
                await db.products.change({"id": pid}, increments={"stock": -delta})
        courier = order_totals(data.state, details)
        await db.orders.change({"id": order_id}, values={"items": details, "shipping_address": data.shipping_address, "phone": data.phone, "state": data.state, "total_amount": round(courier["total"], 2), "courier_charge": courier["courier_charge"], "updated_at": datetime.now(timezone.utc).isoformat()})
        return await db.orders.get({"id": order_id})

@api_router.put("/admin/orders/{order_id}")
async def admin_edit_order(order_id: str, data: dict, admin: dict = Depends(get_admin_user)):
    import math
    async with transaction():
        order = await db.orders.get({"id": order_id}, lock=True)
        if not order: raise HTTPException(404, "Order not found")
        if order["payment_type"] != "cod" or order["payment_status"] != "pending" or order["order_status"] not in ("pending", "confirmed"):
            raise HTTPException(409, "Only unpaid COD orders before shipping can be edited")
        try:
            rows = data["items"]
            new = {r["product_id"]: (float(r["quantity"]), float(r["price"])) for r in rows}
            if not new or len(new) != len(rows) or any(not math.isfinite(q) or not math.isfinite(p) or q <= 0 or p < 0 for q,p in new.values()): raise ValueError()
        except (KeyError, TypeError, ValueError): raise HTTPException(400, "Invalid order values")
        old = {r["product_id"]: r["quantity"] for r in order["items"]}
        details = []
        for pid in sorted(old.keys() | new.keys()):
            product = await db.products.get({"id": pid}, lock=True)
            qty, price = new.get(pid, (0,0))
            delta = qty - old.get(pid,0)
            if not product or product["stock"] < delta: raise HTTPException(409, "Product missing or insufficient stock")
            if qty:
                details.append(priced_item(product, qty, price=price))
            await db.products.change({"id":pid}, increments={"stock":-delta})
        totals = order_totals(order["state"], details)
        await db.orders.change({"id":order_id}, values=dict(items=details,total_amount=totals["total"],courier_charge=totals["courier_charge"],updated_at=datetime.now(timezone.utc).isoformat()))
    return {"message":"Order updated"}

@api_router.post("/admin/orders/{order_id}/cancel")
async def admin_cancel_order(order_id: str, admin: dict = Depends(get_admin_user)):
    async with transaction():
        order = await db.orders.get({"id":order_id}, lock=True)
        if not order: raise HTTPException(404,"Order not found")
        if order["order_status"] not in ("pending", "confirmed", "payment_verified"):
            raise HTTPException(409,"Only orders before shipping can be cancelled")
        for item in sorted(order["items"],key=lambda x:x["product_id"]):
            result = await db.products.change({"id":item["product_id"]}, increments={"stock":item["quantity"]})
            if not result.matched_count: raise HTTPException(409,"Product missing; cannot restore stock")
        await db.orders.change({"id":order_id}, values={"order_status":"cancelled", "payment_status": "refund_pending" if order["payment_status"] == "paid" else order["payment_status"], "updated_at":datetime.now(timezone.utc).isoformat()})
    return {"message":"Order cancelled; manual refund required" if order["payment_status"] == "paid" else "Order cancelled"}

@api_router.patch("/orders/{order_id}/status")
async def update_order_status(
    order_id: str, 
    status_update: OrderStatusUpdate, 
    admin: dict = Depends(get_admin_user)
):
    """Update order status (admin only)"""
    if status_update.order_status.value == "cancelled":
        return await admin_cancel_order(order_id, admin)
    update_data = {
        "order_status": status_update.order_status.value,
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    if status_update.expected_delivery:
        update_data["expected_delivery"] = status_update.expected_delivery
    
    result = await db.orders.change(
        {"id": order_id, "$or": [{"order_status": x} for x in ("pending", "confirmed", "payment_verified", "shipped", "delivered")]},
        values=update_data
    )
    
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Order not found")
    
    return {"message": "Order status updated successfully"}

# ==================== PAYMENT ROUTES ====================

@api_router.post("/payments/initiate")
async def legacy_payment_disabled(user: dict = Depends(get_current_user)):
    raise HTTPException(410, "Mock checkout was removed. Use the direct UPI instructions in My Orders.")

@api_router.post("/payments/webhook")
async def legacy_webhook_disabled(admin: dict = Depends(get_admin_user)):
    raise HTTPException(410, "The mock PhonePe webhook is disabled.")

@api_router.post("/payments/verify/{order_id}")
async def verify_payment_manual(order_id: str, admin: dict = Depends(get_admin_user)):
    """Admin must first reconcile the actual receipt in their bank or merchant app."""
    async with transaction():
        order = await db.orders.get({"id": order_id}, lock=True)
        if not order:
            raise HTTPException(404, "Order not found")
        if order["payment_type"] != "upi" or order["order_status"] == "cancelled":
            raise HTTPException(409, "This order cannot be confirmed as a direct UPI payment.")
        if order["payment_status"] == "paid":
            return {"message": "Payment was already confirmed"}
        if order["payment_status"] != "pending":
            raise HTTPException(409, "Payment is not pending.")
        reference = await db.payments.get({"order_id": order_id, "status": "manual_submitted"})
        if not reference:
            raise HTTPException(409, "Ask the customer to submit the UPI transaction reference first.")
        await db.payments.change({"id": reference["id"]}, values={"status": "manual_confirmed", "updated_at": datetime.now(timezone.utc).isoformat()})
        state = "payment_verified" if order["order_status"] in ("pending", "confirmed") else order["order_status"]
        await db.orders.change({"id": order_id}, values={"payment_status": "paid", "order_status": state, "updated_at": datetime.now(timezone.utc).isoformat()})
    return {"message": "Direct UPI payment manually verified"}

@api_router.post("/orders/{order_id}/mark-paid")
async def mark_cod_paid(order_id: str, admin: dict = Depends(get_admin_user)):
    """Mark COD order as paid when cash is collected (admin only)"""
    order = await db.orders.get({"id": order_id})
    
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    
    if order.get("payment_type") != "cod":
        raise HTTPException(status_code=400, detail="This endpoint is only for COD orders")
    
    result = await db.orders.change(
        {"id": order_id, "$or": [{"order_status": x} for x in ("pending", "confirmed", "payment_verified", "shipped", "delivered")]},
        values={
            "payment_status": "paid",
            "updated_at": datetime.now(timezone.utc).isoformat()
        }
    )
    
    return {"message": "Order marked as paid successfully"}

# ==================== INVOICE ROUTES ====================

@api_router.get("/orders/{order_id}/invoice")
async def download_invoice(order_id: str, current_user: dict = Depends(get_current_user)):
    """Download invoice PDF"""
    query = {"id": order_id}
    if current_user["role"] != "admin":
        query["user_id"] = current_user["id"]
    
    order = await db.orders.get(query)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    
    # Get user details
    user = await db.users.get({"id": order["user_id"]}) or {}
    
    # Prepare invoice data
    invoice_data = {
        "id": order["id"],
        "created_at": order["created_at"],
        "payment_type": order["payment_type"],
        "payment_status": order["payment_status"],
        "order_status": order["order_status"],
        "customer_name": user.get("name", "N/A"),
        "customer_email": user.get("email", "N/A"),
        "phone": order.get("phone", "N/A"),
        "shipping_address": order.get("shipping_address", "N/A"),
        "items": order["items"],
        "total_amount": order["total_amount"],
        "courier_charge": order.get("courier_charge", 0),
        "expected_delivery": order.get("expected_delivery")
    }
    
    # Generate PDF
    pdf_bytes = generate_invoice_pdf(invoice_data)
    
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=invoice_{order_id}.pdf"}
    )

# ==================== ADMIN USER MANAGEMENT ====================

@api_router.get("/admin/users", response_model=List[UserResponse])
async def get_all_users(admin: dict = Depends(get_admin_user)):
    """Get all users (admin only)"""
    users = await db.users.list({"role": "customer"}, {"password": 0})
    return users

@api_router.delete("/admin/users/{user_id}")
async def delete_user(user_id: str, admin: dict = Depends(get_admin_user)):
    """Delete user (admin only)"""
    result = await db.users.remove({"id": user_id, "role": "customer"})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="User not found")
    return {"message": "User deleted successfully"}

@api_router.delete("/admin/orders/{order_id}")
async def delete_old_order(order_id: str, admin: dict = Depends(get_admin_user)):
    """Delete old order for privacy (admin only)"""
    result = await db.orders.remove({"id": order_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Order not found")
    return {"message": "Order deleted successfully"}

# ==================== HEALTH CHECK ====================

@api_router.get("/health")
async def health_check():
    return {"status": "healthy", "service": "shophub-api"}

# Include the router in the main app
api_router.include_router(razorpay_demo_router)
api_router.include_router(manual_upi_router)
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', 'http://localhost:3000,http://127.0.0.1:3000').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("startup")
async def startup_db():
    await initialize()

@app.on_event("shutdown")
async def shutdown_db_client():
    await close()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("PORT", "5000")))
