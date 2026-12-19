import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../utils/api';
import { isLegacyPack, isPerPiece, quantityUnit } from '../utils/pricing';
import RazorpayTestPanel from '../components/RazorpayTestPanel';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Badge } from '../components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { toast } from 'sonner';
import { Package, Users, ShoppingCart, LogOut, Plus, Edit, Trash2, Download, CheckCircle } from 'lucide-react';

const newProductForm = () => ({ name: '', description: '', unitChoice: 'kg', price: '', stock: '', images: [], weights: '0.25, 0.5, 1', pieces: '25, 50, 75, 100', combos: '1', available: true, coming_soon: false });
const choiceFor = (product) => {
  if (isLegacyPack(product)) return 'legacy';
  const unit = String(product?.unit || 'kg').toLowerCase();
  if (isPerPiece(product)) return 'nos';
  if (['litre', 'litres', 'liter', 'liters', 'l'].includes(unit)) return 'litre';
  if (unit === 'combo' || product?.combo_options?.length) return 'combo';
  return 'kg';
};
const choiceLabel = {kg: 'kg', nos: 'nos', litre: 'litre', combo: 'combo'};
const splitOptions = value => value.split(',').map(x => x.trim()).filter(Boolean).map(Number);

const AdminDashboard = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [upiReferences, setUpiReferences] = useState({});
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showProductDialog, setShowProductDialog] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [readingImage, setReadingImage] = useState(false);
  const [migratingImages, setMigratingImages] = useState(false);
  const embeddedProducts = products.filter(p => (p.images || []).some(image => typeof image === 'string' && image.trim().toLowerCase().startsWith('data:')));
  
  const [productForm, setProductForm] = useState(newProductForm);

  useEffect(() => {
    if (!user || user.role !== 'admin') {
      navigate('/login');
      return;
    }
    fetchData();
  }, [user, navigate]);

  const fetchData = async () => {
    try {
      const [productsRes, ordersRes, usersRes, referencesRes] = await Promise.all([
        api.get('/products'),
        api.get('/orders'),
        api.get('/admin/users'),
        api.get('/admin/manual-upi/references')
      ]);
      setProducts(productsRes.data);
      setOrders(ordersRes.data);
      setUsers(usersRes.data);
      setUpiReferences(Object.fromEntries(referencesRes.data.map(row => [row.order_id, row.reference])));
    } catch (error) {
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  const [orderEdit, setOrderEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const openProduct = (p) => {
    setEditingProduct(p);
    setProductForm(p ? {
      ...newProductForm(), ...p, unitChoice: choiceFor(p),
      weights: (p.weight_options || (choiceFor(p) === 'litre' ? [1] : [0.25, 0.5, 1])).join(', '),
      pieces: isPerPiece(p) ? (p.piece_options || []).map(o => o.pieces).join(', ') || '25, 50, 75, 100' : '25, 50, 75, 100',
      combos: (p.combo_options || [1]).join(', ')
    } : newProductForm());
    setShowProductDialog(true);
  };
  const changeUnit = (unitChoice) => {
    setProductForm(f => {
      if (unitChoice === f.unitChoice) return f;
      if (unitChoice === 'legacy' && isLegacyPack(editingProduct)) return {...f, unitChoice, price: editingProduct.price, stock: editingProduct.stock};
      if (f.unitChoice === 'legacy' && unitChoice === 'nos') {
        const pack = editingProduct?.piece_options?.[0];
        const rate = pack?.pieces ? Number(pack.price) / Number(pack.pieces) : '';
        return {...f, unitChoice, price: rate === '' ? '' : rate.toFixed(2), pieces: '25, 50, 75, 100'};
      }
      return {...f, unitChoice, price: '', stock: '', weights: unitChoice === 'litre' ? '1' : '0.25, 0.5, 1', pieces: '25, 50, 75, 100', combos: '1'};
    });
  };
  const uploadImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10*1024*1024) {toast.error('Choose JPG, PNG or WebP up to 10 MB'); return;}
    setReadingImage(true);
    const reader = new FileReader();
    reader.onload = () => { setProductForm(f => ({...f, images:[reader.result]})); setReadingImage(false); };
    reader.onerror = () => { toast.error('Could not read this image'); setReadingImage(false); };
    reader.readAsDataURL(file);
  };
  const saveOrder = async () => {
    setBusy(true);
    try { await api.put(`/admin/orders/${orderEdit.id}`, orderEdit); setOrderEdit(null); fetchData(); toast.success('Order updated'); }
    catch(e) {toast.error(typeof e.response?.data?.detail === 'string' ? e.response.data.detail : 'Update failed');}
    finally {setBusy(false);}
  };
  const cancelOrder = async (id, paid) => {
    if (!window.confirm(paid ? 'Cancel paid order, restore stock and mark refund pending? You must refund the customer manually.' : 'Cancel order and restore stock?')) return;
    try {const response = await api.post(`/admin/orders/${id}/cancel`); fetchData(); toast.success(response.data.message || 'Order cancelled');}
    catch(e) {toast.error(e.response?.data?.detail || 'Cancellation failed');}
  };
  const migrateExistingImages = async () => {
    if (!embeddedProducts.length || migratingImages) return;
    if (!window.confirm(`Move existing embedded images for ${embeddedProducts.length} product(s) to Cloudinary? Back up your database first. Product prices and stock will not change.`)) return;
    setMigratingImages(true);
    let moved = 0;
    try {
      for (const product of embeddedProducts) {
        const { data } = await api.post(`/admin/products/${product.id}/migrate-images`);
        moved += data.migrated;
      }
      toast.success(`Migrated ${moved} image(s) to Cloudinary`);
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(`Moved ${moved} image(s). ${typeof detail === 'string' ? detail : 'Migration paused; retry after checking the backend.'}`);
    } finally {
      await fetchData();
      setMigratingImages(false);
    }
  };

  const handleCreateProduct = async (e) => {
    e.preventDefault();
    if (savingProduct || readingImage || migratingImages) return;
    setSavingProduct(true);
    try {
      const payload = {name:productForm.name,description:productForm.description,images:productForm.images,stock:Number(productForm.stock),available:productForm.available,coming_soon:productForm.coming_soon};
      const choice = productForm.unitChoice;
      if (choice !== 'legacy') {
        payload.unit = choice;
        payload.price = Number(productForm.price);
        if (choice === 'nos') payload.piece_quantities = splitOptions(productForm.pieces);
        else if (choice === 'combo') payload.combo_options = splitOptions(productForm.combos);
        else payload.weight_options = splitOptions(productForm.weights);
        const options = payload.piece_quantities || payload.combo_options || payload.weight_options;
        if (!options.length || options.some(q => !Number.isFinite(q) || q <= 0) || new Set(options).size !== options.length) {
          toast.error('Enter distinct positive quantity options.'); return;
        }
        if (choice === 'nos' && options.some(q => q % 25 !== 0)) {toast.error('Piece quantities must be multiples of 25.'); return;}
        if (choice === 'combo' && options.some(q => !Number.isInteger(q))) {toast.error('Combo quantities must be whole numbers.'); return;}
        if (editingProduct && isLegacyPack(editingProduct) && choice === 'nos' && !window.confirm('Replace existing pack prices with the new single-piece rate and selected pack sizes?')) return;
      }
      if (editingProduct) await api.put(`/products/${editingProduct.id}`,payload);
      else await api.post('/products',payload);
      toast.success(editingProduct ? 'Product updated successfully' : 'Product created successfully');
      setShowProductDialog(false);
      setProductForm(newProductForm());
      await fetchData();
    } catch (error) {
      toast.error(typeof error.response?.data?.detail === 'string' ? error.response.data.detail : 'Failed to save product');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId, status, expectedDelivery = null) => {
    try {
      await api.patch(`/orders/${orderId}/status`, {
        order_status: status,
        expected_delivery: expectedDelivery
      });
      toast.success('Order status updated');
      fetchData();
    } catch (error) {
      toast.error('Failed to update order');
    }
  };

  const handleMarkPaid = async (order) => {
    if (order.payment_type === 'upi' && !window.confirm('Confirm ONLY if you matched the reference and amount in your receiving bank account. This is not automatic gateway verification.')) return;
    try {
      await api.post(order.payment_type === 'upi' ? `/payments/verify/${order.id}` : `/orders/${order.id}/mark-paid`);
      toast.success('Order marked as paid');
      fetchData();
    } catch (error) {
      toast.error('Failed to mark order as paid');
    }
  };

  const handleDeleteProduct = async (productId) => {
    if (!window.confirm('Are you sure you want to delete this product?')) return;
    try {
      await api.delete(`/products/${productId}`);
      toast.success('Product deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete product');
    }
  };

  const downloadInvoice = async (orderId) => {
    try {
      const response = await api.get(`/orders/${orderId}/invoice`, {
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `invoice_${orderId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.success('Invoice downloaded');
    } catch (error) {
      toast.error('Failed to download invoice');
    }
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  }

  return (
    <div className="min-h-screen theme-page">
      {/* Header */}
      <header className="theme-header border-b border-border shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold theme-gradient-text">
              Admin Dashboard
            </h1>
            <Button variant="outline" onClick={logout} data-testid="logout-btn">
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </Button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Total Products</CardTitle>
              <Package className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{products.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Total Orders</CardTitle>
              <ShoppingCart className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{orders.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Total Customers</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{users.length}</div>
            </CardContent>
          </Card>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="products" className="space-y-4">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="products" data-testid="products-tab">Products</TabsTrigger>
            <TabsTrigger value="orders" data-testid="orders-tab">Orders</TabsTrigger>
            <TabsTrigger value="users" data-testid="users-tab">Users</TabsTrigger>
            <TabsTrigger value="razorpay-test" data-testid="razorpay-test-tab">Razorpay Test</TabsTrigger>
          </TabsList>

          {/* Products Tab */}
          <TabsContent value="products" className="space-y-4">
            <div className="flex flex-wrap gap-3 justify-between items-center">
              <h2 className="text-2xl font-bold">Product Management</h2>
              {embeddedProducts.length > 0 && <Button variant="outline" disabled={migratingImages || savingProduct || showProductDialog} onClick={migrateExistingImages}>{migratingImages ? 'Moving images…' : `Move existing images to Cloudinary (${embeddedProducts.length})`}</Button>}
              <Dialog open={showProductDialog} onOpenChange={value => { if (!savingProduct && !readingImage) setShowProductDialog(value); }}>
                <DialogTrigger asChild>
                  <Button disabled={migratingImages} data-testid="add-product-btn" onClick={() => openProduct(null)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add Product
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{editingProduct ? "Edit Product" : "Add New Product"}</DialogTitle>
                  </DialogHeader>
                  <form onSubmit={handleCreateProduct} className="space-y-4">
                    <div>
                      <Label htmlFor="name">Product Name</Label>
                      <Input
                        id="name"
                        value={productForm.name}
                        onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="description">Description</Label>
                      <Textarea
                        id="description"
                        value={productForm.description}
                        onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="product-unit">Sell by</Label>
                      <select id="product-unit" className="w-full border rounded-md p-2 bg-background" value={productForm.unitChoice} onChange={e=>changeUnit(e.target.value)} disabled={savingProduct}>
                        {isLegacyPack(editingProduct) && <option value="legacy">Existing pack pricing (keep)</option>}
                        <option value="kg">Kilograms (kg)</option>
                        <option value="nos">Numbers / pieces (nos)</option>
                        <option value="litre">Litres</option>
                        <option value="combo">Combo packs</option>
                      </select>
                      {productForm.unitChoice === 'legacy' && <p className="text-xs text-muted-foreground">Existing pack prices are protected. Choose Numbers / pieces to set a new rate per piece.</p>}
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="price">{productForm.unitChoice === 'legacy' ? 'Existing pack price (₹)' : `Rate (₹ / ${choiceLabel[productForm.unitChoice]})`}</Label>
                        <Input
                          id="price"
                          min="0"
                          type="number"
                          step="0.01"
                          readOnly={productForm.unitChoice === 'legacy'}
                          value={productForm.price}
                          onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}
                          required
                        />
                      </div>
                      <div>
                        <Label htmlFor="stock">Stock ({productForm.unitChoice === 'legacy' ? 'nos' : choiceLabel[productForm.unitChoice]})</Label>
                        <Input
                          id="stock"
                          type="number" step={['nos','legacy','combo'].includes(productForm.unitChoice) ? '1' : 'any'} min="0"
                          value={productForm.stock}
                          onChange={(e) => setProductForm({ ...productForm, stock: e.target.value })}
                          required
                        />
                      </div>
                    </div>
                    {['kg','litre'].includes(productForm.unitChoice) && <div><Label>Quantity options ({choiceLabel[productForm.unitChoice]}, comma separated)</Label><Input required value={productForm.weights || ''} onChange={e=>setProductForm({...productForm,weights:e.target.value})}/></div>}
                    {productForm.unitChoice === 'nos' && <div><Label>Piece pack sizes (multiples of 25)</Label><Input required value={productForm.pieces} onChange={e=>setProductForm({...productForm,pieces:e.target.value})}/><p className="text-xs text-muted-foreground">For example, 25, 50, 75, 100. Pack price = rate per nos × quantity.</p>{Number(productForm.price) >= 0 && productForm.price !== '' && <p className="text-sm font-medium">25 nos = ₹{(Number(productForm.price)*25).toFixed(2)}</p>}</div>}
                    {productForm.unitChoice === 'combo' && <div><Label>Combo quantity options (comma separated)</Label><Input required value={productForm.combos} onChange={e=>setProductForm({...productForm,combos:e.target.value})}/></div>}
                    <div><Label>Product image (max 10 MB / 24 MP)</Label><Input type="file" accept="image/jpeg,image/png,image/webp" disabled={savingProduct || readingImage} onChange={uploadImage}/><p className="text-xs text-muted-foreground">Optimized and stored in Cloudinary when you save the product.</p>{productForm.images?.[0] && <img className="h-24 object-contain" src={productForm.images[0]} alt="Preview"/>}<Button type="button" variant="outline" disabled={savingProduct || readingImage} onClick={()=>setProductForm({...productForm,images:[]})}>Remove image</Button></div>
                    <div>
                      <Label htmlFor="product-status">Product status</Label>
                      <select id="product-status" className="w-full border rounded-md p-2" value={productForm.coming_soon ? 'coming_soon' : productForm.available === false ? 'unavailable' : 'available'} onChange={e=>setProductForm(f=>({...f,available:e.target.value==='available',coming_soon:e.target.value==='coming_soon'}))}>
                        <option value="available">Available</option>
                        <option value="coming_soon">Available Soon</option>
                        <option value="unavailable">Unavailable</option>
                      </select>
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={savingProduct || readingImage || migratingImages}>{savingProduct ? "Saving product…" : readingImage ? "Reading image…" : "Save Product"}</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>

            <Card className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Stock</TableHead>
                    <TableHead>Product status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.map((product) => (
                    <TableRow key={product.id}>
                      <TableCell className="font-medium">{product.name}</TableCell>
                      <TableCell>₹{product.price} / {product.unit || 'kg'}</TableCell>
                      <TableCell>{product.stock} {quantityUnit(product)}</TableCell>
                      <TableCell>{product.coming_soon ? "Available Soon" : !product.available ? "Unavailable" : Number(product.stock) <= 0 ? "Out of stock" : "Available"}</TableCell>
                      <TableCell>
                        <Button variant="outline" size="sm" disabled={migratingImages} onClick={()=>openProduct(product)}>Edit</Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDeleteProduct(product.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>

          {/* Orders Tab */}
          <TabsContent value="orders" className="space-y-4">
            <h2 className="text-2xl font-bold">Order Management</h2>
            <Dialog open={!!orderEdit} onOpenChange={v=>{if(!v)setOrderEdit(null)}}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Edit unpaid COD order</DialogTitle></DialogHeader>{orderEdit && <div className="space-y-3">{orderEdit.items.map((item,i)=><div key={i} className="border p-2"><Label>{item.product_name} ({item.unit})</Label><Label>Quantity</Label><Input type="number" step="any" value={item.quantity} onChange={e=>setOrderEdit(o=>({...o,items:o.items.map((r,j)=>j===i?{...r,quantity:e.target.value}:r)}))}/><Label>Price per unit (₹)</Label><Input type="number" step="any" value={item.price} onChange={e=>setOrderEdit(o=>({...o,items:o.items.map((r,j)=>j===i?{...r,price:e.target.value}:r)}))}/><Button variant="outline" onClick={()=>setOrderEdit(o=>({...o,items:o.items.filter((_,j)=>j!==i)}))}>Remove</Button></div>)}<select className="w-full border p-2" value="" onChange={e=>{const p=products.find(p=>p.id===e.target.value);if(p)setOrderEdit(o=>({...o,items:[...o.items,{product_id:p.id,product_name:p.name,unit:p.unit,quantity:p.piece_options?.[0]?.pieces||p.weight_options?.[0]||1,price:p.piece_options?.length?p.piece_options[0].price/p.piece_options[0].pieces:p.price}]}))}}><option value="">Add product</option>{products.filter(p=>!orderEdit.items.some(r=>r.product_id===p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><Label>Delivery state: {orderEdit.state}</Label><p>Current courier charge: ₹{Number(orderEdit.courier_charge || 0).toFixed(2)}</p><p>New product subtotal: ₹{orderEdit.items.reduce((a,r)=>a+Number(r.quantity)*Number(r.price),0).toFixed(2)}</p><p className="text-sm text-muted-foreground">Courier and final total are automatically recalculated when saved.</p><Button disabled={busy} onClick={saveOrder}>Save order</Button></div>}</DialogContent></Dialog>
            <Card className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Order ID</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="font-mono text-sm">
                        {order.id.substring(0, 8)}
                      </TableCell>
                      <TableCell>₹{order.total_amount}</TableCell>
                      <TableCell>
                        <Badge variant={order.payment_type === 'cod' ? 'outline' : 'secondary'}>
                          {order.payment_type.toUpperCase()}
                        </Badge>
                        {order.payment_status === 'refund_pending' && <Badge variant="destructive">Refund pending</Badge>}
                        {order.payment_status === 'paid' && <Badge>Paid</Badge>}
                        {order.payment_type === 'upi' && upiReferences[order.id] && <p className="text-xs mt-1 break-all">UPI ref: {upiReferences[order.id]}</p>}
                        {order.order_status !== 'cancelled' && order.payment_status === 'pending' && (order.payment_type === 'cod' || upiReferences[order.id]) && (
                          <Button
                            size="sm"
                            variant="link"
                            onClick={() => handleMarkPaid(order)}
                            className="ml-2"
                          >
                            Mark Paid
                          </Button>
                        )}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={order.order_status}
                          disabled={order.order_status === "cancelled"}
                          onValueChange={(value) => handleUpdateOrderStatus(order.id, value)}
                        >
                          <SelectTrigger className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending">Pending</SelectItem>
                            <SelectItem value="cancelled" disabled>Cancelled</SelectItem>
                            <SelectItem value="confirmed">Confirmed</SelectItem>
                            <SelectItem value="payment_verified" disabled>Payment verified</SelectItem>
                            <SelectItem value="shipped">Shipped</SelectItem>
                            <SelectItem value="delivered">Delivered</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {order.payment_type==='cod' && order.payment_status==='pending' && ['pending','confirmed'].includes(order.order_status) && <><Button size="sm" variant="outline" onClick={()=>setOrderEdit({...order,items:order.items.map(r=>({...r}))})}>Edit order</Button></>}
                        {['pending','confirmed','payment_verified'].includes(order.order_status) && <Button size="sm" variant="destructive" onClick={()=>cancelOrder(order.id, order.payment_status === 'paid')}>Cancel Order</Button>}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => downloadInvoice(order.id)}
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>

          {/* Users Tab */}
          <TabsContent value="users" className="space-y-4">
            <h2 className="text-2xl font-bold">User Management</h2>
            <Card className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Registered</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="font-medium">{user.name}</TableCell>
                      <TableCell>{user.email || '-'}</TableCell>
                      <TableCell>{user.phone || '-'}</TableCell>
                      <TableCell>{new Date(user.created_at).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>
          <TabsContent value="razorpay-test"><RazorpayTestPanel /></TabsContent>
        </Tabs>
      </div>
    </div>
  );
};

export default AdminDashboard;
