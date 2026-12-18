import React, { useEffect, useState } from 'react';
import api from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { toast } from 'sonner';

const message = e => typeof e.response?.data?.detail === 'string' ? e.response.data.detail : 'Could not load direct UPI payment.';

export default function ManualUpiDialog({ order, onClose }) {
  const [info, setInfo] = useState(null);
  const [reference, setReference] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!order) return undefined;
    let active = true;
    api.get('/payments/manual/' + order.id).then(({ data }) => {
      if (active) { setInfo(data); setReference(data.reference || ''); }
    }).catch(e => { if (active) setFailure(message(e)); });
    return () => { active = false; };
  }, [order]);
  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/payments/manual/' + order.id + '/reference', { reference: reference.trim() });
      toast.success('Reference submitted. Payment remains pending until the admin checks the bank transaction.');
      onClose();
    } catch (e) { toast.error(message(e)); }
    finally { setBusy(false); }
  };
  return <Dialog open={Boolean(order)} onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Direct UPI payment</DialogTitle>
        <DialogDescription>Pay to the merchant using your UPI app, then submit the transaction reference for manual verification.</DialogDescription>
      </DialogHeader>
      {failure ? <p className="text-sm text-destructive">{failure}</p> : !info ? <p>Loading payment instructions…</p> : <div className="space-y-4">
        {info.reference ? <div className="theme-info border rounded-lg p-3 text-sm">Reference already submitted. Do not pay again. Wait for the admin to verify it or correct the reference below.</div> : <>
          <div className="bg-white p-2 mx-auto w-56 rounded-lg">
            <img src={info.qr_data} alt="Merchant UPI QR code" className="w-full" />
          </div>
          <div className="text-center space-y-1">
            <p className="text-xl font-bold">₹{info.amount}</p>
            <p>{info.merchant_name}</p><p className="text-sm break-all">{info.upi_id}</p>
            <Button asChild variant="outline"><a href={info.upi_uri}>Open UPI app</a></Button>
          </div>
        </>}
        <form onSubmit={submit} className="space-y-3">
          <Label htmlFor="upi-reference">UPI transaction reference / UTR</Label>
          <Input id="upi-reference" value={reference} onChange={e => setReference(e.target.value)} required minLength={6} maxLength={32} pattern="[A-Za-z0-9]+" placeholder="Enter reference from your UPI app" />
          <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Submitting…' : 'Submit payment reference'}</Button>
          <p className="text-sm text-muted-foreground">Submitting a reference does not confirm payment. The admin must match the amount and reference in the receiving bank account.</p>
        </form>
      </div>}
    </DialogContent>
  </Dialog>;
}
