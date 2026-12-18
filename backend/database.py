import os
from contextlib import asynccontextmanager
from contextvars import ContextVar
from types import SimpleNamespace
from sqlalchemy import (MetaData, Table, Column, String, Text, Float, Boolean, JSON, ForeignKey, Integer, select, insert, update, delete, and_, or_)
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError

url = os.getenv("DATABASE_URL") or URL.create("mysql+aiomysql", username=os.getenv("MYSQL_USER", "root"), password=os.getenv("MYSQL_PASSWORD", ""), host=os.getenv("MYSQL_HOST", "127.0.0.1"), port=int(os.getenv("MYSQL_PORT", "3306")), database=os.getenv("MYSQL_DATABASE", "mahalasa"), query={"charset":"utf8mb4"})
engine = create_async_engine(url, pool_pre_ping=True)
metadata = MetaData()
def s(name, n=255, **kw): return Column(name, String(n), **kw)
def ident(): return s("id", 36, primary_key=True)
def stamp(name): return s(name, 40)
users = Table("users", metadata, ident(), s("email", unique=True), s("phone", 40, unique=True), s("name"), s("role", 20), s("password"), stamp("created_at"))
products = Table("products", metadata, ident(), s("name", unique=True), Column("description", Text), Column("price", Float), Column("stock", Float), Column("images", JSON), s("unit", 30, default="kg"), Column("available", Boolean, default=True), Column("coming_soon", Boolean, default=False), Column("weight_options", JSON), Column("piece_options", JSON), Column("combo_options", JSON), stamp("created_at"), stamp("updated_at"))
carts = Table("carts", metadata, Column("user_id", String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True), stamp("updated_at"))
cart_items = Table("cart_items", metadata, Column("id", Integer, primary_key=True, autoincrement=True), Column("user_id", String(36), ForeignKey("carts.user_id", ondelete="CASCADE"), nullable=False), s("product_id", 36), Column("quantity", Float))
orders = Table("orders", metadata, ident(), s("user_id", 36, index=True), Column("total_amount", Float), Column("shipping_address", Text), s("phone", 40), s("state"), s("payment_type", 20), s("order_status", 30), s("payment_status", 20), Column("courier_charge", Float), s("expected_delivery"), stamp("created_at"), stamp("updated_at"))
order_items = Table("order_items", metadata, Column("id", Integer, primary_key=True, autoincrement=True), Column("order_id", String(36), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False), s("product_id", 36), s("product_name"), Column("quantity", Float), Column("price", Float), s("unit", 30))
payments = Table("payments", metadata, ident(), Column("order_id", String(36), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False), s("transaction_id", unique=True), Column("amount", Float), s("status", 30), stamp("created_at"), stamp("updated_at"))
# Razorpay sandbox records are deliberately separate from real orders and payments.
razorpay_demo = Table("razorpay_test_orders", metadata, ident(), s("admin_id", 36, index=True, nullable=False), s("gateway_order_id", 80, unique=True, nullable=False), s("gateway_payment_id", 80, unique=True), s("gateway_refund_id", 80), Column("amount_paise", Integer, nullable=False), s("status", 30), stamp("created_at"), stamp("updated_at"))
_current = ContextVar("connection", default=None)
@asynccontextmanager
async def transaction():
    if _current.get() is not None:
        yield _current.get(); return
    async with engine.begin() as conn:
        token = _current.set(conn)
        try: yield conn
        finally: _current.reset(token)
async def initialize():
    async with engine.begin() as conn: await conn.run_sync(metadata.create_all)
async def close(): await engine.dispose()

def condition(table, filters):
    return and_(True, *(or_(*(condition(table, q) for q in v)) if k == "$or" else table.c[k] == v for k,v in filters.items()))
class Repository:
    def __init__(self, table, children=None, parent_key=None, child_key=None):
        self.table, self.children, self.parent_key, self.child_key = table, children, parent_key, child_key
    async def list(self, filters=None, projection=None, offset=0, limit=1000, sort=None, lock=False):
        t=self.table
        stmt=select(t).where(condition(t, filters or {}))
        if sort: stmt=stmt.order_by(t.c[sort].desc())
        else: stmt=stmt.order_by(*t.primary_key.columns)
        stmt=stmt.offset(max(0,offset)).limit(max(0,limit))
        if lock: stmt=stmt.with_for_update()
        async with transaction() as conn:
            rows=[dict(r) for r in (await conn.execute(stmt)).mappings()]
            for row in rows:
                if self.children is not None:
                    items=(await conn.execute(select(self.children).where(self.children.c[self.child_key]==row[self.parent_key]).order_by(self.children.c.id))).mappings()
                    row['items']=[{k:v for k,v in item.items() if k not in ('id',self.child_key)} for item in items]
                for k,v in (projection or {}).items():
                    if not v: row.pop(k,None)
            return rows
    async def get(self, filters, projection=None, lock=False):
        rows=await self.list(filters,projection,limit=1,lock=lock)
        return rows[0] if rows else None
    async def _children(self, conn, data):
        if self.children is not None and 'items' in data:
            key=data[self.parent_key]
            await conn.execute(delete(self.children).where(self.children.c[self.child_key]==key))
            if data['items']: await conn.execute(insert(self.children), [dict(item, **{self.child_key:key}) for item in data['items']])
    async def add(self, data):
        async with transaction() as conn:
            await conn.execute(insert(self.table).values(**{k:v for k,v in data.items() if k!='items'}))
            await self._children(conn,data)
    async def change(self, filters, values=None, increments=None, upsert=False, insert_only=None):
        async with transaction() as conn:
            row=await self.get(filters,lock=True)
            if row is None:
                if upsert: await self.add({**filters, **(insert_only or {}), **(values or {})})
                return SimpleNamespace(matched_count=0)
            if insert_only is not None: return SimpleNamespace(matched_count=1)
            data={k:v for k,v in (values or {}).items() if k!='items'}
            data.update({k:self.table.c[k]+v for k,v in (increments or {}).items()})
            if data: await conn.execute(update(self.table).where(condition(self.table,filters)).values(**data))
            await self._children(conn,{**row, **values} if values and 'items' in values else {})
            return SimpleNamespace(matched_count=1)
    async def remove(self, filters):
        async with transaction() as conn:
            result=await conn.execute(delete(self.table).where(condition(self.table,filters)))
            return SimpleNamespace(deleted_count=result.rowcount)

db=SimpleNamespace(users=Repository(users), products=Repository(products), carts=Repository(carts,cart_items,'user_id','user_id'), orders=Repository(orders,order_items,'id','order_id'), payments=Repository(payments), razorpay_demo=Repository(razorpay_demo))
