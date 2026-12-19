import { itemTotal } from '../utils/pricing';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import api from '../utils/api';
import { parseApiError } from '../utils/errorHandler';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card';
import { RadioGroup, RadioGroupItem } from '../components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { toast } from 'sonner';
import { CreditCard, Banknote } from 'lucide-react';

const CheckoutPage = () => {
  const { cart, cartTotal, clearCart } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [paymentType, setPaymentType] = useState('cod');
  const [upiAvailable, setUpiAvailable] = useState(false);
  useEffect(() => {
    api.get('/payments/manual/settings').then(({ data }) => setUpiAvailable(data.enabled)).catch(() => setUpiAvailable(false));
  }, []);

  const [formData, setFormData] = useState({
    phone: user?.phone || '',
    address: '',
    state: 'Karnataka'
  });

  // A server-side quote uses stored product prices and units. A stale quote
  // must never enable checkout after the customer changes state or quantity.
  const quoteKey = JSON.stringify({
    state: formData.state,
    items: (cart.items || []).map(({ product_id, quantity }) => ({ product_id, quantity }))
  });
  const [quoteResult, setQuoteResult] = useState(null);
  const activeQuote = quoteResult?.key === quoteKey ? quoteResult : null;
  const quote = activeQuote?.data;
  const quoteError = activeQuote?.error;
  useEffect(() => {
    let cancelled = false;
    const request = JSON.parse(quoteKey);
    if (!request.items.length) return undefined;
    api.post('/orders/calculate-courier', request)
      .then(({ data }) => { if (!cancelled) setQuoteResult({ key: quoteKey, data }); })
      .catch(error => { if (!cancelled) setQuoteResult({ key: quoteKey, error: parseApiError(error) }); });
    return () => { cancelled = true; };
  }, [quoteKey]);

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    
    if (!formData.phone || !formData.address || !formData.state) {
      toast.error('Please fill all fields');
      return;
    }

    if (!cart.items || cart.items.length === 0) {
      toast.error('Cart is empty');
      return;
    }

    if (!quote) {
      toast.error(quoteError || "Please wait for the courier calculation");
      return;
    }
    setLoading(true);

    try {
      // Create order
      const orderPayload = {
        items: cart.items.map(item => ({
          product_id: item.product_id,
          quantity: item.quantity
        })),
        shipping_address: formData.address,
        phone: formData.phone,
        state: formData.state,
        payment_type: paymentType
      };

      const orderResponse = await api.post('/orders', orderPayload);
      const order = orderResponse.data;
      toast.success(paymentType === 'cod' ? 'Order placed successfully!' : 'Order placed. Complete direct UPI payment in My Orders.');
      await clearCart();
      navigate(`/orders/${order.id}`);
    } catch (error) {
      console.error('Order creation error:', error);
      toast.error(parseApiError(error));
    } finally {
      setLoading(false);
    }
  };

  if (!cart.items || cart.items.length === 0) {
    return <div className="p-8">Your cart is empty. <Button onClick={() => navigate('/cart')}>Return to cart</Button></div>;
  }

  return (
    <div className="min-h-screen theme-page py-12">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold text-foreground mb-8">Checkout</h1>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Checkout Form */}
          <div>
            <form onSubmit={handleCreateOrder} className="space-y-6">
              {/* Shipping Details */}
              <Card>
                <CardHeader>
                  <CardTitle>Shipping Details</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="phone">Phone Number *</Label>
                    <Input
                      id="phone"
                      data-testid="checkout-phone"
                      placeholder="+91XXXXXXXXXX"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="state">State *</Label>
                    <Select
                      value={formData.state}
                      onValueChange={(value) => setFormData({ ...formData, state: value })}
                    >
                      <SelectTrigger data-testid="checkout-state">
                        <SelectValue placeholder="Select state" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Karnataka">Karnataka</SelectItem>
                        <SelectItem value="Andhra Pradesh">Andhra Pradesh</SelectItem>
                        <SelectItem value="Maharashtra">Maharashtra</SelectItem>
                        <SelectItem value="Tamil Nadu">Tamil Nadu</SelectItem>
                        <SelectItem value="Kerala">Kerala</SelectItem>
                        <SelectItem value="Telangana">Telangana</SelectItem>
                        <SelectItem value="Goa">Goa</SelectItem>
                        <SelectItem value="Gujarat">Gujarat</SelectItem>
                        <SelectItem value="Rajasthan">Rajasthan</SelectItem>
                        <SelectItem value="Delhi">Delhi</SelectItem>
                        <SelectItem value="Other">Other State</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      {formData.state === 'Karnataka' && cartTotal < 350 ? 
                        'Courier charge: ₹30 (Karnataka, order < ₹350)' : 
                        formData.state !== 'Karnataka' ? 
                        'Outside Karnataka: ₹60 per kg, ₹60 per litre and ₹25 per 25 pieces.' : 
                        'Free shipping for orders ≥ ₹350'
                      }
                    </p>
                    <p className="text-xs text-muted-foreground">All states: minimum {quote?.minimum_kg ?? 1} kg across weight products, and piece products must total 25, 50, 75… pieces if included.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="address">Shipping Address *</Label>
                    <Textarea
                      id="address"
                      data-testid="checkout-address"
                      placeholder="Enter your complete shipping address"
                      rows={4}
                      value={formData.address}
                      onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                      required
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Payment Method */}
              <Card>
                <CardHeader>
                  <CardTitle>Payment Method</CardTitle>
                  <CardDescription>Choose how you'd like to pay</CardDescription>
                </CardHeader>
                <CardContent>
                  <RadioGroup value={paymentType} onValueChange={setPaymentType}>
                    <div className="space-y-3">
                      {upiAvailable && <div
                        className={`flex items-center space-x-3 p-4 border-2 rounded-lg cursor-pointer transition-all ${
                          paymentType === 'upi' ? 'theme-selected' : 'border-border'
                        }`}
                        onClick={() => setPaymentType('upi')}
                        data-testid="payment-upi"
                      >
                        <RadioGroupItem value="upi" id="upi" />
                        <Label htmlFor="upi" className="flex items-center gap-3 cursor-pointer flex-1">
                          <CreditCard className="h-5 w-5 theme-cyan" />
                          <div>
                            <div className="font-semibold">Direct UPI</div>
                            <div className="text-sm text-muted-foreground">Pay to our merchant UPI; admin verifies your reference</div>
                          </div>
                        </Label>
                      </div>}

                      <div
                        className={`flex items-center space-x-3 p-4 border-2 rounded-lg cursor-pointer transition-all ${
                          paymentType === 'cod' ? 'theme-selected-success' : 'border-border'
                        }`}
                        onClick={() => setPaymentType('cod')}
                        data-testid="payment-cod"
                      >
                        <RadioGroupItem value="cod" id="cod" />
                        <Label htmlFor="cod" className="flex items-center gap-3 cursor-pointer flex-1">
                          <Banknote className="h-5 w-5 theme-green" />
                          <div>
                            <div className="font-semibold">Cash on Delivery</div>
                            <div className="text-sm text-muted-foreground">Pay when you receive</div>
                          </div>
                        </Label>
                      </div>
                    </div>
                  </RadioGroup>
                </CardContent>
              </Card>

              <Button
                type="submit"
                className="w-full"
                size="lg"
                disabled={loading || !quote}
                data-testid="place-order-btn"
              >
                {loading ? 'Processing...' : paymentType === 'cod' ? 'Place Order' : 'Proceed to Payment'}
              </Button>
            </form>
          </div>

          {/* Order Summary */}
          <div>
            <Card className="sticky top-4">
              <CardHeader>
                <CardTitle>Order Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  {cart.items.map((item) => (
                    <div key={item.product_id} className="flex justify-between text-sm">
                      <span className="text-muted-foreground">
                        {item.product?.name} x {item.quantity} {item.product?.piece_options?.length ? "pieces" : item.product?.unit}
                      </span>
                      <span className="font-semibold">
                        ₹{itemTotal(item).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="border-t pt-4 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="font-semibold">₹{Number(quote?.subtotal ?? cartTotal).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Courier charge</span>
                    <span className="font-semibold">{quote ? (quote.courier_charge === 0 ? "FREE" : `₹${Number(quote.courier_charge).toFixed(2)}`) : "—"}</span>
                  </div>
                  {quote && formData.state !== 'Karnataka' && <div className="text-xs text-muted-foreground space-y-1">
                    {quote.total_kg > 0 && <p>{quote.total_kg} kg: ₹{quote.weight_courier.toFixed(2)}</p>}
                    {quote.total_pieces > 0 && <p>{quote.total_pieces} pieces: ₹{quote.piece_courier.toFixed(2)}</p>}
                    {quote.other_courier > 0 && <p>Other products: ₹{quote.other_courier.toFixed(2)}</p>}
                  </div>}
                  {quoteError && <p role="alert" className="text-sm text-red-500">{quoteError} <button type="button" className="underline" onClick={() => navigate('/cart')}>Edit cart</button></p>}
                  {!activeQuote && <p className="text-sm text-muted-foreground" role="status">Calculating courier charge…</p>}
                  <div className="flex justify-between text-lg font-bold pt-2 border-t">
                    <span>Total</span>
                    <span className="theme-cyan">{quote ? `₹${Number(quote.total).toFixed(2)}` : "—"}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

      </div>
    </div>
  );
};

export default CheckoutPage;
