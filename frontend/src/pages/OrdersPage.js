import React, { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import api from '../utils/api';
import ManualUpiDialog from '../components/ManualUpiDialog';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { toast } from 'sonner';
import { Package, Download, ArrowLeft, Truck, CheckCircle2, Clock } from 'lucide-react';

const OrdersPage = () => {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const { orderId } = useParams();
  const [payOrder, setPayOrder] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const eligible = o => o.payment_type === "cod" && o.payment_status === "pending" && ["pending", "confirmed"].includes(o.order_status);
  const cancelOrder = async id => {
    if (!window.confirm("Cancel this order?")) return;
    setBusy(true);
    try { await api.post(`/orders/${id}/cancel`); toast.success("Order cancelled"); await fetchOrders(); }
    catch (e) { toast.error(e.response?.data?.detail || "Cancellation failed"); } finally { setBusy(false); }
  };
  const saveOrder = async () => {
    setBusy(true);
    try { await api.put(`/orders/${editing.id}`, {...editing, items: editing.items.filter(i => Number(i.quantity) > 0).map(i => ({product_id:i.product_id, quantity:Number(i.quantity)}))}); setEditing(null); toast.success("Order updated"); await fetchOrders(); }
    catch (e) { toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Check order details"); } finally { setBusy(false); }
  };

  const fetchOrders = useCallback(async () => {
    try {
      const response = await api.get('/orders');
      const all = response.data;
      setOrders(orderId ? [...all].sort((a, b) => Number(b.id === orderId) - Number(a.id === orderId)) : all);
    } catch (error) {
      toast.error('Failed to load orders');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  const downloadInvoice = async (id) => {
    try {
      const response = await api.get(`/orders/${id}/invoice`, {
        responseType: 'blob'
      });
      
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `invoice_${id}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      
      toast.success('Invoice downloaded!');
    } catch (error) {
      toast.error('Failed to download invoice');
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'pending':
        return <Clock className="h-4 w-4" />;
      case 'payment_verified':
      case 'confirmed':
        return <CheckCircle2 className="h-4 w-4" />;
      case 'shipped':
        return <Truck className="h-4 w-4" />;
      case 'delivered':
        return <Package className="h-4 w-4" />;
      default:
        return <Clock className="h-4 w-4" />;
    }
  };

  const getStatusMessage = (order) => {
    if (order.order_status === "cancelled") return "Your order has been cancelled";
    if (order.payment_type === 'cod') {
      switch (order.order_status) {
        case 'confirmed':
          return 'Your order is confirmed and will be shipped soon';
        case 'shipped':
          return order.expected_delivery
            ? `Your order will be delivered by ${new Date(order.expected_delivery).toLocaleDateString()}`
            : 'Your order is on the way';
        case 'delivered':
          return 'Order delivered. Thank you for shopping with us!';
        default:
          return 'Processing your order';
      }
    } else {
      switch (order.order_status) {
        case 'pending':
          return 'Your order is pending payment';
        case 'payment_verified':
          return 'Payment received! Your order is confirmed';
        case 'confirmed':
          return 'Your order is confirmed and will be shipped soon';
        case 'shipped':
          return order.expected_delivery
            ? `Your order will be delivered by ${new Date(order.expected_delivery).toLocaleDateString()}`
            : 'Your order is on the way';
        case 'delivered':
          return 'Order delivered. Thank you for shopping with us!';
        default:
          return 'Processing your order';
      }
    }
  };

  const getStatusVariant = (status) => {
    switch (status) {
      case 'pending':
        return 'secondary';
      case 'payment_verified':
      case 'confirmed':
        return 'default';
      case 'shipped':
        return 'default';
      case 'delivered':
        return 'default';
      default:
        return 'secondary';
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen theme-page flex items-center justify-center">
        <div className="text-lg text-muted-foreground">Loading orders...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen theme-page">
      <header className="theme-header border-b border-border shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <Link to="/products">
              <Button variant="ghost" data-testid="back-to-products">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Products
              </Button>
            </Link>
            <h1 className="text-2xl font-bold text-foreground">My Orders</h1>
            <div className="w-32"></div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {orders.length === 0 ? (
          <Card className="text-center py-12">
            <CardContent className="space-y-4">
              <Package className="mx-auto h-16 w-16 text-muted-foreground" />
              <h2 className="text-2xl font-semibold text-foreground">No orders yet</h2>
              <p className="text-muted-foreground">Start shopping to see your orders here!</p>
              <Link to="/products">
                <Button className="mt-4">Browse Products</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {orders.map((order) => (
              <Card key={order.id} data-testid={`order-${order.id}`}>
                <CardHeader className="bg-muted border-b">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-lg">Order #{order.id.substring(0, 8)}</CardTitle>
                      <p className="text-sm text-muted-foreground mt-1">
                        Placed on {new Date(order.created_at).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric'
                        })}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="flex items-center gap-2 mb-2">
                        <Badge variant={getStatusVariant(order.order_status)} className="flex items-center gap-1">
                          {getStatusIcon(order.order_status)}
                          {order.order_status.replace('_', ' ').toUpperCase()}
                        </Badge>
                        <Badge variant={order.payment_type === 'cod' ? 'outline' : 'secondary'}>
                          {order.payment_type === 'cod' ? 'COD' : 'UPI'}
                        </Badge>
                      </div>
                      <Badge variant={order.payment_status === 'paid' ? 'default' : 'secondary'}>
                        Payment: {order.payment_status}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="p-6">
                  <div className="space-y-4">
                    {/* Status Message */}
                    <div className="theme-info border rounded-lg p-4">
                      <p className="text-sm theme-cyan font-medium">
                        {getStatusMessage(order)}
                      </p>
                    </div>

                    {/* Items */}
                    <div className="space-y-2">
                      {order.items.map((item, idx) => (
                        <div key={idx} className="flex justify-between items-center py-2 border-b last:border-0">
                          <div>
                            <span className="font-medium">{item.product_name}</span>
                            <span className="text-muted-foreground text-sm ml-2">
                              {item.quantity} {item.unit || 'unit'}
                            </span>
                          </div>
                          <span className="font-semibold">₹{(item.price * item.quantity).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Courier charge</span>
                      <span>₹{Number(order.courier_charge || 0).toFixed(2)}</span>
                    </div>
                    {/* Total */}
                    <div className="flex justify-between items-center pt-4 border-t">
                      <span className="text-lg font-semibold">Total</span>
                      <span className="text-2xl font-bold theme-cyan">₹{order.total_amount.toFixed(2)}</span>
                    </div>

                    {/* Shipping Info */}
                    <div className="pt-4 border-t">
                      <p className="text-sm text-muted-foreground">
                        <strong>Shipping to:</strong> {order.shipping_address}
                      </p>
                      <p className="text-sm text-muted-foreground mt-1">
                        <strong>Contact:</strong> {order.phone}
                      </p>
                    </div>

                    {order.payment_type === 'upi' && order.payment_status === 'pending' && ['pending', 'confirmed', 'shipped', 'delivered'].includes(order.order_status) && (
                      <Button className="w-full" onClick={() => setPayOrder(order)}>Pay via UPI / submit reference</Button>
                    )}
                    {/* Download Invoice */}
                    {eligible(order) && <div className="flex gap-2"><Button disabled={busy} onClick={() => setEditing({...order, items: order.items.map(i => ({...i}))})}>Edit Order</Button><Button disabled={busy} variant="destructive" onClick={() => cancelOrder(order.id)}>Cancel Order</Button></div>}
                    {editing?.id === order.id && <div className="space-y-3 border rounded p-4">
                      {editing.items.map((item, idx) => <label key={item.product_id} className="block">{item.product_name} (0 to remove)<input className="border rounded p-2 ml-2" type="number" min="0" step="any" value={item.quantity} onChange={e => setEditing({...editing, items: editing.items.map((i,j) => j === idx ? {...i, quantity:e.target.value} : i)})}/></label>)}
                      {["shipping_address", "phone", "state"].map(k => <label key={k} className="block">{k.replaceAll("_", " ")}<input className="block border rounded p-2 w-full" value={editing[k]} onChange={e => setEditing({...editing, [k]:e.target.value})}/></label>)}
                      <p>Prices and courier charges are recalculated when saved.</p><Button disabled={busy} onClick={saveOrder}>Save changes</Button> <Button variant="outline" onClick={() => setEditing(null)}>Discard</Button>
                    </div>}
                    {order.order_status !== "cancelled" && (
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => downloadInvoice(order.id)}
                        data-testid={`download-invoice-${order.id}`}
                      >
                        <Download className="mr-2 h-4 w-4" />
                        {order.payment_status === "paid" ? "Download Invoice" : "Download Order Summary"}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
      {payOrder && <ManualUpiDialog key={payOrder.id} order={payOrder} onClose={() => { setPayOrder(null); fetchOrders(); }} />}
    </div>
  );
};

export default OrdersPage;
