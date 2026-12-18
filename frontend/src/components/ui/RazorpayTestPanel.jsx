import React, { useCallback, useEffect, useState } from 'react';
import api from '../utils/api';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { toast } from 'sonner';

let checkoutPromise;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutPromise) {
    checkoutPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => window.Razorpay ? resolve() : reject(new Error('Checkout could not initialize.'));
      script.onerror = () => { script.remove(); reject(new Error('Could not load Razorpay Checkout.')); };
      document.head.appendChild(script);
    }).catch(error => { checkoutPromise = undefined; throw error; });
  }
  return checkoutPromise;
}
const errorText = e => typeof e.response?.data?.detail === 'string' ? e.response.data.detail : e.message || 'Test operation failed.';
const label = state => state.replaceAll('_', ' ');
const money = paise => (paise / 100).toFixed(2);

export default function RazorpayTestPanel() {
  const [configured, setConfigured] = useState(null);
  const [amount, setAmount] = useState('10');
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [settings, history] = await Promise.all([
        api.get('/admin/razorpay-test/status'),
        api.get('/admin/razorpay-test/orders')
      ]);
      setConfigured(settings.data.configured);
      setOrders(history.data);
    } catch (e) {
      toast.error(errorText(e));
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const start = async e => {
    e.preventDefault();
    const paise = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(paise) || paise < 100 || paise > 100000) {
      toast.error('Enter a test amount from ₹1 to ₹1,000.');
      return;
    }
    setBusy(true);
    try {
      await loadCheckout();
      const { data } = await api.post('/admin/razorpay-test/orders', { amount_paise: paise });
      if (!data.key_id.startsWith('rzp_test_')) throw new Error('Only Razorpay test keys are allowed.');
      await reload();
      const checkout = new window.Razorpay({
        key: data.key_id,
        amount: data.amount_paise,
        currency: 'INR',
        name: 'Mahalasa Home Products',
        description: 'ADMIN TEST ONLY — no real money',
        order_id: data.order_id,
        theme: { color: '#204B91' },
        handler: async result => {
          try {
            const verified = await api.post('/admin/razorpay-test/verify', {
              demo_id: data.demo_id,
              razorpay_order_id: result.razorpay_order_id,
              razorpay_payment_id: result.razorpay_payment_id,
              razorpay_signature: result.razorpay_signature
            });
            if (verified.data.status === 'captured') toast.success('Test payment captured and verified.');
            else toast.info('Test payment is ' + label(verified.data.status) + '. Use Refresh status.');
          } catch (err) { toast.error(errorText(err)); }
          finally { setBusy(false); reload(); }
        },
        modal: {
          ondismiss: () => { setBusy(false); reload(); }
        }
      });
      checkout.on('payment.failed', () => {
        toast.error('Test payment failed. You can retry or close checkout.');
      });
      checkout.open();
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
      reload();
    }
  };

  const action = async (row, operation) => {
    if (operation === 'refund' && !window.confirm('Refund this sandbox payment? No real money is involved.')) return;
    setBusy(true);
    try {
      const { data } = await api.post('/admin/razorpay-test/orders/' + row.id + '/' + operation);
      toast.success('Test status: ' + label(data.status));
    } catch (e) { toast.error(errorText(e)); }
    finally { setBusy(false); await reload(); }
  };

  return <div className="space-y-5" data-testid="razorpay-test-panel">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-2xl font-bold">Razorpay Test Mode</h2>
      <Badge className="theme-warning-badge">ADMIN ONLY · SANDBOX</Badge>
    </div>
    <Card>
      <CardHeader>
        <CardTitle>Try a test payment</CardTitle>
        <CardDescription>Uses Razorpay test credentials and isolated MySQL test records. Never updates customer orders, stock, real sales or invoices.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {configured === false && <div className="theme-warning border rounded-lg p-4">
          <p className="theme-gold font-medium">Test credentials not configured</p>
          <p className="text-sm text-muted-foreground mt-1">Set RAZORPAY_TEST_KEY_ID (starts with rzp_test_) and RAZORPAY_TEST_KEY_SECRET in the backend environment and restart.</p>
        </div>}
        <form className="flex flex-wrap items-end gap-3" onSubmit={start}>
          <div className="space-y-2">
            <Label htmlFor="sandbox-amount">Test amount (₹)</Label>
            <Input id="sandbox-amount" type="number" min="1" max="1000" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
          </div>
          <Button type="submit" disabled={!configured || busy}>{busy ? 'Processing…' : 'Open Razorpay Test Checkout'}</Button>
        </form>
        <p className="text-sm text-muted-foreground">Use Razorpay's test payment methods only. Never enter real card details or make a real transfer here.</p>
      </CardContent>
    </Card>
    <Card className="overflow-hidden">
      <CardHeader>
        <div className="flex flex-wrap justify-between items-center gap-2">
          <CardTitle>Sandbox transactions</CardTitle>
          <Button variant="outline" size="sm" disabled={busy} onClick={reload}>Reload list</Button>
        </div>
        <CardDescription>Latest 50 test orders created by your admin account.</CardDescription>
      </CardHeader>
      <CardContent>
        {orders.length === 0 ? <p className="text-sm text-muted-foreground">No test transactions yet.</p> : <Table>
          <TableHeader><TableRow><TableHead>Test order</TableHead><TableHead>Amount</TableHead><TableHead>Test status</TableHead><TableHead>Payment ID</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
          <TableBody>{orders.map(row => <TableRow key={row.id}>
            <TableCell className="font-mono text-xs">{row.gateway_order_id}</TableCell>
            <TableCell>₹{money(row.amount_paise)}</TableCell>
            <TableCell><Badge variant="outline">{label(row.status)}</Badge></TableCell>
            <TableCell className="font-mono text-xs">{row.gateway_payment_id || '—'}</TableCell>
            <TableCell><div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!configured || busy} onClick={() => action(row, 'refresh')}>Refresh status</Button>
              {row.status === 'captured' && <Button size="sm" variant="destructive" disabled={!configured || busy} onClick={() => action(row, 'refund')}>Test refund</Button>}
            </div></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
        <p className="text-xs text-muted-foreground mt-3">If a refund result is uncertain, check the Razorpay test dashboard before performing another refund.</p>
      </CardContent>
    </Card>
  </div>;
}
